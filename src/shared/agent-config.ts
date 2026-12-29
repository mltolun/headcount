import type { GateMode } from './agents';
import type { AgentTemplate } from './agent-templates';
import type { SignalType } from './catalog';

/** Used when a custom agent's owner leaves "Never" blank. */
export const DEFAULT_CUSTOM_NEVER =
  'Invent facts, promise anything your notes do not say, or claim something was sent or done.';

export interface CustomAgentDraft {
  departmentId: string;
  name: string;
  job: string;
  role: string;
  never: string;
  gateMode: GateMode;
  reads: SignalType[];
  week: boolean;
  templateId: string | null;
}

const CUSTOM_AGENT_LIMITS = {
  name: { min: 2, max: 60 },
  job: { min: 3, max: 120 },
  role: { min: 10, max: 2000 },
  never: { min: 3, max: 1000 },
} as const;

const GATE_STRENGTH: Record<GateMode, number> = { advisory: 0, screened: 1, always: 2 };

/**
 * The weakest approval setting a template allows in this department. Read-only departments cannot carry out an
 * action, so their templates always use advisory mode.
 */
export function templateGateFloor(
  template: Pick<AgentTemplate, 'gateMode'>,
  department?: { gate_action?: string | null } | null,
): GateMode {
  return department && !department.gate_action ? 'advisory' : template.gateMode;
}

/** A blank custom agent for a department. Read-only departments can only use the advisory mode. */
export function blankCustomAgentDraft(
  departmentId: string,
  department?: { gate_action?: string | null } | null,
): CustomAgentDraft {
  return {
    departmentId,
    name: '',
    job: '',
    role: '',
    never: DEFAULT_CUSTOM_NEVER,
    gateMode: department?.gate_action ? 'always' : 'advisory',
    reads: [],
    week: false,
    templateId: null,
  };
}

/** The owner-written part of "Never" when a template supplies the base limits. */
export function templateNeverAdditions(never: string, template: Pick<AgentTemplate, 'never'> | undefined): string {
  if (!template) return never;
  const base = template.never.trim();
  const current = never.trim();
  if (!current.startsWith(base)) return '';
  return current
    .slice(base.length)
    .replace(/^\s*Additional limits:\s*/i, '')
    .replace(/^[\s:;,-]+/, '')
    .trim();
}

/** Keep the template's limits intact and append any extra limits the owner writes. */
export function withTemplateNever(base: string, additions: string): string {
  const extra = additions.trim();
  return extra ? `${base.trim()}\nAdditional limits: ${extra}` : base.trim();
}

/** Whether a draft still has the job, limits, approval setting, and data access supplied by its template. */
export function customAgentMatchesTemplate(
  draft: CustomAgentDraft,
  template: AgentTemplate | undefined,
  department?: { gate_action?: string | null } | null,
): boolean {
  if (!template) return !draft.templateId;
  if (draft.templateId !== template.id || draft.departmentId !== template.departmentId) return false;
  return (
    draft.job.trim() === template.job &&
    draft.role.trim() === template.role &&
    draft.never.trim() === template.never &&
    draft.gateMode === templateGateFloor(template, department) &&
    draft.week === template.week &&
    [...draft.reads].sort().join() === [...template.reads].sort().join()
  );
}

/**
 * Problems that stop a custom agent from being saved. Used by the creation forms, the API, and updates so the same
 * rules apply everywhere. A template is a contract: its job is editable, but its approval floor, data access, and
 * base limits cannot be weakened.
 */
export function validateCustomAgentDraft(
  draft: CustomAgentDraft,
  department?: { id?: string; name?: string; gate_action?: string | null } | null,
  template?: AgentTemplate | null,
): string[] {
  const errors: string[] = [];
  const check = (value: string, field: keyof typeof CUSTOM_AGENT_LIMITS, label: string) => {
    const { min, max } = CUSTOM_AGENT_LIMITS[field];
    const length = value.trim().length;
    if (length < min || length > max) errors.push(`${label} must be ${min}–${max} characters.`);
  };
  check(draft.name, 'name', 'Name');
  check(draft.job, 'job', 'One-line job');
  check(draft.role, 'role', 'Role');
  check(draft.never, 'never', 'Never');

  if (draft.templateId && !template) {
    errors.push('That starter template is not available.');
    return errors;
  }
  if (!template) {
    if (department && !department.gate_action && draft.gateMode !== 'advisory')
      errors.push(`${department.name ?? 'This department'} is read-only, so the agent only prepares work for you.`);
    return errors;
  }

  if (template.departmentId !== draft.departmentId || (department?.id && template.departmentId !== department.id)) {
    errors.push('That template belongs to another department. Choose it from that department instead.');
    return errors;
  }
  if (department && !department.gate_action && draft.gateMode !== 'advisory') {
    errors.push(`${department.name ?? 'This department'} is read-only, so the agent only prepares work for you.`);
  } else {
    const floor = templateGateFloor(template, department);
    if (GATE_STRENGTH[draft.gateMode] < GATE_STRENGTH[floor]) {
      const label = floor === 'always' ? 'every run to wait for you' : 'risky text to wait for you';
      errors.push(`This template requires ${label}. Choose that setting or a stricter one.`);
    }
  }
  const extraReads = draft.reads.filter((type) => !template.reads.includes(type));
  if (extraReads.length) {
    errors.push('This template only reads the signals listed in its contract. Remove the extra signals.');
  }
  if (!draft.never.trim().startsWith(template.never.trim())) {
    errors.push('Keep the template limits in “Never”. Add extra limits after them instead of replacing them.');
  }
  return errors;
}

/** Helpful nudges while editing. They do not block saving. */
export function customAgentBestPracticeWarnings(draft: CustomAgentDraft): string[] {
  const warnings: string[] = [];
  const role = draft.role.trim();
  const action = /\b(send|publish|pay|charge|transfer|delete|post|email)\b/i;
  const preparedAction =
    /\b(draft|write|prepare|suggest|summari[sz]e|review|list)\b[^.!?]{0,80}\b(send|publish|pay|charge|transfer|delete|post|email)\b/i;
  const negated = /\b(never|not|no|cannot|can't|do not|don't|without)\b/i;
  if (role && action.test(role) && !negated.test(role) && !preparedAction.test(role))
    warnings.push(
      'Headcount agents only prepare work: they cannot send, publish, pay, or post. Describe the draft they should write instead.',
    );
  if (role && role.length < 60)
    warnings.push('Describe one concrete deliverable so the agent knows exactly what to produce.');
  if (draft.never.trim().length < 30)
    warnings.push('Add specific things this agent must never promise, invent, or do.');
  return warnings;
}
