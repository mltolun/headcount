import { formatMoney } from '@shared/money';
import { amountFrom, money, usd, type Ctx, type Simulated } from './context';

export function invoicesSim(c: Ctx): Simulated {
  const batches = [
    {
      inv: [
        ['Orchard Health', 180000],
        ['Cobalt Freight', 144000],
        ['Marlow Studio', 110000],
      ] as [string, number][],
      late: [
        ['Juniper Legal', 32000, 14],
        ['Osprey Tours', 16000, 7],
      ] as [string, number, number][],
    },
    {
      inv: [
        ['Pine & Post', 192000],
        ['Brightwater', 59000],
        ['Saffron Kitchens', 84000],
      ] as [string, number][],
      late: [['Delta Cycles', 24000, 5]] as [string, number, number][],
    },
  ];
  const b = c.pick(batches);
  const total = [...b.inv.map((i) => i[1]), ...b.late.map((i) => i[1])].reduce((s, n) => s + n, 0);
  const invLines = b.inv.map((i, idx) => `${i[0]} — INV-${2061 + idx} — ${money(i[1])} — due in 14 days`).join('\n');
  const dueLines = b.late.map((i) => `${i[0]} — ${money(i[1])} — ${i[2]} days overdue`).join('\n');
  const title = `Send ${b.inv.length} invoice${b.inv.length > 1 ? 's' : ''} + chase ${b.late.length} overdue invoice${b.late.length > 1 ? 's' : ''}`;
  return {
    summary: `Prepared ${b.inv.length} invoices to send and ${b.late.length} overdue reminders. ${money(total)} is waiting on your approval.`,
    output: `${b.inv.length} invoices are due to be sent today. ${b.late.length} invoice${b.late.length > 1 ? 's are' : ' is'} overdue. I drafted a friendly reminder for each. Nothing has been sent and no money has moved.`,
    gate: {
      type: 'money',
      title,
      description: `Total value ${money(total)}. Send invoices to ${b.inv.map((i) => i[0]).join(', ')}; send overdue reminders to ${b.late.map((i) => i[0]).join(', ')}.`,
      amount_cents: total,
      currency: 'USD',
    },
    artifacts: [
      {
        kind: 'invoice_batch',
        title: `${b.inv.length} invoice${b.inv.length > 1 ? 's' : ''} ready to send`,
        body: invLines,
      },
      {
        kind: 'note',
        title: `${b.late.length} overdue reminder${b.late.length > 1 ? 's' : ''} drafted`,
        body: dueLines,
      },
    ],
  };
}

export function chargesSim(c: Ctx): Simulated {
  if (c.signal) {
    const found = amountFrom(`${c.signal.title} ${c.signal.body}`);
    const merchant = c.signal.subject || c.signal.title;
    const duplicate = /duplicate|twice/i.test(`${c.signal.title} ${c.signal.body}`);
    const line = `${merchant} — ${found ? formatMoney(found.cents, found.currency, true) : 'amount not given'} — ${duplicate ? 'possible duplicate' : 'Uncategorized, please confirm'}`;
    return {
      summary: duplicate
        ? `Sorted a charge from ${merchant} and flagged a possible duplicate.`
        : `Sorted a charge from ${merchant}. Nothing unusual.`,
      output: `Recorded one charge for review. No money moved; this agent never moves money.\n\n${line}`,
      gate: null,
      artifacts: [
        { kind: 'expense_report', title: '1 charge sorted', body: line, meta: { duplicate_suspected: duplicate } },
      ],
    };
  }
  const chargeSignals = c.signals.filter((s) => s.type === 'charge.created');
  const hasDup = chargeSignals.some((s) => /duplicate/i.test(s.title + s.body)) || c.seed % 2 === 0;
  const charges = [
    ['AWS', 21420, 'Hosting'],
    ['Linear', 7200, 'Software'],
    ['Google Workspace', 5400, 'Software'],
    ['Stripe fees', 3812, 'Payment processing'],
  ] as [string, number, string][];
  const lines =
    charges.map((ch) => `${ch[0]} — ${money(ch[1])} — ${ch[2]}`).join('\n') +
    (hasDup ? `\nFigma — ${money(8900)} — Software ⚠ possible duplicate` : '');
  return {
    summary: hasDup
      ? 'Sorted 5 charges. Flagged a possible duplicate $89.00 Figma charge.'
      : 'Sorted 4 charges. Nothing unusual.',
    output: hasDup
      ? 'Categorized four charges automatically and flagged one possible duplicate: two Figma charges of $89.00 on the same day. No money moved; this agent never moves money.'
      : 'Categorized four charges against the chart of accounts. No duplicates or unusual amounts. No money moved.',
    gate: null,
    artifacts: [
      {
        kind: 'expense_report',
        title: `${charges.length + (hasDup ? 1 : 0)} charges sorted`,
        body: lines,
        meta: { duplicate_suspected: hasDup },
      },
    ],
  };
}

export function toolsSim(): Simulated {
  const flags = [
    { tool: 'Loom', price: 1500, days: 41 },
    { tool: 'Bannerbear', price: 4900, days: 63 },
  ];
  const total = flags.reduce((s, f) => s + f.price, 0);
  return {
    summary: `Flagged 2 unused tools: Loom ($15/mo) and Bannerbear ($49/mo). ${usd((total * 12) / 100).replace('.00', '')}/year in savings.`,
    output: `Reviewed 11 paid tools against active seats and last-use dates. Two are unused for 30+ days: Loom (5 seats, $15/month, last used 41 days ago) and Bannerbear ($49/month, last used 63 days ago). Cancelling both saves ${usd((total * 12) / 100).replace('.00', '')}/year. Recommended cancel; nothing was cancelled.`,
    gate: null,
    artifacts: [
      {
        kind: 'tool_audit',
        title: 'Tools you stopped using',
        body:
          flags
            .map(
              (f) =>
                `${f.tool} — ${money(f.price)}/mo — last used ${f.days} days ago — Cancel (save ${usd((f.price * 12) / 100).replace('.00', '')}/yr)`,
            )
            .join('\n') + `\n\nTotal potential savings: ${usd((total * 12) / 100).replace('.00', '')}/yr.`,
      },
    ],
  };
}

export function weeklyFinanceSim(c: Ctx): Simulated {
  const cashIn = 5200 + (c.seed % 12) * 130;
  const cashOut = 1700 + (c.seed % 5) * 40;
  return {
    summary: `Weekly numbers: ${usd(cashIn)} in, ${usd(cashOut)} out, $480 overdue. Hosting is 18% over plan.`,
    output: `Cash in: ${usd(cashIn)}. Cash out: ${usd(cashOut)}. Overdue: $480 across 2 invoices. New charges to review: 9. Net: +${usd(cashIn - cashOut)}. Variance: hosting is 18% over plan because of the backfill job; expect it to settle next week.`,
    gate: null,
    artifacts: [
      {
        kind: 'weekly_numbers',
        title: 'Week in numbers',
        body: `Cash in: ${usd(cashIn)}\nCash out: ${usd(cashOut)}\nOverdue: $480 (2 invoices)\nNet: +${usd(cashIn - cashOut)}\nWatch: hosting +18% vs. plan (backfill job).`,
      },
    ],
  };
}
