import { nextCronRun } from './cron';
import { queueNextFeedbackReview, recoverStaleFeedbackReviews } from './improvements';
import { audit, getSettings, newId, nowIso, safeError } from './lib';
import { caseTriggerRef, scheduleWindow } from './product-schedules';
import type { AgentRow } from './repo';
import { purgeOldData } from './retention';
import { dispatchRuns, recoverStaleRuns } from './runs';
import type { Env } from './types';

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
