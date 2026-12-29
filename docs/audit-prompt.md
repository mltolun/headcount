# Repository audit prompt

Copy everything below into an audit session for this repository. It is written for Headcount specifically: a self-hosted, open-source SaaS-style app on Cloudflare Workers and D1, with a React client, a public API/SDK, an event "Connect" layer, and several external integrations.

---

You are auditing **Headcount** (`/home/minipc/projects/headcount`) as an open-source, self-hostable SaaS product. You are not implementing fixes. You are producing an evidence-backed audit with a prioritized plan.

## Product context

Headcount lets a small company run AI agents that draft work and wait for human approval before risky actions. It runs in the user's own Cloudflare account (Workers, D1, optional Workers AI / external model key). Key surfaces:

- `src/worker/` — Hono API, auth, agents/engine, approvals, scheduling/cron, delivery, security gateway (redaction, detection, output filtering, audit), insights, products, repository layer.
- `src/worker/routes/` — HTTP routes: approvals, connect, exports, insights, organization, products, public, runs, scheduling, security, settings.
- `src/worker/simulation/` — simulated agent behavior for local/demo use.
- `src/shared/` — shared types, catalog, agents, metrics, masking, CSV, money.
- `src/client/` — React UI (pages: Dashboard, Organization, Runs, Approvals, Schedule, Performance, Connect, Settings, Login).
- `sdk/headcount-connect/` — public client SDK.
- `docs/` — product, integration, security, contributor docs, OpenAPI spec.
- `migrations/`, `seeds/`, `scripts/`, `examples/`, `tests/`, `e2e/`.

First read `README.md`, `docs/not-implemented.md`, `docs/integrations.md`, `docs/connect-*.md`, `docs/security-gateway.md`, `docs/configuration.md`, `docs/maintaining.md`, `CONTRIBUTING.md`, and `SECURITY.md`. Treat those files as claims to verify, not as proof.

## Audit goals

Produce findings in these four areas, in priority order:

1. **SaaS open-source functionality**
   - Is the product actually usable end to end by a self-hosting operator (install, setup, auth/passcode, migrations, model configuration, upgrades, backups/reset, deploy checks, error recovery)?
   - Are SaaS expectations missing or half-done: multi-user/roles/tenancy, account recovery, billing (if intentionally absent, is that clear?), rate limiting/quotas, observability, data export/deletion, audit trail, privacy/retention, admin operations, API versioning, license/third-party notices, release/versioning, support boundaries?
   - Does the repo honestly separate "works with simulation" from "works with a real model" from "not implemented"? Check README and docs claims against actual code paths and tests.
   - Look for open-source readiness gaps: dead or private-only assumptions, hardcoded URLs/secrets, missing env documentation, setup friction, contributor traps, generated artifacts committed or missing, CI coverage vs local commands.

2. **Repeated integrations (duplication and fragmentation)**
   - Map every external ingress/egress path: Connect routes, contact-form/Zendesk/webhook connectors, signal ingestion, event mapping, outbound action webhook, SDK, CSV/file import, public API, scheduled jobs, model providers, and examples.
   - Identify duplicated or near-duplicated logic (signature verification/HMAC, secret handling, payload validation, idempotency, retries/backoff, error mapping, event normalization, redaction, audit logging, auth/scoping, rate limiting, response shaping).
   - Flag inconsistent contracts between integrations (naming, payload shapes, status codes, auth model, replay/duplicate handling, error semantics, docs vs code, SDK vs API).
   - Recommend a small number of shared primitives/adapters and a concrete migration order; do not propose a generic framework unless the evidence justifies it.

3. **Functionality and correctness**
   - Trace critical flows through code and tests: first-run setup -> login -> add/configure agent -> run -> approval/rejection -> rating -> autonomy/trust changes; scheduled runs and signal-triggered runs; security gateway redaction/injection handling; Connect connector receipt -> agent assignment -> run -> action delivery; exports/imports; settings/model switching; reset/recovery.
   - Check authorization boundaries, workspace isolation, input validation, SSRF/secret exposure, prompt-injection handling, dangerous actions behind gates, idempotency, failure modes, and data integrity (migrations vs types vs queries).
   - Verify whether tests cover the real behavior or mostly mocks/simulation. Note untested or weakly tested paths, and docs that overpromise relative to what exists.
   - Identify broken or misleading edges: TODO/FIXME, dead code, unused exports, stale routes, mismatched OpenAPI schemas, UI states that can strand a user, and examples that no longer run.

4. **Clarity**
   - Documentation clarity and consistency: README, docs index, glossary, configuration, integration docs, security docs, not-implemented list, CHANGELOG, CONTRIBUTING. Are terms used consistently (agent, run, signal, connector, case, product, approval gate, department, autonomy)? Are instructions reproducible?
   - Code clarity: naming, module boundaries, obvious ownership, comments where non-obvious, consistency of error handling and types, discoverability from routes to engine to storage.
   - UX clarity: can a new operator tell what is real vs simulated, what is safe vs risky, what is waiting on them, and how to undo/recover? Are empty, error, loading, and permission states clear? Is accessibility (labels, focus, keyboard, contrast) considered?
   - Contributor clarity: can a new contributor find where to add an agent, an integration, a migration, a route, or a test without insider knowledge?

## Method and constraints

- Work from the repository as it exists; verify claims with file/line evidence. Do not assume a feature works because a doc says so.
- Prefer reading code, running existing checks (`npm test`, `npm run typecheck`, `npm run lint`, `npm run format:check`, `npm run openapi:schemas` diff, `npm run check:deploy` if safe, and targeted greps) over speculation. Do not modify files, commit, deploy, or call real external services with secrets.
- Ignore generated/irrelevant directories (`node_modules/`, `coverage/`, `dist/`, `.wrangler/`, test artifacts) except where committed/generated output creates a real repo issue.
- Do not report style nits as findings unless they measurably harm clarity or consistency.
- Be skeptical of your own findings: label each as **Confirmed** (verified in code/tests), **Likely** (strong evidence, needs a quick check), or **Speculative** (hypothesis to investigate).
- Keep security findings precise and non-exploitative: describe impact and general remediation without weaponized payloads.

## Severity

Use this scale:

- **P0 / Critical**: data loss, auth bypass, secret exposure, destructive action without approval, or blocks all self-hosting.
- **P1 / High**: core flow broken for a real deployment, repeated integration bug causing duplicate/lost events, serious security/privacy gap, or docs that materially mislead operators.
- **P2 / Medium**: important functionality gaps, significant duplication with maintenance cost, inconsistent contracts, or missing SaaS/OSS operational capability.
- **P3 / Low**: clarity, naming, docs polish, test gaps, minor inconsistency.

## Required output

Return a single report with these sections:

1. **Executive summary** — 8–12 bullets: what works, what is risky, the top 5 actions.
2. **Scope and evidence** — what you read, what commands you ran, their results, and what you could not verify.
3. **Repository map** — concise map of surfaces (UI, API routes, engine, storage, integrations, SDK, docs, tests) and the critical data/control flow.
4. **Integration inventory and duplication matrix** — table of every integration/ingress/egress path with: entry point, auth, payload/contract, idempotency/retry behavior, audit logging, tests, docs, and duplication notes. Then list duplicated primitives with evidence and a recommended shared abstraction.
5. **Functionality audit** — end-to-end flow table (flow, expected behavior, actual behavior, evidence, verdict: works / partial / broken / simulated). Include gap analysis against SaaS/OSS expectations and against `docs/not-implemented.md`.
6. **Clarity audit** — docs, code, UX, and contributor clarity findings, with specific file references and concrete rewrites/reorganizations where useful.
7. **Findings** — numbered list. Each finding must include:
   - Title, severity (P0–P3), confidence (Confirmed/Likely/Speculative), category (SaaS-OSS / Integrations / Functionality / Clarity)
   - Evidence: file paths and line numbers, command output, or code excerpt
   - Impact: who is affected and how
   - Recommendation: smallest concrete fix or refactor
   - Effort: S / M / L
   - Verification: test, check, or manual step that proves the fix
8. **Prioritized remediation plan** — phases (stop-the-bleeding, correctness/security, integration consolidation, SaaS/OSS readiness, clarity/docs, tests) with sequenced items, dependencies, and a quick-win list.
9. **Open questions and assumptions** — anything that needs the maintainer's intent before acting.

Rules for the report:

- Lead with evidence, not generalities. Every finding needs at least one concrete path/line or command result.
- Separate "missing by design" (documented non-goals) from "missing accidentally" (undocumented gaps).
- Distinguish simulation-only behavior from real-model/production behavior everywhere it matters.
- Do not pad the report; cap findings at what the evidence supports. If something is solid, say so briefly.
- Do not write code changes. Do not create branches or PRs unless explicitly asked after the report.
