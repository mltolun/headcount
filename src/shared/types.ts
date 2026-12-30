import type { SignalType } from './catalog';

type DepartmentId = 'support' | 'content' | 'sales' | 'research' | 'finance';

export type RunStatus = 'queued' | 'running' | 'waiting_approval' | 'completed' | 'rejected' | 'failed' | 'cancelled';
export type RunTrigger = 'manual' | 'schedule' | 'event' | 'seed';
export type ApprovalStatus = 'pending' | 'approved' | 'rejected';
export type ApprovalKind = 'gate' | 'spot_check';
export type Verdict = 'good' | 'needs_work' | 'bad';
export type Provider = 'simulation' | 'workers_ai' | 'openai_compatible';

export const AGENT_CAPABILITIES = ['web.search', 'knowledge.search', 'data.query'] as const;
export type AgentCapability = (typeof AGENT_CAPABILITIES)[number];

export type SecurityClassification = 'TRUSTED' | 'UNTRUSTED' | 'SUSPICIOUS' | 'SENSITIVE' | 'BLOCKED';
export type SecurityDecision = 'ALLOW' | 'ALLOW_WITH_REDACTION' | 'QUARANTINE' | 'BLOCK' | 'ESCALATE';

export interface SecurityMetadata {
  classification: SecurityClassification;
  decision: SecurityDecision;
  risk_score: number;
  correlation_id: string | null;
}

export interface SecurityEvent {
  id: number;
  correlation_id: string;
  event_type: string;
  stage: string;
  source: string;
  classification: SecurityClassification;
  decision: SecurityDecision;
  risk_score: number;
  reasons: string[];
  transformations: string[];
  content_hash: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
}

export interface QuarantineItem {
  id: string;
  correlation_id: string;
  source: string;
  content_kind: string;
  classification: SecurityClassification;
  risk_score: number;
  content: string;
  metadata: Record<string, unknown>;
  status: 'pending_review' | 'approved' | 'discarded';
  created_at: string;
}

export interface SecurityEventListResponse {
  items: SecurityEvent[];
  total: number;
  limit: number;
  offset: number;
}

export interface QuarantineListResponse {
  items: QuarantineItem[];
  total: number;
  limit: number;
  offset: number;
}

export interface GatedAction {
  type: string;
  title: string;
  description: string;
  amount_cents?: number | null;
  /** ISO 4217 code, or null when it cannot be known. */
  currency?: string | null;
  /** 'agent' when the agent made a typed request, 'policy' when the Worker held the run on its own. */
  source?: 'agent' | 'policy';
}

export interface Department {
  id: DepartmentId | string;
  name: string;
  tagline: string;
  approval_label: string;
  gate_action: string | null;
  gate_description: string;
  autonomy: number;
  sort_order: number;
  /** Reference notes sent to this department's agents on live runs. */
  notes: string;
  metrics?: Metrics;
  pending_approvals?: number;
  agent_count?: number;
  enabled_agents?: number;
}

export interface Agent {
  id: string;
  department_id: DepartmentId | string;
  name: string;
  job: string;
  instructions: string;
  schedule_cron: string | null;
  schedule_tz: string;
  enabled: boolean;
  next_run_at: string | null;
  last_run_at: string | null;
  sort_order: number;
  /** Human-readable next occurrence, computed at read time. */
  next_run_at_effective?: string | null;
  /** Human-readable cron description, computed at read time. */
  schedule_label?: string;
  pending_approvals?: number;
  runs_7d?: number;
  /** On the owner's team. The rest are in the catalogue and never run. */
  added: boolean;
  /** Configured by the owner rather than one of the built-in roles. */
  custom?: boolean;
  /** Custom agents only: what it does, what it never does, approval mode, and recent signals it reads. */
  role?: string;
  never?: string;
  gate_mode?: 'always' | 'screened' | 'advisory';
  reads?: SignalType[];
  week?: boolean;
  /** Custom agents only: the starter template it came from, if any. */
  template_id?: string | null;
  template_version?: number | null;
  /** Where its work comes from. */
  feeds?: { kind: 'event' | 'schedule' | 'manual'; label: string }[];
  /** Why it has nothing to do, if so. */
  feed_warning?: string | null;
  /** Feedback suggestions waiting for the owner's review. */
  pending_improvements?: number;
  /** Read-only tools this agent may call during a live run. */
  capabilities?: AgentCapability[];
}

export interface Artifact {
  id: string;
  run_id: string;
  agent_id: string;
  department_id: DepartmentId | string;
  kind: string;
  title: string;
  body: string;
  meta: Record<string, unknown>;
  created_at: string;
}

export type ProposalStatus = 'done' | 'failed' | 'stale' | 'expired' | 'unsupported';

/** Something an agent proposes that a connected product does, and what the product said about it. */
export interface Proposal {
  id: string;
  /** `none` when there is nothing to do but the product should hear the decision. */
  name: string;
  params: Record<string, unknown>;
  /** The product's id of what this is about, as `type/id`. */
  record: string;
  /** Where the owner can open the record in the product, from the event. */
  record_url?: string | null;
  status: ProposalStatus | null;
  retryable: boolean;
  detail: string | null;
  /** Where the owner can see what the product did with this operation. */
  url: string | null;
}

export interface Approval {
  id: string;
  run_id: string;
  department_id: DepartmentId | string;
  agent_id: string;
  kind: ApprovalKind;
  title: string;
  description: string;
  action_type: string;
  amount_cents: number | null;
  currency: string | null;
  status: ApprovalStatus;
  decision_note: string | null;
  decided_by: string | null;
  created_at: string;
  decided_at: string | null;
  /** Set when a product run ended before the owner could decide: the product hears `failed` or `cancelled`. */
  product_outcome?: 'failed' | 'cancelled' | null;
  // Joined for convenience.
  run_summary?: string | null;
  run_created_at?: string;
  run_status?: RunStatus;
  run_input?: string | null;
  /** The work to be approved. Sent with pending approvals in the list. */
  artifacts?: Artifact[];
  /** Set when a connected product's event led to this request. */
  operations?: Proposal[];
  agent_name?: string;
  agent_job?: string;
  department_name?: string;
  approval_label?: string;
}

export interface Evaluation {
  id: string;
  run_id: string;
  department_id: DepartmentId | string;
  score: number | null;
  verdict: Verdict | null;
  note: string | null;
  source: 'owner' | 'decision' | 'seed';
  created_by: string | null;
  created_at: string;
}

export type ImprovementStatus = 'queued' | 'running' | 'pending' | 'no_change' | 'applied' | 'dismissed' | 'failed';

/** One rating or approval note a background review read. */
export interface ImprovementFeedback {
  id: string;
  run_id: string;
  score: number | null;
  verdict: Verdict | null;
  note: string | null;
  source: 'owner' | 'decision';
  created_at: string;
  run_summary: string | null;
}

/** A background review of an agent's feedback, and the guidance update it proposes or recorded. */
export interface AgentImprovement {
  id: string;
  agent_id: string;
  department_id: DepartmentId | string;
  status: ImprovementStatus;
  previous_instructions: string;
  proposed_instructions: string | null;
  summary: string | null;
  feedback: ImprovementFeedback[];
  feedback_count: number;
  first_feedback_at: string | null;
  last_feedback_at: string | null;
  provider: string | null;
  model: string | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  decided_at: string | null;
  agent_name?: string;
  department_name?: string;
}

export interface ImprovementListResponse {
  items: AgentImprovement[];
  pending: number;
  total: number;
}

export interface Run {
  id: string;
  agent_id: string;
  department_id: DepartmentId | string;
  trigger: RunTrigger;
  status: RunStatus;
  input: string | null;
  summary: string | null;
  output: string | null;
  gated_action: GatedAction | null;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
  latency_ms: number | null;
  provider: string | null;
  model: string | null;
  scheduled_for: string | null;
  trigger_ref: string | null;
  evaluation_score: number | null;
  verdict: Verdict | null;
  error: string | null;
  created_at: string;
  started_at: string | null;
  finished_at: string | null;
  /** Gateway classification and decision for the latest prompt/input on this run. */
  security?: SecurityMetadata | null;
  // Joined / nested.
  agent_name?: string;
  agent_job?: string;
  department_name?: string;
  artifacts?: Artifact[];
  approval?: Approval | null;
  evaluation?: Evaluation | null;
}

export interface Metrics {
  runs: number;
  completed: number;
  failed: number;
  rejected: number;
  cancelled: number;
  waiting: number;
  active: number;
  success_rate: number | null;
  approval_rate: number | null;
  approvals_decided: number;
  approvals_approved: number;
  approvals_pending: number;
  gated_runs: number;
  spot_checks: number;
  straight_through_rate: number | null;
  avg_quality: number | null;
  evaluations: number;
  avg_latency_ms: number | null;
  cost_usd: number;
  tokens: number;
}

export type TrustAction = 'loosen' | 'tighten' | 'hold' | 'observe';

export interface Recommendation {
  action: TrustAction;
  title: string;
  detail: string;
  delta: number;
  current_autonomy: number;
  suggested_autonomy: number;
  trust_score: number;
  sample_size: number;
}

export interface AuditEntry {
  id: number;
  actor: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  detail: string | null;
  created_at: string;
}

export interface DayPoint {
  date: string;
  runs: number;
  completed: number;
  failed: number;
  rejected: number;
  approvals: number;
  avg_quality: number | null;
}

export interface UpcomingRun {
  agent_id: string;
  agent_name: string;
  department_id: string;
  department_name: string;
  job: string;
  schedule_cron: string;
  next_run_at: string;
  enabled: boolean;
}

export interface OverviewResponse {
  org: { name: string; owner: string; provider: Provider; model: string; schedule_enabled: boolean };
  window_days: number;
  kpis: Metrics;
  departments: Department[];
  pending_approvals: Approval[];
  recent_runs: Run[];
  upcoming: UpcomingRun[];
  activity: AuditEntry[];
  meta: { demo_mode: boolean; simulation: boolean };
}

export interface OrgResponse {
  /** With the agents on the owner's team. */
  departments: (Department & { agents: Agent[] })[];
  /** Agents that can be added. */
  catalogue: Agent[];
  /** Signals agents can read now, by type. */
  readable: { [type: string]: number };
  totals: { agents: number; enabled: number; approvals: number };
}

export interface PerformanceResponse {
  window_days: number;
  generated_at: string;
  totals: Metrics;
  departments: (Department & { metrics: Metrics; recommendation: Recommendation; trend: DayPoint[] })[];
  trend: DayPoint[];
}

type ScheduledAgent = Agent & {
  department_name: string;
  human_schedule: string;
  next_run_at_effective: string | null;
};

export interface ScheduleResponse {
  server_time: string;
  cadence_minutes: number;
  schedules: ScheduledAgent[];
  upcoming: UpcomingRun[];
}

export interface Settings {
  /** Facts sent to every agent on live runs. */
  company_notes: string;
  org_name: string;
  owner_name: string;
  provider: Provider;
  model: string;
  base_url: string;
  timezone: string;
  schedule_enabled: boolean;
  /** Live runs stop once this month's estimated spend reaches it. */
  monthly_budget_usd: number;
  /** Live model calls allowed per UTC day. */
  daily_run_limit: number;
  /** USD per million tokens, used to estimate spend. */
  price_in_usd: number;
  price_out_usd: number;
  /** Hold every live run of agents that write to customers. */
  strict_gates: boolean;
  /** Largest amount, in whole currency units, an agent may put on a request. */
  max_amount: number;
  /** Finished runs, signals, and audit entries older than this are deleted. 0 keeps everything. */
  retention_days: number;
}

export interface SettingsResponse {
  settings: Settings;
  meta: {
    api_key_configured: boolean;
    /** Masked ending of the saved provider key, for example `…abcd`. */
    api_key_hint: string | null;
    ai_binding: boolean;
    queue_binding: boolean;
    schedule_cron: string;
    app_version: string;
    demo_mode: boolean;
    /** Tracked provider spend since the first of the current month (UTC). */
    month_spend_usd: number;
    /** Live model calls since midnight UTC. */
    live_calls_today: number;
  };
}

export interface RunListResponse {
  items: Run[];
  total: number;
  limit: number;
  offset: number;
}

export interface ApprovalListResponse {
  items: Approval[];
  total: number;
  limit: number;
  offset: number;
}

export interface KnowledgeDocument {
  id: string;
  title: string;
  body: string;
  department_id: string | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

export interface KnowledgeSearchResult {
  document_id: string;
  title: string;
  department_id: string | null;
  excerpt: string;
  score: number;
}

export interface DataTableSummary {
  id: string;
  name: string;
  department_id: string | null;
  columns: string[];
  row_count: number;
  created_at: string;
  updated_at: string;
}

export interface DataQueryResult {
  table: string;
  columns: string[];
  rows: Record<string, unknown>[];
  total: number;
  limited: boolean;
}

export interface AgentHandoff {
  id: string;
  from_agent_id: string;
  from_agent_name: string;
  from_department_id: string;
  to_agent_id: string;
  to_agent_name: string;
  to_department_id: string;
  created_at: string;
}

export interface RunOutcome {
  run_id: string;
  approval_id: string | null;
  status: 'pending' | 'executed' | 'failed' | 'rejected';
  edited: boolean;
  detail: string | null;
  created_at: string;
  updated_at: string;
  agent_name?: string;
  department_name?: string;
}

export interface OutcomeSummary {
  pending: number;
  executed: number;
  failed: number;
  rejected: number;
  edited: number;
  items: RunOutcome[];
}

export interface WebSearchResult {
  title: string;
  url: string;
  snippet: string;
}

export interface WebFetchResult {
  url: string;
  title: string;
  text: string;
}

export const PROVIDER_LABEL: Record<Provider, string> = {
  simulation: 'Simulation',
  workers_ai: 'Workers AI',
  openai_compatible: 'OpenAI-compatible',
};

/** A connected tool that uses the Connect contract with its own token. */
export interface SignalSource {
  id: string;
  name: string;
  /** Hide contact and payment details in what it sends. */
  mask: boolean;
  created_at: string;
  last_used_at: string | null;
  /** Last authenticated request from any token of this tool. */
  last_seen_at: string | null;
  /** While a rotated-out token still works, when its overlap window ends. */
  previous_token_expires_at: string | null;
  /** When the tool last sent its manifest, and the optional product/language it declared. */
  manifest_at: string | null;
  manifest_product: string | null;
  manifest_language: string | null;
  /** Optional HTTPS endpoint Headcount may call for a bounded read-only subject lookup. */
  lookup_url: string | null;
  /** What a product declared or the owner configured. */
  events: {
    type: string;
    department: string;
    description: string;
    kind: string;
    /** `owner` when created as a case here; `manifest` when the product declared it. */
    origin: 'manifest' | 'owner';
    /** `event` accepts incoming events; `schedule` starts itself and produces decisions to poll. */
    trigger: 'event' | 'schedule';
    schedule_cron: string | null;
    schedule_tz: string;
    next_run_at: string | null;
    /** For a scheduled case: decisions use `<record_type>/<window>` as their subject. */
    record_type: string | null;
    schedule_label: string | null;
    agents: { id: string; name: string; enabled: boolean; acts: boolean; operations: string[] }[];
  }[];
  operations: { name: string; description: string; enabled: boolean; origin: 'manifest' | 'owner' }[];
}

export interface CaseCreationResponse {
  event: SignalSource['events'][number];
  operation: SignalSource['operations'][number] | null;
  agent?: { id: string; name: string; enabled: boolean };
}

export interface ConnectResponse {
  checklist: {
    live_model: boolean;
    facts: boolean;
    source: boolean;
    first_event: boolean;
    agent: boolean;
    approve_all: boolean;
  };
  sources: SignalSource[];
  /** The newest signals from outside tools and the app, without imported rows or demo data. */
  recent: { id: string; type: string; source: string; subject: string | null; title: string; created_at: string }[];
}
