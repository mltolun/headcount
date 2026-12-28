import { formatMoney } from '@shared/money';
import { amountFrom, pickFrom, type Ctx, type Simulated } from './context';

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

export function tagSim(c: Ctx): Simulated {
  const ticket = c.signals.find((s) => s.type === 'ticket.created' && !REFUND_PATTERN.test(s.body));
  const titles = [
    'Notion export gets stuck',
    'How do I import from a spreadsheet?',
    'Switching from monthly to annual',
  ];
  const title = c.signal
    ? c.signal.title
    : c.customInput
      ? c.input.slice(0, 70)
      : ticket?.title || pickFrom(titles, c.seed);
  const root = /export|notion/i.test(title)
    ? { root: 'bug', second: 'integrations, exports', bug: 'yes — export stalls after 50 notes' }
    : /import|csv|spreadsheet/i.test(title)
      ? { root: 'how-to', second: 'imports, onboarding', bug: 'no' }
      : /charge|refund|billing|annual|monthly/i.test(title)
        ? { root: 'billing', second: 'plans, payments', bug: 'possible' }
        : { root: 'how-to', second: 'product question', bug: 'no' };
  return {
    summary: `Tagged “${title}” as ${root.root}. Secondary: ${root.second}.`,
    output: `One root cause: ${root.root}. Secondary tags: ${root.second}. Bug signal: ${root.bug}. No customer reply needed from this agent.`,
    gate: null,
    artifacts: [
      {
        kind: 'tags',
        title: `Tags — ${title}`,
        body: `Root cause: ${root.root}\nSecondary: ${root.second}\nBug signal: ${root.bug}\nSuggested owner: ${root.root === 'bug' ? 'Engineering' : root.root === 'billing' ? 'Finance + Support' : 'Docs'}`,
        meta: { tags: [root.root, ...root.second.split(', ')] },
      },
    ],
  };
}

export function docsSim(c: Ctx): Simulated {
  const questions = c.signals.filter((s) => s.type === 'question.received');
  const exportQs = questions.filter((q) => /notion|export|sheet|spreadsheet|csv/i.test(`${q.title} ${q.body}`));
  const notionFocused = exportQs.length >= 2 && exportQs.some((q) => /notion/i.test(q.title));
  const count = Math.max(3, exportQs.length + 2);
  const doc = notionFocused
    ? {
        topic: 'Export your notes to Notion',
        title: 'Export your notes to Notion',
        body: '# Export your notes to Notion\n\nSend your customer notes to a Notion database in four steps.\n\n1. Open **Settings → Integrations → Notion** and connect your workspace.\n2. Pick the database where notes should land.\n3. Choose which views to include — all notes, or one saved view.\n4. Select **Export now**, or turn on the weekly export.\n\n**If an export seems stuck**\nExports with more than 50 notes can take a few minutes. If it has been more than 10 minutes, disconnect and reconnect the integration, then retry.\n\n*Suggested screenshot: the Notion database picker with the weekly toggle on.*',
      }
    : {
        topic: 'Import your notes from a CSV',
        title: 'Import your notes from a CSV',
        body: '# Import your notes from a CSV\n\nBring notes from a spreadsheet into Fieldnote in three steps.\n\n1. Add three columns: `title`, `body`, `customer`.\n2. Open **Settings → Import → CSV** and choose the file.\n3. Preview the first five rows, then select **Import notes**.\n\n**Common errors**\n- Dates must use `YYYY-MM-DD`.\n- Rows with a blank title are skipped.\n\n*Suggested screenshot: the preview table with five rows.*',
      };
  return {
    summary: `“${doc.topic}” came up ${count} times this fortnight. Drafted a help doc to cut repeat tickets.`,
    output: `“${doc.topic}” came up ${count} times in customer questions. There was no complete help doc for it. Drafted a step-by-step article and flagged two common errors for the docs team. Nothing was published; this is a draft for review.`,
    gate: null,
    artifacts: [{ kind: 'help_doc', title: doc.title, body: doc.body }],
  };
}

export function weeklySupportSim(c: Ctx): Simulated {
  const themes = [
    {
      a: 'Payment retries double-charged 4 customers',
      aCount: 11,
      aFix: 'check for a settled charge before retrying',
      b: 'Notion export stalls after 50 notes',
      bCount: 6,
      bFix: 'paginate the export job',
      c: 'Magic-link emails arrive late on Outlook',
      cCount: 5,
      cFix: 'add and warm a second sending domain',
    },
    {
      a: 'CSV imports reject dates in European format',
      aCount: 8,
      aFix: 'accept DD/MM/YYYY in the importer',
      b: 'Notion export stalls after 50 notes',
      bCount: 5,
      bFix: 'paginate the export job',
      c: 'Search misses plural and synonym matches',
      cCount: 4,
      cFix: 'add stemming to the search index',
    },
  ];
  const t = c.pick(themes);
  return {
    summary: `3 things broke this week: ${t.a.toLowerCase()}, ${t.b.toLowerCase()}, and ${t.c.toLowerCase()}.`,
    output: `**1. ${t.a}.** ${t.aCount} tickets. Fix: ${t.aFix}.\n\n**2. ${t.b}.** ${t.bCount} tickets. Fix: ${t.bFix}.\n\n**3. ${t.c}.** ${t.cCount} tickets. Fix: ${t.cFix}.\n\nTickets tagged “how-to” fell 18% after the latest help doc went live.`,
    gate: null,
    artifacts: [
      {
        kind: 'report',
        title: 'What broke this week',
        body: `1. ${t.a} — ${t.aCount} tickets\n   Fix: ${t.aFix}.\n\n2. ${t.b} — ${t.bCount} tickets\n   Fix: ${t.bFix}.\n\n3. ${t.c} — ${t.cCount} tickets\n   Fix: ${t.cFix}.`,
        meta: { tickets: t.aCount + t.bCount + t.cCount, issues: 3 },
      },
    ],
  };
}
