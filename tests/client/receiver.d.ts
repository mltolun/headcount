declare module '*/webhook-receiver.mjs' {
  export function verify(secret: string, header: string | undefined, body: string, now?: number): boolean;
  export function accept(body: string): { id: string; action: Record<string, unknown> } | null;
  export function decide(action: Record<string, unknown>): 'automatic' | 'manual';
}
