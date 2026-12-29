# Connect a contact form

A small customer-side Worker, [`examples/contact-form-connector`](../examples/contact-form-connector/worker.mjs), connects a contact form to Headcount without giving Headcount a database credential. It verifies signed form submissions, keeps only the fields Headcount needs, sends a CloudEvent, polls decisions, and hands an approved reply to the customer's own reply endpoint. The Headcount side needs no code change.

**Tested:** the connector's mapping, signature checks, Worker request handling, and decision loop have unit tests against mocked Headcount and reply endpoints (`tests/client/contact-connector.test.ts`). It has not been deployed or tried against a real form provider. Do the check at the end before relying on it.

## What moves where

```
form / website ──signed POST──► contact-form connector (your Cloudflare account)
                                      │  Bearer hcs_* token only
                                      ├──► POST /api/connect/v1/events ──► Headcount drafts
                                      │                                      owner approves
                                      ◄── GET  /api/connect/v1/decisions ◄──┘
                                      │  signed POST (reply webhook)
                                      └──► your reply endpoint ──► send email with your own credentials
```

- The connector holds one Headcount connected-tool token and two secrets for its own endpoints (the form intake and your reply handler). Headcount calls none of them. It never reads a database.
- Headcount never receives Supabase, Resend, database, or other customer credentials.
- A privacy request (`category: "privacidad"` or `"privacy"`) is acknowledged and **never sent** to Headcount.
- Only `id`, `subject`, `message`, `category`, `language`, `version`, and optional `url` are mapped. Names, email addresses, phone numbers, IP addresses, and every other field in the form payload are ignored.
- The message text is still sent to Headcount and its model provider. Update your privacy notice, retention setting, and processor agreements before using real messages.

## Files

| File | Purpose |
| --- | --- |
| [`worker.mjs`](../examples/contact-form-connector/worker.mjs) | Cloudflare Worker: signed `POST /contact`, `GET /health`, and a five-minute scheduled decision poll |
| [`connector.mjs`](../examples/contact-form-connector/connector.mjs) | Field allowlist, event mapping, HMAC verification, reply-webhook handler, and manifest |
| [`register-manifest.mjs`](../examples/contact-form-connector/register-manifest.mjs) | Sends the manifest once; run again after changing an event, description, or expiry |
| [`wrangler.jsonc`](../examples/contact-form-connector/wrangler.jsonc) | Worker deployment and cron configuration |

## 1. Create the tool and deploy the connector

In Headcount, open **Settings → Connect**, create a tool named `Contact form`, and copy its token once. Then, from your copy of the repository:

```bash
npx wrangler deploy -c examples/contact-form-connector/wrangler.jsonc \
  --var HEADCOUNT_URL:https://headcount.your-subdomain.workers.dev \
  --var REPLY_WEBHOOK_URL:https://your-site.example/headcount/reply

npx wrangler secret put HEADCOUNT_TOKEN -c examples/contact-form-connector/wrangler.jsonc
npx wrangler secret put FORM_WEBHOOK_SECRET -c examples/contact-form-connector/wrangler.jsonc
npx wrangler secret put REPLY_WEBHOOK_SECRET -c examples/contact-form-connector/wrangler.jsonc
```

Use random secrets of at least 32 characters. Set `REPLY_WEBHOOK_URL` and `REPLY_WEBHOOK_SECRET` only when you have a reply endpoint; without both, the scheduled job does not poll decisions. Note the Worker address printed by the deploy command.

## 2. Register the manifest and enable the operation

```bash
HEADCOUNT_URL=https://headcount.your-subdomain.workers.dev \
HEADCOUNT_TOKEN=hcs_... \
node examples/contact-form-connector/register-manifest.mjs
```

In Headcount, press **Add an agent** for the `Contact form message` event and switch the `email.reply` operation on in **Settings → Connect**. Then test the agent and switch it on in **Organization**. The manifest sets a **12-hour** reply expiry, short enough that a mail provider's 24-hour idempotency key cannot expire before the decision does. Every operation still requires the owner's approval.

## 3. Send signed contact-form submissions

Send `POST /contact` to the connector Worker with a JSON body, for example:

```json
{
  "id": "msg-42",
  "subject": "Admisión",
  "message": "Hola, quisiera información sobre el colegio.",
  "category": "admision",
  "language": "es",
  "version": 1,
  "url": "https://your-site.example/contactos/42"
}
```

Sign the exact raw body with the `FORM_WEBHOOK_SECRET`:

- `x-contact-timestamp`: Unix time in seconds;
- `x-contact-signature`: `sha256=` plus the lowercase hex HMAC-SHA-256 of `<timestamp>.<raw body>`.

Requests older than five minutes are rejected. [`signContactPayload`](../examples/contact-form-connector/connector.mjs) does this signing with Web Crypto; use the same helper from your form handler or copy the few lines into it. Do not include the visitor's name, email, or IP hash in the body; the connector drops them anyway.

Implementation example for a form handler:

```js
import { signContactPayload } from './connector.mjs';

const body = JSON.stringify({
  id: message.id,
  subject: message.subject,
  message: message.message,
  category: message.category,
  language: 'es',
  version: message.version,
  url: `https://your-site.example/contactos/${message.id}`,
});
const { timestamp, signature } = await signContactPayload(process.env.FORM_WEBHOOK_SECRET, body);
const response = await fetch('https://headcount-contact-form-connector.your-subdomain.workers.dev/contact', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-contact-timestamp': timestamp,
    'x-contact-signature': signature,
  },
  body,
});
if (!response.ok) throw new Error(`Contact connector returned ${response.status}`);
```

- `id` must be 1-80 letters, digits, `.`, `_`, or `-`. The event id is `contact-<id>-v<version>-received`, so a repeat of the same version is ignored by Headcount and a newer version sends a new event.
- `subject` is limited to 240 characters; `message` to 4,000 characters; the CloudEvent must fit Headcount's 16,000-byte limit. Over-length or invalid submissions get a `4xx` response instead of silent truncation, so send those to manual handling.
- Categories accepted by the template are `admision`, `correccion`, `reclamo`, `colaboracion`, and `otro`. Edit `CONTACT_CATEGORIES` for your form. `privacidad` and `privacy` are always skipped.

To read from a database instead of a form webhook, query a dedicated read-only view or API in your own code and pass each row to `toContactEvent`. Keep the view limited to the columns above and keep database credentials in your connector, never in Headcount.

## 4. Implement the reply endpoint

When Headcount returns an approved `email.reply`, the connector sends a signed `POST` to `REPLY_WEBHOOK_URL`:

```json
{
  "operation_id": "op-77",
  "subject": "contact_message/msg-42",
  "version": "1",
  "text": "Texto aprobado por el propietario"
}
```

Signed with `REPLY_WEBHOOK_SECRET` using the same `x-contact-timestamp` / `x-contact-signature` scheme. Your endpoint should:

1. Verify the signature and freshness with [`verifyContactSignature`](../examples/contact-form-connector/connector.mjs). Keep `REPLY_WEBHOOK_SECRET` and email-provider credentials on this endpoint, not in Headcount.
2. Find the record for `subject` and confirm it still exists, is not a privacy request, and its current version equals `version`. Respond `409` if it changed, `404` if it was deleted, or `410` if it is no longer available.
3. Send the approved text to the visitor using your email provider, with `operation_id` as the provider's idempotency key.
4. Respond `200` with an optional `{"url":"https://..."}` for the record. Respond `429` or `5xx` for temporary failures; the connector will report a retryable failure and try again. Respond `400` for a permanent rejection.

The connector checks the operation name, the single `text` parameter, the reply expiry, and the subject shape before calling this endpoint. The reply endpoint owns the record check because it is the only side with access to the visitor's data.

Implementation sketch for the reply endpoint (replace `loadContact` and `sendEmail` with your own database and email provider):

```js
import { verifyContactSignature } from './connector.mjs';

export default {
  async fetch(request, env) {
    const raw = await request.text();
    const verified = await verifyContactSignature(env.REPLY_WEBHOOK_SECRET, {
      timestamp: request.headers.get('x-contact-timestamp'),
      signature: request.headers.get('x-contact-signature'),
      body: raw,
    });
    if (!verified) return new Response(null, { status: 401 });

    const { operation_id, subject, version, text } = JSON.parse(raw);
    const contact = await loadContact(env, subject.slice('contact_message/'.length));
    if (!contact) return new Response(null, { status: 404 });
    if (contact.category === 'privacidad' || contact.category === 'privacy') {
      return new Response(null, { status: 409 });
    }
    if (String(contact.version) !== version) return new Response(null, { status: 409 });

    const sent = await sendEmail(contact.email, text, operation_id); // use operation_id as idempotency key
    return Response.json({ url: `https://your-site.example/contactos/${contact.id}` });
  },
};
```

The example uses a direct record lookup and Operation id as the idempotency key. Adapt the lookup and email calls to your stack; keep the `409`, `404`, and `410` responses so Headcount receives `stale` or `expired` instead of sending a wrong reply.

## If something fails

| Connector answer | Cause |
| --- | --- |
| `401` | Signature is wrong, the body changed, or the request is more than five minutes old |
| `413` | Request body is over 32,000 bytes |
| `422` | Missing or invalid field, unknown category, subject/message is over the limit, or the mapped event is over 16,000 bytes |
| `202` with `{"skipped":"privacy"}` | Privacy request; acknowledged and not sent to Headcount |
| `502` | Headcount rejected the event permanently (token, manifest, or event mismatch); check the Worker logs and your manifest |
| `503` | Connector is not configured or Headcount is temporarily unavailable; retry later |
| `200` with `{"duplicate":true}` | Headcount already has that event id; safe to ignore |

Decisions stay available until a result is reported. If `REPLY_WEBHOOK_URL` or `REPLY_WEBHOOK_SECRET` is missing, approvals wait in Headcount until you configure them. A failed scheduled sync is logged and rethrown so Cloudflare shows the failure; it is tried again on the next five-minute run.

Before real customer data, read [Before turning it on](data-integration.md#before-turning-it-on) and update your privacy notice and retention settings.
