declare module '*/signal-relay.mjs' {
  export function verify(secret: string, header: string | undefined, body: Buffer): boolean;
  export function toSignal(ticket: Record<string, unknown>): Record<string, string>;
}
