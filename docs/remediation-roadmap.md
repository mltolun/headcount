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
   - `PERF-01`: single-read session verification joining `owner_sessions` and `owner_auth`, throttled `last_seen_at` writes, expression indexes for signal kind/created and scope/created, bounded recursive sanitizer, and batched security-event writes (`flushSecurityEvents`, chunks of 100) from live runs, signals/imports and gateway checks.
9. **Code organization and remaining performance points**
   - `QUAL-01`: split `engine.ts` into `runs.ts`, `scheduler.ts`, `signals.ts`, `retention.ts`, and `workspace.ts`, keeping `engine.ts` as a compatibility re-export facade.
   - `PERF-01`: buffer security gateway events in `callLlm`, `ingestSignal`, and `importSignals`, writing them in D1 batches of 100 via `flushSecurityEvents`.
10. **Tests and documentation**
   - Unit/integration tests for nested params, manifest sanitization, language validation, token rotation/revocation, session revocation, concurrent feedback budget reservation, stale review recovery, provider error redaction, DLQ audit logging, per-source signal fairness, and updated OpenAPI/docs route parity.
   - E2E coverage for sign-out-everywhere and old-token revocation UI flows.
   - Documentation updates across `README.md`, `SECURITY.md`, `docs/connect-contract.md`, `docs/security-gateway.md`, `docs/configuration.md`, `docs/not-implemented.md`, `docs/README.md`, `CHANGELOG.md`, and this roadmap.

## Closed by architecture decision / completed in this pass

- **`ARCH-01` multi-tenant isolation and RBAC — closed as not applicable to the supported deployment model.** Headcount is explicitly a single-owner, one-deployment-per-customer application (`README.md`, `docs/not-implemented.md`, `SECURITY.md`). The supported security boundary is one Cloudflare account/deployment per customer; there is no shared multi-tenant hosting mode, so adding tenant columns, RLS, organizations, memberships, invitations and roles would create a different product and an unvalidated migration surface. The architecture decision is: do not host multiple customers in one deployment; give each customer their own Worker/D1/Queues deployment. If SaaS multi-tenancy is ever pursued, it must be a separately scoped XL milestone with tenant-scoped authentication, mandatory tenant predicates/RLS, RBAC/org membership, per-tenant credentials/jobs/rate limits, and a cross-tenant isolation property-test suite before onboarding a second customer.
- **`QUAL-01` engine split — completed.** `src/worker/engine.ts` is now a compatibility re-export facade over focused domain modules: `runs.ts` (run lifecycle, budgets, approvals, evaluation, recovery), `scheduler.ts`, `signals.ts` (ingestion/import/idempotency), `retention.ts`, and `workspace.ts` (demo reset/start-for-real/record erasure). Existing callers and tests keep the same public imports.
- **`PERF-01` remaining gateway batching — completed.** `evaluateGateway` accepts an optional pending-event buffer; `callLlm`, signal ingestion/imports and other gateway paths queue events and flush them through `flushSecurityEvents` in chunks of 100, reducing per-run D1 write amplification while preserving audit records.
