# Security and reliability remediation roadmap

This roadmap records the audit findings and the order in which they were addressed. The source audit covered architecture, multi-tenancy, authentication, API security, database integrity, workers, frontend, open-source quality, supply chain, performance, testing, and operations.

## Completed (in order)

1. **Security gateway boundaries (P0)**
   - `SEC-01`: recursively sanitize every string in nested objects/arrays of connected-product operation params through the output gateway; strip links and collect nested values for figure warnings; expose nested fields in the approval editor.
   - `SEC-02`: validate connected-product and event language tags, redact secrets in manifest product/event/operation descriptions and schemas before storage, use the gateway's redacted/escaped content for prompt metadata, and mark manifest metadata as untrusted data.
2. **Feedback coach budget and recovery (P0)**
   - `SEC-03`: claim a queued feedback review and reserve budget in one conditional D1 `UPDATE`; include in-flight run and review reserves, persist provider/model/cost at claim time, and reconcile actual cost at completion/failure.
   - `REL-01`: recover stale queued/running feedback reviews (10 minute cutoff) in the scheduler and before owner-triggered reviews; run feedback scheduling even when agent schedules are paused.
3. **Connect token revocation (P0)**
   - `SEC-04`: allow `overlap_hours: 0` for immediate old-token revocation; add `POST /api/sources/{id}/revoke-previous` and a **Revoke old token** UI action.
4. **Session revocation (P1)**
   - `SEC-05`: add `owner_sessions` migration; include a session id in signed tokens; verify existence/revocation/expiry; revoke on logout; add `POST /api/auth/logout-all` and **Sign out everywhere**; clean expired sessions in retention; reset script clears sessions.
5. **Deployment and public surface hardening (P1)**
   - `SEC-06` / `SEC-10`: reduce `/api/health` to `{ ok, db }` with `503` on database failure; remove public version/config/server time and missing-secret names; update deployment check to reject leaked fields; keep Cloudflare Access/WAF guidance in `SECURITY.md` and `docs/configuration.md`.
6. **Provider egress and error handling (P1)**
   - `SEC-07`: strengthen provider base URL validation for reserved IPv4/IPv6 ranges, IPv4-mapped IPv6, single-label hosts, and special-use hostnames; document the DNS-resolution residual and recommend trusted public provider hosts.
   - `SEC-08`: redact secrets and personal data from provider error text before storing it on runs/audit logs.
   - `SEC-09`: per-source signal quota (60/min) with a wider global safety cap (600/min) so one tool cannot starve another.
   - `SEC-11`: preserve terminal product decisions when assignments disappear by resolving original product context from the signal where possible; tests/documentation clarify behavior.
7. **Observability, DLQ and backups (P1)**
   - `OPS-01`: structured JSON logging (`logEvent`/`logError`), `X-Request-Id` on API responses, request context in unhandled-error logs; DLQ consumer records `queue.dead_lettered` in the audit log and structured logs; health semantics and probe guidance; backup script (`npm run backup`), restore runbook, and retention cleanup for expired sessions.
8. **Performance groundwork (P1/P2)**
   - `PERF-01`: single-read session verification joining `owner_sessions` and `owner_auth`, throttled `last_seen_at` writes, expression indexes for signal kind/created and scope/created, bounded recursive sanitizer, and batched/lower-overhead tracking paths where feasible. Remaining gateway write batching is noted below.
9. **Tests and documentation**
   - Unit/integration tests for nested params, manifest sanitization, language validation, token rotation/revocation, session revocation, concurrent feedback budget reservation, stale review recovery, provider error redaction, DLQ audit logging, per-source signal fairness, and updated OpenAPI/docs route parity.
   - E2E coverage for sign-out-everywhere and old-token revocation UI flows.
   - Documentation updates across `README.md`, `SECURITY.md`, `docs/connect-contract.md`, `docs/security-gateway.md`, `docs/configuration.md`, `docs/not-implemented.md`, `docs/README.md`, `CHANGELOG.md`, and this roadmap.

## Deliberately deferred / architectural decision

- **`ARCH-01` multi-tenant SaaS conversion:** Headcount is explicitly a single-owner, one-deployment-per-customer application (`docs/not-implemented.md`). Moving to shared multi-tenancy (tenant columns/RLS, organizations, RBAC, invitations, per-tenant credentials/jobs/caches/search) is an XL architectural redesign and would change the product model, not a remediation patch. It is intentionally not implemented in this pass; if Headcount becomes multi-tenant SaaS, schedule it as its own milestone with isolation property tests before onboarding a second customer.
- **`PERF-01` remaining gateway write batching:** per-run security event writes were reduced by expression indexes and single-read session verification; batching the remaining per-signal security event inserts requires a broader gateway API change and should be benchmarked before changing audit guarantees.
- **`QUAL-01` full `engine.ts` split:** domain behavior is unchanged; splitting into smaller modules is a maintainability refactor planned separately to avoid mixing a large move with security changes.
