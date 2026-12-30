import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { ImportItem } from '@shared/csv';
import { mask } from '@shared/mask';
import { ApiError, audit, newId, nowIso, parseJson, sha256 } from './lib';
import { dispatchRuns } from './runs';
import { flushSecurityEvents, type SecurityEventInput } from './security/audit';
import { evaluateGateway, isBlockedDecision, SecurityBlockedError } from './security/gateway';
import { redactSecrets } from './security/redact';
import type { Env } from './types';

export interface SignalInput {
  type: string;
  title: string;
  body?: string;
  subject?: string | null;
  source?: string;
  payload?: Record<string, unknown>;
  /** Hide contact and payment patterns before storage and model use, and drop the free-form payload. */
  mask?: boolean;
  /** A sender's own id for this event. Repeats return the first result instead of starting new runs. */
  idempotencyKey?: string | null;
  /** Keeps one sender's ids apart from another's. */
  keyScope?: string;
  /** Set for an event from a connected product. It starts the agents the owner gave it to. */
  product?: {
    sourceId: string;
    kind: string;
    agentIds: string[];
    eventId: string;
    record: string;
    version: string | null;
    language: string | null;
    recordUrl?: string | null;
  };
}

export const SIGNALS_PER_MINUTE = 60;
/** A wider safety cap so one tool hitting its own quota cannot starve every other tool. */
const SIGNALS_GLOBAL_PER_MINUTE = 600;
const REFUSALS_PER_MINUTE = 20;
export const IMPORT_SOURCE = 'import';
const MAX_PAYLOAD_CHARS = 16_000;

export interface SignalResult {
  signalId: string;
  runIds: string[];
  duplicate: boolean;
}

async function findSignal(env: Env, idempotencyKey: string): Promise<SignalResult | null> {
  const row = await env.DB.prepare('SELECT id FROM signals WHERE idempotency_key = ?')
    .bind(idempotencyKey)
    .first<{ id: string }>();
  if (!row) return null;
  const { results } = await env.DB.prepare('SELECT id FROM runs WHERE trigger_ref = ?')
    .bind(`signal:${row.id}`)
    .all<{ id: string }>();
  return { signalId: row.id, runIds: results.map((r) => r.id), duplicate: true };
}

/** The unique key used for a sender's idempotency token, scoped so senders cannot collide. */
export function signalKey(scope: string | undefined, idempotencyKey: string): string {
  return scope ? `${scope}:${idempotencyKey}` : idempotencyKey;
}

/** Preflight for routes that must return an earlier accepted result before checking mutable configuration. */
export async function findSignalByKey(env: Env, key: string): Promise<SignalResult | null> {
  return findSignal(env, key);
}

/** Record a connected product event as a signal and start the agents assigned to it. */
export async function ingestSignal(env: Env, input: SignalInput): Promise<SignalResult> {
  const type = input.type.trim();
  const product = input.product;
  if (!product && !SIGNAL_TYPES.includes(type as SignalType))
    throw new ApiError(400, `Unsupported signal type. Use one of: ${SIGNAL_TYPES.join(', ')}.`);
  const clean = (text: string) => (input.mask ? mask(text) : text);
  const title = clean(input.title.trim()).slice(0, 240);
  if (!title) throw new ApiError(400, 'A signal needs a title.');
  const payload = JSON.stringify(input.mask ? {} : input.payload || {});
  if (payload.length > MAX_PAYLOAD_CHARS)
    throw new ApiError(413, `payload must be under ${MAX_PAYLOAD_CHARS.toLocaleString('en-US')} characters.`);
  const sent = input.idempotencyKey?.trim() || null;
  if (sent && sent.length > 200) throw new ApiError(400, 'The idempotency key must be under 200 characters.');
  const key = sent ? signalKey(input.keyScope, sent) : null;
  if (key) {
    const existing = await findSignal(env, key);
    if (existing) return existing;
  }

  const body = clean((input.body || '').trim()).slice(0, 4000);
  const subject = input.subject ? clean(input.subject.trim()).slice(0, 160) || null : null;
  const signalId = newId('sig');
  const now = nowIso();
  const raw = `${subject ? `${subject}: ` : ''}${title}${body ? ` — ${body}` : ''}`;
  // Only a connected tool's name is server-assigned; any other label is the caller's claim.
  const sender = redactSecrets((input.source || 'api').slice(0, 40));
  const origin = input.keyScope ? sender : 'api';
  const refused = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM security_events WHERE stage = 'ingest' AND source = ?
       AND decision IN ('BLOCK', 'QUARANTINE') AND created_at > ?`,
  )
    .bind(origin, new Date(Date.now() - 60_000).toISOString())
    .first<{ n: number }>();
  if (Number(refused?.n) >= REFUSALS_PER_MINUTE)
    throw new ApiError(429, 'Too much refused content. Try again in a minute.');
  // The text and the free-form payload are judged separately; either can refuse the signal.
  const quarantineRef = product ? { sourceId: product.sourceId, record: product.record } : undefined;
  const pendingSecurityEvents: SecurityEventInput[] = [];
  const inspect = async (kind: string, content: string) => {
    const result = await evaluateGateway(
      env,
      {
        source: origin,
        kind,
        stage: 'ingest',
        trust: 'untrusted',
        content,
        ref: quarantineRef,
      },
      pendingSecurityEvents,
    );
    if (isBlockedDecision(result.decision)) throw new SecurityBlockedError(result);
    return result;
  };
  let gate;
  try {
    gate = await inspect('signal', raw);
    if (payload !== '{}') await inspect('signal_payload', payload);
  } finally {
    await flushSecurityEvents(env, pendingSecurityEvents);
  }
  const text = redactSecrets(raw);
  const runs = product
    ? (
        await env.DB.prepare(
          'SELECT id, department_id FROM agents WHERE enabled = 1 ORDER BY department_id, sort_order',
        ).all<{ id: string; department_id: string }>()
      ).results
        .filter((agent) => product.agentIds.includes(agent.id))
        .map((agent) => ({ id: newId('run'), agent }))
    : [];

  // One transaction: a sender that retries finds either everything or nothing, and a burst cannot pass
  // its own per-source limit or the wider global safety cap. Imports do not count toward either limit.
  const limitScope = product?.sourceId ?? input.keyScope ?? 'api';
  const saved = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO signals (id, type, source, subject, title, body, payload, idempotency_key, created_at,
         security_classification, security_decision, security_risk_score, correlation_id, source_id, external_id,
         record, record_version, language, kind, record_url)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (
           (SELECT COUNT(*) FROM signals
              WHERE created_at > ? AND source != '${IMPORT_SOURCE}' AND COALESCE(source_id, source) = ?) < ?
           AND (SELECT COUNT(*) FROM signals WHERE created_at > ? AND source != '${IMPORT_SOURCE}') < ?
         )
         ON CONFLICT DO NOTHING`,
    ).bind(
      signalId,
      type,
      // Imported rows do not count toward the limit, so a sender may not claim to be an import.
      input.source === IMPORT_SOURCE ? 'api' : sender,
      subject && redactSecrets(subject),
      redactSecrets(title),
      redactSecrets(body),
      // Redaction can cut into JSON; a payload that no longer parses is not kept.
      parseJson(redactSecrets(payload), null) ? redactSecrets(payload) : '{}',
      key,
      now,
      gate.classification,
      gate.decision,
      gate.riskScore,
      gate.correlationId,
      product?.sourceId ?? null,
      product?.eventId ?? null,
      product?.record ?? null,
      product?.version ?? null,
      product?.language ?? null,
      product?.kind ?? null,
      product?.recordUrl ?? null,
      new Date(Date.now() - 60_000).toISOString(),
      limitScope,
      SIGNALS_PER_MINUTE,
      new Date(Date.now() - 60_000).toISOString(),
      SIGNALS_GLOBAL_PER_MINUTE,
    ),
    ...runs.map(({ id, agent }) =>
      env.DB.prepare(
        `INSERT INTO runs (id, agent_id, department_id, trigger, status, input, trigger_ref, created_at,
           correlation_id, security_classification, security_decision, security_risk_score)
         SELECT ?, ?, ?, 'event', 'queued', ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM signals WHERE id = ?)`,
      ).bind(
        id,
        agent.id,
        agent.department_id,
        text,
        `signal:${signalId}`,
        now,
        gate.correlationId,
        gate.classification,
        gate.decision,
        gate.riskScore,
        signalId,
      ),
    ),
  ]);
  if (!saved[0]!.meta.changes) {
    const existing = key ? await findSignal(env, key) : null;
    if (existing) return existing;
    throw new ApiError(
      429,
      `Too many signals. The limit is ${SIGNALS_PER_MINUTE} per source per minute (and ${SIGNALS_GLOBAL_PER_MINUTE} overall).`,
    );
  }

  const runIds = runs.map((r) => r.id);
  await audit(env, 'signal', 'signal.received', 'signal', signalId, `${type}: ${redactSecrets(title)}`.slice(0, 320));
  await dispatchRuns(env, runIds);
  return { signalId, runIds, duplicate: false };
}

/** Remove everything loaded by seeds/demo.sql. Deleting runs cascades to approvals, artifacts, and evaluations. */
export async function importSignals(
  env: Env,
  type: string,
  items: ImportItem[],
): Promise<{ imported: number; duplicates: number }> {
  const now = Date.now();
  const pendingSecurityEvents: SecurityEventInput[] = [];
  let statements: D1PreparedStatement[];
  try {
    statements = await Promise.all(
      items.map(async (item, i) => {
        const fingerprint = JSON.stringify([type, item.subject, item.title, item.body, item.n]);
        const gate = await evaluateGateway(
          env,
          {
            source: IMPORT_SOURCE,
            kind: 'imported_signal',
            stage: 'ingest',
            trust: 'untrusted',
            content: `${item.subject ? `${item.subject}: ` : ''}${item.title}${item.body ? ` — ${item.body}` : ''}`,
          },
          pendingSecurityEvents,
        );
        if (isBlockedDecision(gate.decision)) throw new SecurityBlockedError(gate);
        return env.DB.prepare(
          `INSERT INTO signals (id, type, source, subject, title, body, idempotency_key, created_at,
             security_classification, security_decision, security_risk_score, correlation_id)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
        ).bind(
          newId('sig'),
          type,
          IMPORT_SOURCE,
          item.subject && redactSecrets(item.subject),
          redactSecrets(item.title),
          redactSecrets(item.body),
          `${IMPORT_SOURCE}:${await sha256(fingerprint)}`,
          // A millisecond apart, so that the last row counts as the newest.
          new Date(now - (items.length - 1 - i)).toISOString(),
          gate.classification,
          gate.decision,
          gate.riskScore,
          gate.correlationId,
        );
      }),
    );
  } finally {
    await flushSecurityEvents(env, pendingSecurityEvents);
  }
  const saved = await env.DB.batch(statements);
  const imported = saved.filter((r) => r.meta.changes).length;
  if (imported) await audit(env, 'owner', 'signals.imported', 'signal', null, `${imported} × ${type}`);
  return { imported, duplicates: items.length - imported };
}
