/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import { runScheduler } from '../src/worker/engine';
import { setSetting } from '../src/worker/lib';
import type { Env } from '../src/worker/types';

const base: Env = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: undefined,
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

const window = '2026-01-01T00:00:00.000Z';
const stamp = '20260101T000000Z';

async function makeDue(sourceId: string, type: string, at = window) {
  await base.DB.prepare('UPDATE product_events SET next_run_at = ? WHERE source_id = ? AND type = ?')
    .bind(at, sourceId, type)
    .run();
}

const decisions = async (token: string) =>
  (await call('GET', '/api/connect/v1/decisions', undefined, token)).data.decisions as any[];

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
  // Keep ordinary agent schedules out of these tests.
  await base.DB.prepare('UPDATE agents SET schedule_cron = NULL, next_run_at = NULL').run();
});

describe('scheduled connected cases', () => {
  it('creates a scheduled case in one request, drafts from signals, and delivers the approved post by polling', async () => {
    const source = await call('POST', '/api/sources', { name: 'Publisher' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    const created = await call('POST', `/api/sources/${made.id}/cases`, {
      type: 'org.example.content.weekly',
      description: 'Weekly post draft',
      department: 'content',
      kind: 'question.received',
      trigger: 'schedule',
      schedule_cron: '0 8 * * 1',
      schedule_tz: 'UTC',
      record_type: 'post',
      operation: { name: 'post.publish', description: 'Publish the approved post' },
      agent: { mode: 'existing', id: 'content-draft' },
    });
    expect(created.status).toBe(201);
    expect(created.data.event).toMatchObject({
      type: 'org.example.content.weekly',
      trigger: 'schedule',
      schedule_cron: '0 8 * * 1',
      schedule_tz: 'UTC',
      record_type: 'post',
      origin: 'owner',
    });
    expect(created.data.operation).toMatchObject({ name: 'post.publish', enabled: true });

    // A scheduled output type is not an incoming event endpoint.
    const refused = await call(
      'POST',
      '/api/connect/v1/events',
      {
        specversion: '1.0',
        id: 'wrong-way',
        source: 'urn:product:publisher',
        type: 'org.example.content.weekly',
        subject: 'post/1',
        data: { title: 'Should not arrive' },
      },
      token,
    );
    expect(refused.status).toBe(400);

    await call('PATCH', '/api/agents/content-draft', { enabled: true });
    await base.DB.prepare(
      `INSERT INTO signals (id, type, kind, source, title, body, created_at, security_classification, security_decision, security_risk_score)
       VALUES ('sig-sched-post', 'question.received', 'question.received', 'api', 'How do I export my notes?', '', ?, 'UNTRUSTED', 'ALLOW', 0)`,
    )
      .bind(new Date().toISOString())
      .run();
    await makeDue(made.id, 'org.example.content.weekly');

    const first = await runScheduler(base, new Date());
    expect(first).toMatchObject({ due: 1, errors: 0 });
    const run = await base.DB.prepare(
      `SELECT id, agent_id, trigger, scheduled_for, trigger_ref FROM runs WHERE trigger_ref LIKE 'case:%'`,
    ).first<{ id: string; agent_id: string; trigger: string; scheduled_for: string; trigger_ref: string }>();
    expect(run).toEqual({
      id: first.runIds[0],
      agent_id: 'content-draft',
      trigger: 'schedule',
      scheduled_for: window,
      trigger_ref: `case:${made.id}:org.example.content.weekly:${stamp}`,
    });
    // A second tick cannot claim the same window again.
    expect((await runScheduler(base, new Date())).due).toBe(0);

    const approval = (await call('GET', `/api/runs/${run!.id}`)).data.run.approval;
    expect(approval.operations).toMatchObject([
      { name: 'post.publish', record: `post/${stamp}`, params: { text: expect.any(String) } },
    ]);
    expect(await decisions(token)).toEqual([]);

    const decided = await call('POST', `/api/approvals/${approval.id}/decide`, {
      decision: 'approved',
      operations: [{ id: approval.operations[0].id, params: { text: 'Edited post.' } }],
    });
    expect(decided.status).toBe(200);
    const [decision] = await decisions(token);
    expect(decision).toMatchObject({
      decision: 'approved',
      event_id: `org.example.content.weekly@${stamp}`,
      subject: `post/${stamp}`,
      version: stamp,
      operations: [{ name: 'post.publish', params: { text: 'Edited post.' } }],
    });
    const reported = await call(
      'POST',
      '/api/connect/v1/results',
      { operation_id: decision.operations[0].id, status: 'done' },
      token,
    );
    expect(reported.status).toBe(200);
    expect(await decisions(token)).toEqual([]);
  });

  it('lets a manifest declare a scheduled output, lets the owner set its schedule, and shows it recent signals', async () => {
    const source = await call('POST', '/api/sources', { name: 'Digest' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    const manifest = await call(
      'PUT',
      '/api/connect/v1/manifest',
      {
        product: 'digest',
        events: [
          {
            type: 'org.example.digest.weekly',
            department: 'research',
            description: 'Weekly demand digest',
            trigger: 'schedule',
            record_type: 'digest',
          },
        ],
        operations: [
          {
            name: 'report.deliver',
            description: 'Deliver the approved report',
            params: {
              type: 'object',
              required: ['text'],
              additionalProperties: false,
              properties: { text: { type: 'string', maxLength: 4000 } },
            },
          },
        ],
      },
      token,
    );
    expect(manifest.status).toBe(200);
    const listed = (await call('GET', '/api/connect')).data.sources.find((s: any) => s.id === made.id);
    expect(listed.events[0]).toMatchObject({
      trigger: 'schedule',
      record_type: 'digest',
      schedule_cron: null,
    });
    expect(
      (
        await call('PATCH', `/api/sources/${made.id}/events/org.example.digest.weekly/schedule`, {
          schedule_cron: '0 8 * * 1',
          schedule_tz: 'Europe/Madrid',
        })
      ).status,
    ).toBe(200);
    const scheduled = (await call('GET', '/api/connect')).data.sources.find((s: any) => s.id === made.id).events[0];
    expect(scheduled).toMatchObject({
      schedule_cron: '0 8 * * 1',
      schedule_tz: 'Europe/Madrid',
      record_type: 'digest',
    });
    expect(scheduled.next_run_at).toBeTruthy();

    const assigned = await call('POST', '/api/agents/research-brief/add', {
      feed: 'event',
      source_id: made.id,
      type: 'org.example.digest.weekly',
      operations: ['report.deliver'],
      schedule_cron: '0 9 * * 2',
      schedule_tz: 'UTC',
    });
    expect(assigned.status).toBe(200);
    await call('PATCH', '/api/agents/research-brief', { enabled: true });

    await base.DB.prepare(
      `INSERT INTO signals (id, type, kind, source, title, body, created_at, security_classification, security_decision, security_risk_score)
       VALUES ('sig-sched-digest', 'question.received', 'question.received', 'api', 'Customers keep asking for SSO', '', ?, 'UNTRUSTED', 'ALLOW', 0)`,
    )
      .bind(new Date().toISOString())
      .run();
    await makeDue(made.id, 'org.example.digest.weekly');

    await setSetting(base, 'provider', 'workers_ai');
    let prompt = '';
    const live: Env = {
      ...base,
      AI: {
        run: async (_model: string, params: { messages: { content: string }[] }) => {
          prompt = params.messages.map((m) => m.content).join('\n');
          return {
            response: JSON.stringify({
              summary: 'Prepared the digest',
              output: 'Prepared the digest',
              artifacts: [{ kind: 'report', title: 'Digest', body: 'SSO came up most.' }],
              gate: null,
              operations: [{ name: 'report.deliver', params: { text: 'SSO came up most.' } }],
            }),
          };
        },
      } as any,
    };
    const tick = await runScheduler(live, new Date());
    expect(tick).toMatchObject({ due: 1, errors: 0 });
    expect(prompt).toContain('Customers keep asking for SSO');
    expect(prompt).toContain('scheduled output for a connected product');
    expect(prompt).toContain('report.deliver');
    const approval = (await call('GET', `/api/runs/${tick.runIds[0]}`)).data.run.approval;
    expect(approval.operations).toMatchObject([{ name: 'report.deliver', record: `digest/${stamp}` }]);
    await call('POST', `/api/approvals/${approval.id}/decide`, { decision: 'approved' });
    const [decision] = await decisions(token);
    expect(decision).toMatchObject({
      decision: 'approved',
      event_id: `org.example.digest.weekly@${stamp}`,
      subject: `digest/${stamp}`,
      operations: [{ name: 'report.deliver', params: { text: 'SSO came up most.' } }],
    });
  });

  it('tells the tool when a scheduled run is cancelled, and skips disabled cases', async () => {
    const source = await call('POST', '/api/sources', { name: 'Cancelled draft' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    expect(
      (
        await call('POST', `/api/sources/${made.id}/cases`, {
          type: 'org.example.cancel.weekly',
          description: 'Cancelled output',
          department: 'content',
          trigger: 'schedule',
          schedule_cron: '0 8 * * 1',
          schedule_tz: 'UTC',
          operation: { name: 'post.publish', description: 'Publish' },
          agent: { mode: 'existing', id: 'content-draft' },
        })
      ).status,
    ).toBe(201);
    await call('PATCH', '/api/agents/content-draft', { enabled: true });
    await makeDue(made.id, 'org.example.cancel.weekly');

    const queued: Env = {
      ...base,
      RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'],
    };
    const tick = await runScheduler(queued, new Date());
    expect(tick.due).toBe(1);
    expect((await call('POST', `/api/runs/${tick.runIds[0]}/cancel`)).status).toBe(200);
    expect(await decisions(token)).toMatchObject([
      {
        decision: 'cancelled',
        event_id: `org.example.cancel.weekly@${stamp}`,
        subject: `post/${stamp}`,
        operations: [{ name: 'none', params: {} }],
      },
    ]);

    // With its agent off, a due scheduled case advances without creating a run.
    await call('PATCH', '/api/agents/content-draft', { enabled: false });
    await makeDue(made.id, 'org.example.cancel.weekly', '2026-01-08T00:00:00.000Z');
    const skipped = await runScheduler(queued, new Date());
    expect(skipped.due).toBe(0);
    const stored = await base.DB.prepare('SELECT next_run_at FROM product_events WHERE source_id = ? AND type = ?')
      .bind(made.id, 'org.example.cancel.weekly')
      .first<{ next_run_at: string }>();
    expect(stored!.next_run_at).not.toBe('2026-01-08T00:00:00.000Z');
  });

  it('validates scheduled case settings and lets the owner change or clear a schedule', async () => {
    const source = await call('POST', '/api/sources', { name: 'Checks' });
    const { source: made } = source.data as { token: string; source: { id: string } };
    const baseCase = {
      type: 'org.example.check.weekly',
      description: 'Checked output',
      department: 'content',
      trigger: 'schedule',
      schedule_cron: '0 8 * * 1',
      schedule_tz: 'UTC',
      operation: { name: 'post.publish', description: 'Publish' },
      agent: { mode: 'existing', id: 'content-draft' },
    };
    expect(
      (await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, schedule_cron: 'not cron' })).status,
    ).toBe(400);
    expect((await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, operation: undefined })).status).toBe(
      400,
    );
    expect((await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, agent: undefined })).status).toBe(400);
    expect((await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, record_type: 'bad/type' })).status).toBe(
      400,
    );
    expect(
      (
        await call('POST', `/api/sources/${made.id}/cases`, {
          ...baseCase,
          type: 'org.example.incoming',
          trigger: 'event',
          operation: { name: 'message.send', description: 'Send the answer' },
          schedule_cron: undefined,
          schedule_tz: undefined,
          agent: undefined,
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await call('PATCH', `/api/sources/${made.id}/events/org.example.incoming/schedule`, {
          schedule_cron: '0 8 * * 1',
        })
      ).status,
    ).toBe(400);
    expect((await call('POST', `/api/sources/${made.id}/cases`, baseCase)).status).toBe(201);
    const schedule = async (body: unknown) =>
      call('PATCH', `/api/sources/${made.id}/events/org.example.check.weekly/schedule`, body);
    expect((await schedule({ record_type: 'bad/type' })).status).toBe(400);
    expect((await schedule({ record_type: 'digest' })).status).toBe(200);
    expect((await schedule({ schedule_cron: '' })).status).toBe(200);
    const cleared = await base.DB.prepare(
      'SELECT schedule_cron, next_run_at, record_type FROM product_events WHERE source_id = ? AND type = ?',
    )
      .bind(made.id, 'org.example.check.weekly')
      .first();
    expect(cleared).toEqual({ schedule_cron: null, next_run_at: null, record_type: 'digest' });

    const manifestSource = await call('POST', '/api/sources', { name: 'Manifest check' });
    const badManifest = await call(
      'PUT',
      '/api/connect/v1/manifest',
      {
        events: [{ type: 'org.example.no_record', department: 'content', trigger: 'schedule' }],
        operations: [],
      },
      manifestSource.data.token,
    );
    expect(badManifest.status).toBe(400);
  });
});
