/// <reference types="@cloudflare/vitest-plugin/types" />
import { env } from 'cloudflare:test';
import { beforeEach, describe, expect, it } from 'vitest';
import { app } from '../src/worker/app';
import type { Env } from '../src/worker/types';

const BASE = 'https://headcount.test';
const CODE = 'one-time-setup-code-123';
const { DB } = env as unknown as Env;
const fresh = { ...env, APP_PASSWORD: undefined, SETUP_CODE: CODE } as unknown as Env;

const send = (path: string, body?: unknown, cookie = '', bindings = fresh) =>
  app.request(
    `${BASE}${path}`,
    {
      method: body ? 'POST' : 'GET',
      headers: { 'content-type': 'application/json', cookie },
      body: body ? JSON.stringify(body) : undefined,
    },
    bindings,
  );
const create = (code: string, password: string, bindings = fresh) =>
  send('/api/auth/setup', { code, password }, '', bindings);
const session = (res: Response) => res.headers.get('set-cookie')!.split(';')[0]!;

describe('creating the passcode in the browser', () => {
  beforeEach(async () => {
    await DB.batch([DB.prepare('DELETE FROM owner_auth'), DB.prepare('DELETE FROM login_attempts')]);
  });

  it('asks a new install to create one', async () => {
    expect(await (await send('/api/auth/me')).json()).toMatchObject({ needs_passcode: true, can_create: true });
    expect((await send('/api/overview')).status).toBe(401);
  });

  it('needs the setup code and a long enough passcode', async () => {
    expect((await create('wrong-setup-code-000', 'a-long-passcode')).status).toBe(401);
    expect((await create(CODE, 'short')).status).toBe(400);
    expect((await create('', 'a-long-passcode', { ...fresh, SETUP_CODE: '' })).status).toBe(401);
  });

  it('signs in with the new passcode and stores only its hash', async () => {
    const created = await create(CODE, 'a-long-passcode');
    expect(created.status).toBe(200);
    expect((await send('/api/overview', undefined, session(created))).status).toBe(200);
    expect((await send('/api/auth/login', { password: 'a-long-passcode' })).status).toBe(200);
    expect((await send('/api/auth/login', { password: 'another-passcode' })).status).toBe(401);
    const row = await DB.prepare('SELECT * FROM owner_auth').first();
    expect(JSON.stringify(row)).not.toContain('a-long-passcode');
  });

  it('cannot be claimed twice, and a reset ends old sessions', async () => {
    const cookie = session(await create(CODE, 'a-long-passcode'));
    expect((await create(CODE, 'a-second-passcode')).status).toBe(409);
    await DB.prepare('DELETE FROM owner_auth').run();
    expect((await send('/api/overview', undefined, cookie)).status).toBe(401);
    await create(CODE, 'a-second-passcode');
    expect((await send('/api/overview', undefined, cookie)).status).toBe(401);
  });

  it('limits guesses at the setup code', async () => {
    for (let i = 0; i < 8; i++) await create('wrong-setup-code-000', 'a-long-passcode');
    expect((await create(CODE, 'a-long-passcode')).status).toBe(429);
  });

  it('keeps APP_PASSWORD working when it is set', async () => {
    const fixed = { ...fresh, APP_PASSWORD: 'passcode-from-a-secret' };
    expect((await create(CODE, 'a-long-passcode', fixed)).status).toBe(409);
    expect((await send('/api/auth/login', { password: 'passcode-from-a-secret' }, '', fixed)).status).toBe(200);
  });
});
