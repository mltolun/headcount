/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, env as testEnv, type D1Migration } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { sendAlerts } from '../src/worker/alerts';
import { app } from '../src/worker/app';
import { authConfig, createSessionToken, verifySessionToken } from '../src/worker/auth';
import { decideApproval, createRun, executeRun } from '../src/worker/engine';
import { setSetting } from '../src/worker/lib';
import { SIMULATORS } from '../src/worker/simulation';
import { AGENT_PROFILES } from '../src/shared/agents';
import { DEPT_COLORS } from '../src/shared/catalog';
import { RISK_POLICY } from '../src/shared/metrics';
import { resolveCurrency } from '../src/shared/money';
import type { Env } from '../src/worker/types';

const base = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'],
};
const WEBHOOK = { ...base, ACTION_WEBHOOK_URL: 'https://hooks.example/a', ACTION_WEBHOOK_SECRET: 'secret' };

const get = <T = Record<string, unknown>>(sql: string, ...binds: unknown[]) =>
  base.DB.prepare(sql)
    .bind(...binds)
    .first<T>();

async function request(path: string, init: RequestInit = {}, env: Env = base): Promise<Response> {
  const { token } = await createSessionToken(env);
  return app.request(
    path,
    { ...init, headers: { cookie: `hc_session=${token}`, 'content-type': 'application/json' } },
    env,
  );
}

const patchSettings = (changes: Record<string, unknown>, env: Env = base) =>
  request('/api/settings', { method: 'PATCH', body: JSON.stringify(changes) }, env);

/** Run the support agent against a stand-in model that asks for one refund. */
async function refund(input: string, gate: Record<string, unknown>) {
  await setSetting(base, 'provider', 'workers_ai');
  const response = JSON.stringify({
    summary: 'Done',
    output: 'Done',
    artifacts: [],
    gate: { type: 'refund', title: 'Refund', description: 'Duplicate.', ...gate },
  });
  const env = { ...base, AI: { run: async () => ({ response }) } };
  const { id } = await createRun(env, { agentId: 'support-reply', trigger: 'manual', input });
  await executeRun(env, id);
  return (await get<{
    id: string;
    run_id: string;
    amount_cents: number | null;
    currency: string | null;
    description: string;
  }>('SELECT * FROM approvals WHERE run_id = ?', id))!;
}

/** Approve and return what the action webhook received. */
async function sent(approvalId: string) {
  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('ok'));
  await decideApproval(WEBHOOK, approvalId, 'approved');
  return (JSON.parse(String(fetchMock.mock.calls[0]![1]!.body)) as { action: Record<string, unknown> }).action;
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
});

afterEach(() => vi.restoreAllMocks());

describe('currency', () => {
  it.each([
    ['refund my €49', 'EUR', 'EUR'],
    ['refund my €49', null, 'EUR'],
    ['refund my €49', 'USD', null],
    ['refund my $49', 'CAD', 'CAD'],
    ['refund my R$ 49', null, 'BRL'],
    ['49 EUR or $52', null, null],
    ['please try again', null, null],
    ['refund me', 'GBP', 'GBP'],
    ['refund me', 'BTC', null],
  ])('reads "%s" with stated %s as %s', (input, stated, expected) => {
    expect(resolveCurrency(stated, input)).toBe(expected);
  });

  it('keeps the currency of a simulated refund', async () => {
    const { id } = await createRun(base, { agentId: 'support-reply', trigger: 'manual', input: 'Refund my €49' });
    await executeRun(base, id);
    expect(await get('SELECT title, amount_cents, currency FROM approvals WHERE run_id = ?', id)).toEqual({
      title: 'Refund €49.00 to the customer',
      amount_cents: 4900,
      currency: 'EUR',
    });
  });

  it('sends the currency to the webhook', async () => {
    const approval = await refund('I paid €49 twice', { amount_cents: 4900, currency: 'EUR' });
    expect(await sent(approval.id)).toMatchObject({ amount_cents: 4900, currency: 'EUR', source: 'agent' });
  });

  it('gives the webhook nothing to act on when the currency is not known', async () => {
    const approval = await refund('I paid 49 twice', { amount_cents: 4900 });
    expect(approval).toMatchObject({ amount_cents: 4900, currency: null });
    expect(approval.description).toContain('currency is not clear');
    expect(await sent(approval.id)).toMatchObject({ amount_cents: null, currency: null, source: 'policy' });
  });
});

describe('requested amounts', () => {
  it.each([-4900, 0, 999_999_999_999])('leaves out %s and marks the request for a person', async (amount) => {
    const approval = await refund('I paid $49 twice', { amount_cents: amount, currency: 'USD' });
    expect(approval.amount_cents).toBeNull();
    expect(await sent(approval.id)).toMatchObject({ amount_cents: null, source: 'policy' });
  });

  it('follows the limit set by the owner', async () => {
    expect((await patchSettings({ max_amount: 20 })).status).toBe(200);
    const approval = await refund('I paid $49 twice', { amount_cents: 4900, currency: 'USD' });
    expect(approval.amount_cents).toBeNull();
    expect(approval.description).toContain('above your limit');
    await patchSettings({ max_amount: 10_000 });
  });
});

describe('provider address', () => {
  const keyed = { ...base, LLM_API_KEY: 'sk-test' };

  it('refuses to save a host that is not allowed', async () => {
    const res = await patchSettings({ base_url: 'https://attacker.example/v1' }, keyed);
    expect(res.status).toBe(400);
    expect(await res.text()).toContain('LLM_ALLOWED_HOSTS');
    const listed = { ...keyed, LLM_ALLOWED_HOSTS: 'openrouter.ai, attacker.example' };
    expect((await patchSettings({ base_url: 'https://attacker.example/v1' }, listed)).status).toBe(200);
  });

  it('never sends the key to a stored address that is not allowed, or follows a redirect', async () => {
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('', { status: 302, headers: { location: 'https://x.example' } }));
    await setSetting(base, 'provider', 'openai_compatible');
    const run = async () => {
      const { id } = await createRun(keyed, { agentId: 'content-idea', trigger: 'manual' });
      await executeRun(keyed, id);
      return get('SELECT status, error FROM runs WHERE id = ?', id);
    };

    await setSetting(base, 'base_url', 'https://attacker.example/v1');
    expect(await run()).toMatchObject({ status: 'failed', error: expect.stringContaining('may not be sent') });
    expect(fetchMock).not.toHaveBeenCalled();

    await setSetting(base, 'base_url', 'https://api.openai.com/v1');
    expect(await run()).toMatchObject({ status: 'failed', error: expect.stringContaining('302') });
    expect(fetchMock.mock.calls[0]![1]).toMatchObject({ redirect: 'manual' });
    await setSetting(base, 'base_url', '');
  });
});

describe('sign-in', () => {
  it('ends every session when the passcode changes', async () => {
    const { token } = await createSessionToken(base);
    expect(await verifySessionToken(base, token)).not.toBeNull();
    expect(await verifySessionToken({ ...base, APP_PASSWORD: 'another-long-passcode' }, token)).toBeNull();
  });

  it('refuses short and example secrets', () => {
    const secret = 'x'.repeat(32);
    for (const env of [
      { APP_PASSWORD: 'short', SESSION_SECRET: secret },
      { APP_PASSWORD: 'replace-with-a-strong-passcode', SESSION_SECRET: secret },
    ])
      expect(authConfig(env as Env).missing).toEqual(['APP_PASSWORD']);
    expect(authConfig({ APP_PASSWORD: 'x'.repeat(12), SESSION_SECRET: 'short' } as Env).missing).toEqual([
      'SESSION_SECRET',
    ]);
  });

  it('stops reading an oversized body', async () => {
    const res = await app.request('/api/auth/login', { method: 'POST', body: 'x'.repeat(300_000) }, base);
    expect(res.status).toBe(413);
  });
});

describe('robustness', () => {
  it('saves all settings or none', async () => {
    const DB = new Proxy(base.DB, {
      get(target, key) {
        if (key === 'batch')
          return (statements: D1PreparedStatement[]) =>
            target.batch([...statements, target.prepare('INSERT INTO settings (key) VALUES (NULL)')]);
        const value = Reflect.get(target, key) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
    const before = await get('SELECT value FROM settings WHERE key = ?', 'org_name');
    expect((await patchSettings({ org_name: 'Half', owner_name: 'Saved' }, { ...base, DB })).status).toBe(500);
    expect(await get('SELECT value FROM settings WHERE key = ?', 'org_name')).toEqual(before);
  });

  it.each(['/api/runs', '/api/approvals'])('rejects an unknown status on %s', async (path) => {
    expect((await request(`${path}?status=nonsense`)).status).toBe(400);
  });

  it('returns the work with each pending approval', async () => {
    const { id } = await createRun(base, { agentId: 'content-draft', trigger: 'manual' });
    await executeRun(base, id);
    const { items } = (await (await request('/api/approvals?limit=200')).json()) as {
      items: { run_id: string; artifacts?: { run_id: string }[] }[];
    };
    const mine = items.find((a) => a.run_id === id)!;
    expect(mine.artifacts!.length).toBeGreaterThan(0);
    expect(mine.artifacts!.every((a) => a.run_id === id)).toBe(true);
  });

  it('can load the demo twice', async () => {
    const { TEST_SEEDS } = testEnv as unknown as { TEST_SEEDS: D1Migration[] };
    const count = () =>
      get(`SELECT (SELECT COUNT(*) FROM runs WHERE trigger = 'seed') AS runs,
                  (SELECT COUNT(*) FROM audit_log WHERE action = 'seeded') AS seeded`);
    const before = await count();
    await applyD1Migrations(base.DB, TEST_SEEDS, 'test_seeds_again');
    expect(await count()).toEqual(before);
  });

  it('moves the alert watermark when there is nothing to report', async () => {
    const env = { ...base, ALERT_WEBHOOK_URL: 'https://hooks.example/alerts' };
    await base.DB.prepare('DELETE FROM audit_log').run();
    await setSetting(base, 'alerts_sent_until', '2020-01-01T00:00:00.000Z');
    await sendAlerts(env, new Date('2030-01-01T00:00:05.000Z'));
    expect(await get('SELECT value FROM settings WHERE key = ?', 'alerts_sent_until')).toEqual({
      value: '2030-01-01T00:00:00.000Z',
    });
  });
});

describe('registries', () => {
  it('covers every agent that can be added, and every department', async () => {
    const { results: agents } = await base.DB.prepare('SELECT id FROM agents WHERE added = 1 ORDER BY id').all<{
      id: string;
    }>();
    const ids = agents.map((a) => a.id);
    expect(Object.keys(AGENT_PROFILES).sort()).toEqual(ids);
    expect(Object.keys(SIMULATORS).sort()).toEqual(ids);
    const { results: departments } = await base.DB.prepare('SELECT id FROM departments').all<{ id: string }>();
    for (const { id } of departments) {
      expect(RISK_POLICY[id], id).toBeDefined();
      expect(DEPT_COLORS[id], id).toBeDefined();
    }
  });
});

describe('what a live agent is given', () => {
  async function prompt(agentId: string): Promise<string> {
    await setSetting(base, 'provider', 'workers_ai');
    let sentText = '';
    const env = {
      ...base,
      AI: {
        run: async (_model: string, params: { messages: { content: string }[] }) => {
          sentText = params.messages.map((m) => m.content).join('\n');
          return { response: '{"summary":"Done","output":"Done","artifacts":[],"gate":null}' };
        },
      },
    } as unknown as Env;
    const { id } = await createRun(env, { agentId, trigger: 'manual' });
    await executeRun(env, id);
    return sentText;
  }

  beforeEach(async () => {
    for (const [type, title] of [
      ['ticket.created', 'Private ticket text'],
      ['charge.created', 'Private charge text'],
      ['lead.added', 'Lead text'],
    ])
      await request('/api/signals', { method: 'POST', body: JSON.stringify({ type, title }) });
  });

  it('shows each agent only the signals its job needs', async () => {
    const sales = await prompt('sales-first-touch');
    expect(sales).toContain('Lead text');
    expect(sales).not.toContain('Private ticket text');
    expect(sales).not.toContain('Private charge text');
    expect(await prompt('support-reply')).not.toContain('Recent workspace signals');
  });

  it('shows the weekly review the whole week, and says when some was left out', async () => {
    await base.DB.prepare(
      `WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 120)
       INSERT INTO signals (id, type, title, body, created_at) SELECT 'sig-week-' || i, 'ticket.created', 'Week ' || i, '',
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '-' || i || ' minutes') FROM n`,
    ).run();
    await base.DB.prepare(
      "INSERT INTO signals (id, type, title, body, created_at) VALUES ('sig-week-old', 'ticket.created', 'Last month', '', '2020-01-01T00:00:00Z')",
    ).run();
    const text = await prompt('research-brief');
    expect(text).toMatch(/The newest 100 of \d+ signals from the last 7 days/);
    expect(text).toContain('Week 90');
    expect(text).not.toContain('Last month');
    await base.DB.prepare("DELETE FROM signals WHERE id LIKE 'sig-week-%'").run();
  });

  it('includes the company name and only that department’s notes', async () => {
    await patchSettings({ org_name: 'Acme Notes' });
    const save = (id: string, notes: string) =>
      request(`/api/departments/${id}`, { method: 'PATCH', body: JSON.stringify({ notes }) });
    expect((await save('support', 'Refunds are allowed for 30 days.')).status).toBe(200);
    await save('sales', 'The team plan costs $35.');
    const text = await prompt('support-reply');
    expect(text).toContain('Acme Notes');
    expect(text).toContain('Refunds are allowed for 30 days.');
    expect(text).not.toContain('team plan');
    expect((await save('support', 'x'.repeat(8001))).status).toBe(400);
  });

  it('starts new installations without schedules for jobs that have no data', async () => {
    const row = await get<{ total: number }>(
      "SELECT COUNT(*) AS total FROM agents WHERE schedule_cron IS NOT NULL AND id IN ('support-reply', 'finance-invoices')",
    );
    expect(row!.total).toBe(0);
  });
});

describe('signals token', () => {
  const send = (token: string, configured: string) =>
    app.request(
      '/api/signals',
      {
        method: 'POST',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ type: 'lead.added', title: 'A lead' }),
      },
      { ...base, SIGNALS_TOKEN: configured },
    );

  it('accepts only the configured token, and only when it is long enough', async () => {
    const token = 't'.repeat(32);
    expect((await send(token, token)).status).toBe(202);
    expect((await send('u'.repeat(32), token)).status).toBe(401);
    expect((await send('short', 'short')).status).toBe(503);
  });
});
