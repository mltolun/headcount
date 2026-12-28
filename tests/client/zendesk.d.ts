declare module '*/zendesk-relay/worker.mjs' {
  export function verify(
    secret: string,
    signature: string | null,
    timestamp: string | null,
    body: string,
    now?: number,
  ): Promise<boolean>;
  export function toSignal(event: unknown): Record<string, string> | null;
  const worker: { fetch(request: Request, env: Record<string, string | undefined>): Promise<Response> };
  export default worker;
}
