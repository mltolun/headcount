import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { IMPORT_BATCH, type ImportItem } from '@shared/csv';
import { mask } from '@shared/mask';
import type { ConnectResponse, SignalSource } from '@shared/types';
import { newSourceToken } from '../auth';
import { importSignals } from '../engine';
import { body, boolean, router } from '../http';
import { ApiError, audit, getSettings, newId, nowIso } from '../lib';
import type { Env } from '../types';

export const connectRoutes = router();

const MAX_SOURCES = 20;

async function listSources(env: Env): Promise<SignalSource[]> {
  const { results } = await env.DB.prepare(
    'SELECT id, name, mask, created_at, last_used_at FROM signal_sources ORDER BY created_at',
  ).all<Omit<SignalSource, 'mask' | 'events' | 'operations'> & { mask: number }>();
  const events = await env.DB.prepare(
    'SELECT source_id, type, department, description, kind FROM product_events ORDER BY type',
  ).all<Omit<SignalSource['events'][number], 'agents'> & { source_id: string }>();
  const { results: agents } = await env.DB.prepare(
    `SELECT ea.source_id, ea.type, ea.acts, a.id, a.name, a.enabled FROM product_event_agents ea
     JOIN agents a ON a.id = ea.agent_id ORDER BY ea.acts DESC, a.name`,
  ).all<{ source_id: string; type: string; acts: number; id: string; name: string; enabled: number }>();
  const operations = await env.DB.prepare(
    'SELECT source_id, name, description, enabled FROM product_operations ORDER BY name',
  ).all<{ source_id: string; name: string; description: string; enabled: number }>();
  return results.map((s) => ({
    ...s,
    mask: s.mask === 1,
    events: events.results
      .filter((e) => e.source_id === s.id)
      .map(({ source_id, ...e }) => ({
        ...e,
        agents: agents
          .filter((a) => a.source_id === source_id && a.type === e.type)
          .map((a) => ({ id: a.id, name: a.name, enabled: a.enabled === 1, acts: a.acts === 1 })),
      })),
    operations: operations.results
      .filter((o) => o.source_id === s.id)
      .map(({ source_id: _, enabled, ...o }) => ({ ...o, enabled: enabled === 1 })),
  }));
}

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
      source: sources.length > 0 || Boolean(c.env.SIGNALS_TOKEN),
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
