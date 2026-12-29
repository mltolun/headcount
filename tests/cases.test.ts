/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { withTemplateNever } from '../src/shared/agent-config';
import { getAgentTemplate } from '../src/shared/agent-templates';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import { createRun, executeRun } from '../src/worker/engine';
import { setSetting } from '../src/worker/lib';
import type { Env } from '../src/worker/types';

const base: Env = {
  ...(testEnv as unknown as Env),
  RUN_QUEUE: { send: async () => undefined } as unknown as Env['RUN_QUEUE'],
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

const customAgent = (name: string, extra: Record<string, unknown> = {}) =>
  call('POST', '/api/agents', {
    department_id: 'support',
    name,
    job: 'drafts replies to configured cases',
    role: 'Draft a reply from the notes and the event text. Say plainly what you do not know.',
    never: 'Promise a refund or anything the notes do not say.',
    gate_mode: 'always',
    ...extra,
  });

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await setSetting(base, 'provider', 'simulation');
});

describe('agents created from configuration', () => {
  it('creates a custom agent switched off, edits its profile, and shows it on the org chart', async () => {
    const made = await customAgent('Case clerk', { reads: ['ticket.created'], instructions: 'Be brief.' });
    expect(made.status).toBe(201);
    expect(made.data.agent).toMatchObject({
      custom: true,
      added: true,
      enabled: false,
      name: 'Case clerk',
      gate_mode: 'always',
      reads: ['ticket.created'],
      instructions: 'Be brief.',
    });
    const id = made.data.agent.id as string;
    const org = await call('GET', '/api/org');
    const support = org.data.departments.find((d: any) => d.id === 'support');
    expect(support.agents.some((a: any) => a.id === id)).toBe(true);
    expect(support.agents.find((a: any) => a.id === id).feed_warning).toBe('Nothing feeds this agent.');

    const updated = await call('PATCH', `/api/agents/${id}`, {
      name: 'Corrections clerk',
      job: 'drafts replies to school corrections',
      role: 'Draft a reply to the school that sent corrections. Never claim the changes were applied.',
      never: 'Invent a verification date.',
      gate_mode: 'advisory',
      reads: ['question.received'],
      week: true,
    });
    expect(updated.status).toBe(200);
    expect(updated.data.agent).toMatchObject({
      name: 'Corrections clerk',
      job: 'drafts replies to school corrections',
      gate_mode: 'advisory',
      reads: ['question.received'],
      week: true,
    });

    const removed = await call('DELETE', `/api/agents/${id}`);
    expect(removed.status).toBe(200);
    const after = await call('GET', '/api/org');
    expect(after.data.catalogue.some((a: any) => a.id === id)).toBe(false);
    const archived = await base.DB.prepare('SELECT added, enabled, archived_at FROM agents WHERE id = ?')
      .bind(id)
      .first<{ added: number; enabled: number; archived_at: string | null }>();
    expect(archived).toMatchObject({ added: 0, enabled: 0 });
    expect(archived?.archived_at).toBeTruthy();
  });

  it('fills a custom agent from a shared template and creates its event feed in one request', async () => {
    const source = await call('POST', '/api/sources', { name: 'Template tool' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    await call(
      'PUT',
      '/api/connect/v1/manifest',
      {
        product: 'example',
        events: [
          {
            type: 'org.example.template.received',
            department: 'support',
            description: 'Template event',
          },
        ],
        operations: [
          {
            name: 'email.reply',
            description: 'Reply',
            params: { type: 'object', properties: { text: { type: 'string' } } },
          },
        ],
      },
      token,
    );
    const created = await call('POST', '/api/agents', {
      template_id: 'help-doc-writer',
      feed: 'event',
      source_id: made.id,
      type: 'org.example.template.received',
      operations: ['email.reply'],
    });
    expect(created.status).toBe(201);
    expect(created.data.agent).toMatchObject({
      custom: true,
      added: true,
      enabled: false,
      name: 'Help doc writer',
      department_id: 'support',
      gate_mode: 'advisory',
      reads: ['ticket.created'],
      week: true,
      template_id: 'help-doc-writer',
      template_version: 1,
    });
    const assignment = await base.DB.prepare('SELECT acts FROM product_event_agents WHERE agent_id = ?')
      .bind(created.data.agent.id)
      .first<{ acts: number }>();
    expect(assignment?.acts).toBe(1);
    const operation = await base.DB.prepare(
      "SELECT enabled FROM product_operations WHERE source_id = ? AND name = 'email.reply'",
    )
      .bind(made.id)
      .first<{ enabled: number }>();
    expect(operation?.enabled).toBe(1);
  });

  it('keeps a template in a read-only department advisory', async () => {
    const created = await call('POST', '/api/agents', { template_id: 'review-reader' });
    expect(created.status).toBe(201);
    expect(created.data.agent).toMatchObject({
      department_id: 'research',
      gate_mode: 'advisory',
      template_id: 'review-reader',
    });
  });

  it('enforces the template contract on create and update without weakening it', async () => {
    const weakGate = await call('POST', '/api/agents', { template_id: 'followup-writer', gate_mode: 'advisory' });
    expect(weakGate.status).toBe(400);
    expect(weakGate.data.error).toContain('This template requires');

    const extraReads = await call('POST', '/api/agents', {
      template_id: 'help-doc-writer',
      name: 'Contract check writer',
      reads: ['lead.added'],
    });
    expect(extraReads.status).toBe(400);
    expect(extraReads.data.error).toContain('only reads the signals');

    const replacedNever = await call('POST', '/api/agents', {
      template_id: 'followup-writer',
      never: 'Be careful with customers.',
    });
    expect(replacedNever.status).toBe(400);
    expect(replacedNever.data.error).toContain('Keep the template limits');

    const wrongDepartment = await call('POST', '/api/agents', {
      template_id: 'followup-writer',
      department_id: 'support',
    });
    expect(wrongDepartment.status).toBe(400);
    expect(wrongDepartment.data.error).toContain('another department');

    const template = getAgentTemplate('followup-writer')!;
    const created = await call('POST', '/api/agents', {
      template_id: 'followup-writer',
      never: withTemplateNever(template.never, 'Never mention a competitor.'),
    });
    expect(created.status).toBe(201);
    expect(created.data.agent.never).toContain('Additional limits: Never mention a competitor.');
    const id = created.data.agent.id as string;

    expect((await call('PATCH', `/api/agents/${id}`, { gate_mode: 'advisory' })).status).toBe(400);
    expect((await call('PATCH', `/api/agents/${id}`, { reads: ['question.received'] })).status).toBe(400);
    expect((await call('PATCH', `/api/agents/${id}`, { never: 'Be careful.' })).status).toBe(400);
    expect((await call('PATCH', `/api/agents/${id}`, { gate_mode: 'always' })).status).toBe(200);
    expect(
      (await call('PATCH', `/api/agents/${id}`, { role: 'Draft one short follow-up with no new offer.' })).status,
    ).toBe(200);
  });

  it('validates configuration and keeps built-in roles fixed', async () => {
    expect((await customAgent('X')).status).toBe(400);
    expect((await customAgent('Bad reads', { reads: ['nope'] })).status).toBe(400);
    expect((await customAgent('Bad template', { template_id: 'missing' })).status).toBe(400);
    expect(
      (
        await customAgent('Bad mode', {
          department_id: 'research',
          gate_mode: 'always',
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await call('PATCH', '/api/agents/support-reply', {
          role: 'A different role',
        })
      ).status,
    ).toBe(400);
    expect((await customAgent('Good clerk')).status).toBe(201);
    expect((await customAgent('Good clerk')).status).toBe(409);
  });

  it('holds every run of a custom agent configured to always ask, and uses its role in a live prompt', async () => {
    const made = await customAgent('Always held clerk');
    const id = made.data.agent.id as string;
    await call('PATCH', `/api/agents/${id}`, { enabled: true });
    const run = await createRun(base, { agentId: id, trigger: 'manual' });
    await executeRun(base, run.id);
    const detail = await call('GET', `/api/runs/${run.id}`);
    expect(detail.data.run.status).toBe('waiting_approval');
    expect(detail.data.run.approval.title).toContain('Always held clerk');

    await setSetting(base, 'provider', 'workers_ai');
    let sent = '';
    const live: Env = {
      ...base,
      AI: {
        run: async (_model: string, params: { messages: { content: string }[] }) => {
          sent = params.messages.map((m) => m.content).join('\n');
          return { response: '{"summary":"Drafted","output":"Drafted","artifacts":[],"gate":null}' };
        },
      } as any,
    };
    const second = await createRun(live, { agentId: id, trigger: 'manual', input: 'A school sent a correction.' });
    await executeRun(live, second.id);
    expect(sent).toContain('Always held clerk');
    expect(sent).toContain('Draft a reply from the notes and the event text.');
    expect(sent).toContain('Promise a refund or anything the notes do not say.');
  });
});

describe('cases configured on a connected tool', () => {
  const manifest = (type: string) => ({
    product: 'example',
    events: [{ type, department: 'support', description: 'From the manifest' }],
    operations: [],
  });

  it('creates an event and action from configuration, starts its agent, and keeps the reply operation', async () => {
    const source = await call('POST', '/api/sources', { name: 'Website' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    const created = await call('POST', `/api/sources/${made.id}/cases`, {
      type: 'org.example.contact.received',
      description: 'Contact form message',
      department: 'support',
      kind: 'ticket.created',
      operation: {
        name: 'email.reply',
        description: 'Email the approved answer to the person who wrote',
      },
    });
    expect(created.status).toBe(201);
    expect(created.data).toMatchObject({
      event: {
        type: 'org.example.contact.received',
        department: 'support',
        kind: 'ticket.created',
        origin: 'owner',
      },
      operation: { name: 'email.reply', enabled: true, origin: 'owner' },
    });

    const clerk = await customAgent('Contact clerk');
    const agentId = clerk.data.agent.id as string;
    const assigned = await call('POST', `/api/agents/${agentId}/add`, {
      feed: 'event',
      source_id: made.id,
      type: 'org.example.contact.received',
      operations: ['email.reply'],
    });
    expect(assigned.status).toBe(200);
    await call('PATCH', `/api/agents/${agentId}`, { enabled: true });

    const event = {
      specversion: '1.0',
      id: 'contact-1',
      source: 'urn:product:website',
      type: 'org.example.contact.received',
      subject: 'contact_message/1',
      data: { title: 'Corrección de datos', text: 'El horario no es correcto.', language: 'es', version: '1' },
    };
    const sent = await call('POST', '/api/connect/v1/events', event, token);
    expect(sent.status).toBe(202);
    const row = await base.DB.prepare(
      "SELECT r.id FROM runs r JOIN signals s ON r.trigger_ref = 'signal:' || s.id WHERE s.record = ?",
    )
      .bind('contact_message/1')
      .first<{ id: string }>();
    await executeRun(base, row!.id);
    const run = await call('GET', `/api/runs/${row!.id}`);
    expect(run.data.run.status).toBe('waiting_approval');
    expect(run.data.run.approval.operations).toMatchObject([{ name: 'email.reply', record: 'contact_message/1' }]);

    // A later manifest from the tool does not remove or overwrite the configured case and action.
    expect((await call('PUT', '/api/connect/v1/manifest', manifest('org.example.other'), token)).status).toBe(200);
    const connect = await call('GET', '/api/connect');
    const listed = connect.data.sources.find((s: any) => s.id === made.id);
    expect(listed.events.map((e: any) => e.type)).toContain('org.example.contact.received');
    expect(listed.events.find((e: any) => e.type === 'org.example.contact.received').origin).toBe('owner');
    expect(listed.operations.find((o: any) => o.name === 'email.reply').origin).toBe('owner');
    expect(listed.events.some((e: any) => e.type === 'org.example.other')).toBe(true);
  });

  it('creates a case and its custom agent in one request', async () => {
    const source = await call('POST', '/api/sources', { name: 'One-step site' });
    const { source: made } = source.data as { token: string; source: { id: string } };
    const name = `Embedded clerk ${made.id.slice(-6)}`;
    const created = await call('POST', `/api/sources/${made.id}/cases`, {
      type: 'org.example.one_step',
      description: 'One-step message',
      department: 'support',
      kind: 'ticket.created',
      operation: { name: 'email.reply', description: 'Reply to the sender' },
      agent: {
        mode: 'custom',
        config: {
          name,
          job: 'drafts replies to website messages',
          role: 'Draft a reply to the message from the notes. Never invent an answer.',
          never: 'Promise a refund or a date that was not given.',
          gate_mode: 'always',
          reads: ['ticket.created'],
          week: false,
        },
      },
    });
    expect(created.status).toBe(201);
    expect(created.data.agent).toMatchObject({ name, enabled: false });
    const agent = await base.DB.prepare('SELECT added, enabled, custom FROM agents WHERE id = ?')
      .bind(created.data.agent.id)
      .first<{ added: number; enabled: number; custom: number }>();
    expect(agent).toEqual({ added: 1, enabled: 0, custom: 1 });
    const scope = await base.DB.prepare(
      `SELECT operation_name FROM product_event_agent_operations
       WHERE source_id = ? AND type = ? AND agent_id = ?`,
    )
      .bind(made.id, 'org.example.one_step', created.data.agent.id)
      .first<{ operation_name: string }>();
    expect(scope?.operation_name).toBe('email.reply');
  });

  it('rolls back the whole case when its agent cannot be created or does not belong there', async () => {
    const source = await call('POST', '/api/sources', { name: 'Atomic site' });
    const { source: made } = source.data as { token: string; source: { id: string } };
    const taken = `Taken clerk ${made.id.slice(-6)}`;
    expect((await customAgent(taken)).status).toBe(201);

    const failed = await call('POST', `/api/sources/${made.id}/cases`, {
      type: 'org.example.rollback',
      description: 'Rolled back message',
      department: 'support',
      kind: 'ticket.created',
      operation: { name: 'email.reply', description: 'Reply to the sender' },
      agent: {
        mode: 'custom',
        config: {
          name: taken,
          job: 'drafts replies',
          role: 'Draft a reply from the notes. Never invent an answer.',
          never: 'Promise a refund.',
          gate_mode: 'always',
        },
      },
    });
    expect(failed.status).toBe(409);
    const events = await base.DB.prepare('SELECT COUNT(*) AS n FROM product_events WHERE source_id = ?')
      .bind(made.id)
      .first<{ n: number }>();
    const operations = await base.DB.prepare('SELECT COUNT(*) AS n FROM product_operations WHERE source_id = ?')
      .bind(made.id)
      .first<{ n: number }>();
    expect(events?.n).toBe(0);
    expect(operations?.n).toBe(0);

    const wrongDepartment = await call('POST', `/api/sources/${made.id}/cases`, {
      type: 'org.example.wrong_department',
      description: 'Wrong handler',
      department: 'support',
      kind: 'ticket.created',
      agent: { mode: 'existing', id: 'sales-first-touch' },
    });
    expect(wrongDepartment.status).toBe(400);
    expect(wrongDepartment.data.error).toContain('department');
  });

  it('refuses a duplicate active team name even when it skips the availability check', async () => {
    const first = `Race clerk ${Date.now()}`;
    expect((await customAgent(first)).status).toBe(201);
    await expect(
      base.DB.prepare(
        `INSERT INTO agents (id, department_id, name, job, added, custom)
         VALUES (?, 'support', ?, 'drafts a reply', 1, 1)`,
      )
        .bind(`race-${Date.now()}`, first.toLowerCase())
        .run(),
    ).rejects.toThrow(/agent name taken/);
  });

  it('checks case configuration and leaves manifest-declared cases removable', async () => {
    const source = await call('POST', '/api/sources', { name: 'Another site' });
    const { token, source: made } = source.data as { token: string; source: { id: string } };
    const baseCase = {
      type: 'org.example.message',
      description: 'Message',
      department: 'support',
    };
    expect((await call('POST', `/api/sources/${made.id}/cases`, baseCase)).status).toBe(201);
    expect((await call('POST', `/api/sources/${made.id}/cases`, baseCase)).status).toBe(409);
    expect((await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, type: 'ticket.created' })).status).toBe(
      400,
    );
    expect(
      (await call('POST', `/api/sources/${made.id}/cases`, { ...baseCase, type: 'org.example.x', department: 'nope' }))
        .status,
    ).toBe(400);

    await call('PUT', '/api/connect/v1/manifest', manifest('org.example.message'), token);
    const connect = await call('GET', '/api/connect');
    const listed = connect.data.sources.find((s: any) => s.id === made.id);
    expect(listed.events.find((e: any) => e.type === 'org.example.message').origin).toBe('owner');

    // A manifest-only event disappears when the manifest drops it.
    expect((await call('PUT', '/api/connect/v1/manifest', manifest('org.example.temp'), token)).status).toBe(200);
    await call('PUT', '/api/connect/v1/manifest', manifest('org.example.other'), token);
    const after = await call('GET', '/api/connect');
    const events = after.data.sources.find((s: any) => s.id === made.id).events;
    expect(events.some((e: any) => e.type === 'org.example.temp')).toBe(false);
  });
});
