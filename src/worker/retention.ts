import type { Env } from './types';

const PURGE_BATCH = 200;
const SECURITY_RETENTION_DAYS = 90;

/** Delete finished work older than the retention setting, a batch per tick. Open runs and unreported operations are kept. */
export async function purgeOldData(env: Env, retentionDays: number, now: Date): Promise<void> {
  const nowIso = now.toISOString();
  await env.DB.prepare('DELETE FROM login_attempts WHERE reset_at <= ?').bind(nowIso).run();
  await env.DB.prepare('DELETE FROM request_limits WHERE reset_at <= ?').bind(nowIso).run();
  await env.DB.prepare(
    'DELETE FROM owner_sessions WHERE expires_at <= ? OR (revoked_at IS NOT NULL AND revoked_at <= ?)',
  )
    .bind(nowIso, new Date(now.getTime() - 86400_000).toISOString())
    .run();
  await env.DB.batch([
    env.DB.prepare('DELETE FROM product_subject_context WHERE expires_at <= ?').bind(nowIso),
    env.DB.prepare(
      'UPDATE signal_sources SET previous_token_hash = NULL, previous_expires_at = NULL WHERE previous_expires_at IS NOT NULL AND previous_expires_at <= ?',
    ).bind(nowIso),
  ]);
  // Security records hold redacted copies of refused content, so they expire even when everything else is kept.
  const securityCutoff = new Date(now.getTime() - (retentionDays || SECURITY_RETENTION_DAYS) * 86400_000).toISOString();
  await env.DB.batch(
    ['security_events', 'security_quarantine'].map((table) =>
      env.DB.prepare(
        `DELETE FROM ${table} WHERE id IN (SELECT id FROM ${table} WHERE created_at < ? ORDER BY created_at LIMIT ?)`,
      ).bind(securityCutoff, PURGE_BATCH),
    ),
  );
  if (retentionDays <= 0) return;
  const cutoff = new Date(now.getTime() - retentionDays * 86400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM runs WHERE id IN (
         SELECT id FROM runs WHERE created_at < ? AND status IN ('completed', 'rejected', 'failed')
           AND NOT EXISTS (SELECT 1 FROM approvals ap JOIN proposals p ON p.approval_id = ap.id
             WHERE ap.run_id = runs.id AND (p.status IS NULL OR p.retryable = 1))
         ORDER BY created_at LIMIT ?)`,
    ).bind(cutoff, PURGE_BATCH),
    env.DB.prepare(
      'DELETE FROM signals WHERE id IN (SELECT id FROM signals WHERE created_at < ? ORDER BY created_at LIMIT ?)',
    ).bind(cutoff, PURGE_BATCH),
    env.DB.prepare(
      'DELETE FROM audit_log WHERE id IN (SELECT id FROM audit_log WHERE created_at < ? ORDER BY created_at LIMIT ?)',
    ).bind(cutoff, PURGE_BATCH),
    env.DB.prepare(
      `DELETE FROM agent_feedback_reviews WHERE id IN (
         SELECT id FROM agent_feedback_reviews
         WHERE created_at < ? AND status IN ('no_change', 'applied', 'dismissed', 'failed')
         ORDER BY created_at LIMIT ?)`,
    ).bind(cutoff, PURGE_BATCH),
  ]);
}
