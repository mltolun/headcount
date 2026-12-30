# Connect reference adapters

Five small, dependency-free reference integrations for Headcount's [Connect contract](../../docs/connect-contract.md). They keep your tool credentials in your adapter; Headcount only receives its own Connect token.

| Profile | Department | Inbound webhook | Approved operation | Outbound endpoint env |
| --- | --- | --- | --- | --- |
| `email-helpdesk` | Support | `POST /inbound` with `{ id, message, subject, from, url? }` | `email.reply { text }` | `EMAIL_SEND_URL` |
| `content-publishing` | Content | Scheduled post draft (no inbound event) | `post.publish { text }` | `CONTENT_PUBLISH_URL` |
| `crm` | Sales | `POST /inbound` with `{ id, lead: { name, notes, company, email } }` | `crm.note { text }` | `CRM_WEBHOOK_URL` |
| `finance` | Finance | `POST /inbound` with `{ id, invoice: { number, amount, currency, customer, description } }` | `invoice.send { text }` | `FINANCE_WEBHOOK_URL` |
| approval notifier | Owner helper | Polls pending approvals after owner sign-in | — | `NOTIFY_WEBHOOK_URL` |

## Run a Connect adapter

1. In Headcount, open **Settings → Connect**, add a tool, copy its token, and keep it in your adapter's environment.
2. Set the adapter environment:

   ```bash
   export HEADCOUNT_URL="https://headcount.<your-subdomain>.workers.dev"
   export HEADCOUNT_TOKEN="<connected tool token>"
   export HEADCOUNT_PROFILE="email-helpdesk" # or content-publishing, crm, finance
   export EMAIL_SEND_URL="https://your-tool.example/send-email" # or the matching outbound env
   node examples/connect-adapters/server.mjs
   ```

3. The adapter registers its manifest on startup. In Headcount, add the adapter's event to an agent and switch on its operation. Events wait at the adapter until an agent is enabled.
4. Point your real tool's webhook at `POST http://localhost:8788/inbound`. The outbound URL receives JSON `{ operationId, record, text }` only after the owner approves a decision in Headcount. Make that endpoint idempotent by `operationId`.

The adapter polls decisions every `POLL_MS` (default 15 seconds) and reports `done`, `failed`, `unsupported`, or `stale` back to Headcount. A non-2xx outbound response is reported as a retryable failure for 5xx and a terminal failure for 4xx.

The content adapter has no inbound route because its Headcount case is scheduled. Add the scheduled case in Headcount, approve a draft, and the adapter publishes it through `CONTENT_PUBLISH_URL`.

## Run the approval notifier

```bash
export HEADCOUNT_URL="https://headcount.<your-subdomain>.workers.dev"
export HEADCOUNT_PASSCODE="<owner passcode>"
export NOTIFY_WEBHOOK_URL="https://hooks.slack.com/services/..." # any endpoint accepting { text }
node examples/connect-adapters/approval-notifier.mjs
```

It only reads; it never approves anything. Run it from cron every five minutes. Your passcode stays on the machine running the notifier.

## Test in isolation

`profiles.mjs` is pure mapping and execution code. `server.mjs` and `approval-notifier.mjs` accept an injected `fetch`, so tests run against a local mock without touching Headcount or any real tool. See `tests/client/connect-adapters.test.ts`.
