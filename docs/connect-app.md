# Connect an app or website

This is the complete loop for a product you control. The app sends a record event, Headcount agents draft what to do, the owner edits and approves it, the app fetches the decision, carries out the operation with its own credentials, and reports the result. Headcount never receives the app's credentials.

For the protocol details, see the [connect contract](connect-contract.md). [`examples/connect-client.mjs`](../examples/connect-client.mjs) is a small dependency-free client that wraps the calls.

## 1. Copy the client

Copy `examples/connect-client.mjs` into your app, or call the endpoints directly. The client needs only `fetch` and a connected tool token from **Connect**.

```js
import { HeadcountConnectClient } from './connect-client.mjs';

const HEADCOUNT_URL = 'https://headcount.your-subdomain.workers.dev';
const HEADCOUNT_TOKEN = process.env.HEADCOUNT_TOKEN;

const headcount = new HeadcountConnectClient({
  url: HEADCOUNT_URL,
  token: HEADCOUNT_TOKEN,
});
```

## 2. Declare what the app sends and can do

Send the manifest once, and again whenever it changes. Every operation starts switched off until the owner enables it on **Connect**.

```js
await fetch(`${HEADCOUNT_URL}/api/connect/v1/manifest`, {
  method: 'PUT',
  headers: {
    authorization: `Bearer ${HEADCOUNT_TOKEN}`,
    'content-type': 'application/json',
  },
  body: JSON.stringify({
    product: 'my-app',
    events: [
      {
        type: 'org.example.message.received',
        department: 'support',
        description: 'A customer wrote to us',
      },
    ],
    operations: [
      {
        name: 'email.reply',
        description: 'Email the answer to the person who wrote',
        expires_after_hours: 72,
        params: {
          type: 'object',
          required: ['text'],
          additionalProperties: false,
          properties: { text: { type: 'string', maxLength: 4000 } },
        },
      },
    ],
  }),
});
```

On **Connect**, press **Add an agent** for the event, switch `email.reply` on, and test the agent.

## 3. Send the event

Use the record's own id as `subject`, so the decision comes back for the right record, and include an `https://` `url` where the owner can see it.

```js
await headcount.sendEvent({
  id: `message-${message.id}-received`,
  source: 'urn:product:my-app',
  type: 'org.example.message.received',
  subject: `message/${message.id}`,
  data: {
    title: message.subject,
    text: message.body,
    facts: { plan: message.customer_plan },
    version: String(message.version ?? 1),
    url: `https://my-app.example/messages/${message.id}`,
  },
});
```

Reuse the same `id` when retrying the same record. Headcount answers `202` when accepted and `200` when it already had that event.

## 4. Fetch decisions and carry out approved operations

Poll on a timer, or on a serverless schedule. `processDecisions` fetches the open decisions and reports each operation's result. Operation ids are stable, so make your handler idempotent and keep the same `operation.id` if the call is retried.

```js
await headcount.processDecisions({
  onOperation: async (decision, operation) => {
    if (operation.name !== 'email.reply') {
      return { status: 'unsupported', detail: 'This app cannot do that.' };
    }
    const messageId = Number(decision.subject.split('/')[1]);
    const sent = await sendEmail(messageId, String(operation.params.text));
    return {
      status: 'done',
      detail: sent.id,
      url: `https://my-app.example/messages/${messageId}`,
    };
  },
  onNoAction: async (decision) => {
    // A rejection, or a failed/cancelled event. Reopen or archive the record as you see fit.
  },
});
```

- `done`, `stale`, `expired`, and `unsupported` are final. `failed` with `retryable: true` stays on the list so you can try again.
- If `onOperation` throws, the client reports a retryable failure; the draft and result are visible to the owner.
- A rejection or a failed/cancelled event arrives with one `none` operation. Acknowledge it with `status: 'done'`, which `processDecisions` does for you.

## 5. Optionally receive a notice

Add this to the manifest to hear about decisions without waiting for the next poll:

```json
{
  "notifications": {
    "url": "https://my-app.example/hooks/headcount",
    "secret": "a-long-shared-secret-of-at-least-16-characters"
  }
}
```

Headcount posts a small `decision.available` body signed with `webhook-signature`. Verify it, then call `GET /decisions` (or run step 4). Check the exact signature format in [Decisions](connect-contract.md#decisions). Polling remains the source of truth: a missed notice never loses a decision.

## Without a server

A website with a database can run this loop from a scheduled job or a serverless function. The job reads new records, sends events, fetches decisions, and applies approved operations. Headcount never calls the website itself.
