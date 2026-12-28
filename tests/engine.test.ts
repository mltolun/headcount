/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_ATTEMPTS,
  cancelRun,
  createRun,
  decideApproval,
  executeRun,
  recoverStaleRuns,
  runScheduler,
} from '../src/worker/engine';
import { csvCell, setSetting } from '../src/worker/lib';
import type { Env, RunQueueMessage } from '../src/worker/types';

const base = testEnv as unknown as Env;

interface RunRow {
  status: string;
  error: string | null;
  attempts: number;
  approvals: number;
  artifacts: number;
  kind: string | null;
  action_type: string | null;
}

function runRow(id: string): Promise<RunRow | null> {
  return base.DB.prepare(
    `SELECT r.status, r.error, r.attempts, a.kind, a.action_type,
       (SELECT COUNT(*) FROM approvals WHERE run_id = r.id) AS approvals,
       (SELECT COUNT(*) FROM artifacts WHERE run_id = r.id) AS artifacts
     FROM runs r LEFT JOIN approvals a ON a.run_id = r.id WHERE r.id = ?`,
  )
    .bind(id)
    .first<RunRow>();
}

async function setProvider(provider: string): Promise<void> {
  await base.DB.prepare("UPDATE settings SET value = ? WHERE key = 'provider'").bind(provider).run();
}

/** An environment whose Workers AI binding returns, or throws, whatever the test needs. */
function withModel(answer: () => string): Env {
  return { ...base, AI: { run: async () => ({ response: answer() }) } };
}

/** A database that rejects any statement containing `fragment`, up to `times` times. */
function failingDb(fragment: string, times = Infinity): D1Database {
  let left = times;
  return new Proxy(base.DB, {
    get(target, prop) {
      if (prop === 'prepare') {
        return (sql: string) => {
          if (sql.includes(fragment) && left-- > 0) throw new Error('D1 unavailable');
          return target.prepare(sql);
        };
      }
      const value = Reflect.get(target, prop) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

function recordingQueue(): { sent: string[]; queue: Queue<RunQueueMessage> } {
  const sent: string[] = [];
  const queue = { send: async (m: RunQueueMessage) => void sent.push(m.runId) } as unknown as Queue<RunQueueMessage>;
  return { sent, queue };
}

const answer = (extra: Record<string, unknown>) =>
  JSON.stringify({ summary: 'Done', output: 'Done', artifacts: [], ...extra });

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setProvider('simulation');
  await base.DB.prepare(
    "DELETE FROM settings WHERE key IN ('strict_gates', 'daily_run_limit', 'monthly_budget_usd', 'retention_days')",
  ).run();
  // At 100% nothing is sampled, so any approval must come from the gate policy.
  await base.DB.prepare('UPDATE departments SET autonomy = 100').run();
  await base.DB.prepare('UPDATE agents SET next_run_at = NULL').run();
});

describe('hard gates with a live model', () => {
  async function runLive(agentId: string, response: string, input = 'Standard run'): Promise<RunRow> {
    await setProvider('workers_ai');
    const { id } = await createRun(base, { agentId, trigger: 'manual', input }, 'default');
    await executeRun(
      withModel(() => response),
      id,
      'default',
    );
    return (await runRow(id))!;
  }

  it.each([
    ['finance-invoices', 'money'],
    ['content-draft', 'publish'],
    ['content-image', 'publish'],
    ['content-clips', 'publish'],
  ])('always holds %s, even when the model says no gate is needed', async (agentId, action) => {
    expect(await runLive(agentId, answer({ gate: null }))).toMatchObject({
      status: 'waiting_approval',
      kind: 'gate',
      action_type: action,
    });
  });

  it.each([
    ['prose', 'I sent everything already.'],
    ['a missing gate field', answer({})],
    ['a gate without a title', answer({ gate: { type: 'refund' } })],
    ['a gate for another department', answer({ gate: { type: 'money', title: 'Pay' } })],
    ['a non-object gate', answer({ gate: false })],
  ])('holds a run when the model returns %s', async (_label, response) => {
    expect(await runLive('support-tag', response)).toMatchObject({
      status: 'waiting_approval',
      kind: 'gate',
      action_type: 'refund',
    });
  });

  it('holds a support reply that mentions a refund without requesting the gate', async () => {
    expect(await runLive('support-reply', answer({ gate: null, output: 'I refunded the customer.' }))).toMatchObject({
      status: 'waiting_approval',
      kind: 'gate',
    });
    expect(await runLive('support-reply', answer({ gate: null }), 'Please refund me')).toMatchObject({
      status: 'waiting_approval',
      kind: 'gate',
    });
  });

  it('holds a sales message that mentions a discount without requesting the gate', async () => {
    const artifacts = [{ kind: 'message', title: 'Hello', body: 'Take 20% off this month.' }];
    expect(await runLive('sales-first-touch', answer({ gate: null, artifacts }))).toMatchObject({
      status: 'waiting_approval',
      action_type: 'offer',
    });
  });

  it('asks only for a spot check when strict approval is off and nothing gated is involved', async () => {
    await setSetting(base, 'strict_gates', '0', 'default');
    expect(await runLive('support-reply', answer({ gate: null }), 'How do I import notes?')).toMatchObject({
      status: 'waiting_approval',
      kind: 'spot_check',
    });
  });

  it('sends unreadable read-only research to a spot check instead of a gate', async () => {
    expect(await runLive('research-brief', 'plain prose')).toMatchObject({
      status: 'waiting_approval',
      kind: 'spot_check',
    });
  });
});

describe('run recovery', () => {
  it('never saves a run without its approval', async () => {
    const { id } = await createRun(base, { agentId: 'finance-invoices', trigger: 'manual' }, 'default');
    await expect(executeRun({ ...base, DB: failingDb('INSERT INTO approvals', 1) }, id, 'default')).rejects.toThrow(
      'D1 unavailable',
    );
    expect(await runRow(id)).toMatchObject({ status: 'queued', approvals: 0, artifacts: 0 });
    await executeRun(base, id, 'default');
    expect(await runRow(id)).toMatchObject({ status: 'waiting_approval', approvals: 1, attempts: 2, error: null });
  });

  it('retries a temporary model failure, then fails once attempts run out', async () => {
    await setProvider('workers_ai');
    const { id } = await createRun(base, { agentId: 'support-tag', trigger: 'manual' }, 'default');
    const down = withModel(() => {
      throw new Error('503 overloaded');
    });
    for (let i = 1; i < MAX_ATTEMPTS; i++) {
      await expect(executeRun(down, id, 'default')).rejects.toThrow('503');
      expect(await runRow(id)).toMatchObject({ status: 'queued', attempts: i });
    }
    await executeRun(down, id, 'default');
    expect(await runRow(id)).toMatchObject({ status: 'failed', error: '503 overloaded', attempts: MAX_ATTEMPTS });
  });

  it('retries provider 5xx and 429 responses but not rejected requests', async () => {
    await setProvider('openai_compatible');
    const env = { ...base, LLM_API_KEY: 'test' };
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      for (const [status, expected] of [
        [503, 'queued'],
        [429, 'queued'],
        [401, 'failed'],
      ] as const) {
        fetchMock.mockResolvedValueOnce(new Response('nope', { status }));
        const { id } = await createRun(base, { agentId: 'support-tag', trigger: 'manual' }, 'default');
        await executeRun(env, id, 'default').catch(() => undefined);
        expect((await runRow(id))!.status, String(status)).toBe(expected);
      }
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('re-dispatches lost runs and fails those with no attempts left', async () => {
    const old = '2026-01-01T00:00:00.000Z';
    const make = async (status: string, attempts: number) => {
      const { id } = await createRun(base, { agentId: 'support-tag', trigger: 'manual' }, 'default');
      await base.DB.prepare('UPDATE runs SET status = ?, attempts = ?, created_at = ?, started_at = ? WHERE id = ?')
        .bind(status, attempts, old, old, id)
        .run();
      return id;
    };
    const lost = await make('queued', 0);
    const interrupted = await make('running', 1);
    const exhausted = await make('running', MAX_ATTEMPTS);
    const { id: fresh } = await createRun(base, { agentId: 'support-tag', trigger: 'manual' }, 'default');

    const { sent, queue } = recordingQueue();
    await recoverStaleRuns({ ...base, RUN_QUEUE: queue }, undefined, 'default');
    expect(sent).toEqual(expect.arrayContaining([lost, interrupted]));
    expect(sent).not.toContain(fresh);
    expect((await runRow(exhausted))!.status).toBe('failed');
    expect(await recoverStaleRuns({ ...base, RUN_QUEUE: queue }, undefined, 'default')).toEqual([]);
  });

  it('discards the result of a run cancelled while it was working', async () => {
    await setProvider('workers_ai');
    const { id } = await createRun(base, { agentId: 'finance-invoices', trigger: 'manual' }, 'default');
    await executeRun(
      {
        ...base,
        AI: {
          run: async () => {
            await cancelRun(base, id, 'default');
            return { response: answer({ gate: null }) };
          },
        },
      },
      id,
      'default',
    );
    expect(await runRow(id)).toMatchObject({ status: 'failed', error: null, approvals: 0, artifacts: 0 });
    expect(
      await base.DB.prepare('SELECT cancelled_at FROM runs WHERE id = ?').bind(id).first('cancelled_at'),
    ).toBeTruthy();
    await expect(cancelRun(base, id, 'default')).rejects.toMatchObject({ status: 409 });
    await expect(cancelRun(base, 'run-missing', 'default')).rejects.toMatchObject({ status: 404 });
  });

  it('records a rejection on the approval, the run and the evaluation together', async () => {
    const { id } = await createRun(base, { agentId: 'finance-invoices', trigger: 'manual' }, 'default');
    await executeRun(base, id, 'default');
    const approval = await base.DB.prepare('SELECT id FROM approvals WHERE run_id = ?')
      .bind(id)
      .first<{ id: string }>();
    await expect(
      decideApproval(
        { ...base, DB: failingDb('INSERT INTO evaluations') },
        approval!.id,
        'rejected',
        undefined,
        'default',
      ),
    ).rejects.toThrow('D1 unavailable');
    expect((await runRow(id))!.status).toBe('waiting_approval');

    await decideApproval(base, approval!.id, 'rejected', 'Wrong amount', 'default');
    const saved = await base.DB.prepare(
      'SELECT r.status, r.verdict, a.status AS decision, e.verdict AS evaluation FROM runs r JOIN approvals a ON a.run_id = r.id JOIN evaluations e ON e.run_id = r.id WHERE r.id = ?',
    )
      .bind(id)
      .first();
    expect(saved).toEqual({
      status: 'rejected',
      verdict: 'needs_work',
      decision: 'rejected',
      evaluation: 'needs_work',
    });
    await expect(decideApproval(base, approval!.id, 'approved', undefined, 'default')).rejects.toMatchObject({
      status: 409,
    });
  });
});

describe('scheduler', () => {
  const window = '2026-01-01T00:00:00.000Z';

  it('fires each due schedule once and moves it forward', async () => {
    await base.DB.prepare("UPDATE agents SET next_run_at = ? WHERE id = 'finance-weekly'").bind(window).run();
    const { sent, queue } = recordingQueue();
    const first = await runScheduler({ ...base, RUN_QUEUE: queue }, undefined, 'default');
    expect(first).toMatchObject({ due: 1, errors: 0 });
    expect(sent).toEqual(first.runIds);
    const run = await base.DB.prepare('SELECT agent_id, trigger, scheduled_for FROM runs WHERE id = ?')
      .bind(first.runIds[0]!)
      .first();
    expect(run).toEqual({ agent_id: 'finance-weekly', trigger: 'schedule', scheduled_for: window });
    expect((await runScheduler({ ...base, RUN_QUEUE: queue }, undefined, 'default')).due).toBe(0);
  });

  it('keeps going when one agent fails and retries that window on the next tick', async () => {
    const { results } = await base.DB.prepare(
      'UPDATE agents SET next_run_at = ? WHERE schedule_cron IS NOT NULL RETURNING id',
    )
      .bind(window)
      .all();
    const { sent, queue } = recordingQueue();
    const partial = await runScheduler(
      { ...base, DB: failingDb('INSERT INTO runs', 1), RUN_QUEUE: queue },
      undefined,
      'default',
    );
    expect(partial).toMatchObject({ due: results.length - 1, errors: 1 });
    expect(sent).toHaveLength(results.length - 1);
    expect(await runScheduler({ ...base, RUN_QUEUE: queue }, undefined, 'default')).toMatchObject({
      due: 1,
      errors: 0,
    });
  });
});

describe('csvCell', () => {
  it.each([
    ['=1+1', "'=1+1"],
    ['=HYPERLINK("http://x","y")', `"'=HYPERLINK(""http://x"",""y"")"`],
    ['  @SUM(A1)', "'  @SUM(A1)"],
    ['good,-5 degrees', '"good,-5 degrees"'],
    ['two\nlines', '"two\nlines"'],
    [-5, '-5'],
    [null, ''],
  ])('encodes %j', (value, expected) => {
    expect(csvCell(value)).toBe(expected);
  });
});
