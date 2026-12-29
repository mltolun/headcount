import { PermanentError, nowIso } from './lib';
import type { Env } from './types';

const CONTEXT = 'headcount:provider-api-key:v1';
const enc = new TextEncoder();
const dec = new TextDecoder();

function b64url(bytes: Uint8Array): string {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
}

function fromB64url(value: string): Uint8Array {
  const pad = value.length % 4 === 0 ? '' : '='.repeat(4 - (value.length % 4));
  const s = atob(value.replaceAll('-', '+').replaceAll('_', '/') + pad);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

/** A separate AES-GCM key derived from the required SESSION_SECRET, so no extra Worker secret is needed. */
async function encryptionKey(env: Env): Promise<CryptoKey> {
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not configured.');
  const base = await crypto.subtle.importKey('raw', enc.encode(env.SESSION_SECRET), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: enc.encode(CONTEXT), info: enc.encode('aes-256-gcm') },
    base,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

async function encryptProviderKey(env: Env, apiKey: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const cipher = new Uint8Array(
    await crypto.subtle.encrypt(
      { name: 'AES-GCM', iv, additionalData: enc.encode(CONTEXT) },
      await encryptionKey(env),
      enc.encode(apiKey),
    ),
  );
  return `v1.${b64url(iv)}.${b64url(cipher)}`;
}

async function decryptProviderKey(env: Env, ciphertext: string): Promise<string> {
  const [version, ivPart, dataPart] = ciphertext.split('.');
  if (version !== 'v1' || !ivPart || !dataPart) throw new Error('Unsupported provider key format.');
  try {
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: fromB64url(ivPart), additionalData: enc.encode(CONTEXT) },
      await encryptionKey(env),
      fromB64url(dataPart),
    );
    return dec.decode(plain);
  } catch {
    throw new Error('Could not decrypt the saved provider key.');
  }
}

/** The last four characters are enough to recognise a saved key without revealing it. */
function providerKeyHint(apiKey: string): string | null {
  return apiKey.length >= 8 ? `…${apiKey.slice(-4)}` : null;
}

export async function providerKeyWrite(
  env: Env,
  apiKey: string,
): Promise<{ statement: D1PreparedStatement; hint: string | null }> {
  const ciphertext = await encryptProviderKey(env, apiKey);
  const hint = providerKeyHint(apiKey);
  const statement = env.DB.prepare(
    `INSERT INTO provider_credentials (id, api_key_ciphertext, api_key_hint, updated_at)
     VALUES (1, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       api_key_ciphertext = excluded.api_key_ciphertext,
       api_key_hint = excluded.api_key_hint,
       updated_at = excluded.updated_at`,
  ).bind(ciphertext, hint ?? '', nowIso());
  return { statement, hint };
}

export async function storeProviderKey(env: Env, apiKey: string): Promise<void> {
  await (await providerKeyWrite(env, apiKey)).statement.run();
}

export async function getProviderKey(env: Env): Promise<string | null> {
  const row = await env.DB.prepare('SELECT api_key_ciphertext FROM provider_credentials WHERE id = 1').first<{
    api_key_ciphertext: string;
  }>();
  if (!row?.api_key_ciphertext) return null;
  try {
    return await decryptProviderKey(env, row.api_key_ciphertext);
  } catch {
    throw new PermanentError('The saved API key could not be decrypted. Enter it again in Settings.');
  }
}

export async function getProviderKeyStatus(env: Env): Promise<{ configured: boolean; hint: string | null }> {
  const row = await env.DB.prepare('SELECT api_key_hint FROM provider_credentials WHERE id = 1').first<{
    api_key_hint: string | null;
  }>();
  return { configured: Boolean(row), hint: row?.api_key_hint || null };
}
