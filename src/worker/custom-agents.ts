import { validateCustomAgentDraft, type CustomAgentDraft } from '@shared/agent-config';
import { getAgentTemplate, type AgentTemplate } from '@shared/agent-templates';
import { AGENT_PROFILES, DEFAULT_CUSTOM_NEVER, type GateMode } from '@shared/agents';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { AGENT_CAPABILITIES, type AgentCapability, type Department } from '@shared/types';
import { boolean } from './http';
import { ApiError, getSettings, newId, nowIso } from './lib';
import { guardConfig } from './security/gateway';
import type { Env } from './types';

const GATE_MODES: readonly GateMode[] = ['always', 'screened', 'advisory'];
const MAX_CUSTOM_AGENTS = 20;
const BUILT_IN_IDS = Object.keys(AGENT_PROFILES);

export interface CustomAgentInput {
  template_id?: unknown;
  department_id?: unknown;
  name?: unknown;
  job?: unknown;
  role?: unknown;
  never?: unknown;
  gate_mode?: unknown;
  reads?: unknown;
  week?: unknown;
  instructions?: unknown;
  capabilities?: unknown;
}

export interface PreparedCustomAgent {
  id: string;
  department: Department;
  name: string;
  job: string;
  role: string;
  never: string;
  gateMode: GateMode;
  reads: SignalType[];
  week: boolean;
  capabilities: AgentCapability[];
  instructions: string;
  template: AgentTemplate | undefined;
  sort: number;
  timezone: string;
  now: string;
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

export function capabilitiesField(value: unknown, fallback: AgentCapability[] = []): AgentCapability[] {
  if (value === undefined) return fallback;
  if (!Array.isArray(value) || !value.every((item) => AGENT_CAPABILITIES.includes(item as AgentCapability)))
    throw new ApiError(400, `capabilities must be a list of: ${AGENT_CAPABILITIES.join(', ')}.`);
  return AGENT_CAPABILITIES.filter((capability) => (value as string[]).includes(capability));
}

function gateModeField(value: unknown, dept: Department, fallback: GateMode): GateMode {
  const mode = (value === undefined ? fallback : value) as GateMode;
  if (!GATE_MODES.includes(mode)) throw new ApiError(400, 'gate_mode must be always, screened, or advisory.');
  if (!dept.gate_action && mode !== 'advisory')
    throw new ApiError(400, `${dept.name} is read-only, so a custom agent there uses the advisory mode.`);
  return mode;
}

/** Names on the team and in the built-in catalogue stay unique, so approvals and drafts are unambiguous. */
export async function assertNameAvailable(env: Env, name: string, exceptId?: string): Promise<void> {
  const { results } = await env.DB.prepare(
    'SELECT id, custom, added, archived_at FROM agents WHERE lower(name) = lower(?)',
  )
    .bind(name)
    .all<{ id: string; custom: number; added: number; archived_at: string | null }>();
  const conflict = results.find(
    (row) =>
      row.id !== exceptId &&
      row.archived_at === null &&
      (row.added === 1 || (!row.custom && BUILT_IN_IDS.includes(row.id))),
  );
  if (conflict) throw new ApiError(409, `An agent named “${name}” is already on your team or in the catalogue.`);
}

/** Validate everything needed to create a custom agent, without writing it. */
export async function prepareCustomAgent(env: Env, data: CustomAgentInput): Promise<PreparedCustomAgent> {
  const templateId = data.template_id === undefined ? null : textField(data.template_id, 'Template', 1, 60);
  const template = templateId ? getAgentTemplate(templateId) : undefined;
  if (templateId && !template) throw new ApiError(400, 'That starter template is not available.');
  const departmentValue = data.department_id === undefined ? template?.departmentId : data.department_id;
  if (typeof departmentValue !== 'string') throw new ApiError(400, 'Choose a department.');
  const dept = await env.DB.prepare('SELECT * FROM departments WHERE id = ?').bind(departmentValue).first<Department>();
  if (!dept) throw new ApiError(400, 'Choose a department.');
  const count = await env.DB.prepare(
    'SELECT COUNT(*) AS n FROM agents WHERE custom = 1 AND archived_at IS NULL',
  ).first<{ n: number }>();
  if (Number(count?.n ?? 0) >= MAX_CUSTOM_AGENTS)
    throw new ApiError(409, `You already have ${MAX_CUSTOM_AGENTS} custom agents. Remove one before adding another.`);

  const name = textField(data.name === undefined ? template?.name : data.name, 'Name', 2, 60);
  await assertNameAvailable(env, name);
  const job = textField(data.job === undefined ? template?.job : data.job, 'Job', 3, 120);
  const role = await guardConfig(
    env,
    'agent_role',
    textField(data.role === undefined ? template?.role : data.role, 'Role', 10, 2000),
  );
  const never = await guardConfig(
    env,
    'agent_never',
    data.never === undefined || data.never === ''
      ? (template?.never ?? DEFAULT_CUSTOM_NEVER)
      : textField(data.never, 'Never', 3, 1000),
  );
  const gateMode = gateModeField(
    data.gate_mode,
    dept,
    template?.gateMode ?? (dept.gate_action ? 'always' : 'advisory'),
  );
  const reads = readsField(data.reads, template?.reads ?? []);
  const week = data.week === undefined ? (template?.week ?? false) : boolean(data.week, 'week');
  const capabilities = capabilitiesField(data.capabilities);
  if (data.instructions !== undefined && typeof data.instructions !== 'string')
    throw new ApiError(400, 'Instructions must be text.');
  const instructions =
    typeof data.instructions === 'string'
      ? await guardConfig(env, 'agent_instructions', data.instructions.trim().slice(0, 6000))
      : '';

  const draft: CustomAgentDraft = {
    departmentId: dept.id,
    name,
    job,
    role,
    never,
    gateMode,
    reads,
    week,
    templateId: template?.id ?? null,
  };
  const configErrors = validateCustomAgentDraft(draft, dept, template);
  if (configErrors.length) throw new ApiError(400, configErrors.join(' '));

  const sort = await env.DB.prepare('SELECT COALESCE(MAX(sort_order), 0) + 1 AS n FROM agents WHERE department_id = ?')
    .bind(dept.id)
    .first<{ n: number }>();
  const settings = await getSettings(env);
  return {
    id: newId('agent'),
    department: dept,
    name,
    job,
    role,
    never,
    gateMode,
    reads,
    week,
    capabilities,
    instructions,
    template,
    sort: Number(sort?.n ?? 1),
    timezone: settings.timezone,
    now: nowIso(),
  };
}

export function insertCustomAgentStatement(
  env: Env,
  agent: PreparedCustomAgent,
  options: { byHand: boolean; schedule?: { cron: string; tz: string } | null },
): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO agents (id, department_id, name, job, instructions, schedule_cron, schedule_tz, tools, enabled,
       sort_order, created_at, updated_at, added, by_hand, custom, role, never, gate_mode, reads, week,
       capabilities, template_id, template_version)
     VALUES (?, ?, ?, ?, ?, ?, ?, '[]', 0, ?, ?, ?, 1, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    agent.id,
    agent.department.id,
    agent.name,
    agent.job,
    agent.instructions,
    options.schedule?.cron ?? null,
    options.schedule?.tz ?? agent.timezone,
    agent.sort,
    agent.now,
    agent.now,
    options.byHand ? 1 : 0,
    agent.role,
    agent.never,
    agent.gateMode,
    JSON.stringify(agent.reads),
    agent.week ? 1 : 0,
    JSON.stringify(agent.capabilities),
    agent.template?.id ?? null,
    agent.template?.version ?? null,
  );
}

function isAgentNameConflict(error: unknown): boolean {
  return String(error).includes('agent name taken');
}

export async function rethrowNameConflict(error: unknown, name: string): Promise<never> {
  if (isAgentNameConflict(error))
    throw new ApiError(409, `An agent named “${name}” is already on your team or in the catalogue.`);
  throw error;
}
