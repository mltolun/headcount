import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { hmacSha256 } from '@shared/signing';
import { sha256 } from './lib';
import { takeRateLimit } from './rate-limit';
import type { AppEnv, Env } from './types';

const SESSION_COOKIE = 'hc_session';
const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

const enc = new TextEncoder();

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

/** Compare two strings without leaking length or prefix timing. */
export async function safeEqual(a: string, b: string): Promise<boolean> {
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest('SHA-256', enc.encode(a)),
    crypto.subtle.digest('SHA-256', enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i]! ^ y[i]!;
  return diff === 0;
}

export const MIN_PASSWORD_CHARS = 12;
const MIN_SETUP_CODE_CHARS = 16;
const MIN_SECRET_CHARS = 32;

/** Set, long enough, and not the placeholder from .dev.vars.example. */
function usable(value: string | undefined, min: number): boolean {
  return Boolean(value && value.length >= min && !value.startsWith('replace-with'));
}

/** Checks the secrets. APP_PASSWORD is optional: without it, the owner creates a passcode in the browser. */
export function authConfig(env: Env): { ready: boolean; missing: string[] } {
  const missing: string[] = [];
  if (env.APP_PASSWORD && !usable(env.APP_PASSWORD, MIN_PASSWORD_CHARS)) missing.push('APP_PASSWORD');
  if (!usable(env.SESSION_SECRET, MIN_SECRET_CHARS)) missing.push('SESSION_SECRET');
  return { ready: missing.length === 0, missing };
}

export function authSetupMessage(missing: string[]): string {
  return `Authentication is not configured. Fix ${missing.join(' and ')} in the Worker secrets. SESSION_SECRET needs ${MIN_SECRET_CHARS} characters, APP_PASSWORD ${MIN_PASSWORD_CHARS} if you set it, and the example values are refused.`;
}

function storedPasscode(env: Env): Promise<{ salt: string; hash: string } | null> {
  return env.DB.prepare('SELECT salt, hash FROM owner_auth WHERE id = 1').first<{ salt: string; hash: string }>();
}

/** Keyed with SESSION_SECRET, so a copy of the database alone cannot be used to guess the passcode. */
async function passcodeHash(env: Env, salt: string, passcode: string): Promise<string> {
  return b64url(await hmacSha256(env.SESSION_SECRET!, `passcode\0${salt}\0${passcode}`));
}

export async function hasPasscode(env: Env): Promise<boolean> {
  return Boolean(env.APP_PASSWORD) || Boolean(await storedPasscode(env));
}

export async function checkPasscode(env: Env, passcode: string): Promise<boolean> {
  if (env.APP_PASSWORD) return safeEqual(passcode, env.APP_PASSWORD);
  const stored = await storedPasscode(env);
  return stored ? safeEqual(await passcodeHash(env, stored.salt, passcode), stored.hash) : false;
}

export function setupCodeAvailable(env: Env): boolean {
  return usable(env.SETUP_CODE, MIN_SETUP_CODE_CHARS);
}

/** Returns false when a passcode already exists, so only the first of two callers wins. */
export async function createPasscode(env: Env, passcode: string): Promise<boolean> {
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const res = await env.DB.prepare('INSERT OR IGNORE INTO owner_auth (id, salt, hash, created_at) VALUES (1, ?, ?, ?)')
    .bind(salt, await passcodeHash(env, salt, passcode), new Date().toISOString())
    .run();
  return res.meta.changes > 0;
}

/** The passcode is part of the key, so changing it signs everyone out. */
async function sessionSignature(env: Env, payload: string): Promise<string | null> {
  const passcode = env.APP_PASSWORD || (await storedPasscode(env))?.hash;
  return passcode ? b64url(await hmacSha256(`${env.SESSION_SECRET}\0${passcode}`, payload)) : null;
}

export async function createSessionToken(
  env: Env,
  now = Date.now(),
  userAgent: string | null = null,
): Promise<{ token: string; exp: number }> {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS;
  const sid = b64url(crypto.getRandomValues(new Uint8Array(18)));
  const payload = b64url(enc.encode(JSON.stringify({ sub: 'owner', exp, sid })));
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not configured.');
  const sig = await sessionSignature(env, payload);
  if (!sig) throw new Error('No passcode has been created.');
  const nowIso = new Date(now).toISOString();
  await env.DB.prepare('INSERT INTO owner_sessions (id, created_at, expires_at, user_agent) VALUES (?, ?, ?, ?)')
    .bind(sid, nowIso, new Date(exp * 1000).toISOString(), userAgent)
    .run();
  return { token: `${payload}.${sig}`, exp };
}

async function verifiedPayload(env: Env, token: string | undefined): Promise<{ exp: number; sid: string } | null> {
  if (!token || !env.SESSION_SECRET) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  const expected = await sessionSignature(env, payload);
  if (!expected || !(await safeEqual(sig, expected))) return null;
  try {
    const data = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as {
      sub?: string;
      exp?: number;
      sid?: string;
    };
    if (data.sub !== 'owner' || typeof data.exp !== 'number' || typeof data.sid !== 'string' || !data.sid) return null;
    return { exp: data.exp, sid: data.sid };
  } catch {
    return null;
  }
}

export async function verifySessionToken(
  env: Env,
  token: string | undefined,
  now = Date.now(),
): Promise<{ exp: number } | null> {
  if (!token || !env.SESSION_SECRET) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  let data: { sub?: string; exp?: number; sid?: string };
  try {
    data = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as { sub?: string; exp?: number; sid?: string };
  } catch {
    return null;
  }
  if (data.sub !== 'owner' || typeof data.exp !== 'number' || typeof data.sid !== 'string' || !data.sid) return null;
  // One D1 read fetches both the session row and the stored passcode hash used to check the signature.
  const row = await env.DB.prepare(
    `SELECT s.expires_at, s.revoked_at, o.hash AS passcode_hash
     FROM owner_sessions s LEFT JOIN owner_auth o ON o.id = 1 WHERE s.id = ?`,
  )
    .bind(data.sid)
    .first<{ expires_at: string; revoked_at: string | null; passcode_hash: string | null }>();
  if (!row) return null;
  const passcode = env.APP_PASSWORD || row.passcode_hash;
  if (!passcode) return null;
  const expected = b64url(await hmacSha256(`${env.SESSION_SECRET}\0${passcode}`, payload));
  if (!(await safeEqual(sig, expected))) return null;
  if (data.exp * 1000 <= now || row.revoked_at || Date.parse(row.expires_at) <= now) return null;
  // Touch at most once a minute, so session verification does not write on every request.
  const nowIso = new Date(now).toISOString();
  await env.DB.prepare(
    'UPDATE owner_sessions SET last_seen_at = ? WHERE id = ? AND (last_seen_at IS NULL OR last_seen_at < ?)',
  )
    .bind(nowIso, data.sid, new Date(now - 60_000).toISOString())
    .run();
  return { exp: data.exp };
}

/** Revoke the session in this token, even if it has already expired. Returns true when a row matched. */
export async function revokeSessionToken(env: Env, token: string | undefined, now = Date.now()): Promise<boolean> {
  const payload = await verifiedPayload(env, token);
  if (!payload) return false;
  const saved = await env.DB.prepare('UPDATE owner_sessions SET revoked_at = ? WHERE id = ? AND revoked_at IS NULL')
    .bind(new Date(now).toISOString(), payload.sid)
    .run();
  return saved.meta.changes > 0;
}

export async function revokeAllSessions(env: Env, now = Date.now()): Promise<number> {
  const saved = await env.DB.prepare('UPDATE owner_sessions SET revoked_at = ? WHERE revoked_at IS NULL')
    .bind(new Date(now).toISOString())
    .run();
  return saved.meta.changes;
}

export function setSessionCookie(c: Parameters<typeof setCookie>[0], token: string, secure: boolean): void {
  setCookie(c, SESSION_COOKIE, token, {
    httpOnly: true,
    sameSite: 'Lax',
    secure,
    path: '/',
    maxAge: SESSION_TTL_SECONDS,
  });
}

export function clearSessionCookie(c: Parameters<typeof deleteCookie>[0], secure: boolean): void {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure, httpOnly: true, sameSite: 'Lax' });
}

export function getSessionCookie(c: Parameters<typeof getCookie>[0]): string | undefined {
  return getCookie(c, SESSION_COOKIE);
}

const MAX_LOGIN_ATTEMPTS = 8;
const LOGIN_WINDOW_MS = 10 * 60 * 1000;

/**
 * Count this attempt before checking the passcode, so parallel guesses cannot slip past the limit.
 * Stored in D1, so it holds across Worker isolates and regions.
 */
export async function takeLoginAttempt(env: Env, ip: string, now = Date.now()): Promise<boolean> {
  const nowIso = new Date(now).toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO login_attempts (ip, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(ip) DO UPDATE SET
       count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
     RETURNING count`,
  )
    .bind(ip, new Date(now + LOGIN_WINDOW_MS).toISOString(), nowIso)
    .first<{ count: number }>();
  return (row?.count ?? 0) <= MAX_LOGIN_ATTEMPTS;
}

export async function clearLoginAttempts(env: Env, ip: string): Promise<void> {
  await env.DB.prepare('DELETE FROM login_attempts WHERE ip = ?').bind(ip).run();
}

const SOURCE_TOKEN_PREFIX = 'hcs_';
const PRODUCT_REQUESTS_PER_MINUTE = 120;
const PRODUCT_RATE_WINDOW_MS = 60_000;
const LAST_USED_THROTTLE_MS = 5 * 60 * 1000;
const LAST_SEEN_THROTTLE_MS = 60 * 1000;

/** The token is shown once. It is random enough that an unkeyed hash cannot be guessed back. */
export async function newSourceToken(): Promise<{ token: string; hash: string }> {
  const token = SOURCE_TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: await sha256(token) };
}

async function findSource(env: Env, token: string): Promise<{ id: string; name: string; mask: boolean } | null> {
  const hash = await sha256(token);
  const now = Date.now();
  const nowIso = new Date(now).toISOString();
  // A rotated-out token keeps working until its overlap window ends.
  const row = await env.DB.prepare(
    `SELECT id, name, mask, last_used_at, last_seen_at FROM signal_sources
     WHERE token_hash = ? OR (previous_token_hash = ? AND previous_expires_at > ?)
     LIMIT 1`,
  )
    .bind(hash, hash, nowIso)
    .first<{
      id: string;
      name: string;
      mask: number;
      last_used_at: string | null;
      last_seen_at: string | null;
    }>();
  if (!row) return null;
  const lastUsed = row.last_used_at ? Date.parse(row.last_used_at) : 0;
  const lastSeen = row.last_seen_at ? Date.parse(row.last_seen_at) : 0;
  if (!Number.isFinite(lastUsed) || now - lastUsed >= LAST_USED_THROTTLE_MS) {
    await env.DB.prepare('UPDATE signal_sources SET last_used_at = ?, last_seen_at = ? WHERE id = ?')
      .bind(nowIso, nowIso, row.id)
      .run();
  } else if (!Number.isFinite(lastSeen) || now - lastSeen >= LAST_SEEN_THROTTLE_MS) {
    await env.DB.prepare('UPDATE signal_sources SET last_seen_at = ? WHERE id = ?').bind(nowIso, row.id).run();
  }
  return { id: row.id, name: row.name, mask: row.mask === 1 };
}

/** Origin check for state-changing requests, as defense-in-depth alongside SameSite=Lax cookies. */
function sameOrigin(c: {
  req: { header(name: string): string | undefined; url: string };
  json: (body: unknown, status?: number) => Response;
}): Response | null {
  const origin = c.req.header('origin');
  if (!origin) return null;
  try {
    if (new URL(origin).origin !== new URL(c.req.url).origin) {
      return c.json({ error: 'Cross-origin request blocked.' }, 403);
    }
  } catch {
    return c.json({ error: 'Invalid origin.' }, 403);
  }
  return null;
}

export const requireAuth = createMiddleware<AppEnv>(async (c, next) => {
  const config = authConfig(c.env);
  if (!config.ready) {
    return c.json(
      {
        error: authSetupMessage(config.missing),
        code: 'AUTH_NOT_CONFIGURED',
      },
      503,
    );
  }
  // A product exchanges events and decisions with its own token only.
  if (c.req.path.startsWith('/api/connect/v1/')) {
    const token = /^Bearer (.+)$/i.exec(c.req.header('authorization')?.trim() ?? '')?.[1];
    const source = token?.startsWith(SOURCE_TOKEN_PREFIX) ? await findSource(c.env, token) : null;
    if (!source) return c.json({ error: 'A valid product token is required.', code: 'UNAUTHENTICATED' }, 401);
    const limit = await takeRateLimit(
      c.env,
      `product:${source.id}`,
      PRODUCT_REQUESTS_PER_MINUTE,
      PRODUCT_RATE_WINDOW_MS,
    );
    if (!limit.allowed) {
      c.header('Retry-After', String(limit.retryAfterSeconds));
      return c.json(
        { error: 'Too many requests for this connected tool. Try again shortly.', code: 'RATE_LIMITED' },
        429,
      );
    }
    c.set('source', source);
    await next();
    return;
  }
  const session = await verifySessionToken(c.env, getSessionCookie(c));
  if (!session) return c.json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }, 401);
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const blocked = sameOrigin(c);
    if (blocked) return blocked;
  }
  c.set('owner', true);
  await next();
});
