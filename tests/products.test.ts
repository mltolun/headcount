/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import { executeRun, purgeOldData } from '../src/worker/engine';
import { setSetting } from '../src/worker/lib';
import type { Env } from '../src/worker/types';

// Runs wait in the queue, so each test decides when they execute.
const base: Env = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'],
  ACTION_WEBHOOK_URL: 'https://hooks.example/actions',
  ACTION_WEBHOOK_SECRET: 'webhook-secret',
};

/* eslint-disable @typescript-eslint/no-explicit-any */
async function call(method: string, path: string, body?: unknown, token?: string, env = base) {
  const session = token ? null : await createSessionToken(base);
  const auth: Record<string, string> = token
    ? { authorization: `Bearer ${token}` }
    : { cookie: `hc_session=${session!.token}` };
  const res = await app.request(
    path,
    {
      method,
      headers: { 'content-type': 'application/json', ...auth },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: res.status, data: (await res.json()) as any };
}

const MANIFEST = {
  events: [{ type: 'org.example.contact', department: 'support', description: 'Contact form' }],
  operations: [
    {
      name: 'email.reply',
      description: 'Reply by email',
      params: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: { text: { type: 'string', maxLength: 4000 } },
      },
    },
  ],
};

const event = (n: number) => ({
  specversion: '1.0',
  id: `contact-${n}`,
  source: 'urn:product:example',
  type: 'org.example.contact',
  subject: `message/${n}`,
  data: { title: 'Wrong opening hours', text: 'The hours shown are wrong.', version: '1', language: 'es' },
});

/** Give an agent the product's contact messages, and switch it on. */
async function give(agent: string, source_id: string, operations: string[]) {
  const work = { feed: 'event', source_id, type: 'org.example.contact', operations };
  expect((await call('POST', `/api/agents/${agent}/add`, work)).status).toBe(200);
  await call('PATCH', `/api/agents/${agent}`, { enabled: true });
}

let made = 0;
/** A product with its manifest sent, the agent chosen, and the operation switched on. */
async function product() {
  const created = await call('POST', '/api/sources', { name: `Product ${++made}` });
  const { token, source } = created.data as { token: string; source: { id: string } };
  await call('PUT', '/api/connect/v1/manifest', MANIFEST, token);
  await give('support-reply', source.id, ['email.reply']);
  return { token, id: source.id };
}

/** Send an event and let its agent work, then return the approval it opened. */
async function draft(token: string, n: number, env = base) {
  expect((await call('POST', '/api/connect/v1/events', event(n), token)).status).toBe(202);
  const run = await base.DB.prepare(
    "SELECT r.id FROM runs r JOIN signals s ON r.trigger_ref = 'signal:' || s.id WHERE s.record = ? ORDER BY r.rowid DESC",
  )
    .bind(`message/${n}`)
    .first<{ id: string }>();
  await executeRun(env, run!.id);
  const detail = await call('GET', `/api/runs/${run!.id}`);
  return detail.data.run.approval as { id: string; title: string; operations: any[] };
}

const decisions = async (token: string) =>
  (await call('GET', '/api/connect/v1/decisions', undefined, token)).data.decisions as any[];

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
});

describe('a connected product', () => {
  it('gets the edited reply, once it is approved, and closes it', async () => {
    const { token } = await product();
    const approval = await draft(token, 1);
    expect(approval.operations).toMatchObject([{ name: 'email.reply', record: 'message/1' }]);
    expect(await decisions(token)).toEqual([]);

    const decided = await call('POST', `/api/approvals/${approval.id}/decide`, {
      decision: 'approved',
      operations: [{ id: approval.operations[0].id, params: { text: 'Ya está corregido.' } }],
    });
    expect(decided.status).toBe(200);
    // It fetches its own decisions, so nothing goes to the webhook as well.
    expect(decided.data.delivery).toBeNull();

    const [decision] = await decisions(token);
    expect(decision).toMatchObject({
      decision: 'approved',
      event_id: 'contact-1',
      subject: 'message/1',
      version: '1',
      operations: [{ name: 'email.reply', params: { text: 'Ya está corregido.' } }],
    });

    const operation_id = decision.operations[0].id;
    const report = (body: object) => call('POST', '/api/connect/v1/results', { operation_id, ...body }, token);
    await report({ status: 'failed', retryable: true, detail: 'Mail service down' });
    expect(await decisions(token)).toHaveLength(1);
    await report({ status: 'done' });
    expect(await decisions(token)).toEqual([]);
    // A repeat changes nothing: the first final result wins.
    await report({ status: 'failed' });
    const shown = await call('GET', '/api/approvals?status=decided');
    expect(shown.data.items.find((a: any) => a.id === approval.id).operations[0].status).toBe('done');
  });

  it('accepts an event once', async () => {
    const { token } = await product();
    await draft(token, 2);
    expect((await call('POST', '/api/connect/v1/events', event(2), token)).status).toBe(200);
  });

  it('hears about a rejection, with nothing to carry out', async () => {
    const { token } = await product();
    const approval = await draft(token, 3);
    await call('POST', `/api/approvals/${approval.id}/decide`, { decision: 'rejected' });
    expect(await decisions(token)).toMatchObject([
      { decision: 'rejected', subject: 'message/3', operations: [{ name: 'none', params: {} }] },
    ]);
  });

  it('refuses an edit that does not match the declared fields', async () => {
    const { token } = await product();
    const approval = await draft(token, 4);
    const refused = await call('POST', `/api/approvals/${approval.id}/decide`, {
      decision: 'approved',
      operations: [{ id: approval.operations[0].id, params: { text: 'Hi', to: 'someone@else.test' } }],
    });
    expect(refused.status).toBe(400);
    expect(await decisions(token)).toEqual([]);
  });

  it('keeps its events until the owner has switched things on', async () => {
    const created = await call('POST', '/api/sources', { name: 'Not set up' });
    const { token, source } = created.data;
    const sent = await call('PUT', '/api/connect/v1/manifest', MANIFEST, token);
    expect(sent.data.operations).toEqual([{ name: 'email.reply', enabled: false }]);
    expect((await call('POST', '/api/connect/v1/events', event(5), token)).status).toBe(503);
    await call('PATCH', `/api/sources/${source.id}/operations/email.reply`, { enabled: true });
    expect((await call('POST', '/api/connect/v1/events', event(5), token)).status).toBe(503);
    await give('support-reply', source.id, ['email.reply']);
    await call('PATCH', '/api/agents/support-reply', { enabled: false });
    // Another agent that only reads does not make up for the one that answers being off.
    await give('content-idea', source.id, []);
    expect((await call('POST', '/api/connect/v1/events', event(5), token)).status).toBe(503);
    await call('PATCH', '/api/agents/support-reply', { enabled: true });
    expect((await call('POST', '/api/connect/v1/events', event(5), token)).status).toBe(202);
  });

  it('starts every agent given the event, and lets only one propose an action', async () => {
    const { token, id } = await product();
    await give('content-idea', id, []);
    expect((await call('POST', '/api/connect/v1/events', event(11), token)).data).toBeTruthy();
    const { results } = await base.DB.prepare(
      `SELECT r.id, r.agent_id FROM runs r JOIN signals s ON r.trigger_ref = 'signal:' || s.id
       WHERE s.record = 'message/11' ORDER BY r.agent_id`,
    ).all<{ id: string; agent_id: string }>();
    expect(results.map((r) => r.agent_id)).toEqual(['content-idea', 'support-reply']);
    for (const run of results) await executeRun(base, run.id);
    const operations = async (run: string) =>
      ((await call('GET', `/api/runs/${run}`)).data.run.approval?.operations ?? []).length;
    expect(await operations(results[0]!.id)).toBe(0);
    expect(await operations(results[1]!.id)).toBe(1);

    // Handing the answers to another agent takes them from the first.
    await give('sales-first-touch', id, ['email.reply']);
    const { data } = await call('GET', '/api/connect');
    const agents = data.sources.find((s: any) => s.id === id).events[0].agents;
    expect(agents.filter((a: any) => a.acts).map((a: any) => a.id)).toEqual(['sales-first-touch']);
  });

  it('counts its events as signals that other agents can read', async () => {
    const before = (await call('GET', '/api/org')).data.readable['ticket.created'] ?? 0;
    const { token } = await product();
    await draft(token, 12);
    expect((await call('GET', '/api/org')).data.readable['ticket.created']).toBe(before + 1);
  });

  it('switches a changed operation off again', async () => {
    const { token } = await product();
    const approval = await draft(token, 6);
    const same = await call('PUT', '/api/connect/v1/manifest', MANIFEST, token);
    expect(same.data.operations[0].enabled).toBe(true);
    const wider = { ...MANIFEST, operations: [{ ...MANIFEST.operations[0], description: 'Email anyone' }] };
    const changed = await call('PUT', '/api/connect/v1/manifest', wider, token);
    expect(changed.data.operations[0].enabled).toBe(false);
    expect((await call('POST', `/api/approvals/${approval.id}/decide`, { decision: 'approved' })).status).toBe(409);
  });

  it('sees only its own decisions, and nothing else of the console', async () => {
    const first = await product();
    const second = await product();
    const approval = await draft(first.token, 7);
    await call('POST', `/api/approvals/${approval.id}/decide`, { decision: 'approved' });
    expect(await decisions(second.token)).toEqual([]);
    const [{ operations }] = await decisions(first.token);
    const other = await call(
      'POST',
      '/api/connect/v1/results',
      { operation_id: operations[0].id, status: 'done' },
      second.token,
    );
    expect(other.status).toBe(404);
    expect((await call('GET', '/api/approvals', undefined, first.token)).status).toBe(401);
    expect((await call('GET', '/api/connect/v1/decisions')).status).toBe(401);
  });

  it('keeps an unreported decision past retention, and erases a record on request', async () => {
    const { token } = await product();
    const approval = await draft(token, 8);
    await call('POST', `/api/approvals/${approval.id}/decide`, { decision: 'approved' });
    await purgeOldData(base, 1, new Date(Date.now() + 3 * 86400_000));
    expect(await decisions(token)).toHaveLength(1);

    const kept = await draft(token, 9);
    const erased = await call('DELETE', '/api/connect/v1/subjects/message/9', undefined, token);
    expect(erased.data).toEqual({ erased: 1 });
    expect((await call('POST', `/api/approvals/${kept.id}/decide`, { decision: 'approved' })).status).toBe(404);
  });

  it('accepts a live answer only for what was declared', async () => {
    const { token } = await product();
    await setSetting(base, 'provider', 'workers_ai');
    const live: Env = {
      ...base,
      AI: {
        run: async () => ({
          response: JSON.stringify({
            summary: 'Drafted a reply',
            output: 'Drafted',
            artifacts: [],
            gate: null,
            operations: [
              { name: 'database.drop', params: {} },
              { name: 'email.reply', params: { text: 'Gracias, lo revisamos.' } },
            ],
          }),
          usage: { prompt_tokens: 10, completion_tokens: 10 },
        }),
      },
    };
    const approval = await draft(token, 10, live);
    expect(approval.operations.map((o) => o.name)).toEqual(['email.reply']);
  });
});
