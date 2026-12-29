declare module '*/contact-form-connector/connector.mjs' {
  export const CONTACT_EVENT_TYPE: string;
  export const CONTACT_SOURCE: string;
  export const CONTACT_SUBJECT_TYPE: string;
  export const CONTACT_MAX_MESSAGE_CHARS: number;
  export const CONTACT_MAX_EVENT_BYTES: number;
  export const CONTACT_MANIFEST: {
    product: string;
    events: { type: string; department: string; description: string; kind: string }[];
    operations: {
      name: string;
      description: string;
      expires_after_hours: number;
      params: Record<string, unknown>;
    }[];
  };
  export const CONTACT_CATEGORIES: Set<string>;
  export class ContactInputError extends Error {
    constructor(code: string, message: string, status?: number);
    code: string;
    status: number;
  }
  export function toContactEvent(
    input: unknown,
    options?: { source?: string; type?: string },
  ): Record<string, unknown> | null;
  export function signContactPayload(
    secret: string,
    body: string,
    timestamp?: number,
  ): Promise<{ timestamp: string; signature: string }>;
  export function verifyContactSignature(
    secret: string,
    input: { timestamp: string | null; signature: string | null; body: string; now?: number; toleranceMs?: number },
  ): Promise<boolean>;
  export function createReplyHandler(options: {
    url: string;
    secret: string;
    fetch?: typeof fetch;
    now?: () => number;
    timeoutMs?: number;
  }): (decision: Record<string, unknown>, operation: Record<string, unknown>) => Promise<Record<string, unknown>>;
}
declare module '*/contact-form-connector/worker.mjs' {
  const worker: {
    fetch(request: Request, env: Record<string, string | undefined>): Promise<Response>;
    scheduled(event: unknown, env: Record<string, string | undefined>): Promise<void>;
  };
  export default worker;
}
