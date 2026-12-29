import type { Env } from './types';

const PREFIX = 'enc:v1:';
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let binary = '';
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromB64url(value: string): Uint8Array {
  const padded = value.replaceAll('-', '+').replaceAll('_', '/') + '='.repeat((4 - (value.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

/** Derived only inside the Worker process, so D1 dumps do not expose stored signing secrets. */
async function encryptionKey(env: Env): Promise<CryptoKey> {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is required to protect product secrets.');
  const material = await crypto.subtle.digest('SHA-256', enc.encode(`headcount-notify-secret\0${env.SESSION_SECRET}`));
  return crypto.subtle.importKey('raw', material, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptSecret(env: Env, plaintext: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, await encryptionKey(env), enc.encode(plaintext)),
  );
  return `${PREFIX}${b64url(iv)}:${b64url(ciphertext)}`;
}

/** Returns legacy plaintext values as-is so existing manifests keep delivering after an upgrade. */
export async function decryptSecret(env: Env, stored: string): Promise<string> {
  if (!stored.startsWith(PREFIX)) return stored;
  const [ivPart, cipherPart] = stored.slice(PREFIX.length).split(':');
  if (!ivPart || !cipherPart) throw new Error('Stored product secret is malformed.');
  try {
    const plaintext = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64url(ivPart) },
      await encryptionKey(env),
      fromB64url(cipherPart),
    );
    return dec.decode(plaintext);
  } catch {
    throw new Error('Stored product secret cannot be decrypted with the current SESSION_SECRET.');
  }
}
