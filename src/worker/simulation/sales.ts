import { type Ctx, type Simulated } from './context';

const OFFER_PATTERN = /offer|discount|pricing|price|launch|promo|%\s*off/i;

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
