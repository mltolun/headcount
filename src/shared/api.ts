import type {
  Agent,
  Approval,
  ApprovalListResponse,
  ConnectResponse,
  Department,
  Evaluation,
  OrgResponse,
  OverviewResponse,
  PerformanceResponse,
  Run,
  RunListResponse,
  QuarantineListResponse,
  ScheduleResponse,
  SecurityEventListResponse,
  SettingsResponse,
  SignalSource,
} from './types';

interface Signal {
  signal_id: string;
  run_ids: string[];
  duplicate: boolean;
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
  'GET /api/health': { ok: boolean; db: boolean; version: string; auth_configured: boolean; time: string };
  'GET /api/auth/me': {
    authenticated: boolean;
    needs_setup: boolean;
    missing?: string[];
    needs_passcode?: boolean;
    can_create?: boolean;
  };
  'POST /api/auth/setup': { ok: boolean };
  'POST /api/auth/login': { ok: boolean };
  'POST /api/auth/logout': { ok: boolean };
  'GET /api/overview': OverviewResponse;
  'GET /api/org': OrgResponse;
  'PATCH /api/departments/{id}': { department: Department };
  'PATCH /api/agents/{id}': { agent: Agent };
  'POST /api/agents/{id}/run': Started;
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
    delivery: Approval['delivery_status'];
    approval: Approval;
  };
  'POST /api/approvals/{id}/redeliver': { approval: Approval };
  'DELETE /api/demo': SettingsResponse;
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
  'POST /api/signals': Signal;
  'POST /api/signals/import': { imported: number; duplicates: number };
  'GET /api/connect': ConnectResponse;
  'POST /api/sources': { source: SignalSource; token: string };
  'DELETE /api/sources/{id}': { ok: boolean };
  'GET /api/security/events': SecurityEventListResponse;
  'GET /api/security/quarantine': QuarantineListResponse;
  'POST /api/security/quarantine/{id}/review': { ok: boolean; status: string };
}
