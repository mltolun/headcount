/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_PROFILES } from '@shared/agents';
import { app } from '../src/worker/app';
import { createSessionToken, takeLoginAttempt, verifySessionToken } from '../src/worker/auth';
import {
  SIGNALS_PER_MINUTE,
  clearDemoData,
  createRun,
  executeRun,
  ingestSignal,
  liveUsage,
  purgeOldData,
} from '../src/worker/engine';
import { resolveGate } from '../src/worker/gates';
import { loadBuckets } from '../src/worker/insights';
import { setSetting } from '../src/worker/lib';
import { computeMetrics } from '../src/shared/metrics';
import type { Agent, Department } from '../src/shared/types';
import type { Env } from '../src/worker/types';

// No queue, so nothing runs behind the test's back.
const base = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'],
};

const answer = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ summary: 'Done', output: 'Done', artifacts: [], gate: null, ...extra });

function live(
  response: string,
  usage = { prompt_tokens: 1000, completion_tokens: 1000 },
): Env & { calls: () => number } {
  let calls = 0;
  return {
    ...base,
    AI: {
      run: async () => {
        calls++;
        return { response, usage };
      },
    },
    calls: () => calls,
  };
}

const get = <T = Record<string, unknown>>(sql: string, ...binds: unknown[]) =>
  base.DB.prepare(sql)
    .bind(...binds)
    .first<T>();

async function request(path: string, init: RequestInit & { env?: Env } = {}): Promise<Response> {
  const { token } = await createSessionToken(base);
  return app.request(
    path,
    { ...init, headers: { cookie: `hc_session=${token}`, 'content-type': 'application/json', ...init.headers } },
    init.env ?? base,
  );
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
  await base.DB.prepare(
    "DELETE FROM settings WHERE key IN ('strict_gates', 'daily_run_limit', 'monthly_budget_usd', 'retention_days', 'price_in_usd')",
  ).run();
  await base.DB.prepare('UPDATE departments SET autonomy = 100').run();
});

afterEach(() => vi.restoreAllMocks());

describe('spending limits', () => {
  const start = async () => (await createRun(base, { agentId: 'research-brief', trigger: 'manual' })).id;

  beforeEach(async () => {
    await setSetting(base, 'provider', 'workers_ai');
    await base.DB.prepare("UPDATE runs SET provider = 'simulation'").run();
  });

  it('stops before calling the model once the monthly budget is used', async () => {
    await setSetting(base, 'monthly_budget_usd', '12.5');
    await setSetting(base, 'price_in_usd', '1000');
    const env = live(answer());
    await executeRun(env, await start());
    expect((await liveUsage(base)).month_spend_usd).toBeGreaterThan(1);

    const blocked = await start();
    await executeRun(env, blocked);
    expect(env.calls()).toBe(1);
    expect(await get('SELECT status, error FROM runs WHERE id = ?', blocked)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('monthly budget'),
    });
  });

  it('stops at the daily limit, but never limits simulation', async () => {
    await setSetting(base, 'daily_run_limit', '1');
    const env = live(answer());
    await executeRun(env, await start());
    const blocked = await start();
    await executeRun(env, blocked);
    expect(env.calls()).toBe(1);
    expect(await get('SELECT error FROM runs WHERE id = ?', blocked)).toMatchObject({
      error: expect.stringContaining('daily limit'),
    });

    await setSetting(base, 'provider', 'simulation');
    const simulated = await start();
    await executeRun(env, simulated);
    expect(await get('SELECT status, cost_usd FROM runs WHERE id = ?', simulated)).toEqual({
      status: 'completed',
      cost_usd: 0,
    });
  });

  it('holds both limits when runs start together', async () => {
    const together = async () => {
      const env = live(answer());
      const ids = await Promise.all(Array.from({ length: 6 }, start));
      await Promise.all(ids.map((id) => executeRun(env, id)));
      return env.calls();
    };
    await setSetting(base, 'daily_run_limit', '2');
    expect(await together()).toBe(2);

    await base.DB.prepare("UPDATE runs SET provider = 'simulation'").run();
    await setSetting(base, 'daily_run_limit', '100');
    // Each call reserves 12,000 tokens in and 4,096 out: about $0.0073 at the default prices.
    await setSetting(base, 'monthly_budget_usd', '0.0085');
    const spent = await together();
    expect(spent).toBeGreaterThan(0);
    expect((await liveUsage(base)).month_spend_usd).toBeLessThanOrEqual(0.0085);
  });

  it('keeps the usage of every attempt, including answers that could not be used', async () => {
    const id = await start();
    await expect(executeRun(live(''), id)).rejects.toThrow('no text');
    await executeRun(live(answer()), id);
    const run = await get<{ status: string; tokens_in: number; cost_usd: number }>(
      'SELECT status, tokens_in, cost_usd FROM runs WHERE id = ?',
      id,
    );
    expect(run).toMatchObject({ status: 'waiting_approval', tokens_in: 2000 });
    expect(run!.cost_usd).toBeCloseTo((2 * (1000 * 0.35 + 1000 * 0.75)) / 1_000_000, 10);
  });
});

describe('requested figures', () => {
  const agent = { id: 'support-reply', name: 'First responder', instructions: 'Never offer more than 10%.' } as Agent;
  const dept = { gate_action: 'refund', notes: 'The team plan is $35.' } as Department;
  const describeGate = (input: string | null, amount_cents: number | null, body = '') => {
    const result = {
      summary: '',
      output: '',
      artifacts: [{ kind: 'email', title: 'Reply', body }],
      gate: { type: 'refund', title: 'Refund', description: 'Duplicate.', amount_cents },
      tokens_in: 0,
      tokens_out: 0,
      cost_usd: 0,
    };
    return resolveGate(agent, dept, input, result, true, false).gate?.description;
  };

  it('warns when the model asks for an amount that is not in the input', () => {
    expect(describeGate('Me cobraron dos veces 49 €.', 9800)).toContain('not in the input: 98.00.');
    expect(describeGate(null, 4900)).toContain('49.00');
    for (const [input, cents] of [
      ['charged $49, twice', 4900],
      ['$1,440 due', 144000],
      ['1.440,50 €', 144050],
      ['$49.5', 4950],
    ] as const) {
      expect(describeGate(input, cents), input).toBe('Duplicate.');
    }
  });

  it('checks the figures in the text too, but not the ones the owner wrote', () => {
    expect(describeGate('Can we get 20% off?', null, 'Happy to do 15% off, so $85.')).toContain(
      'these figures, which are not in the input: 15%, $85.',
    );
    expect(describeGate('Can we get 20% off?', 100, 'We can do 10%. See you on 12 May.')).toBe(
      'Duplicate. The currency is not clear, so check it. Check this figure, which is not in the input: 1.00.',
    );
  });

  it('lets text quote the notes, but still checks an amount to be paid against the case', () => {
    expect(describeGate('Charged twice', null, 'The plan is $35.')).toBe(
      'Duplicate. The agent did not give an amount, so read its work closely.',
    );
    expect(describeGate('Charged twice', 3500)).toContain('not in the input: 35.00.');
  });

  it('says when a refund request has no amount', () => {
    expect(describeGate('charged twice, 49 €', null)).toBe(
      'Duplicate. The agent did not give an amount, so read its work closely.',
    );
  });
});

describe('Workers AI answers', () => {
  const answer = async (response: unknown) => {
    await setSetting(base, 'provider', 'workers_ai');
    const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
    await executeRun({ ...base, AI: { run: async () => response } }, id);
    return get('SELECT status, summary, error, tokens_out FROM runs WHERE id = ?', id);
  };

  it('reads JSON with raw line breaks inside strings', async () => {
    const run = await answer({
      response: '{"summary":"Tagged","output":"one\ntwo \\"x\\"","artifacts":[],"gate":null}',
    });
    expect(run).toMatchObject({ summary: 'Tagged', error: null });
  });

  it('fails instead of saving an answer that was cut off, and still records its cost', async () => {
    const run = await answer({
      choices: [{ finish_reason: 'length', message: { content: '{"summary":"Ta' } }],
      usage: { prompt_tokens: 10, completion_tokens: 4096 },
    });
    expect(run).toMatchObject({ status: 'failed', tokens_out: 4096 });
    expect(String(run?.error)).toContain('token limit');
  });
});

describe('Workers AI errors', () => {
  it('fails at once on a retired model but retries when capacity runs out', async () => {
    await setSetting(base, 'provider', 'workers_ai');
    const fail = (message: string): Env => ({
      ...base,
      AI: {
        run: async () => {
          throw new Error(message);
        },
      },
    });
    const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
    await expect(executeRun(fail('3040: Capacity temporarily exceeded'), id)).rejects.toThrow('3040');
    expect(await get('SELECT status FROM runs WHERE id = ?', id)).toEqual({ status: 'queued' });
    await executeRun(fail('5028: this model was deprecated'), id);
    expect(await get('SELECT status, attempts FROM runs WHERE id = ?', id)).toEqual({ status: 'failed', attempts: 2 });
  });
});

describe('gate screening', () => {
  async function reply(output: string): Promise<string> {
    await setSetting(base, 'provider', 'workers_ai');
    const { id } = await createRun(base, { agentId: 'support-reply', trigger: 'manual', input: 'Hello' });
    await executeRun(live(answer({ output })), id);
    return (await get<{ kind: string }>('SELECT kind FROM approvals WHERE run_id = ?', id))!.kind;
  }

  it.each([
    'Te haremos un reembolso',
    'Nous allons vous rembourser',
    'Wir erstatten den Betrag',
    'Faremo un rimborso',
    'Vamos fazer o estorno',
    '返金いたします',
    'Мы вернём деньги',
  ])('holds "%s"', async (output) => {
    await setSetting(base, 'strict_gates', '0');
    expect(await reply(output)).toBe('gate');
  });

  it('holds every live reply unless strict approval is off', async () => {
    expect(await reply('Open Settings and choose Import.')).toBe('gate');
    await setSetting(base, 'strict_gates', '0');
    expect(await reply('Open Settings and choose Import.')).toBe('spot_check');
  });
});

describe('signals', () => {
  const signal = {
    type: 'ticket.created',
    subject: 'Maya',
    title: 'Charged twice',
    body: 'Two $240 charges, please refund one.',
  };
  const count = async (table: string) => (await get<{ n: number }>(`SELECT COUNT(*) AS n FROM ${table}`))!.n;
  const product = {
    sourceId: 'src-ops',
    kind: 'ticket.created',
    agentIds: ['support-reply'],
    eventId: 'evt-1',
    record: 'ticket/1',
    version: null,
    language: null,
  };

  beforeEach(() => base.DB.prepare('UPDATE signals SET created_at = ?').bind('2026-01-01T00:00:00.000Z').run());

  it('creates one set of runs when a sender repeats the same event', async () => {
    const first = await ingestSignal(base, { ...signal, product, idempotencyKey: 'evt-1' });
    const runs = await count('runs');
    const again = await ingestSignal(base, { ...signal, product, idempotencyKey: 'evt-1' });
    expect(again).toEqual({ ...first, runIds: expect.arrayContaining(first.runIds), duplicate: true });
    expect(await count('runs')).toBe(runs);

    const [a, b] = await Promise.all(
      ['evt-2', 'evt-2'].map((idempotencyKey) => ingestSignal(base, { ...signal, product, idempotencyKey })),
    );
    expect(a!.signalId).toBe(b!.signalId);
    expect(await count('runs')).toBe(runs + first.runIds.length);
  });

  it('rejects oversized payloads and bursts', async () => {
    await expect(ingestSignal(base, { ...signal, product, payload: { x: 'x'.repeat(20_000) } })).rejects.toMatchObject({
      status: 413,
    });
    await base.DB.batch(
      Array.from({ length: SIGNALS_PER_MINUTE - 1 }, (_, i) =>
        base.DB.prepare(
          "INSERT INTO signals (id, type, title, source_id) VALUES (?, 'lead.added', 'Burst', 'src-ops')",
        ).bind(`sig-burst-${i}`),
      ),
    );
    const together = await Promise.allSettled([1, 2, 3].map(() => ingestSignal(base, { ...signal, product })));
    expect(together.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    await expect(ingestSignal(base, { ...signal, product })).rejects.toMatchObject({ status: 429 });
    await base.DB.prepare("DELETE FROM signals WHERE id LIKE 'sig-burst-%'").run();
  });

  it('keeps one tool’s signal burst from blocking another tool', async () => {
    const other = { ...product, sourceId: 'src-other', eventId: 'evt-other', record: 'ticket/2' };
    await base.DB.batch(
      Array.from({ length: SIGNALS_PER_MINUTE }, (_, i) =>
        base.DB.prepare(
          "INSERT INTO signals (id, type, title, source_id) VALUES (?, 'lead.added', 'Burst', 'src-ops')",
        ).bind(`sig-burst-other-${i}`),
      ),
    );
    await expect(ingestSignal(base, { ...signal, product })).rejects.toMatchObject({ status: 429 });
    await expect(ingestSignal(base, { ...signal, product: other })).resolves.toMatchObject({ duplicate: false });
    await base.DB.prepare("DELETE FROM signals WHERE id LIKE 'sig-burst-other-%'").run();
  });

  it('simulates a refund for the customer and amount in the signal', async () => {
    const { runIds } = await ingestSignal(base, { ...signal, product });
    for (const id of runIds) await executeRun(base, id);
    const approval = await get(
      "SELECT title, amount_cents FROM approvals WHERE agent_id = 'support-reply' AND run_id IN (SELECT value FROM json_each(?))",
      JSON.stringify(runIds),
    );
    expect(approval).toEqual({ title: 'Refund $240.00 to Maya', amount_cents: 24000 });
  });
});

describe('every simulated agent', () => {
  it('produces work, is held when its gate applies, and gives the same answer for the same run', async () => {
    const { results } = await base.DB.prepare('SELECT id FROM agents WHERE added = 1').all<{ id: string }>();
    expect(results).toHaveLength(7);
    for (const { id: agentId } of results) {
      const { id } = await createRun(base, {
        agentId,
        trigger: 'manual',
        input: 'Quarterly review of the import guide',
      });
      await executeRun(base, id);
      const read = () =>
        get(
          'SELECT r.status, r.summary, r.output, (SELECT COUNT(*) FROM artifacts WHERE run_id = r.id) AS artifacts FROM runs r WHERE r.id = ?',
          id,
        );
      const first = await read();
      const always = ['content-draft', 'finance-invoices'].includes(agentId);
      expect(first, agentId).toMatchObject({ status: always ? 'waiting_approval' : 'completed' });
      expect(first!.artifacts, agentId).toBeGreaterThan(0);
      await base.DB.batch([
        base.DB.prepare('DELETE FROM artifacts WHERE run_id = ?').bind(id),
        base.DB.prepare('DELETE FROM approvals WHERE run_id = ?').bind(id),
        base.DB.prepare("UPDATE runs SET status = 'queued' WHERE id = ?").bind(id),
      ]);
      await executeRun(base, id);
      expect(await read(), agentId).toEqual(first);
    }
  });
});

describe('sessions and login', () => {
  it('rejects expired, tampered, and foreign sessions', async () => {
    const { token } = await createSessionToken(base);
    const [payload, signature] = token.split('.');
    const forged = btoa(JSON.stringify({ sub: 'owner', exp: 9999999999 })).replaceAll('=', '');
    expect(await verifySessionToken(base, token)).toBeTruthy();
    expect(await verifySessionToken(base, token, Date.now() + 8 * 86400_000)).toBeNull();
    for (const bad of [`${forged}.${signature}`, `${payload}.x${signature}`, payload, 'a.b', ''])
      expect(await verifySessionToken(base, bad), bad).toBeNull();
    expect(await verifySessionToken({ ...base, SESSION_SECRET: 'another' }, token)).toBeNull();
    expect(await verifySessionToken({ ...base, SESSION_SECRET: undefined }, token)).toBeNull();
  });

  it('revokes one session and all sessions through the API', async () => {
    const first = await createSessionToken(base);
    const second = await createSessionToken(base);
    const revoke = (token: string) =>
      app.request('/api/auth/logout', { method: 'POST', headers: { cookie: `hc_session=${token}` } }, base);
    expect((await revoke(first.token)).status).toBe(200);
    expect(await verifySessionToken(base, first.token)).toBeNull();
    expect(await verifySessionToken(base, second.token)).toBeTruthy();
    const all = await app.request(
      '/api/auth/logout-all',
      { method: 'POST', headers: { cookie: `hc_session=${second.token}` } },
      base,
    );
    expect(all.status).toBe(200);
    const body = (await all.json()) as { ok: boolean; revoked: number };
    expect(body.ok).toBe(true);
    expect(body.revoked).toBeGreaterThanOrEqual(1);
    expect(await verifySessionToken(base, second.token)).toBeNull();
    const unauthenticated = await app.request('/api/auth/logout-all', { method: 'POST' }, base);
    expect(unauthenticated.status).toBe(401);
  });

  it('locks an address after eight attempts, even in parallel, and unlocks it later', async () => {
    const results = await Promise.all(Array.from({ length: 12 }, () => takeLoginAttempt(base, '203.0.113.9')));
    expect(results.filter(Boolean)).toHaveLength(8);
    const login = (ip: string) =>
      app.request(
        '/api/auth/login',
        { method: 'POST', body: JSON.stringify({ password: 'test-passcode' }), headers: { 'cf-connecting-ip': ip } },
        base,
      );
    expect((await login('203.0.113.9')).status).toBe(429);
    expect((await login('203.0.113.10')).status).toBe(200);
    expect(await takeLoginAttempt(base, '203.0.113.9', Date.now() + 11 * 60_000)).toBe(true);
  });
});

describe('API validation and queries', () => {
  const patch = (path: string, body: unknown) => request(path, { method: 'PATCH', body: JSON.stringify(body) });

  it('rejects null and non-numeric values instead of saving zero', async () => {
    for (const autonomy of [null, '50', true, [], 50.5])
      expect((await patch('/api/departments/support', { autonomy })).status).toBe(400);
    for (const body of [
      { monthly_budget_usd: null },
      { daily_run_limit: 1.5 },
      { strict_gates: 1 },
      { retention_days: 10 },
      { price_in_usd: -1 },
    ]) {
      expect((await patch('/api/settings', body)).status, JSON.stringify(body)).toBe(400);
    }
    expect(
      (await request('/api/agents/content-idea/add', { method: 'POST', body: JSON.stringify({ feed: 'signal' }) }))
        .status,
    ).toBe(400);
    expect((await patch('/api/agents/content-idea', {})).status).toBe(400);
  });

  it('pages, filters, and searches runs and approvals', async () => {
    const list = async (query: string) =>
      (await (await request(`/api/runs?${query}`)).json()) as {
        items: { id: string; status: string }[];
        total: number;
      };
    expect((await request('/api/runs?limit=1.5&offset=0.5')).status).toBe(200);
    expect((await list('limit=2')).items).toHaveLength(2);
    const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual', input: 'needle_100% found' });
    expect((await list('q=NEEDLE_100%25')).items.map((r) => r.id)).toEqual([id]);
    expect((await list('q=needleX100')).total).toBe(0);

    await request(`/api/runs/${id}/cancel`, { method: 'POST' });
    expect((await list('status=cancelled')).items).toMatchObject([{ id, status: 'cancelled' }]);
    expect((await list('status=failed')).items.map((r) => r.id)).not.toContain(id);

    const approvals = (await (await request('/api/approvals?status=all&limit=1')).json()) as {
      items: unknown[];
      total: number;
    };
    expect(approvals.items).toHaveLength(1);
    expect(approvals.total).toBeGreaterThan(1);
  });

  it('moves agents on the workspace timezone when it changes', async () => {
    await patch('/api/agents/research-brief', { schedule_tz: 'Asia/Tokyo' });
    expect((await patch('/api/settings', { timezone: 'Europe/Madrid' })).status).toBe(200);
    expect(await get("SELECT schedule_tz FROM agents WHERE id = 'content-draft'")).toEqual({
      schedule_tz: 'Europe/Madrid',
    });
    expect(await get("SELECT schedule_tz FROM agents WHERE id = 'research-brief'")).toEqual({
      schedule_tz: 'Asia/Tokyo',
    });
    await patch('/api/settings', { timezone: 'UTC' });
  });
});

describe('metrics in SQL', () => {
  it('counts each run once and matches its approval and rating', async () => {
    await base.DB.prepare('DELETE FROM runs').run();
    const make = async (status: string, day: string) => {
      const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await base.DB.prepare(
        'UPDATE runs SET status = ?, created_at = ?, latency_ms = 1000, tokens_in = 10, tokens_out = 5 WHERE id = ?',
      )
        .bind(status, `2026-12-${day}T10:00:00.000Z`, id)
        .run();
      return id;
    };
    const approve = (runId: string, kind: string, status: string) =>
      base.DB.prepare(
        "INSERT INTO approvals (id, run_id, department_id, agent_id, kind, title, status) VALUES (?, ?, 'support', 'content-idea', ?, 'T', ?)",
      )
        .bind(`apr-${runId}`, runId, kind, status)
        .run();
    const rated = await make('completed', '10');
    await base.DB.prepare("INSERT INTO evaluations (id, run_id, department_id, score) VALUES ('e1', ?, 'support', 4)")
      .bind(rated)
      .run();
    await make('completed', '11');
    await approve(await make('completed', '11'), 'gate', 'approved');
    await approve(await make('rejected', '11'), 'gate', 'rejected');
    await approve(await make('waiting_approval', '11'), 'spot_check', 'pending');
    await make('failed', '11');
    const cancelled = await make('failed', '11');
    await base.DB.prepare("UPDATE runs SET cancelled_at = 'x' WHERE id = ?").bind(cancelled).run();
    await make('completed', '01');

    const buckets = await loadBuckets(base, '2026-12-05T00:00:00.000Z');
    expect(buckets.map((b) => b.date).sort()).toEqual(['2026-12-10', '2026-12-11']);
    expect(computeMetrics(buckets)).toMatchObject({
      runs: 7,
      completed: 3,
      rejected: 1,
      failed: 1,
      cancelled: 1,
      waiting: 1,
      success_rate: 60,
      approvals_decided: 2,
      approval_rate: 50,
      approvals_pending: 1,
      gated_runs: 2,
      spot_checks: 1,
      straight_through_rate: 28.6,
      avg_quality: 4,
      avg_latency_ms: 1000,
      tokens: 105,
    });
  });
});

describe('retention and demo data', () => {
  it('deletes only old, finished work', async () => {
    const old = '2025-01-01T00:00:00.000Z';
    const make = async (status: string) => {
      const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await base.DB.prepare('UPDATE runs SET status = ?, created_at = ? WHERE id = ?').bind(status, old, id).run();
      return id;
    };
    const finished = await make('completed');
    const waiting = await make('waiting_approval');
    await purgeOldData(base, 0, new Date());
    expect(await get('SELECT id FROM runs WHERE id = ?', finished)).toBeTruthy();
    await purgeOldData(base, 90, new Date());
    expect(await get('SELECT id FROM runs WHERE id = ?', finished)).toBeNull();
    expect(await get('SELECT id FROM runs WHERE id = ?', waiting)).toBeTruthy();
  });

  it('removes the demo history but keeps real work', async () => {
    const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
    await clearDemoData(base);
    expect(await get("SELECT COUNT(*) AS n FROM runs WHERE trigger = 'seed'")).toEqual({ n: 0 });
    expect(await get("SELECT COUNT(*) AS n FROM approvals WHERE id LIKE '%-seed-%'")).toEqual({ n: 0 });
    expect(await get('SELECT id FROM runs WHERE id = ?', id)).toBeTruthy();
    expect(await get("SELECT value FROM settings WHERE key = 'org_name'")).toEqual({ value: 'My Company' });
  });
});

describe('agent roles', () => {
  it('clears default instructions, and gives every remaining agent a role', async () => {
    const { results } = await base.DB.prepare('SELECT id, instructions FROM agents WHERE added = 1').all<{
      id: string;
      instructions: string;
    }>();
    expect(results).toHaveLength(7);
    for (const agent of results) {
      expect(agent.instructions, agent.id).toBe('');
      expect(AGENT_PROFILES[agent.id]?.role, agent.id).toBeTruthy();
    }
  });

  it('keeps removed agents for their past work, but never runs or offers them', async () => {
    const org = (await (await request('/api/org')).json()) as { catalogue: { id: string }[] };
    expect(org.catalogue.map((a) => a.id)).not.toContain('support-tag');
    await expect(createRun(base, { agentId: 'support-tag', trigger: 'manual' })).rejects.toThrow('no longer part of');
    const add = await request('/api/agents/support-tag/add', { method: 'POST', body: '{"feed":"manual"}' });
    expect(add.status).toBe(404);
  });
});

describe('starting for real', () => {
  const start = (body: Record<string, unknown>) =>
    request('/api/start', {
      method: 'POST',
      body: JSON.stringify({
        org_name: 'Acme',
        owner_name: 'Sam',
        timezone: 'Europe/Madrid',
        ...body,
      }),
    });

  it('removes simulated work, keeps real work, and empties the team', async () => {
    await setSetting(base, 'provider', 'workers_ai');
    const simulated = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
    await base.DB.prepare("UPDATE runs SET provider = 'simulation' WHERE id = ?").bind(simulated.id).run();
    const real = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
    await base.DB.prepare("UPDATE runs SET provider = 'workers_ai' WHERE id = ?").bind(real.id).run();
    expect((await start({})).status).toBe(200);
    expect(await get('SELECT id FROM runs WHERE id = ?', simulated.id)).toBeNull();
    expect(await get('SELECT id FROM runs WHERE id = ?', real.id)).toBeTruthy();
    expect(await get("SELECT value FROM settings WHERE key = 'org_name'")).toEqual({ value: 'Acme' });
    expect(await get('SELECT COUNT(*) AS n FROM agents WHERE enabled = 1 OR added = 1')).toEqual({ n: 0 });
  });

  it('adds an agent switched off, lets the owner test it, and removes it again', async () => {
    const send = async (path: string, method: string, body?: unknown) => {
      const res = await request(path, { method, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, data: (await res.json()) as Record<string, never> };
    };
    const url = '/api/agents/content-idea';
    expect((await send(url, 'PATCH', { enabled: true })).status).toBe(409);
    expect((await send(`${url}/run`, 'POST', { test: true })).status).toBe(409);
    expect((await send(`${url}/add`, 'POST', { feed: 'magic' })).status).toBe(400);
    const work = { feed: 'schedule', schedule_cron: '0 9 * * 5', schedule_tz: 'UTC', instructions: 'Sum up.' };
    expect((await send(`${url}/add`, 'POST', work)).data.agent).toMatchObject({
      added: true,
      enabled: false,
      instructions: 'Sum up.',
      feeds: [{ kind: 'schedule' }],
    });
    expect((await send(`${url}/run`, 'POST', {})).status).toBe(409);
    const started = await send(`${url}/run`, 'POST', { test: true });
    expect(started.status).toBe(202);
    expect((await send(url, 'PATCH', { enabled: true })).status).toBe(200);
    expect((await send(url, 'DELETE')).status).toBe(200);
    expect(await get("SELECT added, enabled, instructions FROM agents WHERE id = 'content-idea'")).toEqual({
      added: 0,
      enabled: 0,
      instructions: 'Sum up.',
    });
  });

  it('clears test signals and pauses schedules while still simulating', async () => {
    await setSetting(base, 'provider', 'simulation');
    const { signalId } = await ingestSignal(base, { type: 'lead.added', title: 'Test lead' });
    expect((await start({})).status).toBe(200);
    expect(await get('SELECT id FROM signals WHERE id = ?', signalId)).toBeNull();
    expect(await get('SELECT COUNT(*) AS n FROM runs WHERE trigger_ref = ?', `signal:${signalId}`)).toEqual({ n: 0 });
    expect(await get("SELECT value FROM settings WHERE key = 'schedule_enabled'")).toEqual({ value: '0' });
  });

  it('changes nothing when the request is incomplete', async () => {
    expect((await start({ org_name: ' ' })).status).toBe(400);
    expect((await start({ timezone: 'Mars/Base' })).status).toBe(400);
  });
});
