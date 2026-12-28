import { buildTrend, computeMetrics, recommend } from '@shared/metrics';
import type { OverviewResponse, PerformanceResponse } from '@shared/types';
import { router, parseWindow } from '../http';
import { listUpcoming, loadBuckets } from '../insights';
import { getSettings, isDemoMode, nowIso, windowStartIso } from '../lib';
import {
  agentCountsByDepartment,
  listApprovals,
  listDepartments,
  pendingByDepartment,
  recentActivity,
  recentRuns,
} from '../repo';

export const insightRoutes = router();

insightRoutes.get('/api/overview', async (c) => {
  const tenantId = c.get('tenantId');
  const days = parseWindow(c.req.query('window'), 7);
  const since = windowStartIso(days);
  const [departments, buckets, pending, recent, upcoming, activity, agentCounts, pendingCounts, settings, demo] =
    await Promise.all([
      listDepartments(c.env, tenantId),
      loadBuckets(c.env, since, tenantId),
      listApprovals(c.env, 'pending', 6, 0, tenantId),
      recentRuns(c.env, since, 8, tenantId),
      listUpcoming(c.env, 6, tenantId),
      recentActivity(c.env, 8, tenantId),
      agentCountsByDepartment(c.env, tenantId),
      pendingByDepartment(c.env, tenantId),
      getSettings(c.env, tenantId),
      isDemoMode(c.env, tenantId),
    ]);

  const response: OverviewResponse = {
    org: {
      name: settings.org_name,
      owner: settings.owner_name,
      provider: settings.provider,
      model: settings.model,
      schedule_enabled: settings.schedule_enabled,
    },
    window_days: days,
    kpis: computeMetrics(buckets),
    departments: departments.map((d) => ({
      ...d,
      metrics: computeMetrics(buckets.filter((b) => b.department_id === d.id)),
      pending_approvals: pendingCounts.get(d.id) || 0,
      agent_count: Number(agentCounts.get(d.id)?.total || 0),
      enabled_agents: Number(agentCounts.get(d.id)?.enabled || 0),
    })),
    pending_approvals: pending.items,
    recent_runs: recent,
    upcoming,
    activity,
    meta: { demo_mode: demo, simulation: settings.provider === 'simulation' },
  };
  return c.json(response);
});

insightRoutes.get('/api/performance', async (c) => {
  const tenantId = c.get('tenantId');
  const windowDays = parseWindow(c.req.query('window'), 30);
  const trendDays = parseWindow(c.req.query('days'), 14, 30);
  const now = new Date();
  const [allDepartments, buckets] = await Promise.all([
    listDepartments(c.env, tenantId),
    loadBuckets(c.env, windowStartIso(windowDays, now), tenantId),
  ]);
  const departments = allDepartments.map((d) => {
    const mine = buckets.filter((b) => b.department_id === d.id);
    const metrics = computeMetrics(mine);
    return {
      ...d,
      metrics,
      recommendation: recommend(d.id, d.autonomy, metrics),
      trend: buildTrend(mine, trendDays, now),
    };
  });
  const response: PerformanceResponse = {
    window_days: windowDays,
    generated_at: nowIso(),
    totals: computeMetrics(buckets),
    departments,
    trend: buildTrend(buckets, trendDays, now),
  };
  return c.json(response);
});
