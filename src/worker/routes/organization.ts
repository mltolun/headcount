import { MAX_NOTES_CHARS, SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { OrgResponse } from '@shared/types';
import { nextCronRun, validateCron } from '../cron';
import { createRun, dispatchRuns } from '../engine';
import { body, boolean, numberIn, router } from '../http';
import { ApiError, audit, nowIso, validTimezone, windowStartIso } from '../lib';
import { guardConfig } from '../security/gateway';
import { getAgent, getDepartment, getRun, listAgentsWithCounts, listDepartments, pendingByDepartment } from '../repo';

export const organizationRoutes = router();

organizationRoutes.get('/api/org', async (c) => {
  const tenantId = c.get('tenantId');
  const [allDepartments, agents, pending] = await Promise.all([
    listDepartments(c.env, tenantId),
    listAgentsWithCounts(c.env, windowStartIso(7), tenantId),
    pendingByDepartment(c.env, tenantId),
  ]);
  const departments = allDepartments.map((d) => {
    const mine = agents.filter((a) => a.department_id === d.id).sort((a, b) => a.sort_order - b.sort_order);
    return {
      ...d,
      pending_approvals: pending.get(d.id) || 0,
      agent_count: mine.length,
      enabled_agents: mine.filter((a) => a.enabled).length,
      agents: mine,
    };
  });
  const response: OrgResponse = {
    departments,
    totals: {
      agents: agents.length,
      enabled: agents.filter((a) => a.enabled).length,
      approvals: departments.filter((d) => Boolean(d.gate_action)).length,
    },
  };
  return c.json(response);
});

organizationRoutes.patch('/api/departments/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const current = await getDepartment(c.env, id, tenantId);
  if (!current) throw new ApiError(404, 'Department not found.');
  const data = await body<{ autonomy?: unknown; notes?: unknown }>(c);
  if (data.autonomy === undefined && data.notes === undefined) throw new ApiError(400, 'Nothing to update.');
  const autonomy = data.autonomy === undefined ? current.autonomy : numberIn(data.autonomy, 0, 100, 'Autonomy', true);
  let notes = current.notes;
  if (data.notes !== undefined) {
    if (typeof data.notes !== 'string' || data.notes.trim().length > MAX_NOTES_CHARS)
      throw new ApiError(400, `Notes must be text under ${MAX_NOTES_CHARS.toLocaleString('en-US')} characters.`);
    notes = await guardConfig(c.env, tenantId, 'department_notes', data.notes.trim());
  }
  await c.env.DB.prepare(
    'UPDATE departments SET autonomy = ?, notes = ?, updated_at = ? WHERE tenant_id = ? AND id = ?',
  )
    .bind(autonomy, notes, nowIso(), tenantId, id)
    .run();
  if (data.autonomy !== undefined)
    await audit(
      c.env,
      'owner',
      'autonomy.changed',
      'department',
      id,
      `${current.name}: ${current.autonomy}% → ${autonomy}% runs without you`,
      tenantId,
    );
  if (data.notes !== undefined)
    await audit(
      c.env,
      'owner',
      'notes.updated',
      'department',
      id,
      `${current.name}: reference notes changed`,
      tenantId,
    );
  return c.json({ department: await getDepartment(c.env, id, tenantId) });
});

organizationRoutes.patch('/api/agents/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const agent = await getAgent(c.env, id, tenantId);
  if (!agent) throw new ApiError(404, 'Agent not found.');
  const data = await body<{
    instructions?: unknown;
    schedule_cron?: unknown;
    schedule_tz?: unknown;
    enabled?: unknown;
    event_types?: unknown;
  }>(c);

  let instructions = agent.instructions;
  let scheduleCron = agent.schedule_cron;
  let scheduleTz = agent.schedule_tz;
  let enabled = agent.enabled;
  let eventTypes = agent.event_types;
  const changed: string[] = [];

  if (data.instructions !== undefined) {
    if (typeof data.instructions !== 'string' || data.instructions.length > 6000)
      throw new ApiError(400, 'Instructions must be text under 6,000 characters.');
    instructions = await guardConfig(c.env, tenantId, 'agent_instructions', data.instructions.trim());
    changed.push('instructions');
  }
  if (data.schedule_tz !== undefined) {
    if (typeof data.schedule_tz !== 'string' || !validTimezone(data.schedule_tz))
      throw new ApiError(400, 'Choose a valid IANA timezone (for example Europe/Madrid).');
    scheduleTz = data.schedule_tz;
    changed.push('timezone');
  }
  if (data.schedule_cron !== undefined) {
    if (data.schedule_cron === null || data.schedule_cron === '') {
      scheduleCron = null;
    } else if (typeof data.schedule_cron === 'string') {
      const validation = validateCron(data.schedule_cron, scheduleTz);
      if (!validation.ok) throw new ApiError(400, validation.error);
      scheduleCron = data.schedule_cron.trim().replace(/\s+/g, ' ');
    } else {
      throw new ApiError(400, 'Schedule must be a cron string or null.');
    }
    changed.push('schedule');
  } else if (data.schedule_tz !== undefined && scheduleCron) {
    const validation = validateCron(scheduleCron, scheduleTz);
    if (!validation.ok) throw new ApiError(400, validation.error);
  }
  if (data.enabled !== undefined) {
    enabled = boolean(data.enabled, 'Enabled');
    if (enabled !== agent.enabled) changed.push(enabled ? 'resumed' : 'paused');
  }
  if (data.event_types !== undefined) {
    const types = data.event_types;
    if (!Array.isArray(types) || !types.every((t) => SIGNAL_TYPES.includes(t as SignalType))) {
      throw new ApiError(400, `Event types must be a list of: ${SIGNAL_TYPES.join(', ')}.`);
    }
    eventTypes = SIGNAL_TYPES.filter((t) => types.includes(t));
    changed.push('signals');
  }
  if (!['instructions', 'schedule_cron', 'schedule_tz', 'enabled', 'event_types'].some((k) => k in data))
    throw new ApiError(400, 'Nothing to update.');

  const nextRun = enabled && scheduleCron ? nextCronRun(scheduleCron, scheduleTz, new Date()) : null;
  await c.env.DB.prepare(
    'UPDATE agents SET instructions = ?, schedule_cron = ?, schedule_tz = ?, enabled = ?, event_types = ?, next_run_at = ?, updated_at = ? WHERE tenant_id = ? AND id = ?',
  )
    .bind(
      instructions,
      scheduleCron,
      scheduleTz,
      enabled ? 1 : 0,
      JSON.stringify(eventTypes),
      nextRun,
      nowIso(),
      tenantId,
      id,
    )
    .run();
  await audit(
    c.env,
    'owner',
    'agent.updated',
    'agent',
    id,
    `${agent.name}: ${changed.join(', ') || 'no changes'}`,
    tenantId,
  );
  return c.json({ agent: await getAgent(c.env, id, tenantId) });
});

organizationRoutes.post('/api/agents/:id/run', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const data = await body<{ input?: unknown }>(c, true);
  if (data.input !== undefined && typeof data.input !== 'string') throw new ApiError(400, 'Input must be text.');
  const run = await createRun(
    c.env,
    {
      agentId: id,
      trigger: 'manual',
      input: typeof data.input === 'string' ? data.input : null,
    },
    tenantId,
  );
  await audit(
    c.env,
    'owner',
    'run.requested',
    'run',
    run.id,
    `${(await getAgent(c.env, id, tenantId))?.name}: started by hand`,
    tenantId,
  );
  await dispatchRuns(c.env, [run.id], tenantId);
  return c.json({ run: (await getRun(c.env, run.id, tenantId)) ?? run }, 202);
});
