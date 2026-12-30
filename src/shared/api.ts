import type {
  Agent,
  AgentImprovement,
  Approval,
  ApprovalListResponse,
  CaseCreationResponse,
  ConnectResponse,
  AgentHandoff,
  DataQueryResult,
  DataTableSummary,
  Department,
  Evaluation,
  ImprovementListResponse,
  KnowledgeDocument,
  KnowledgeSearchResult,
  OutcomeSummary,
  OrgResponse,
  OverviewResponse,
  PerformanceResponse,
  Run,
  RunListResponse,
  QuarantineListResponse,
  ScheduleResponse,
  RunOutcome,
  SecurityEventListResponse,
  SettingsResponse,
  SignalSource,
  WebFetchResult,
  WebSearchResult,
} from './types';

interface StartedForReal extends SettingsResponse {
  removed_runs: number;
}

/** What a run request returns: the stored run. */
interface Started {
  run: Run;
}

/**
 * The body of every successful JSON response. `npm run openapi:schemas` copies these into docs/openapi.json,
 * and the tests check real responses against them.
 */
export interface ApiResponses {
  'GET /api/health': { ok: boolean; db: boolean };
  'GET /api/auth/me': {
    authenticated: boolean;
    needs_setup: boolean;
    needs_passcode?: boolean;
    can_create?: boolean;
  };
  'POST /api/auth/setup': { ok: boolean };
  'POST /api/auth/login': { ok: boolean };
  'POST /api/auth/logout': { ok: boolean; revoked: boolean };
  'POST /api/auth/logout-all': { ok: boolean; revoked: number };
  'GET /api/overview': OverviewResponse;
  'GET /api/org': OrgResponse;
  'PATCH /api/departments/{id}': { department: Department };
  'POST /api/agents': { agent: Agent };
  'PATCH /api/agents/{id}': { agent: Agent };
  'POST /api/agents/{id}/add': { agent: Agent };
  'DELETE /api/agents/{id}': { ok: boolean };
  'POST /api/agents/{id}/run': Started;
  'POST /api/agents/{id}/improve': { review: AgentImprovement };
  'GET /api/improvements': ImprovementListResponse;
  'POST /api/improvements/{id}/apply': { improvement: AgentImprovement; agent: Agent };
  'POST /api/improvements/{id}/dismiss': { improvement: AgentImprovement };
  'GET /api/runs': RunListResponse;
  'GET /api/runs/{id}': { run: Run };
  'POST /api/runs/{id}/evaluate': { evaluation: Evaluation };
  'POST /api/runs/{id}/rerun': Started;
  'POST /api/runs/{id}/cancel': Started;
  'GET /api/approvals': ApprovalListResponse;
  'POST /api/approvals/{id}/decide': {
    approvalId: string;
    runId: string;
    status: string;
    approval: Approval;
  };
  'DELETE /api/demo': SettingsResponse;
  'POST /api/start': StartedForReal;
  'GET /api/schedule': ScheduleResponse;
  'POST /api/scheduler/tick': {
    initialized: number;
    due: number;
    recovered: number;
    errors: number;
    runIds: string[];
    skipped?: boolean;
    server_time: string;
  };
  'GET /api/performance': PerformanceResponse;
  'GET /api/settings': SettingsResponse;
  'PATCH /api/settings': SettingsResponse;
  'PATCH /api/sources/{id}/operations/{name}': { ok: boolean };
  'PATCH /api/sources/{id}/events/{type}/schedule': { ok: boolean };
  'DELETE /api/sources/{id}/events/{type}/agents/{agent}': { ok: boolean };
  'PUT /api/connect/v1/manifest': {
    operations: { name: string; enabled: boolean }[];
    lookup_url: string | null;
    lookup_secret: string | null;
  };
  'POST /api/connect/v1/events': { duplicate: boolean };
  'GET /api/connect/v1/decisions': {
    decisions: {
      id: string;
      decision: 'approved' | 'rejected' | 'failed' | 'cancelled';
      decided_at: string;
      expires_at: string;
      event_id: string;
      subject: string;
      version: string | null;
      reason?: string;
      operations: { id: string; name: string; params: { [key: string]: unknown } }[];
    }[];
  };
  'POST /api/connect/v1/results': { ok: boolean; recorded_at: string };
  'DELETE /api/connect/v1/subjects/{type}/{id}': { erased: number };
  'PUT /api/connect/v1/subjects/{type}/{id}/context': { stored: boolean; expires_at: string };
  'POST /api/signals/import': { imported: number; duplicates: number };
  'GET /api/connect': ConnectResponse;
  'POST /api/sources': { source: SignalSource; token: string };
  'POST /api/sources/{id}/cases': CaseCreationResponse;
  'POST /api/sources/{id}/rotate': { source: SignalSource; token: string };
  'POST /api/sources/{id}/revoke-previous': { ok: boolean; revoked: boolean };
  'DELETE /api/sources/{id}': { ok: boolean };
  'GET /api/security/events': SecurityEventListResponse;
  'GET /api/security/quarantine': QuarantineListResponse;
  'POST /api/security/quarantine/{id}/review': { ok: boolean; status: string };
  'GET /api/knowledge': { documents: KnowledgeDocument[] };
  'POST /api/knowledge': { document: KnowledgeDocument };
  'DELETE /api/knowledge/{id}': { ok: boolean };
  'POST /api/knowledge/search': { results: KnowledgeSearchResult[] };
  'GET /api/data/tables': { tables: DataTableSummary[] };
  'POST /api/data/tables': { table: DataTableSummary };
  'DELETE /api/data/tables/{id}': { ok: boolean };
  'POST /api/data/query': { result: DataQueryResult };
  'POST /api/web/search': { results: WebSearchResult[] };
  'POST /api/web/fetch': { page: WebFetchResult };
  'GET /api/handoffs': { handoffs: AgentHandoff[] };
  'POST /api/handoffs': { handoff: AgentHandoff };
  'DELETE /api/handoffs/{id}': { ok: boolean };
  'GET /api/outcomes': { summary: OutcomeSummary };
  'POST /api/runs/{id}/outcome': { outcome: RunOutcome };
}
