import { AGENT_PROFILES } from '@shared/agents';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { ImportItem } from '@shared/csv';
import type { DeliveryStatus, Evaluation, Run, RunTrigger, SecurityMetadata, Settings, Verdict } from '@shared/types';
import { sendAlerts } from './alerts';
import { nextCronRun } from './cron';
import { deliverAction, deliverDueActions, deliveryConfigured } from './delivery';
import { resolveGate } from './gates';
import {
  ApiError,
  PermanentError,
  audit,
  errorMessage,
  getSettings,
  newId,
  nowIso,
  parseJson,
  shouldSpotCheck,
  sha256,
  safeError,
} from './lib';
import { MAX_TOKENS, callLlm } from './llm';
import { getAgent, getApproval, getDepartment, getEvaluation, getRun, type AgentRow } from './repo';
import { evaluateGateway, isBlockedDecision, SecurityBlockedError } from './security/gateway';
import { newCorrelationId, recordSecurityEvent } from './security/audit';
import { redactSecrets } from './security/redact';
import { simulateAgent } from './simulation';
import type { Env } from './types';

export interface CreateRunInput {
  agentId: string;
  trigger: RunTrigger;
  input?: string | null;
  scheduledFor?: string | null;
  triggerRef?: string | null;
  runId?: string;
}

export async function createRun(
  env: Env,
  params: CreateRunInput,
  tenantId: string,
): Promise<{ id: string; agent_id: string; department_id: string; status: 'queued' }> {
  const agent = await getAgent(env, params.agentId, tenantId);
  if (!agent) throw new ApiError(404, 'Agent not found.');
  if (!agent.enabled) throw new ApiError(409, `${agent.name} is paused. Enable it before running.`);
  const id = params.runId || newId('run');
  let input: string | null = null;
  let security: {
    classification: string;
    decision: string;
    riskScore: number;
    correlationId: string;
  } | null = null;
  if (params.input?.trim()) {
    const checked = await evaluateGateway(env, {
      tenantId,
      source: 'manual',
      kind: 'run_input',
      stage: 'ingest',
      trust: 'untrusted',
      content: params.input.trim().slice(0, 8000),
    });
    if (isBlockedDecision(checked.decision)) throw new SecurityBlockedError(checked);
    input = redactSecrets(params.input.trim().slice(0, 8000));
    security = checked;
  }
  await env.DB.prepare(
    `INSERT INTO runs (tenant_id, id, agent_id, department_id, trigger, status, input, scheduled_for, trigger_ref,
       created_at, correlation_id, security_classification, security_decision, security_risk_score)
     VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      tenantId,
      id,
      agent.id,
      agent.department_id,
      params.trigger,
      input,
      params.scheduledFor ?? null,
      params.triggerRef ?? null,
      nowIso(),
      security?.correlationId ?? null,
      security?.classification ?? null,
      security?.decision ?? null,
      security?.riskScore ?? null,
    )
    .run();
  return { id, agent_id: agent.id, department_id: agent.department_id, status: 'queued' };
}

/**
 * Hand runs to Cloudflare Queues when the binding exists, otherwise run them now, so the caller waits.
 * Both paths are idempotent.
 */
export async function dispatchRuns(env: Env, runIds: string[], tenantId: string): Promise<void> {
  if (!runIds.length) return;
  if (env.RUN_QUEUE) {
    try {
      for (const runId of runIds) await env.RUN_QUEUE.send({ type: 'run', runId, tenantId });
      return;
    } catch (err) {
      console.error('queue send failed; executing inline', err);
    }
  }
  await Promise.allSettled(runIds.map((id) => executeRun(env, id, tenantId)));
}

/** One first try plus three retries, matching max_retries in wrangler.jsonc. */
export const MAX_ATTEMPTS = 4;
/** Longer than any provider timeout plus the full queue retry backoff. */
const STALE_AFTER_MS = 10 * 60 * 1000;
const RECOVERY_BATCH = 50;

async function markFailed(
  env: Env,
  runId: string,
  attempt: number,
  startedAt: number,
  message: string,
  tenantId: string,
): Promise<void> {
  const updated = await env.DB.prepare(
    `UPDATE runs SET status = 'failed', summary = ?, error = ?, finished_at = ?, latency_ms = ?
     WHERE tenant_id = ? AND id = ? AND status = 'running' AND attempts = ?`,
  )
    .bind(
      'Run failed before finishing. See the error for details.',
      message.slice(0, 600),
      nowIso(),
      Date.now() - startedAt,
      tenantId,
      runId,
      attempt,
    )
    .run();
  if (updated.meta.changes) await audit(env, 'system', 'run.failed', 'run', runId, message.slice(0, 300), tenantId);
}

/**
 * Execute a queued run end-to-end. Safe to call twice; only queued runs are processed.
 * Throws after returning the run to the queue when a retry may help.
 */
export async function executeRun(env: Env, runId: string, tenantId: string): Promise<void> {
  const run = await getRun(env, runId, tenantId);
  if (!run || run.status !== 'queued') return;

  const startedAt = Date.now();
  const claim = await env.DB.prepare(
    "UPDATE runs SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE tenant_id = ? AND id = ? AND status = 'queued' RETURNING attempts",
  )
    .bind(nowIso(), tenantId, runId)
    .first<{ attempts: number }>();
  if (!claim) return;
  const attempt = claim.attempts;

  try {
    await performRun(env, run, attempt, startedAt, tenantId);
  } catch (err) {
    console.error('run execution failed', runId, `attempt ${attempt}`, safeError(err));
    if (err instanceof SecurityBlockedError) {
      await env.DB.prepare(
        `UPDATE runs SET security_classification = ?, security_decision = ?, security_risk_score = ?, correlation_id = ?
         WHERE tenant_id = ? AND id = ?`,
      )
        .bind(err.classification, err.decision, err.riskScore, err.correlationId, tenantId, runId)
        .run();
    }
    if (err instanceof PermanentError || attempt >= MAX_ATTEMPTS) {
      await markFailed(env, runId, attempt, startedAt, errorMessage(err), tenantId);
      return;
    }
    const requeued = await env.DB.prepare(
      "UPDATE runs SET status = 'queued', error = ?, dispatched_at = ? WHERE tenant_id = ? AND id = ? AND status = 'running' AND attempts = ?",
    )
      .bind(safeError(err), nowIso(), tenantId, runId, attempt)
      .run();
    if (requeued.meta.changes) throw err;
  }
}

/** Resolve a queued run's tenant from the database, never from the queue message alone. */
export async function resolveRunTenant(env: Env, runId: string, claimedTenantId?: string): Promise<string | null> {
  const row = await env.DB.prepare(
    "SELECT r.tenant_id FROM runs r JOIN tenants t ON t.id = r.tenant_id AND t.status = 'active' WHERE r.id = ?",
  )
    .bind(runId)
    .first<{ tenant_id: string }>();
  if (!row) return null;
  if (claimedTenantId !== undefined && claimedTenantId !== row.tenant_id) {
    await recordSecurityEvent(env, {
      tenantId: row.tenant_id,
      correlationId: newCorrelationId('queue'),
      eventType: 'tenant.mismatch',
      stage: 'queue',
      source: 'run_queue',
      classification: 'BLOCKED',
      decision: 'BLOCK',
      riskScore: 1,
      reasons: ['A queue message named a different tenant from the stored run'],
      transformations: [],
      metadata: { run_id: runId },
    });
    throw new Error('Queue tenant context does not match the stored run tenant.');
  }
  return row.tenant_id;
}

function monthStartIso(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

function dayStartIso(now = new Date()): string {
  return `${now.toISOString().slice(0, 10)}T00:00:00.000Z`;
}

/** Estimated live spend this month and live model calls today, both in UTC. */
export async function liveUsage(
  env: Env,
  now = new Date(),
  tenantId: string,
): Promise<{ month_spend_usd: number; live_calls_today: number }> {
  const row = await env.DB.prepare(
    `SELECT COALESCE(SUM(cost_usd), 0) AS spend, COALESCE(SUM(CASE WHEN started_at >= ? THEN attempts END), 0) AS calls
     FROM runs WHERE tenant_id = ? AND provider IN ('workers_ai', 'openai_compatible') AND created_at >= ?`,
  )
    .bind(dayStartIso(now), tenantId, monthStartIso(now))
    .first<{ spend: number; calls: number }>();
  return { month_spend_usd: Number(row?.spend ?? 0), live_calls_today: Number(row?.calls ?? 0) };
}

/** Set aside for each call in progress, until its real cost is known. */
const RESERVED_TOKENS_IN = 8_000;

/**
 * Claim room for one paid call, or stop. The check and the claim are one statement, so runs that start together
 * cannot pass a limit together. Failed and cancelled attempts still count.
 */
async function reserveLiveCall(env: Env, settings: Settings, runId: string, tenantId: string): Promise<void> {
  const reserve = (RESERVED_TOKENS_IN * settings.price_in_usd + MAX_TOKENS * settings.price_out_usd) / 1_000_000;
  const now = new Date();
  const live = "provider IN ('workers_ai', 'openai_compatible')";
  const claimed = await env.DB.prepare(
    `UPDATE runs SET provider = ?1, model = ?2 WHERE id = ?3 AND tenant_id = ?4
       AND (SELECT COALESCE(SUM(attempts), 0) FROM runs WHERE tenant_id = ?4 AND ${live} AND started_at >= ?5 AND id != ?3) + attempts <= ?6
       AND (SELECT COALESCE(SUM(cost_usd), 0) FROM runs WHERE tenant_id = ?4 AND ${live} AND created_at >= ?7)
         + ?8 * (1 + (SELECT COUNT(*) FROM runs WHERE tenant_id = ?4 AND ${live} AND status = 'running' AND id != ?3)) <= ?9`,
  )
    .bind(
      settings.provider,
      settings.model,
      runId,
      tenantId,
      dayStartIso(now),
      settings.daily_run_limit,
      monthStartIso(now),
      reserve,
      settings.monthly_budget_usd,
    )
    .run();
  if (claimed.meta.changes) return;
  const usage = await liveUsage(env, now, tenantId);
  if (usage.live_calls_today >= settings.daily_run_limit) {
    throw new PermanentError(
      `The daily limit of ${settings.daily_run_limit} live runs is reached. Raise it in Settings or wait until midnight UTC.`,
    );
  }
  throw new PermanentError(
    `The monthly budget of $${settings.monthly_budget_usd} has no room for another run. Raise it in Settings or wait for next month.`,
  );
}

async function performRun(env: Env, run: Run, attempt: number, startedAt: number, tenantId: string): Promise<void> {
  const agent = await getAgent(env, run.agent_id, tenantId);
  const dept = await getDepartment(env, run.department_id, tenantId);
  if (!agent || !dept) throw new PermanentError('Agent or department no longer exists.');
  const settings = await getSettings(env, tenantId);
  const live = settings.provider !== 'simulation';

  let result;
  let security: SecurityMetadata | null = run.security ?? null;
  let readOutsideText = false;
  let warning = '';
  if (!live) {
    result = await simulateAgent({ env, agent, dept, run, customInput: run.input || undefined, tenantId });
  } else {
    const { results: sigRows } = await env.DB.prepare(
      'SELECT type, subject, title, body FROM signals WHERE tenant_id = ? AND type IN (SELECT value FROM json_each(?)) ORDER BY created_at DESC LIMIT 8',
    )
      .bind(tenantId, JSON.stringify(AGENT_PROFILES[agent.id]?.reads ?? []))
      .all<{ type: string; subject: string | null; title: string; body: string }>();
    const lines = (sigRows || []).map(
      (s) => `- [${s.type}] ${s.subject ? `${s.subject}: ` : ''}${s.title}${s.body ? ` — ${s.body}` : ''}`,
    );
    await reserveLiveCall(env, settings, run.id, tenantId);
    const llmResult = await callLlm({
      env,
      settings,
      agent,
      dept,
      run,
      input: run.input || '',
      signalLines: lines,
      tenantId,
      correlationId: run.security?.correlation_id ?? undefined,
      onUsage: async (usage) => {
        await env.DB.prepare(
          'UPDATE runs SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost_usd = cost_usd + ? WHERE tenant_id = ? AND id = ?',
        )
          .bind(usage.tokens_in, usage.tokens_out, usage.cost_usd, tenantId, run.id)
          .run();
      },
    });
    result = llmResult;
    ({ readOutsideText, warning } = llmResult);
    if (llmResult.security) security = llmResult.security;
  }

  const finishedIso = nowIso();
  const { gate, forceReview } = resolveGate(
    agent,
    dept,
    run.input,
    result,
    live,
    settings.strict_gates,
    settings.max_amount * 100,
  );

  let approval: {
    id: string;
    kind: 'gate' | 'spot_check';
    title: string;
    description: string;
    action_type: string;
    amount_cents: number | null;
    currency: string | null;
  } | null = null;
  if (gate) {
    approval = {
      id: newId('apr'),
      kind: 'gate',
      title: gate.title.slice(0, 240),
      description: `${gate.description.slice(0, 1200 - warning.length)}${warning}`,
      action_type: gate.type,
      amount_cents: gate.amount_cents ?? null,
      currency: gate.currency ?? null,
    };
  } else if (forceReview || readOutsideText || warning || shouldSpotCheck(run.id, dept.autonomy)) {
    // A live answer that read outside text never finishes unseen, whatever the autonomy dial says.
    const reason = forceReview
      ? result.malformed
      : readOutsideText
        ? 'It read outside text, which can carry hidden instructions.'
        : warning
          ? 'Something in the answer needs a look.'
          : `Sampled because ${dept.name} autonomy is ${dept.autonomy}%.`;
    approval = {
      id: newId('apr'),
      kind: 'spot_check',
      title: `Spot check — ${agent.name}`,
      description: `${result.summary} (${reason})${warning}`.slice(0, 1200),
      action_type: 'review',
      amount_cents: null,
      currency: null,
    };
  }

  // Every write is conditional on this attempt still owning the run, and the
  // batch is one transaction: a run can never be saved without its approval.
  const owned = "EXISTS (SELECT 1 FROM runs WHERE tenant_id = ? AND id = ? AND status = 'running' AND attempts = ?)";
  const statements = (result.artifacts || []).map((a) =>
    env.DB.prepare(
      `INSERT INTO artifacts (tenant_id, id, run_id, agent_id, department_id, kind, title, body, meta, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${owned}`,
    ).bind(
      tenantId,
      newId('art'),
      run.id,
      agent.id,
      dept.id,
      a.kind || 'note',
      a.title || 'Output',
      a.body || '',
      JSON.stringify(a.meta || {}),
      finishedIso,
      tenantId,
      run.id,
      attempt,
    ),
  );
  if (approval) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO approvals (tenant_id, id, run_id, department_id, agent_id, kind, title, description, action_type, amount_cents, currency, status, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ? WHERE ${owned}`,
      ).bind(
        tenantId,
        approval.id,
        run.id,
        dept.id,
        agent.id,
        approval.kind,
        approval.title,
        approval.description,
        approval.action_type,
        approval.amount_cents,
        approval.currency,
        finishedIso,
        tenantId,
        run.id,
        attempt,
      ),
    );
  }
  statements.push(
    env.DB.prepare(`UPDATE agents SET last_run_at = ? WHERE tenant_id = ? AND id = ? AND ${owned}`).bind(
      finishedIso,
      tenantId,
      agent.id,
      tenantId,
      run.id,
      attempt,
    ),
    env.DB.prepare(
      `UPDATE runs SET status = ?, summary = ?, output = ?, gated_action = ?, tokens_in = tokens_in + ?, tokens_out = tokens_out + ?,
       latency_ms = ?, provider = ?, model = ?, error = NULL, finished_at = ?,
       security_classification = COALESCE(?, security_classification),
       security_decision = COALESCE(?, security_decision),
       security_risk_score = COALESCE(?, security_risk_score),
       correlation_id = COALESCE(?, correlation_id)
       WHERE tenant_id = ? AND id = ? AND status = 'running' AND attempts = ?`,
    ).bind(
      approval ? 'waiting_approval' : 'completed',
      result.summary.slice(0, 600),
      result.output,
      gate ? JSON.stringify(gate) : null,
      // Live usage was already added by onUsage.
      live ? 0 : result.tokens_in,
      live ? 0 : result.tokens_out,
      Date.now() - startedAt,
      settings.provider,
      live ? settings.model : 'simulation',
      finishedIso,
      security?.classification ?? null,
      security?.decision ?? null,
      security?.risk_score ?? null,
      security?.correlation_id ?? null,
      tenantId,
      run.id,
      attempt,
    ),
  );
  const saved = await env.DB.batch(statements);
  // Cancelled or recovered while this attempt was working.
  if (!saved[saved.length - 1]!.meta.changes) return;

  if (approval) {
    await audit(
      env,
      'system',
      approval.kind === 'gate' ? 'approval.requested' : 'spot_check.requested',
      'approval',
      approval.id,
      `${agent.name}: ${approval.title}`,
      tenantId,
    );
  } else {
    await audit(
      env,
      'system',
      'run.completed',
      'run',
      run.id,
      `${dept.name} / ${agent.name}: ${result.summary}`.slice(0, 320),
      tenantId,
    );
  }
}

/** Stop a run that has not finished. A late result from an in-flight attempt is discarded. */
export async function cancelRun(env: Env, runId: string, tenantId: string): Promise<void> {
  const updated = await env.DB.prepare(
    "UPDATE runs SET status = 'failed', summary = 'Cancelled before finishing.', error = NULL, cancelled_at = ?1, finished_at = ?1 WHERE tenant_id = ?3 AND id = ?2 AND status IN ('queued', 'running')",
  )
    .bind(nowIso(), runId, tenantId)
    .run();
  if (!updated.meta.changes) {
    const exists = await env.DB.prepare('SELECT 1 FROM runs WHERE tenant_id = ? AND id = ?')
      .bind(tenantId, runId)
      .first();
    throw exists
      ? new ApiError(409, 'Only queued or running runs can be cancelled.')
      : new ApiError(404, 'Run not found.');
  }
  await audit(env, 'owner', 'run.cancelled', 'run', runId, 'Cancelled before finishing', tenantId);
}

/** Re-dispatch runs whose queue message or execution was lost; fail those out of attempts. */
export async function recoverStaleRuns(env: Env, now: Date = new Date(), tenantId: string): Promise<string[]> {
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS).toISOString();
  const { results: exhausted } = await env.DB.prepare(
    `UPDATE runs SET status = 'failed', summary = 'Run failed before finishing. See the error for details.',
       error = 'The run was interrupted repeatedly and has no attempts left.', finished_at = ?
     WHERE tenant_id = ? AND status = 'running' AND started_at < ? AND attempts >= ? RETURNING id`,
  )
    .bind(now.toISOString(), tenantId, cutoff, MAX_ATTEMPTS)
    .all<{ id: string }>();
  for (const { id } of exhausted)
    await audit(env, 'system', 'run.failed', 'run', id, 'Interrupted repeatedly; no attempts left', tenantId);

  const { results } = await env.DB.prepare(
    `UPDATE runs SET status = 'queued', dispatched_at = ? WHERE tenant_id = ? AND id IN (
       SELECT id FROM runs
       WHERE tenant_id = ? AND ((status = 'running' AND started_at < ?) OR (status = 'queued' AND COALESCE(dispatched_at, created_at) < ?))
       ORDER BY created_at LIMIT ?
     ) RETURNING id`,
  )
    .bind(now.toISOString(), tenantId, tenantId, cutoff, cutoff, RECOVERY_BATCH)
    .all<{ id: string }>();
  const ids = results.map((r) => r.id);
  if (ids.length) {
    await audit(
      env,
      'system',
      'run.recovered',
      'workspace',
      null,
      `Re-dispatched ${ids.length} stalled run${ids.length === 1 ? '' : 's'}`,
      tenantId,
    );
    await dispatchRuns(env, ids, tenantId);
  }
  return ids;
}

/** Approve or reject a pending gate or spot check. Only the first decision wins. */
export async function decideApproval(
  env: Env,
  approvalId: string,
  decision: 'approved' | 'rejected',
  note: string | null | undefined,
  tenantId: string,
): Promise<{ approvalId: string; runId: string; status: string; delivery: DeliveryStatus | null }> {
  const approval = await getApproval(env, approvalId, tenantId);
  if (!approval) throw new ApiError(404, 'Approval not found.');
  if (approval.status !== 'pending') throw new ApiError(409, 'This request has already been decided.');

  const now = nowIso();
  const cleanNote = note?.trim() ? note.trim().slice(0, 600) : null;
  const runStatus = decision === 'approved' ? 'completed' : 'rejected';
  const verdict: Verdict = decision === 'approved' ? 'good' : 'needs_work';
  const delivery: DeliveryStatus | null =
    decision === 'approved' && approval.kind === 'gate' && deliveryConfigured(env, tenantId) ? 'pending' : null;
  const undecided = "EXISTS (SELECT 1 FROM approvals WHERE tenant_id = ? AND id = ? AND status = 'pending')";

  // A decision is a lightweight evaluation. It never overwrites an owner's fuller evaluation.
  // The approval itself is updated last because the other writes depend on it still being pending.
  const saved = await env.DB.batch([
    env.DB.prepare(
      `UPDATE runs SET status = ?, finished_at = ?, verdict = COALESCE(verdict, ?) WHERE tenant_id = ? AND id = ? AND ${undecided}`,
    ).bind(runStatus, now, verdict, tenantId, approval.run_id, tenantId, approvalId),
    env.DB.prepare(
      `INSERT INTO evaluations (tenant_id, id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at)
       SELECT ?, ?, ?, ?, NULL, ?, ?, 'decision', 'owner', ?, ? WHERE ${undecided}
       ON CONFLICT(tenant_id, run_id) DO NOTHING`,
    ).bind(
      tenantId,
      newId('eval'),
      approval.run_id,
      approval.department_id,
      verdict,
      cleanNote,
      now,
      now,
      tenantId,
      approvalId,
    ),
    env.DB.prepare(
      "UPDATE approvals SET status = ?, decision_note = ?, decided_by = 'owner', decided_at = ?, delivery_status = ?, delivery_next_at = ? WHERE tenant_id = ? AND id = ? AND status = 'pending'",
    ).bind(decision, cleanNote, now, delivery, delivery && now, tenantId, approvalId),
  ]);
  if (!saved[2]!.meta.changes) throw new ApiError(409, 'This request has already been decided.');

  await audit(
    env,
    'owner',
    decision,
    'approval',
    approvalId,
    `${approval.title}${cleanNote ? ` — ${cleanNote}` : ''}`.slice(0, 420),
    tenantId,
  );
  // The decision is already saved; a failed delivery is retried by the scheduler.
  if (delivery)
    await deliverAction(env, approvalId, Date.now(), tenantId).catch((err) =>
      console.error('action delivery failed', approvalId, safeError(err)),
    );
  return { approvalId, runId: approval.run_id, status: runStatus, delivery };
}

/** Upsert the owner's evaluation for a finished run and sync denormalized fields. */
export async function evaluateRun(
  env: Env,
  runId: string,
  input: { score: number; verdict: Verdict; note?: string | null },
  tenantId: string,
): Promise<Evaluation | null> {
  const row = await env.DB.prepare('SELECT id, department_id, status FROM runs WHERE tenant_id = ? AND id = ?')
    .bind(tenantId, runId)
    .first<{ id: string; department_id: string; status: string }>();
  if (!row) throw new ApiError(404, 'Run not found.');
  if (row.status === 'queued' || row.status === 'running')
    throw new ApiError(409, 'Wait for the run to finish before evaluating it.');
  const score = Math.round(Number(input.score));
  if (!Number.isFinite(score) || score < 1 || score > 5)
    throw new ApiError(400, 'Score must be an integer from 1 to 5.');
  if (!['good', 'needs_work', 'bad'].includes(input.verdict))
    throw new ApiError(400, 'Verdict must be good, needs_work, or bad.');
  const note = input.note?.trim() ? input.note.trim().slice(0, 1000) : null;
  const now = nowIso();
  const existing = await env.DB.prepare('SELECT id FROM evaluations WHERE tenant_id = ? AND run_id = ?')
    .bind(tenantId, runId)
    .first<{ id: string }>();
  const id = existing?.id || newId('eval');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO evaluations (tenant_id, id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'owner', 'owner', ?, ?)
       ON CONFLICT(tenant_id, run_id) DO UPDATE SET score = excluded.score, verdict = excluded.verdict, note = excluded.note,
         source = 'owner', created_by = 'owner', updated_at = excluded.updated_at`,
    ).bind(tenantId, id, runId, row.department_id, score, input.verdict, note, now, now),
    env.DB.prepare('UPDATE runs SET evaluation_score = ?, verdict = ? WHERE tenant_id = ? AND id = ?').bind(
      score,
      input.verdict,
      tenantId,
      runId,
    ),
  ]);
  await audit(
    env,
    'owner',
    'evaluated',
    'run',
    runId,
    `${score}/5 — ${input.verdict}${note ? `: ${note}` : ''}`.slice(0, 360),
    tenantId,
  );
  return getEvaluation(env, runId, tenantId);
}

const PURGE_BATCH = 200;
const SECURITY_RETENTION_DAYS = 90;

/** Delete finished work older than the retention setting, a batch per tick. Open runs and undelivered actions are kept. */
export async function purgeOldData(env: Env, retentionDays: number, now: Date, tenantId: string): Promise<void> {
  await env.DB.prepare('DELETE FROM login_attempts WHERE tenant_id = ? AND reset_at <= ?')
    .bind(tenantId, now.toISOString())
    .run();
  // Security records hold redacted copies of refused content, so they expire even when everything else is kept.
  const securityCutoff = new Date(now.getTime() - (retentionDays || SECURITY_RETENTION_DAYS) * 86400_000).toISOString();
  await env.DB.batch(
    ['security_events', 'security_quarantine'].map((table) =>
      env.DB.prepare(
        `DELETE FROM ${table} WHERE tenant_id = ? AND id IN (
           SELECT id FROM ${table} WHERE tenant_id = ? AND created_at < ? ORDER BY created_at LIMIT ?)`,
      ).bind(tenantId, tenantId, securityCutoff, PURGE_BATCH),
    ),
  );
  if (retentionDays <= 0) return;
  const cutoff = new Date(now.getTime() - retentionDays * 86400_000).toISOString();
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM runs WHERE tenant_id = ? AND id IN (
         SELECT id FROM runs WHERE tenant_id = ? AND created_at < ? AND status IN ('completed', 'rejected', 'failed')
           AND NOT EXISTS (SELECT 1 FROM approvals WHERE tenant_id = runs.tenant_id AND run_id = runs.id AND delivery_status IN ('pending', 'failed'))
         ORDER BY created_at LIMIT ?)`,
    ).bind(tenantId, tenantId, cutoff, PURGE_BATCH),
    env.DB.prepare(
      'DELETE FROM signals WHERE tenant_id = ? AND id IN (SELECT id FROM signals WHERE tenant_id = ? AND created_at < ? ORDER BY created_at LIMIT ?)',
    ).bind(tenantId, tenantId, cutoff, PURGE_BATCH),
    env.DB.prepare(
      'DELETE FROM audit_log WHERE tenant_id = ? AND id IN (SELECT id FROM audit_log WHERE tenant_id = ? AND created_at < ? ORDER BY created_at LIMIT ?)',
    ).bind(tenantId, tenantId, cutoff, PURGE_BATCH),
  ]);
}

export interface SchedulerResult {
  skipped?: boolean;
  initialized: number;
  due: number;
  recovered: number;
  errors: number;
  runIds: string[];
}

/**
 * Cron entry point: recover stalled runs, retry action deliveries, send alerts, apply retention, initialize next_run_at for new schedules and
 * enqueue every schedule that is due (at most once per agent per tick; missed windows coalesce).
 * One agent's failure never blocks the others, and its window is retried on the next tick.
 */
export async function runScheduler(env: Env, now: Date = new Date(), tenantId: string): Promise<SchedulerResult> {
  const result: SchedulerResult = { initialized: 0, due: 0, recovered: 0, errors: 0, runIds: [] };
  try {
    result.recovered = (await recoverStaleRuns(env, now, tenantId)).length;
  } catch (err) {
    console.error('stale run recovery failed', safeError(err));
    result.errors++;
  }

  const settings = await getSettings(env, tenantId);
  for (const upkeep of [
    () => deliverDueActions(env, now, tenantId),
    () => sendAlerts(env, now, tenantId),
    () => purgeOldData(env, settings.retention_days, now, tenantId),
  ]) {
    try {
      await upkeep();
    } catch (err) {
      console.error('scheduler upkeep failed', safeError(err));
      result.errors++;
    }
  }
  if (!settings.schedule_enabled) return { ...result, skipped: true };

  const { results } = await env.DB.prepare(
    "SELECT * FROM agents WHERE tenant_id = ? AND enabled = 1 AND schedule_cron IS NOT NULL AND schedule_cron != '' ORDER BY department_id, sort_order",
  )
    .bind(tenantId)
    .all<AgentRow>();

  for (const row of results) {
    const id = row.id;
    try {
      const next = row.next_run_at ? String(row.next_run_at) : null;
      if (next && new Date(next).getTime() > now.getTime()) continue;
      const upcoming = nextCronRun(String(row.schedule_cron), String(row.schedule_tz || 'UTC'), now);
      if (!next) {
        if (!upcoming) continue;
        await env.DB.prepare('UPDATE agents SET next_run_at = ? WHERE tenant_id = ? AND id = ? AND next_run_at IS NULL')
          .bind(upcoming, tenantId, id)
          .run();
        result.initialized++;
        continue;
      }
      // One transaction, so a window is either enqueued and advanced or left due.
      // The condition stops an overlapping tick from enqueuing the same window twice.
      const runId = newId('run');
      const saved = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO runs (tenant_id, id, agent_id, department_id, trigger, status, scheduled_for, trigger_ref, created_at)
           SELECT ?, ?, id, department_id, 'schedule', 'queued', ?, ?, ? FROM agents WHERE tenant_id = ? AND id = ? AND enabled = 1 AND next_run_at = ?`,
        ).bind(tenantId, runId, next, `schedule:${id}:${next}`, nowIso(), tenantId, id, next),
        env.DB.prepare('UPDATE agents SET next_run_at = ? WHERE tenant_id = ? AND id = ? AND next_run_at = ?').bind(
          upcoming,
          tenantId,
          id,
          next,
        ),
      ]);
      if (!saved[0]!.meta.changes) continue;
      result.runIds.push(runId);
      result.due++;
      await audit(env, 'scheduler', 'schedule.enqueued', 'agent', id, `Scheduled window ${next}`, tenantId);
      await dispatchRuns(env, [runId], tenantId);
    } catch (err) {
      console.error('schedule failed', id, safeError(err));
      result.errors++;
    }
  }

  if (result.initialized)
    await audit(
      env,
      'scheduler',
      'schedule.initialized',
      'workspace',
      null,
      `Set next run for ${result.initialized} agent${result.initialized === 1 ? '' : 's'}`,
      tenantId,
    );
  return result;
}

/** Cron fan-out: each active tenant runs with its own trusted tenant context. */
export async function runSchedulerAllTenants(env: Env, now: Date = new Date()): Promise<SchedulerResult> {
  const { results } = await env.DB.prepare("SELECT id FROM tenants WHERE status = 'active'").all<{ id: string }>();
  const total: SchedulerResult = { initialized: 0, due: 0, recovered: 0, errors: 0, runIds: [] };
  for (const tenant of results) {
    try {
      const result = await runScheduler(env, now, tenant.id);
      total.initialized += result.initialized;
      total.due += result.due;
      total.recovered += result.recovered;
      total.errors += result.errors;
      total.runIds.push(...result.runIds);
    } catch (err) {
      console.error('tenant scheduler failed', tenant.id, safeError(err));
      total.errors++;
    }
  }
  return total;
}

export interface SignalInput {
  type: string;
  title: string;
  body?: string;
  subject?: string | null;
  source?: string;
  payload?: Record<string, unknown>;
  /** A sender's own id for this event. Repeats return the first result instead of starting new runs. */
  idempotencyKey?: string | null;
  /** Keeps one sender's ids apart from another's. */
  keyScope?: string;
}

export const SIGNALS_PER_MINUTE = 60;
const REFUSALS_PER_MINUTE = 20;
const IMPORT_SOURCE = 'import';
const MAX_PAYLOAD_CHARS = 16_000;

export interface SignalResult {
  signalId: string;
  runIds: string[];
  duplicate: boolean;
}

async function findSignal(env: Env, idempotencyKey: string, tenantId: string): Promise<SignalResult | null> {
  const row = await env.DB.prepare('SELECT id FROM signals WHERE tenant_id = ? AND idempotency_key = ?')
    .bind(tenantId, idempotencyKey)
    .first<{ id: string }>();
  if (!row) return null;
  const { results } = await env.DB.prepare('SELECT id FROM runs WHERE tenant_id = ? AND trigger_ref = ?')
    .bind(tenantId, `signal:${row.id}`)
    .all<{ id: string }>();
  return { signalId: row.id, runIds: results.map((r) => r.id), duplicate: true };
}

/** Record an inbound signal (ticket, question, lead, charge) and trigger matching agents. */
export async function ingestSignal(env: Env, input: SignalInput, tenantId: string): Promise<SignalResult> {
  const type = input.type.trim();
  if (!SIGNAL_TYPES.includes(type as SignalType))
    throw new ApiError(400, `Unsupported signal type. Use one of: ${SIGNAL_TYPES.join(', ')}.`);
  const title = input.title.trim().slice(0, 240);
  if (!title) throw new ApiError(400, 'A signal needs a title.');
  const payload = JSON.stringify(input.payload || {});
  if (payload.length > MAX_PAYLOAD_CHARS)
    throw new ApiError(413, `payload must be under ${MAX_PAYLOAD_CHARS.toLocaleString('en-US')} characters.`);
  const sent = input.idempotencyKey?.trim() || null;
  if (sent && sent.length > 200) throw new ApiError(400, 'The idempotency key must be under 200 characters.');
  const key = sent && input.keyScope ? `${input.keyScope}:${sent}` : sent;
  if (key) {
    const existing = await findSignal(env, key, tenantId);
    if (existing) return existing;
  }

  const body = (input.body || '').trim().slice(0, 4000);
  const subject = input.subject?.trim().slice(0, 160) || null;
  const signalId = newId('sig');
  const now = nowIso();
  const raw = `${subject ? `${subject}: ` : ''}${title}${body ? ` — ${body}` : ''}`;
  // Only a connected tool's name is server-assigned; any other label is the caller's claim.
  const sender = redactSecrets((input.source || 'api').slice(0, 40));
  const origin = input.keyScope ? sender : 'api';
  const refused = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM security_events WHERE tenant_id = ? AND stage = 'ingest' AND source = ?
       AND decision NOT IN ('ALLOW', 'ALLOW_WITH_REDACTION') AND created_at > ?`,
  )
    .bind(tenantId, origin, new Date(Date.now() - 60_000).toISOString())
    .first<{ n: number }>();
  if (Number(refused?.n) >= REFUSALS_PER_MINUTE)
    throw new ApiError(429, 'Too much refused content. Try again in a minute.');
  // The text and the free-form payload are judged separately; either can refuse the signal.
  const inspect = async (kind: string, content: string) => {
    const result = await evaluateGateway(env, {
      tenantId,
      source: origin,
      kind,
      stage: 'ingest',
      trust: 'untrusted',
      content,
    });
    if (isBlockedDecision(result.decision)) throw new SecurityBlockedError(result);
    return result;
  };
  const gate = await inspect('signal', raw);
  if (payload !== '{}') await inspect('signal_payload', payload);
  const text = redactSecrets(raw);
  const { results } = await env.DB.prepare(
    'SELECT id, department_id, event_types FROM agents WHERE tenant_id = ? AND enabled = 1 ORDER BY department_id, sort_order',
  )
    .bind(tenantId)
    .all<{ id: string; department_id: string; event_types: string }>();
  const runs = results
    .filter((agent) => parseJson<string[]>(agent.event_types, []).includes(type))
    .map((agent) => ({ id: newId('run'), agent }));

  // One transaction: a sender that retries finds either everything or nothing, and a burst cannot pass the limit.
  const saved = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO signals (tenant_id, id, type, source, subject, title, body, payload, idempotency_key, created_at,
         security_classification, security_decision, security_risk_score, correlation_id)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (SELECT COUNT(*) FROM signals WHERE tenant_id = ? AND created_at > ? AND source != '${IMPORT_SOURCE}') < ?
         ON CONFLICT DO NOTHING`,
    ).bind(
      tenantId,
      signalId,
      type,
      // Imported rows do not count toward the limit, so a sender may not claim to be an import.
      input.source === IMPORT_SOURCE ? 'api' : sender,
      subject && redactSecrets(subject),
      redactSecrets(title),
      redactSecrets(body),
      // Redaction can cut into JSON; a payload that no longer parses is not kept.
      parseJson(redactSecrets(payload), null) ? redactSecrets(payload) : '{}',
      key,
      now,
      gate.classification,
      gate.decision,
      gate.riskScore,
      gate.correlationId,
      tenantId,
      new Date(Date.now() - 60_000).toISOString(),
      SIGNALS_PER_MINUTE,
    ),
    ...runs.map(({ id, agent }) =>
      env.DB.prepare(
        `INSERT INTO runs (tenant_id, id, agent_id, department_id, trigger, status, input, trigger_ref, created_at,
           correlation_id, security_classification, security_decision, security_risk_score)
         SELECT ?, ?, ?, ?, 'event', 'queued', ?, ?, ?, ?, ?, ?, ?
         WHERE EXISTS (SELECT 1 FROM signals WHERE tenant_id = ? AND id = ?)`,
      ).bind(
        tenantId,
        id,
        agent.id,
        agent.department_id,
        text,
        `signal:${signalId}`,
        now,
        gate.correlationId,
        gate.classification,
        gate.decision,
        gate.riskScore,
        tenantId,
        signalId,
      ),
    ),
  ]);
  if (!saved[0]!.meta.changes) {
    const existing = key ? await findSignal(env, key, tenantId) : null;
    if (existing) return existing;
    throw new ApiError(429, `Too many signals. The limit is ${SIGNALS_PER_MINUTE} per minute.`);
  }

  const runIds = runs.map((r) => r.id);
  await audit(
    env,
    'signal',
    'signal.received',
    'signal',
    signalId,
    `${type}: ${redactSecrets(title)}`.slice(0, 320),
    tenantId,
  );
  await dispatchRuns(env, runIds, tenantId);
  return { signalId, runIds, duplicate: false };
}

/** Remove everything loaded by seeds/demo.sql. Deleting runs cascades to approvals, artifacts, and evaluations. */
export async function importSignals(
  env: Env,
  type: string,
  items: ImportItem[],
  tenantId: string,
): Promise<{ imported: number; duplicates: number }> {
  const now = Date.now();
  const statements = await Promise.all(
    items.map(async (item, i) => {
      const fingerprint = JSON.stringify([type, item.subject, item.title, item.body, item.n]);
      const gate = await evaluateGateway(env, {
        tenantId,
        source: IMPORT_SOURCE,
        kind: 'imported_signal',
        stage: 'ingest',
        trust: 'untrusted',
        content: `${item.subject ? `${item.subject}: ` : ''}${item.title}${item.body ? ` — ${item.body}` : ''}`,
      });
      if (isBlockedDecision(gate.decision)) throw new SecurityBlockedError(gate);
      return env.DB.prepare(
        `INSERT INTO signals (tenant_id, id, type, source, subject, title, body, idempotency_key, created_at,
           security_classification, security_decision, security_risk_score, correlation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT(tenant_id, idempotency_key) DO NOTHING`,
      ).bind(
        tenantId,
        newId('sig'),
        type,
        IMPORT_SOURCE,
        item.subject && redactSecrets(item.subject),
        redactSecrets(item.title),
        redactSecrets(item.body),
        `${IMPORT_SOURCE}:${await sha256(fingerprint)}`,
        // A millisecond apart, so that the last row counts as the newest.
        new Date(now - (items.length - 1 - i)).toISOString(),
        gate.classification,
        gate.decision,
        gate.riskScore,
        gate.correlationId,
      );
    }),
  );
  const saved = await env.DB.batch(statements);
  const imported = saved.filter((r) => r.meta.changes).length;
  if (imported) await audit(env, 'owner', 'signals.imported', 'signal', null, `${imported} × ${type}`, tenantId);
  return { imported, duplicates: items.length - imported };
}

export async function clearDemoData(env: Env, tenantId: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare("DELETE FROM runs WHERE tenant_id = ? AND trigger = 'seed'").bind(tenantId),
    env.DB.prepare(
      'UPDATE agents SET last_run_at = (SELECT MAX(finished_at) FROM runs WHERE runs.tenant_id = agents.tenant_id AND runs.agent_id = agents.id) WHERE tenant_id = ?',
    ).bind(tenantId),
    env.DB.prepare("DELETE FROM signals WHERE tenant_id = ? AND id LIKE 'sig-seed-%'").bind(tenantId),
    env.DB.prepare(
      "DELETE FROM audit_log WHERE tenant_id = ? AND (action = 'seeded' OR entity_id LIKE '%-seed-%' OR detail IN ('Scheduler armed for 14 recurring agents', 'Set the next run for 16 demo agents'))",
    ).bind(tenantId),
    env.DB.prepare(
      "UPDATE settings SET value = 'My Company' WHERE tenant_id = ? AND key = 'org_name' AND value = 'Fieldnote'",
    ).bind(tenantId),
    env.DB.prepare(
      "UPDATE settings SET value = 'Owner' WHERE tenant_id = ? AND key = 'owner_name' AND value = 'Alex'",
    ).bind(tenantId),
    env.DB.prepare(
      "INSERT INTO settings (tenant_id, key, value) VALUES (?, 'demo_mode', '0') ON CONFLICT(tenant_id, key) DO UPDATE SET value = '0'",
    ).bind(tenantId),
  ]);
  await audit(env, 'owner', 'demo.cleared', 'workspace', null, 'Removed the demo data', tenantId);
}
