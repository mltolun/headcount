import type {
  Agent,
  Approval,
  Artifact,
  AuditEntry,
  Department,
  Evaluation,
  GatedAction,
  Run,
  RunStatus,
  SecurityMetadata,
} from '@shared/types';
import { humanCron, nextCronRun } from './cron';
import { parseJson } from './lib';

interface DepartmentRow {
  id: string;
  name: string;
  tagline: string;
  approval_label: string;
  gate_action: string | null;
  gate_description: string;
  autonomy: number;
  sort_order: number;
  notes: string;
}

export interface AgentRow {
  id: string;
  department_id: string;
  name: string;
  job: string;
  instructions: string;
  schedule_cron: string | null;
  schedule_tz: string;
  event_types: string;
  tools: string;
  enabled: number;
  next_run_at: string | null;
  last_run_at: string | null;
  sort_order: number;
  pending_approvals?: number;
  runs_7d?: number;
  department_name?: string;
}

export interface RunRow extends Omit<
  Run,
  'gated_action' | 'status' | 'artifacts' | 'approval' | 'evaluation' | 'security'
> {
  status: Exclude<RunStatus, 'cancelled'>;
  gated_action: string | null;
  cancelled_at: string | null;
  tenant_id?: string;
  security_classification?: string | null;
  security_decision?: string | null;
  security_risk_score?: number | null;
  correlation_id?: string | null;
}

type ApprovalRow = Omit<Approval, 'artifacts'>;

interface ArtifactRow extends Omit<Artifact, 'meta'> {
  meta: string;
}

type EvaluationRow = Evaluation;

function eventLabel(type: string): string {
  switch (type) {
    case 'ticket.created':
      return 'new ticket';
    case 'question.received':
      return 'new customer question';
    case 'lead.added':
      return 'new lead';
    case 'charge.created':
      return 'new charge';
    default:
      return type;
  }
}

function eventLabels(types: string[]): string {
  if (!types.length) return '';
  return `On ${types.map(eventLabel).join(' / ')}`;
}

function mapDepartment(row: DepartmentRow): Department {
  return {
    id: row.id,
    name: row.name,
    tagline: row.tagline,
    approval_label: row.approval_label,
    gate_action: row.gate_action ?? null,
    gate_description: row.gate_description ?? '',
    autonomy: Number(row.autonomy),
    sort_order: Number(row.sort_order),
    notes: row.notes ?? '',
  };
}

export function mapAgent(row: AgentRow): Agent {
  const schedule_cron: string | null = row.schedule_cron ?? null;
  const schedule_tz: string = row.schedule_tz || 'UTC';
  const event_types: string[] = parseJson<string[]>(row.event_types, []);
  const enabled = Boolean(row.enabled);
  let nextEffective: string | null = null;
  if (enabled && schedule_cron) {
    nextEffective = row.next_run_at || nextCronRun(schedule_cron, schedule_tz);
  }
  return {
    id: row.id,
    department_id: row.department_id,
    name: row.name,
    job: row.job,
    instructions: row.instructions || '',
    schedule_cron,
    schedule_tz,
    event_types,
    tools: parseJson<string[]>(row.tools, []),
    enabled,
    next_run_at: row.next_run_at ?? null,
    last_run_at: row.last_run_at ?? null,
    sort_order: Number(row.sort_order),
    next_run_at_effective: nextEffective,
    schedule_label: schedule_cron
      ? humanCron(schedule_cron, schedule_tz)
      : event_types.length
        ? eventLabels(event_types)
        : 'Manual only',
    pending_approvals: row.pending_approvals !== undefined ? Number(row.pending_approvals) : undefined,
    runs_7d: row.runs_7d !== undefined ? Number(row.runs_7d) : undefined,
  };
}

function mapRun(row: RunRow): Run {
  const security: SecurityMetadata | null =
    row.security_classification || row.security_decision
      ? {
          classification: (row.security_classification ?? 'UNTRUSTED') as SecurityMetadata['classification'],
          decision: (row.security_decision ?? 'ALLOW') as SecurityMetadata['decision'],
          risk_score: Number(row.security_risk_score ?? 0),
          correlation_id: row.correlation_id ?? null,
        }
      : null;
  return {
    id: row.id,
    agent_id: row.agent_id,
    department_id: row.department_id,
    trigger: row.trigger,
    status: row.cancelled_at ? 'cancelled' : row.status,
    input: row.input ?? null,
    summary: row.summary ?? null,
    output: row.output ?? null,
    gated_action: parseJson<GatedAction | null>(row.gated_action, null),
    tokens_in: Number(row.tokens_in || 0),
    tokens_out: Number(row.tokens_out || 0),
    cost_usd: Number(row.cost_usd || 0),
    latency_ms: row.latency_ms === null || row.latency_ms === undefined ? null : Number(row.latency_ms),
    provider: row.provider ?? null,
    model: row.model ?? null,
    scheduled_for: row.scheduled_for ?? null,
    trigger_ref: row.trigger_ref ?? null,
    evaluation_score:
      row.evaluation_score === null || row.evaluation_score === undefined ? null : Number(row.evaluation_score),
    verdict: row.verdict ?? null,
    error: row.error ?? null,
    created_at: row.created_at,
    started_at: row.started_at ?? null,
    finished_at: row.finished_at ?? null,
    security,
    agent_name: row.agent_name,
    agent_job: row.agent_job,
    department_name: row.department_name,
  };
}

function mapApproval(row: ApprovalRow): Approval {
  return {
    id: row.id,
    run_id: row.run_id,
    department_id: row.department_id,
    agent_id: row.agent_id,
    kind: row.kind,
    title: row.title,
    description: row.description || '',
    action_type: row.action_type || 'review',
    amount_cents: row.amount_cents === null || row.amount_cents === undefined ? null : Number(row.amount_cents),
    currency: row.currency ?? null,
    status: row.status,
    decision_note: row.decision_note ?? null,
    decided_by: row.decided_by ?? null,
    created_at: row.created_at,
    decided_at: row.decided_at ?? null,
    delivery_status: row.delivery_status ?? null,
    delivery_attempts: Number(row.delivery_attempts || 0),
    delivery_error: row.delivery_error ?? null,
    run_summary: row.run_summary,
    run_created_at: row.run_created_at,
    run_status: row.run_status,
    run_input: row.run_input,
    agent_name: row.agent_name,
    agent_job: row.agent_job,
    department_name: row.department_name,
    approval_label: row.approval_label,
  };
}

function mapArtifact(row: ArtifactRow): Artifact {
  return {
    id: row.id,
    run_id: row.run_id,
    agent_id: row.agent_id,
    department_id: row.department_id,
    kind: row.kind,
    title: row.title,
    body: row.body || '',
    meta: parseJson<Record<string, unknown>>(row.meta, {}),
    created_at: row.created_at,
  };
}

function mapEvaluation(row: EvaluationRow): Evaluation {
  return {
    id: row.id,
    run_id: row.run_id,
    department_id: row.department_id,
    score: row.score === null || row.score === undefined ? null : Number(row.score),
    verdict: row.verdict ?? null,
    note: row.note ?? null,
    source: row.source,
    created_by: row.created_by ?? null,
    created_at: row.created_at,
  };
}

const RUN_SELECT = `
  SELECT r.*, a.name AS agent_name, a.job AS agent_job, d.name AS department_name
  FROM runs r
  JOIN agents a ON a.id = r.agent_id AND a.tenant_id = r.tenant_id
  JOIN departments d ON d.id = r.department_id AND d.tenant_id = r.tenant_id
`;

const APPROVAL_SELECT = `
  SELECT ap.*, r.summary AS run_summary, r.created_at AS run_created_at,
         CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled' ELSE r.status END AS run_status, r.input AS run_input,
         a.name AS agent_name, a.job AS agent_job, d.name AS department_name, d.approval_label AS approval_label
  FROM approvals ap
  JOIN runs r ON r.id = ap.run_id AND r.tenant_id = ap.tenant_id
  JOIN agents a ON a.id = ap.agent_id AND a.tenant_id = ap.tenant_id
  JOIN departments d ON d.id = ap.department_id AND d.tenant_id = ap.tenant_id
`;

export interface ApprovalDetailRow {
  id: string;
  run_id: string;
  agent_id: string;
  department_id: string;
  action_type: string;
  title: string;
  description: string;
  amount_cents: number | null;
  currency: string | null;
  decision_note: string | null;
  decided_at: string | null;
  gated_action: string | null;
  input: string | null;
  output: string | null;
  status: string;
  kind: string;
}

export async function getApprovalDetail(
  env: { DB: D1Database },
  id: string,
  tenantId: string,
): Promise<ApprovalDetailRow | null> {
  return env.DB.prepare(
    'SELECT ap.*, r.gated_action, r.input, r.output FROM approvals ap JOIN runs r ON r.id = ap.run_id AND r.tenant_id = ap.tenant_id WHERE ap.id = ? AND ap.tenant_id = ?',
  )
    .bind(id, tenantId)
    .first<ApprovalDetailRow>();
}

type Db = { DB: D1Database };

export async function getAgent(env: Db, id: string, tenantId: string): Promise<Agent | null> {
  const row = await env.DB.prepare('SELECT * FROM agents WHERE tenant_id = ? AND id = ?')
    .bind(tenantId, id)
    .first<AgentRow>();
  return row ? mapAgent(row) : null;
}

export async function getDepartment(env: Db, id: string, tenantId: string): Promise<Department | null> {
  const row = await env.DB.prepare('SELECT * FROM departments WHERE tenant_id = ? AND id = ?')
    .bind(tenantId, id)
    .first<DepartmentRow>();
  return row ? mapDepartment(row) : null;
}

export async function listDepartments(env: Db, tenantId: string): Promise<Department[]> {
  const { results } = await env.DB.prepare('SELECT * FROM departments WHERE tenant_id = ? ORDER BY sort_order')
    .bind(tenantId)
    .all<DepartmentRow>();
  return results.map(mapDepartment);
}

export async function listAgentsWithCounts(env: Db, runsSince: string, tenantId: string): Promise<Agent[]> {
  const { results } = await env.DB.prepare(
    `SELECT a.*,
            (SELECT COUNT(*) FROM approvals ap WHERE ap.tenant_id = a.tenant_id AND ap.agent_id = a.id AND ap.status = 'pending') AS pending_approvals,
            (SELECT COUNT(*) FROM runs r WHERE r.tenant_id = a.tenant_id AND r.agent_id = a.id AND r.created_at >= ?) AS runs_7d
     FROM agents a WHERE a.tenant_id = ?`,
  )
    .bind(runsSince, tenantId)
    .all<AgentRow>();
  return results.map(mapAgent);
}

/** Every agent with its department name, in organization order. */
export async function listAgentsWithDepartment(
  env: Db,
  tenantId: string,
): Promise<(Agent & { department_name: string })[]> {
  const { results } = await env.DB.prepare(
    `SELECT a.*, d.name AS department_name FROM agents a JOIN departments d ON d.id = a.department_id AND d.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? ORDER BY d.sort_order, a.sort_order`,
  )
    .bind(tenantId)
    .all<AgentRow>();
  return results.map((row) => ({ ...mapAgent(row), department_name: row.department_name || '' }));
}

export async function agentCountsByDepartment(
  env: Db,
  tenantId: string,
): Promise<Map<string, { total: number; enabled: number }>> {
  const { results } = await env.DB.prepare(
    'SELECT department_id, COUNT(*) AS total, SUM(enabled) AS enabled FROM agents WHERE tenant_id = ? GROUP BY department_id',
  )
    .bind(tenantId)
    .all<{ department_id: string; total: number; enabled: number }>();
  return new Map(results.map((r) => [r.department_id, r]));
}

export async function pendingByDepartment(env: Db, tenantId: string): Promise<Map<string, number>> {
  const { results } = await env.DB.prepare(
    "SELECT department_id, COUNT(*) AS total FROM approvals WHERE tenant_id = ? AND status = 'pending' GROUP BY department_id",
  )
    .bind(tenantId)
    .all<{ department_id: string; total: number }>();
  return new Map(results.map((r) => [r.department_id, Number(r.total)]));
}

export async function recentActivity(env: Db, limit: number, tenantId: string): Promise<AuditEntry[]> {
  const { results } = await env.DB.prepare(
    'SELECT id, actor, action, entity_type, entity_id, detail, created_at FROM audit_log WHERE tenant_id = ? ORDER BY created_at DESC, id DESC LIMIT ?',
  )
    .bind(tenantId, limit)
    .all<AuditEntry>();
  return results;
}

export async function getRunRow(env: Db, id: string, tenantId: string): Promise<RunRow | null> {
  return env.DB.prepare(`${RUN_SELECT} WHERE r.tenant_id = ? AND r.id = ?`).bind(tenantId, id).first<RunRow>();
}

export async function getRun(env: Db, id: string, tenantId: string): Promise<Run | null> {
  const row = await getRunRow(env, id, tenantId);
  return row ? mapRun(row) : null;
}

export async function recentRuns(env: Db, since: string, limit: number, tenantId: string): Promise<Run[]> {
  const { results } = await env.DB.prepare(
    `${RUN_SELECT} WHERE r.tenant_id = ? AND r.created_at >= ? ORDER BY r.created_at DESC LIMIT ?`,
  )
    .bind(tenantId, since, limit)
    .all<RunRow>();
  return results.map(mapRun);
}

export interface RunFilter {
  department?: string;
  agent?: string;
  status?: RunStatus;
  q?: string;
  limit: number;
  offset: number;
}

export async function listRuns(env: Db, filter: RunFilter, tenantId: string): Promise<{ items: Run[]; total: number }> {
  const where: string[] = ['r.tenant_id = ?'];
  const binds: unknown[] = [tenantId];
  if (filter.department) {
    where.push('r.department_id = ?');
    binds.push(filter.department);
  }
  if (filter.agent) {
    where.push('r.agent_id = ?');
    binds.push(filter.agent);
  }
  if (filter.status === 'cancelled') {
    where.push('r.cancelled_at IS NOT NULL');
  } else if (filter.status) {
    where.push('r.status = ? AND r.cancelled_at IS NULL');
    binds.push(filter.status);
  }
  if (filter.q) {
    // instr() treats % and _ as ordinary text, unlike LIKE.
    where.push(
      "instr(lower(r.id || ' ' || a.name || ' ' || COALESCE(r.summary, '') || ' ' || COALESCE(r.input, '')), lower(?)) > 0",
    );
    binds.push(filter.q);
  }
  const clause = `WHERE ${where.join(' AND ')}`;
  const count = await env.DB.prepare(
    `SELECT COUNT(*) AS total FROM runs r JOIN agents a ON a.id = r.agent_id AND a.tenant_id = r.tenant_id ${clause}`,
  )
    .bind(...binds)
    .first<{ total: number }>();
  const { results } = await env.DB.prepare(`${RUN_SELECT} ${clause} ORDER BY r.created_at DESC, r.id LIMIT ? OFFSET ?`)
    .bind(...binds, filter.limit, filter.offset)
    .all<RunRow>();
  return { items: results.map(mapRun), total: Number(count?.total || 0) };
}

export async function getApproval(env: Db, id: string, tenantId: string): Promise<Approval | null> {
  const row = await env.DB.prepare(`${APPROVAL_SELECT} WHERE ap.tenant_id = ? AND ap.id = ?`)
    .bind(tenantId, id)
    .first<ApprovalRow>();
  return row ? mapApproval(row) : null;
}

export async function getApprovalForRun(env: Db, runId: string, tenantId: string): Promise<Approval | null> {
  const row = await env.DB.prepare(`${APPROVAL_SELECT} WHERE ap.tenant_id = ? AND ap.run_id = ?`)
    .bind(tenantId, runId)
    .first<ApprovalRow>();
  return row ? mapApproval(row) : null;
}

export async function listApprovals(
  env: Db,
  status: 'pending' | 'decided' | 'all',
  limit: number,
  offset = 0,
  tenantId: string,
): Promise<{ items: Approval[]; total: number }> {
  const clause =
    status === 'pending'
      ? "WHERE ap.tenant_id = ? AND ap.status = 'pending'"
      : status === 'decided'
        ? "WHERE ap.tenant_id = ? AND ap.status != 'pending'"
        : 'WHERE ap.tenant_id = ?';
  const order = status === 'pending' ? 'ASC' : 'DESC';
  const [list, count] = await Promise.all([
    env.DB.prepare(`${APPROVAL_SELECT} ${clause} ORDER BY ap.created_at ${order}, ap.id LIMIT ? OFFSET ?`)
      .bind(tenantId, limit, offset)
      .all<ApprovalRow>(),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM approvals ap ${clause}`).bind(tenantId).first<{ total: number }>(),
  ]);
  return { items: list.results.map(mapApproval), total: Number(count?.total ?? 0) };
}

/** Artifacts of the given runs, oldest first. */
export async function listArtifacts(env: Db, runIds: string[], tenantId: string): Promise<Artifact[]> {
  if (!runIds.length) return [];
  // One JSON parameter, because D1 limits the number of bound values.
  const { results } = await env.DB.prepare(
    'SELECT * FROM artifacts WHERE tenant_id = ? AND run_id IN (SELECT value FROM json_each(?)) ORDER BY created_at ASC, id ASC',
  )
    .bind(tenantId, JSON.stringify(runIds))
    .all<ArtifactRow>();
  return results.map(mapArtifact);
}

export async function getEvaluation(env: Db, runId: string, tenantId: string): Promise<Evaluation | null> {
  const row = await env.DB.prepare('SELECT * FROM evaluations WHERE tenant_id = ? AND run_id = ?')
    .bind(tenantId, runId)
    .first<EvaluationRow>();
  return row ? mapEvaluation(row) : null;
}
