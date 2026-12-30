export class HeadcountConnectError extends Error {
  constructor(
    message: string,
    options?: { status?: number | null; body?: Record<string, unknown> | null; cause?: unknown },
  );
  status: number | null;
  body: Record<string, unknown> | null;
}

export interface ConnectDecision {
  id: string;
  decision: 'approved' | 'rejected' | 'failed' | 'cancelled';
  decided_at: string;
  expires_at: string;
  event_id: string;
  subject: string;
  version: string | null;
  reason?: string;
  operations: { id: string; name: string; params: Record<string, unknown> }[];
}

export interface OperationResult {
  status: 'done' | 'failed' | 'stale' | 'expired' | 'unsupported';
  retryable?: boolean;
  detail?: string;
  url?: string;
}

export interface ConnectContextSnapshot {
  summary?: string;
  facts?: Record<string, string | number | boolean>;
  recent?: (string | { title: string; text?: string })[];
  ttl_seconds?: number;
}

export interface ConnectManifest {
  product: string;
  language?: string;
  events: {
    type: string;
    department: string;
    description?: string;
    kind?: 'ticket.created' | 'question.received' | 'lead.added' | 'charge.created';
    /** `event` (default) accepts POST /events; `schedule` is a scheduled output the owner configures. */
    trigger?: 'event' | 'schedule';
    /** Required for a scheduled event: decisions use `<record_type>/<window>` as their subject. */
    record_type?: string;
  }[];
  operations: {
    name: string;
    description: string;
    expires_after_hours?: number;
    params: Record<string, unknown>;
  }[];
}

export class HeadcountConnectClient {
  constructor(options: {
    url: string;
    token: string;
    fetch?: typeof fetch;
    sleep?: (ms: number) => Promise<void>;
    maxAttempts?: number;
  });
  request(
    path: string,
    options?: { method?: string; body?: unknown; contentType?: string },
  ): Promise<Record<string, unknown>>;
  putManifest(manifest: ConnectManifest): Promise<Record<string, unknown>>;
  sendEvent(event: {
    id: string;
    source: string;
    type: string;
    subject: string;
    data: Record<string, unknown>;
    time?: string;
  }): Promise<{ duplicate: boolean }>;
  putContext(
    type: string,
    id: string | number,
    snapshot: ConnectContextSnapshot,
  ): Promise<{ stored: boolean; expires_at: string }>;
  decisions(): Promise<ConnectDecision[]>;
  reportResult(operationId: string, result: OperationResult): Promise<{ ok: boolean; recorded_at: string }>;
  deleteSubject(type: string, id: string | number): Promise<{ erased: number }>;
  processDecisions(options?: {
    onOperation?: (
      decision: ConnectDecision,
      operation: ConnectDecision['operations'][number],
    ) => Promise<OperationResult>;
    onNoAction?: (decision: ConnectDecision) => Promise<void> | void;
  }): Promise<{ decisions: number; operations: number }>;
}
