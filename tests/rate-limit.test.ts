/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { describe, expect, it } from 'vitest';
import { takeRateLimit } from '../src/worker/rate-limit';
import type { Env } from '../src/worker/types';

const env = testEnv as unknown as Env;

describe('fixed-window rate limit', () => {
  it('allows up to the limit, refuses the next call, and resets after the window', async () => {
    const scope = `test-${crypto.randomUUID()}`;
    const start = Date.parse('2026-12-29T10:00:00Z');
    expect(await takeRateLimit(env, scope, 2, 60_000, start)).toEqual({ allowed: true, retryAfterSeconds: 60 });
    expect(await takeRateLimit(env, scope, 2, 60_000, start + 1_000)).toEqual({
      allowed: true,
      retryAfterSeconds: 59,
    });
    expect(await takeRateLimit(env, scope, 2, 60_000, start + 2_000)).toEqual({
      allowed: false,
      retryAfterSeconds: 58,
    });
    expect(await takeRateLimit(env, scope, 2, 60_000, start + 60_000)).toEqual({
      allowed: true,
      retryAfterSeconds: 60,
    });
  });
});
