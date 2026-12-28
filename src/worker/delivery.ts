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
