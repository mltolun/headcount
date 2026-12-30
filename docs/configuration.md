# Configuration guide

How to install, configure, and operate Headcount in your own Cloudflare account. To try it first, follow the [README](../README.md#try-it).

## Architecture

```
                         ┌──────────────────────────────────────────────┐
                         │              Cloudflare Worker               │
  Browser ──────────────▶│  /api/*  ──▶ Hono API (owner session auth)    │
  (React SPA)            │  /*      ──▶ ASSETS binding (built client)    │
                         │                                              │
                         │  scheduled()  every minute                   │
                         │      └─▶ runScheduler() ──┐                  │
                         │                           ▼                  │
                         │  queue()  ◀──── RUN_QUEUE (headcount-runs)   │
                         │      └─▶ executeRun() ──▶ simulation / LLM    │
                         │                           │                  │
                         │                           ▼                  │
                         │                        D1 (DB)               │
                         │   settings · departments · agents · runs ·   │
                         │   approvals · evaluations · artifacts ·      │
                         │   signals · audit_log                        │
                         │                                              │
                         │  fetch() to Workers AI (optional AI binding) │
                         │  fetch() to OpenAI-compatible endpoint       │
                         └──────────────────────────────────────────────┘
```

One Worker serves both the API and the static React app. The single Cron Trigger (`* * * * *`) wakes the scheduler, which enqueues due agents into the `headcount-runs` queue. The Worker is also that queue's consumer: it executes runs and retries temporary failures (model timeouts, 408, 429, and 5xx responses, database errors) up to three times with increasing delays. Rejected requests and missing configuration fail at once. Each minute the scheduler also re-dispatches runs that have been stalled for more than 10 minutes, and fails those with no attempts left. If the queue binding is missing or a send fails, runs execute during the request instead, which waits for them, and the scheduler handles their retries. Each queued run gets its own invocation (`max_batch_size: 1`).

### Bindings (`wrangler.jsonc`)

| Binding | Type | Required | Purpose |
| --- | --- | --- | --- |
| `DB` | D1 database | Yes | All persistent state |
| `ASSETS` | Static assets | Yes | Built client in `dist/client`, SPA fallback, Worker runs first for `/api/*` |
| `RUN_QUEUE` | Queue producer/consumer | Recommended | Runs queue `headcount-runs`, DLQ `headcount-runs-dlq` |
| `AI` | Workers AI | Optional | Only used when provider is `workers_ai` |
| `SETUP_CODE` | Secret | For new installs | One-time code for creating the passcode |
| `APP_PASSWORD` | Secret | Optional | Fixes the passcode instead |
| `SESSION_SECRET` | Secret | Yes | HMAC key for session cookies, and derives the encryption key for the saved provider API key |
| `INJECTION_FILTER` | Variable | Optional | Refuse suspected prompt injection instead of flagging it |

Keep `compatibility_flags: ["nodejs_compat"]` (used by the cron library). Observability is enabled in `wrangler.jsonc`; logs appear in the Cloudflare dashboard under Workers → Logs.

## Prerequisites

- Node.js 22.19+ and npm. Development and CI run on Linux. The scripts are written to work on macOS and Windows too, but are not tested there.
- A Cloudflare account and a Workers plan that includes D1 and Queues. (Workers AI is optional and billed per use.)
- Wrangler 4 (installed as a dev dependency; use `npx wrangler`).
- For non-interactive environments (CI), export `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID`. The token needs at least **Workers Scripts: Edit**, **D1: Edit**, **Queues: Edit**, and **Account Settings: Read**. For interactive use, `npx wrangler login` is enough.

## Environment variables and secrets

Create `.dev.vars` from `.dev.vars.example` for local development. In production, use `npx wrangler secret put <NAME>` locally or the Cloudflare dashboard (Workers → Settings → Variables and Secrets).

| Name | Kind | Required | Default | Notes |
| --- | --- | --- | --- | --- |
| `SETUP_CODE` | Secret | For new installs | — | At least 16 random characters. Allows creating the passcode in the browser while there is none. |
| `APP_PASSWORD` | Secret | No | — | Sets the passcode here instead of in the browser, and takes priority. At least 12 characters. Changing it signs everyone out. |
| `SESSION_SECRET` | Secret | **Yes** | — | Random string of at least 32 characters used to HMAC-sign session cookies and derive the encryption key for the saved provider API key. Changing it signs everyone out, makes a passcode created in the browser stop working (run `npm run passcode:reset`), and requires entering the provider API key again in Settings. |
| `INJECTION_FILTER` | Variable | No | warn | `block` refuses text that looks like a prompt injection. See [the filter](security-gateway.md#the-injection-filter). |

`wrangler.jsonc` declares `secrets.required: ["SESSION_SECRET"]`, so `wrangler deploy` reminds you if it is missing. Generate a secret with `openssl rand -hex 32`.

## The passcode

On a new install, `npm run setup` prints a link ending in `#setup=<code>`. Opening it lets you create the passcode. The code works only while there is no passcode, and the part after `#` is not sent to the server as part of the address. Only a hash of the passcode, keyed with `SESSION_SECRET`, is stored in the database.

`npm run passcode:reset` (add `-- --local` on your own computer) removes the passcode, signs everyone out, removes any `APP_PASSWORD` secret, and prints a new link. It needs the current database migrations.

For unattended installs, run setup with `APP_PASSWORD` in the environment to set the passcode without a link.

## First deployment, step by step

The quickest way is the setup script, which runs the steps below, generates the secrets, and prints the setup link:

```bash
npm install
npx wrangler login
npm run setup
```

To do it by hand instead:

```bash
# 1. Create your Cloudflare resources. Keep these names, or change them in wrangler.jsonc.
npx wrangler d1 create headcount-db
npx wrangler queues create headcount-runs
npx wrangler queues create headcount-runs-dlq

# 2. Apply migrations to the remote database
npm run db:migrate:remote

# 3. Set secrets (each command prompts for the value; nothing is written to disk)
npx wrangler secret put SETUP_CODE         # 16+ random characters, for creating the passcode
npx wrangler secret put SESSION_SECRET

# 4. Build and deploy
npm run deploy
```

`wrangler.jsonc` has no database ID on purpose: Wrangler finds `headcount-db` by name in your account.

Verify:

```bash
curl https://<your-worker>.<your-subdomain>.workers.dev/api/health
# {"ok":true,"db":true}
```

Then open `<your address>/#setup=<your SETUP_CODE>`, create your passcode, and go to **Settings** to rename the workspace, choose a timezone, and (optionally) switch providers.

### The database

`migrations/0001_init.sql` creates everything: the tables, five departments, the agents, and the default settings (`My Company`, simulation, UTC, a budget of 25). Later migrations add the security tables and `provider_credentials`, which holds the encrypted provider API key. Wrangler records which files have run in the `d1_migrations` table and runs each only once.

Changes after 0.3.0 arrive as new numbered files, and `npm run db:migrate:remote` applies them ([rules](../CONTRIBUTING.md#changing-the-schema-or-seed-data)).

New installs start blank. The demo history in `seeds/demo.sql` is optional: load it with `npm run demo:local` or `npm run demo:remote`, and remove it from **Settings**. Until you remove it, it counts toward trust scores.

## Local development

```bash
npm run init:local                 # creates .dev.vars with random secrets, if there is none
npm run db:migrate:local           # applies all migrations to .wrangler/state/v3/d1
npm run demo:local                 # optional demo history
npm run dev                        # vite build + wrangler dev --env local on http://localhost:8787
```

Other scripts:

| Command | What it does |
| --- | --- |
| `npm run dev:web` | Vite dev server on port 5173, proxying `/api` to `localhost:8787` (run `npm run dev:worker` alongside it) |
| `npm run dev:ai` | Like `dev`, with the remote Workers AI binding. Needs a Cloudflare login and may incur charges. Uses separate local storage: first run `npx wrangler d1 migrations apply headcount-db --local --env=""` |
| `npm run dev:worker` | `wrangler dev --env local` only (serves the last build in `dist/client`) |
| `npm run build` | Builds the React client into `dist/client` |
| `npm run db:migrate:local` | Applies pending migrations to the local D1 database |
| `npm run db:reset:local` | Deletes the local D1 state and re-applies all migrations |
| `npm run demo:local`, `npm run demo:remote` | Loads the optional demo history, replacing an earlier copy |
| `npm run setup` | First deployment. Add `-- --dry-run` to preview |
| `npm run backup` | Exports D1 to `backups/` (`--local` for local state, `--dry-run` to preview) |
| `npm run format`, `npm run format:check` | Prettier |
| `npm run test:e2e` | Browser and accessibility tests (needs `npx playwright install chromium` once) |
| `npm run verify` | Runs the CI checks locally before pushing |
| `npm run hooks:install` | Sets `.githooks` as the git hooks path so pre-push runs `npm run verify` |
| `npm run lint` | ESLint |
| `npm run check:deploy -- <url>` | Checks health, locked routes, and security headers on a running instance |
| `npm run typecheck` | Type-checks client, shared code, worker, and tests |
| `npm test` | Vitest: unit tests plus Worker integration tests with isolated D1 |
| `npm run test:coverage` | The same, with a coverage report and minimums for the server and shared code |
| `npm run unused` | Finds unused files, exports, and dependencies |
| `npm run screenshots` | Retakes the pictures in `docs/screenshots` from demo data (needs `npx playwright install chromium` once) |
| `npm run check:config` | Builds nothing and deploys nothing: validates the deployment configuration (run `npm run build` first) |
| `npm run deploy` | Build and deploy to Cloudflare |

The `AI` binding is remote-only, so `npm run dev` uses the `local` environment in `wrangler.jsonc`, which leaves it out and needs no Cloudflare account. Wrangler warns that `ai` and `secrets` are missing from that environment; both are expected. A `secrets` list there would stop the optional values in `.dev.vars` from loading. If you change bindings, update both places. Cron Triggers do not fire locally; use **Schedule → Start due agents now**. The Vitest config sets `remoteBindings: false`, so tests never contact Cloudflare.

## Database

D1 (SQLite) stores everything. Useful commands:

```bash
# Interactive SQL against local / remote
npx wrangler d1 execute headcount-db --local --env local --command "SELECT status, COUNT(*) FROM runs GROUP BY status"
npx wrangler d1 execute headcount-db --remote --command "SELECT COUNT(*) FROM approvals WHERE status = 'pending'"

# Backup remote data (SQL dump)
npx wrangler d1 export headcount-db --remote --output backup-$(date +%F).sql
```

Set **Settings → Delete finished work after (days)** to remove old finished runs, signals, and activity. The minimum is 35 days, so this month's spend stays correct; 0 keeps everything. Open runs and unreported product operations are never deleted.

The in-app exports (`/api/export/runs.csv`, `/api/export/evaluations.csv`, linked from Runs, the Dashboard, and Settings) return up to 5,000 rows as CSV and prefix text cells that start with `=`, `+`, `-`, or `@` with a quote to block spreadsheet formula injection.

The `audit_log` table records sign-ins, run requests, approvals, evaluations, autonomy changes, agent and settings edits, schedule enqueues, and failures. **Settings → Activity log** shows the latest entries.

## Agents, schedules, and signals

### Agents

Each agent has an id, department, name, one-line job, a role, your guidance (stored as `instructions`), and an optional cron schedule with its own IANA timezone. The seven ready-made agents have fixed roles in `src/shared/agents.ts`. A **custom agent** is created and edited from **Organization → Add an agent → Create a custom agent**, **Settings → Connect → Add a case**, or `POST /api/agents`; it stores its own role, never, approval mode, and which built-in signal kinds it reads. Both creation screens share the same starter templates from `src/shared/agent-templates.ts` (covering every department). A template is a contract as well as a prefill: its approval setting is a minimum, its readable-signal list is a maximum, and its “Never” limits stay in place. Owners can add stricter limits, choose a stricter approval setting, rename the agent, and edit its job and role; the server enforces the same rules as the form. Templates also carry a recommended work source and starter checks. The server fills omitted fields from `template_id`, and an optional first feed can be created in the same request. Starting blank creates an agent without a template contract. Custom agents stay bound by their department's hard gate. Removing a custom agent archives it (its past work is kept, and it leaves the catalogue); it no longer counts toward the custom-agent limit and its name can be used again. A connected event can be assigned to an agent in its department to answer with selected operations, or to agents in other departments to read and write only. Each acting agent receives only its selected operations for that event. Agents get work from a connected product's event, a schedule, or a manual run. Agents can be paused from the agent drawer; paused agents cannot be run manually, scheduled, or started by an event.

What an agent is given is described in [What agents know](data-integration.md#what-a-live-agent-is-given).

### Schedules

- One platform Cron Trigger (`* * * * *`) calls `runScheduler()` every minute. That function handles every agent's individual cron expression in that agent's timezone using `croner`.
- The first check after an agent gets a schedule only works out its next time. This stops a deployment from starting a burst of late runs.
- When `next_run_at <= now`, the scheduler creates one run and advances `next_run_at` in a single transaction (`trigger = 'schedule'`, `trigger_ref = schedule:<agentId>:<window>`). If two ticks overlap, only one claims the window. If one agent fails, the others still run and its window is retried on the next tick.
- The scheduler can be paused workspace-wide via **Settings → Scheduled runs** (`schedule_enabled`). Manual runs and Connect events still work.
- `POST /api/scheduler/tick` (the **Start due agents now** button) runs the same logic on demand.
- Editing an agent's schedule or timezone in the drawer recomputes its next run time; clearing the cron removes it from the scheduler. Cron expressions are standard 5-field (`minute hour day-of-month month day-of-week`); choose a preset in the agent's panel or write your own.
- A connected tool can also have **scheduled cases** (`product_events.trigger = 'schedule'`). Each has its own cron, timezone, acting agent, and enabled operation, and uses the same tick and paused-workspace switch. A due window runs the acting agent once with the same recent-signal context as an ordinary scheduled run, and creates a normal decision for the tool to fetch by polling. If its agent or operation is off, the window is skipped and moved forward instead of running. One window has one stable `trigger_ref = case:<sourceId>:<type>:<window>`; overlapping ticks cannot create it twice.

Default schedules (UTC until you change an agent's timezone):

| Agent | Cron |
| --- | --- |
| Content · Writer | `0 10 * * 1,3,5` |
| Sales · Sales writer | `0 10 * * 2,4` |
| Research · Weekly review | `0 6 * * 1` |
| Finance · Expense sorter | `0 18 * * *` |

These are suggestions: an agent you add starts only with the work you choose for it.

### Connected apps and events

Headcount accepts work from outside only through the [connect contract](connect-contract.md). A connected app or website creates a token in **Settings → Connect**, declares its events and operations with `PUT /api/connect/v1/manifest` (or the owner configures a case in Settings → Connect), and sends CloudEvents with `POST /api/connect/v1/events`. Each accepted event is stored as a signal and starts the agents the owner assigned to that event. A tool can also save a bounded, redacted context snapshot for one subject with `PUT /api/connect/v1/subjects/{type}/{id}/context`; it expires on its own and is erased with the subject. The tool list shows each tool's last-seen time, manifest time and declared labels. Owners can rotate a token with an overlap window, so replacing the key does not lose unfetched decisions.

The owner can create a case and its agent together; if either part fails, neither is saved. A connected tool's event can only propose operations assigned to its acting agent for that event. A case can also run on a schedule: Headcount starts it, the agent reads recent signals, and its approved output becomes a decision the tool fetches by polling. The product fetches decisions with `GET /api/connect/v1/decisions`, carries out approved operations with its own credentials, and reports what happened with `POST /api/connect/v1/results`. Headcount makes no outbound webhook calls: it never posts approved actions, alerts, or decision notices anywhere. Polling is the only way a product learns about a decision, and a decision stays on the list until the product reports a final result.

- Connected-product contract calls are limited to 120 requests per minute per tool (`429` with `Retry-After`).
- An event is at most 16 KB. Every accepted event ends in a terminal decision, including `failed` or `cancelled` when the agent run ends before proposing an action.
- Signal text can contain prompt-injection attempts. The model only produces text/artifacts/a gate request; Headcount never carries out an action itself. Treat artifacts from untrusted inputs as untrusted.
- Use [**Settings → Connect → Import a CSV file**](data-integration.md#importing-a-file) to add rows without starting agents.

## Autonomy and trust

### Hard gates

A hard gate is what the console shows as **Needs approval**. The Worker, in `src/worker/gates.ts`, decides whether a run stops:

| Mode | Agents | When the run is held |
| --- | --- | --- |
| Always | Writer, Invoice clerk; custom agents set to always | Every run |
| Screened | First responder, Sales writer; custom agents set to screened | When the agent asks, when a live model's answer is unclear, or when a live run's input or output mentions the gated subject (keywords in English, Spanish, Portuguese, French, Italian, and German) or uses a non-Latin script. By default, every live run, unless you turn off **Approve every message to customers** in Settings |
| Advisory | Idea miner, Expense sorter; custom agents set to advisory | When the agent asks, or when a live model's answer is unclear |
| None | Research; custom agents in Research are read-only | Never gated; an unreadable live answer gets a spot check |

Custom agents inherit their department's hard gate and cannot disable it. A custom agent in a department with a gate action can choose `always`, `screened`, or `advisory`; Research custom agents use `advisory` and never have a gate action.

Requested amounts must be positive and no larger than **Settings → Largest amount an agent may request** (default 10,000). Any other is left off the request, which says so. The currency is the one the agent names, checked against the input; if they disagree, or neither names one, it is shown as not known. A bare `$` is read as USD.

When a live run asks for approval, Headcount lists any amounts and percentages in its work that are not in the input, your guidance for the agent, or your company and department notes. The requested amount is listed even if it appears only in the notes. Keyword screening can also hold harmless work, such as a reply that says no refund is needed. Its limits are listed in [What is not implemented](not-implemented.md#live-models).

### What the dial controls

Each department has an `autonomy` integer from 0 to 100 (defaults: Support 80, Content 60, Sales 40, Research 95, Finance 15). It does **not** override hard gates.

| Department | Hard gate action | Simulation triggers for the gate |
| --- | --- | --- |
| Support | `refund` | Input mentions a refund, credit, money back, or a double or duplicate charge. With no input, some runs ask anyway |
| Content | `publish` | Publishing/drafting content for a channel (Writer is always held) |
| Sales | `offer` | Sales writer: input mentions an offer, discount, price, launch, or promotion. With no input, some runs ask anyway |
| Finance | `money` | Invoice clerk is always held; Expense sorter never asks |
| Research | none | Read-only; always returns `gate: null` |

A live run that read outside text (run input or recent signals), or whose answer had something removed or worth checking, always gets a spot check. For other non-gated runs, a **spot check** is created with probability `100 − autonomy` percent. Sampling is deterministic:

```
hashString(runId) % 100 < 100 - autonomy
```

where `hashString` is FNV-1a over the run id. The same run always gets the same answer, so a retry cannot avoid a check. A spot-check approval is titled `Spot check — <agent>` and includes the run summary.

### Decisions

- **Approve** → the run is marked `completed`.
- **Reject** → the run is marked `rejected`.
- Every decision writes an evaluation row with `source = 'decision'` and verdict `good` (approved) or `needs_work` (rejected), with no numeric score. If the owner later rates the run, their rating replaces that row (`source = 'owner'`, score 1–5).
- A pending request can be decided once; repeat decisions return `409`.
- Approving records your decision. Headcount does not send or carry anything out; a product following the [connect contract](connect-contract.md) fetches the decision and acts itself.

### Metrics

`computeMetrics` (shared by the API and UI) computes over the selected window (7, 30, or 90 days for the overview and performance report; all time for CSV). Approvals and ratings count on the day their run was created:

- `runs`, `completed`, `failed`, `rejected`, `cancelled`, `waiting` (waiting approval), `active` (queued + running).
- `success_rate` = completed ÷ (completed + failed + rejected), on runs' terminal states. Cancelled runs are not counted.
- `approvals_decided`, `approvals_approved`, `approval_rate` = approved ÷ decided (decisions include both gates and spot checks).
- `gated_runs` (approvals of kind `gate`) and `spot_checks` (kind `spot_check`).
- `straight_through_rate` = completed runs that never had an approval record ÷ all runs.
- `avg_quality` = mean numeric evaluation score (decision-only evaluations don't count).
- `avg_latency_ms`, `cost_usd`, `tokens` (input + output).

### Trust score

```
quality_component    = avg_quality === null ? 70 : avg_quality / 5 * 100
acceptance_component = approval_rate === null ? 80 : approval_rate
trust_score          = round(0.6 * quality_component + 0.4 * acceptance_component)
```

With no ratings, quality counts as 70. With no decisions, acceptance counts as 80. Together that gives 74, which is below every department's bar.

### Risk policy and recommendations

| Department | Raise at | Ratings or decisions needed | If it gets it wrong |
| --- | ---: | ---: | --- |
| Research | 82 | 2 | Little; it only reads |
| Support | 85 | 3 | A customer is unhappy |
| Content | 88 | 4 | The mistake is public |
| Sales | 90 | 4 | You promise the wrong price |
| Finance | 94 | 6 | Money is lost |

Sample size = numeric evaluations + decided approvals in the window. The recommendation order is:

1. **Lower by 10** if `approval_rate < 70%` with at least 2 decisions, or `avg_quality < 3.2` with at least 2 numeric ratings. Acceptance is checked first. Clamped to 0.
2. **Keep** if autonomy is already 100.
3. **Too early** if sample size is below the department's minimum.
4. **Raise by 5** if trust score ≥ the department's bar. Clamped to 100.
5. **Keep** otherwise.

Recommendations are advice only. The **Dashboard** performance report shows the trust score, current setting, and suggested delta. **Organization → How closely each department is checked** holds the autonomy dial and the **Apply** button; nothing moves until you move a dial or press Apply. Applying updates the department via `PATCH /api/departments/:id` and writes an audit entry. The API itself does not restrict manual dial changes — the owner can set any value 0–100 at any time.

## Feedback coach

Rates and approval notes are not only metrics: a background feedback review reads new per-agent feedback and drafts an update to that agent's **Your guidance** field. Nothing changes until the owner applies the suggestion.

- **What it reads.** New or edited evaluations with an owner rating note, a verdict of `needs_work` or `bad`, or an approval note. A positive approval with no note is skipped. Each evaluation row has a fingerprint (updated time, score, verdict, note, source), stored in `agent_feedback_seen`, so unchanged feedback is not reviewed twice. Editing a rating makes it new feedback again. Seed/demo feedback is excluded.
- **How it runs.** The minute scheduler starts at most one review at a time for an enabled agent on the team that has unread actionable feedback, no open suggestion, and no failed review in the last 15 minutes. It runs only while schedules are enabled; **Check feedback now** works even when schedules are paused. The review is stored in `agent_feedback_reviews` and travels on the `headcount-runs` queue (or inline when no queue is bound). In Simulation mode it builds a deterministic guidance addition from the notes and ratings without a model call. With a live provider it asks the configured model for a complete updated guidance text, keeping the agent's role, never rules, approval policy, and company facts unchanged. The proposed text and the model's summary are checked by the security gateway before being saved. Live feedback reviews count toward the same monthly budget and daily live-call limit as runs.
- **Where the owner sees it.** Pending suggestions appear on **Organization** and in the agent drawer under **Feedback & improvements**; the Dashboard and sidebar show a count. The drawer also shows completed review history, failures, and a **Check feedback now** button (`POST /api/agents/:id/improve`). The activity log records proposals, no-change reviews, failures, applies, and dismissals.
- **Apply or dismiss.** **Apply to guidance** replaces the agent's guidance only if it still matches the text the suggestion was built from; if the owner changed guidance meanwhile, the request returns `409` and the suggestion can be dismissed. **Dismiss** keeps current guidance. Either decision consumes that feedback batch. Applied changes affect future runs only and are audited as `agent.improved`.
- **Simulation vs live.** In Simulation mode the deterministic proposal appends feedback notes under `Apply these lessons from recent feedback:`. Live models can merge, tighten, and generalize instead. If a review fails (provider error, bad model answer, or budget limit), the feedback is not consumed and the failure is shown in the drawer/activity log; the scheduler retries after 15 minutes. Security-filtered output is consumed as `no_change` instead of retrying forever.
- **Tracking.** `GET /api/improvements?status=pending|all&agent=&limit=&offset=` lists suggestions and history with the exact feedback snapshot used, previous/proposed guidance, status, model, tokens, cost, and error. Audit actions use actor `coach` (`feedback.proposed`, `feedback.reviewed`, `feedback.failed`) or `owner` (`agent.improved`, `agent.improvement_dismissed`).

## Model providers

Choose the provider in **Settings → Model provider**. The UI and API prevent switching to a provider that is not configured.

| Provider | Requirements | How it runs |
| --- | --- | --- |
| `simulation` | None (default) | Deterministic, agent-specific simulators in `src/worker/simulation/`. No network calls and no cost. |
| `workers_ai` | `ai.binding = "AI"` in `wrangler.jsonc` | `env.AI.run(model, { messages, max_tokens, temperature })`. Use a Workers AI model id such as `@cf/openai/gpt-oss-120b`. |
| `openai_compatible` | An API key entered in Settings and an `https://` base URL | `POST <base_url>/chat/completions` with `Authorization: Bearer <saved key>` and `{ model, messages, max_tokens, temperature }`. |

For live providers the Worker builds a system prompt from the agent's name, job, role, your guidance, and the department's approval policy, includes your company and department notes and recent signals (eight, or a week of them for Weekly review) as context, and asks for strict JSON:

```json
{
  "summary": "one sentence for the activity feed",
  "output": "short markdown wrap-up",
  "artifacts": [{ "kind": "short_snake_case", "title": "short title", "body": "markdown deliverable" }],
  "gate": { "type": "refund | publish | offer | money", "title": "short imperative title", "description": "specifics", "amount_cents": 4900, "currency": "USD" }
}
```

- `gate` is forced to `null` for Research, and must match the department's gate action. An explicit `null` means no gate is needed; a missing or invalid value holds the run. The Worker makes the final decision (see [Hard gates](#hard-gates)).
- If the model returns prose instead of JSON, the raw text becomes the output and a single `note` artifact, and the run is held for review.
- Answers are limited to 4,096 tokens, including any the model spends on reasoning. A cut-off answer fails the run with a clear message.
- OpenAI-compatible calls time out after 120 seconds. Temporary failures are retried up to three times; then the run is marked `failed` with a readable error.
- Cost is estimated from returned token usage (or text length) and the prices per million tokens in Settings. Every attempt counts, including failed ones. The defaults match the default model; update them when you change models.
- Live runs fail with a clear message once this month's spend reaches the budget or the daily limit is used (both in UTC). A budget of 0 blocks live runs. Each run sets aside an estimated cost of 12,000 input and 4,096 output tokens before it starts, so runs that start together cannot pass a limit together.
- Changing provider, model, base URL, or budget never rewrites past runs. Each run stores the provider and model that produced it.
- The OpenAI-compatible API key is entered, replaced, or removed in **Settings → Model provider**. It is encrypted at rest with AES-GCM under a key derived from `SESSION_SECRET`, never returned by the API, and only its last four characters are shown. No CLI secret is needed.
- The key is only sent to the saved `https` base URL. Redirects are not followed, and base URLs cannot embed credentials, use a single-label host, or point at local, private, carrier-grade NAT, documentation, multicast, or reserved IPv4/IPv6 addresses (including IPv4-mapped IPv6). DNS names are not resolved by the Worker; use a public provider hostname you trust and rely on Cloudflare's outbound restrictions. Never put API keys in source code or notes.
- Requests identify as `Headcount/<version>`. Calls to `opencode.ai` include a stable `x-opencode-session` derived from the run id so OpenCode Go can route and cache retries of the same run together.
- Provider errors are reduced to a plain explanation plus where to fix or check it, and secrets and personal data are redacted before the error is stored. Failed runs are not retried automatically after a settings change: fix the issue, then press **Run again** on the run.

## API reference

All `/api/*` routes require a valid `hc_session` cookie, except `/api/health`, `/api/auth/*`, and the `/api/connect/v1/*` contract routes, which use a product token from **Settings → Connect**. On cookie routes, state-changing requests with a mismatched `Origin` header are rejected with `403`. Connected-product calls are limited to 120 requests per minute per tool (`429` with `Retry-After` beyond that). Errors are JSON `{ "error": "message", "code"?: "…" }` with an appropriate status (`400`, `401`, `403`, `404`, `409`, `413`, `429`, `503`); security refusals add classification details for the signed-in owner. The full description, with all fields and limits, is in [openapi.json](openapi.json).

| Method & path | Purpose |
| --- | --- |
| `GET /api/health` | `{ ok, db }`; returns `503` when the database is unavailable. Version and configuration details are not public |
| `GET /api/auth/me` | `{ authenticated, needs_setup, needs_passcode?, can_create? }`; does not name missing secrets |
| `POST /api/auth/setup` | Body `{ code, password }`; creates the passcode once, using `SETUP_CODE`, and signs in |
| `POST /api/auth/login` | Body `{ password }`; sets session cookie (7 days), rate-limited per IP after 8 failures in 10 minutes (`429`) |
| `POST /api/auth/logout` | Revokes the current server-side session and clears the cookie; returns `{ ok, revoked }` |
| `POST /api/auth/logout-all` | Requires a session; revokes every owner session and clears the cookie |
| `GET /api/overview?window=7\|30\|90` | KPIs, departments with metrics, pending approvals, recent runs, upcoming runs, activity, meta flags |
| `GET /api/org` | Departments with their agents and totals |
| `PATCH /api/departments/:id` | Body `{ autonomy: 0–100, notes }`, either or both |
| `POST /api/agents` | Body `{ template_id?, department_id?, name?, job?, role?, never?, gate_mode?, reads?, week?, capabilities?, instructions?, feed?, source_id?, type?, operations?, schedule_cron?, schedule_tz? }`; `template_id` fills omitted fields and enforces its approval floor, allowed signals, and base limits; an optional feed is created in the same request, and the agent starts switched off |
| `PATCH /api/agents/:id` | Body subset of `{ instructions, schedule_cron, schedule_tz, enabled, capabilities }`; custom agents also accept `{ name, job, role, never, gate_mode, reads, week }` |
| `POST /api/agents/:id/add` | Body `{ feed, … }`; adds an agent to the team or gives an existing agent more work |
| `DELETE /api/agents/:id` | Takes a built-in agent off the team, or archives a custom agent; its work is kept |
| `POST /api/agents/:id/run` | Body `{ input?, test? }`; creates and dispatches a manual run (`202`) |
| `POST /api/agents/:id/improve` | Queues a feedback review for one agent now and returns `{ review }` (`409` when there is no new feedback) |
| `GET /api/improvements?status=pending\|all&agent=&limit=&offset=` | Pending suggestions or review history, with the feedback each read and the proposed guidance |
| `POST /api/improvements/:id/apply` | Applies a pending suggestion to the agent's guidance (`409` if guidance changed or it is no longer pending) |
| `POST /api/improvements/:id/dismiss` | Dismisses a pending suggestion and consumes its feedback batch |
| `GET /api/runs?department=&agent=&status=&q=&limit=&offset=` | Run list (newest first); `q` searches id, agent, summary, and input |
| `GET /api/runs/:id` | Run with artifacts, approval, and evaluation |
| `POST /api/runs/:id/evaluate` | Body `{ score: 1–5, verdict: good\|needs_work\|bad, note? }` |
| `POST /api/runs/:id/cancel` | Cancels a queued or running run (`409` if already finished) |
| `POST /api/runs/:id/rerun` | Re-runs a finished run with the same input (`409` if still open) |
| `GET /api/approvals?status=pending\|decided\|all&limit=&offset=` | Approval list; pending ones include their artifacts |
| `POST /api/approvals/:id/decide` | Body `{ decision: approved\|rejected, note?, operations?, artifact_edits? }`; `artifact_edits` is a list of `{ id, body }` edits saved before approving and fed to the feedback coach |
| `GET /api/knowledge` | List knowledge documents |
| `POST /api/knowledge` | Body `{ title, body, department_id? }`; stores a chunked company or department document (`201`) |
| `DELETE /api/knowledge/:id` | Removes a knowledge document and its chunks |
| `POST /api/knowledge/search` | Body `{ query, department_id? }`; returns ranked excerpts from accessible knowledge |
| `GET /api/data/tables` | List imported read-only data tables |
| `POST /api/data/tables` | Body `{ name, department_id?, csv? \| columns?, rows? }`; stores a table (`201`) |
| `DELETE /api/data/tables/:id` | Removes an imported table |
| `POST /api/data/query` | Body `{ table, filter?, limit? }`; filtered read-only query over an imported table |
| `POST /api/web/search` | Body `{ query }`; read-only web search (Tavily, Brave, or DuckDuckGo fallback) |
| `POST /api/web/fetch` | Body `{ url }`; reads one public HTTPS page as bounded text |
| `GET /api/handoffs` | List configured agent handoffs |
| `POST /api/handoffs` | Body `{ from_agent_id, to_agent_id }`; starts the next agent after a run completes or is approved (`201`) |
| `DELETE /api/handoffs/:id` | Removes a handoff |
| `GET /api/outcomes` | Run outcome summary and recent outcomes |
| `POST /api/runs/:id/outcome` | Body `{ status: executed\|failed, detail? }`; records what happened after approval |
| `DELETE /api/demo` | Removes the demo data and keeps your own work |
| `PATCH /api/sources/{id}/operations/{name}` | Body `{ enabled }`; switches a product's operation on or off for the whole tool. Each agent also needs the operation assigned for a specific event |
| `PATCH /api/sources/{id}/events/{type}/schedule` | Body `{ schedule_cron?, schedule_tz?, record_type? }`; sets, changes, or clears the schedule of a scheduled case (`schedule_cron: null` clears it) |
| `DELETE /api/sources/:id/events/:type/agents/:agent` | Removes an agent from a product's event |
| `/api/connect/v1/…` | The [connect contract](connect-contract.md), with a product's token |
| `POST /api/start` | Body `{ org_name, owner_name, timezone }`; removes demo/simulated work and returns agents to the catalogue switched off |
| `GET /api/schedule` | Schedules, upcoming runs, server time |
| `POST /api/scheduler/tick` | Runs the scheduler now; returns `{ initialized, due, recovered, errors, runIds, skipped?, server_time }` |
| `GET /api/performance?window=7\|30\|90&days=7\|14\|30` | Totals, per-department metrics + recommendation + trend, company trend |
| `GET /api/settings` | Settings plus integration meta and month-to-date spend |
| `PATCH /api/settings` | Subset of `{ org_name, owner_name, provider, model, base_url, api_key, clear_api_key, timezone, schedule_enabled, monthly_budget_usd, daily_run_limit, price_in_usd, price_out_usd, strict_gates, retention_days, max_amount, company_notes }` |
| `POST /api/signals/import` | Body `{ type, items: [{ title, body?, subject?, n? }], mask? }`, up to 100 items; starts no runs. `n` tells identical rows apart |
| `GET /api/connect` | Setup checklist, connected tools, and the newest signals |
| `POST /api/sources` | Body `{ name, mask? }`; returns the tool's token once (`201`) |
| `POST /api/sources/:id/rotate` | Body `{ overlap_hours? }` (0–168, default 24); returns a new tool token once. `0` revokes the old token immediately; otherwise the previous token works until `previous_token_expires_at` |
| `POST /api/sources/:id/revoke-previous` | Clears a rotated-out token immediately while keeping the current token and tool configuration; returns `{ ok, revoked }` |
| `POST /api/sources/:id/cases` | Body `{ type, description, department, kind?, operation?, agent?, trigger?, schedule_cron?, schedule_tz?, record_type? }`; configures an event or scheduled output case on a tool (`201`). A scheduled case needs `operation`, `agent`, `schedule_cron`, and `schedule_tz` |
| `DELETE /api/sources/:id` | Removes a tool and its tokens |
| `GET /api/export/runs.csv?window=` | CSV of runs (optional window in days, up to 5,000 rows) |
| `GET /api/export/evaluations.csv` | CSV of evaluations (up to 5,000 rows) |
| `GET /api/security/events` | Paginated security audit events (hashes and metadata, not content) |
| `GET /api/security/quarantine` | Paginated held content, already redacted |
| `POST /api/security/quarantine/:id/review` | Body `{ decision: approve\|discard }`; records a review decision, and discard erases the copy |

## Operations

- **Logs:** `npx wrangler tail` streams live Worker logs. Operational events are JSON lines with `ts`, `level`, `event`, and safe fields (request/run/job ids, queue, attempts); secrets and customer text are not logged. API responses include `X-Request-Id` for correlation.
- **Health:** `GET /api/health` checks D1 and returns `503` with `{ ok: false, db: false }` when the database is unavailable. It does not expose the app version, secret configuration, or server time. Point liveness/readiness probes at it and alert on non-200.
- **Failed runs and DLQ:** a run that uses all its attempts is marked `failed` with its last error; use **Run again**. Jobs that exhaust queue retries go to `headcount-runs-dlq`; a DLQ consumer logs each one as structured JSON and records an `audit_log` entry (`queue.dead_lettered`) instead of dropping it silently. Alert on that action or on `queue.dead_letter` logs.
- **Feedback reviews:** the background coach reserves budget atomically at claim time, includes in-flight run reserves, and resets reviews stuck in `queued`/`running` for more than 10 minutes to `failed`, so one interrupted review cannot block future ones. A failed review is retried after 15 minutes.
- **Backups:** `npm run backup` writes a timestamped SQL dump to `backups/` (ignored by git); use `npm run backup -- --local` for local state. For scheduled protection, run that command from your own cron/CI or use Cloudflare D1 Time Travel / scheduled exports. To restore, see [Backups and restore](#backups-and-restore).
- **Session invalidation:** sessions are stored in `owner_sessions`. Signing out revokes the current session immediately; **Settings → Workspace → Sign out everywhere** (`POST /api/auth/logout-all`) revokes every session. Resetting the passcode, or changing `APP_PASSWORD` or `SESSION_SECRET`, also ends every session. Changing `SESSION_SECRET` still requires re-entering the provider API key.
- **Cleanup:** remove the demo from Settings, and use the retention setting for old work.

## Backups and restore

```bash
npm run backup                  # remote D1 export to backups/headcount-remote-<timestamp>.sql
npm run backup -- --dry-run     # print the wrangler command without running it
npm run backup -- --local       # local D1 export
```

Keep backups outside the repository and encrypt them if they contain customer data. Also enable D1 Time Travel for short-term point-in-time recovery and/or schedule `npm run backup` in your own automation.

Restore options:

- **Point-in-time:** `npx wrangler d1 time-travel restore headcount-db --timestamp=<ISO time>` restores D1 to that time (discards later writes).
- **SQL dump into a fresh database:** create a new D1 database, update `database_name`/binding in `wrangler.jsonc`, apply it with `npx wrangler d1 execute headcount-db --remote --env= --file backups/headcount-remote-<timestamp>.sql`, then run `npm run db:migrate:remote` if the dump predates newer migrations, deploy, and run `npm run check:deploy -- <url>`. Test the restore on a staging database before relying on it.

## Upgrading and rolling back

To upgrade:

1. Read the [changelog](../CHANGELOG.md) for new settings or secrets.
2. Back up: `npx wrangler d1 export headcount-db --remote --output backup.sql`, and note the current time.
3. `git pull` and `npm install`.
4. `npm run db:migrate:remote`, always before deploying.
5. `npm run deploy`, then `npm run check:deploy -- <url>`.

To roll back the code, run `npx wrangler rollback`. Migrations are written so that the previous version works with the newer schema. To restore the data as well, use D1 Time Travel: `npx wrangler d1 time-travel restore headcount-db --timestamp=<time before the upgrade>`. This discards everything written since then.

## Questions

**Does approving something pay or send it?** No. It records your decision. A product that follows the [connect contract](connect-contract.md) fetches the decision and carries it out itself.

**Can I use it for a team?** No. There is one passcode and one owner.

**Can I add an agent without code?** A custom agent can be configured from **Organization → Add an agent → Create a custom agent**, **Settings → Connect → Add a case**, or `POST /api/agents`, with its own role, approval mode, and recent signals. Starter templates fill in proven defaults, and both creation screens use the same form and checks. Built-in roles, new capabilities such as tools, and new hard-gate types still need code; see [Adding or changing an agent](../CONTRIBUTING.md#adding-or-changing-an-agent).

**Why does my refund say the currency is not known?** Neither the input nor the model named one clearly. Write it in the input, such as `€49` or `49 EUR`.

**Why is my provider refused?** Check that the base URL uses `https` with a public host and no embedded credentials, and that an API key is saved in Settings.

## Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| A connected app gets `401` from `/api/connect/v1/*` | Its token was removed or is wrong, or it is calling a console route | Use the token from **Settings → Connect**, and only call the `/api/connect/v1/*` routes with it |
| A connected app gets `429` | It made more than 120 calls in a minute, or the workspace-wide signal safety cap was hit | Wait for `Retry-After`, then poll less often; check activity/security logs |
| Login page says setup is not finished (`503`) | `SESSION_SECRET` missing or short, or `APP_PASSWORD` set and short | If it is missing, `npm run setup`, or `npm run init:local` on your own computer. Neither changes an existing value: replace a short one with `npx wrangler secret put <NAME>`, or edit `.dev.vars` |
| Login page asks for a setup link | No passcode yet, and no `SETUP_CODE` | Run `npm run passcode:reset` to print a new setup link |
| `401` on every API call right after login | A proxy sends `x-forwarded-proto: https` to a browser using `http://`, so the cookie is marked `Secure` and dropped; or clock skew | Use `https://`, and check the proxy and the clock |
| Runs stay `queued` | A retry is pending, or the queue consumer is not deployed or has a different name | Check `wrangler.jsonc` producer/consumer/DLQ names; check `wrangler tail`; on Cloudflare, ensure the queue exists |
| "Failed to start the remote proxy session" | Started with the remote-only `AI` binding and no Cloudflare login | Use `npm run dev`, or run `npx wrangler login` before `npm run dev:ai` |
| A page shows an error after an upgrade | The database is missing a change | `npm run db:migrate:remote` |
| The console is empty | New installs start blank | Connect an app and send an event, run an agent, import a CSV, or load the demo with `npm run demo:local` |
| A live run fails with a budget or daily limit message | The limit in Settings was reached | Raise it, or wait for the next day or month (UTC) |
| A live run says the model was deprecated | The provider retired it | Choose a current model in Settings |
| Scheduled agents never fire | Schedules are lazily initialized; first tick only sets `next_run_at` | Wait for the next matching minute after the first tick, or check `wrangler tail`; confirm Settings → Scheduled runs is on and the agent is enabled |
| Saving Settings says to add an API key or the Workers AI binding | Missing key in Settings or binding for the chosen provider | Enter the key in Settings; add the binding and redeploy if bindings changed |
| "The provider base URL must use https / be a public address" | The base URL is not allowed | Use an `https://` public provider URL without a username or password |
| Vitest fails to start with cloudflare pool errors | Stale `dist/client` or missing deps | Run `npm install`, `npm run build`, then `npm test` |
