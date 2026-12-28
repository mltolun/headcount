import type { Context } from 'hono';
import { APP_VERSION } from '@shared/catalog';
import {
  authConfig,
  authSetupMessage,
  checkPasscode,
  clearLoginAttempts,
  clearSessionCookie,
  createPasscode,
  createSessionToken,
  getSessionCookie,
  hasPasscode,
  MIN_PASSWORD_CHARS,
  safeEqual,
  setSessionCookie,
  setupCodeAvailable,
  takeLoginAttempt,
  verifySessionToken,
} from '../auth';
import { body, router } from '../http';
import { audit, nowIso } from '../lib';
import { DEFAULT_TENANT } from '../tenant';
import type { AppEnv } from '../types';

/** Endpoints that work without a session. */
export const publicRoutes = router();

function clientIp(c: Context<AppEnv>): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

function isSecureRequest(c: Context<AppEnv>): boolean {
  return new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
}

// Browser sign-in serves the default workspace only; no route creates sessions for other tenants.
async function startSession(c: Context<AppEnv>): Promise<void> {
  const { token } = await createSessionToken(c.env, Date.now(), DEFAULT_TENANT);
  setSessionCookie(c, token, isSecureRequest(c));
}

publicRoutes.get('/api/health', async (c) => {
  const db = await c.env.DB.prepare('SELECT 1 AS ok')
    .first()
    .then(
      () => true,
      () => false,
    );
  return c.json({ ok: db, db, version: APP_VERSION, auth_configured: authConfig(c.env).ready, time: nowIso() });
});

publicRoutes.get('/api/auth/me', async (c) => {
  const config = authConfig(c.env);
  if (!config.ready) return c.json({ authenticated: false, needs_setup: true, missing: config.missing });
  if (!(await hasPasscode(c.env, DEFAULT_TENANT)))
    return c.json({
      authenticated: false,
      needs_setup: false,
      needs_passcode: true,
      can_create: setupCodeAvailable(c.env),
    });
  const session = await verifySessionToken(c.env, getSessionCookie(c));
  return c.json({ authenticated: Boolean(session), needs_setup: false });
});

publicRoutes.post('/api/auth/login', async (c) => {
  const config = authConfig(c.env);
  if (!config.ready) return c.json({ error: authSetupMessage(config.missing), code: 'AUTH_NOT_CONFIGURED' }, 503);
  const ip = clientIp(c);
  if (!(await takeLoginAttempt(c.env, ip, Date.now(), DEFAULT_TENANT)))
    return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
  const data = await body<{ password?: unknown }>(c);
  const password = typeof data.password === 'string' ? data.password : '';
  if (!password || !(await checkPasscode(c.env, password, DEFAULT_TENANT))) {
    return c.json({ error: 'That passcode does not match.' }, 401);
  }
  await clearLoginAttempts(c.env, ip, DEFAULT_TENANT);
  await startSession(c);
  await audit(c.env, 'owner', 'auth.login', 'session', null, 'Owner signed in', DEFAULT_TENANT);
  return c.json({ ok: true });
});

publicRoutes.post('/api/auth/setup', async (c) => {
  const config = authConfig(c.env);
  if (!config.ready) return c.json({ error: authSetupMessage(config.missing), code: 'AUTH_NOT_CONFIGURED' }, 503);
  if (await hasPasscode(c.env, DEFAULT_TENANT))
    return c.json({ error: 'A passcode already exists. Sign in with it.' }, 409);
  const ip = clientIp(c);
  if (!(await takeLoginAttempt(c.env, ip, Date.now(), DEFAULT_TENANT)))
    return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
  const data = await body<{ code?: unknown; password?: unknown }>(c);
  const code = typeof data.code === 'string' ? data.code.trim() : '';
  const password = typeof data.password === 'string' ? data.password : '';
  if (!setupCodeAvailable(c.env) || !(await safeEqual(code, c.env.SETUP_CODE!)))
    return c.json({ error: 'That setup code does not match.' }, 401);
  if (password.length < MIN_PASSWORD_CHARS)
    return c.json({ error: `Use at least ${MIN_PASSWORD_CHARS} characters.` }, 400);
  if (!(await createPasscode(c.env, password, DEFAULT_TENANT)))
    return c.json({ error: 'A passcode already exists. Sign in with it.' }, 409);
  await clearLoginAttempts(c.env, ip, DEFAULT_TENANT);
  await startSession(c);
  await audit(c.env, 'owner', 'auth.setup', 'session', null, 'Owner created a passcode', DEFAULT_TENANT);
  return c.json({ ok: true });
});

publicRoutes.post('/api/auth/logout', (c) => {
  clearSessionCookie(c, isSecureRequest(c));
  return c.json({ ok: true });
});
