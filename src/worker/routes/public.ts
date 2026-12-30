import type { Context } from 'hono';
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
  revokeAllSessions,
  revokeSessionToken,
  safeEqual,
  setSessionCookie,
  setupCodeAvailable,
  takeLoginAttempt,
  verifySessionToken,
} from '../auth';
import { body, router } from '../http';
import { audit } from '../lib';
import type { AppEnv } from '../types';

/** Endpoints that work without a session. */
export const publicRoutes = router();

function clientIp(c: Context<AppEnv>): string {
  return c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for')?.split(',')[0]?.trim() || 'local';
}

function isSecureRequest(c: Context<AppEnv>): boolean {
  return new URL(c.req.url).protocol === 'https:' || c.req.header('x-forwarded-proto') === 'https';
}

async function startSession(c: Context<AppEnv>): Promise<void> {
  const { token } = await createSessionToken(c.env, Date.now(), c.req.header('user-agent')?.slice(0, 300) ?? null);
  setSessionCookie(c, token, isSecureRequest(c));
}

publicRoutes.get('/api/health', async (c) => {
  const db = await c.env.DB.prepare('SELECT 1 AS ok')
    .first()
    .then(
      () => true,
      () => false,
    );
  return c.json({ ok: db, db }, db ? 200 : 503);
});

publicRoutes.get('/api/auth/me', async (c) => {
  const config = authConfig(c.env);
  if (!config.ready) return c.json({ authenticated: false, needs_setup: true });
  if (!(await hasPasscode(c.env)))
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
  if (!(await takeLoginAttempt(c.env, ip)))
    return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
  const data = await body<{ password?: unknown }>(c);
  const password = typeof data.password === 'string' ? data.password : '';
  if (!password || !(await checkPasscode(c.env, password))) {
    return c.json({ error: 'That passcode does not match.' }, 401);
  }
  await clearLoginAttempts(c.env, ip);
  await startSession(c);
  await audit(c.env, 'owner', 'auth.login', 'session', null, 'Owner signed in');
  return c.json({ ok: true });
});

publicRoutes.post('/api/auth/setup', async (c) => {
  const config = authConfig(c.env);
  if (!config.ready) return c.json({ error: authSetupMessage(config.missing), code: 'AUTH_NOT_CONFIGURED' }, 503);
  if (await hasPasscode(c.env)) return c.json({ error: 'A passcode already exists. Sign in with it.' }, 409);
  const ip = clientIp(c);
  if (!(await takeLoginAttempt(c.env, ip)))
    return c.json({ error: 'Too many attempts. Try again in a few minutes.' }, 429);
  const data = await body<{ code?: unknown; password?: unknown }>(c);
  const code = typeof data.code === 'string' ? data.code.trim() : '';
  const password = typeof data.password === 'string' ? data.password : '';
  if (!setupCodeAvailable(c.env) || !(await safeEqual(code, c.env.SETUP_CODE!)))
    return c.json({ error: 'That setup code does not match.' }, 401);
  if (password.length < MIN_PASSWORD_CHARS)
    return c.json({ error: `Use at least ${MIN_PASSWORD_CHARS} characters.` }, 400);
  if (!(await createPasscode(c.env, password)))
    return c.json({ error: 'A passcode already exists. Sign in with it.' }, 409);
  await clearLoginAttempts(c.env, ip);
  await startSession(c);
  await audit(c.env, 'owner', 'auth.setup', 'session', null, 'Owner created a passcode');
  return c.json({ ok: true });
});

publicRoutes.post('/api/auth/logout', async (c) => {
  const revoked = await revokeSessionToken(c.env, getSessionCookie(c));
  clearSessionCookie(c, isSecureRequest(c));
  return c.json({ ok: true, revoked });
});

/** Sign out every browser and device. Requires a currently valid owner session. */
publicRoutes.post('/api/auth/logout-all', async (c) => {
  const session = await verifySessionToken(c.env, getSessionCookie(c));
  if (!session) return c.json({ error: 'Sign in to continue.', code: 'UNAUTHENTICATED' }, 401);
  const revoked = await revokeAllSessions(c.env);
  clearSessionCookie(c, isSecureRequest(c));
  await audit(
    c.env,
    'owner',
    'auth.logout_all',
    'session',
    null,
    `Revoked ${revoked} session${revoked === 1 ? '' : 's'}`,
  );
  return c.json({ ok: true, revoked });
});
