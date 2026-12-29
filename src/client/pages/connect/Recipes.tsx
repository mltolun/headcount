import { useState } from 'react';
import { CopyBlock } from './CopyBlock';

const TOOLS = ['Your app or website', 'Zendesk', 'Zapier, Make, or n8n', 'Anything else'] as const;

export function Recipes() {
  const [tool, setTool] = useState<(typeof TOOLS)[number]>('Your app or website');
  const address = window.location.origin;
  const url = `${address}/api/signals`;
  const body = `{
  "type": "ticket.created",
  "title": "<ticket subject>",
  "body": "<ticket message>",
  "subject": "<first name>"
}`;
  const loop = `import { HeadcountConnectClient } from './headcount-connect.mjs';

const client = new HeadcountConnectClient({
  url: '${address}',
  token: '<your token>',
});

// 1. Your app sends a record event.
await client.sendEvent({
  id: 'message-812-received',
  source: 'urn:product:my-app',
  type: 'org.example.message.received',
  subject: 'message/812',
  data: {
    title: 'Where is my order?',
    text: 'I ordered last week and have heard nothing.',
    url: 'https://my-app.example/messages/812',
  },
});

// 2. After the owner approves or edits, fetch the decision and report what happened.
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
          <p className="field-hint">Create a token first. These steps use it.</p>
        </div>
      </div>
      <div className="pill-group recipe-tabs" role="group" aria-label="Tool to connect">
        {TOOLS.map((t) => (
          <button
            key={t}
            type="button"
            className={`pill ${t === tool ? 'active' : ''}`}
            aria-pressed={t === tool}
            onClick={() => setTool(t)}
          >
            {t}
          </button>
        ))}
      </div>

      {tool === 'Your app or website' ? (
        <ol className="recipe">
          <li>
            For the complete loop, use the <strong>Connect contract</strong>: send an event with a record id, wait for
            the owner’s decision, carry out the approved operation in your app, and report the result back.
          </li>
          <li>
            Declare your events and operations once with <strong>PUT /api/connect/v1/manifest</strong>, and switch the
            operation on here after it appears.
          </li>
          <li>
            Copy <code>sdk/headcount-connect/index.mjs</code> into your app, or make the five calls it wraps: manifest,
            events, decisions, results, and subject deletion. The SDK signs nothing on your side and retries safe calls.
          </li>
          <li>
            The snippet below sends one event and processes decisions. Replace the URL and token with yours. For a
            contact form, the scoped connector template is in <code>examples/contact-form-connector</code>.
            <CopyBlock label="Two-way loop" text={loop} />
          </li>
          <li>
            Optional: add <code>notifications: {'{ url, secret }'}</code> to your manifest so Headcount sends a signed
            “decision ready” notice. Keep polling <strong>GET /decisions</strong> as the source of truth.
          </li>
        </ol>
      ) : null}

      {tool === 'Zendesk' ? (
        <ol className="recipe">
          <li>
            Zendesk cannot send to Headcount directly, so deploy the small relay. In your copy of Headcount, run:
            <CopyBlock
              label="Deploy commands"
              text={`npx wrangler deploy -c examples/zendesk-relay/wrangler.jsonc --var HEADCOUNT_URL:${address}
npx wrangler secret put SIGNALS_TOKEN -c examples/zendesk-relay/wrangler.jsonc`}
            />
            Paste your token when asked.
          </li>
          <li>
            In Zendesk Admin Center, create a webhook that subscribes to <strong>Ticket created</strong>, with the
            relay’s address.
          </li>
          <li>
            Copy the webhook’s signing secret, then run:
            <CopyBlock
              label="Secret command"
              text="npx wrangler secret put ZENDESK_WEBHOOK_SECRET -c examples/zendesk-relay/wrangler.jsonc"
            />
          </li>
          <li>Open a test ticket in Zendesk. It appears under Latest signals below.</li>
        </ol>
      ) : null}

      {tool === 'Zapier, Make, or n8n' ? (
        <ol className="recipe">
          <li>Start with the trigger for your tool, such as “new ticket” or “new form entry”.</li>
          <li>
            Add an HTTP request step that sends <strong>POST</strong> to:
            <CopyBlock label="Address" text={url} />
          </li>
          <li>
            Add these headers. Use the event’s own id as the key, so that a repeat is ignored.
            <CopyBlock label="Headers" text={'Authorization: Bearer <your token>\nIdempotency-Key: <ticket id>'} />
          </li>
          <li>
            Send a JSON body. Fill the values with the step’s field picker, so that quotes are handled for you.
            <CopyBlock label="Body" text={body} />
          </li>
        </ol>
      ) : null}

      {tool === 'Anything else' ? (
        <div className="recipe">
          <p>
            Any system that can make an HTTPS request can send signals. The types are <code>ticket.created</code>,{' '}
            <code>question.received</code>, <code>lead.added</code>, and <code>charge.created</code>.
          </p>
          <CopyBlock
            label="Example request"
            text={`curl -X POST ${url} \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -H "Idempotency-Key: lead-42" \\
  -d '{"type":"lead.added","title":"Acme is hiring 3 support reps"}'`}
          />
        </div>
      ) : null}
    </section>
  );
}
