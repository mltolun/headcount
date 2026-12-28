# Contributing to Headcount

Thanks for helping. Headcount is one Cloudflare Worker with a React app. The best contributions keep it easy to install, easy to review, and honest about what it does.

## Getting started

Requirements: Node.js 22.19+ and npm.

```bash
git clone <your fork>
cd headcount
npm install
npm run init:local                 # creates .dev.vars with random secrets
npm run db:migrate:local
npm run dev                        # http://localhost:8787
```

Before opening a pull request:

```bash
npm run format
npm run lint
npm run typecheck
npm run unused       # finds unused files, exports, and dependencies
npm run openapi:schemas   # after changing a response type in src/shared
npm run test:coverage
npm run test:e2e     # needs `npx playwright install chromium` once
```

CI runs the same checks, follows the README quick start without Cloudflare credentials, and scans for vulnerable code, leaked secrets, and disallowed licences. Known gaps, many of them good contributions, are in [docs/not-implemented.md](docs/not-implemented.md).

`npm test` runs unit tests (metrics, trust scoring, recommendations, trends), front-end unit tests in `tests/client`, and Worker integration tests through `@cloudflare/vitest-plugin` with an isolated local D1 database, real migrations, queued runs, approvals, evaluation, settings, and exports. If the test runner complains about a missing client build or stale bindings, run `npm run build` first.

## Where things live

| Path | What belongs there |
| --- | --- |
| `src/shared/` | Types, signal types, pure metrics + trust + recommendation functions. No I/O, no framework imports. |
| `src/worker/index.ts` | The Worker entry point: requests, the cron trigger, and the queue. |
| `src/worker/app.ts`, `src/worker/routes/` | HTTP routes, one file per area: validation, status codes, response shapes. Shared request parsing is in `http.ts`. |
| `src/worker/repo.ts`, `insights.ts` | Database row types and queries. |
| `src/worker/auth.ts`, `lib.ts` | Sessions and sign-in; settings, audit log, and small helpers. |
| `src/worker/alerts.ts`, `cron.ts` | Chat alerts; schedule parsing. |
| `src/worker/engine.ts` | Run lifecycle, queue dispatch, approvals, evaluation, scheduler, signal ingestion. |
| `src/worker/gates.ts` | Which runs must stop for approval, per agent. |
| `src/worker/delivery.ts` | The signed webhook for approved actions. |
| `src/worker/simulation/` | Deterministic simulators, one file per department. Each returns a summary, output, artifacts, and an optional gate request. |
| `src/worker/llm.ts` | Live provider adapters and the JSON output contract. |
| `src/client/pages/` | One file per top-level screen. The Connect page's cards are in `pages/connect/`. |
| `src/client/components/` | Shared UI: drawers, org chart, autonomy dial, signals dialog, primitives. |
| `src/client/styles/` | Stylesheets, imported in order by `styles.css`. Reuse existing tokens and patterns before adding new ones. |
| `migrations/` | The database. Until the first release, one file, `0001_init.sql`. |
| `seeds/` | Optional demo history. |
| `docs/` | Guides (start at `docs/README.md`), glossary, OpenAPI description, and screenshots. |
| `scripts/` | Setup, checks, and `screenshots.mjs`, which retakes the pictures in the docs. |
| `tests/` | Vitest suites. `setup.ts` applies migrations to each isolated D1 database. |
| `e2e/` | Playwright browser and accessibility tests. |
| `src/shared/api.ts` | The body of each API response. The schemas in `openapi.json` are generated from it. |
| `examples/` | A receiver for the action webhook, relays for signals (generic and Zendesk), and an n8n workflow. |

## Guiding principles

1. **Approvals come first.** The rules in `src/worker/gates.ts` apply at every autonomy setting, and any doubt holds the run. Spot checks depend only on the run ID. A model must never be able to complete a gated action by itself.
2. **One owner, no hidden state.** Features should work for a single owner with no external accounts beyond Cloudflare (and an optional model provider). Everything important should be visible in the UI or an export.
3. **Everything works in simulation.** A fresh clone with no API keys must be able to try every feature.
4. **Keep the trust rules in one place.** Trust scores, metrics, and recommendations live in `src/shared/metrics.ts` as pure functions covered by tests. Avoid moving that logic into components or SQL.
5. **No unnecessary dependencies.** Prefer platform APIs and existing libraries. New runtime dependencies need a clear reason and a mention in the PR description.
6. **Explain the numbers.** Advice never silently changes autonomy; recommendations are applied by the owner. Copy in the UI should explain limits honestly (for example, that spend is an estimate).

## Coding conventions

- TypeScript strict mode everywhere; no `any` in new code unless unavoidable (use `unknown` and narrow).
- Client imports shared code with the `@shared/...` alias; the Worker can use `@shared/...` too (both `tsconfig`s and Vite/Vitest resolve it).
- Hono handlers return `c.json(...)` and throw `ApiError(status, message)` for expected failures. Validate request bodies at the boundary; don't trust client-supplied ids or types.
- Database access is prepared statements through `c.env.DB` / `env.DB`. Never interpolate user input into SQL. Timestamps are ISO 8601 UTC strings (`nowIso()`).
- Record meaningful mutations in `audit_log` via `audit(env, actor, action, entityType, entityId, detail)`.
- Client data fetching uses `api`, `post`, and `patch` from `src/client/api.ts` so 401s trigger the global sign-out path. Show errors with `useToast()` and `friendlyError(err)`.
- Style with the existing CSS variables and component classes (`.card`, `.btn`, `.badge`, `.drawer`, `.field`, …). The visual language is warm cream, black ink, yellow highlights, rounded borders, and editorial type. Avoid inline styles except for small layout adjustments or data-driven values (colors, bar heights).
- Accessibility matters: buttons need discernible labels, form fields need labels, modals/drawers use the existing `Drawer` component (focus trap + Escape), and color is never the only signal.
- Write interface text the way you would say it to a colleague. Use short, factual labels, avoid slogans, and never claim something happened when it was only recorded.

## Changing a screen

1. **Say it once.** Before adding a list or a control, check that no other screen already has it. Autonomy is set on Performance; notes are edited on Organization.
2. **Fold what is read rarely,** such as explanations and logs, so that the daily view stays short.
3. **Never cut off what is being approved.** The whole draft and input are shown next to the Approve button.
4. **Promise only what happens.** An agent drafts from what it is given. Its description must not say it sends, pays, posts, or browses.
5. **Check a phone width** as well as a desktop; `npm run test:e2e` does both.
6. **Retake the pictures** with `npm run screenshots`, look at them, and commit them with the change. Use the [glossary](docs/glossary.md)'s words.

## Changing the schema or seed data

**Until the first release,** edit `migrations/0001_init.sql` directly, so that a new installation is created in one step. Then run `npm run db:reset:local`, which erases your local data: a database that already ran the file does not run it again. A deployed copy has to be changed by hand, or recreated.

**From the first release,** never edit a released file again, because people's databases cannot be recreated without losing their work. Add `0002_<name>.sql`, then `0003`, and so on, with at most one new file per release: keep editing it until that release is out.

- The departments and agents live in the same SQL. What the code needs to know about each agent is in `src/shared/agents.ts`. Signal types live in `src/shared/catalog.ts`.
- Do not bake absolute dates into demo data; seed timestamps relative to `strftime('now')` so the dashboard always looks alive.

## Adding or changing an agent

1. Insert or update the agent in SQL, as described above.
2. Add its gate mode and input hint to `src/shared/agents.ts`. Agents missing from that list are always held.
3. Add or update the simulator in `src/worker/simulation/`, including whether and when it returns a `gate`. Keep it deterministic given the same input/run.
4. Check live behavior: the prompt in `src/worker/llm.ts` reads the agent from the database, so no prompt edit is needed unless you introduce a new gate type or output shape.
5. Add tests for any new gates or special behavior, and run `npm run typecheck && npm test`.

## Adding a way to bring in data

1. **Inward only.** Send data to `POST /api/signals` with the tool's own token. Do not store another service's password in Headcount.
2. **Check the sender.** A relay must verify the source's signature, refuse old requests, and forward nothing it did not verify.
3. **Send less.** Forward only the fields the job needs, and use `mask` from `src/shared/mask.ts`. Add a test for each new pattern, including what it must keep.
4. **Make repeats harmless.** Send the event's own ID as `Idempotency-Key`.
5. **Mind what agents can see.** Changing what a live run reads (`reads` in `src/shared/agents.ts`, or `src/worker/llm.ts`) changes what can leak into a message. Explain it in the pull request.
6. **Say what you tested.** State in its guide whether it ran against the real service. Keep the **Connect** page, its guide in `docs/`, and [company data](docs/data-integration.md) in step.

## Pull requests

- Keep PRs focused; one feature or fix per PR is easiest to review.
- If a screen changed, run `npm run screenshots` and include the new pictures.
- Describe **what changed and why**, note any migration or new secret/binding, and include screenshots or a short clip for UI changes.
- Update `CHANGELOG.md`, `README.md`, and `docs/configuration.md` when behavior, configuration, secrets, or limits change. Update `docs/openapi.json` when routes change; a test compares it with the Worker.
- Note security implications explicitly if you touch auth, signals, approvals, provider calls, or anything that could execute actions externally.
- Make sure the commands above pass locally.

## Releasing

1. Update the version in `package.json`, `package-lock.json`, `src/shared/catalog.ts`, and `docs/openapi.json`. A test checks that they match.
2. Date the version in `CHANGELOG.md`, and say so if a migration must run before deploying.
3. Merge to `main` with CI passing, then tag it: `git tag v0.2.0 && git push --tags`.
4. Create a GitHub release from the tag with the changelog entry.

## Good first contributions

- Accessibility polish (keyboard navigation in the org chart, focus states, contrast checks).
- Documentation improvements, screenshots, and deployment walkthroughs.
- New signal types.
- Receivers for the action webhook in other languages.
- Additional provider presets (base URL hints, model examples) — without hardcoding vendor assumptions into the core.

## License

By contributing, you agree that your contributions are licensed under the [MIT License](LICENSE).
