import { createMiddleware } from 'hono/factory';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { hmacSha256 } from './hmac';
import { sha256 } from './lib';
import { DEFAULT_TENANT, activeTenant } from './tenant';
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

function storedPasscode(env: Env, tenantId: string): Promise<{ salt: string; hash: string } | null> {
  return env.DB.prepare('SELECT salt, hash FROM owner_auth WHERE tenant_id = ? AND id = 1')
    .bind(tenantId)
    .first<{ salt: string; hash: string }>();
}

/** Keyed with SESSION_SECRET, so a copy of the database alone cannot be used to guess the passcode. */
async function passcodeHash(env: Env, salt: string, passcode: string, tenantId: string): Promise<string> {
  // The default workspace keeps the original format, so passcodes created before tenants still work.
  const scope = tenantId === DEFAULT_TENANT ? '' : `${tenantId}\0`;
  return b64url(await hmacSha256(env.SESSION_SECRET!, `passcode\0${scope}${salt}\0${passcode}`));
}

export async function hasPasscode(env: Env, tenantId: string): Promise<boolean> {
  if (tenantId === DEFAULT_TENANT && env.APP_PASSWORD) return true;
  return Boolean(await storedPasscode(env, tenantId));
}

export async function checkPasscode(env: Env, passcode: string, tenantId: string): Promise<boolean> {
  if (tenantId === DEFAULT_TENANT && env.APP_PASSWORD) return safeEqual(passcode, env.APP_PASSWORD);
  const stored = await storedPasscode(env, tenantId);
  return stored ? safeEqual(await passcodeHash(env, stored.salt, passcode, tenantId), stored.hash) : false;
}

export function setupCodeAvailable(env: Env): boolean {
  return usable(env.SETUP_CODE, MIN_SETUP_CODE_CHARS);
}

/** Returns false when a passcode already exists, so only the first of two callers wins. */
export async function createPasscode(env: Env, passcode: string, tenantId: string): Promise<boolean> {
  const salt = b64url(crypto.getRandomValues(new Uint8Array(16)));
  const res = await env.DB.prepare(
    'INSERT OR IGNORE INTO owner_auth (tenant_id, id, salt, hash, created_at) VALUES (?, 1, ?, ?, ?)',
  )
    .bind(tenantId, salt, await passcodeHash(env, salt, passcode, tenantId), new Date().toISOString())
    .run();
  return res.meta.changes > 0;
}

/** The passcode is part of the key, so changing it signs everyone out. */
async function sessionSignature(env: Env, payload: string, tenantId: string): Promise<string | null> {
  const passcode =
    (tenantId === DEFAULT_TENANT ? env.APP_PASSWORD : undefined) || (await storedPasscode(env, tenantId))?.hash;
  return passcode ? b64url(await hmacSha256(`${env.SESSION_SECRET}\0${passcode}`, payload)) : null;
}

export async function createSessionToken(
  env: Env,
  now = Date.now(),
  tenantId: string,
): Promise<{ token: string; exp: number }> {
  const exp = Math.floor(now / 1000) + SESSION_TTL_SECONDS;
  const payload = b64url(enc.encode(JSON.stringify({ sub: 'owner', tid: tenantId, exp })));
  if (!env.SESSION_SECRET) throw new Error('SESSION_SECRET is not configured.');
  const sig = await sessionSignature(env, payload, tenantId);
  if (!sig) throw new Error('No passcode has been created.');
  return { token: `${payload}.${sig}`, exp };
}

export async function verifySessionToken(
  env: Env,
  token: string | undefined,
  now = Date.now(),
): Promise<{ exp: number; tenantId: string } | null> {
  if (!token || !env.SESSION_SECRET) return null;
  const [payload, sig] = token.split('.');
  if (!payload || !sig) return null;
  let data: { sub?: string; tid?: unknown; exp?: number };
  try {
    data = JSON.parse(new TextDecoder().decode(fromB64url(payload))) as { sub?: string; tid?: unknown; exp?: number };
  } catch {
    return null;
  }
  // Old tokens without a tenant are rejected rather than guessed into a workspace.
  if (typeof data.tid !== 'string' || !data.tid) return null;
  const expected = await sessionSignature(env, payload, data.tid);
  if (!expected || !(await safeEqual(sig, expected))) return null;
  if (data.sub !== 'owner' || typeof data.exp !== 'number' || data.exp * 1000 <= now) return null;
  return { exp: data.exp, tenantId: data.tid };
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
export async function takeLoginAttempt(env: Env, ip: string, now = Date.now(), tenantId: string): Promise<boolean> {
  const nowIso = new Date(now).toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO login_attempts (tenant_id, ip, count, reset_at) VALUES (?1, ?2, 1, ?3)
     ON CONFLICT(tenant_id, ip) DO UPDATE SET
       count = CASE WHEN reset_at <= ?4 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ?4 THEN ?3 ELSE reset_at END
     RETURNING count`,
  )
    .bind(tenantId, ip, new Date(now + LOGIN_WINDOW_MS).toISOString(), nowIso)
    .first<{ count: number }>();
  return (row?.count ?? 0) <= MAX_LOGIN_ATTEMPTS;
}

export async function clearLoginAttempts(env: Env, ip: string, tenantId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM login_attempts WHERE tenant_id = ? AND ip = ?').bind(tenantId, ip).run();
}

const SOURCE_TOKEN_PREFIX = 'hcs_';

/** The token is shown once. It is random enough that an unkeyed hash cannot be guessed back. */
export async function newSourceToken(): Promise<{ token: string; hash: string }> {
  const token = SOURCE_TOKEN_PREFIX + b64url(crypto.getRandomValues(new Uint8Array(32)));
  return { token, hash: await sha256(token) };
}

async function findSource(
  env: Env,
  token: string,
): Promise<{ id: string; name: string; mask: boolean; tenantId: string } | null> {
  const row = await env.DB.prepare(
    'UPDATE signal_sources SET last_used_at = ? WHERE token_hash = ? RETURNING id, name, mask, tenant_id',
  )
    .bind(new Date().toISOString(), await sha256(token))
    .first<{ id: string; name: string; mask: number; tenant_id: string }>();
  if (!row) return null;
  const tenant = await activeTenant(env, row.tenant_id);
  if (!tenant) return null;
  return { id: row.id, name: row.name, mask: row.mask === 1, tenantId: row.tenant_id };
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
  // Machine callers may deliver signals with `Authorization: Bearer <token>`: a token made on the Connect page,
  // or the optional SIGNALS_TOKEN secret. Only POST /api/signals accepts them.
  if (c.req.method === 'POST' && c.req.path === '/api/signals') {
    const header = c.req.header('authorization') ?? '';
    const match = /^Bearer (.+)$/i.exec(header.trim());
    if (match?.[1]!.startsWith(SOURCE_TOKEN_PREFIX)) {
      const source = await findSource(c.env, match[1]!);
      if (source) {
        c.set('source', source);
        c.set('tenantId', source.tenantId);
        c.set('actor', 'source');
        await next();
        return;
      }
    }
    if (match && c.env.SIGNALS_TOKEN && !usable(c.env.SIGNALS_TOKEN, MIN_SECRET_CHARS)) {
      return c.json(
        { error: `SIGNALS_TOKEN needs at least ${MIN_SECRET_CHARS} characters.`, code: 'AUTH_NOT_CONFIGURED' },
        503,
      );
    }
    if (match && c.env.SIGNALS_TOKEN && (await safeEqual(match[1]!, c.env.SIGNALS_TOKEN))) {
      if (!(await activeTenant(c.env, DEFAULT_TENANT))) {
        return c.json({ error: 'Workspace is unavailable.', code: 'TENANT_UNAVAILABLE' }, 403);
      }
      c.set('tenantId', DEFAULT_TENANT);
      c.set('actor', 'signal');
      await next();
      return;
    }
  }
  const session = await verifySessionToken(c.env, getSessionCookie(c));
  if (!session) return c.json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }, 401);
  if (!(await activeTenant(c.env, session.tenantId))) {
    return c.json({ error: 'Workspace is unavailable.', code: 'TENANT_UNAVAILABLE' }, 403);
  }
  if (c.req.method !== 'GET' && c.req.method !== 'HEAD') {
    const blocked = sameOrigin(c);
    if (blocked) return blocked;
  }
  c.set('tenantId', session.tenantId);
  c.set('actor', 'owner');
  await next();
});
