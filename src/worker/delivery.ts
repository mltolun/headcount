import { signHmac } from '@shared/signing';
import { safeError } from './lib';
import type { Artifact, GatedAction } from '@shared/types';
import { audit, errorMessage, nowIso, parseJson } from './lib';
import { decryptSecret } from './secret-box';
import { getApprovalDetail } from './repo';
import { postWebhook } from './webhook';
import type { Env } from './types';

export const MAX_DELIVERY_ATTEMPTS = 8;

/** Both secrets are required: an unsigned action request could not be verified by its receiver. */
export function deliveryConfigured(env: Env): boolean {
  return Boolean(env.ACTION_WEBHOOK_URL?.startsWith('https://') && env.ACTION_WEBHOOK_SECRET);
}

async function sendAction(env: Env, approvalId: string): Promise<void> {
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
  const res = await postWebhook(env.ACTION_WEBHOOK_URL!, body, {
    'idempotency-key': row.id,
    'x-headcount-signature': `t=${timestamp},v1=${await signHmac(env.ACTION_WEBHOOK_SECRET!, `${timestamp}.${body}`, 'hex')}`,
  });
  if (!res.ok) throw new Error(`The action webhook returned ${res.status}.`);
}

type DeliveryStatusColumn = 'delivery_status' | 'product_notify_status';
type DeliveryAttemptsColumn = 'delivery_attempts' | 'product_notify_attempts';
type DeliveryNextColumn = 'delivery_next_at' | 'product_notify_next_at';
type DeliveryErrorColumn = 'delivery_error' | 'product_notify_error';

interface DeliverySpec {
  label: string;
  statusColumn: DeliveryStatusColumn;
  attemptsColumn: DeliveryAttemptsColumn;
  nextColumn: DeliveryNextColumn;
  errorColumn: DeliveryErrorColumn;
  extraWhere: string;
  send: (env: Env, approvalId: string) => Promise<void>;
  deliveredAction: string;
  deliveredDetail: string;
  failedAction: string;
}

const ACTION_DELIVERY: DeliverySpec = {
  label: 'action delivery',
  statusColumn: 'delivery_status',
  attemptsColumn: 'delivery_attempts',
  nextColumn: 'delivery_next_at',
  errorColumn: 'delivery_error',
  extraWhere: "AND status = 'approved'",
  send: sendAction,
  deliveredAction: 'action.delivered',
  deliveredDetail: 'Sent to the action webhook',
  failedAction: 'action.failed',
};

const NOTICE_DELIVERY: DeliverySpec = {
  label: 'product notice',
  statusColumn: 'product_notify_status',
  attemptsColumn: 'product_notify_attempts',
  nextColumn: 'product_notify_next_at',
  errorColumn: 'product_notify_error',
  extraWhere: '',
  send: sendProductNotice,
  deliveredAction: 'decision.notice.delivered',
  deliveredDetail: 'Sent a decision notice',
  failedAction: 'decision.notice.failed',
};

/** Try one delivery. The claim moves the next attempt forward first, so overlapping callers cannot send twice. */
async function deliverOnce(env: Env, spec: DeliverySpec, approvalId: string, now = Date.now()): Promise<void> {
  const claim = await env.DB.prepare(
    `UPDATE approvals SET ${spec.attemptsColumn} = ${spec.attemptsColumn} + 1,
       ${spec.nextColumn} = strftime('%Y-%m-%dT%H:%M:%fZ', ?1, '+' || (1 << ${spec.attemptsColumn}) || ' minutes')
     WHERE id = ?2 AND ${spec.statusColumn} = 'pending' ${spec.extraWhere} AND ${spec.nextColumn} <= ?1
     RETURNING ${spec.attemptsColumn} AS attempts`,
  )
    .bind(new Date(now).toISOString(), approvalId)
    .first<{ attempts: number }>();
  if (!claim) return;
  try {
    await spec.send(env, approvalId);
    await env.DB.prepare(
      `UPDATE approvals SET ${spec.statusColumn} = 'delivered', ${spec.errorColumn} = NULL WHERE id = ?`,
    )
      .bind(approvalId)
      .run();
    await audit(env, 'system', spec.deliveredAction, 'approval', approvalId, spec.deliveredDetail);
  } catch (err) {
    const failed = claim.attempts >= MAX_DELIVERY_ATTEMPTS;
    console.error(`${spec.label} failed`, approvalId, `attempt ${claim.attempts}`, safeError(err));
    await env.DB.prepare(`UPDATE approvals SET ${spec.statusColumn} = ?, ${spec.errorColumn} = ? WHERE id = ?`)
      .bind(failed ? 'failed' : 'pending', errorMessage(err).slice(0, 300), approvalId)
      .run();
    if (failed) await audit(env, 'system', spec.failedAction, 'approval', approvalId, errorMessage(err).slice(0, 300));
  }
}

async function deliverDue(env: Env, spec: DeliverySpec, now: Date): Promise<void> {
  const { results } = await env.DB.prepare(
    `SELECT id FROM approvals WHERE ${spec.statusColumn} = 'pending' AND ${spec.nextColumn} <= ?
     ORDER BY ${spec.nextColumn} LIMIT 20`,
  )
    .bind(now.toISOString())
    .all<{ id: string }>();
  await Promise.all(results.map(({ id }) => deliverOnce(env, spec, id, now.getTime())));
}

export async function deliverAction(env: Env, approvalId: string, now = Date.now()): Promise<void> {
  if (!deliveryConfigured(env)) return;
  await deliverOnce(env, ACTION_DELIVERY, approvalId, now);
}

export async function deliverDueActions(env: Env, now: Date): Promise<void> {
  if (!deliveryConfigured(env)) return;
  await deliverDue(env, ACTION_DELIVERY, now);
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
  const secret = await decryptSecret(env, row.notify_secret);
  const body = JSON.stringify({
    event: 'decision.available',
    approval_id: row.id,
    decided_at: row.decided_at,
  });
  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = await signHmac(secret, `${row.id}.${timestamp}.${body}`, 'base64');
  const res = await postWebhook(row.notify_url, body, {
    'webhook-id': row.id,
    'webhook-timestamp': timestamp,
    'webhook-signature': `v1,${signature}`,
  });
  if (!res.ok) throw new Error(`The decision notice endpoint returned ${res.status}.`);
}

/**
 * Try one product notice. The notice only says a decision is ready; the product still fetches `/decisions`, so a
 * missed notice never loses a decision and a duplicate notice only asks it to poll again.
 */
export async function deliverProductNotice(env: Env, approvalId: string, now = Date.now()): Promise<void> {
  await deliverOnce(env, NOTICE_DELIVERY, approvalId, now);
}

export async function deliverDueProductNotices(env: Env, now = new Date()): Promise<void> {
  await deliverDue(env, NOTICE_DELIVERY, now);
}
