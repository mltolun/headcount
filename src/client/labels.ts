import type { SignalType } from '@shared/catalog';

export function eventTypeLabel(type: string): string {
  switch (type) {
    case 'ticket.created':
      return 'New ticket';
    case 'question.received':
      return 'Customer question';
    case 'lead.added':
      return 'New lead';
    case 'charge.created':
      return 'New charge';
    default:
      return type;
  }
}

export function eventTypeDescription(type: string): string {
  switch (type) {
    case 'ticket.created':
      return 'A customer wrote in.';
    case 'question.received':
      return 'A customer asked something worth writing about.';
    case 'lead.added':
      return 'Someone may want to buy.';
    case 'charge.created':
      return 'Your business card was charged.';
    default:
      return '';
  }
}

export const SIGNAL_SAMPLES: Record<SignalType, { subject: string; title: string; body: string }> = {
  'ticket.created': {
    subject: 'Maya Chen',
    title: 'Charged twice for the annual plan',
    body: 'I upgraded last week and see two $240 charges on my card. Please refund the duplicate.',
  },
  'question.received': {
    subject: 'Devon (customer call)',
    title: 'How do I get my team to write down customer notes?',
    body: 'We use Notion and Slack, but nobody writes down what customers say.',
  },
  'lead.added': {
    subject: 'Helio Support',
    title: 'Helio Support is hiring a support lead',
    body: '14 people. Their support team doubled this quarter.',
  },
  'charge.created': {
    subject: 'Figma',
    title: 'Figma, $45.00',
    body: 'Monthly seats. The same charge appeared twice this week.',
  },
};

const ACTIVITY_LABEL: Record<string, string> = {
  'auth.login': 'Signed in',
  'auth.setup': 'Passcode created',
  'run.requested': 'Run requested',
  'run.completed': 'Run finished',
  'run.failed': 'Run failed',
  'run.cancelled': 'Run cancelled',
  'run.recovered': 'Runs restarted',
  'approval.requested': 'Approval requested',
  'spot_check.requested': 'Spot check requested',
  approved: 'Approved',
  rejected: 'Rejected',
  evaluated: 'Rated',
  'agent.added': 'Agent given work',
  'agent.created': 'Custom agent created',
  'agent.removed': 'Agent removed',
  'case.created': 'Case configured',
  'event.unassigned': 'Event taken from agent',
  'agent.updated': 'Agent changed',
  'autonomy.changed': 'Autonomy changed',
  'notes.updated': 'Notes changed',
  'settings.updated': 'Settings changed',
  'source.created': 'Tool added',
  'source.removed': 'Tool removed',
  'signal.received': 'Signal received',
  'signals.imported': 'Signals imported',
  'schedule.initialized': 'Schedule set',
  'schedule.enqueued': 'Scheduled run',
  'action.delivered': 'Action sent',
  'action.failed': 'Action not sent',
  'demo.cleared': 'Demo removed',
  seeded: 'Demo loaded',
};

const ACTOR_LABEL: Record<string, string> = {
  owner: 'You',
  system: 'Headcount',
  scheduler: 'Schedule',
  signal: 'Signal',
};

export const activityLabel = (action: string) => ACTIVITY_LABEL[action] ?? action.replace(/[._]/g, ' ');
export const actorLabel = (actor: string) => ACTOR_LABEL[actor] ?? actor;
