import { type Ctx, type Simulated } from './context';

const OFFER_PATTERN = /offer|discount|pricing|price|launch|promo|%\s*off/i;

export function listSim(): Simulated {
  const accounts = [
    ['Helio Support', 'support team doubled; hiring a support lead', 'Strong'],
    ['Cedar Desk', 'recent seed round; public help center', 'Strong'],
    ['Loopside', 'raised team-plan price; review complaints about onboarding', 'Strong'],
    ['Plainly', 'hiring 2 support engineers', 'Strong'],
    ['Beacon HQ', 'switched from spreadsheets; 14 support agents', 'Strong'],
    ['Tidepool', 'new head of customer experience', 'Strong'],
    ['Quill', 'public roadmap mentions “voice of customer”', 'Strong'],
    ['Northstar Labs', '20 support seats; 4.1★ reviews mention slow replies', 'Strong'],
    ['Kite & Co', 'launched a help center last month', 'Strong'],
    ['Fern', 'founder posts about customer discovery calls', 'Strong'],
    ['Alder', 'one weak signal so far', 'Watch'],
    ['Moss', 'small team, growing support volume', 'Watch'],
  ];
  return {
    summary: 'Built a 20-account list scored by fit, with a timely trigger for each.',
    output: `Built a 20-account list. Ten are strong fits: support-led SaaS teams with 5–25 seats, a public hiring signal, or a recent pricing change. Excluded 6 current customers and 4 agencies. Each row has one specific trigger for the first touch.`,
    gate: null,
    artifacts: [
      {
        kind: 'lead_list',
        title: '20 accounts that fit',
        body:
          accounts.map((a, i) => `${i + 1}. ${a[0]} — ${a[2]}\n   Trigger: ${a[1]}`).join('\n') +
          '\n…plus 8 watch-list accounts.',
        meta: { strong_fits: 10, excluded: 10 },
      },
    ],
  };
}

export function researchLeadSim(c: Ctx): Simulated {
  const lead = c.signal ?? c.signals.find((s) => s.type === 'lead.added');
  const account = (c.signal || !c.customInput ? lead?.subject || lead?.title || 'Helio Support' : c.input)
    .split(/ — |: |\n/)[0]!
    .slice(0, 60);
  return {
    summary: `Researched ${account}: hiring a support lead and doubling the team.`,
    output: `Found one timely reason to reach out: ${account} is hiring a support lead and has doubled its support team this quarter. Their help center still routes unanswered questions to a shared inbox. Suggested opening line and two public sources included.`,
    gate: null,
    artifacts: [
      {
        kind: 'research_brief',
        title: `Account brief — ${account}`,
        body: `Why now: Support team doubled this quarter; hiring a support lead.\nLikely pain: Customer notes live in a shared inbox and are hard for product to search.\nOpening line: “I noticed ${account} is doubling its support team — and that your help docs still route unanswered questions to a shared inbox.”\nSources: careers page, help center (public).`,
      },
    ],
  };
}

export function firstTouchSim(c: Ctx): Simulated {
  const offer = OFFER_PATTERN.test(c.input) || (c.input.trim() === '' && c.seed % 3 === 0);
  const message = `Subject: The 47-note spreadsheet\n\nHi Priya,\n\nI noticed Helio Support doubled its team this quarter — and that your help docs still ask customers to “send us a note” instead of linking a source.\n\nFieldnote turns those scattered notes into tagged customer evidence your product team can search. Teams like yours usually cut repeat questions by a third in the first month.\n\nWorth a 15-minute look next week?${offer ? ' If you are planning annual seats before March, I can also share our launch offer.' : ''}\n\n— Alex at Fieldnote`;
  if (offer) {
    return {
      summary: 'Drafted first-touch messages for 20 accounts. Includes a new launch offer that needs your approval.',
      output:
        'Drafted 20 personalized first-touch emails using this week’s research. Each opens with a specific observation about the account and ends with one low-friction question. The last five emails reference a 15% annual launch offer, which is held until you approve it.',
      gate: {
        type: 'offer',
        title: 'Approve launch offer: 15% off annual plans',
        description:
          '15% off the first 12 months for new annual customers, capped at 25 seats. Applied to 5 first-touch drafts in this batch.',
      },
      artifacts: [{ kind: 'message', title: 'First touch — Priya Raman, Helio Support', body: message }],
    };
  }
  return {
    summary: 'Drafted 10 personalized first touches with no new pricing or offer.',
    output:
      'Wrote ten short first touches from this week’s research. Each opens with a specific observation and asks for a 15-minute conversation. No offers or prices mentioned, so no approval was needed.',
    gate: null,
    artifacts: [{ kind: 'message', title: 'First touch — Priya Raman, Helio Support', body: message }],
  };
}

export function followupSim(): Simulated {
  return {
    summary: 'Wrote 6 follow-ups. Each adds one new idea and stays under 80 words.',
    output:
      'Wrote follow-ups for six unanswered threads. Each references the original note, adds one useful idea instead of a “just bumping this”, and asks a single yes/no question. Two contacts had replied since the last scan and were skipped.',
    gate: null,
    artifacts: [
      {
        kind: 'followup',
        title: 'Follow-up — Cedar Desk',
        body: 'Subject: Re: A shorter Friday cleanup\n\nOne idea to add: we publish a one-page “what broke this week” note from tagged tickets every Monday. It takes ten minutes and stops our team re-litigating the same bugs.\n\nWant me to send the template? No call needed.\n\n— Alex',
      },
    ],
  };
}
