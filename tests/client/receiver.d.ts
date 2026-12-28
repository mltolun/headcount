declare module '*/webhook-receiver.mjs' {
  export function verify(secret: string, header: string | undefined, body: string, now?: number): boolean;
  export function decide(action: Record<string, unknown>): 'automatic' | 'manual';
}
