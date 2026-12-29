import { profileOf, type GateMode } from '@shared/agents';
import { MAX_NOTES_CHARS, SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { Agent, Department, OrgResponse } from '@shared/types';
import { nextCronRun, validateCron } from '../cron';
import { createRun, dispatchRuns, TEST_RUN } from '../engine';
import { body, boolean, numberIn, router } from '../http';
import { ApiError, audit, getSettings, newId, nowIso, validTimezone, windowStartIso } from '../lib';
import { guardConfig } from '../security/gateway';
import {
  getAgent,
  getDepartment,
  getRun,
  listAgentsWithCounts,
  listDepartments,
  pendingByDepartment,
  readableSignals,
  withFeeds,
} from '../repo';
import type { Env } from '../types';

export const organizationRoutes = router();

const GATE_MODES: readonly GateMode[] = ['always', 'screened', 'advisory'];
const MAX_CUSTOM_AGENTS = 20;
const DEFAULT_NEVER = 'Invent facts, promise anything your notes do not say, or claim something was sent or done.';

async function agentWithFeeds(env: Env, id: string): Promise<Agent> {
  const { schedule_enabled } = await getSettings(env);
  return (await withFeeds(env, [(await getAgent(env, id))!], await readableSignals(env), schedule_enabled))[0]!;
}

function textField(value: unknown, label: string, min: number, max: number): string {
  if (typeof value !== 'string') throw new ApiError(400, `${label} must be text.`);
  const text = value.trim();
  if (text.length < min || text.length > max)
    throw new ApiError(400, `${label} must be between ${min} and ${max} characters.`);
  return text;
}

function readsField(value: unknown, fallback: SignalType[]): SignalType[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || !value.every((t) => SIGNAL_TYPES.includes(t as SignalType)))
    throw new ApiError(400, `reads must be a list of: ${SIGNAL_TYPES.join(', ')}.`);
  return SIGNAL_TYPES.filter((t) => (value as string[]).includes(t));
}

function gateModeField(value: unknown, dept: Department, fallback: GateMode): GateMode {
  const mode = (value === undefined ? fallback : value) as GateMode;
  if (!GATE_MODES.includes(mode)) throw new ApiError(400, 'gate_mode must be always, screened, or advisory.');
  if (!dept.gate_action && mode !== 'advisory')
    throw new ApiError(400, `${dept.name} is read-only, so a custom agent there uses the advisory mode.`);
  return mode;
}

organizationRoutes.get('/api/org', async (c) => {
  const [allDepartments, everyone, pending, readable, settings] = await Promise.all([
    listDepartments(c.env),
    listAgentsWithCounts(c.env, windowStartIso(7)),
    pendingByDepartment(c.env),
    readableSignals(c.env),
    getSettings(c.env),
  ]);
  const all = await withFeeds(c.env, everyone, readable, settings.schedule_enabled);
  const agents = all.filter((a) => a.added);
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
    catalogue: all.filter((a) => !a.added && profileOf(a)).sort((a, b) => a.sort_order - b.sort_order),
    readable,
    totals: {
      agents: agents.length,
      enabled: agents.filter((a) => a.enabled).length,
      approvals: departments.filter((d) => Boolean(d.gate_action)).length,
    },
  };
  return c.json(response);
});

organizationRoutes.patch('/api/departments/:id', async (c) => {
  const id = c.req.param('id');
  const current = await getDepartment(c.env, id);
  if (!current) throw new ApiError(404, 'Department not found.');
  const data = await body<{ autonomy?: unknown; notes?: unknown }>(c);
  if (data.autonomy === undefined && data.notes === undefined) throw new ApiError(400, 'Nothing to update.');
  const autonomy = data.autonomy === undefined ? current.autonomy : numberIn(data.autonomy, 0, 100, 'Autonomy', true);
  let notes = current.notes;
  if (data.notes !== undefined) {
    if (typeof data.notes !== 'string' || data.notes.trim().length > MAX_NOTES_CHARS)
      throw new ApiError(400, `Notes must be text under ${MAX_NOTES_CHARS.toLocaleString('en-US')} characters.`);
    notes = await guardConfig(c.env, 'department_notes', data.notes.trim());
  }
  await c.env.DB.prepare('UPDATE departments SET autonomy = ?, notes = ?, updated_at = ? WHERE id = ?')
    .bind(autonomy, notes, nowIso(), id)
    .run();
  if (data.autonomy !== undefined)
    await audit(
      c.env,
      'owner',
      'autonomy.changed',
      'department',
      id,
      `${current.name}: ${current.autonomy}% → ${autonomy}% runs without you`,
    );
  if (data.notes !== undefined)
    await audit(c.env, 'owner', 'notes.updated', 'department', id, `${current.name}: reference notes changed`);
  return c.json({ department: await getDepartment(c.env, id) });
});

organizationRoutes.post('/api/agents', async (c) => {
  const data = await body<{
    department_id?: unknown;
    name?: unknown;
    job?: unknown;
    role?: unknown;
    never?: unknown;
    gate_mode?: unknown;
    reads?: unknown;
    week?: unknown;
    instructions?: unknown;
  }>(c);
  if (typeof data.department_id !== 'string') throw new ApiError(400, 'Choose a department.');
  const dept = await getDepartment(c.env, data.department_id);
  if (!dept) throw new ApiError(400, 'Choose a department.');
  const count = await c.env.DB.prepare('SELECT COUNT(*) AS n FROM agents WHERE custom = 1').first<{ n: number }>();
  if (Number(count?.n ?? 0) >= MAX_CUSTOM_AGENTS)
    throw new ApiError(409, `You already have ${MAX_CUSTOM_AGENTS} custom agents. Remove one before adding another.`);

  const name = textField(data.name, 'Name', 2, 60);
  const job = textField(data.job, 'Job', 3, 120);
  const role = await guardConfig(c.env, 'agent_role', textField(data.role, 'Role', 10, 2000));
  const never = await guardConfig(
    c.env,
    'agent_never',
    data.never === undefined || data.never === '' ? DEFAULT_NEVER : textField(data.never, 'Never', 3, 1000),
  );
  const gateMode = gateModeField(data.gate_mode, dept, dept.gate_action ? 'always' : 'advisory');
  const reads = readsField(data.reads, []);
  const week = data.week === undefined ? false : boolean(data.week, 'week');
  if (data.instructions !== undefined && typeof data.instructions !== 'string')
    throw new ApiError(400, 'Instructions must be text.');
  const instructions =
    typeof data.instructions === 'string'
      ? await guardConfig(c.env, 'agent_instructions', data.instructions.trim().slice(0, 6000))
      : '';

  const sort = await c.env.DB.prepare(
    'SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM agents WHERE department_id = ?',
  )
    .bind(dept.id)
    .first<{ n: number }>();
  const settings = await getSettings(c.env);
  const id = newId('agent');
  const now = nowIso();
  await c.env.DB.prepare(
    `INSERT INTO agents (id, department_id, name, job, instructions, schedule_tz, event_types, tools, enabled, sort_order,
       created_at, updated_at, added, by_hand, custom, role, never, gate_mode, reads, week)
     VALUES (?, ?, ?, ?, ?, ?, '[]', '[]', 0, ?, ?, ?, 1, 0, 1, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      dept.id,
      name,
      job,
      instructions,
      settings.timezone,
      Number(sort?.n ?? 1),
      now,
      now,
      role,
      never,
      gateMode,
      JSON.stringify(reads),
      week ? 1 : 0,
    )
    .run();
  await audit(c.env, 'owner', 'agent.created', 'agent', id, `${dept.name} / ${name}: custom agent`);
  return c.json({ agent: await agentWithFeeds(c.env, id) }, 201);
});

organizationRoutes.patch('/api/agents/:id', async (c) => {
  const id = c.req.param('id');
  const agent = await getAgent(c.env, id);
  if (!agent) throw new ApiError(404, 'Agent not found.');
  const data = await body<{
    instructions?: unknown;
    schedule_cron?: unknown;
    schedule_tz?: unknown;
    enabled?: unknown;
    event_types?: unknown;
    name?: unknown;
    job?: unknown;
    role?: unknown;
    never?: unknown;
    gate_mode?: unknown;
    reads?: unknown;
    week?: unknown;
  }>(c);

  const configKeys = ['name', 'job', 'role', 'never', 'gate_mode', 'reads', 'week'] as const;
  if (!agent.custom && configKeys.some((key) => key in data))
    throw new ApiError(400, 'Built-in roles are fixed. Change its guidance instead, or create a custom agent.');
  const dept = await getDepartment(c.env, String(agent.department_id));

  let instructions = agent.instructions;
  let scheduleCron = agent.schedule_cron;
  let scheduleTz = agent.schedule_tz;
  let enabled = agent.enabled;
  let eventTypes = agent.event_types;
  let name = agent.name;
  let job = agent.job;
  let role = agent.role ?? '';
  let never = agent.never ?? DEFAULT_NEVER;
  let gateMode: GateMode = agent.gate_mode ?? 'always';
  let reads: SignalType[] = agent.reads ?? [];
  let week = Boolean(agent.week);
  const changed: string[] = [];

  if (agent.custom) {
    if (data.name !== undefined) {
      name = textField(data.name, 'Name', 2, 60);
      changed.push('name');
    }
    if (data.job !== undefined) {
      job = textField(data.job, 'Job', 3, 120);
      changed.push('job');
    }
    if (data.role !== undefined) {
      role = await guardConfig(c.env, 'agent_role', textField(data.role, 'Role', 10, 2000));
      changed.push('role');
    }
    if (data.never !== undefined) {
      never = await guardConfig(c.env, 'agent_never', textField(data.never, 'Never', 3, 1000));
      changed.push('never');
    }
    if (data.gate_mode !== undefined) {
      if (!dept) throw new ApiError(400, 'Department not found.');
      gateMode = gateModeField(data.gate_mode, dept, gateMode);
      changed.push('approval');
    }
    if (data.reads !== undefined) {
      reads = readsField(data.reads, reads);
      changed.push('signals it reads');
    }
    if (data.week !== undefined) {
      week = boolean(data.week, 'week');
      changed.push('reads the week');
    }
  }

  if (data.instructions !== undefined) {
    if (typeof data.instructions !== 'string' || data.instructions.length > 6000)
      throw new ApiError(400, 'Instructions must be text under 6,000 characters.');
    instructions = await guardConfig(c.env, 'agent_instructions', data.instructions.trim());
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
    if (enabled && !profileOf(agent)) throw new ApiError(409, `${agent.name} is no longer part of Headcount.`);
    if (enabled && !agent.added) throw new ApiError(409, `Add ${agent.name} to your team first.`);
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
  if (!['instructions', 'schedule_cron', 'schedule_tz', 'enabled', 'event_types', ...configKeys].some((k) => k in data))
    throw new ApiError(400, 'Nothing to update.');

  const nextRun = enabled && scheduleCron ? nextCronRun(scheduleCron, scheduleTz, new Date()) : null;
  await c.env.DB.prepare(
    `UPDATE agents SET instructions = ?, schedule_cron = ?, schedule_tz = ?, enabled = ?, event_types = ?, next_run_at = ?,
       updated_at = ?, name = ?, job = ?, role = ?, never = ?, gate_mode = ?, reads = ?, week = ? WHERE id = ?`,
  )
    .bind(
      instructions,
      scheduleCron,
      scheduleTz,
      enabled ? 1 : 0,
      JSON.stringify(eventTypes),
      nextRun,
      nowIso(),
      name,
      job,
      role,
      never,
      agent.custom ? gateMode : (agent.gate_mode ?? null),
      agent.custom ? JSON.stringify(reads) : JSON.stringify(agent.reads ?? []),
      agent.custom ? (week ? 1 : 0) : agent.week ? 1 : 0,
      id,
    )
    .run();
  await audit(c.env, 'owner', 'agent.updated', 'agent', id, `${agent.name}: ${changed.join(', ') || 'no changes'}`);
  return c.json({ agent: await agentWithFeeds(c.env, id) });
});

/**
 * Put an agent on the team and give it a source of work. One that is new stays off until the owner has seen it work
 * and switches it on. For one already on the team, this only adds the source.
 */
organizationRoutes.post('/api/agents/:id/add', async (c) => {
  const id = c.req.param('id');
  const agent = await getAgent(c.env, id);
  if (!agent || !profileOf(agent)) throw new ApiError(404, 'Agent not found.');
  const data = await body<{
    feed?: unknown;
    source_id?: unknown;
    type?: unknown;
    operations?: unknown;
    schedule_cron?: unknown;
    schedule_tz?: unknown;
    instructions?: unknown;
  }>(c);
  const feed = data.feed;
  if (feed !== 'event' && feed !== 'signal' && feed !== 'schedule' && feed !== 'manual')
    throw new ApiError(400, 'feed must be event, signal, schedule, or manual.');

  let instructions = agent.instructions;
  if (data.instructions !== undefined) {
    if (typeof data.instructions !== 'string' || data.instructions.length > 6000)
      throw new ApiError(400, 'Instructions must be text under 6,000 characters.');
    instructions = await guardConfig(c.env, 'agent_instructions', data.instructions.trim());
  }
  // What a catalogue agent came with is only a suggestion. It starts with the chosen source and nothing else.
  let cron = agent.added ? agent.schedule_cron : null;
  let tz = agent.schedule_tz;
  let types = agent.added ? agent.event_types : [];
  const statements: D1PreparedStatement[] = [];
  if (feed === 'schedule') {
    if (typeof data.schedule_tz !== 'string' || !validTimezone(data.schedule_tz))
      throw new ApiError(400, 'Choose a valid IANA timezone (for example Europe/Madrid).');
    tz = data.schedule_tz;
    const validation = validateCron(String(data.schedule_cron ?? ''), tz);
    if (!validation.ok) throw new ApiError(400, validation.error);
    cron = String(data.schedule_cron).trim().replace(/\s+/g, ' ');
  } else if (feed === 'signal') {
    if (!SIGNAL_TYPES.includes(data.type as SignalType))
      throw new ApiError(400, `type must be one of: ${SIGNAL_TYPES.join(', ')}.`);
    types = SIGNAL_TYPES.filter((t) => types.includes(t) || t === data.type);
  } else if (feed === 'event') {
    const operations = data.operations ?? [];
    if (typeof data.source_id !== 'string' || typeof data.type !== 'string' || !Array.isArray(operations))
      throw new ApiError(400, 'source_id and type are required.');
    const declared = await c.env.DB.prepare('SELECT 1 FROM product_events WHERE source_id = ? AND type = ?')
      .bind(data.source_id, data.type)
      .first();
    if (!declared) throw new ApiError(404, 'Event not found.');
    const { results: known } = await c.env.DB.prepare('SELECT name FROM product_operations WHERE source_id = ?')
      .bind(data.source_id)
      .all<{ name: string }>();
    if (!operations.every((name) => known.some((o) => o.name === name)))
      throw new ApiError(404, 'Operation not found.');
    const acts = operations.length > 0;
    if (acts) {
      // Two agents answering the same message would send two answers.
      statements.push(
        c.env.DB.prepare('UPDATE product_event_agents SET acts = 0 WHERE source_id = ? AND type = ?').bind(
          data.source_id,
          data.type,
        ),
        c.env.DB.prepare(
          'UPDATE product_operations SET enabled = 1 WHERE source_id = ? AND name IN (SELECT value FROM json_each(?))',
        ).bind(data.source_id, JSON.stringify(operations)),
      );
    }
    statements.push(
      c.env.DB.prepare(
        `INSERT INTO product_event_agents (source_id, type, agent_id, acts) VALUES (?, ?, ?, ?)
         ON CONFLICT(source_id, type, agent_id) DO UPDATE SET acts = excluded.acts`,
      ).bind(data.source_id, data.type, id, acts ? 1 : 0),
    );
  }
  const enabled = agent.added && agent.enabled;
  const nextRun = enabled && cron ? nextCronRun(cron, tz, new Date()) : null;
  statements.push(
    c.env.DB.prepare(
      `UPDATE agents SET added = 1, enabled = ?, instructions = ?, schedule_cron = ?, schedule_tz = ?, event_types = ?,
         next_run_at = ?, by_hand = ?, updated_at = ? WHERE id = ?`,
    ).bind(
      enabled ? 1 : 0,
      instructions,
      cron,
      tz,
      JSON.stringify(types),
      nextRun,
      feed === 'manual' ? 1 : 0,
      nowIso(),
      id,
    ),
  );
  await c.env.DB.batch(statements);
  await audit(c.env, 'owner', 'agent.added', 'agent', id, `${agent.name}: fed by ${feed}`);
  return c.json({ agent: await agentWithFeeds(c.env, id) });
});

/** Back to the catalogue. Its past work and instructions are kept. */
organizationRoutes.delete('/api/agents/:id', async (c) => {
  const id = c.req.param('id');
  const agent = await getAgent(c.env, id);
  if (!agent?.added) throw new ApiError(404, 'That agent is not on your team.');
  await c.env.DB.batch([
    c.env.DB.prepare('DELETE FROM product_event_agents WHERE agent_id = ?').bind(id),
    c.env.DB.prepare('UPDATE agents SET added = 0, enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?').bind(
      nowIso(),
      id,
    ),
  ]);
  await audit(c.env, 'owner', 'agent.removed', 'agent', id, agent.name);
  return c.json({ ok: true });
});

organizationRoutes.post('/api/agents/:id/run', async (c) => {
  const id = c.req.param('id');
  const data = await body<{ input?: unknown; test?: unknown }>(c, true);
  if (data.input !== undefined && typeof data.input !== 'string') throw new ApiError(400, 'Input must be text.');
  const run = await createRun(c.env, {
    agentId: id,
    trigger: 'manual',
    input: typeof data.input === 'string' ? data.input : null,
    triggerRef: data.test === true ? TEST_RUN : null,
  });
  await audit(c.env, 'owner', 'run.requested', 'run', run.id, `${(await getAgent(c.env, id))?.name}: started by hand`);
  await dispatchRuns(c.env, [run.id]);
  return c.json({ run: (await getRun(c.env, run.id)) ?? run }, 202);
});
