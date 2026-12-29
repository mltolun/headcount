# Changelog

Notable changes to Headcount. Versions follow [semantic versioning](https://semver.org); before 1.0, minor versions may contain breaking changes.

## 0.4.0 — 2026-12-29

Seven agents, a Connect contract that is the only integration path, and provider keys managed in the UI.

**Before upgrading**, back up the database, then run `npm run db:migrate:remote` (migrations 0005 to 0009). Move any webhook or `POST /api/signals` integration to the Connect contract first. After deploying, enter your model provider API key in **Settings → Model provider**.

- **One Dashboard and Connect inside Settings.** The Dashboard now includes the performance report (trust scores, trends, by-department numbers, and exports), so Performance is no longer a separate screen. Connect is a section inside **Settings** instead of its own screen. Old `/performance` and `/connect` links still open the merged screens.
- **Custom agents can be created from Organization.** Add an agent now offers **Create a custom agent** with a role, never, approval mode, recent signals, and optional starter templates, without needing a connected source or the API. Custom agents still inherit their department's hard gate and render a clearly labelled placeholder in Simulation until a live model is connected.
- **Clearer screen scopes.** The Dashboard is an operational overview and no longer shows the organization chart, agent shortcuts, or add-agent actions. Performance is reporting only (trends, trust scores, recommendations, and exports). **Organization** owns team and department changes, including autonomy dials, applying recommended check-frequency changes, shared notes, and agent/guidance updates.
- **Feedback now improves each agent through a background feedback coach.** New owner ratings and approval notes are read per agent, converted into a tracked guidance suggestion (or a no-change/failure record), and shown on Organization, the Dashboard, the agent drawer, and the activity log. Suggestions use the configured model when live (or a deterministic proposal in Simulation), respect the monthly budget and daily live-call limit, wait for **Apply to guidance** or **Dismiss**, and record which feedback was read so the same feedback is not reviewed twice. A **Check feedback now** button and `/api/agents/:id/improve`, `/api/improvements`, `/api/improvements/:id/apply`, and `/api/improvements/:id/dismiss` expose the same flow.
- **Provider failures are now explained in plain language.** Raw provider JSON is replaced with a short explanation and where to fix or check it (for example, Settings → Model provider), older failed runs with raw JSON are also explained in the UI, and failed runs state clearly that fixing settings does not retry them automatically — use **Run again**.
- **OpenAI-compatible requests now identify as Headcount** with a `Headcount/<version>` user agent, and requests to `opencode.ai` send a stable `x-opencode-session` per run so OpenCode Go routes them instead of returning `400 MissingSessionID`.
- **Model provider credentials are now managed entirely in the UI.** The OpenAI-compatible API key is entered, replaced, and removed in **Settings → Model provider**, stored encrypted at rest (AES-GCM under a key derived from `SESSION_SECRET`), and never returned by the API. The `LLM_API_KEY` secret and `LLM_ALLOWED_HOSTS` variable are gone; the key is sent only to the saved `https` base URL and redirects are not followed. Run the database migrations when upgrading, and enter your provider API key in Settings after deploying. Changing `SESSION_SECRET` requires entering the key again.
- **Removed the one-way signal feed and all outbound webhooks.** `POST /api/signals`, `SIGNALS_TOKEN`, the action webhook (`ACTION_WEBHOOK_URL`/`ACTION_WEBHOOK_SECRET`), the alert webhook (`ALERT_WEBHOOK_URL`), and Connect's optional `notifications` decision notice are gone. The [Connect contract](docs/connect-contract.md) is the only integration path: apps send CloudEvents, poll `GET /api/connect/v1/decisions`, carry out approved operations, and report results. The UI, SDK, examples, docs, and OpenAPI description are updated. No database migration is required; old columns stay in place so a rollback still works. **Before upgrading**, move any one-way or webhook integration to the Connect contract, and expect existing `POST /api/signals` callers to fail.
- Fixed **Connect retries**: a repeated event now returns its earlier `200` result even after its agent or operation is switched off. Connected-product API calls are rate-limited per tool, `last_used_at` is refreshed at most every five minutes, and product event size is measured in UTF-8 bytes.
- **Record erasure** now also removes quarantined copies linked to the record. Run the database migrations when upgrading.
- Corrected the **API and security documentation** for Connect token scope, secret storage, `/api/start`, source event assignment, security routes, and stale version examples. Added a CI test that keeps the configuration route table in sync with the Worker.
- Added repository/package metadata, `.github/CODEOWNERS`, and a tag-triggered GitHub **release workflow**.
- Improved the **Connect contract** loop: every accepted product event now ends in a terminal decision, with `failed` or `cancelled` when its run ends before proposing an action; product events can include an `https://` record `url` shown to the owner; and results and their links are shown in approvals. Added a dependency-free [client helper](examples/connect-client.mjs) and a full [app integration example](docs/connect-app.md). Run the database migrations when upgrading.
- Added **Add a case** on Connect: configure an event and optional action on a connected tool and assign an agent without a product manifest. Owner-configured events and actions are kept across later manifest updates. Run the database migrations when upgrading.
- Added **custom agents** created from configuration (`POST /api/agents`, or while adding a case): name, job, role, never, approval mode, recent signals, and guidance. They use the normal queue, gates, budget, ratings, and retention; built-in roles stay fixed. See [configured cases](docs/connect-contract.md#configured-cases) for a worked example.
- Added the [connect contract](docs/connect-contract.md): a product sends events with a record id, you edit and approve what agents propose, and the product fetches the decision and reports the result. Run the database migrations when upgrading.
- New workspaces start with no agents. You add them from a catalogue as you need them: choose what gives the agent work, brief it, and try it before switching it on. Workspaces already in use keep their agents.
- Seven agents instead of twenty. Those that repeated another, or needed the web or files they cannot open, are gone; past work keeps its name. First-touch writer is now Sales writer, Voice writer is Writer, and Monday brief is Weekly review, which reads the whole last week. **Schedules of removed agents stop.**
- Each agent now has a built-in role, separate from your own guidance. Instructions you had edited are kept as guidance, so remove any part that repeats the role.
- Agents show what gives them work, and warn when nothing does.
- Added **Settings → Start for real**: removes the demo data and all simulated work, sets your company, and empties the team.

## 0.3.0 — 2026-12-28

Protection against prompt injection and data leaks. See [what it does and what it misses](docs/security-gateway.md).

**Before upgrading**, back up the database, then run `npm run db:migrate:remote`. Everyone signs in again; the passcode does not change.

- With a real model, every run that read outside text now waits for approval or a spot check, even at 100% autonomy.
- Links are removed from live answers unless they are in your notes or instructions.
- Live agents no longer see email addresses, phone numbers, payment details, internal URLs, or source code blocks. Text marked confidential is withheld, including messages with a confidentiality footer.
- Recognised credentials are removed before anything is stored or logged.
- Text that looks like a prompt injection is flagged and held for review. Set `INJECTION_FILTER=block` to refuse it instead.
- Added a security event log and a quarantine list (API only). Both expire after 90 days when retention keeps everything.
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
