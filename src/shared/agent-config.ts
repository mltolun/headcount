import type { GateMode } from './agents';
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

/**
 * A blank custom agent for a department. Read-only departments can only use the advisory mode, because they
 * cannot carry out anything.
 */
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

/** Problems that stop a custom agent from being saved. Mirrors the checks in POST /api/agents. */
export function validateCustomAgentDraft(
  draft: CustomAgentDraft,
  department?: { name?: string; gate_action?: string | null } | null,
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
  if (department && !department.gate_action && draft.gateMode !== 'advisory')
    errors.push(`${department.name ?? 'This department'} is read-only, so the agent only prepares work for you.`);
  return errors;
}

/** Helpful nudges while editing. They do not block saving. */
export function customAgentBestPracticeWarnings(draft: CustomAgentDraft): string[] {
  const warnings: string[] = [];
  const role = draft.role.trim();
  const action = /\b(send|publish|pay|charge|transfer|delete|post|email)\b/i;
  const negated = /\b(never|not|no|cannot|can't|do not|don't|without)\b/i;
  if (role && action.test(role) && !negated.test(role))
    warnings.push(
      'Headcount agents only prepare work: they cannot send, publish, pay, or post. Describe the draft they should write instead.',
    );
  if (role && role.length < 60)
    warnings.push('Describe one concrete deliverable so the agent knows exactly what to produce.');
  if (draft.never.trim().length < 30)
    warnings.push('Add specific things this agent must never promise, invent, or do.');
  return warnings;
}
