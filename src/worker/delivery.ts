import { safeError } from './lib';
import type { Artifact, GatedAction } from '@shared/types';
import { audit, errorMessage, nowIso, parseJson } from './lib';
import { hmacSha256 } from './hmac';
import { getApprovalDetail } from './repo';
import type { Env } from './types';

export const MAX_DELIVERY_ATTEMPTS = 8;
const TIMEOUT_MS = 10_000;

/** Both secrets are required: an unsigned action request could not be verified by its receiver. */
export function deliveryConfigured(env: Env): boolean {
  return Boolean(env.ACTION_WEBHOOK_URL?.startsWith('https://') && env.ACTION_WEBHOOK_SECRET);
}

async function sign(secret: string, message: string): Promise<string> {
  const bytes = await hmacSha256(secret, message);
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function send(env: Env, approvalId: string): Promise<void> {
  const row = await getApprovalDetail(env, approvalId);
  if (!row) throw new Error('The approval no longer exists.');
  const { results: artifacts } = await env.DB.prepare(
    'SELECT kind, title, body FROM artifacts WHERE run_id = ? ORDER BY created_at, id',
  )
    .bind(row.run_id)
    .all<Pick<Artifact, 'kind' | 'title' | 'body'>>();
  const gate = parseJson<GatedAction | null>(row.gated_action, null);
  // An amount without a currency must not be acted on automatically.
  const unknownCurrency = row.amount_cents !== null && !row.currency;
  const body = JSON.stringify({
    event: 'action.approved',
    approval_id: row.id,
    action: {
      type: row.action_type,
      title: row.title,
      description: row.description,
      amount_cents: unknownCurrency ? null : row.amount_cents,
      currency: row.currency,
      source: unknownCurrency ? 'policy' : (gate?.source ?? 'policy'),
    },
    decision: { note: row.decision_note, decided_at: row.decided_at },
    run: {
      id: row.run_id,
      agent_id: row.agent_id,
      department_id: row.department_id,
      input: row.input,
      output: row.output,
      artifacts,
    },
  });
  const timestamp = Math.floor(Date.now() / 1000);
  const res = await fetch(env.ACTION_WEBHOOK_URL!, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'idempotency-key': row.id,
      'x-headcount-signature': `t=${timestamp},v1=${await sign(env.ACTION_WEBHOOK_SECRET!, `${timestamp}.${body}`)}`,
    },
    body,
    // Never forward an approved action to an address the owner did not configure.
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The action webhook returned ${res.status}.`);
}

/** Try one delivery. The claim moves the next attempt forward first, so overlapping callers cannot send twice. */
export async function deliverAction(env: Env, approvalId: string, now = Date.now()): Promise<void> {
  if (!deliveryConfigured(env)) return;
  const claim = await env.DB.prepare(
    `UPDATE approvals SET delivery_attempts = delivery_attempts + 1,
       delivery_next_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '+' || (1 << delivery_attempts) || ' minutes')
     WHERE id = ?2 AND status = 'approved' AND delivery_status = 'pending' AND delivery_next_at <= ?1
     RETURNING delivery_attempts AS attempts`,
  )
    .bind(new Date(now).toISOString(), approvalId)
    .first<{ attempts: number }>();
  if (!claim) return;
  try {
    await send(env, approvalId);
    await env.DB.prepare("UPDATE approvals SET delivery_status = 'delivered', delivery_error = NULL WHERE id = ?")
      .bind(approvalId)
      .run();
    await audit(env, 'system', 'action.delivered', 'approval', approvalId, 'Sent to the action webhook');
  } catch (err) {
    const failed = claim.attempts >= MAX_DELIVERY_ATTEMPTS;
    console.error('action delivery failed', approvalId, `attempt ${claim.attempts}`, safeError(err));
    await env.DB.prepare('UPDATE approvals SET delivery_status = ?, delivery_error = ? WHERE id = ?')
      .bind(failed ? 'failed' : 'pending', errorMessage(err).slice(0, 300), approvalId)
      .run();
    if (failed) await audit(env, 'system', 'action.failed', 'approval', approvalId, errorMessage(err).slice(0, 300));
  }
}

export async function deliverDueActions(env: Env, now: Date): Promise<void> {
  if (!deliveryConfigured(env)) return;
  const { results } = await env.DB.prepare(
    "SELECT id FROM approvals WHERE delivery_status = 'pending' AND delivery_next_at <= ? ORDER BY delivery_next_at LIMIT 20",
  )
    .bind(now.toISOString())
    .all<{ id: string }>();
  await Promise.all(results.map(({ id }) => deliverAction(env, id, now.getTime())));
}

/** Give a delivery that ran out of attempts a fresh start. */
export async function retryDelivery(env: Env, approvalId: string): Promise<boolean> {
  const updated = await env.DB.prepare(
    "UPDATE approvals SET delivery_status = 'pending', delivery_attempts = 0, delivery_next_at = ? WHERE id = ? AND delivery_status = 'failed'",
  )
    .bind(nowIso(), approvalId)
    .run();
  if (!updated.meta.changes) return false;
  await deliverAction(env, approvalId);
  return true;
}

async function sendProductNotice(env: Env, approvalId: string): Promise<void> {
  const row = await env.DB.prepare(
    `SELECT ap.id, ap.decided_at, s.notify_url, s.notify_secret FROM approvals ap
     JOIN proposals p ON p.approval_id = ap.id
     JOIN signal_sources s ON s.id = p.source_id
     WHERE ap.id = ? AND s.notify_url IS NOT NULL AND s.notify_secret IS NOT NULL LIMIT 1`,
  )
    .bind(approvalId)
    .first<{ id: string; decided_at: string; notify_url: string; notify_secret: string }>();
  if (!row) throw new Error('The product no longer has a notice endpoint.');
  const body = JSON.stringify({
    event: 'decision.available',
    approval_id: row.id,
    decided_at: row.decided_at,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await hmacSha256(row.notify_secret, `${row.id}.${timestamp}.${body}`);
  const res = await fetch(row.notify_url, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'webhook-id': row.id,
      'webhook-timestamp': timestamp,
      'webhook-signature': `v1,${btoa(String.fromCharCode(...signature))}`,
    },
    body,
    redirect: 'manual',
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  if (!res.ok) throw new Error(`The decision notice endpoint returned ${res.status}.`);
}

/**
 * Try one product notice. The notice only says a decision is ready; the product still fetches `/decisions`, so a
 * missed notice never loses a decision and a duplicate notice only asks it to poll again.
 */
export async function deliverProductNotice(env: Env, approvalId: string, now = Date.now()): Promise<void> {
  const claim = await env.DB.prepare(
    `UPDATE approvals SET product_notify_attempts = product_notify_attempts + 1,
       product_notify_next_at = strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '+' || (1 << product_notify_attempts) || ' minutes')
     WHERE id = ?2 AND product_notify_status = 'pending' AND product_notify_next_at <= ?1
     RETURNING product_notify_attempts AS attempts`,
  )
    .bind(new Date(now).toISOString(), approvalId)
    .first<{ attempts: number }>();
  if (!claim) return;
  try {
    await sendProductNotice(env, approvalId);
    await env.DB.prepare(
      "UPDATE approvals SET product_notify_status = 'delivered', product_notify_error = NULL WHERE id = ?",
    )
      .bind(approvalId)
      .run();
    await audit(env, 'system', 'decision.notice.delivered', 'approval', approvalId, 'Sent a decision notice');
  } catch (err) {
    const failed = claim.attempts >= MAX_DELIVERY_ATTEMPTS;
    console.error('product notice failed', approvalId, `attempt ${claim.attempts}`, safeError(err));
    await env.DB.prepare('UPDATE approvals SET product_notify_status = ?, product_notify_error = ? WHERE id = ?')
      .bind(failed ? 'failed' : 'pending', errorMessage(err).slice(0, 300), approvalId)
      .run();
    if (failed)
      await audit(env, 'system', 'decision.notice.failed', 'approval', approvalId, errorMessage(err).slice(0, 300));
  }
}

export async function deliverDueProductNotices(env: Env, now = new Date()): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM approvals WHERE product_notify_status = 'pending' AND product_notify_next_at <= ?
     ORDER BY product_notify_next_at LIMIT 20`,
  )
    .bind(now.toISOString())
    .all<{ id: string }>();
  await Promise.all(results.map(({ id }) => deliverProductNotice(env, id, now.getTime())));
}
