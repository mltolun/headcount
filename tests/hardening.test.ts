/// <reference types="@cloudflare/vitest-plugin/types" />
import { applyD1Migrations, env as testEnv, type D1Migration } from 'cloudflare:test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/worker/app';
import { authConfig, createSessionToken, verifySessionToken } from '../src/worker/auth';
import { storeProviderKey } from '../src/worker/credentials';
import { createRun, executeRun } from '../src/worker/engine';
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

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
  await base.DB.prepare('DELETE FROM provider_credentials').run();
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

  it('keeps the requested currency on the approval', async () => {
    const approval = await refund('I paid €49 twice', { amount_cents: 4900, currency: 'EUR' });
    expect(approval).toMatchObject({ amount_cents: 4900, currency: 'EUR' });
  });

  it('marks the currency as not known when it is not clear', async () => {
    const approval = await refund('I paid 49 twice', { amount_cents: 4900 });
    expect(approval).toMatchObject({ amount_cents: 4900, currency: null });
    expect(approval.description).toContain('currency is not clear');
  });
});

describe('requested amounts', () => {
  it.each([-4900, 0, 999_999_999_999])('leaves out %s and marks the request for a person', async (amount) => {
    const approval = await refund('I paid $49 twice', { amount_cents: amount, currency: 'USD' });
    expect(approval.amount_cents).toBeNull();
    expect(approval.description).toMatch(/not valid|above your limit/);
  });

  it('follows the limit set by the owner', async () => {
    expect((await patchSettings({ max_amount: 20 })).status).toBe(200);
    const approval = await refund('I paid $49 twice', { amount_cents: 4900, currency: 'USD' });
    expect(approval.amount_cents).toBeNull();
    expect(approval.description).toContain('above your limit');
    await patchSettings({ max_amount: 10_000 });
  });
});

describe('provider credentials and address', () => {
  const apiKey = 'sk-secret-test-key-1234';

  it('saves the provider key encrypted and never returns it', async () => {
    const res = await patchSettings({
      provider: 'openai_compatible',
      base_url: 'https://api.openai.com/v1',
      api_key: apiKey,
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      meta: { api_key_configured: boolean; api_key_hint: string | null };
    };
    expect(body.meta.api_key_configured).toBe(true);
    expect(body.meta.api_key_hint).toBe('…1234');
    expect(JSON.stringify(body)).not.toContain(apiKey);

    const stored = await get<{ api_key_ciphertext: string; api_key_hint: string }>(
      'SELECT api_key_ciphertext, api_key_hint FROM provider_credentials WHERE id = 1',
    );
    expect(stored!.api_key_ciphertext).toMatch(/^v1\./);
    expect(stored!.api_key_ciphertext).not.toContain(apiKey);
    expect(stored!.api_key_hint).toBe('…1234');

    const settings = await (await request('/api/settings')).text();
    expect(settings).not.toContain(apiKey);
    expect(settings).not.toContain(stored!.api_key_ciphertext);
    expect(await (await request('/api/settings')).json()).toMatchObject({
      settings: { provider: 'openai_compatible' },
      meta: { api_key_configured: true, api_key_hint: '…1234' },
    });
  });

  it('refuses to clear the active provider key, but allows clearing after switching away', async () => {
    expect(
      (
        await patchSettings({
          provider: 'openai_compatible',
          base_url: 'https://api.openai.com/v1',
          api_key: apiKey,
        })
      ).status,
    ).toBe(200);
    expect((await patchSettings({ clear_api_key: true })).status).toBe(400);
    const switched = await patchSettings({ provider: 'simulation', clear_api_key: true });
    expect(switched.status).toBe(200);
    expect(await switched.json()).toMatchObject({ meta: { api_key_configured: false, api_key_hint: null } });
    expect(await get('SELECT id FROM provider_credentials WHERE id = 1')).toBeNull();
  });

  it('refuses insecure, credential-bearing, and private provider addresses', async () => {
    for (const [url, expected] of [
      ['http://api.openai.com/v1', 'https'],
      ['https://user:pass@api.openai.com/v1', 'username or password'],
      ['https://localhost:8443/v1', 'public address'],
      ['https://intranet/v1', 'public address'],
      ['https://127.0.0.1/v1', 'public address'],
      ['https://0.0.0.0/v1', 'public address'],
      ['https://100.64.0.1/v1', 'public address'],
      ['https://192.168.1.10/v1', 'public address'],
      ['https://[::1]/v1', 'public address'],
      ['https://[::ffff:7f00:1]/v1', 'public address'],
    ]) {
      const res = await patchSettings({
        provider: 'openai_compatible',
        base_url: url,
        api_key: apiKey,
      });
      expect(res.status, url).toBe(400);
      expect(await res.text(), url).toContain(expected);
    }
  });

  it('sends the saved key only to the saved base URL and never follows redirects', async () => {
    await storeProviderKey(base, apiKey);
    await setSetting(base, 'provider', 'openai_compatible');
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => new Response('', { status: 302, headers: { location: 'https://x.example' } }));
    const run = async () => {
      const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await executeRun(base, id);
      return get('SELECT status, error FROM runs WHERE id = ?', id);
    };

    await setSetting(base, 'base_url', 'http://insecure.example/v1');
    expect(await run()).toMatchObject({ status: 'failed', error: expect.stringContaining('https') });
    expect(fetchMock).not.toHaveBeenCalled();

    await setSetting(base, 'base_url', 'https://api.openai.com/v1');
    expect(await run()).toMatchObject({ status: 'failed', error: expect.stringContaining('302') });
    const first = fetchMock.mock.calls[0]![1]!;
    expect(first).toMatchObject({ redirect: 'manual' });
    const headers = first.headers as Record<string, string>;
    expect(headers.authorization).toBe(`Bearer ${apiKey}`);
    expect(headers['user-agent']).toMatch(/^Headcount\//);
    expect(headers['x-opencode-session']).toBeUndefined();
    await setSetting(base, 'base_url', '');
  });

  it('sends a stable OpenCode session header for every attempt of one run', async () => {
    await storeProviderKey(base, apiKey);
    await setSetting(base, 'provider', 'openai_compatible');
    await setSetting(base, 'base_url', 'https://opencode.ai/zen/go/v1');
    const answer = JSON.stringify({
      choices: [
        {
          message: {
            content: JSON.stringify({ summary: 'Done', output: 'Done', artifacts: [], gate: null }),
          },
          finish_reason: 'stop',
        },
      ],
    });
    const fetchMock = vi
      .spyOn(globalThis, 'fetch')
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(new Response(answer, { status: 200 }))
      .mockResolvedValueOnce(new Response(answer, { status: 200 }));
    try {
      const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await executeRun(base, id).catch(() => undefined);
      expect(await get('SELECT status FROM runs WHERE id = ?', id)).toMatchObject({ status: 'queued' });
      await executeRun(base, id);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const [first, second] = fetchMock.mock.calls.map((call) => call[1]!.headers as Record<string, string>);
      expect(first!['x-opencode-session']).toMatch(/^ses_[0-9a-f]{32}$/);
      expect(second!['x-opencode-session']).toBe(first!['x-opencode-session']);
      expect(first!['user-agent']).toMatch(/^Headcount\//);

      const secondRun = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await executeRun(base, secondRun.id);
      const third = fetchMock.mock.calls[2]![1]!.headers as Record<string, string>;
      expect(third['x-opencode-session']).not.toBe(first!['x-opencode-session']);
    } finally {
      fetchMock.mockRestore();
      await setSetting(base, 'base_url', '');
    }
  });

  it('stores a readable provider error instead of the provider JSON', async () => {
    await storeProviderKey(base, apiKey);
    await setSetting(base, 'provider', 'openai_compatible');
    await setSetting(base, 'base_url', 'https://opencode.ai/zen/go/v1');
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          type: 'error',
          error: { type: 'MissingSessionID', message: 'Request is missing x-opencode-session.' },
        }),
        { status: 400 },
      ),
    );
    try {
      const { id } = await createRun(base, { agentId: 'content-idea', trigger: 'manual' });
      await executeRun(base, id);
      const failed = await get<{ status: string; error: string }>('SELECT status, error FROM runs WHERE id = ?', id);
      expect(failed!.status).toBe('failed');
      expect(failed!.error).toContain('OpenCode session header');
      expect(failed!.error).toContain('Settings → Model provider');
      expect(failed!.error).not.toContain('{"');
      expect(failed!.error).not.toContain('MissingSessionID');
    } finally {
      fetchMock.mockRestore();
      await setSetting(base, 'base_url', '');
    }
  });

  it('fails clearly instead of calling a provider when the saved key cannot be decrypted', async () => {
    await storeProviderKey(base, apiKey);
    await setSetting(base, 'provider', 'openai_compatible');
    await setSetting(base, 'base_url', 'https://api.openai.com/v1');
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    const changed = { ...base, SESSION_SECRET: 'another-session-secret-0123456789abcdef0123456789abcdef' };
    const { id } = await createRun(changed, { agentId: 'content-idea', trigger: 'manual' });
    await executeRun(changed, id);
    expect(await get('SELECT status, error FROM runs WHERE id = ?', id)).toMatchObject({
      status: 'failed',
      error: expect.stringContaining('could not be decrypted'),
    });
    expect(fetchMock).not.toHaveBeenCalled();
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
    for (const [id, type, title] of [
      ['sig-ctx-ticket', 'ticket.created', 'Private ticket text'],
      ['sig-ctx-charge', 'charge.created', 'Private charge text'],
      ['sig-ctx-lead', 'lead.added', 'Lead text'],
    ])
      await base.DB.prepare(
        'INSERT INTO signals (id, type, title) VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE SET title = excluded.title',
      )
        .bind(id, type, title)
        .run();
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
