declare module '*/connect-client.mjs' {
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

  export class HeadcountConnectClient {
    constructor(options: {
      url: string;
      token: string;
      fetch?: typeof fetch;
      sleep?: (ms: number) => Promise<void>;
      maxAttempts?: number;
    });
    sendEvent(event: {
      id: string;
      source: string;
      type: string;
      subject: string;
      data: Record<string, unknown>;
      time?: string;
    }): Promise<{ duplicate: boolean }>;
    decisions(): Promise<ConnectDecision[]>;
    reportResult(operationId: string, result: OperationResult): Promise<{ ok: boolean; recorded_at: string }>;
    processDecisions(options?: {
      onOperation?: (
        decision: ConnectDecision,
        operation: ConnectDecision['operations'][number],
      ) => Promise<OperationResult>;
      onNoAction?: (decision: ConnectDecision) => Promise<void> | void;
    }): Promise<{ decisions: number; operations: number }>;
  }
}
