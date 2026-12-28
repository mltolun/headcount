# Changelog

Notable changes to Headcount. Versions follow [semantic versioning](https://semver.org); before 1.0, minor versions may contain breaking changes.

## Unreleased

Security layer. See [the audit and design](docs/security-gateway.md). **Before upgrading**, back up the database:

- Run `npm run db:migrate:remote`. Migration `0002_security.sql` rebuilds every table, and rolling back needs a database restore.
- Everyone signs in again. The passcode does not change.
- Content that looks like a prompt injection is refused (`400`) or quarantined instead of stored. This includes some ordinary messages.
- Live agents no longer see email addresses, phone numbers, payment details, internal URLs, or source code blocks. Text marked confidential is withheld entirely, including messages with a confidentiality footer.
- With a real model, every run that read outside text now waits for approval or a spot check, even at 100% autonomy.
- Links are removed from live answers unless they are in your notes or instructions.
- Saving notes or instructions that look like an injection is refused.
- A sender with 20 refused items in a minute gets `429`. Refused messages are kept, redacted, in quarantine.
- Security events and quarantine expire after 90 days, even when retention keeps everything else.
- Every tenant-scoped row must name its tenant. Your own SQL scripts that insert rows need `tenant_id`.
- Added: a security event log, a quarantine list (API only), and tenant scoping of all data. There is still one owner and no way to create a second tenant from the app.

- Fixed: changes made through the Vite dev server (port 5173) were rejected as cross-origin.
- Fixed: the sample webhook receiver recognised repeats by an unsigned header, so a captured request could be accepted again. It now uses `approval_id`. If you copied the sample, change yours too.
- Corrected the documentation and API description.

## 0.2.0 — 2026-12-28

First public version.

- Five departments and twenty agents, run by schedules, signals, or by hand.
- The Worker, not the model, decides which runs stop for your approval. By default, every live message to a customer waits too.
- Simulation by default, or Workers AI and OpenAI-compatible providers, with a monthly budget and daily limit.
- Trust scores and autonomy recommendations from your ratings.
- Optional signed webhook for approved actions, and alerts to Slack, Discord, or another webhook.
- Reference notes per department, CSV exports, data retention, and demo data.
- A **Connect** page: a token per tool, a test button, the latest signals, CSV import, and setup steps also shown on the dashboard.
- Company notes for all agents, and notes filled from text files.
- Contact and payment details are hidden in text from connected tools, imports, and relays.
- A Zendesk relay and an n8n workflow.
- A setup script for Cloudflare, an OpenAPI description, and browser and accessibility tests.
- Approvals show the whole draft and input. Screens repeat less: one notes card on Organization, autonomy on Performance, one list of schedules and signals, and the activity log in Settings. A menu button on phones.
- Agent descriptions say what each agent can do with what it is given.
- A glossary, a documentation index, and `npm run screenshots`.
