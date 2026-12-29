import type { Schema } from '@cfworker/json-schema';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { ProposalStatus } from '@shared/types';
import { eraseRecord, findSignalByKey, ingestSignal, signalKey } from '../engine';
import { body, numberIn, router } from '../http';
import { ApiError, audit, nowIso, sha256 } from '../lib';
import { openDecisions, paramsError, recordResult } from '../products';
import { redactSecrets } from '../security/redact';
import { encryptSecret } from '../secret-box';

/** The calls in docs/connect-contract.md. A product signs in with its own token, never with a session. */
export const productRoutes = router();

/** What an event counts as when the manifest does not say. */
const KIND_OF: Record<string, SignalType> = {
  support: 'ticket.created',
  sales: 'lead.added',
  finance: 'charge.created',
};

const BASE = '/api/connect/v1';
const MAX_DECLARED = 20;
const MAX_SCHEMA_CHARS = 4000;
const MAX_EVENT_BYTES = 16_000;
const DEFAULT_EXPIRY_HOURS = 72;
const RECORD = /^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,100}$/;
const STATUSES: ProposalStatus[] = ['done', 'failed', 'stale', 'expired', 'unsupported'];

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value))
    throw new ApiError(400, `${label} must be an object.`);
  return value as Record<string, unknown>;
}

function string(value: unknown, label: string, max: number, pattern?: RegExp): string {
  if (typeof value !== 'string' || !value.trim() || value.length > max || (pattern && !pattern.test(value)))
    throw new ApiError(400, `${label} is missing or not valid.`);
  return value.trim();
}

function list(value: unknown, label: string): Record<string, unknown>[] {
  if (!Array.isArray(value) || value.length > MAX_DECLARED)
    throw new ApiError(400, `${label} must be a list of up to ${MAX_DECLARED}.`);
  return value.map((item) => object(item, label));
}

/** A notice address must be public HTTPS: Headcount never posts decisions to a private or local address. */
function publicHttpsUrl(value: string): boolean {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    return false;
  }
  if (url.protocol !== 'https:' || url.username || url.password) return false;
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const ipv6 = host.includes(':');
  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.internal') ||
    host === '0.0.0.0' ||
    (ipv6 &&
      (host === '::' ||
        host === '::1' ||
        host.startsWith('fc') ||
        host.startsWith('fd') ||
        host.startsWith('fe80:') ||
        host.startsWith('::ffff:'))) ||
    /^(127\.|10\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(host)
  )
    return false;
  return true;
}

productRoutes.put(`${BASE}/manifest`, async (c) => {
  const source = c.get('source')!;
  const data = await body(c);
  const departments = await c.env.DB.prepare('SELECT id FROM departments').all<{ id: string }>();
  const events = list(data.events, 'events').map((e) => {
    const type = string(e.type, 'An event type', 100, /^[A-Za-z0-9._-]+$/);
    if (SIGNAL_TYPES.includes(type as SignalType))
      throw new ApiError(400, `${type} is a built-in type. Use your own name.`);
    const department = string(e.department, `The department of ${type}`, 40);
    if (!departments.results.some((d) => d.id === department))
      throw new ApiError(400, `${department} is not a department.`);
    const description = typeof e.description === 'string' ? e.description.slice(0, 200) : '';
    const kind = e.kind ?? KIND_OF[department] ?? 'question.received';
    if (!SIGNAL_TYPES.includes(kind as SignalType))
      throw new ApiError(400, `The kind of ${type} must be one of: ${SIGNAL_TYPES.join(', ')}.`);
    return { type, department, description, kind: kind as SignalType };
  });
  const operations = list(data.operations, 'operations').map((o) => {
    const name = string(o.name, 'An operation name', 40, /^[a-z][a-z0-9_.]*$/);
    if (name === 'none') throw new ApiError(400, '“none” is reserved.');
    const schema = object(o.params, `The params of ${name}`);
    const params = JSON.stringify(schema);
    if (schema.type !== 'object' || params.length > MAX_SCHEMA_CHARS || paramsError(schema as Schema, null) === null)
      throw new ApiError(400, `The params of ${name} must be a JSON Schema for an object.`);
    const hours = o.expires_after_hours ?? DEFAULT_EXPIRY_HOURS;
    return {
      name,
      description: string(o.description, `The description of ${name}`, 300),
      params,
      expires_after_hours: numberIn(hours, 1, 720, 'expires_after_hours', true),
    };
  });
  if (new Set(events.map((e) => e.type)).size !== events.length) throw new ApiError(400, 'An event is listed twice.');
  if (new Set(operations.map((o) => o.name)).size !== operations.length)
    throw new ApiError(400, 'An operation is listed twice.');

  let notification: D1PreparedStatement | null = null;
  if (data.notifications === null) {
    notification = c.env.DB.prepare(
      'UPDATE signal_sources SET notify_url = NULL, notify_secret = NULL WHERE id = ?',
    ).bind(source.id);
  } else if (data.notifications !== undefined) {
    const note = object(data.notifications, 'notifications');
    const url = string(note.url, 'notifications.url', 500);
    if (!publicHttpsUrl(url))
      throw new ApiError(400, 'notifications.url must be a public https address without credentials.');
    const secret = string(note.secret, 'notifications.secret', 200);
    if (secret.length < 16) throw new ApiError(400, 'notifications.secret must be at least 16 characters.');
    const storedSecret = await encryptSecret(c.env, secret);
    notification = c.env.DB.prepare('UPDATE signal_sources SET notify_url = ?, notify_secret = ? WHERE id = ?').bind(
      url,
      storedSecret,
      source.id,
    );
  }

  await c.env.DB.batch([
    c.env.DB.prepare(
      "DELETE FROM product_events WHERE source_id = ? AND origin = 'manifest' AND type NOT IN (SELECT value FROM json_each(?))",
    ).bind(source.id, JSON.stringify(events.map((e) => e.type))),
    c.env.DB.prepare(
      "DELETE FROM product_operations WHERE source_id = ? AND origin = 'manifest' AND name NOT IN (SELECT value FROM json_each(?))",
    ).bind(source.id, JSON.stringify(operations.map((o) => o.name))),
    ...events.map((e) =>
      c.env.DB.prepare(
        `INSERT INTO product_events (source_id, type, department, description, kind, origin) VALUES (?, ?, ?, ?, ?, 'manifest')
         ON CONFLICT(source_id, type) DO UPDATE SET department = excluded.department,
           description = excluded.description, kind = excluded.kind
         WHERE product_events.origin != 'owner'`,
      ).bind(source.id, e.type, e.department, e.description, e.kind),
    ),
    // Anything that changed is switched off again, so a token cannot widen what agents may propose.
    ...operations.map((o) =>
      c.env.DB.prepare(
        `INSERT INTO product_operations (source_id, name, description, params, expires_after_hours, origin) VALUES (?, ?, ?, ?, ?, 'manifest')
         ON CONFLICT(source_id, name) DO UPDATE SET description = excluded.description, params = excluded.params,
           expires_after_hours = excluded.expires_after_hours,
           enabled = CASE WHEN product_operations.description = excluded.description
             AND product_operations.params = excluded.params
             AND product_operations.expires_after_hours = excluded.expires_after_hours THEN enabled ELSE 0 END
         WHERE product_operations.origin != 'owner'`,
      ).bind(source.id, o.name, o.description, o.params, o.expires_after_hours),
    ),
    ...(notification ? [notification] : []),
  ]);
  await audit(c.env, 'signal', 'product.declared', 'source', source.id, `${source.name} sent its manifest`);
  const { results } = await c.env.DB.prepare(
    'SELECT name, enabled FROM product_operations WHERE source_id = ? ORDER BY name',
  )
    .bind(source.id)
    .all<{ name: string; enabled: number }>();
  return c.json({ operations: results.map((o) => ({ name: o.name, enabled: o.enabled === 1 })) });
});

productRoutes.post(`${BASE}/events`, async (c) => {
  const source = c.get('source')!;
  if (Number(c.req.header('content-length') ?? 0) > MAX_EVENT_BYTES)
    throw new ApiError(413, 'An event must be under 16 KB.');
  const event = await body(c);
  if (new TextEncoder().encode(JSON.stringify(event)).length > MAX_EVENT_BYTES)
    throw new ApiError(413, 'An event must be under 16 KB.');
  if (event.specversion !== '1.0') throw new ApiError(400, 'specversion must be "1.0".');
  const id = string(event.id, 'id', 200);
  const origin = string(event.source, 'source', 200);
  const type = string(event.type, 'type', 100);
  const record = string(event.subject, 'subject', 161, RECORD);
  const data = object(event.data, 'data');
  const title = string(data.title, 'data.title', 240);
  if (data.text !== undefined && typeof data.text !== 'string') throw new ApiError(400, 'data.text must be text.');
  const facts = data.facts === undefined ? {} : object(data.facts, 'data.facts');
  const optional = (value: unknown, label: string, max: number) =>
    value === undefined || value === null ? null : string(value, label, max);
  const recordUrl = optional(data.url, 'data.url', 500);
  const safeRecordUrl = recordUrl?.startsWith('https://') ? redactSecrets(recordUrl) : null;
  const lines = Object.entries(facts).map(([key, value]) => `${key}: ${String(value).slice(0, 200)}`);
  const text = [data.text ?? '', lines.length ? `Facts — ${lines.join('; ')}` : ''].filter(Boolean).join('\n');

  const declared = await c.env.DB.prepare('SELECT kind FROM product_events WHERE source_id = ? AND type = ?')
    .bind(source.id, type)
    .first<{ kind: string }>();
  if (!declared) throw new ApiError(400, `${type} is not in the manifest.`);
  const idempotencyKey = await sha256(JSON.stringify([origin, id]));
  // A repeat must get its earlier answer even if the owner has since switched the agent or operation off.
  if (await findSignalByKey(c.env, signalKey(source.id, idempotencyKey))) return c.json({ duplicate: true }, 200);
  const { results: agents } = await c.env.DB.prepare(
    `SELECT a.id, a.enabled, ea.acts FROM product_event_agents ea JOIN agents a ON a.id = ea.agent_id
     WHERE ea.source_id = ? AND ea.type = ?`,
  )
    .bind(source.id, type)
    .all<{ id: string; enabled: number; acts: number }>();
  // Refused as temporary, so the product keeps the event until the owner is ready. Otherwise it would be worked on
  // without an answer, and never sent again.
  const actor = agents.find((a) => a.acts);
  if (actor ? !actor.enabled : !agents.some((a) => a.enabled))
    throw new ApiError(503, 'No active agent handles this event. Add one in Connect.');
  const on = await c.env.DB.prepare('SELECT 1 FROM product_operations WHERE source_id = ? AND enabled = 1 LIMIT 1')
    .bind(source.id)
    .first();
  if (actor && !on) throw new ApiError(503, 'No operation is switched on for this product. Switch one on in Connect.');
  const result = await ingestSignal(c.env, {
    type,
    title,
    body: text,
    source: source.name,
    mask: source.mask,
    idempotencyKey,
    keyScope: source.id,
    product: {
      sourceId: source.id,
      kind: declared.kind,
      agentIds: agents.map((a) => a.id),
      eventId: id,
      record,
      recordUrl: safeRecordUrl,
      version: optional(data.version, 'data.version', 100),
      language: optional(data.language, 'data.language', 20),
    },
  });
  return c.json({ duplicate: result.duplicate }, result.duplicate ? 200 : 202);
});

productRoutes.get(`${BASE}/decisions`, async (c) =>
  c.json({ decisions: await openDecisions(c.env, c.get('source')!.id) }),
);

productRoutes.post(`${BASE}/results`, async (c) => {
  const source = c.get('source')!;
  const data = await body(c);
  const id = string(data.operation_id, 'operation_id', 80);
  const status = data.status as ProposalStatus;
  if (!STATUSES.includes(status)) throw new ApiError(400, `status must be one of: ${STATUSES.join(', ')}.`);
  const text = (value: unknown, max: number) =>
    typeof value === 'string' && value.trim() ? redactSecrets(value.trim()).slice(0, max) : null;
  const url = text(data.url, 500);
  const { name, changed } = await recordResult(c.env, source.id, {
    id,
    status,
    retryable: status === 'failed' && data.retryable === true,
    detail: text(data.detail, 300),
    url: url?.startsWith('https://') ? url : null,
  });
  if (changed) await audit(c.env, 'signal', `operation.${status}`, 'operation', id, `${source.name}: ${name}`);
  return c.json({ ok: true, recorded_at: nowIso() });
});

productRoutes.delete(`${BASE}/subjects/:type/:id`, async (c) => {
  const record = `${c.req.param('type')}/${c.req.param('id')}`;
  return c.json({ erased: await eraseRecord(c.env, c.get('source')!.id, record) });
});
