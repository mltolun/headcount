import { formatMoney } from '@shared/money';
import { amountFrom, type Ctx, type Simulated } from './context';

const REFUND_PATTERN = /refund|charged twice|double[- ]charge|duplicate charge|money back|credit/i;

/** The customer and amount named in the run's own signal or input, so simulated work never invents them. */
function customerFrom(c: Ctx): { name: string; first: string } {
  const name = c.signal?.subject || (c.customInput ? 'the customer' : 'Maya Chen');
  return { name, first: name === 'the customer' ? 'there' : name.split(' ')[0]! };
}

export function replySim(c: Ctx): Simulated {
  const { name, first } = customerFrom(c);
  const refund = c.customInput ? REFUND_PATTERN.test(c.input) : c.seed % 2 === 0;
  if (refund) {
    const found = c.customInput ? amountFrom(c.input) : { cents: 4900, currency: 'USD' };
    const amount = found?.cents ?? null;
    const shown = found ? formatMoney(found.cents, found.currency, true) : '';
    const label = found ? `${shown} refund` : 'refund';
    return {
      summary: `Drafted a reply to ${name} and prepared a ${label} for your approval.`,
      output: `${name} is asking for money back. I drafted a reply that confirms we are looking at the charge and prepared the ${label}.${amount === null ? ' No amount was given, so please confirm it before approving.' : ''}\n\nNothing is refunded until you approve it.`,
      gate: {
        type: 'refund',
        title: found ? `Refund ${shown} to ${name}` : `Refund ${name} (confirm the amount)`,
        description: c.customInput
          ? `Requested in: “${c.input.slice(0, 200)}”`
          : 'Duplicate annual charge. Refund the second charge.',
        amount_cents: amount,
        currency: found?.currency ?? null,
      },
      artifacts: [
        {
          kind: 'ticket_reply',
          title: `Draft reply to ${name}`,
          body: `Hi ${first},\n\nThanks for writing in, and I’m sorry about the trouble with this charge. I’ve asked for the ${label} to be reviewed, and I’ll confirm as soon as it is done.\n\nYour account stays active in the meantime.\n\n— Support`,
        },
      ],
    };
  }
  const question = c.signal?.title || (c.customInput ? c.input.slice(0, 80) : 'Importing notes from a spreadsheet');
  return {
    summary: `Drafted a reply to ${name} about “${question}”. No money involved.`,
    output: 'Drafted a short answer from the help center. No refund, credit, or approval needed.',
    gate: null,
    artifacts: [
      {
        kind: 'ticket_reply',
        title: `Reply to ${name}`,
        body: `Hi ${first},\n\nThanks for asking about “${question}”. Here is the short answer, with the steps from our help center below.\n\nReply here if anything is unclear.\n\n— Support`,
      },
    ],
  };
}
