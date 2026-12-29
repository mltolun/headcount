/// <reference types="@cloudflare/vitest-plugin/types" />
import { SELF, env as testEnv } from 'cloudflare:test';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type { ConnectResponse, SignalSource } from '../src/shared/types';
import { callLlm } from '../src/worker/llm';
import { getAgent, getDepartment } from '../src/worker/repo';
import { getSettings } from '../src/worker/lib';
import type { Env } from '../src/worker/types';

const env = testEnv as unknown as Env;
const BASE = 'https://headcount.test';
let cookie = '';

async function call<T = Record<string, unknown>>(
  path: string,
  { body, method, headers = {} }: { body?: unknown; method?: string; headers?: Record<string, string> } = {},
) {
  const res = await SELF.fetch(`${BASE}${path}`, {
    method: method ?? (body === undefined ? 'GET' : 'POST'),
    headers: { cookie, 'content-type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, data: (await res.json()) as T };
}

/** A request from another system: no session, only a token. */
const send = (token: string, body: unknown, key?: string) =>
  call<{ signal_id: string; run_ids: string[]; duplicate: boolean; error?: string }>('/api/signals', {
    body,
    headers: { cookie: '', authorization: `Bearer ${token}`, ...(key ? { 'idempotency-key': key } : {}) },
  });

const create = (name: string, mask?: boolean) =>
  call<{ source: SignalSource; token: string }>('/api/sources', { body: { name, mask } });

const signal = (id: string) =>
  env.DB.prepare('SELECT source, title, body, subject, payload FROM signals WHERE id = ?')
    .bind(id)
    .first<{ source: string; title: string; body: string; subject: string; payload: string }>();

beforeAll(async () => {
  const res = await SELF.fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-passcode' }),
  });
  cookie = res.headers.get('set-cookie')!.split(';')[0]!;
});

describe('connected tools', () => {
  it('gives each tool its own token, cleans what it sends, and stores only a hash', async () => {
    const made = await create('Helpdesk');
    expect(made.status).toBe(201);
    expect(made.data.token).toMatch(/^hcs_[\w-]{43}$/);
    const stored = await env.DB.prepare('SELECT token_hash FROM signal_sources').first<{ token_hash: string }>();
    expect(made.data.token).not.toContain(stored!.token_hash);

    const sent = await send(made.data.token, {
      type: 'ticket.created',
      source: 'someone else',
      title: 'Call +34 600 123 456',
      body: 'maya@example.com',
      subject: 'maya@example.com',
      payload: { phone: '600123456' },
    });
    expect(sent.status).toBe(202);
    expect(sent.data.run_ids).toHaveLength(1);
    expect(await signal(sent.data.signal_id)).toEqual({
      source: 'Helpdesk',
      title: 'Call [number]',
      body: '[email]',
      subject: '[email]',
      payload: '{}',
    });
  });

  it('keeps one tool’s ids apart from another’s, and can leave text as sent', async () => {
    const a = (await create('A', false)).data.token;
    const b = (await create('B')).data.token;
    const ticket = { type: 'lead.added', title: 'mail a@example.com' };
    const first = await send(a, ticket, '1');
    expect((await signal(first.data.signal_id))!.title).toBe('mail a@example.com');
    expect((await send(a, ticket, '1')).data.duplicate).toBe(true);
    expect((await send(b, ticket, '1')).data.duplicate).toBe(false);
  });

  it('opens signals and the connect contract, but not the console, and stops working once removed', async () => {
    const { source, token } = (await create('Temporary')).data;
    const headers = { cookie: '', authorization: `Bearer ${token}` };
    expect((await call('/api/connect/v1/decisions', { headers })).status).toBe(200);
    for (const path of ['/api/connect', '/api/runs', '/api/settings'])
      expect((await call(path, { headers })).status).toBe(401);
    expect((await call('/api/signals/import', { headers, body: {} })).status).toBe(401);
    const firstUsed = await env.DB.prepare('SELECT last_used_at FROM signal_sources WHERE id = ?')
      .bind(source.id)
      .first<{ last_used_at: string | null }>();
    await call('/api/connect/v1/decisions', { headers });
    const secondUsed = await env.DB.prepare('SELECT last_used_at FROM signal_sources WHERE id = ?')
      .bind(source.id)
      .first<{ last_used_at: string | null }>();
    expect(secondUsed!.last_used_at).toBe(firstUsed!.last_used_at);
    await env.DB.prepare('UPDATE request_limits SET count = 120, reset_at = ? WHERE scope = ?')
      .bind(new Date(Date.now() + 60_000).toISOString(), `product:${source.id}`)
      .run();
    const limited = await SELF.fetch(`${BASE}/api/connect/v1/decisions`, { headers });
    expect(limited.status).toBe(429);
    expect(limited.headers.get('retry-after')).toBeTruthy();
    await env.DB.prepare('DELETE FROM request_limits WHERE scope = ?').bind(`product:${source.id}`).run();
    expect((await call(`/api/sources/${source.id}`, { method: 'DELETE' })).status).toBe(200);
    expect((await send(token, { type: 'lead.added', title: 'x' })).status).toBe(401);
    expect((await call('/api/connect/v1/decisions', { headers })).status).toBe(401);
    expect((await call(`/api/sources/${source.id}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('refuses names that are taken or reserved', async () => {
    await create('Shop');
    expect((await create('shop')).status).toBe(409);
    expect((await create('Import')).status).toBe(400);
    expect((await create('')).status).toBe(400);
  });
});

describe('importing rows', () => {
  const items = [
    { title: 'Notion · 10 USD', body: '', subject: null, n: 0 },
    { title: 'Notion · 10 USD', body: '', subject: null, n: 1 },
  ];
  const count = () => env.DB.prepare("SELECT COUNT(*) AS n FROM signals WHERE source = 'import'").first<number>('n');

  it('stores them once without starting runs', async () => {
    const runs = () => env.DB.prepare('SELECT COUNT(*) AS n FROM runs').first<number>('n');
    const before = await runs();
    const body = { type: 'charge.created', items };
    expect((await call('/api/signals/import', { body })).data).toEqual({ imported: 2, duplicates: 0 });
    expect((await call('/api/signals/import', { body })).data).toEqual({ imported: 0, duplicates: 2 });
    expect(await runs()).toBe(before);
    expect(await count()).toBe(2);
  });

  it('checks every row', async () => {
    for (const body of [
      { type: 'nope', items },
      { type: 'lead.added', items: [] },
      { type: 'lead.added', items: Array(101).fill(items[0]) },
      { type: 'lead.added', items: [{ title: ' ' }] },
    ])
      expect((await call('/api/signals/import', { body })).status).toBe(400);
  });

  it('does not use up the limit on incoming signals', async () => {
    const many = Array.from({ length: 70 }, (_, i) => ({ title: `Lead ${i}`, n: 0 }));
    await call('/api/signals/import', { body: { type: 'lead.added', items: many } });
    const sent = await call<{ signal_id: string }>('/api/signals', {
      body: { type: 'lead.added', title: 'Real', source: 'import' },
    });
    expect(sent.status).toBe(202);
    expect((await signal(sent.data.signal_id))!.source).toBe('api');
  });
});

describe('setup checklist and company notes', () => {
  it('reports what is left to do', async () => {
    const { data } = await call<ConnectResponse>('/api/connect');
    expect(data.checklist).toEqual({
      live_model: false,
      facts: false,
      source: true,
      first_event: true,
      agent: true,
      approve_all: true,
    });
    expect(data.sources.length).toBeGreaterThan(0);
    expect(data.recent.every((s) => s.source !== 'import')).toBe(true);
  });

  it('sends the company notes to every agent', async () => {
    const saved = await call('/api/settings', { method: 'PATCH', body: { company_notes: 'We close on Fridays.' } });
    expect(saved.status).toBe(200);
    expect((await call<ConnectResponse>('/api/connect')).data.checklist.facts).toBe(true);
    const tooLong = { company_notes: 'x'.repeat(4001) };
    expect((await call('/api/settings', { method: 'PATCH', body: tooLong })).status).toBe(400);

    const ai = vi.fn().mockResolvedValue({ response: '{"summary":"ok","output":"ok","artifacts":[],"gate":null}' });
    await callLlm({
      env: { ...env, AI: { run: ai } },
      settings: { ...(await getSettings(env)), provider: 'workers_ai' },
      agent: (await getAgent(env, 'finance-charges'))!,
      dept: (await getDepartment(env, 'finance'))!,
      run: { id: 'r', trigger: 'manual', trigger_ref: null },
      input: '',
      signalLines: [],
      onUsage: async () => undefined,
    });
    expect(ai.mock.calls[0]![1].messages[1].content).toContain('We close on Fridays.');
  });
});
