import { type Ctx, type Simulated } from './context';

const LABELS: Record<string, string> = {
  'ticket.created': 'tickets',
  'question.received': 'questions',
  'lead.added': 'leads',
  'charge.created': 'charges',
};

/** Counts and quotes only what is in the workspace. */
export function briefSim(c: Ctx): Simulated {
  const since = new Date(Date.now() - 7 * 86_400_000).toISOString();
  const week = c.signals.filter((s) => s.created_at >= since);
  const counts = Object.entries(LABELS)
    .map(([type, label]) => ({ label, items: week.filter((s) => (s.kind ?? s.type) === type) }))
    .filter((group) => group.items.length);
  if (!counts.length)
    return {
      summary: 'Nothing arrived in the last 7 days, so there is nothing to review.',
      output: 'No events in the last 7 days.',
      gate: null,
      artifacts: [{ kind: 'brief', title: 'Weekly review', body: 'Nothing arrived in the last 7 days.' }],
    };
  const total = counts.map((g) => `${g.items.length} ${g.label}`).join(', ');
  return {
    summary: `This week: ${total}.`,
    output: `Reviewed the last 7 days: ${total}. This is a simulated review, so it lists the events without judging them.`,
    gate: null,
    artifacts: [
      {
        kind: 'brief',
        title: 'Weekly review',
        body: counts
          .map(
            (g) =>
              `**${g.items.length} ${g.label}**\n${g.items
                .slice(0, 3)
                .map((s) => `- ${s.title}`)
                .join('\n')}`,
          )
          .join('\n\n'),
      },
    ],
  };
}
