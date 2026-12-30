# `@headcount/connect`

A dependency-free client for Headcount's [Connect contract](../../docs/connect-contract.md). It wraps the calls a product makes: register a manifest, send CloudEvents, save bounded subject context, poll decisions, report operation results, and erase deleted subjects.

The client holds only the Headcount-issued connected-tool token. It does not hold credentials for your email, database, or other systems, and it does not carry out actions. Your application does that after the owner approves an operation.

## Use

Copy [`index.mjs`](./index.mjs) into your app as `headcount-connect.mjs`, or point an import at this folder (or at `@headcount/connect` when using the package locally):

```js
import { HeadcountConnectClient } from './headcount-connect.mjs';

const headcount = new HeadcountConnectClient({
  url: process.env.HEADCOUNT_URL,
  token: process.env.HEADCOUNT_TOKEN,
});
```

### Register the manifest

```js
await headcount.putManifest({
  product: 'my-app',
  events: [
    { type: 'org.example.message.received', department: 'support', description: 'A customer wrote to us' },
  ],
  operations: [
    {
      name: 'email.reply',
      description: 'Email the answer to the person who wrote',
      expires_after_hours: 12,
      params: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: { text: { type: 'string', maxLength: 4000 } },
      },
    },
  ],
});
```

### Send an event and process decisions

```js
await headcount.sendEvent({
  id: `message-${message.id}-v${message.version}-received`,
  source: 'urn:product:my-app',
  type: 'org.example.message.received',
  subject: `message/${message.id}`,
  data: {
    title: message.subject,
    text: message.body,
    facts: { category: message.category },
    version: String(message.version),
    url: `https://my-app.example/messages/${message.id}`,
  },
});

await headcount.processDecisions({
  onOperation: async (decision, operation) => {
    if (operation.name !== 'email.reply') {
      return { status: 'unsupported', detail: 'This app cannot do that.' };
    }
    if (Date.parse(decision.expires_at) <= Date.now()) {
      return { status: 'expired', detail: 'The approval expired.' };
    }
    const sent = await sendEmail(messageIdFrom(decision.subject), operation.params.text, operation.id);
    return { status: 'done', detail: sent.id, url: `https://my-app.example/messages/${sent.id}` };
  },
});
```

### Scheduled outputs

Declare an output with `trigger: 'schedule'` and a `record_type`; the owner sets its schedule in Connect. The app does not send an event for it and polls decisions the same way:

```js
await headcount.putManifest({
  product: 'my-app',
  events: [
    {
      type: 'org.example.content.weekly',
      department: 'content',
      description: 'Weekly post draft',
      trigger: 'schedule',
      record_type: 'post',
    },
  ],
  operations: [
    {
      name: 'post.publish',
      description: 'Publish the approved post',
      params: {
        type: 'object',
        required: ['text'],
        additionalProperties: false,
        properties: { text: { type: 'string', maxLength: 4000 } },
      },
    },
  ],
});
```

For these decisions, `event_id` is `<type>@<window>`, `subject` is `<record_type>/<window>`, and `version` is the compact UTC window timestamp.

### Save context for a record

```js
await headcount.putContext('message', message.id, {
  summary: 'Customer is on the Pro plan.',
  facts: { plan: message.customer_plan, seats: message.seats },
  recent: [{ title: 'Earlier email', text: 'Asked about exporting notes.' }],
  ttl_seconds: 86400,
});
```

The snapshot is bounded (8 KB, up to 20 facts, 10 recent items), redacted before storage, treated as untrusted background, expires on its own, and is erased by `deleteSubject`. The call stores it for your tool and that subject only; there is no read-back call.

### Erase a deleted record

```js
await headcount.deleteSubject('message', message.id);
```

Type declarations are in [`index.d.ts`](./index.d.ts). The package has no dependencies and runs on Node 22.19+ and Cloudflare Workers. A complete scheduled implementation is in [`examples/contact-form-connector`](../../examples/contact-form-connector/README.md).

## What it does

- `putManifest(manifest)` — `PUT /api/connect/v1/manifest`.
- `sendEvent(event)` — `POST /api/connect/v1/events` with a CloudEvent. Reuse the event id when retrying the same record.
- `putContext(type, id, snapshot)` — `PUT /api/connect/v1/subjects/{type}/{id}/context` for a bounded, redacted snapshot with a TTL.
- `decisions()` — `GET /api/connect/v1/decisions`.
- `reportResult(operationId, result)` — `POST /api/connect/v1/results`.
- `deleteSubject(type, id)` — `DELETE /api/connect/v1/subjects/{type}/{id}` when a product record is deleted.
- `processDecisions({ onOperation, onNoAction })` — fetches open decisions and reports each result. A `none` operation (a rejection or failed/cancelled event) is acknowledged for you. If `onOperation` throws, the operation is reported as `failed` with `retryable: true`.

The client retries network errors, `408`, `429`, and `5xx` responses up to `maxAttempts` (default 3), waits for `Retry-After` when present, and stops on other `4xx` responses.

## What your application must still do

- Make `onOperation` idempotent. Operation ids are stable across retries; use one as your send/execute idempotency key.
- Check expiry and the returned `version` against your current record, and validate the operation name and parameters before acting. The client does not know your data model.
- Keep every operation behind the owner's approval. Version 1 of the contract always requires approval.
- Store only the token in the connector or app. Never give Headcount your database, email, or hosting credentials. To replace a token in **Settings → Connect**, rotate it and deploy the new token during the overlap window; both keys work until the shown expiry.
