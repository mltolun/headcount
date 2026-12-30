# Connect an app or website

This is the complete loop for a product you control. The app sends a record event, or a scheduled case starts itself from recent signals. Headcount agents draft what to do, the owner edits and approves it, the app fetches the decision, carries out the operation with its own credentials, and reports the result. Headcount never receives the app's credentials.

For the protocol details, see the [connect contract](connect-contract.md). The [`@headcount/connect` SDK](../sdk/headcount-connect/README.md) is a small dependency-free client that wraps the calls. For a complete contact-form implementation, see the [scoped connector template](connect-contact-form.md).

## 1. Copy the client

Copy [`sdk/headcount-connect/index.mjs`](../sdk/headcount-connect/index.mjs) into your app as `headcount-connect.mjs`, or use the package from [`sdk/headcount-connect`](../sdk/headcount-connect/README.md). The client needs only `fetch` and a connected tool token from **Settings → Connect**. To replace the token later, press **Rotate token** for the tool, put the new token into the app during the overlap window, and keep the old token until the shown expiry. Both tokens work for the same tool until then.

```js
import { HeadcountConnectClient } from './headcount-connect.mjs';

const HEADCOUNT_URL = 'https://headcount.your-subdomain.workers.dev';
const HEADCOUNT_TOKEN = process.env.HEADCOUNT_TOKEN;

const headcount = new HeadcountConnectClient({
  url: HEADCOUNT_URL,
  token: HEADCOUNT_TOKEN,
});
```

## 2. Declare what the app sends and can do

Send the manifest once, and again whenever it changes. Every operation starts switched off until the owner enables it in **Settings → Connect**.

```js
await headcount.putManifest({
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

In **Settings → Connect**, press **Add an agent for** the event (the button names the event), and switch `email.reply` on. Then, in **Organization**, test the agent and switch it on. Re-run `putManifest` whenever the manifest changes; changed operations switch off again until the owner re-enables them.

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

Reuse the same `id` when retrying the same record. Headcount answers `202` when accepted and `200` when it already had that event. If the record changes, keep the same `subject` but send a new event id and a new `version` (for example, include the version in the id).

If the draft needs a little background about the record, save a bounded snapshot for the same subject:

```js
await headcount.putContext('message', message.id, {
  summary: 'Customer is on the Pro plan.',
  facts: { plan: message.customer_plan, seats: message.seats },
  recent: [{ title: 'Earlier email', text: 'Asked about exporting notes.' }],
  ttl_seconds: 86400,
});
```

Keep it small (under 8 KB), avoid names, addresses, and payment details, and treat it as out of date: Headcount redacts it before storing, shows it to an agent only for that subject and tool, and treats it as untrusted background. It expires after `ttl_seconds` (up to 30 days, 24 hours by default) and is erased by `deleteSubject`.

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
- Check `decision.expires_at` and `decision.version` against your current record before carrying out an operation. The SDK does not know your data model.

## 5. Scheduled outputs

For proactive work that reads recent signals, such as a weekly post or demand digest, declare a scheduled output instead of an incoming event:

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

In **Settings → Connect**, choose **Add a case** for the tool (or use the declared output), pick **On a schedule**, and choose its schedule, timezone, agent, and `post.publish` action. The tool sends no event for it. Headcount starts the agent on that schedule, the owner approves or edits the output, and the tool receives a normal decision:

```js
await headcount.processDecisions({
  onOperation: async (decision, operation) => {
    if (operation.name !== 'post.publish') {
      return { status: 'unsupported', detail: 'This app cannot do that.' };
    }
    const published = await publishPost(String(operation.params.text), {
      // Stable across retries: the window is the subject id.
      idempotencyKey: `${decision.subject}:${operation.id}`,
    });
    return { status: 'done', url: published.url };
  },
});
```

Scheduled decisions use `event_id = <type>@<window>`, `subject = <record_type>/<window>`, and `version = <window>`, where the window is a UTC timestamp such as `20261231T080000Z`. Polling is still the only delivery path; there are no webhooks. If the agent or operation is switched off, or schedules are paused, the window is skipped.

## 6. Delete a record

When your app deletes a record, ask Headcount to erase its copy and related state:

```js
await headcount.deleteSubject('message', message.id);
```

This calls `DELETE /api/connect/v1/subjects/{type}/{id}`. Use the same `type` that your event `subject` uses (`message/812` means type `message`, id `812`). The call is safe to repeat; keep the record queued until Headcount confirms erasure.

For a complete runnable implementation, see [`examples/contact-form-connector`](../examples/contact-form-connector/README.md) or the [contact-form guide](connect-contact-form.md).

## Without a server

A website with a database can run this loop from a scheduled job or a serverless function. The job reads new records, sends events, fetches decisions, and applies approved operations. Headcount never calls the website itself.
