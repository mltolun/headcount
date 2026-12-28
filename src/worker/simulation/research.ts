import { type Ctx, type Simulated } from './context';

export function pricingSim(c: Ctx): Simulated {
  const changes = [
    {
      name: 'Notewell',
      from: '$29',
      to: '$35',
      note: 'Team plan, billed annually',
      extra: 'Included notes cut from 5,000 to 3,000.',
    },
    {
      name: 'Jotbase',
      from: '$39',
      to: '$44',
      note: 'Growth plan, billed monthly',
      extra: 'Added a $0.02 per-note overage.',
    },
    {
      name: 'Inkdesk',
      from: '$19',
      to: '$24',
      note: 'Starter plan, annual only',
      extra: 'Removed the free migration service.',
    },
  ];
  const ch = c.pick(changes);
  return {
    summary: `Checked 4 competitor pricing pages. One change: ${ch.name} moved its plan from ${ch.from} to ${ch.to}.`,
    output: `Checked four tracked competitor pricing pages. ${ch.name} moved from ${ch.from} to ${ch.to} (${ch.note}). ${ch.extra} No changes at the other three. This agent only reads.`,
    gate: null,
    artifacts: [
      {
        kind: 'pricing_table',
        title: 'Competitor pricing — weekly diff',
        body: `${ch.name} — plan: ${ch.from} → ${ch.to} (${ch.note})\n${ch.extra}\nSource: ${ch.name.toLowerCase().replaceAll(' ', '')}.example/pricing\n\nNo change: other 3 tracked pages.`,
        meta: { changed: ch.name, from: ch.from, to: ch.to },
      },
    ],
  };
}

export function reviewsSim(c: Ctx): Simulated {
  const total = 48 + (c.seed % 24);
  const a = Math.round(total * 0.31);
  const b = Math.round(total * 0.21);
  const d = Math.round(total * 0.13);
  return {
    summary: `Read ${total} new reviews. Top praise: fast setup. Top complaint: search misses synonyms.`,
    output: `Read ${total} new reviews in the customer-notes category. Praise clusters around fast setup (${a} mentions) and a lightweight feel (${Math.round(total * 0.25)}). Complaints cluster around search missing synonyms (${b}) and confusing CSV import errors (${d}). Two competitors were criticized for slow mobile apps — an opening for us. This agent only reads public reviews.`,
    gate: null,
    artifacts: [
      {
        kind: 'review_themes',
        title: `Review themes — ${total} reviews`,
        body: `Praise\n• Fast setup — ${a} mentions\n• Feels lightweight — ${Math.round(total * 0.25)} mentions\n• Helpful support — ${Math.round(total * 0.14)} mentions\n\nComplaints\n• Search misses synonyms — ${b} mentions\n• CSV import errors — ${d} mentions\n• No offline mode — ${Math.round(total * 0.08)} mentions\n\nOpening: mobile speed complaints for two competitors.`,
      },
    ],
  };
}

export function demandSim(): Simulated {
  return {
    summary: 'Top requests this week: better search (14), Notion sync (11), and CSV imports (8).',
    output: `Clustered the last 7 days of customer questions and feature requests. Search quality is the top theme with 14 mentions, followed by Notion sync (11) and CSV imports (8). Labelled each as answer (docs), fix (bug), or build (product bet).`,
    gate: null,
    artifacts: [
      {
        kind: 'demand_report',
        title: 'What customers keep asking for',
        body: '1. Search finds what I mean, not just what I type — 14 mentions — Build\n2. Two-way Notion sync — 11 mentions — Build (export fix first)\n3. CSV import errors — 8 mentions — Fix\n4. How to get the team to log notes — 5 mentions — Answer (post + template)',
      },
    ],
  };
}

export function briefSim(): Simulated {
  return {
    summary: 'Monday brief: Notewell pricing change, Notion export spike, and 2 decisions waiting on you.',
    output:
      'Three things changed: Notewell raised prices 21%; “Notion export” questions doubled; the new CSV import doc cut related tickets. Two decisions wait on you: approve the launch offer and the $49 refund for Maya. One number to watch: first-response time, now 48 seconds.',
    gate: null,
    artifacts: [
      {
        kind: 'brief',
        title: 'Monday brief',
        body: 'THREE THINGS THAT CHANGED\n1. Notewell raised its team plan 21% to $35/seat.\n2. “Notion export” questions doubled week over week.\n3. The new CSV import doc cut related tickets by 40%.\n\nTWO DECISIONS WAITING\n- Sales: launch offer, 15% off annual plans.\n- Support: refund $49 for a duplicate charge.\n\nONE NUMBER TO WATCH\nFirst-response time: 48 seconds (target: under 60).',
      },
    ],
  };
}
