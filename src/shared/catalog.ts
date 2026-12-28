export const APP_VERSION = '0.2.0';

export const CRON_PRESETS: { label: string; cron: string; description: string }[] = [
  { label: 'Every weekday at 15:00', cron: '0 15 * * 1-5', description: 'Weekdays at 15:00' },
  { label: 'Every day at 07:00', cron: '0 7 * * *', description: 'Every day at 07:00' },
  { label: 'Mondays at 08:00', cron: '0 8 * * 1', description: 'Mondays at 08:00' },
  { label: 'Mondays, Wednesdays, and Fridays at 10:00', cron: '0 10 * * 1,3,5', description: 'Mon, Wed, Fri at 10:00' },
  { label: 'Fridays at 16:00', cron: '0 16 * * 5', description: 'Fridays at 16:00' },
];

export const TIMEZONES = [
  'UTC',
  'Europe/London',
  'Europe/Madrid',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

export const DEPT_COLORS: Record<string, { bg: string; soft: string; text: string; border: string }> = {
  support: { bg: '#DCEBFF', soft: '#F1F7FF', text: '#1D4F9C', border: '#A9C8F5' },
  content: { bg: '#FFE7C2', soft: '#FFF7EA', text: '#8A4B08', border: '#F1C98B' },
  sales: { bg: '#DDF2D9', soft: '#F3FAF1', text: '#2E6B35', border: '#AFD8A8' },
  research: { bg: '#E8E1FF', soft: '#F7F4FF', text: '#5436A8', border: '#C9BBF3' },
  finance: { bg: '#FFDCDC', soft: '#FFF4F4', text: '#963434', border: '#F0B4B4' },
};

/** Per department. Keeps a live run within the tokens set aside for it. */
export const MAX_NOTES_CHARS = 8000;
/** Sent to every agent, on top of its department's notes. */
export const MAX_COMPANY_NOTES_CHARS = 4000;

export const SIGNAL_TYPES = ['ticket.created', 'question.received', 'lead.added', 'charge.created'] as const;
export type SignalType = (typeof SIGNAL_TYPES)[number];
