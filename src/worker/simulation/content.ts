import { type Ctx, type Simulated } from './context';

const CONTENT_TOPICS = [
  {
    title: 'The 3-question launch checklist',
    angle: 'Most launches fail quietly. Answer three questions before you announce anything.',
  },
  {
    title: 'Your roadmap is in your inbox',
    angle: 'The top three repeat questions are your real roadmap. Here is how to count them.',
  },
  {
    title: 'The note nobody wants to write',
    angle: 'Your team does not hate customer notes. They hate writing notes nobody reads.',
  },
  {
    title: 'Speed is a support feature',
    angle: 'Answering in 60 seconds beats a perfect answer tomorrow. Three ways to get there.',
  },
  {
    title: 'What 68 reviews taught us about search',
    angle: 'Buyers love fast setup and hate missing synonyms. One fix worth more than a new feature.',
  },
];

function postFor(c: Ctx): { title: string; hook: string; body: string; alt: string } {
  const t = c.customInput
    ? {
        title: c.input.replace(/^(draft|write|post)( about| on|:)?\s*/i, '').slice(0, 80) || c.input.slice(0, 80),
        angle: `A practical take on “${c.input.slice(0, 60)}”, written from what customers keep asking.`,
      }
    : c.pick(CONTENT_TOPICS);
  const body = `${t.angle}\n\nHere is the short version.\n\n1. Pick one customer question you have heard at least three times.\n2. Write down what you tell them in chat — in the same words.\n3. Remove the greetings, add one concrete example, and stop.\n\nThat is a post. It is specific, useful, and sounds like you because it came from you.\n\nOne question: what is the last thing a customer asked you twice this week?`;
  return {
    title: t.title,
    hook: t.angle,
    body,
    alt: `Cream editorial card with the headline “${t.title}” in bold black type and a yellow underline.`,
  };
}

export function draftSim(c: Ctx): Simulated {
  const p = postFor(c);
  return {
    summary: `Drafted “${p.title}” in your voice and prepared the publish package.`,
    output: `Drafted a ${p.body.split(/\s+/).length}-word post in your voice: short sentences, one concrete example, no hype. The package includes the post, alt text, and a visual brief. Nothing is posted until you approve it.`,
    gate: {
      type: 'publish',
      title: `Publish: “${p.title}”`,
      description: 'Ready for LinkedIn and the Fieldnote blog. Draft, image brief, and alt text are attached.',
    },
    artifacts: [
      { kind: 'draft', title: p.title, body: p.body },
      {
        kind: 'visual_brief',
        title: 'Image brief + alt text',
        body: `Visual: a cream editorial card with black type and one bold yellow underline.\nOverlay: “${p.title}”.\nAlt text: ${p.alt}`,
      },
    ],
  };
}

export function imageSim(c: Ctx): Simulated {
  const concepts = [
    {
      title: 'Inbox → roadmap',
      headline: 'Your roadmap is in your inbox.',
      shape: 'Three stacked sticky notes on a cream card; the top note, “Asked 12 times”, is circled in yellow marker.',
    },
    {
      title: '3 questions before launch',
      headline: '3 questions before you launch.',
      shape: 'Three hand-drawn yellow checkboxes; the first is ticked in black ink.',
    },
    {
      title: 'The 60-second reply',
      headline: 'Answer first. Polish later.',
      shape: 'A bold stopwatch face made of a yellow circle and black tick marks on cream paper.',
    },
  ];
  const v = c.customInput
    ? {
        title: c.input.slice(0, 48),
        headline: c.input.slice(0, 60),
        shape: `An editorial cream poster with a single yellow focal shape illustrating “${c.input.slice(0, 48)}”.`,
      }
    : c.pick(concepts);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 1000"><rect width="800" height="1000" fill="#FFFDF7"/><rect x="48" y="48" width="704" height="904" fill="none" stroke="#1A1A1A" stroke-width="4"/><text x="80" y="120" font-family="Arial, sans-serif" font-size="24" font-weight="700" fill="#1A1A1A">FIELDNOTE / STUDIO NOTE</text><text x="80" y="420" font-family="Arial, sans-serif" font-size="72" font-weight="800" fill="#1A1A1A">${escapeXml(v.headline.slice(0, 28))}</text><text x="80" y="510" font-family="Arial, sans-serif" font-size="72" font-weight="800" fill="#1A1A1A">${escapeXml(v.headline.slice(28, 56))}</text><rect x="80" y="560" width="360" height="28" fill="#FFD84D"/><rect x="80" y="700" width="250" height="170" fill="#FFD84D" stroke="#1A1A1A" stroke-width="4"/><rect x="360" y="650" width="250" height="170" fill="#FFFFFF" stroke="#1A1A1A" stroke-width="4"/><text x="100" y="760" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#1A1A1A">ASKED 12 TIMES</text><text x="380" y="710" font-family="Arial, sans-serif" font-size="22" font-weight="700" fill="#1A1A1A">ASKED 7 TIMES</text><text x="80" y="930" font-family="Arial, sans-serif" font-size="20" fill="#5B5B5B">fieldnote.app / customer notes</text></svg>`;
  return {
    summary: `Made a cream-and-yellow editorial graphic: “${v.title}”.`,
    output: `Created a 4:5 editorial image in the Fieldnote palette, with a bold headline and one yellow focal shape. Included alt text and a suggested crop for LinkedIn. This agent never publishes on its own.`,
    gate: null,
    artifacts: [
      {
        kind: 'image',
        title: v.title,
        body: `${v.shape}\nHeadline: “${v.headline}”.\nPalette: cream #FFFDF7, yellow #FFD84D, ink #1A1A1A.`,
        meta: { ratio: '4:5', alt: `${v.shape} Headline: ${v.headline}`, svg },
      },
    ],
  };
}

export function clipsSim(c: Ctx): Simulated {
  const sets = [
    [
      {
        range: '02:06–02:41',
        title: 'The bug that paid for itself',
        why: 'Opens on the customer quote, then lands the punchline.',
      },
      {
        range: '07:05–07:38',
        title: 'Why we killed the roadmap',
        why: 'Complete argument in 33 seconds; strong contrarian hook.',
      },
      { range: '12:20–12:49', title: 'One inbox, zero status meetings', why: 'Tactical and self-contained.' },
    ],
    [
      { range: '01:12–01:44', title: 'The 60-second rule', why: 'Clear promise and payoff in one breath.' },
      { range: '04:30–05:02', title: 'What we stopped measuring', why: 'Surprising admission with a concrete number.' },
      { range: '09:18–09:51', title: 'One question, three teams', why: 'Ends on a question that invites comments.' },
    ],
  ];
  const clips = c.pick(sets);
  return {
    summary: `Selected 3 clips from the long video, starting on the strongest hook in each.`,
    output: `Found ${clips.length} self-contained moments from the 18-minute video. Each starts on a hook, ends on a complete thought, and runs under 40 seconds\n\nClip 1: ${clips[0]!.range} — “${clips[0]!.title}”\nClip 2: ${clips[1]!.range} — “${clips[1]!.title}”\nClip 3: ${clips[2]!.range} — “${clips[2]!.title}”\n\nAll three are queued as a publish package. Nothing gets posted without your go.`,
    gate: {
      type: 'publish',
      title: `Post 3 clips: “${clips[0]!.title}” + 2 more`,
      description: 'Three vertical clips ready for LinkedIn, X, and Shorts. Review hooks and captions before posting.',
    },
    artifacts: [
      {
        kind: 'clips',
        title: '3 proposed clips',
        body: clips.map((cl, i) => `${i + 1}. ${cl.range} — “${cl.title}”\n   Why: ${cl.why}`).join('\n\n'),
        meta: { clips },
      },
    ],
  };
}

export function ideaSim(c: Ctx): Simulated {
  const q = c.signal
    ? { title: c.signal.title, body: c.signal.body }
    : c.customInput
      ? { title: c.input.slice(0, 80), body: c.input }
      : (() => {
          const s = c.signals.find((x) => x.type === 'question.received');
          return s
            ? { title: s.title, body: s.body }
            : { title: 'How do I get my team to write down customer notes?', body: '' };
        })();
  const title = /note/i.test(q.title)
    ? 'The note nobody wants to write'
    : /import|spreadsheet|csv/i.test(q.title)
      ? 'Your import flow is your first impression'
      : /notion|export/i.test(q.title)
        ? 'Export is a trust feature'
        : q.title;
  return {
    summary: `Turned a customer question into a post idea: “${title}”.`,
    output: `Pulled the question from the customer signal and shaped it into one specific post idea with audience, promise, format, and hook. I did not write the post; the writer takes it from here.`,
    gate: null,
    artifacts: [
      {
        kind: 'post_idea',
        title,
        body: `Source question: “${q.title}”\n\nAudience: support and product leads at 5–25 person SaaS teams.\nPromise: one practical habit they can try this week.\nFormat: 180-word post + one annotated screenshot.\nHook: “${q.body.slice(0, 72) || 'The answer is already in your support inbox.'}”`,
      },
    ],
  };
}

function escapeXml(s: string): string {
  return s.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}
