import { Validator, type Schema } from '@cfworker/json-schema';
import type { Proposal, ProposalStatus } from '@shared/types';
import { ApiError, audit, newId, nowIso, parseJson } from './lib';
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

/** What a run needs to know when a product's event started it. */
export interface ProductContext {
  sourceId: string;
  eventId: string;
  record: string;
  recordUrl: string | null;
  version: string | null;
  language: string | null;
  operations: Operation[];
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
  if (!triggerRef?.startsWith('signal:')) return null;
  const signal = await env.DB.prepare(
    `SELECT s.source_id, s.external_id, s.record, s.record_url, s.record_version, s.language FROM signals s
     JOIN product_event_agents ea ON ea.source_id = s.source_id AND ea.type = s.type AND ea.agent_id = ? AND ea.acts = 1
     WHERE s.id = ?`,
  )
    .bind(agentId, triggerRef.slice('signal:'.length))
    .first<{
      source_id: string;
      external_id: string;
      record: string;
      record_url: string | null;
      record_version: string | null;
      language: string | null;
    }>();
  if (!signal) return null;
  const { results } = await env.DB.prepare(
    `SELECT name, description, params, expires_after_hours FROM product_operations
     WHERE source_id = ? AND enabled = 1 ORDER BY name`,
  )
    .bind(signal.source_id)
    .all<{ name: string; description: string; params: string; expires_after_hours: number }>();
  return {
    sourceId: signal.source_id,
    eventId: signal.external_id,
    record: signal.record,
    recordUrl: signal.record_url,
    version: signal.record_version,
    language: signal.language,
    operations: results.map((o) => ({ ...o, params: parseJson<Schema>(o.params, {}) })),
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
  const run = await env.DB.prepare(
    `SELECT r.id, r.agent_id, r.department_id, s.source_id, s.external_id, s.record, s.record_url, s.record_version
     FROM runs r
     JOIN signals s ON r.trigger_ref = 'signal:' || s.id
     JOIN product_event_agents ea
       ON ea.source_id = s.source_id AND ea.type = s.type AND ea.agent_id = r.agent_id AND ea.acts = 1
     WHERE r.id = ? AND s.source_id IS NOT NULL`,
  )
    .bind(runId)
    .first<{
      id: string;
      agent_id: string;
      department_id: string;
      source_id: string;
      external_id: string;
      record: string;
      record_url: string | null;
      record_version: string | null;
    }>();
  if (!run) return null;
  const approvalId = newId('apr');
  const proposalId = newId('op');
  const now = nowIso();
  const note = (reason.trim() || 'The run ended before an action could be proposed.').slice(0, 600);
  const title =
    outcome === 'failed'
      ? `Could not prepare an action for ${run.record}`
      : `Cancelled before preparing an action for ${run.record}`;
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
      run.source_id,
      run.external_id,
      run.record,
      run.record_url,
      run.record_version,
      approvalId,
      run.id,
    ),
  ]);
  if (!saved[0]!.meta.changes) return null;
  await enqueueProductNotice(env, approvalId, now);
  await audit(env, 'system', `product.${outcome}`, 'approval', approvalId, `${run.record}: ${note}`.slice(0, 300));
  return approvalId;
}

/** Mark a decided product approval for a signed notice when the product registered a notice endpoint. */
export async function enqueueProductNotice(env: Env, approvalId: string, now = nowIso()): Promise<boolean> {
  const configured = await env.DB.prepare(
    `SELECT 1 AS found FROM proposals p JOIN signal_sources s ON s.id = p.source_id
     WHERE p.approval_id = ? AND s.notify_url IS NOT NULL AND s.notify_secret IS NOT NULL LIMIT 1`,
  )
    .bind(approvalId)
    .first();
  if (!configured) return false;
  const updated = await env.DB.prepare(
    `UPDATE approvals SET product_notify_status = 'pending', product_notify_attempts = 0,
       product_notify_next_at = ?, product_notify_error = NULL
     WHERE id = ? AND product_notify_status IS NULL`,
  )
    .bind(now, approvalId)
    .run();
  return updated.meta.changes > 0;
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
    `SELECT p.name, p.status, p.retryable, ap.status AS decision FROM proposals p
     JOIN approvals ap ON ap.id = p.approval_id WHERE p.id = ? AND p.source_id = ?`,
  )
    .bind(result.id, sourceId)
    .first<{ name: string; status: string | null; retryable: number; decision: string }>();
  if (!row) throw new ApiError(404, 'Operation not found.');
  if (row.decision === 'pending') throw new ApiError(409, 'This operation has not been decided yet.');
  const saved = await env.DB.prepare(
    `UPDATE proposals SET status = ?, retryable = ?, detail = ?, url = ?, reported_at = ?
     WHERE id = ? AND (status IS NULL OR retryable = 1)`,
  )
    .bind(result.status, result.retryable ? 1 : 0, result.detail, result.url, new Date().toISOString(), result.id)
    .run();
  return { name: row.name, changed: saved.meta.changes > 0 };
}
