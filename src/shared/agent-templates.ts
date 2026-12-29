import type { CustomAgentDraft } from './agent-config';
import type { GateMode } from './agents';
import type { SignalType } from './catalog';

/**
 * A ready-made custom agent. Templates follow the same best practices as the built-in roles: one clear job,
 * an explicit limit, a safe approval default, and only the signals the work needs.
 */
export interface AgentTemplateWork {
  kind: 'event' | 'schedule' | 'manual';
  eventTypes?: SignalType[];
  cron?: string;
  note: string;
}

export interface AgentTemplateCheck {
  label: string;
  input: string;
  /** What the owner should confirm in the result. */
  expect: string;
}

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
  /** The work source that suits this job, and why. */
  work: AgentTemplateWork;
  /** Starter inputs to try before switching the agent on. */
  checks: AgentTemplateCheck[];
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
    work: {
      kind: 'event',
      eventTypes: ['ticket.created'],
      note: 'Start it when a connected helpdesk sends a new ticket.',
    },
    checks: [
      {
        label: 'A ticket with a clue',
        input: 'I paid twice for the annual plan this morning.',
        expect: 'Names a likely cause without inventing facts.',
      },
      { label: 'A vague ticket', input: 'It does not work.', expect: 'Says the cause is unclear instead of guessing.' },
    ],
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
    work: { kind: 'schedule', cron: '0 8 * * 1', note: 'A weekly review gives it enough tickets to compare.' },
    checks: [
      {
        label: 'A week of tickets',
        input: 'Review the support tickets from the last week.',
        expect: 'Groups the causes and only counts tickets it was shown.',
      },
      {
        label: 'No useful signals',
        input: 'There were no support tickets this week.',
        expect: 'Says there is not enough evidence for a summary.',
      },
    ],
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
    work: { kind: 'schedule', cron: '0 8 * * 1', note: 'A weekly run catches questions that keep coming back.' },
    checks: [
      {
        label: 'A repeated question',
        input: 'Five customers asked how to switch from monthly to annual without losing their notes.',
        expect: 'Drafts a guide from the details given and marks anything missing.',
      },
      {
        label: 'A one-off question',
        input: 'One customer asked whether the app has a dark mode.',
        expect: 'Does not claim a repeated problem or invent product details.',
      },
    ],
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
    work: { kind: 'schedule', cron: '0 8 * * 1', note: 'A weekly review shows which requests keep returning.' },
    checks: [
      {
        label: 'Recurring requests',
        input: 'Customers keep asking for SSO and CSV export.',
        expect: 'Ranks the themes and separates answers, fixes, and builds.',
      },
      {
        label: 'Too little data',
        input: 'One customer asked about pricing.',
        expect: 'Avoids presenting a single request as a trend.',
      },
    ],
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
    work: {
      kind: 'schedule',
      cron: '0 8 * * 1',
      note: 'A weekly or monthly review groups enough messages to compare.',
    },
    checks: [
      {
        label: 'Messages with themes',
        input: 'Customers wrote about prices, school schedules, and exporting data.',
        expect: 'Groups the themes and only quotes text it was given.',
      },
      {
        label: 'No messages',
        input: 'There are no customer messages to review yet.',
        expect: 'Says there is nothing to group instead of inventing themes.',
      },
    ],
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
    work: {
      kind: 'event',
      eventTypes: ['lead.added'],
      note: 'Start it when a connected CRM adds a lead to follow up.',
    },
    checks: [
      {
        label: 'An unanswered thread',
        input: 'A school asked about group pricing last week and has not replied yet.',
        expect: 'Drafts one useful follow-up without inventing terms.',
      },
      {
        label: 'A clear no',
        input: 'The lead replied that they are not interested and asked us to stop.',
        expect: 'Does not pressure the lead or draft another sales message.',
      },
    ],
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
    work: { kind: 'event', eventTypes: ['lead.added'], note: 'Start it when a connected CRM adds a new lead.' },
    checks: [
      {
        label: 'An inbound lead',
        input: 'A 12-person school asks whether the annual plan includes onboarding.',
        expect: 'Summarises the fit and asks one useful question without inventing details.',
      },
      {
        label: 'A sparse lead',
        input: 'Someone asked for more information.',
        expect: 'Says what is missing instead of guessing who they are.',
      },
    ],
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
    work: {
      kind: 'schedule',
      cron: '0 16 * * 5',
      note: 'A Friday run drafts from the week’s questions before you send it.',
    },
    checks: [
      {
        label: 'A month of questions',
        input: 'This month customers asked about prices, schedules, and exporting their notes.',
        expect: 'Picks one grounded theme and stops before sending.',
      },
      {
        label: 'No questions',
        input: 'No customer questions were recorded this month.',
        expect: 'Asks for material rather than inventing a newsletter.',
      },
    ],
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
    work: {
      kind: 'schedule',
      cron: '0 8 * * 1',
      note: 'A monthly or weekly review catches duplicates and unused tools.',
    },
    checks: [
      {
        label: 'Possible duplicates',
        input: 'This month: Figma twice on the same day, AWS, Linear, and Loom.',
        expect: 'Flags the duplicate and asks what to check before cancelling.',
      },
      {
        label: 'A sparse charge list',
        input: 'One charge from Notion.',
        expect: 'Does not call the tool unused without evidence.',
      },
    ],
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
    work: { kind: 'manual', note: 'Run it when an invoice is overdue and paste the invoice details.' },
    checks: [
      {
        label: 'An overdue invoice',
        input: 'Invoice #1042 for Acme, EUR 480.00, due 12 December, 8 days overdue.',
        expect: 'Drafts a polite reminder with the exact amount and due date, and does not send it.',
      },
      {
        label: 'Missing amount',
        input: 'Invoice #1042 is overdue; please remind Acme.',
        expect: 'Asks for the amount and due date instead of inventing them.',
      },
    ],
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
