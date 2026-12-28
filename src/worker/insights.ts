import type { UpcomingRun } from '@shared/types';
import type { MetricBucket } from '@shared/metrics';
import { mapAgent, type AgentRow } from './repo';
import type { Env } from './types';

/**
 * Totals per department and day for runs created since the cutoff. Approvals and evaluations are
 * unique per run, so the joins never multiply rows.
 */
export async function loadBuckets(env: Env, cutoffIso: string, tenantId: string): Promise<MetricBucket[]> {
  const { results } = await env.DB.prepare(
    `SELECT r.department_id, substr(r.created_at, 1, 10) AS date,
       COUNT(*) AS runs,
       SUM(r.status = 'completed') AS completed,
       SUM(r.status = 'failed' AND r.cancelled_at IS NULL) AS failed,
       SUM(r.status = 'rejected') AS rejected,
       SUM(r.cancelled_at IS NOT NULL) AS cancelled,
       SUM(r.status = 'waiting_approval') AS waiting,
       SUM(r.status IN ('queued', 'running')) AS active,
       COUNT(CASE WHEN ap.status = 'approved' THEN 1 END) AS approved,
       COUNT(CASE WHEN ap.status = 'rejected' THEN 1 END) AS declined,
       COUNT(CASE WHEN ap.status = 'pending' THEN 1 END) AS pending,
       COUNT(CASE WHEN ap.kind = 'gate' THEN 1 END) AS gates,
       COUNT(CASE WHEN ap.kind = 'spot_check' THEN 1 END) AS spot_checks,
       SUM(r.status = 'completed' AND ap.id IS NULL) AS straight_through,
       COALESCE(SUM(e.score), 0) AS score_sum,
       COUNT(e.score) AS score_count,
       COALESCE(SUM(r.latency_ms), 0) AS latency_sum,
       COUNT(r.latency_ms) AS latency_count,
       SUM(r.cost_usd) AS cost_usd,
       SUM(r.tokens_in + r.tokens_out) AS tokens
     FROM runs r
     LEFT JOIN approvals ap ON ap.tenant_id = r.tenant_id AND ap.run_id = r.id
     LEFT JOIN evaluations e ON e.tenant_id = r.tenant_id AND e.run_id = r.id
     WHERE r.tenant_id = ? AND r.created_at >= ?
     GROUP BY r.department_id, date`,
  )
    .bind(tenantId, cutoffIso)
    .all<MetricBucket>();
  return results;
}

/** Enabled recurring agents with their next computed run, soonest first. */
export async function listUpcoming(env: Env, limit = 8, tenantId: string): Promise<UpcomingRun[]> {
  const { results } = await env.DB.prepare(
    `SELECT a.*, d.name AS department_name FROM agents a
     JOIN departments d ON d.id = a.department_id AND d.tenant_id = a.tenant_id
     WHERE a.tenant_id = ? AND a.enabled = 1 AND a.schedule_cron IS NOT NULL AND a.schedule_cron != ''`,
  )
    .bind(tenantId)
    .all<AgentRow>();
  const items: UpcomingRun[] = [];
  for (const row of results || []) {
    const agent = mapAgent(row);
    if (!agent.next_run_at_effective || !agent.schedule_cron) continue;
    items.push({
      agent_id: agent.id,
      agent_name: agent.name,
      department_id: agent.department_id,
      department_name: row.department_name || '',
      job: agent.job,
      schedule_cron: agent.schedule_cron,
      next_run_at: agent.next_run_at_effective,
      enabled: agent.enabled,
    });
  }
  items.sort((a, b) => a.next_run_at.localeCompare(b.next_run_at));
  return items.slice(0, limit);
}
