import { mask } from '@shared/mask';
import type { ScheduleResponse } from '@shared/types';
import { ingestSignal, runScheduler } from '../engine';
import { body, router } from '../http';
import { listUpcoming } from '../insights';
import { ApiError, nowIso } from '../lib';
import { listAgentsWithDepartment } from '../repo';

export const schedulingRoutes = router();

schedulingRoutes.get('/api/schedule', async (c) => {
  const tenantId = c.get('tenantId');
  const all = (await listAgentsWithDepartment(c.env, tenantId)).map((a) => ({
    ...a,
    human_schedule: a.schedule_label || '',
    next_run_at_effective: a.next_run_at_effective ?? null,
  }));
  const response: ScheduleResponse = {
    server_time: nowIso(),
    cadence_minutes: 1,
    schedules: all.filter((a) => Boolean(a.schedule_cron)),
    event_rules: all.filter((a) => a.event_types.length > 0),
    upcoming: await listUpcoming(c.env, 12, tenantId),
  };
  return c.json(response);
});

schedulingRoutes.post('/api/scheduler/tick', async (c) => {
  const result = await runScheduler(c.env, new Date(), c.get('tenantId'));
  return c.json({ ...result, server_time: nowIso() });
});

schedulingRoutes.post('/api/signals', async (c) => {
  const tenantId = c.get('tenantId');
  const data = await body<{
    type?: unknown;
    title?: unknown;
    body?: unknown;
    subject?: unknown;
    source?: unknown;
    payload?: unknown;
  }>(c);
  if (typeof data.type !== 'string' || typeof data.title !== 'string')
    throw new ApiError(400, 'type and title are required.');
  if (data.body !== undefined && typeof data.body !== 'string') throw new ApiError(400, 'body must be text.');
  if (data.subject !== undefined && data.subject !== null && typeof data.subject !== 'string')
    throw new ApiError(400, 'subject must be text.');
  if (
    data.payload !== undefined &&
    (typeof data.payload !== 'object' || data.payload === null || Array.isArray(data.payload))
  )
    throw new ApiError(400, 'payload must be an object.');
  const source = c.get('source');
  const clean = (text: string) => (source?.mask ? mask(text) : text);
  const result = await ingestSignal(
    c.env,
    {
      type: data.type,
      title: clean(data.title),
      body: typeof data.body === 'string' ? clean(data.body) : '',
      subject: typeof data.subject === 'string' ? clean(data.subject) : null,
      // A connected tool is named by its token, not by what it claims.
      source: source?.name ?? (typeof data.source === 'string' ? data.source : 'api'),
      // A payload has no fixed shape to clean, so it is not kept when cleaning is on.
      payload: source?.mask ? {} : (data.payload as Record<string, unknown>) || {},
      idempotencyKey: c.req.header('idempotency-key'),
      keyScope: source?.id,
    },
    tenantId,
  );
  return c.json(
    { signal_id: result.signalId, run_ids: result.runIds, duplicate: result.duplicate },
    result.duplicate ? 200 : 202,
  );
});
