import type { Schema } from '@cfworker/json-schema';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { mask } from '@shared/mask';
import type { ProposalStatus } from '@shared/types';
import { eraseRecord, findSignalByKey, ingestSignal, signalKey } from '../engine';
import { body, numberIn, router } from '../http';
import { ApiError, audit, nowIso, sha256 } from '../lib';
import { parseRecordType } from '../product-schedules';
import { openDecisions, paramsError, recordResult } from '../products';
import { evaluateGateway, isBlockedDecision, SecurityBlockedError } from '../security/gateway';
import { redactSecrets, redactSecretsDeep, redactSensitive } from '../security/redact';
import { providerUrlError } from '../url';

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
const MAX_CONTEXT_BYTES = 8_000;
const MAX_CONTEXT_FACTS = 20;
const MAX_CONTEXT_RECENT = 10;
const MIN_CONTEXT_TTL_SECONDS = 60;
const MAX_CONTEXT_TTL_SECONDS = 30 * 24 * 60 * 60;
const DEFAULT_CONTEXT_TTL_SECONDS = 24 * 60 * 60;
const FACT_KEY = /^[A-Za-z0-9_.-]{1,60}$/;
const DEFAULT_EXPIRY_HOURS = 72;
const RECORD = /^[A-Za-z0-9_.-]{1,60}\/[A-Za-z0-9_.-]{1,100}$/;
const STATUSES: ProposalStatus[] = ['done', 'failed', 'stale', 'expired', 'unsupported'];
const LANGUAGE = /^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/;

function parseLanguage(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw new ApiError(400, 'language must be text.');
  const text = value.trim();
  if (!text) throw new ApiError(400, 'language cannot be empty.');
  if (text.length > 20 || !LANGUAGE.test(text))
    throw new ApiError(400, 'language must be a language tag such as en or pt-BR.');
  return text;
}

function jsonBytes(value: unknown): number {
  return new TextEncoder().encode(JSON.stringify(value)).length;
}

function optionalText(value: unknown, label: string, max: number): string {
  if (value === undefined || value === null) return '';
  if (typeof value !== 'string') throw new ApiError(400, `${label} must be text.`);
  const text = value.trim();
  if (text.length > max) throw new ApiError(400, `${label} must be under ${max.toLocaleString('en-US')} characters.`);
  return text;
}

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

productRoutes.put(`${BASE}/manifest`, async (c) => {
  const source = c.get('source')!;
  const data = await body(c);
  const product =
    data.product === undefined || data.product === null ? null : redactSecrets(string(data.product, 'product', 100));
  const language = parseLanguage(data.language);
  let lookupUrl: string | null = null;
  if (data.lookup_url !== undefined && data.lookup_url !== null && data.lookup_url !== '') {
    if (typeof data.lookup_url !== 'string') throw new ApiError(400, 'lookup_url must be text.');
    let parsed: URL;
    try {
      parsed = new URL(data.lookup_url);
    } catch {
      throw new ApiError(400, 'lookup_url is not a valid URL.');
    }
    const refused = providerUrlError(parsed);
    if (refused) throw new ApiError(400, refused.replace('provider base URL', 'lookup_url'));
    if (parsed.toString().length > 500) throw new ApiError(400, 'lookup_url is too long.');
    lookupUrl = parsed.toString();
  }
  const departments = await c.env.DB.prepare('SELECT id FROM departments').all<{ id: string }>();
  const events = list(data.events, 'events').map((e) => {
    const type = string(e.type, 'An event type', 100, /^[A-Za-z0-9._-]+$/);
    if (SIGNAL_TYPES.includes(type as SignalType))
      throw new ApiError(400, `${type} is a built-in type. Use your own name.`);
    const department = string(e.department, `The department of ${type}`, 40);
    if (!departments.results.some((d) => d.id === department))
      throw new ApiError(400, `${department} is not a department.`);
    const description = typeof e.description === 'string' ? redactSecrets(e.description.slice(0, 200)) : '';
    const kind = e.kind ?? KIND_OF[department] ?? 'question.received';
    if (!SIGNAL_TYPES.includes(kind as SignalType))
      throw new ApiError(400, `The kind of ${type} must be one of: ${SIGNAL_TYPES.join(', ')}.`);
    const trigger = e.trigger === undefined ? 'event' : e.trigger;
    if (trigger !== 'event' && trigger !== 'schedule')
      throw new ApiError(400, `The trigger of ${type} must be "event" or "schedule".`);
    if (trigger === 'schedule' && e.record_type === undefined)
      throw new ApiError(400, `The scheduled event ${type} needs a record_type, such as post.`);
    const recordType = trigger === 'schedule' ? parseRecordType(e.record_type) : null;
    return { type, department, description, kind: kind as SignalType, trigger, recordType };
  });
  const operations = list(data.operations, 'operations').map((o) => {
    const name = string(o.name, 'An operation name', 40, /^[a-z][a-z0-9_.]*$/);
    if (name === 'none') throw new ApiError(400, '“none” is reserved.');
    const schema = object(o.params, `The params of ${name}`);
    const cleanSchema = redactSecretsDeep(schema) as Record<string, unknown>;
    const params = JSON.stringify(cleanSchema);
    if (schema.type !== 'object' || params.length > MAX_SCHEMA_CHARS || paramsError(schema as Schema, null) === null)
      throw new ApiError(400, `The params of ${name} must be a JSON Schema for an object.`);
    const hours = o.expires_after_hours ?? DEFAULT_EXPIRY_HOURS;
    return {
      name,
      description: redactSecrets(string(o.description, `The description of ${name}`, 300)),
      params,
      expires_after_hours: numberIn(hours, 1, 720, 'expires_after_hours', true),
    };
  });
  if (new Set(events.map((e) => e.type)).size !== events.length) throw new ApiError(400, 'An event is listed twice.');
  if (new Set(operations.map((o) => o.name)).size !== operations.length)
    throw new ApiError(400, 'An operation is listed twice.');

  const existingSecret = await c.env.DB.prepare('SELECT lookup_secret FROM signal_sources WHERE id = ?')
    .bind(source.id)
    .first<{ lookup_secret: string | null }>();
  const lookupSecret =
    existingSecret?.lookup_secret ??
    Array.from(crypto.getRandomValues(new Uint8Array(32)), (byte) => byte.toString(16).padStart(2, '0')).join('');
  await c.env.DB.batch([
    c.env.DB.prepare(
      `UPDATE signal_sources SET manifest_at = ?, manifest_product = ?, manifest_language = ?,
         lookup_url = ?, lookup_secret = ?, last_seen_at = COALESCE(last_seen_at, ?) WHERE id = ?`,
    ).bind(nowIso(), product, language, lookupUrl, lookupSecret, nowIso(), source.id),
    c.env.DB.prepare(
      "DELETE FROM product_events WHERE source_id = ? AND origin = 'manifest' AND type NOT IN (SELECT value FROM json_each(?))",
    ).bind(source.id, JSON.stringify(events.map((e) => e.type))),
    c.env.DB.prepare(
      "DELETE FROM product_operations WHERE source_id = ? AND origin = 'manifest' AND name NOT IN (SELECT value FROM json_each(?))",
    ).bind(source.id, JSON.stringify(operations.map((o) => o.name))),
    ...events.map((e) =>
      c.env.DB.prepare(
        `INSERT INTO product_events (source_id, type, department, description, kind, origin, trigger, record_type)
         VALUES (?, ?, ?, ?, ?, 'manifest', ?, ?)
         ON CONFLICT(source_id, type) DO UPDATE SET department = excluded.department,
           description = excluded.description, kind = excluded.kind, trigger = excluded.trigger,
           record_type = CASE WHEN excluded.trigger = 'schedule' THEN excluded.record_type ELSE NULL END,
           schedule_cron = CASE WHEN excluded.trigger = 'schedule' THEN product_events.schedule_cron ELSE NULL END,
           next_run_at = CASE WHEN excluded.trigger = 'schedule' THEN product_events.next_run_at ELSE NULL END
         WHERE product_events.origin != 'owner'`,
      ).bind(source.id, e.type, e.department, e.description, e.kind, e.trigger, e.recordType),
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
  ]);
  await audit(c.env, 'signal', 'product.declared', 'source', source.id, `${source.name} sent its manifest`);
  const { results } = await c.env.DB.prepare(
    'SELECT name, enabled FROM product_operations WHERE source_id = ? ORDER BY name',
  )
    .bind(source.id)
    .all<{ name: string; enabled: number }>();
  return c.json({
    operations: results.map((o) => ({ name: o.name, enabled: o.enabled === 1 })),
    lookup_url: lookupUrl,
    lookup_secret: lookupUrl ? lookupSecret : null,
  });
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
  const language = parseLanguage(data.language);
  const lines = Object.entries(facts).map(([key, value]) => `${key}: ${String(value).slice(0, 200)}`);
  const text = [data.text ?? '', lines.length ? `Facts — ${lines.join('; ')}` : ''].filter(Boolean).join('\n');

  const declared = await c.env.DB.prepare('SELECT kind, trigger FROM product_events WHERE source_id = ? AND type = ?')
    .bind(source.id, type)
    .first<{ kind: string; trigger: 'event' | 'schedule' }>();
  if (!declared) throw new ApiError(400, `${type} is not in the manifest.`);
  if (declared.trigger === 'schedule')
    throw new ApiError(400, `${type} runs on a schedule and does not accept incoming events.`);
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
  const on = actor
    ? await c.env.DB.prepare(
        `SELECT 1 FROM product_event_agent_operations eo
         JOIN product_operations o ON o.source_id = eo.source_id AND o.name = eo.operation_name
         WHERE eo.source_id = ? AND eo.type = ? AND eo.agent_id = ? AND o.enabled = 1 LIMIT 1`,
      )
        .bind(source.id, type, actor.id)
        .first()
    : null;
  if (actor && !on) throw new ApiError(503, 'No action assigned to this agent is switched on. Update it in Connect.');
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
      language,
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

productRoutes.put(`${BASE}/subjects/:type/:id/context`, async (c) => {
  const source = c.get('source')!;
  const record = `${c.req.param('type')}/${c.req.param('id')}`;
  if (!RECORD.test(record)) throw new ApiError(400, 'The subject must be a type and id, such as message/812.');
  const data = await body(c);
  const summary = optionalText(data.summary, 'summary', 1000);
  if (data.facts !== undefined && data.facts !== null && (typeof data.facts !== 'object' || Array.isArray(data.facts)))
    throw new ApiError(400, 'facts must be an object of short values.');
  const rawFacts: Record<string, string> = {};
  if (data.facts && typeof data.facts === 'object' && !Array.isArray(data.facts)) {
    const entries = Object.entries(data.facts as Record<string, unknown>);
    if (entries.length > MAX_CONTEXT_FACTS)
      throw new ApiError(400, `facts may list up to ${MAX_CONTEXT_FACTS} entries.`);
    for (const [key, value] of entries) {
      if (!FACT_KEY.test(key))
        throw new ApiError(400, 'Each fact key must be 1–60 letters, digits, dots, dashes, or underscores.');
      if (typeof value === 'string') {
        const text = value.trim();
        if (!text || text.length > 500) throw new ApiError(400, `The value of ${key} must be 1–500 characters.`);
        rawFacts[key] = text;
      } else if (typeof value === 'number' && Number.isFinite(value)) {
        rawFacts[key] = String(value);
      } else if (typeof value === 'boolean') {
        rawFacts[key] = String(value);
      } else {
        throw new ApiError(400, `The value of ${key} must be text, a number, or true or false.`);
      }
    }
  }
  const recent: { title: string; text: string }[] = [];
  if (data.recent !== undefined && data.recent !== null) {
    if (!Array.isArray(data.recent)) throw new ApiError(400, 'recent must be a list of items.');
    if (data.recent.length > MAX_CONTEXT_RECENT)
      throw new ApiError(400, `recent may list up to ${MAX_CONTEXT_RECENT} items.`);
    for (const [index, raw] of data.recent.entries()) {
      if (typeof raw === 'string') {
        const title = raw.trim();
        if (!title || title.length > 200) throw new ApiError(400, `recent[${index}] must be 1–200 characters.`);
        recent.push({ title, text: '' });
      } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const item = raw as Record<string, unknown>;
        const title = optionalText(item.title, `recent[${index}].title`, 200);
        if (!title) throw new ApiError(400, `recent[${index}].title is required.`);
        recent.push({ title, text: optionalText(item.text, `recent[${index}].text`, 500) });
      } else {
        throw new ApiError(400, `recent[${index}] must be text or an object with a title.`);
      }
    }
  }
  if (!summary && !Object.keys(rawFacts).length && !recent.length)
    throw new ApiError(400, 'Provide a summary, facts, or recent items.');
  const ttlSeconds =
    data.ttl_seconds === undefined
      ? DEFAULT_CONTEXT_TTL_SECONDS
      : numberIn(data.ttl_seconds, MIN_CONTEXT_TTL_SECONDS, MAX_CONTEXT_TTL_SECONDS, 'ttl_seconds', true);
  const snapshot = { summary, facts: rawFacts, recent };
  if (jsonBytes(snapshot) > MAX_CONTEXT_BYTES)
    throw new ApiError(
      413,
      `A subject context snapshot must be under ${MAX_CONTEXT_BYTES.toLocaleString('en-US')} bytes.`,
    );
  const gated = await evaluateGateway(c.env, {
    source: source.name,
    kind: 'subject_context',
    stage: 'ingest',
    trust: 'untrusted',
    content: source.mask ? mask(JSON.stringify(snapshot)) : JSON.stringify(snapshot),
    ref: { sourceId: source.id, record },
  });
  if (isBlockedDecision(gated.decision)) throw new SecurityBlockedError(gated);
  const clean = (text: string) => (text ? redactSensitive(source.mask ? mask(text) : text).content : text);
  const sanitized = {
    summary: clean(summary),
    facts: Object.fromEntries(Object.entries(rawFacts).map(([key, value]) => [key, clean(value)])),
    recent: recent.map((item) => ({ title: clean(item.title), text: clean(item.text) })),
  };
  const serialized = JSON.stringify(sanitized);
  const bytes = new TextEncoder().encode(serialized).length;
  if (bytes > MAX_CONTEXT_BYTES)
    throw new ApiError(
      413,
      `A subject context snapshot must be under ${MAX_CONTEXT_BYTES.toLocaleString('en-US')} bytes.`,
    );
  const now = Date.now();
  const expiresAt = new Date(now + ttlSeconds * 1000).toISOString();
  await c.env.DB.prepare(
    `INSERT INTO product_subject_context (source_id, record, snapshot, bytes, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_id, record) DO UPDATE SET snapshot = excluded.snapshot, bytes = excluded.bytes,
       updated_at = excluded.updated_at, expires_at = excluded.expires_at`,
  )
    .bind(source.id, record, serialized, bytes, new Date(now).toISOString(), expiresAt)
    .run();
  return c.json({ stored: true, expires_at: expiresAt });
});

productRoutes.delete(`${BASE}/subjects/:type/:id`, async (c) => {
  const record = `${c.req.param('type')}/${c.req.param('id')}`;
  return c.json({ erased: await eraseRecord(c.env, c.get('source')!.id, record) });
});
