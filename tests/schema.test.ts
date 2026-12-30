/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { Validator, type Schema } from '@cfworker/json-schema';
import { expect, it, vi } from 'vitest';
import openapi from '../docs/openapi.json';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import type { Env } from '../src/worker/types';

const env: Env = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: undefined,
};

type Operation = { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
const paths = openapi.paths as unknown as Record<string, Record<string, Operation>>;
const checked = new Set<string>();

/** Call an endpoint and check the body against what openapi.json promises for that status. */
async function call(route: string, id = '', body?: unknown, query = '', using: Env = env, last = '') {
  const [method, path] = route.split(' ') as [string, string];
  // Setup happens before there is anything to sign a session with.
  const { token } = route === 'POST /api/auth/setup' ? { token: '' } : await createSessionToken(using);
  const res = await app.request(
    path
      .replace('{id}', id)
      .replace(/\{(name|type)\}/, last)
      .replace('{agent}', 'support-reply') + query,
    {
      method,
      headers: { cookie: `hc_session=${token}`, 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    using,
  );
  const data = (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
  const schema = paths[path]![method.toLowerCase()]!.responses[String(res.status)]?.content?.['application/json']
    ?.schema as Schema | undefined;
  expect(schema, `${route} answered ${res.status}: ${JSON.stringify(data)}`).toBeDefined();
  const result = new Validator({ ...schema, components: openapi.components } as Schema, '2020-12', false).validate(
    data,
  );
  expect(result.errors, route).toEqual([]);
  checked.add(route);
  return data;
}

it('answers every JSON endpoint as described', async () => {
  await call('GET /api/health');
  await call('GET /api/auth/me');
  await call('POST /api/auth/login', '', { password: 'test-passcode' });
  await call('POST /api/auth/logout');
  await call('POST /api/auth/logout-all');
  const fresh: Env = { ...env, APP_PASSWORD: undefined, SETUP_CODE: 'one-time-setup-code-123' };
  await call('POST /api/auth/setup', '', { code: fresh.SETUP_CODE, password: 'a-long-passcode' }, '', fresh);

  await call('PATCH /api/departments/{id}', 'support', { notes: 'A note.' });
  await call('PATCH /api/agents/{id}', 'research-brief', { schedule_cron: '0 7 * * *' });
  const { run } = await call('POST /api/agents/{id}/run', 'support-reply', { input: 'Refund my $49' });
  await call('GET /api/runs/{id}', run.id);
  const pending = await call('GET /api/approvals');
  const approval = pending.items.find((a: { run_id: string }) => a.run_id === run.id);
  await call('POST /api/approvals/{id}/decide', approval.id, { decision: 'approved' });
  await call('POST /api/runs/{id}/evaluate', run.id, { score: 4, verdict: 'good' });
  await call('POST /api/runs/{id}/evaluate', run.id, { score: 2, verdict: 'needs_work', note: 'Keep it shorter.' });
  const improved = await call('POST /api/agents/{id}/improve', 'support-reply');
  expect(improved.review.status).toBe('pending');
  await call('GET /api/improvements');
  await call('POST /api/improvements/{id}/apply', improved.review.id);
  await call('POST /api/runs/{id}/evaluate', run.id, { score: 3, verdict: 'needs_work', note: 'Still too long.' });
  const second = await call('POST /api/agents/{id}/improve', 'support-reply');
  await call('POST /api/improvements/{id}/dismiss', second.review.id);
  await call('GET /api/improvements', '', undefined, '?status=all');
  await call('POST /api/runs/{id}/rerun', run.id);

  const queued: Env = { ...env, RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'] };
  const waiting = await call('POST /api/agents/{id}/run', 'content-idea', {}, '', queued);
  await call('POST /api/runs/{id}/cancel', waiting.run.id);

  await call('POST /api/signals/import', '', { type: 'lead.added', items: [{ title: 'Imported' }] });

  const knowledge = await call('POST /api/knowledge', '', {
    title: 'Refund policy',
    body: 'Refunds are available within 30 days of purchase.',
    department_id: 'support',
  });
  await call('GET /api/knowledge');
  await call('POST /api/knowledge/search', '', { query: 'refund' });
  await call('DELETE /api/knowledge/{id}', knowledge.document.id);

  const table = await call('POST /api/data/tables', '', {
    name: 'Orders',
    department_id: 'support',
    csv: 'customer,amount\nMaya,49\n',
  });
  await call('GET /api/data/tables');
  await call('POST /api/data/query', '', { table: 'Orders', filter: { customer: 'Maya' } });
  await call('DELETE /api/data/tables/{id}', table.table.id);

  const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    if (url.includes('duckduckgo')) {
      return new Response(
        '<a class="result__a" href="https://example.com/a">Example result</a><a class="result__snippet">A snippet</a>',
        { status: 200, headers: { 'content-type': 'text/html' } },
      );
    }
    if (url.startsWith('https://example.com')) {
      return new Response('<html><head><title>Example</title></head><body><p>Hello web</p></body></html>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    }
    return new Response('unexpected', { status: 500 });
  });
  try {
    await call('POST /api/web/search', '', { query: 'headcount agents' });
    await call('POST /api/web/fetch', '', { url: 'https://example.com/page' });
  } finally {
    fetchMock.mockRestore();
  }

  const handoff = await call('POST /api/handoffs', '', {
    from_agent_id: 'research-brief',
    to_agent_id: 'content-draft',
  });
  await call('GET /api/handoffs');
  await call('DELETE /api/handoffs/{id}', handoff.handoff.id);
  await call('GET /api/outcomes');
  await call('POST /api/runs/{id}/outcome', run.id, { status: 'executed', detail: 'Sent by the app.' });

  const { source } = await call('POST /api/sources', '', { name: 'Schema' });
  await call('GET /api/connect');
  await call('DELETE /api/sources/{id}', source.id);

  // A product, from its manifest to its result.
  const made = await call('POST /api/sources', '', { name: 'Product' });
  const bearer = { authorization: `Bearer ${made.token}`, 'content-type': 'application/json' };
  const asProduct = async (route: string, path: string, body?: unknown) => {
    const method = route.split(' ')[0]!;
    const res = await app.request(
      path,
      { method, headers: bearer, body: body === undefined ? undefined : JSON.stringify(body) },
      env,
    );
    const data = (await res.json()) as Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
    const schema = paths[route.split(' ')[1]!]![method.toLowerCase()]!.responses[String(res.status)]!.content![
      'application/json'
    ]!.schema as Schema;
    const result = new Validator({ ...schema, components: openapi.components } as Schema, '2020-12', false).validate(
      data,
    );
    expect(result.errors, route).toEqual([]);
    checked.add(route);
    return data;
  };
  const sourceId = made.source.id as string;
  await asProduct('PUT /api/connect/v1/manifest', '/api/connect/v1/manifest', {
    lookup_url: 'https://example.com/lookup',
    events: [{ type: 'org.example.contact', department: 'support' }],
    operations: [
      {
        name: 'email.reply',
        description: 'Reply',
        params: { type: 'object', properties: { text: { type: 'string' } } },
      },
    ],
  });
  await call('PATCH /api/sources/{id}/operations/{name}', sourceId, { enabled: true }, '', env, 'email.reply');
  const work = { feed: 'event', source_id: sourceId, type: 'org.example.contact', operations: ['email.reply'] };
  await call('POST /api/agents/{id}/add', 'support-reply', work);
  await asProduct('POST /api/connect/v1/events', '/api/connect/v1/events', {
    specversion: '1.0',
    id: 'one',
    source: 'urn:product:example',
    type: 'org.example.contact',
    subject: 'message/1',
    data: { title: 'Hello' },
  });
  const opened = (await call('GET /api/approvals')).items.find((a: { operations?: unknown }) => a.operations);
  await call('POST /api/approvals/{id}/decide', opened.id, { decision: 'approved' });
  const { decisions } = await asProduct('GET /api/connect/v1/decisions', '/api/connect/v1/decisions');
  await asProduct('POST /api/connect/v1/results', '/api/connect/v1/results', {
    operation_id: decisions[0].operations[0].id,
    status: 'done',
  });
  await asProduct('PUT /api/connect/v1/subjects/{type}/{id}/context', '/api/connect/v1/subjects/message/1/context', {
    summary: 'A bounded context note',
    facts: { plan: 'Pro' },
  });
  await asProduct('DELETE /api/connect/v1/subjects/{type}/{id}', '/api/connect/v1/subjects/message/1');
  await call('POST /api/sources/{id}/rotate', sourceId, {});
  await call('POST /api/sources/{id}/revoke-previous', sourceId, {});
  await call(
    'DELETE /api/sources/{id}/events/{type}/agents/{agent}',
    sourceId,
    undefined,
    '',
    env,
    'org.example.contact',
  );
  await call('POST /api/scheduler/tick');
  for (const route of ['overview', 'org', 'runs', 'approvals', 'schedule', 'performance', 'settings'])
    await call(`GET /api/${route}`);
  await call('GET /api/approvals', '', undefined, '?status=decided');
  await call('PATCH /api/settings', '', { owner_name: 'Sam' });
  await call('DELETE /api/demo');
  await call('POST /api/start', '', { org_name: 'Acme', owner_name: 'Sam', timezone: 'UTC' });
  await call('POST /api/agents/{id}/add', 'content-idea', { feed: 'manual' });
  await call('DELETE /api/agents/{id}', 'content-idea');
  const custom = await call('POST /api/agents', '', {
    department_id: 'support',
    name: 'Case clerk',
    job: 'drafts replies to configured cases',
    role: 'Draft a reply from the notes and the event text.',
    gate_mode: 'always',
  });
  const caseSource = await call('POST /api/sources', '', { name: 'Case product' });
  await call('POST /api/sources/{id}/cases', caseSource.source.id, {
    type: 'org.example.case.received',
    description: 'Configured case',
    department: 'support',
    kind: 'ticket.created',
    operation: { name: 'email.reply', description: 'Reply to the sender' },
  });
  await call('POST /api/agents/{id}/add', custom.agent.id, {
    feed: 'event',
    source_id: caseSource.source.id,
    type: 'org.example.case.received',
    operations: ['email.reply'],
  });
  await call('POST /api/sources/{id}/cases', caseSource.source.id, {
    type: 'org.example.case.scheduled',
    description: 'Scheduled digest',
    department: 'research',
    operation: { name: 'digest.deliver', description: 'Deliver the digest' },
    agent: { mode: 'existing', id: 'research-brief' },
    trigger: 'schedule',
    schedule_cron: '0 8 * * 1',
    schedule_tz: 'UTC',
    record_type: 'digest',
  });
  await call(
    'PATCH /api/sources/{id}/events/{type}/schedule',
    caseSource.source.id,
    { schedule_cron: '0 9 * * 1' },
    '',
    env,
    'org.example.case.scheduled',
  );
  await call('GET /api/security/events');
  await env.DB.prepare(
    "INSERT INTO security_quarantine (id, correlation_id, source, content_kind, classification, risk_score, content) VALUES ('quar-schema', 'corr-schema', 'test', 'signal', 'SUSPICIOUS', 0.5, 'redacted')",
  ).run();
  const quarantine = await call('GET /api/security/quarantine');
  await call('POST /api/security/quarantine/{id}/review', quarantine.items[0].id, { decision: 'discard' });

  const described = Object.entries(paths).flatMap(([path, methods]) =>
    Object.entries(methods)
      .filter(([, op]) =>
        Object.entries(op.responses).some(([s, r]) => s.startsWith('2') && r.content?.['application/json']),
      )
      .map(([method]) => `${method.toUpperCase()} ${path}`),
  );
  expect([...checked].sort()).toEqual(described.sort());
});
