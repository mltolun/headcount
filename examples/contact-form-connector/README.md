# Contact-form connector

A customer-side Cloudflare Worker that connects a contact form to Headcount without a database credential. It verifies signed submissions, keeps only allowlisted fields, skips privacy requests, sends CloudEvents with the Headcount Connect SDK, and hands approved `email.reply` actions to a customer-owned reply endpoint.

Full setup, signing, limits, failure codes, and reply-endpoint contract: [`docs/connect-contact-form.md`](../../docs/connect-contact-form.md).

```text
contact-form-connector/
  worker.mjs              Cloudflare Worker: POST /contact, GET /health, scheduled decision poll
  connector.mjs           mapping, signature helpers, reply handler, manifest
  register-manifest.mjs   register or update the manifest
  wrangler.jsonc          Worker deployment and five-minute cron
```

Quick start:

```bash
# 1. Create a Connected tool in Headcount and copy its token.
npx wrangler deploy -c examples/contact-form-connector/wrangler.jsonc \
  --var HEADCOUNT_URL:https://headcount.your-subdomain.workers.dev \
  --var REPLY_WEBHOOK_URL:https://your-site.example/headcount/reply
npx wrangler secret put HEADCOUNT_TOKEN -c examples/contact-form-connector/wrangler.jsonc
npx wrangler secret put FORM_WEBHOOK_SECRET -c examples/contact-form-connector/wrangler.jsonc
npx wrangler secret put REPLY_WEBHOOK_SECRET -c examples/contact-form-connector/wrangler.jsonc

# 2. Register the manifest, then add an agent and enable email.reply in Headcount.
HEADCOUNT_URL=https://headcount.your-subdomain.workers.dev \
  HEADCOUNT_TOKEN=hcs_... \
  node examples/contact-form-connector/register-manifest.mjs
```

Do not use real visitor data until your privacy notice, retention settings, processor terms, and legal review cover the AI-assisted drafting flow. The message text is sent to Headcount and its model provider.
