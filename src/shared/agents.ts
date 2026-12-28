import type { SignalType } from './catalog';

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
type GateMode = 'always' | 'screened' | 'advisory';

export interface AgentProfile {
  gate: GateMode;
  /** Placeholder text for the optional run input. */
  hint: string;
  reads: SignalType[];
}

const agent = (gate: GateMode, hint: string, ...reads: SignalType[]): AgentProfile => ({ gate, hint, reads });

export const AGENT_PROFILES: Record<string, AgentProfile> = {
  'support-reply': agent(
    'screened',
    'e.g. Customer says she was charged twice for the annual plan and wants a refund.',
  ),
  'support-tag': agent('advisory', 'e.g. Ticket: “Notion export spins forever after 50 notes.”'),
  'support-docs': agent(
    'advisory',
    'Leave blank to scan the last 14 days, or name a repeated question.',
    'ticket.created',
    'question.received',
  ),
  'support-weekly': agent('advisory', 'Leave blank for the standard weekly failure report.', 'ticket.created'),
  'content-idea': agent('advisory', 'e.g. “How do I get my team to log customer notes?”', 'question.received'),
  'content-draft': agent('always', 'e.g. a post about answering support emails faster.', 'question.received'),
  'content-image': agent('always', 'e.g. visual for “Answer first. Polish later.”'),
  'content-clips': agent('always', 'e.g. a long video about building in public.'),
  'sales-list': agent('advisory', 'Leave blank for this week’s ideal-customer list.', 'lead.added'),
  'sales-research': agent('advisory', 'e.g. Helio Support — support team doubled this quarter.'),
  'sales-first-touch': agent('screened', 'Mention “offer” or “price” to see it ask for approval.', 'lead.added'),
  'sales-followup': agent('screened', 'Leave blank to follow up every unanswered thread.', 'lead.added'),
  'research-pricing': agent('advisory', 'Leave blank to check competitor prices.'),
  'research-reviews': agent('advisory', 'Leave blank to read new reviews in the category.'),
  'research-voice': agent(
    'advisory',
    'Leave blank to group this week’s customer questions.',
    'ticket.created',
    'question.received',
  ),
  'research-brief': agent(
    'advisory',
    'Leave blank for the standard Monday brief.',
    'ticket.created',
    'question.received',
    'lead.added',
    'charge.created',
  ),
  'finance-invoices': agent('always', 'Leave blank to prepare this week’s invoice batch.'),
  'finance-charges': agent('advisory', 'Leave blank to sort the newest card charges.', 'charge.created'),
  'finance-tools': agent('advisory', 'Leave blank to audit paid tools against usage.', 'charge.created'),
  'finance-weekly': agent('advisory', 'Leave blank for the weekly finance snapshot.', 'charge.created'),
};
