/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { Validator, type Schema } from '@cfworker/json-schema';
import { expect, it } from 'vitest';
import openapi from '../docs/openapi.json';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import type { Env } from '../src/worker/types';

const env: Env = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: undefined,
  ACTION_WEBHOOK_URL: undefined,
};

type Operation = { responses: Record<string, { content?: Record<string, { schema: unknown }> }> };
const paths = openapi.paths as unknown as Record<string, Record<string, Operation>>;
const checked = new Set<string>();

/** Call an endpoint and check the body against what openapi.json promises for that status. */
async function call(route: string, id = '', body?: unknown, query = '', using: Env = env) {
  const [method, path] = route.split(' ') as [string, string];
  // Setup happens before there is anything to sign a session with.
  const { token } =
    route === 'POST /api/auth/setup' ? { token: '' } : await createSessionToken(using, undefined, 'default');
  const res = await app.request(
    path.replace('{id}', id) + query,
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
  const fresh: Env = { ...env, APP_PASSWORD: undefined, SETUP_CODE: 'one-time-setup-code-123' };
  await call('POST /api/auth/setup', '', { code: fresh.SETUP_CODE, password: 'a-long-passcode' }, '', fresh);

  await call('PATCH /api/departments/{id}', 'support', { notes: 'A note.' });
  await call('PATCH /api/agents/{id}', 'support-docs', { schedule_cron: '0 7 * * *' });
  const { run } = await call('POST /api/agents/{id}/run', 'support-reply', { input: 'Refund my $49' });
  await call('GET /api/runs/{id}', run.id);
  const pending = await call('GET /api/approvals');
  const approval = pending.items.find((a: { run_id: string }) => a.run_id === run.id);
  await call('POST /api/approvals/{id}/decide', approval.id, { decision: 'approved' });
  await call('POST /api/runs/{id}/evaluate', run.id, { score: 4, verdict: 'good' });
  await call('POST /api/runs/{id}/rerun', run.id);

  const queued: Env = { ...env, RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'] };
  const waiting = await call('POST /api/agents/{id}/run', 'support-tag', {}, '', queued);
  await call('POST /api/runs/{id}/cancel', waiting.run.id);

  // A delivery that failed, so that there is one to retry.
  const hooked: Env = { ...env, ACTION_WEBHOOK_URL: 'https://hooks.invalid/a', ACTION_WEBHOOK_SECRET: 's' };
  await env.DB.prepare("UPDATE approvals SET delivery_status = 'failed' WHERE id = ?").bind(approval.id).run();
  await call('POST /api/approvals/{id}/redeliver', approval.id, undefined, '', hooked);

  await call('POST /api/signals', '', { type: 'lead.added', title: 'A lead' });
  await call('POST /api/signals/import', '', { type: 'lead.added', items: [{ title: 'Imported' }] });
  const { source } = await call('POST /api/sources', '', { name: 'Schema' });
  await call('GET /api/connect');
  await call('DELETE /api/sources/{id}', source.id);
  await call('POST /api/scheduler/tick');
  for (const route of ['overview', 'org', 'runs', 'approvals', 'schedule', 'performance', 'settings'])
    await call(`GET /api/${route}`);
  await call('GET /api/approvals', '', undefined, '?status=decided');
  await call('PATCH /api/settings', '', { owner_name: 'Sam' });
  await call('DELETE /api/demo');
  await call('GET /api/security/events');
  await env.DB.prepare(
    "INSERT INTO security_quarantine (tenant_id, id, correlation_id, source, content_kind, classification, risk_score, content) VALUES ('default', 'quar-schema', 'corr-schema', 'test', 'signal', 'SUSPICIOUS', 0.5, 'redacted')",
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
