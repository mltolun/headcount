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
