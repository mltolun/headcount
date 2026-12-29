// HMAC helpers shared by the Worker, the SDK examples, and standalone relays.
// Uses Web Crypto only, so it runs in Workers, browsers, and Node 22+.

const enc = new TextEncoder();

export type HmacEncoding = 'hex' | 'base64';

function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array | null {
  try {
    const binary = atob(value);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    return bytes;
  } catch {
    return null;
  }
}

function fromHex(value: string): Uint8Array | null {
  if (value.length % 2 || !/^[0-9a-f]+$/i.test(value)) return null;
  const bytes = new Uint8Array(value.length / 2);
  for (let i = 0; i < bytes.length; i++) bytes[i] = Number.parseInt(value.slice(i * 2, i * 2 + 2), 16);
  return bytes;
}

function sameBytes(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i]! ^ b[i]!;
  return diff === 0;
}

export async function hmacSha256(secret: string, message: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'sign',
  ]);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(message)));
}

export async function signHmac(secret: string, message: string, encoding: HmacEncoding = 'hex'): Promise<string> {
  const bytes = await hmacSha256(secret, message);
  return encoding === 'hex' ? toHex(bytes) : toBase64(bytes);
}

/** Verify a hex or base64 HMAC-SHA-256 signature in constant time. */
export async function verifyHmac(
  secret: string,
  message: string,
  signature: string,
  encoding: HmacEncoding = 'hex',
): Promise<boolean> {
  if (!secret || typeof signature !== 'string' || !signature) return false;
  const expected = await hmacSha256(secret, message);
  const received = encoding === 'hex' ? fromHex(signature) : fromBase64(signature);
  return received ? sameBytes(expected, received) : false;
}
