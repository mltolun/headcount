import type { CustomAgentDraft } from './agent-config';
import type { GateMode } from './agents';
import type { SignalType } from './catalog';

/**
 * A ready-made custom agent. Templates follow the same best practices as the built-in roles: one clear job,
 * an explicit limit, a safe approval default, and only the signals the work needs.
 */
export interface AgentTemplate {
  id: string;
  label: string;
  summary: string;
  bestFor: string;
  departmentId: string;
  name: string;
  job: string;
  role: string;
  never: string;
  gateMode: GateMode;
  reads: SignalType[];
  week: boolean;
  guidancePlaceholder: string;
  exampleInput: string;
  version: number;
}

export const AGENT_TEMPLATES: AgentTemplate[] = [
  {
    id: 'ticket-tagger',
    label: 'Ticket tagger',
    summary: 'Reads each new ticket and names its likely cause in a few words.',
    bestFor: 'Support inboxes that need consistent triage labels.',
    departmentId: 'support',
    name: 'Ticket tagger',
    job: 'tags each new ticket by what caused it',
    role: 'Read the message and name the one likely cause in a few words, with up to two secondary causes. Point out possible bugs for the weekly review.',
    never: 'Invent a cause the message does not support.',
    gateMode: 'advisory',
    reads: [],
    week: false,
    guidancePlaceholder: 'What causes come up most? What labels do you want it to use?',
    exampleInput: 'Customer says: "I paid twice for the annual plan this morning."',
    version: 1,
  },
  {
    id: 'failure-analyst',
    label: 'Failure analyst',
    summary: 'Sums up what recent tickets say broke, with counts and one fix each.',
    bestFor: 'Weekly reviews of support themes and bugs.',
    departmentId: 'support',
    name: 'Failure analyst',
    job: 'sums up what recent tickets say broke',
    role: 'Review the recent tickets you are shown. Name the top causes with counts, how many customers were affected, and one concrete fix for each. Keep it short.',
    never: 'Invent causes, counts, or customers that are not in the signals.',
    gateMode: 'advisory',
    reads: ['ticket.created'],
    week: true,
    guidancePlaceholder: 'How far back should it look? What counts as a bug worth flagging?',
    exampleInput: 'Review the support tickets from the last week.',
    version: 1,
  },
  {
    id: 'help-doc-writer',
    label: 'Help doc writer',
    summary: 'Turns repeated support questions into draft help docs.',
    bestFor: 'Support teams whose help center is behind their inbox.',
    departmentId: 'support',
    name: 'Help doc writer',
    job: 'drafts help docs for repeat questions',
    role: 'Cluster the recent tickets you are shown into repeated questions. For each theme that appears three or more times, draft a short help doc with a clear title, steps, and a screenshot suggestion.',
    never: 'Invent product behavior, policies, or steps that are not supported by the tickets or notes.',
    gateMode: 'advisory',
    reads: ['ticket.created'],
    week: true,
    guidancePlaceholder: 'What does your help center already cover? How should a guide be structured?',
    exampleInput: 'Five customers asked how to switch from monthly to annual without losing their notes.',
    version: 1,
  },
  {
    id: 'demand-tracker',
    label: 'Demand tracker',
    summary: 'Sums up what customers keep asking for, ranked with counts.',
    bestFor: 'Deciding which question to answer, fix, or build next.',
    departmentId: 'research',
    name: 'Demand tracker',
    job: 'sums up what customers keep asking for',
    role: 'Cluster the customer questions and tickets you are shown into themes. Rank what keeps coming up, show counts, and label each as answer, fix, or build.',
    never: 'Count or describe anything you were not shown.',
    gateMode: 'advisory',
    reads: ['ticket.created', 'question.received'],
    week: true,
    guidancePlaceholder: 'Which themes matter most? What should it do with each theme?',
    exampleInput: 'Customers keep asking for SSO and CSV export.',
    version: 1,
  },
  {
    id: 'review-reader',
    label: 'Review reader',
    summary: 'Groups customer messages into themes, with praise and complaints.',
    bestFor: 'Monthly product or content planning.',
    departmentId: 'research',
    name: 'Review reader',
    job: 'sorts customer messages into themes',
    role: 'Cluster the customer messages you are shown into themes. Note what people praise and what they complain about, with counts and representative quotes only when they appear in the input.',
    never: 'Invent quotes, customers, or counts that are not in the signals.',
    gateMode: 'advisory',
    reads: ['question.received'],
    week: true,
    guidancePlaceholder: 'Which themes matter most? What should it do with each theme?',
    exampleInput: 'Customers wrote about prices, school schedules, and exporting data.',
    version: 1,
  },
  {
    id: 'followup-writer',
    label: 'Follow-up writer',
    summary: 'Drafts a useful follow-up to an unanswered sales thread.',
    bestFor: 'Keeping a conversation going without pressuring the lead.',
    departmentId: 'sales',
    name: 'Follow-up writer',
    job: 'drafts follow-ups to unanswered threads',
    role: 'Draft a short next message for the conversation you are given. Add one useful new point and ask one easy question.',
    never: 'Offer a price, discount, or terms the notes do not give, or press someone who said no.',
    gateMode: 'screened',
    reads: ['lead.added'],
    week: false,
    guidancePlaceholder: 'What do you offer, and on what terms? How often do you follow up?',
    exampleInput: 'A school asked about group pricing last week and has not replied yet.',
    version: 1,
  },
  {
    id: 'lead-qualifier',
    label: 'Lead qualifier',
    summary: 'Turns a raw lead into a short brief and one useful question.',
    bestFor: 'Inbound enquiries that need a quick read before replying.',
    departmentId: 'sales',
    name: 'Lead qualifier',
    job: 'summarises each new lead and suggests the next question',
    role: 'Read each new lead you are shown. Summarise who they are, what they asked for, and how well they fit. Suggest one specific next question to ask them.',
    never: 'Invent facts about the person or their company that are not in the lead.',
    gateMode: 'advisory',
    reads: ['lead.added'],
    week: false,
    guidancePlaceholder: 'Who is a good fit? What do you need to know before the first call?',
    exampleInput: 'A 12-person school asks whether the annual plan includes onboarding.',
    version: 1,
  },
  {
    id: 'newsletter-writer',
    label: 'Newsletter writer',
    summary: 'Drafts a short newsletter from what customers actually ask.',
    bestFor: 'A regular email that stays grounded in real questions.',
    departmentId: 'content',
    name: 'Newsletter writer',
    job: 'drafts a short newsletter from customer questions',
    role: 'Draft a short newsletter from the customer questions and tickets you are shown. Pick one theme, explain why it matters, give one concrete example, and stop before sending.',
    never: 'Invent quotes, news, or figures that are not in the signals or notes. Do not send or publish anything.',
    gateMode: 'always',
    reads: ['question.received', 'ticket.created'],
    week: true,
    guidancePlaceholder: 'Who reads the newsletter? How should it sound, and how long should it be?',
    exampleInput: 'This month customers asked about prices, schedules, and exporting their notes.',
    version: 1,
  },
  {
    id: 'subscription-auditor',
    label: 'Subscription auditor',
    summary: 'Spots duplicate or unused paid tools in recent charges.',
    bestFor: 'A monthly check of software spending.',
    departmentId: 'finance',
    name: 'Subscription auditor',
    job: 'finds paid tools that look unused or duplicated',
    role: 'Review the charges you are shown. List recurring or duplicate tools, flag anything unusual, and note what to check before cancelling. Do not cancel or pay anything.',
    never: 'Give tax advice, or say a tool is unused without evidence in the charges or notes.',
    gateMode: 'advisory',
    reads: ['charge.created'],
    week: true,
    guidancePlaceholder: 'Which tools must stay? What counts as unused for you?',
    exampleInput: 'This month: Figma twice on the same day, AWS, Linear, and Loom.',
    version: 1,
  },
  {
    id: 'invoice-reminder',
    label: 'Invoice reminder',
    summary: 'Drafts a clear overdue-invoice reminder from details you paste.',
    bestFor: 'Collecting late invoices without writing each email by hand.',
    departmentId: 'finance',
    name: 'Invoice reminder',
    job: 'drafts polite reminders for overdue invoices',
    role: 'Draft a short, polite payment reminder for the overdue invoice details you are given. Include the invoice, amount, due date, and one clear next step. Stop before sending.',
    never: 'Invent an amount, invoice, or due date that was not given. Do not send the reminder.',
    gateMode: 'always',
    reads: [],
    week: false,
    guidancePlaceholder: 'How firm should reminders be? What payment link or next step should they mention?',
    exampleInput: 'Invoice #1042 for Acme, EUR 480.00, due 12 December, 8 days overdue.',
    version: 1,
  },
];

export function getAgentTemplate(id: string | null | undefined): AgentTemplate | undefined {
  if (!id) return undefined;
  return AGENT_TEMPLATES.find((template) => template.id === id);
}

/** Fill a custom agent draft from a template, respecting a department that cannot carry out actions. */
export function templateDraft(
  template: AgentTemplate,
  department?: { gate_action?: string | null } | null,
): CustomAgentDraft {
  return {
    departmentId: template.departmentId,
    name: template.name,
    job: template.job,
    role: template.role,
    never: template.never,
    gateMode: department && !department.gate_action ? 'advisory' : template.gateMode,
    reads: [...template.reads],
    week: template.week,
    templateId: template.id,
  };
}
