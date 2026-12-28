import { useState } from 'react';
import { CopyBlock } from './CopyBlock';

const TOOLS = ['Zendesk', 'Zapier, Make, or n8n', 'Anything else'] as const;

export function Recipes() {
  const [tool, setTool] = useState<(typeof TOOLS)[number]>('Zendesk');
  const address = window.location.origin;
  const url = `${address}/api/signals`;
  const body = `{
  "type": "ticket.created",
  "title": "<ticket subject>",
  "body": "<ticket message>",
  "subject": "<first name>"
}`;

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
