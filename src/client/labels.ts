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
  'agent.improved': 'Guidance updated from feedback',
  'agent.improvement_dismissed': 'Feedback suggestion dismissed',
  'feedback.proposed': 'Feedback suggestion ready',
  'feedback.reviewed': 'Feedback reviewed',
  'feedback.failed': 'Feedback review failed',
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
  'demo.cleared': 'Demo removed',
  seeded: 'Demo loaded',
};

const ACTOR_LABEL: Record<string, string> = {
  owner: 'You',
  system: 'Headcount',
  scheduler: 'Schedule',
  signal: 'Signal',
  coach: 'Feedback coach',
};

export const activityLabel = (action: string) => ACTIVITY_LABEL[action] ?? action.replace(/[._]/g, ' ');
export const actorLabel = (actor: string) => ACTOR_LABEL[actor] ?? actor;
