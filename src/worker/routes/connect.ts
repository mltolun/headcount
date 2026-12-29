import type { Schema } from '@cfworker/json-schema';
import { profileOf } from '@shared/agents';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { IMPORT_BATCH, type ImportItem } from '@shared/csv';
import { mask } from '@shared/mask';
import type { Agent, CaseCreationResponse, ConnectResponse, SignalSource } from '@shared/types';
import { eventFeedStatementsFor } from '../agent-feeds';
import { newSourceToken } from '../auth';
import { insertCustomAgentStatement, prepareCustomAgent, rethrowNameConflict } from '../custom-agents';
import { importSignals } from '../engine';
import { body, boolean, router } from '../http';
import { ApiError, audit, getSettings, newId, nowIso } from '../lib';
import { paramsError } from '../products';
import { getAgent } from '../repo';
import type { Env } from '../types';

export const connectRoutes = router();

const MAX_SOURCES = 20;
const DEFAULT_CASE_KIND: Record<string, SignalType> = {
  support: 'ticket.created',
  sales: 'lead.added',
  finance: 'charge.created',
};
const DEFAULT_REPLY_PARAMS = {
  type: 'object',
  required: ['text'],
  additionalProperties: false,
  properties: { text: { type: 'string', maxLength: 4000 } },
};

async function listSources(env: Env): Promise<SignalSource[]> {
  const { results } = await env.DB.prepare(
    'SELECT id, name, mask, created_at, last_used_at FROM signal_sources ORDER BY created_at',
  ).all<Omit<SignalSource, 'mask' | 'events' | 'operations'> & { mask: number }>();
  const events = await env.DB.prepare(
    'SELECT source_id, type, department, description, kind, origin FROM product_events ORDER BY type',
  ).all<Omit<SignalSource['events'][number], 'agents'> & { source_id: string }>();
  const { results: agents } = await env.DB.prepare(
    `SELECT ea.source_id, ea.type, ea.acts, a.id, a.name, a.enabled FROM product_event_agents ea
     JOIN agents a ON a.id = ea.agent_id ORDER BY ea.acts DESC, a.name`,
  ).all<{ source_id: string; type: string; acts: number; id: string; name: string; enabled: number }>();
  const operations = await env.DB.prepare(
    'SELECT source_id, name, description, enabled, origin FROM product_operations ORDER BY name',
  ).all<{ source_id: string; name: string; description: string; enabled: number; origin: 'manifest' | 'owner' }>();
  const { results: scopes } = await env.DB.prepare(
    'SELECT source_id, type, agent_id, operation_name FROM product_event_agent_operations ORDER BY operation_name',
  ).all<{ source_id: string; type: string; agent_id: string; operation_name: string }>();
  return results.map((s) => ({
    ...s,
    mask: s.mask === 1,
    events: events.results
      .filter((e) => e.source_id === s.id)
      .map(({ source_id, ...e }) => ({
        ...e,
        agents: agents
          .filter((a) => a.source_id === source_id && a.type === e.type)
          .map((a) => ({
            id: a.id,
            name: a.name,
            enabled: a.enabled === 1,
            acts: a.acts === 1,
            operations: scopes
              .filter((scope) => scope.source_id === a.source_id && scope.type === a.type && scope.agent_id === a.id)
              .map((scope) => scope.operation_name),
          })),
      })),
    operations: operations.results
      .filter((o) => o.source_id === s.id)
      .map(({ source_id: _, enabled, ...o }) => ({ ...o, enabled: enabled === 1 })),
  }));
}

/** A case created here works even when the tool does not send a manifest: the owner configures its event. */
connectRoutes.post('/api/sources/:id/cases', async (c) => {
  const id = c.req.param('id');
  const source = await c.env.DB.prepare('SELECT id, name FROM signal_sources WHERE id = ?')
    .bind(id)
    .first<{ id: string; name: string }>();
  if (!source) throw new ApiError(404, 'Connected tool not found.');

  const data = await body<{
    type?: unknown;
    description?: unknown;
    department?: unknown;
    kind?: unknown;
    operation?: unknown;
    agent?: unknown;
  }>(c);
  const type = typeof data.type === 'string' ? data.type.trim() : '';
  if (!/^[A-Za-z0-9._-]{3,100}$/.test(type))
    throw new ApiError(400, 'Event type must be 3–100 letters, digits, dots, dashes, or underscores.');
  if (SIGNAL_TYPES.includes(type as SignalType))
    throw new ApiError(
      400,
      `${type} is a built-in signal type. Use your own event name, such as org.example.message.received.`,
    );
  const description = typeof data.description === 'string' ? data.description.trim() : '';
  if (!description || description.length > 200) throw new ApiError(400, 'Description must be 1–200 characters.');
  const department = typeof data.department === 'string' ? data.department : '';
  const dept = await c.env.DB.prepare('SELECT id FROM departments WHERE id = ?').bind(department).first();
  if (!dept) throw new ApiError(400, 'Choose a department.');
  const kind =
    data.kind === undefined ? (DEFAULT_CASE_KIND[department] ?? 'question.received') : (data.kind as SignalType);
  if (!SIGNAL_TYPES.includes(kind)) throw new ApiError(400, `kind must be one of: ${SIGNAL_TYPES.join(', ')}.`);

  const duplicate = await c.env.DB.prepare('SELECT 1 FROM product_events WHERE source_id = ? AND type = ?')
    .bind(id, type)
    .first();
  if (duplicate) throw new ApiError(409, 'This tool already has an event with that type.');

  let operation: { name: string; description: string; params: unknown; expires: number } | null = null;
  if (data.operation !== undefined && data.operation !== null) {
    if (typeof data.operation !== 'object' || Array.isArray(data.operation))
      throw new ApiError(400, 'operation must be an object.');
    const raw = data.operation as Record<string, unknown>;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    if (!/^[a-z][a-z0-9_.]{0,39}$/.test(name) || name === 'none')
      throw new ApiError(
        400,
        'Operation name must start with a lowercase letter and use lowercase letters, digits, dots, or underscores.',
      );
    const opDescription = typeof raw.description === 'string' ? raw.description.trim() : '';
    if (!opDescription || opDescription.length > 300)
      throw new ApiError(400, 'Operation description must be 1–300 characters.');
    const expires = raw.expires_after_hours === undefined ? 72 : Number(raw.expires_after_hours);
    if (!Number.isInteger(expires) || expires < 1 || expires > 720)
      throw new ApiError(400, 'expires_after_hours must be a whole number from 1 to 720.');
    const params = raw.params === undefined ? DEFAULT_REPLY_PARAMS : raw.params;
    if (!params || typeof params !== 'object' || Array.isArray(params))
      throw new ApiError(400, 'Operation params must be a JSON Schema object.');
    const schema = JSON.stringify(params);
    if (schema.length > 4000) throw new ApiError(400, 'Operation params are too large.');
    if ((params as Record<string, unknown>).type !== 'object' || paramsError(params as Schema, null) === null)
      throw new ApiError(400, 'Operation params must be a JSON Schema for an object.');
    const known = await c.env.DB.prepare('SELECT 1 FROM product_operations WHERE source_id = ? AND name = ?')
      .bind(id, name)
      .first();
    if (known) throw new ApiError(409, 'This tool already has an action with that name.');
    operation = { name, description: opDescription, params, expires };
  }

  let customAgent: Awaited<ReturnType<typeof prepareCustomAgent>> | null = null;
  let existingAgent: Agent | null = null;
  let assigned: { id: string; name: string; enabled: boolean } | null = null;
  if (data.agent !== undefined) {
    if (!data.agent || typeof data.agent !== 'object' || Array.isArray(data.agent))
      throw new ApiError(400, 'agent must be an object.');
    const choice = data.agent as Record<string, unknown>;
    if (choice.mode === 'existing') {
      const agent = typeof choice.id === 'string' ? await getAgent(c.env, choice.id) : null;
      if (!agent || !profileOf(agent)) throw new ApiError(404, 'Agent not found.');
      if (String(agent.department_id) !== department)
        throw new ApiError(400, 'Choose an agent from the department that receives this event.');
      existingAgent = agent;
      assigned = { id: agent.id, name: agent.name, enabled: Boolean(agent.added && agent.enabled) };
    } else if (choice.mode === 'custom') {
      const config = choice.config;
      if (!config || typeof config !== 'object' || Array.isArray(config))
        throw new ApiError(400, 'Custom agent configuration is required.');
      customAgent = await prepareCustomAgent(c.env, {
        ...(config as Record<string, unknown>),
        department_id: department,
      });
      assigned = { id: customAgent.id, name: customAgent.name, enabled: false };
    } else {
      throw new ApiError(400, 'agent.mode must be existing or custom.');
    }
  }

  const statements: D1PreparedStatement[] = [
    ...(operation
      ? [
          c.env.DB.prepare(
            `INSERT INTO product_operations (source_id, name, description, params, expires_after_hours, enabled, origin)
             VALUES (?, ?, ?, ?, ?, 1, 'owner')`,
          ).bind(id, operation.name, operation.description, JSON.stringify(operation.params), operation.expires),
        ]
      : []),
    c.env.DB.prepare(
      `INSERT INTO product_events (source_id, type, department, description, kind, origin)
       VALUES (?, ?, ?, ?, ?, 'owner')`,
    ).bind(id, type, department, description, kind),
  ];
  if (customAgent) {
    statements.push(insertCustomAgentStatement(c.env, customAgent, { byHand: false, schedule: null }));
  }
  if (existingAgent) {
    statements.push(
      c.env.DB.prepare(
        `UPDATE agents SET added = 1, enabled = CASE WHEN added = 1 THEN enabled ELSE 0 END, updated_at = ?
         WHERE id = ?`,
      ).bind(nowIso(), existingAgent.id),
    );
  }
  if (assigned) {
    const operations = operation ? [operation.name] : [];
    statements.push(...eventFeedStatementsFor(c.env.DB, id, type, assigned.id, operations));
  }
  try {
    await c.env.DB.batch(statements);
  } catch (error) {
    if (customAgent) await rethrowNameConflict(error, customAgent.name);
    throw error;
  }
  await audit(c.env, 'owner', 'case.created', 'source', id, `${source.name}: ${description} (${type})`);
  if (customAgent) {
    await audit(
      c.env,
      'owner',
      'agent.created',
      'agent',
      customAgent.id,
      `${customAgent.department.name} / ${customAgent.name}: custom agent`,
    );
  }
  if (assigned) {
    await audit(c.env, 'owner', 'agent.added', 'agent', assigned.id, `${assigned.name}: fed by event`);
  }
  const response: CaseCreationResponse = {
    event: { type, department, description, kind, origin: 'owner', agents: [] },
    operation: operation
      ? {
          name: operation.name,
          description: operation.description,
          enabled: true,
          origin: 'owner',
        }
      : null,
    ...(assigned ? { agent: assigned } : {}),
  };
  return c.json(response, 201);
});

connectRoutes.get('/api/connect', async (c) => {
  const settings = await getSettings(c.env);
  const sources = await listSources(c.env);
  const { results: recent } = await c.env.DB.prepare(
    `SELECT id, type, source, subject, title, created_at FROM signals
     WHERE source != 'import' AND id NOT LIKE 'sig-seed-%' ORDER BY created_at DESC LIMIT 8`,
  ).all<ConnectResponse['recent'][number]>();
  const outside = await c.env.DB.prepare(
    "SELECT 1 AS found FROM signals WHERE source NOT IN ('import', 'console') AND id NOT LIKE 'sig-seed-%' LIMIT 1",
  ).first();
  const notes = await c.env.DB.prepare(
    "SELECT 1 AS found FROM departments WHERE id = 'support' AND notes != ''",
  ).first();
  const agent = await c.env.DB.prepare('SELECT 1 FROM agents WHERE enabled = 1 LIMIT 1').first();
  const response: ConnectResponse = {
    checklist: {
      live_model: settings.provider !== 'simulation',
      facts: Boolean(settings.company_notes || notes),
      source: sources.length > 0,
      first_event: Boolean(outside),
      agent: Boolean(agent),
      approve_all: settings.strict_gates,
    },
    sources,
    recent,
  };
  return c.json(response);
});

connectRoutes.post('/api/sources', async (c) => {
  const data = await body<{ name?: unknown; mask?: unknown }>(c);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name || name.length > 40) throw new ApiError(400, 'Give the tool a name of up to 40 characters.');
  // These names mark where a signal came from inside the app.
  if (['import', 'console', 'api'].includes(name.toLowerCase()))
    throw new ApiError(400, `“${name}” is reserved. Choose another name.`);
  const hide = data.mask === undefined ? true : boolean(data.mask, 'mask');
  const source: SignalSource = {
    id: newId('src'),
    name,
    mask: hide,
    created_at: nowIso(),
    last_used_at: null,
    events: [],
    operations: [],
  };
  const { token, hash } = await newSourceToken();
  const saved = await c.env.DB.prepare(
    `INSERT OR IGNORE INTO signal_sources (id, name, token_hash, mask, created_at)
     SELECT ?, ?, ?, ?, ? WHERE (SELECT COUNT(*) FROM signal_sources) < ?`,
  )
    .bind(source.id, name, hash, hide ? 1 : 0, source.created_at, MAX_SOURCES)
    .run();
  if (!saved.meta.changes)
    throw new ApiError(409, `That name is taken, or you already have ${MAX_SOURCES} connected tools.`);
  await audit(c.env, 'owner', 'source.created', 'source', source.id, name);
  return c.json({ source, token }, 201);
});

connectRoutes.patch('/api/sources/:id/operations/:name', async (c) => {
  const { id, name } = c.req.param();
  const enabled = boolean((await body<{ enabled?: unknown }>(c)).enabled, 'enabled');
  const saved = await c.env.DB.prepare('UPDATE product_operations SET enabled = ? WHERE source_id = ? AND name = ?')
    .bind(enabled ? 1 : 0, id, name)
    .run();
  if (!saved.meta.changes) throw new ApiError(404, 'Operation not found.');
  await audit(c.env, 'owner', enabled ? 'operation.enabled' : 'operation.disabled', 'source', id, name);
  return c.json({ ok: true });
});

connectRoutes.delete('/api/sources/:id/events/:type/agents/:agent', async (c) => {
  const { id, type, agent } = c.req.param();
  const removed = await c.env.DB.prepare(
    'DELETE FROM product_event_agents WHERE source_id = ? AND type = ? AND agent_id = ?',
  )
    .bind(id, type, agent)
    .run();
  if (!removed.meta.changes) throw new ApiError(404, 'That agent does not get this event.');
  await audit(c.env, 'owner', 'event.unassigned', 'source', id, `${type}: ${agent}`);
  return c.json({ ok: true });
});

connectRoutes.delete('/api/sources/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('DELETE FROM signal_sources WHERE id = ? RETURNING name')
    .bind(id)
    .first<{ name: string }>();
  if (!row) throw new ApiError(404, 'Connected tool not found.');
  await audit(c.env, 'owner', 'source.removed', 'source', id, row.name);
  return c.json({ ok: true });
});

/** Stores rows for agents to read later. Unlike a signal, an imported row starts no runs. */
connectRoutes.post('/api/signals/import', async (c) => {
  const data = await body<{ type?: unknown; items?: unknown; mask?: unknown }>(c);
  if (!SIGNAL_TYPES.includes(data.type as SignalType))
    throw new ApiError(400, `Unsupported signal type. Use one of: ${SIGNAL_TYPES.join(', ')}.`);
  if (!Array.isArray(data.items) || !data.items.length || data.items.length > IMPORT_BATCH)
    throw new ApiError(400, `Send from 1 to ${IMPORT_BATCH} items.`);
  const hide = data.mask === undefined ? true : boolean(data.mask, 'mask');
  const clean = (value: unknown, max: number) => {
    const text = typeof value === 'string' ? value.trim() : '';
    return (hide ? mask(text) : text).slice(0, max);
  };
  const items: ImportItem[] = data.items.map((raw) => {
    const item = (raw ?? {}) as Record<string, unknown>;
    const title = clean(item.title, 240);
    if (!title) throw new ApiError(400, 'Every row needs a title.');
    return {
      title,
      body: clean(item.body, 1000),
      subject: clean(item.subject, 160) || null,
      n: typeof item.n === 'number' && Number.isInteger(item.n) && item.n >= 0 ? item.n : 0,
    };
  });
  return c.json(await importSignals(c.env, data.type as string, items));
});
