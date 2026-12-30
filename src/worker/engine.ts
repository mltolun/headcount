import { profileOf } from '@shared/agents';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { ImportItem } from '@shared/csv';
import { mask } from '@shared/mask';
import type { Evaluation, Run, RunTrigger, SecurityMetadata, Settings, Verdict } from '@shared/types';
import { nextCronRun } from './cron';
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
  settingStatement,
} from './lib';
import { MAX_TOKENS, callLlm } from './llm';
import { queueNextFeedbackReview, recoverStaleFeedbackReviews } from './improvements';
import { caseTriggerRef, scheduleWindow } from './product-schedules';
import { checkProposals, closeProductRun, decisionStatements, productContext, proposalStatements } from './products';
import { getAgent, getApproval, getDepartment, getEvaluation, getRun, type AgentRow } from './repo';
import { evaluateGateway, isBlockedDecision, SecurityBlockedError } from './security/gateway';
import { redactSecrets, redactSensitive } from './security/redact';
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

/** Marks a run the owner started to see an agent work before switching it on. */
export const TEST_RUN = 'test';

export async function createRun(
  env: Env,
  params: CreateRunInput,
): Promise<{ id: string; agent_id: string; department_id: string; status: 'queued' }> {
  const agent = await getAgent(env, params.agentId);
  if (!agent) throw new ApiError(404, 'Agent not found.');
  if (!profileOf(agent)) throw new ApiError(409, `${agent.name} is no longer part of Headcount.`);
  if (!agent.added) throw new ApiError(409, `Add ${agent.name} to your team before running it.`);
  if (!agent.enabled && params.triggerRef !== TEST_RUN)
    throw new ApiError(409, `${agent.name} is paused. Enable it before running.`);
  const id = params.runId || newId('run');
  let input: string | null = null;
  let security: { classification: string; decision: string; riskScore: number; correlationId: string } | null = null;
  if (params.input?.trim()) {
    const content = params.input.trim().slice(0, 8000);
    const checked = await evaluateGateway(env, {
      source: 'manual',
      kind: 'run_input',
      stage: 'ingest',
      trust: 'untrusted',
      content,
    });
    if (isBlockedDecision(checked.decision)) throw new SecurityBlockedError(checked);
    input = redactSecrets(content);
    security = checked;
  }
  await env.DB.prepare(
    `INSERT INTO runs (id, agent_id, department_id, trigger, status, input, scheduled_for, trigger_ref, created_at,
       correlation_id, security_classification, security_decision, security_risk_score)
     VALUES (?, ?, ?, ?, 'queued', ?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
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
export async function dispatchRuns(env: Env, runIds: string[]): Promise<void> {
  if (!runIds.length) return;
  if (env.RUN_QUEUE) {
    try {
      for (const runId of runIds) await env.RUN_QUEUE.send({ type: 'run', runId });
      return;
    } catch (err) {
      console.error('queue send failed; executing inline', err);
    }
  }
  await Promise.allSettled(runIds.map((id) => executeRun(env, id)));
}

/** One first try plus three retries, matching max_retries in wrangler.jsonc. */
export const MAX_ATTEMPTS = 4;
/** Longer than any provider timeout plus the full queue retry backoff. */
const STALE_AFTER_MS = 10 * 60 * 1000;
const RECOVERY_BATCH = 50;

async function markFailed(env: Env, runId: string, attempt: number, startedAt: number, message: string): Promise<void> {
  const safeMessage = redactSensitive(message).content.slice(0, 600);
  const updated = await env.DB.prepare(
    `UPDATE runs SET status = 'failed', summary = ?, error = ?, finished_at = ?, latency_ms = ? WHERE id = ? AND status = 'running' AND attempts = ?`,
  )
    .bind(
      'Run failed before finishing. See the error for details.',
      safeMessage,
      nowIso(),
      Date.now() - startedAt,
      runId,
      attempt,
    )
    .run();
  if (!updated.meta.changes) return;
  await closeProductRun(env, runId, 'failed', safeMessage);
  await audit(env, 'system', 'run.failed', 'run', runId, safeMessage.slice(0, 300));
}

/**
 * Execute a queued run end-to-end. Safe to call twice; only queued runs are processed.
 * Throws after returning the run to the queue when a retry may help.
 */
export async function executeRun(env: Env, runId: string): Promise<void> {
  const run = await getRun(env, runId);
  if (!run || run.status !== 'queued') return;

  const startedAt = Date.now();
  const claim = await env.DB.prepare(
    "UPDATE runs SET status = 'running', started_at = ?, attempts = attempts + 1 WHERE id = ? AND status = 'queued' RETURNING attempts",
  )
    .bind(nowIso(), runId)
    .first<{ attempts: number }>();
  if (!claim) return;
  const attempt = claim.attempts;

  try {
    await performRun(env, run, attempt, startedAt);
  } catch (err) {
    console.error('run execution failed', runId, `attempt ${attempt}`, safeError(err));
    if (err instanceof SecurityBlockedError) {
      await env.DB.prepare(
        `UPDATE runs SET security_classification = ?, security_decision = ?, security_risk_score = ?, correlation_id = ?
         WHERE id = ?`,
      )
        .bind(err.classification, err.decision, err.riskScore, err.correlationId, runId)
        .run();
    }
    if (err instanceof PermanentError || attempt >= MAX_ATTEMPTS) {
      await markFailed(env, runId, attempt, startedAt, errorMessage(err));
      return;
    }
    const requeued = await env.DB.prepare(
      "UPDATE runs SET status = 'queued', error = ?, dispatched_at = ? WHERE id = ? AND status = 'running' AND attempts = ?",
    )
      .bind(safeError(err), nowIso(), runId, attempt)
      .run();
    if (requeued.meta.changes) throw err;
  }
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
): Promise<{ month_spend_usd: number; live_calls_today: number }> {
  const [runs, reviews] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS spend, COALESCE(SUM(CASE WHEN started_at >= ? THEN attempts END), 0) AS calls
       FROM runs WHERE provider IN ('workers_ai', 'openai_compatible') AND created_at >= ?`,
    )
      .bind(dayStartIso(now), monthStartIso(now))
      .first<{ spend: number; calls: number }>(),
    env.DB.prepare(
      `SELECT COALESCE(SUM(cost_usd), 0) AS spend,
              COALESCE(SUM(CASE WHEN started_at >= ? THEN 1 ELSE 0 END), 0) AS calls
       FROM agent_feedback_reviews
       WHERE provider IN ('workers_ai', 'openai_compatible') AND created_at >= ?`,
    )
      .bind(dayStartIso(now), monthStartIso(now))
      .first<{ spend: number; calls: number }>(),
  ]);
  return {
    month_spend_usd: Number(runs?.spend ?? 0) + Number(reviews?.spend ?? 0),
    live_calls_today: Number(runs?.calls ?? 0) + Number(reviews?.calls ?? 0),
  };
}

/** Set aside for each call in progress, until its real cost is known. */
const RESERVED_TOKENS_IN = 12_000;

/** What a run is shown of the workspace, in signals and in characters. */
const RECENT_SIGNALS = 8;
const WEEK_SIGNALS = 100;
const WEEK_CHARS = 20_000;

/**
 * Claim room for one paid call, or stop. The check and the claim are one statement, so runs that start together
 * cannot pass a limit together. Failed and cancelled attempts still count.
 */
async function reserveLiveCall(env: Env, settings: Settings, runId: string): Promise<void> {
  const reserve = (RESERVED_TOKENS_IN * settings.price_in_usd + MAX_TOKENS * settings.price_out_usd) / 1_000_000;
  const now = new Date();
  const live = "provider IN ('workers_ai', 'openai_compatible')";
  const claimed = await env.DB.prepare(
    `UPDATE runs SET provider = ?1, model = ?2 WHERE id = ?3
       AND (SELECT COALESCE(SUM(attempts), 0) FROM runs WHERE ${live} AND started_at >= ?4 AND id != ?3) + attempts <= ?5
       AND (SELECT COALESCE(SUM(cost_usd), 0) FROM runs WHERE ${live} AND created_at >= ?6)
         + ?7 * (1 + (SELECT COUNT(*) FROM runs WHERE ${live} AND status = 'running' AND id != ?3)) <= ?8`,
  )
    .bind(
      settings.provider,
      settings.model,
      runId,
      dayStartIso(now),
      settings.daily_run_limit,
      monthStartIso(now),
      reserve,
      settings.monthly_budget_usd,
    )
    .run();
  if (claimed.meta.changes) return;
  const usage = await liveUsage(env, now);
  if (usage.live_calls_today >= settings.daily_run_limit) {
    throw new PermanentError(
      `The daily limit of ${settings.daily_run_limit} live runs is reached. Raise it in Settings or wait until midnight UTC.`,
    );
  }
  throw new PermanentError(
    `The monthly budget of $${settings.monthly_budget_usd} has no room for another run. Raise it in Settings or wait for next month.`,
  );
}

async function performRun(env: Env, run: Run, attempt: number, startedAt: number): Promise<void> {
  const agent = await getAgent(env, run.agent_id);
  const dept = await getDepartment(env, run.department_id);
  if (!agent || !dept) throw new PermanentError('Agent or department no longer exists.');
  const settings = await getSettings(env);
  const live = settings.provider !== 'simulation';

  let result;
  let security: SecurityMetadata | null = run.security ?? null;
  let readOutsideText = false;
  let warning = '';
  const product = await productContext(env, run.trigger_ref, run.agent_id);
  // An event-triggered answer uses the event; a scheduled output reads the agent's normal recent signals.
  const readsSignals = product?.origin !== 'event';
  let proposed: { name: string; params: unknown }[];
  if (!live) {
    const sample = await simulateAgent({ env, agent, dept, run, customInput: run.input || undefined });
    result = sample;
    // A sample reply, so the owner can try the whole loop without a model.
    proposed = (product?.operations ?? []).map((o) => ({ name: o.name, params: { text: sample.artifacts[0]?.body } }));
  } else {
    const profile = profileOf(agent);
    const { results: sigRows } = await env.DB.prepare(
      `SELECT type, subject, title, body, COUNT(*) OVER () AS total FROM signals
       WHERE COALESCE(kind, type) IN (SELECT value FROM json_each(?)) AND created_at >= ?
       ORDER BY created_at DESC LIMIT ?`,
    )
      .bind(
        // An answer to one event is written without seeing what others wrote; scheduled outputs read the workspace.
        JSON.stringify(readsSignals ? (profile?.reads ?? []) : []),
        profile?.week ? new Date(Date.now() - 7 * 86_400_000).toISOString() : '',
        profile?.week ? WEEK_SIGNALS : RECENT_SIGNALS,
      )
      .all<{ type: string; subject: string | null; title: string; body: string; total: number }>();
    const lines: string[] = [];
    let room = WEEK_CHARS;
    for (const s of sigRows) {
      const line = `- [${s.type}] ${s.subject ? `${s.subject}: ` : ''}${s.title}${s.body ? ` — ${s.body}` : ''}`.slice(
        0,
        700,
      );
      room -= line.length;
      if (room < 0) break;
      lines.push(line);
    }
    // Without this the model would count what it was shown as the whole week.
    const shown = profile?.week && sigRows.length ? { count: lines.length, total: sigRows[0]!.total } : null;
    await reserveLiveCall(env, settings, run.id);
    const llmResult = await callLlm({
      env,
      settings,
      agent,
      dept,
      run,
      input: run.input || '',
      signalLines: lines,
      week: shown,
      product,
      correlationId: run.security?.correlation_id ?? undefined,
      onUsage: async (usage) => {
        await env.DB.prepare(
          'UPDATE runs SET tokens_in = tokens_in + ?, tokens_out = tokens_out + ?, cost_usd = cost_usd + ? WHERE id = ?',
        )
          .bind(usage.tokens_in, usage.tokens_out, usage.cost_usd, run.id)
          .run();
      },
    });
    result = llmResult;
    proposed = llmResult.operations;
    ({ readOutsideText, warning, security } = llmResult);
  }

  const finishedIso = nowIso();
  const { accepted, refused } = product ? checkProposals(product.operations, proposed) : { accepted: [], refused: 0 };
  // Only a live answer can be wrong about what it may ask for.
  if (live && refused) warning += ' An action it proposed did not match what the product declared, so it was left out.';
  const paramStrings = (value: unknown, out: string[] = []): string[] => {
    if (typeof value === 'string') out.push(value);
    else if (Array.isArray(value)) for (const item of value) paramStrings(item, out);
    else if (value && typeof value === 'object')
      for (const item of Object.values(value as Record<string, unknown>)) paramStrings(item, out);
    return out;
  };
  const proposedText = accepted.map((a) => ({
    kind: 'proposal',
    title: a.operation.name,
    body: paramStrings(a.params).join('\n'),
  }));
  const { gate, forceReview } = resolveGate(
    agent,
    dept,
    run.input,
    // Figures in what would be sent are checked like the rest of the work.
    { ...result, artifacts: [...result.artifacts, ...proposedText] },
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
  if (run.trigger_ref === TEST_RUN) {
    // The owner is reading it in the setup steps, and a test must never lead to an action.
    approval = null;
  } else if (product) {
    // Every operation needs the owner, and the product hears the decision even when nothing was proposed.
    const names = accepted.map((a) => a.operation.name).join(', ');
    const asked = gate?.source === 'agent';
    const note = names ? '' : ' No action was proposed, so approving sends nothing.';
    approval = {
      id: newId('apr'),
      kind: 'gate',
      title: (asked ? gate.title : `Review ${agent.name}: ${names || 'no action proposed'}`).slice(0, 240),
      description: `${(asked ? gate.description : result.summary).slice(0, 1100 - warning.length)}${note}${warning}`,
      action_type: asked ? gate.type : 'operation',
      amount_cents: gate?.amount_cents ?? null,
      currency: gate?.currency ?? null,
    };
  } else if (gate) {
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
  const owned = "EXISTS (SELECT 1 FROM runs WHERE id = ? AND status = 'running' AND attempts = ?)";
  const statements = (result.artifacts || []).map((a) =>
    env.DB.prepare(
      `INSERT INTO artifacts (id, run_id, agent_id, department_id, kind, title, body, meta, created_at) SELECT ?, ?, ?, ?, ?, ?, ?, ?, ? WHERE ${owned}`,
    ).bind(
      newId('art'),
      run.id,
      agent.id,
      dept.id,
      a.kind || 'note',
      a.title || 'Output',
      a.body || '',
      JSON.stringify(a.meta || {}),
      finishedIso,
      run.id,
      attempt,
    ),
  );
  if (approval) {
    statements.push(
      env.DB.prepare(
        `INSERT INTO approvals (id, run_id, department_id, agent_id, kind, title, description, action_type, amount_cents, currency, status, created_at)
         SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ? WHERE ${owned}`,
      ).bind(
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
        run.id,
        attempt,
      ),
    );
    if (product) statements.push(...proposalStatements(env, approval.id, product, accepted));
  }
  statements.push(
    env.DB.prepare(`UPDATE agents SET last_run_at = ? WHERE id = ? AND ${owned}`).bind(
      finishedIso,
      agent.id,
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
       WHERE id = ? AND status = 'running' AND attempts = ?`,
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
    );
  } else {
    await audit(
      env,
      'system',
      'run.completed',
      'run',
      run.id,
      `${dept.name} / ${agent.name}: ${result.summary}`.slice(0, 320),
    );
  }
}

/** Stop a run that has not finished. A late result from an in-flight attempt is discarded. */
export async function cancelRun(env: Env, runId: string): Promise<void> {
  const updated = await env.DB.prepare(
    "UPDATE runs SET status = 'failed', summary = 'Cancelled before finishing.', error = NULL, cancelled_at = ?1, finished_at = ?1 WHERE id = ?2 AND status IN ('queued', 'running')",
  )
    .bind(nowIso(), runId)
    .run();
  if (!updated.meta.changes) {
    const exists = await env.DB.prepare('SELECT 1 FROM runs WHERE id = ?').bind(runId).first();
    throw exists
      ? new ApiError(409, 'Only queued or running runs can be cancelled.')
      : new ApiError(404, 'Run not found.');
  }
  await closeProductRun(env, runId, 'cancelled', 'Cancelled before an action could be proposed.');
  await audit(env, 'owner', 'run.cancelled', 'run', runId, 'Cancelled before finishing');
}

/** Re-dispatch runs whose queue message or execution was lost; fail those out of attempts. */
export async function recoverStaleRuns(env: Env, now: Date = new Date()): Promise<string[]> {
  const cutoff = new Date(now.getTime() - STALE_AFTER_MS).toISOString();
  const { results: exhausted } = await env.DB.prepare(
    `UPDATE runs SET status = 'failed', summary = 'Run failed before finishing. See the error for details.',
       error = 'The run was interrupted repeatedly and has no attempts left.', finished_at = ?
     WHERE status = 'running' AND started_at < ? AND attempts >= ? RETURNING id`,
  )
    .bind(now.toISOString(), cutoff, MAX_ATTEMPTS)
    .all<{ id: string }>();
  for (const { id } of exhausted) {
    await closeProductRun(env, id, 'failed', 'The run was interrupted repeatedly and has no attempts left.');
    await audit(env, 'system', 'run.failed', 'run', id, 'Interrupted repeatedly; no attempts left');
  }

  const { results } = await env.DB.prepare(
    `UPDATE runs SET status = 'queued', dispatched_at = ? WHERE id IN (
       SELECT id FROM runs
       WHERE (status = 'running' AND started_at < ?) OR (status = 'queued' AND COALESCE(dispatched_at, created_at) < ?)
       ORDER BY created_at LIMIT ?
     ) RETURNING id`,
  )
    .bind(now.toISOString(), cutoff, cutoff, RECOVERY_BATCH)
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
    );
    await dispatchRuns(env, ids);
  }
  return ids;
}

/** Approve or reject a pending gate or spot check. Only the first decision wins. */
export async function decideApproval(
  env: Env,
  approvalId: string,
  decision: 'approved' | 'rejected',
  note?: string | null,
  edits: { id: string; params: unknown }[] = [],
): Promise<{ approvalId: string; runId: string; status: string }> {
  const approval = await getApproval(env, approvalId);
  if (!approval) throw new ApiError(404, 'Approval not found.');
  if (approval.status !== 'pending') throw new ApiError(409, 'This request has already been decided.');

  const now = nowIso();
  const cleanNote = note?.trim() ? note.trim().slice(0, 600) : null;
  const runStatus = decision === 'approved' ? 'completed' : 'rejected';
  const verdict: Verdict = decision === 'approved' ? 'good' : 'needs_work';
  const product = await decisionStatements(env, approvalId, decision, edits);
  const undecided = "EXISTS (SELECT 1 FROM approvals WHERE id = ? AND status = 'pending')";

  // A decision is a lightweight evaluation. It never overwrites an owner's fuller evaluation.
  // The approval itself is updated last because the other writes depend on it still being pending.
  const saved = await env.DB.batch([
    ...product.statements,
    env.DB.prepare(
      `UPDATE runs SET status = ?, finished_at = ?, verdict = COALESCE(verdict, ?) WHERE id = ? AND ${undecided}`,
    ).bind(runStatus, now, verdict, approval.run_id, approvalId),
    env.DB.prepare(
      `INSERT INTO evaluations (id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at)
       SELECT ?, ?, ?, NULL, ?, ?, 'decision', 'owner', ?, ? WHERE ${undecided}
       ON CONFLICT(run_id) DO NOTHING`,
    ).bind(newId('eval'), approval.run_id, approval.department_id, verdict, cleanNote, now, now, approvalId),
    env.DB.prepare(
      "UPDATE approvals SET status = ?, decision_note = ?, decided_by = 'owner', decided_at = ? WHERE id = ? AND status = 'pending'",
    ).bind(decision, cleanNote, now, approvalId),
  ]);
  if (!saved.at(-1)!.meta.changes) throw new ApiError(409, 'This request has already been decided.');

  await audit(
    env,
    'owner',
    decision,
    'approval',
    approvalId,
    `${approval.title}${cleanNote ? ` — ${cleanNote}` : ''}`.slice(0, 420),
  );
  return { approvalId, runId: approval.run_id, status: runStatus };
}

/** Upsert the owner's evaluation for a finished run and sync denormalized fields. */
export async function evaluateRun(
  env: Env,
  runId: string,
  input: { score: number; verdict: Verdict; note?: string | null },
): Promise<Evaluation | null> {
  const row = await env.DB.prepare('SELECT id, department_id, status FROM runs WHERE id = ?')
    .bind(runId)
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
  const existing = await env.DB.prepare('SELECT id FROM evaluations WHERE run_id = ?')
    .bind(runId)
    .first<{ id: string }>();
  const id = existing?.id || newId('eval');
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO evaluations (id, run_id, department_id, score, verdict, note, source, created_by, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, 'owner', 'owner', ?, ?)
       ON CONFLICT(run_id) DO UPDATE SET score = excluded.score, verdict = excluded.verdict, note = excluded.note,
         source = 'owner', created_by = 'owner', updated_at = excluded.updated_at`,
    ).bind(id, runId, row.department_id, score, input.verdict, note, now, now),
    env.DB.prepare('UPDATE runs SET evaluation_score = ?, verdict = ? WHERE id = ?').bind(score, input.verdict, runId),
  ]);
  await audit(
    env,
    'owner',
    'evaluated',
    'run',
    runId,
    `${score}/5 — ${input.verdict}${note ? `: ${note}` : ''}`.slice(0, 360),
  );
  return getEvaluation(env, runId);
}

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

export interface SchedulerResult {
  skipped?: boolean;
  initialized: number;
  due: number;
  recovered: number;
  errors: number;
  runIds: string[];
}

/**
 * Cron entry point: recover stalled runs, apply retention, initialize next_run_at for new schedules and
 * enqueue every schedule that is due (at most once per agent per tick; missed windows coalesce).
 * One agent's failure never blocks the others, and its window is retried on the next tick.
 */
export async function runScheduler(env: Env, now: Date = new Date()): Promise<SchedulerResult> {
  const result: SchedulerResult = { initialized: 0, due: 0, recovered: 0, errors: 0, runIds: [] };
  try {
    result.recovered = (await recoverStaleRuns(env, now)).length;
  } catch (err) {
    console.error('stale run recovery failed', safeError(err));
    result.errors++;
  }

  const settings = await getSettings(env);
  for (const upkeep of [() => purgeOldData(env, settings.retention_days, now)]) {
    try {
      await upkeep();
    } catch (err) {
      console.error('scheduler upkeep failed', safeError(err));
      result.errors++;
    }
  }
  // Feedback reviews are independent of agent schedules; recover stuck ones and queue the next even when paused.
  try {
    await recoverStaleFeedbackReviews(env, now);
  } catch (err) {
    console.error('feedback recovery failed', safeError(err));
    result.errors++;
  }
  try {
    await queueNextFeedbackReview(env, now);
  } catch (err) {
    console.error('feedback review scheduling failed', safeError(err));
    result.errors++;
  }
  if (!settings.schedule_enabled) return { ...result, skipped: true };

  const { results } = await env.DB.prepare(
    "SELECT * FROM agents WHERE enabled = 1 AND schedule_cron IS NOT NULL AND schedule_cron != '' ORDER BY department_id, sort_order",
  ).all<AgentRow>();

  for (const row of results) {
    const id = row.id;
    try {
      const next = row.next_run_at ? String(row.next_run_at) : null;
      if (next && new Date(next).getTime() > now.getTime()) continue;
      const upcoming = nextCronRun(String(row.schedule_cron), String(row.schedule_tz || 'UTC'), now);
      if (!next) {
        if (!upcoming) continue;
        await env.DB.prepare('UPDATE agents SET next_run_at = ? WHERE id = ? AND next_run_at IS NULL')
          .bind(upcoming, id)
          .run();
        result.initialized++;
        continue;
      }
      // One transaction, so a window is either enqueued and advanced or left due.
      // The condition stops an overlapping tick from enqueuing the same window twice.
      const runId = newId('run');
      const saved = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO runs (id, agent_id, department_id, trigger, status, scheduled_for, trigger_ref, created_at)
           SELECT ?, id, department_id, 'schedule', 'queued', ?, ?, ? FROM agents WHERE id = ? AND enabled = 1 AND next_run_at = ?`,
        ).bind(runId, next, `schedule:${id}:${next}`, nowIso(), id, next),
        env.DB.prepare('UPDATE agents SET next_run_at = ? WHERE id = ? AND next_run_at = ?').bind(upcoming, id, next),
      ]);
      if (!saved[0]!.meta.changes) continue;
      result.runIds.push(runId);
      result.due++;
      await audit(env, 'scheduler', 'schedule.enqueued', 'agent', id, `Scheduled window ${next}`);
      await dispatchRuns(env, [runId]);
    } catch (err) {
      console.error('schedule failed', id, safeError(err));
      result.errors++;
    }
  }

  const { results: caseSchedules } = await env.DB.prepare(
    `SELECT e.source_id, e.type, e.description, e.record_type, e.schedule_cron, e.schedule_tz, e.next_run_at,
            s.name AS source_name, ea.agent_id, a.name AS agent_name, a.enabled AS agent_enabled,
            a.added AS agent_added, a.department_id AS agent_department
     FROM product_events e
     JOIN signal_sources s ON s.id = e.source_id
     LEFT JOIN product_event_agents ea
       ON ea.source_id = e.source_id AND ea.type = e.type AND ea.acts = 1
     LEFT JOIN agents a ON a.id = ea.agent_id
     WHERE e.trigger = 'schedule' AND e.schedule_cron IS NOT NULL AND e.schedule_cron != ''
     ORDER BY s.created_at, e.type`,
  ).all<{
    source_id: string;
    type: string;
    description: string;
    record_type: string | null;
    schedule_cron: string;
    schedule_tz: string;
    next_run_at: string | null;
    source_name: string;
    agent_id: string | null;
    agent_name: string | null;
    agent_enabled: number | null;
    agent_added: number | null;
    agent_department: string | null;
  }>();

  for (const row of caseSchedules) {
    const key = `${row.source_id}:${row.type}`;
    try {
      const upcoming = nextCronRun(row.schedule_cron, row.schedule_tz || 'UTC', now);
      if (!upcoming) continue;
      const next = row.next_run_at;
      if (!next) {
        const initialized = await env.DB.prepare(
          "UPDATE product_events SET next_run_at = ? WHERE source_id = ? AND type = ? AND next_run_at IS NULL AND trigger = 'schedule'",
        )
          .bind(upcoming, row.source_id, row.type)
          .run();
        if (initialized.meta.changes) result.initialized++;
        continue;
      }
      if (new Date(next).getTime() > now.getTime()) continue;

      const ready = await env.DB.prepare(
        `SELECT 1 AS ok FROM agents a
         JOIN product_event_agents ea ON ea.agent_id = a.id AND ea.source_id = ? AND ea.type = ? AND ea.acts = 1
         WHERE a.id = ? AND a.enabled = 1 AND a.added = 1
           AND EXISTS (
             SELECT 1 FROM product_event_agent_operations eo
             JOIN product_operations o ON o.source_id = eo.source_id AND o.name = eo.operation_name
             WHERE eo.source_id = ? AND eo.type = ? AND eo.agent_id = a.id AND o.enabled = 1
           )`,
      )
        .bind(row.source_id, row.type, row.agent_id ?? '', row.source_id, row.type)
        .first<{ ok: number }>();
      if (!ready) {
        // Nothing can run yet; move past the window instead of retrying every minute.
        await env.DB.prepare(
          "UPDATE product_events SET next_run_at = ? WHERE source_id = ? AND type = ? AND next_run_at = ? AND trigger = 'schedule'",
        )
          .bind(upcoming, row.source_id, row.type, next)
          .run();
        continue;
      }

      const window = scheduleWindow(next);
      const ref = caseTriggerRef(row.source_id, row.type, window);
      const runId = newId('run');
      const nowText = nowIso();
      // One transaction, and the next_run_at condition stops overlapping ticks from claiming the same window.
      const saved = await env.DB.batch([
        env.DB.prepare(
          `INSERT INTO runs (id, agent_id, department_id, trigger, status, scheduled_for, trigger_ref, created_at)
           SELECT ?, a.id, a.department_id, 'schedule', 'queued', ?, ?, ?
           FROM agents a
           JOIN product_event_agents ea ON ea.agent_id = a.id AND ea.source_id = ? AND ea.type = ? AND ea.acts = 1
           WHERE a.id = ? AND a.enabled = 1 AND a.added = 1
             AND EXISTS (
               SELECT 1 FROM product_events pe
               WHERE pe.source_id = ? AND pe.type = ? AND pe.trigger = 'schedule'
                 AND pe.schedule_cron IS NOT NULL AND pe.next_run_at = ?
             )
             AND EXISTS (
               SELECT 1 FROM product_event_agent_operations eo
               JOIN product_operations o ON o.source_id = eo.source_id AND o.name = eo.operation_name
               WHERE eo.source_id = ? AND eo.type = ? AND eo.agent_id = a.id AND o.enabled = 1
             )
             AND NOT EXISTS (SELECT 1 FROM runs WHERE trigger_ref = ?)`,
        ).bind(
          runId,
          next,
          ref,
          nowText,
          row.source_id,
          row.type,
          row.agent_id,
          row.source_id,
          row.type,
          next,
          row.source_id,
          row.type,
          ref,
        ),
        env.DB.prepare(
          "UPDATE product_events SET next_run_at = ? WHERE source_id = ? AND type = ? AND next_run_at = ? AND trigger = 'schedule'",
        ).bind(upcoming, row.source_id, row.type, next),
      ]);
      if (!saved[0]!.meta.changes) continue;
      result.runIds.push(runId);
      result.due++;
      await audit(
        env,
        'scheduler',
        'schedule.enqueued',
        'agent',
        row.agent_id,
        `Scheduled case ${row.source_name}: ${row.description || row.type} (${next})`,
      );
      await dispatchRuns(env, [runId]);
    } catch (err) {
      console.error('case schedule failed', key, safeError(err));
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
      `Set next run for ${result.initialized} schedule${result.initialized === 1 ? '' : 's'}`,
    );
  return result;
}

export interface SignalInput {
  type: string;
  title: string;
  body?: string;
  subject?: string | null;
  source?: string;
  payload?: Record<string, unknown>;
  /** Hide contact and payment patterns before storage and model use, and drop the free-form payload. */
  mask?: boolean;
  /** A sender's own id for this event. Repeats return the first result instead of starting new runs. */
  idempotencyKey?: string | null;
  /** Keeps one sender's ids apart from another's. */
  keyScope?: string;
  /** Set for an event from a connected product. It starts the agents the owner gave it to. */
  product?: {
    sourceId: string;
    kind: string;
    agentIds: string[];
    eventId: string;
    record: string;
    version: string | null;
    language: string | null;
    recordUrl?: string | null;
  };
}

export const SIGNALS_PER_MINUTE = 60;
/** A wider safety cap so one tool hitting its own quota cannot starve every other tool. */
const SIGNALS_GLOBAL_PER_MINUTE = 600;
const REFUSALS_PER_MINUTE = 20;
const IMPORT_SOURCE = 'import';
const MAX_PAYLOAD_CHARS = 16_000;

export interface SignalResult {
  signalId: string;
  runIds: string[];
  duplicate: boolean;
}

async function findSignal(env: Env, idempotencyKey: string): Promise<SignalResult | null> {
  const row = await env.DB.prepare('SELECT id FROM signals WHERE idempotency_key = ?')
    .bind(idempotencyKey)
    .first<{ id: string }>();
  if (!row) return null;
  const { results } = await env.DB.prepare('SELECT id FROM runs WHERE trigger_ref = ?')
    .bind(`signal:${row.id}`)
    .all<{ id: string }>();
  return { signalId: row.id, runIds: results.map((r) => r.id), duplicate: true };
}

/** The unique key used for a sender's idempotency token, scoped so senders cannot collide. */
export function signalKey(scope: string | undefined, idempotencyKey: string): string {
  return scope ? `${scope}:${idempotencyKey}` : idempotencyKey;
}

/** Preflight for routes that must return an earlier accepted result before checking mutable configuration. */
export async function findSignalByKey(env: Env, key: string): Promise<SignalResult | null> {
  return findSignal(env, key);
}

/** Record a connected product event as a signal and start the agents assigned to it. */
export async function ingestSignal(env: Env, input: SignalInput): Promise<SignalResult> {
  const type = input.type.trim();
  const product = input.product;
  if (!product && !SIGNAL_TYPES.includes(type as SignalType))
    throw new ApiError(400, `Unsupported signal type. Use one of: ${SIGNAL_TYPES.join(', ')}.`);
  const clean = (text: string) => (input.mask ? mask(text) : text);
  const title = clean(input.title.trim()).slice(0, 240);
  if (!title) throw new ApiError(400, 'A signal needs a title.');
  const payload = JSON.stringify(input.mask ? {} : input.payload || {});
  if (payload.length > MAX_PAYLOAD_CHARS)
    throw new ApiError(413, `payload must be under ${MAX_PAYLOAD_CHARS.toLocaleString('en-US')} characters.`);
  const sent = input.idempotencyKey?.trim() || null;
  if (sent && sent.length > 200) throw new ApiError(400, 'The idempotency key must be under 200 characters.');
  const key = sent ? signalKey(input.keyScope, sent) : null;
  if (key) {
    const existing = await findSignal(env, key);
    if (existing) return existing;
  }

  const body = clean((input.body || '').trim()).slice(0, 4000);
  const subject = input.subject ? clean(input.subject.trim()).slice(0, 160) || null : null;
  const signalId = newId('sig');
  const now = nowIso();
  const raw = `${subject ? `${subject}: ` : ''}${title}${body ? ` — ${body}` : ''}`;
  // Only a connected tool's name is server-assigned; any other label is the caller's claim.
  const sender = redactSecrets((input.source || 'api').slice(0, 40));
  const origin = input.keyScope ? sender : 'api';
  const refused = await env.DB.prepare(
    `SELECT COUNT(*) AS n FROM security_events WHERE stage = 'ingest' AND source = ?
       AND decision IN ('BLOCK', 'QUARANTINE') AND created_at > ?`,
  )
    .bind(origin, new Date(Date.now() - 60_000).toISOString())
    .first<{ n: number }>();
  if (Number(refused?.n) >= REFUSALS_PER_MINUTE)
    throw new ApiError(429, 'Too much refused content. Try again in a minute.');
  // The text and the free-form payload are judged separately; either can refuse the signal.
  const quarantineRef = product ? { sourceId: product.sourceId, record: product.record } : undefined;
  const inspect = async (kind: string, content: string) => {
    const result = await evaluateGateway(env, {
      source: origin,
      kind,
      stage: 'ingest',
      trust: 'untrusted',
      content,
      ref: quarantineRef,
    });
    if (isBlockedDecision(result.decision)) throw new SecurityBlockedError(result);
    return result;
  };
  const gate = await inspect('signal', raw);
  if (payload !== '{}') await inspect('signal_payload', payload);
  const text = redactSecrets(raw);
  const runs = product
    ? (
        await env.DB.prepare(
          'SELECT id, department_id FROM agents WHERE enabled = 1 ORDER BY department_id, sort_order',
        ).all<{ id: string; department_id: string }>()
      ).results
        .filter((agent) => product.agentIds.includes(agent.id))
        .map((agent) => ({ id: newId('run'), agent }))
    : [];

  // One transaction: a sender that retries finds either everything or nothing, and a burst cannot pass
  // its own per-source limit or the wider global safety cap. Imports do not count toward either limit.
  const limitScope = product?.sourceId ?? input.keyScope ?? 'api';
  const saved = await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO signals (id, type, source, subject, title, body, payload, idempotency_key, created_at,
         security_classification, security_decision, security_risk_score, correlation_id, source_id, external_id,
         record, record_version, language, kind, record_url)
       SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
         WHERE (
           (SELECT COUNT(*) FROM signals
              WHERE created_at > ? AND source != '${IMPORT_SOURCE}' AND COALESCE(source_id, source) = ?) < ?
           AND (SELECT COUNT(*) FROM signals WHERE created_at > ? AND source != '${IMPORT_SOURCE}') < ?
         )
         ON CONFLICT DO NOTHING`,
    ).bind(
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
      product?.sourceId ?? null,
      product?.eventId ?? null,
      product?.record ?? null,
      product?.version ?? null,
      product?.language ?? null,
      product?.kind ?? null,
      product?.recordUrl ?? null,
      new Date(Date.now() - 60_000).toISOString(),
      limitScope,
      SIGNALS_PER_MINUTE,
      new Date(Date.now() - 60_000).toISOString(),
      SIGNALS_GLOBAL_PER_MINUTE,
    ),
    ...runs.map(({ id, agent }) =>
      env.DB.prepare(
        `INSERT INTO runs (id, agent_id, department_id, trigger, status, input, trigger_ref, created_at,
           correlation_id, security_classification, security_decision, security_risk_score)
         SELECT ?, ?, ?, 'event', 'queued', ?, ?, ?, ?, ?, ?, ? WHERE EXISTS (SELECT 1 FROM signals WHERE id = ?)`,
      ).bind(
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
        signalId,
      ),
    ),
  ]);
  if (!saved[0]!.meta.changes) {
    const existing = key ? await findSignal(env, key) : null;
    if (existing) return existing;
    throw new ApiError(
      429,
      `Too many signals. The limit is ${SIGNALS_PER_MINUTE} per source per minute (and ${SIGNALS_GLOBAL_PER_MINUTE} overall).`,
    );
  }

  const runIds = runs.map((r) => r.id);
  await audit(env, 'signal', 'signal.received', 'signal', signalId, `${type}: ${redactSecrets(title)}`.slice(0, 320));
  await dispatchRuns(env, runIds);
  return { signalId, runIds, duplicate: false };
}

/** Remove everything loaded by seeds/demo.sql. Deleting runs cascades to approvals, artifacts, and evaluations. */
export async function importSignals(
  env: Env,
  type: string,
  items: ImportItem[],
): Promise<{ imported: number; duplicates: number }> {
  const now = Date.now();
  const statements = await Promise.all(
    items.map(async (item, i) => {
      const fingerprint = JSON.stringify([type, item.subject, item.title, item.body, item.n]);
      const gate = await evaluateGateway(env, {
        source: IMPORT_SOURCE,
        kind: 'imported_signal',
        stage: 'ingest',
        trust: 'untrusted',
        content: `${item.subject ? `${item.subject}: ` : ''}${item.title}${item.body ? ` — ${item.body}` : ''}`,
      });
      if (isBlockedDecision(gate.decision)) throw new SecurityBlockedError(gate);
      return env.DB.prepare(
        `INSERT INTO signals (id, type, source, subject, title, body, idempotency_key, created_at,
           security_classification, security_decision, security_risk_score, correlation_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT DO NOTHING`,
      ).bind(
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
  if (imported) await audit(env, 'owner', 'signals.imported', 'signal', null, `${imported} × ${type}`);
  return { imported, duplicates: items.length - imported };
}

export async function clearDemoData(env: Env): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM agent_feedback_reviews WHERE EXISTS (
         SELECT 1 FROM json_each(agent_feedback_reviews.feedback_snapshot) j
         JOIN runs r ON r.id = json_extract(j.value, '$.run_id') WHERE r.trigger = 'seed')`,
    ),
    env.DB.prepare("DELETE FROM runs WHERE trigger = 'seed'"),
    env.DB.prepare(
      'UPDATE agents SET last_run_at = (SELECT MAX(finished_at) FROM runs WHERE runs.agent_id = agents.id)',
    ),
    env.DB.prepare("DELETE FROM signals WHERE id LIKE 'sig-seed-%'"),
    env.DB.prepare(
      'DELETE FROM agent_feedback_seen WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.id = agent_feedback_seen.evaluation_id)',
    ),
    env.DB.prepare(
      "DELETE FROM audit_log WHERE action = 'seeded' OR entity_id LIKE '%-seed-%' OR detail IN ('Scheduler armed for 14 recurring agents', 'Set the next run for 16 demo agents')",
    ),
    env.DB.prepare("UPDATE settings SET value = 'My Company' WHERE key = 'org_name' AND value = 'Fieldnote'"),
    env.DB.prepare("UPDATE settings SET value = 'Owner' WHERE key = 'owner_name' AND value = 'Alex'"),
    env.DB.prepare(
      "INSERT INTO settings (key, value) VALUES ('demo_mode', '0') ON CONFLICT(key) DO UPDATE SET value = '0'",
    ),
  ]);
  await audit(env, 'owner', 'demo.cleared', 'workspace', null, 'Removed the demo data');
}

export interface StartInput {
  orgName: string;
  ownerName: string;
  timezone: string;
}

/**
 * Turn a trial workspace into a real one: remove the demo data and all simulated work, set who it is for, and return
 * every agent to the catalogue, so that the owner adds only those there is work for.
 * Work from live models, imported rows, notes, instructions, connected tools, and the passcode are kept.
 */
export async function startForReal(env: Env, input: StartInput): Promise<{ removed_runs: number }> {
  const settings = await getSettings(env);
  const simulating = settings.provider === 'simulation';
  // A run without a provider has not reached a model yet. While simulating, it never will have been real.
  const fake = `(provider = 'simulation' OR trigger = 'seed'${simulating ? ' OR provider IS NULL' : ''})`;
  const fakeRuns = `SELECT id FROM runs WHERE ${fake}`;
  // While simulating, every signal was a test. Later, only those that nothing but simulation worked on.
  const fakeSignals = `SELECT id FROM signals WHERE id LIKE 'sig-seed-%' OR ${
    simulating
      ? `source != '${IMPORT_SOURCE}'`
      : `('signal:' || id IN (SELECT trigger_ref FROM runs WHERE ${fake} AND trigger_ref IS NOT NULL)
          AND 'signal:' || id NOT IN (SELECT trigger_ref FROM runs WHERE NOT ${fake} AND trigger_ref IS NOT NULL))`
  }`;
  const count = await env.DB.prepare(`SELECT COUNT(*) AS n FROM runs WHERE ${fake}`).first<{ n: number }>();
  // One transaction. The order matters: each statement finds its rows through those deleted after it.
  await env.DB.batch([
    env.DB.prepare(
      `DELETE FROM audit_log WHERE action = 'seeded' OR entity_id LIKE '%-seed-%' OR entity_id IN (${fakeRuns})
         OR entity_id IN (SELECT id FROM approvals WHERE run_id IN (${fakeRuns})) OR entity_id IN (${fakeSignals})`,
    ),
    env.DB.prepare(`DELETE FROM signals WHERE id IN (${fakeSignals})`),
    env.DB.prepare(
      `DELETE FROM agent_feedback_reviews WHERE EXISTS (
         SELECT 1 FROM json_each(agent_feedback_reviews.feedback_snapshot) j
         JOIN runs r ON r.id = json_extract(j.value, '$.run_id') WHERE ${fake})`,
    ),
    env.DB.prepare(`DELETE FROM runs WHERE ${fake}`),
    env.DB.prepare(
      'DELETE FROM agent_feedback_seen WHERE NOT EXISTS (SELECT 1 FROM evaluations e WHERE e.id = agent_feedback_seen.evaluation_id)',
    ),
    env.DB.prepare(
      `UPDATE agents SET last_run_at = (SELECT MAX(finished_at) FROM runs WHERE runs.agent_id = agents.id),
         next_run_at = NULL, added = 0, enabled = 0, updated_at = ?`,
    ).bind(nowIso()),
    env.DB.prepare('DELETE FROM product_event_agents'),
    env.DB.prepare('UPDATE agents SET schedule_tz = ? WHERE schedule_tz = ?').bind(input.timezone, settings.timezone),
    settingStatement(env, 'org_name', input.orgName),
    settingStatement(env, 'owner_name', input.ownerName),
    settingStatement(env, 'timezone', input.timezone),
    settingStatement(env, 'demo_mode', '0'),
    // Schedules would only fill the workspace with made-up work again.
    ...(simulating ? [settingStatement(env, 'schedule_enabled', '0')] : []),
  ]);
  const removed = count?.n ?? 0;
  await audit(env, 'owner', 'workspace.started', 'workspace', null, `Removed ${removed} simulated runs`);
  return { removed_runs: removed };
}

/** Remove every copy of one product record: its events, the work on it, and what the audit log says about them. */
export async function eraseRecord(env: Env, sourceId: string, record: string): Promise<number> {
  const signals = 'SELECT id FROM signals WHERE source_id = ?1 AND record = ?2';
  const runs = `SELECT id FROM runs WHERE trigger_ref IN (SELECT 'signal:' || id FROM (${signals}))`;
  const approvals = `SELECT id FROM approvals WHERE run_id IN (${runs})`;
  const operations = `SELECT id FROM proposals WHERE approval_id IN (${approvals})`;
  // The order matters: each statement finds its rows through those deleted after it.
  const saved = await env.DB.batch(
    [
      `DELETE FROM audit_log WHERE entity_id IN (${signals}) OR entity_id IN (${runs})
         OR entity_id IN (${approvals}) OR entity_id IN (${operations})`,
      `DELETE FROM runs WHERE id IN (${runs})`,
      `DELETE FROM signals WHERE id IN (${signals})`,
      'DELETE FROM security_quarantine WHERE source_id = ?1 AND record = ?2',
      'DELETE FROM product_subject_context WHERE source_id = ?1 AND record = ?2',
    ].map((sql) => env.DB.prepare(sql).bind(sourceId, record)),
  );
  return saved.some((result) => result.meta.changes > 0) ? 1 : 0;
}
