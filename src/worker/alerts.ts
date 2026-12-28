import { setSetting } from './lib';
import { DEFAULT_TENANT } from './tenant';
import type { Env } from './types';

const SENT_UNTIL = 'alerts_sent_until';
/** Leave time for writes that are still landing, so none is skipped. */
const SETTLE_MS = 5_000;
const TIMEOUT_MS = 10_000;

export function alertsConfigured(env: Env, tenantId: string): boolean {
  return tenantId === DEFAULT_TENANT && Boolean(env.ALERT_WEBHOOK_URL?.startsWith('https://'));
}

const count = (n: number, one: string, many: string) => (n ? [`${n} ${n === 1 ? one : many}`] : []);

/**
 * Send one message covering everything since the last successful one. It holds counts only, never customer text.
 * A failed send is not marked as sent, so the next tick tries again.
 */
export async function sendAlerts(env: Env, now: Date, tenantId: string): Promise<void> {
  if (!alertsConfigured(env, tenantId)) return;
  const until = new Date(now.getTime() - SETTLE_MS).toISOString();
  const last = await env.DB.prepare('SELECT value FROM settings WHERE tenant_id = ? AND key = ?')
    .bind(tenantId, SENT_UNTIL)
    .first<{ value: string }>();
  if (!last) {
    await setSetting(env, SENT_UNTIL, until, tenantId);
    return;
  }
  const { results } = await env.DB.prepare(
    `SELECT action, COUNT(*) AS total FROM audit_log WHERE tenant_id = ? AND created_at > ? AND created_at <= ?
       AND action IN ('approval.requested', 'spot_check.requested', 'run.failed', 'action.failed') GROUP BY action`,
  )
    .bind(tenantId, last.value, until)
    .all<{ action: string; total: number }>();
  if (!results.length) {
    // Move on anyway, so the range to scan does not keep growing.
    await setSetting(env, SENT_UNTIL, until, tenantId);
    return;
  }
  const total = (action: string) => Number(results.find((r) => r.action === action)?.total ?? 0);
  const text = `Headcount: ${[
    ...count(total('approval.requested') + total('spot_check.requested'), 'new approval', 'new approvals'),
    ...count(total('run.failed'), 'failed run', 'failed runs'),
    ...count(total('action.failed'), 'approved action not delivered', 'approved actions not delivered'),
  ].join(', ')}.`;

  const url = new URL(env.ALERT_WEBHOOK_URL!);
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(/(^|\.)discord(app)?\.com$/.test(url.hostname) ? { content: text } : { text }),
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The alert webhook returned ${res.status}.`);
  await setSetting(env, SENT_UNTIL, until, tenantId);
}
