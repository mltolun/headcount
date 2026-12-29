import { DEFAULT_CUSTOM_NEVER } from './agent-config';
import { getAgentTemplate } from './agent-templates';
import type { SignalType } from './catalog';
import type { Agent } from './types';

export { DEFAULT_CUSTOM_NEVER } from './agent-config';

/**
 * What the code knows about each seeded agent. The agents themselves live in the database.
 *
 * always:   every run is held, because the job itself is the gated action.
 * screened: live runs are held if their text touches the gated subject, even when the model says no gate is needed.
 *           With strict_gates on, which is the default, every live run is held.
 * advisory: the agent only prepares or reads; held when the model asks, or when its answer is malformed.
 *
 * reads:    the recent signals a live run is shown, beyond the input. Keep it to what the job needs: signals hold
 *           customer details, and an agent that writes to someone else could repeat them.
 */
export type GateMode = 'always' | 'screened' | 'advisory';

export interface AgentProfile {
  gate: GateMode;
  /** Placeholder text for the optional run input. */
  hint: string;
  reads: SignalType[];
  /** Shown everything from the last seven days, up to a limit, instead of the 8 newest. */
  week?: true;
  /** What the agent does. Fixed, because its approval rule is written for this job. */
  role: string;
  /** What it must not do, whatever the owner's guidance says. */
  never: string;
  /** Questions that help the owner write guidance. */
  ask: string;
  /** What there must be before this agent is worth adding. */
  needs: string;
}

const PROFILES: Record<string, AgentProfile> = {
  'support-reply': {
    gate: 'screened',
    role: 'Draft a reply to the person who wrote. Answer what your notes and the message let you answer, and say plainly what you do not know. In the summary, name what caused the message in a few words.',
    never: 'Promise a refund, a date, or anything your notes do not say.',
    ask: 'What do people usually ask, and what is the right answer? How should replies sound? What must it never promise?',
    needs: 'People who write to you',
    hint: 'e.g. Customer says she was charged twice for the annual plan and wants a refund.',
    reads: [],
  },
  'content-idea': {
    gate: 'advisory',
    role: 'Turn real questions into one or two ideas for something to publish: who it is for, what it answers, and the best form.',
    never: 'Invent quotes or figures.',
    ask: 'Who do you write for, and where do you publish?',
    needs: 'Questions from customers',
    hint: 'e.g. “How do I get my team to log customer notes?”',
    reads: ['question.received'],
  },
  'content-draft': {
    gate: 'always',
    role: 'Write a post, guide, or help page that is ready for the owner to edit: plain words, short sentences, and concrete examples from the input and notes.',
    never: 'Publish, or state facts that are not in the input or notes. Mark what the owner has to fill in.',
    ask: 'How do you sound? Paste a paragraph you like. What do you never write about?',
    needs: 'Topics, and your writing style in the notes',
    hint: 'e.g. a post about answering support emails faster.',
    reads: ['question.received'],
  },
  'sales-first-touch': {
    gate: 'screened',
    role: 'Draft a short message to a possible customer: a first message, or a follow-up to the conversation you are given. Say one way you can help and ask one easy question. In the summary, say who they are and what they seem to need.',
    never: 'Offer a price, a discount, or terms that the notes do not give, or press someone who said no.',
    ask: 'What do you offer, and on what terms? What must it never offer? How often do you follow up?',
    needs: 'Leads or enquiries',
    hint: 'Mention “offer” or “price” to see it ask for approval.',
    reads: ['lead.added'],
  },
  'research-brief': {
    gate: 'advisory',
    role: 'Write one page for the owner from the events of the last week: what came up most, with counts, what looks broken, what needs a decision, and what to watch. Include any figures you are given.',
    never: 'Count, compare, or report anything you were not shown.',
    ask: 'What do you want to know every week? What are you already working on?',
    needs: 'A week of messages or other events',
    hint: 'Leave blank for the usual review, or paste figures to include.',
    reads: ['ticket.created', 'question.received', 'lead.added', 'charge.created'],
    week: true,
  },
  'finance-invoices': {
    gate: 'always',
    role: 'Draft the invoices and reminders you are asked for, with the customer, amount, and due date exactly as given.',
    never: 'Work out an amount yourself or fill in one that is missing.',
    ask: 'What are your payment terms, and how should a reminder sound?',
    needs: 'What to invoice, which you paste',
    hint: 'e.g. Invoice Orchard Health 400 euros, due 15 January.',
    reads: [],
  },
  'finance-charges': {
    gate: 'advisory',
    role: 'Suggest a category for each charge or paid tool you are given. Point out possible duplicates, unusual amounts, and tools that look unused.',
    never: 'Give tax advice, or call a tool unused without a reason in the input.',
    ask: 'Which categories do you use? Which tools must stay?',
    needs: 'Charges from your bank or card',
    hint: 'Leave blank to sort the newest charges, or paste your list of paid tools.',
    reads: ['charge.created'],
  },
};

/** Agents without a profile were removed from the product. They stay in the database for their past work only. */
export const AGENT_PROFILES: Record<string, AgentProfile | undefined> = PROFILES;

/** The profile for any agent: a built-in one or one configured by the owner. */
export function profileOf(
  agent: Pick<Agent, 'id' | 'custom' | 'role' | 'never' | 'gate_mode' | 'reads' | 'week' | 'template_id'>,
): AgentProfile | undefined {
  if (!agent.custom) return AGENT_PROFILES[agent.id];
  const reads = (agent.reads ?? []).filter((type): type is SignalType =>
    ['ticket.created', 'question.received', 'lead.added', 'charge.created'].includes(type),
  );
  const template = getAgentTemplate(agent.template_id);
  return {
    gate: agent.gate_mode ?? 'always',
    hint: template?.exampleInput ?? 'e.g. paste one real example for this agent',
    reads,
    ...(agent.week ? { week: true as const } : {}),
    role: agent.role || 'Do the job described by your name and guidance.',
    never: agent.never || DEFAULT_CUSTOM_NEVER,
    ask: template?.guidancePlaceholder ?? 'How should it do its job? What should it never do?',
    needs: 'A case or schedule that gives it work',
  };
}

/** The agents whose job starts with each type of event. The first is the one that answers. */
export const STARTED_BY: Record<SignalType, string[]> = {
  'ticket.created': ['support-reply'],
  'question.received': ['content-idea'],
  'lead.added': ['sales-first-touch'],
  'charge.created': ['finance-charges'],
};
