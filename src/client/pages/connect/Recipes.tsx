import { CopyBlock } from './CopyBlock';

/** The Connect contract is the only way an outside app sends work to Headcount and carries out its decisions. */
export function Recipes() {
  const address = window.location.origin;
  const loop = `import { HeadcountConnectClient } from './headcount-connect.mjs';

const client = new HeadcountConnectClient({
  url: '${address}',
  token: '<your token>',
});

// 1. Declare the events you send and the operations you can carry out.
await client.putManifest({
  product: 'my-app',
  events: [{ type: 'org.example.message.received', department: 'support', description: 'A customer wrote to us' }],
  operations: [{
    name: 'email.reply',
    description: 'Email the answer to the person who wrote',
    expires_after_hours: 12,
    params: {
      type: 'object',
      required: ['text'],
      additionalProperties: false,
      properties: { text: { type: 'string', maxLength: 4000 } },
    },
  }],
});

// 2. Send a record event.
await client.sendEvent({
  id: 'message-812-received',
  source: 'urn:product:my-app',
  type: 'org.example.message.received',
  subject: 'message/812',
  data: {
    title: 'Where is my order?',
    text: 'I ordered last week and have heard nothing.',
    version: '1',
    url: 'https://my-app.example/messages/812',
  },
});

// 3. Poll for decisions, carry out approved operations, and report what happened.
await client.processDecisions({
  onOperation: async (decision, operation) => {
    // Carry out operation.name with operation.params in your app, idempotently.
    return { status: 'done', url: 'https://my-app.example/messages/812' };
  },
});`;

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">How to connect</h2>
          <p className="field-hint">Create a token first. Your app starts every call.</p>
        </div>
      </div>
      <ol className="recipe">
        <li>
          Use the <strong>Connect contract</strong>: send an event with a record id, poll for the owner’s decision,
          carry out the approved operation in your app, and report the result back.
        </li>
        <li>
          Declare your events and operations once with <strong>PUT /api/connect/v1/manifest</strong>, and switch the
          operation on here after it appears.
        </li>
        <li>
          Copy <code>sdk/headcount-connect/index.mjs</code> into your app, or make the calls it wraps: manifest, events,
          optional subject context, decisions, results, subject deletion, and token rotation in Connect. The SDK signs
          nothing on your side and retries safe calls.
        </li>
        <li>
          The snippet below registers a manifest, sends one event, and processes decisions. Replace the URL and token
          with yours. For a contact form, the scoped connector template is in{' '}
          <code>examples/contact-form-connector</code>.
          <CopyBlock label="Two-way loop" text={loop} />
        </li>
      </ol>
    </section>
  );
}
