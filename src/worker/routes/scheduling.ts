import type { ScheduleResponse } from '@shared/types';
import { runScheduler } from '../engine';
import { router } from '../http';
import { listUpcoming } from '../insights';
import { nowIso } from '../lib';
import { listAgentsWithDepartment } from '../repo';

export const schedulingRoutes = router();

schedulingRoutes.get('/api/schedule', async (c) => {
  const all = (await listAgentsWithDepartment(c.env)).map((a) => ({
    ...a,
    human_schedule: a.schedule_label || '',
    next_run_at_effective: a.next_run_at_effective ?? null,
  }));
  const response: ScheduleResponse = {
    server_time: nowIso(),
    cadence_minutes: 1,
    schedules: all.filter((a) => Boolean(a.schedule_cron)),
    upcoming: await listUpcoming(c.env, 12),
  };
  return c.json(response);
});

schedulingRoutes.post('/api/scheduler/tick', async (c) => {
  const result = await runScheduler(c.env, new Date());
  return c.json({ ...result, server_time: nowIso() });
});
