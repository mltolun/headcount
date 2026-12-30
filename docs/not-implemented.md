# What is not implemented

Headcount is an alpha for one owner. This page lists what it does not do, and what to watch for if you use it.

## Integrations

- **Headcount does not carry out actions itself.** Approving a refund, post, offer, or invoice only records your decision. An app that follows the [connect contract](connect-contract.md) fetches the decision and carries it out with its own credentials and reports the result. Scheduled cases can start proactive work such as posts and digests, but the app still polls for the decision. There are no ready-made email, payment, CRM, or publishing integrations, no one-way signal endpoint, and no outbound webhooks or alerts.
- **No lookups.** Headcount cannot fetch a customer's or order's history, and most agents read only the 8 newest signals, so an imported file is not a searchable history. A connected tool can push one bounded, expiring context snapshot per subject, but Headcount never queries the tool and keeps no searchable history.
- **Hiding personal details is by pattern.** Names and street addresses are not detected. See [what it covers](data-integration.md#hiding-personal-details).
- **Agents have no tools.** Live models cannot browse, read your accounts, or fetch competitor pages. Agents know only what is listed in [company data](data-integration.md).
- **Simulated work is fiction.** Simulators use the amount in your input and the customer named on a signal where they can, and prepared examples otherwise.

## Live models

- **Models make mistakes, including with amounts.** In our test runs, models asked to refund $98 for a duplicate $49 charge, and once asked to refund "both charges" without an amount. Approvals point out a missing amount and list figures that are not in the input, but they cannot catch everything. Always check.
- **A model's summary can be wrong about what happened.** In one test it said "Sent" about a message that was only drafted. Only you, or a connected app that fetches the decision, can carry anything out.
- **Currencies are read from a short list.** Symbols and three-letter codes are recognised; spelled-out names other than "euro" are not. When unsure, Headcount shows the currency as not known.
- **Tested with real Workers AI models by hand, not in CI.** On 28 December 2026 the default model answered 10 of 10 sample tasks in the expected format, twice, and all gated work was held. OpenAI-compatible providers are covered only by automated tests with stand-in responses.
- **Screening is not a guarantee.** For First responder and Sales writer, the Worker looks for keywords in English, Spanish, Portuguese, French, Italian, and German, and holds text in non-Latin scripts. Unusual wording can slip through. **Approve every message to customers** in Settings is on by default and holds every live run of these agents. If you turn it off, the keywords decide which messages ask for approval; the rest wait as spot checks if they read outside text.
- **Agents that only prepare or read work are not screened.** For example, Idea miner and Expense sorter need your approval only when the model asks or its answer is unreadable. They can still be picked for a spot check.
- **The budget is an estimate.** Spend is calculated from the prices you enter in Settings and the usage your provider reports. Set a hard limit at your provider too.
- **Cancelling does not stop a model call already in progress.** Its result is discarded, but it still costs money.

## Deliberate limits

- **One owner.** There are no user accounts, roles, or teams.
- **Seven built-in agents in five departments.** You add them from a catalogue and give them guidance, or configure **custom agents** from Organization or Connect with their own role, never, approval mode, and recent signals. Custom agents have a generic placeholder in Simulation; connect a live model to test their real work. New built-in roles, tools, new hard-gate types, and job-specific simulators still need code. See [CONTRIBUTING.md](../CONTRIBUTING.md#adding-or-changing-an-agent).
- **English interface only.**

## Operations

- **Connected-product contract calls are limited to 120 per minute per tool**, and stored signals to 60 per minute per source (600 per minute overall, imports excluded). These protect your budget, not your whole Worker request quota; use Cloudflare rate limiting for that.
- **Nothing is deleted unless you turn on retention** in Settings.
- **No push notifications or alerts.** There are no email, chat, or webhook notifications; check the dashboard, sidebar badges, and Organization page for approvals, feedback suggestions, and failed runs, and have your connected app poll decisions.
- **Schedules do not fire by themselves in local development.** Use **Schedule → Start due agents now**.
- **It has had only a small load test,** on one computer with simulated work: of 70 signals from one source ingested at once, the per-source limit accepted 60, and all 120 runs they started finished (two agents handled each ticket then). It has not run in production over a long period.

## Project

- **No dedicated private conduct email or form is published yet.** Request a private channel from the maintainer through GitHub before sharing details. Code ownership is in `.github/CODEOWNERS`.
- **Releases are made by pushing a version tag.** The GitHub release workflow verifies the checks and publishes the release; see [CONTRIBUTING.md](../CONTRIBUTING.md#releasing).
- **TypeScript stays on version 6** until typescript-eslint supports version 7.
