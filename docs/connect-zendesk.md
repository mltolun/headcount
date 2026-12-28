# Connect Zendesk

New Zendesk tickets start First responder and Tagger. A small relay, [`examples/zendesk-relay`](../examples/zendesk-relay/worker.mjs), runs as its own Worker in your Cloudflare account. It checks that each request is from Zendesk, keeps the subject and description, hides contact and payment details, and forwards them.

**Tested:** the relay has run locally against Headcount with requests signed the way [Zendesk documents](https://developer.zendesk.com/documentation/webhooks/verifying/). It has not been run against a real Zendesk account or deployed to Cloudflare. Do the check at the end before relying on it.

**You need** Headcount [online](../README.md#put-it-online), your copy of its code with `npm install` done, and permission to manage webhooks in Zendesk.

1. In Headcount, open **Connect**, create a tool named `Zendesk`, and copy the token.
2. Deploy the relay, with your own Headcount address:

   ```bash
   npx wrangler deploy -c examples/zendesk-relay/wrangler.jsonc --var HEADCOUNT_URL:https://headcount.your-subdomain.workers.dev
   npx wrangler secret put SIGNALS_TOKEN -c examples/zendesk-relay/wrangler.jsonc
   ```

   Paste the token when asked. Note the relay's address that the first command prints.

3. In Zendesk Admin Center, open **Apps and integrations → Webhooks** and create a webhook for **Zendesk events**. Subscribe to **Ticket created**, with the relay's address as the endpoint. Zendesk's own "Test webhook" button uses a different signing secret before the webhook is saved, so the relay refuses it with `401`.
4. Open the saved webhook, reveal its signing secret, and give it to the relay:

   ```bash
   npx wrangler secret put ZENDESK_WEBHOOK_SECRET -c examples/zendesk-relay/wrangler.jsonc
   ```

5. **Check:** open a test ticket in Zendesk. Within a minute it appears once under **Connect → Latest signals**, and on **Runs**.

## What is sent

The ticket's subject and description (up to 4,000 characters), and its ID so that repeats are ignored. Private tickets, comments, and later changes are not forwarded. The requester's name and email are not sent, though the description may contain them.

## If something fails

| Relay answers | Cause |
| --- | --- |
| `401` | The signing secret is wrong, or the request is more than 15 minutes old |
| `503` | `HEADCOUNT_URL`, `SIGNALS_TOKEN`, or `ZENDESK_WEBHOOK_SECRET` is missing, or Headcount's setup is not finished |
| `429` | More than 60 signals in a minute across all tools |
| `204` | Not a new public ticket, so nothing was forwarded |

A `401` that comes from Headcount means the token was removed. Make a new one on the Connect page.

For another helpdesk, start from [`examples/signal-relay.mjs`](../examples/signal-relay.mjs) or use a [no-code tool](connect-no-code.md).
