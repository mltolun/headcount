import { Validator, type Schema } from '@cfworker/json-schema';
import type { Proposal, ProposalStatus } from '@shared/types';
import { mask } from '@shared/mask';
import { ApiError, audit, newId, nowIso, parseJson } from './lib';
import { fetchPublicUrl } from './outbound';
import { evaluateGateway, isBlockedDecision } from './security/gateway';
import { redactSensitive } from './security/redact';

import { parseCaseTriggerRef } from './product-schedules';
import type { Env } from './types';

export const MAX_PROPOSALS = 5;
const DECISION_BATCH = 50;
const HOUR_MS = 60 * 60 * 1000;

type Params = Record<string, unknown>;

/** An operation the owner has switched on, as an agent is told about it. */
export interface Operation {
  name: string;
  description: string;
  params: Schema;
  expires_after_hours: number;
}

/** A bounded snapshot a connected product saved for one subject, already redacted before storage. */
export interface SubjectContext {
  summary: string | null;
  facts: Record<string, string>;
  recent: { title: string; text: string }[];
}

/** What a run needs to know when it works for a connected product, from an event or a scheduled case. */
export interface ProductContext {
  sourceId: string;
  eventId: string;
  record: string;
  recordUrl: string | null;
  version: string | null;
  language: string | null;
  operations: Operation[];
  subjectContext: SubjectContext | null;
  origin: 'event' | 'schedule';
}

export function formatSubjectContext(context: SubjectContext): string {
  const lines: string[] = [];
  if (context.summary) lines.push(`Summary: ${context.summary}`);
  const facts = Object.entries(context.facts);
  if (facts.length) {
    lines.push('Facts:');
    for (const [key, value] of facts) lines.push(`- ${key}: ${value}`);
  }
  if (context.recent.length) {
    lines.push('Recent items (newest first):');
    for (const item of context.recent) lines.push(`- ${item.title}${item.text ? ` — ${item.text}` : ''}`);
  }
  return lines.join('\n');
}

async function loadSubjectContext(env: Env, sourceId: string, record: string): Promise<SubjectContext | null> {
  const row = await env.DB.prepare(
    'SELECT snapshot FROM product_subject_context WHERE source_id = ? AND record = ? AND expires_at > ?',
  )
    .bind(sourceId, record, nowIso())
    .first<{ snapshot: string }>();
  if (!row) return null;
  const parsed = parseJson<Partial<SubjectContext> | null>(row.snapshot, null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const summary = typeof parsed.summary === 'string' && parsed.summary ? parsed.summary : null;
  const facts: Record<string, string> = {};
  if (parsed.facts && typeof parsed.facts === 'object' && !Array.isArray(parsed.facts)) {
    for (const [key, value] of Object.entries(parsed.facts)) if (typeof value === 'string') facts[key] = value;
  }
  const recent: { title: string; text: string }[] = [];
  if (Array.isArray(parsed.recent)) {
    for (const raw of parsed.recent) {
      if (!raw || typeof raw !== 'object') continue;
      const item = raw as Record<string, unknown>;
      const title = typeof item.title === 'string' ? item.title : '';
      if (!title) continue;
      recent.push({ title, text: typeof item.text === 'string' ? item.text : '' });
    }
  }
  if (!summary && !Object.keys(facts).length && !recent.length) return null;
  return { summary, facts, recent };
}

async function productOperations(env: Env, sourceId: string, type: string, agentId: string): Promise<Operation[]> {
  const { results } = await env.DB.prepare(
    `SELECT o.name, o.description, o.params, o.expires_after_hours FROM product_operations o
     JOIN product_event_agent_operations eo
       ON eo.source_id = o.source_id AND eo.operation_name = o.name
     WHERE eo.source_id = ? AND eo.type = ? AND eo.agent_id = ? AND o.enabled = 1
     ORDER BY o.name`,
  )
    .bind(sourceId, type, agentId)
    .all<{ name: string; description: string; params: string; expires_after_hours: number }>();
  return results.map((o) => ({ ...o, params: parseJson<Schema>(o.params, {}) }));
}

export function paramsError(schema: Schema, params: unknown): string | null {
  try {
    const result = new Validator(schema, '2020-12', false).validate(params);
    return result.valid ? null : (result.errors.at(-1)?.error ?? 'The values do not match the declared fields.');
  } catch {
    return 'The declared fields cannot be checked.';
  }
}

/**
 * Null for any run that may not propose an operation, such as one by an agent that only reads the event.
 * Returns the context even when every operation is switched off, so the product still gets a no-action decision.
 */
export async function productContext(
  env: Env,
  triggerRef: string | null,
  agentId: string,
): Promise<ProductContext | null> {
  if (triggerRef?.startsWith('signal:')) {
    const signal = await env.DB.prepare(
      `SELECT s.source_id, s.type, s.external_id, s.record, s.record_url, s.record_version, s.language FROM signals s
       JOIN product_event_agents ea ON ea.source_id = s.source_id AND ea.type = s.type AND ea.agent_id = ? AND ea.acts = 1
       WHERE s.id = ?`,
    )
      .bind(agentId, triggerRef.slice('signal:'.length))
      .first<{
        source_id: string;
        type: string;
        external_id: string;
        record: string;
        record_url: string | null;
        record_version: string | null;
        language: string | null;
      }>();
    if (signal) {
      return {
        sourceId: signal.source_id,
        eventId: signal.external_id,
        record: signal.record,
        recordUrl: signal.record_url,
        version: signal.record_version,
        language: signal.language,
        operations: await productOperations(env, signal.source_id, signal.type, agentId),
        subjectContext: await loadSubjectContext(env, signal.source_id, signal.record),
        origin: 'event',
      };
    }
    // The owner may have removed this agent's assignment after the event was accepted. If no other
    // acting agent owns the event, still close it with a no-action decision instead of stranding it.
    const orphan = await env.DB.prepare(
      `SELECT s.source_id, s.type, s.external_id, s.record, s.record_url, s.record_version, s.language
       FROM signals s JOIN signal_sources src ON src.id = s.source_id
       WHERE s.id = ? AND s.source_id IS NOT NULL`,
    )
      .bind(triggerRef.slice('signal:'.length))
      .first<{
        source_id: string;
        type: string;
        external_id: string;
        record: string;
        record_url: string | null;
        record_version: string | null;
        language: string | null;
      }>();
    if (!orphan) return null;
    const stillAssigned = await env.DB.prepare(
      'SELECT 1 AS ok FROM product_event_agents WHERE source_id = ? AND type = ? AND agent_id = ?',
    )
      .bind(orphan.source_id, orphan.type, agentId)
      .first();
    if (stillAssigned) return null;
    return {
      sourceId: orphan.source_id,
      eventId: orphan.external_id,
      record: orphan.record,
      recordUrl: orphan.record_url,
      version: orphan.record_version,
      language: orphan.language,
      operations: [],
      subjectContext: null,
      origin: 'event',
    };
  }

  const target = parseCaseTriggerRef(triggerRef);
  if (!target) return null;
  const scheduled = await env.DB.prepare(
    `SELECT e.source_id, e.type, e.record_type FROM product_events e
     JOIN product_event_agents ea
       ON ea.source_id = e.source_id AND ea.type = e.type AND ea.agent_id = ? AND ea.acts = 1
     WHERE e.source_id = ? AND e.type = ? AND e.trigger = 'schedule'`,
  )
    .bind(agentId, target.sourceId, target.type)
    .first<{ source_id: string; type: string; record_type: string | null }>();
  if (scheduled) {
    return {
      sourceId: scheduled.source_id,
      eventId: `${scheduled.type}@${target.window}`,
      record: `${scheduled.record_type || 'output'}/${target.window}`,
      recordUrl: null,
      version: target.window,
      language: null,
      operations: await productOperations(env, scheduled.source_id, scheduled.type, agentId),
      subjectContext: await loadSubjectContext(
        env,
        scheduled.source_id,
        `${scheduled.record_type || 'output'}/${target.window}`,
      ),
      origin: 'schedule',
    };
  }
  const orphanSchedule = await env.DB.prepare(
    "SELECT source_id, type, record_type FROM product_events WHERE source_id = ? AND type = ? AND trigger = 'schedule'",
  )
    .bind(target.sourceId, target.type)
    .first<{ source_id: string; type: string; record_type: string | null }>();
  if (!orphanSchedule) return null;
  const stillAssigned = await env.DB.prepare(
    'SELECT 1 AS ok FROM product_event_agents WHERE source_id = ? AND type = ? AND agent_id = ?',
  )
    .bind(orphanSchedule.source_id, orphanSchedule.type, agentId)
    .first();
  if (stillAssigned) return null;
  return {
    sourceId: orphanSchedule.source_id,
    eventId: `${orphanSchedule.type}@${target.window}`,
    record: `${orphanSchedule.record_type || 'output'}/${target.window}`,
    recordUrl: null,
    version: target.window,
    language: null,
    operations: [],
    subjectContext: null,
    origin: 'schedule',
  };
}

/** Keep what names a switched-on operation and matches its declared fields, one of each. */
export function checkProposals(operations: Operation[], proposed: { name: string; params: unknown }[]) {
  const accepted: { operation: Operation; params: Params }[] = [];
  let refused = 0;
  for (const { name, params } of proposed.slice(0, MAX_PROPOSALS)) {
    const operation = operations.find((o) => o.name === name);
    if (!operation || accepted.some((a) => a.operation === operation) || paramsError(operation.params, params))
      refused++;
    else accepted.push({ operation, params: params as Params });
  }
  return { accepted, refused };
}

/** Rows for an approval. Without a proposal, one `none` row still lets the product hear the decision. */
export function proposalStatements(
  env: Env,
  approvalId: string,
  context: ProductContext,
  accepted: { operation: Operation; params: Params }[],
): D1PreparedStatement[] {
  const rows = accepted.length
    ? accepted.map(({ operation: o, params }) => [o.name, params, o.params, o.expires_after_hours] as const)
    : ([['none', {}, {}, context.operations[0]?.expires_after_hours ?? 72]] as const);
  return rows.map(([name, params, schema, hours]) =>
    env.DB.prepare(
      `INSERT INTO proposals (id, approval_id, source_id, name, params, schema, event_id, record, record_url,
         version, expires_after_hours)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM approvals WHERE id = ?)`,
    ).bind(
      newId('op'),
      approvalId,
      context.sourceId,
      name,
      JSON.stringify(params),
      JSON.stringify(schema),
      context.eventId,
      context.record,
      context.recordUrl,
      context.version,
      hours,
      approvalId,
    ),
  );
}

/**
 * Statements that record the owner's decision, to run before the approval itself is updated.
 * A rejection replaces the proposals with one `none` row.
 */
export async function decisionStatements(
  env: Env,
  approvalId: string,
  decision: 'approved' | 'rejected',
  edits: { id: string; params: unknown }[],
): Promise<{ proposals: number; statements: D1PreparedStatement[] }> {
  const { results } = await env.DB.prepare(
    `SELECT p.id, p.name, p.schema, COALESCE(o.enabled, 0) AS enabled FROM proposals p
     LEFT JOIN product_operations o ON o.source_id = p.source_id AND o.name = p.name
     WHERE p.approval_id = ? ORDER BY p.rowid`,
  )
    .bind(approvalId)
    .all<{ id: string; name: string; schema: string; enabled: number }>();
  const undecided = "EXISTS (SELECT 1 FROM approvals WHERE id = ? AND status = 'pending')";
  if (decision === 'rejected') {
    const [first] = results;
    const statements = first
      ? [
          env.DB.prepare(
            `UPDATE proposals SET name = 'none', params = '{}', schema = '{}' WHERE id = ? AND ${undecided}`,
          ).bind(first.id, approvalId),
          env.DB.prepare(`DELETE FROM proposals WHERE approval_id = ? AND id != ? AND ${undecided}`).bind(
            approvalId,
            first.id,
            approvalId,
          ),
        ]
      : [];
    return { proposals: results.length, statements };
  }
  if (results.some((p) => p.name !== 'none' && !p.enabled))
    throw new ApiError(409, 'This operation is switched off. Switch it on in Connect, or reject the request.');
  const statements = edits.map(({ id, params }) => {
    const proposal = results.find((p) => p.id === id && p.name !== 'none');
    if (!proposal) throw new ApiError(400, 'That operation is not part of this request.');
    const invalid = paramsError(parseJson<Schema>(proposal.schema, {}), params);
    if (invalid) throw new ApiError(400, `${proposal.name}: ${invalid}`);
    return env.DB.prepare(`UPDATE proposals SET params = ? WHERE id = ? AND ${undecided}`).bind(
      JSON.stringify(params),
      id,
      approvalId,
    );
  });
  return { proposals: results.length, statements };
}

/**
 * Close a product event whose acting run failed or was cancelled before an approval could be created.
 * The product receives a terminal `failed` or `cancelled` decision with one `none` operation to acknowledge.
 */
export async function closeProductRun(
  env: Env,
  runId: string,
  outcome: 'failed' | 'cancelled',
  reason: string,
): Promise<string | null> {
  const run = await env.DB.prepare('SELECT id, agent_id, department_id, trigger_ref FROM runs WHERE id = ?')
    .bind(runId)
    .first<{ id: string; agent_id: string; department_id: string; trigger_ref: string | null }>();
  if (!run) return null;

  let target: {
    source_id: string;
    external_id: string;
    record: string;
    record_url: string | null;
    version: string | null;
  } | null = null;
  if (run.trigger_ref?.startsWith('signal:')) {
    target =
      (await env.DB.prepare(
        `SELECT s.source_id, s.external_id, s.record, s.record_url, s.record_version AS version
         FROM signals s JOIN signal_sources src ON src.id = s.source_id
         WHERE s.id = ? AND s.source_id IS NOT NULL`,
      )
        .bind(run.trigger_ref.slice('signal:'.length))
        .first<{
          source_id: string;
          external_id: string;
          record: string;
          record_url: string | null;
          version: string | null;
        }>()) ?? null;
  } else {
    const parsed = parseCaseTriggerRef(run.trigger_ref);
    if (parsed) {
      const scheduled = await env.DB.prepare(
        "SELECT source_id, type, record_type FROM product_events WHERE source_id = ? AND type = ? AND trigger = 'schedule'",
      )
        .bind(parsed.sourceId, parsed.type)
        .first<{ source_id: string; type: string; record_type: string | null }>();
      if (scheduled)
        target = {
          source_id: scheduled.source_id,
          external_id: `${scheduled.type}@${parsed.window}`,
          record: `${scheduled.record_type || 'output'}/${parsed.window}`,
          record_url: null,
          version: parsed.window,
        };
    }
  }
  if (!target) return null;

  const approvalId = newId('apr');
  const proposalId = newId('op');
  const now = nowIso();
  const note = (reason.trim() || 'The run ended before an action could be proposed.').slice(0, 600);
  const title =
    outcome === 'failed'
      ? `Could not prepare an action for ${target.record}`
      : `Cancelled before preparing an action for ${target.record}`;
  const saved = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO approvals (id, run_id, department_id, agent_id, kind, title, description, action_type, status,
         decision_note, decided_by, decided_at, created_at, product_outcome)
       SELECT ?, ?, ?, ?, 'gate', ?, ?, 'none', 'rejected', ?, 'system', ?, ?, ?
       WHERE NOT EXISTS (SELECT 1 FROM approvals WHERE run_id = ?)`,
    ).bind(
      approvalId,
      run.id,
      run.department_id,
      run.agent_id,
      title.slice(0, 240),
      note.slice(0, 1200),
      note,
      now,
      now,
      outcome,
      run.id,
    ),
    env.DB.prepare(
      `INSERT INTO proposals (id, approval_id, source_id, name, params, schema, event_id, record, record_url, version,
         expires_after_hours)
       SELECT ?, ?, ?, 'none', '{}', '{}', ?, ?, ?, ?, 72
       WHERE EXISTS (SELECT 1 FROM approvals WHERE id = ? AND run_id = ?)`,
    ).bind(
      proposalId,
      approvalId,
      target.source_id,
      target.external_id,
      target.record,
      target.record_url,
      target.version,
      approvalId,
      run.id,
    ),
  ]);
  if (!saved[0]!.meta.changes) return null;
  await audit(env, 'system', `product.${outcome}`, 'approval', approvalId, `${target.record}: ${note}`.slice(0, 300));
  return approvalId;
}

/** The proposals of each approval, for the console. */
export async function listProposals(env: { DB: D1Database }, approvalIds: string[]) {
  const byApproval = new Map<string, Proposal[]>();
  if (!approvalIds.length) return byApproval;
  const { results } = await env.DB.prepare(
    `SELECT id, approval_id, name, params, record, record_url, status, retryable, detail, url FROM proposals
     WHERE approval_id IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
  )
    .bind(JSON.stringify(approvalIds))
    .all<Omit<Proposal, 'params' | 'retryable'> & { approval_id: string; params: string; retryable: number }>();
  for (const { approval_id, params, retryable, ...row } of results) {
    const list = byApproval.get(approval_id) ?? [];
    list.push({ ...row, params: parseJson<Params>(params, {}), retryable: retryable === 1 });
    byApproval.set(approval_id, list);
  }
  return byApproval;
}

/** Decisions the product has not given a final result for, oldest first. */
export async function openDecisions(env: Env, sourceId: string) {
  const { results } = await env.DB.prepare(
    `WITH open AS (
       SELECT DISTINCT ap.id, ap.status, ap.product_outcome, ap.decided_at, ap.decision_note
       FROM proposals p JOIN approvals ap ON ap.id = p.approval_id
       WHERE p.source_id = ?1 AND (p.status IS NULL OR p.retryable = 1) AND ap.status != 'pending'
       ORDER BY ap.decided_at, ap.id LIMIT ?2
     )
     SELECT open.id AS approval_id, open.status AS decision, open.product_outcome, open.decided_at, open.decision_note,
            p.id, p.name, p.params, p.event_id, p.record, p.version, p.expires_after_hours
     FROM open JOIN proposals p ON p.approval_id = open.id
     WHERE p.status IS NULL OR p.retryable = 1 ORDER BY open.decided_at, open.id, p.rowid`,
  )
    .bind(sourceId, DECISION_BATCH)
    .all<{
      approval_id: string;
      decision: 'approved' | 'rejected';
      product_outcome: 'failed' | 'cancelled' | null;
      decided_at: string;
      decision_note: string | null;
      id: string;
      name: string;
      params: string;
      event_id: string;
      record: string;
      version: string | null;
      expires_after_hours: number;
    }>();
  const decisions = new Map<string, Decision>();
  for (const row of results) {
    const outcome = row.product_outcome ?? row.decision;
    const entry = decisions.get(row.approval_id) ?? {
      id: row.approval_id,
      decision: outcome,
      decided_at: row.decided_at,
      expires_at: new Date(Date.parse(row.decided_at) + row.expires_after_hours * HOUR_MS).toISOString(),
      event_id: row.event_id,
      subject: row.record,
      version: row.version,
      ...(row.product_outcome ? { reason: row.decision_note ?? '' } : {}),
      operations: [],
    };
    entry.operations.push({ id: row.id, name: row.name, params: parseJson<Params>(row.params, {}) });
    decisions.set(row.approval_id, entry);
  }
  return [...decisions.values()];
}

export interface Decision {
  id: string;
  decision: 'approved' | 'rejected' | 'failed' | 'cancelled';
  decided_at: string;
  expires_at: string;
  event_id: string;
  subject: string;
  version: string | null;
  /** Why Headcount closed the event without an owner decision, for `failed` and `cancelled`. */
  reason?: string;
  operations: { id: string; name: string; params: Params }[];
}

/** Store what the product did. The first final result wins, so a repeat changes nothing. */
export async function recordResult(
  env: Env,
  sourceId: string,
  result: { id: string; status: ProposalStatus; retryable: boolean; detail: string | null; url: string | null },
): Promise<{ name: string; changed: boolean }> {
  const row = await env.DB.prepare(
    `SELECT p.name, p.status, p.retryable, p.approval_id, ap.status AS decision, ap.run_id FROM proposals p
     JOIN approvals ap ON ap.id = p.approval_id WHERE p.id = ? AND p.source_id = ?`,
  )
    .bind(result.id, sourceId)
    .first<{
      name: string;
      status: string | null;
      retryable: number;
      approval_id: string;
      decision: string;
      run_id: string;
    }>();
  if (!row) throw new ApiError(404, 'Operation not found.');
  if (row.decision === 'pending') throw new ApiError(409, 'This operation has not been decided yet.');
  const now = new Date().toISOString();
  const saved = await env.DB.prepare(
    `UPDATE proposals SET status = ?, retryable = ?, detail = ?, url = ?, reported_at = ?
     WHERE id = ? AND (status IS NULL OR retryable = 1)`,
  )
    .bind(result.status, result.retryable ? 1 : 0, result.detail, result.url, now, result.id)
    .run();
  if (saved.meta.changes) {
    const counts = await env.DB.prepare(
      `SELECT COUNT(*) AS total, SUM(CASE WHEN status IS NULL OR retryable = 1 THEN 1 ELSE 0 END) AS open,
              SUM(CASE WHEN status = 'done' THEN 1 ELSE 0 END) AS done FROM proposals WHERE approval_id = ?`,
    )
      .bind(row.approval_id)
      .first<{ total: number; open: number; done: number }>();
    const open = Number(counts?.open ?? 0);
    const total = Number(counts?.total ?? 0);
    const done = Number(counts?.done ?? 0);
    const status = open > 0 ? 'pending' : done === total && total > 0 ? 'executed' : 'failed';
    await env.DB.prepare(
      `UPDATE run_outcomes SET status = ?, detail = COALESCE(?, detail), updated_at = ? WHERE run_id = ?`,
    )
      .bind(status, status === 'pending' ? null : result.detail, now, row.run_id)
      .run();
  }
  return { name: row.name, changed: saved.meta.changes > 0 };
}

/** Sign and fetch a bounded read-only snapshot from a connected product's declared lookup URL. */
export async function lookupSubjectContext(
  env: Env,
  sourceId: string,
  record: string,
  eventId: string,
): Promise<boolean> {
  const source = await env.DB.prepare('SELECT name, lookup_url, lookup_secret, mask FROM signal_sources WHERE id = ?')
    .bind(sourceId)
    .first<{ name: string; lookup_url: string | null; lookup_secret: string | null; mask: number }>();
  if (!source?.lookup_url || !source.lookup_secret) return false;
  let url: URL;
  try {
    url = new URL(source.lookup_url);
  } catch {
    return false;
  }
  const body = JSON.stringify({ source: sourceId, record, event_id: eventId });
  const timestamp = nowIso();
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(source.lookup_secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const signature = Array.from(
    new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${timestamp}.${body}`))),
    (byte) => byte.toString(16).padStart(2, '0'),
  ).join('');
  let res: Response;
  try {
    res = await fetchPublicUrl(url, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-headcount-source': sourceId,
        'x-headcount-timestamp': timestamp,
        'x-headcount-signature': signature,
      },
      body,
      signal: AbortSignal.timeout(8000),
    });
  } catch {
    return false;
  }
  if (!res.ok) return false;
  const text = await res.text();
  if (text.length > 16_000) return false;
  let data: Record<string, unknown>;
  try {
    const parsed = JSON.parse(text) as unknown;
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    data = parsed as Record<string, unknown>;
  } catch {
    return false;
  }
  const summary = typeof data.summary === 'string' ? data.summary.trim().slice(0, 1000) : '';
  const facts: Record<string, string> = {};
  if (data.facts && typeof data.facts === 'object' && !Array.isArray(data.facts)) {
    const entries = Object.entries(data.facts as Record<string, unknown>).slice(0, 20);
    for (const [key, value] of entries) {
      if (!/^[A-Za-z0-9_.-]{1,60}$/.test(key)) continue;
      if (typeof value === 'string') facts[key] = value.trim().slice(0, 500);
      else if (typeof value === 'number' && Number.isFinite(value)) facts[key] = String(value);
      else if (typeof value === 'boolean') facts[key] = String(value);
    }
  }
  const recent: { title: string; text: string }[] = [];
  if (Array.isArray(data.recent)) {
    for (const raw of data.recent.slice(0, 10)) {
      if (typeof raw === 'string' && raw.trim()) recent.push({ title: raw.trim().slice(0, 200), text: '' });
      else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const item = raw as Record<string, unknown>;
        const title = typeof item.title === 'string' ? item.title.trim().slice(0, 200) : '';
        if (title)
          recent.push({
            title,
            text: typeof item.text === 'string' ? item.text.trim().slice(0, 500) : '',
          });
      }
    }
  }
  if (!summary && !Object.keys(facts).length && !recent.length) return false;
  const snapshot = { summary: summary || null, facts, recent };
  const serialized = JSON.stringify(snapshot);
  if (new TextEncoder().encode(serialized).length > 8000) return false;
  const gated = await evaluateGateway(env, {
    source: source.name,
    kind: 'subject_lookup',
    stage: 'ingest',
    trust: 'untrusted',
    content: source.mask ? mask(serialized) : serialized,
    ref: { sourceId, record },
  });
  if (isBlockedDecision(gated.decision)) return false;
  const clean = (value: string) => redactSensitive(source.mask ? mask(value) : value).content;
  const sanitized = {
    summary: snapshot.summary ? clean(snapshot.summary) : null,
    facts: Object.fromEntries(Object.entries(facts).map(([key, value]) => [key, clean(value)])),
    recent: recent.map((item) => ({ title: clean(item.title), text: clean(item.text) })),
  };
  const finalSerialized = JSON.stringify(sanitized);
  const bytes = new TextEncoder().encode(finalSerialized).length;
  if (bytes > 8000) return false;
  const now = Date.now();
  await env.DB.prepare(
    `INSERT INTO product_subject_context (source_id, record, snapshot, bytes, updated_at, expires_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(source_id, record) DO UPDATE SET snapshot = excluded.snapshot, bytes = excluded.bytes,
       updated_at = excluded.updated_at, expires_at = excluded.expires_at`,
  )
    .bind(
      sourceId,
      record,
      finalSerialized,
      bytes,
      new Date(now).toISOString(),
      new Date(now + 3_600_000).toISOString(),
    )
    .run();
  await audit(env, 'system', 'product.lookup', 'source', sourceId, `${record}: read-only lookup stored`);
  return true;
}
