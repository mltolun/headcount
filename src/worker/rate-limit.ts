interface RateLimitEnv {
  DB: D1Database;
}

export interface RateLimitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

/** Increment a fixed-window counter in D1 atomically. */
export async function takeRateLimit(
  env: RateLimitEnv,
  scope: string,
  limit: number,
  windowMs: number,
  now = Date.now(),
): Promise<RateLimitResult> {
  const resetAt = new Date(now + windowMs).toISOString();
  const nowIso = new Date(now).toISOString();
  const row = await env.DB.prepare(
    `INSERT INTO request_limits (scope, count, reset_at) VALUES (?1, 1, ?2)
     ON CONFLICT(scope) DO UPDATE SET
       count = CASE WHEN reset_at <= ?3 THEN 1 ELSE count + 1 END,
       reset_at = CASE WHEN reset_at <= ?3 THEN ?2 ELSE reset_at END
     RETURNING count, reset_at`,
  )
    .bind(scope, resetAt, nowIso)
    .first<{ count: number; reset_at: string }>();
  const count = Number(row?.count ?? 0);
  const until = Date.parse(row?.reset_at ?? '');
  return {
    allowed: count <= limit,
    retryAfterSeconds: Number.isFinite(until) ? Math.max(1, Math.ceil((until - now) / 1000)) : 60,
  };
}
