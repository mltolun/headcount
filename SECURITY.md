# Security policy

Headcount can hold customer messages, business decisions, and a model API key. Protect it like any other production system.

## Supported versions

Only the latest `main` branch and the latest deployed release receive fixes. The project is pre-1.0; expect security-relevant changes to ship as normal releases with notes in the [changelog](CHANGELOG.md).

## Reporting a vulnerability

Please **do not open a public issue** for anything that could be exploited.

Use GitHub's private vulnerability reporting on this repository (**Security → Report a vulnerability**). If that is unavailable, contact the maintainer listed on the repository profile and ask for a private channel before sharing details.

Include:

- A description of the issue and the impact you believe it has.
- Steps to reproduce against a local or self-hosted instance.
- The affected file, route, or configuration.
- Any suggested fix or mitigation.

Please avoid accessing data that is not yours, running destructive tests against someone else's deployment, or publicly disclosing the issue before a fix is available. We aim to acknowledge reports within a few days and to agree on a disclosure timeline with you.

## Security model

Headcount is designed for **one owner** per deployment.

Text from outside is checked and marked as data, credentials are removed, a live run that read it waits for you, and links you did not write are removed from answers. Prompt injection is not prevented. [Prompt injection and sensitive data](docs/security-gateway.md) describes the limits.

### Authentication and sessions

- Access is gated by a single owner passcode. You create it in the browser with a one-time setup code (`SETUP_CODE`), and D1 stores only an HMAC-SHA-256 hash of it, salted and keyed with `SESSION_SECRET`. It can instead be fixed in the `APP_PASSWORD` Worker secret. Comparisons are constant time.
- A successful login issues an HMAC-SHA-256 signed session cookie (`hc_session`). The signing key is made from `SESSION_SECRET` and the passcode (or its stored hash). It is `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` on HTTPS requests. Sessions last 7 days; each token also carries a random session id checked against the `owner_sessions` table (signature, subject, expiry, and revocation).
- `POST /api/auth/logout` revokes that session immediately and clears the cookie. `POST /api/auth/logout-all` (and **Settings → Workspace → Sign out everywhere**) revokes every session. Resetting the passcode, or changing `APP_PASSWORD` or `SESSION_SECRET`, also ends every session.
- State-changing requests made with a session that present an `Origin` header require it to match the Worker's origin (defense in depth alongside `SameSite=Lax`). Sign-in, passcode setup, sign-out, and token callers are not checked.
- Sign-in attempts are throttled per IP address: after 8 attempts within 10 minutes, further attempts get `429` until the window ends. Counts are stored in D1, so the limit covers the whole deployment. An attacker with many addresses can still guess, so use a strong passcode.
- Auth is configured only when `SESSION_SECRET` has at least 32 characters, and `APP_PASSWORD`, if set, at least 12; example values are refused. Otherwise the API returns `503`; the login screen says setup is not finished without naming secrets publicly, and server logs name the missing secret. `/api/auth/me` reveals only whether setup is finished and whether a passcode exists, never secret names or values.
- Creating the passcode needs the setup code, works only while there is none, and counts towards the sign-in limit. Treat the setup link like a password until you have used it.

### Hardening for internet-facing deployments

- Use a long, unique passcode (16+ characters, stored in a password manager) and a random 32-byte `SESSION_SECRET` (`openssl rand -hex 32`).
- Put **Cloudflare Access** (or an equivalent identity-aware proxy) in front of the Worker, or restrict access with WAF rules / IP allowlists. Do not rely on the passcode alone.
- Always serve over HTTPS. HSTS is sent on every response, but browsers only honor it over HTTPS.
- Rotate `APP_PASSWORD` and `SESSION_SECRET` after any suspected exposure, rotate the provider API key in **Settings**, and remove people or systems that no longer need access.
- Keep Wrangler and dependencies patched (`npm audit`, `npm outdated`); Dependabot or Renovate is recommended on forks.

### Model provider key

- The OpenAI-compatible provider API key is entered and rotated in **Settings → Model provider**. It is encrypted at rest with AES-GCM under a key derived from `SESSION_SECRET`, never returned by the API, and only its last four characters are shown for recognition.
- The key is only sent to the `https` base URL saved in Settings. Redirects are not followed, and base URLs cannot use plain HTTP, embed credentials, use single-label hosts, or point at local, private, carrier-grade NAT, documentation, multicast, or reserved IPv4/IPv6 addresses (including IPv4-mapped IPv6). The Worker does not resolve DNS names; use a trusted public provider hostname. Changing `SESSION_SECRET` makes the saved key unreadable until you enter it again in Settings.

### Machine access to Connect

- Tokens made in the **Settings → Connect** section are 256 random bits. Only their SHA-256 hash is stored, they are shown once, and they authorize only the `/api/connect/v1/*` contract routes for that tool (manifest, events, decisions, results, and subject erasure). They cannot open console routes or see another tool's decisions. **They stay valid when sessions end, including after a passcode reset.** After a suspected exposure, rotate with `overlap_hours: 0`, or rotate and press **Revoke old token** / call `POST /api/sources/{id}/revoke-previous`, or remove the tool. Rotation with a non-zero overlap keeps the old token valid until that window ends; do not use an overlap for a compromised key.
- There is no public one-way signal endpoint and no shared `SIGNALS_TOKEN`. Bearer callers on the contract routes skip the browser `Origin` check by design (non-browser clients do not send `Origin`). Protect each tool token like an API key: send it only over HTTPS and store it in the calling system's secret store. Removing the tool ends the token at once.
- Connected-product calls are limited to 120 requests per minute per tool (`429` with `Retry-After` beyond that). The tool's `last_used_at` timestamp is refreshed at most every five minutes, not on every poll. Events are at most 16 KB.
- Text from connected tools and from imports has [contact and payment details hidden](docs/data-integration.md#hiding-personal-details) by pattern, unless you turn that off for a tool or an import. It is not a guarantee, and does not detect names or addresses.
- Each agent is shown only the recent signal kinds its job needs, plus your company notes and your notes for its department. Do not put secrets in the notes; they are sent to the model provider.
- Hostile text in Connect events can reach agent prompts. It cannot execute code or carry out actions in Headcount. Injected text can still influence what a live model writes or requests, so read approvals carefully. Connect contract calls are limited to 120 per minute per tool; stored signals are limited to 60 per minute per source (600 per minute overall), with imports excluded; add Cloudflare rate limiting for broader request protection.

### Request and browser hardening

- API responses and app pages include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, HSTS, and a `Content-Security-Policy` (`default-src 'none'` for API routes; for pages, a self-only policy that also allows `data:` and `blob:` images and inline styles). API headers are set in `src/worker/index.ts`; page headers in `public/_headers`. Run `npm run check:deploy -- <url>` to verify a deployment.
- The SPA performs no third-party requests at runtime: fonts are self-hosted via Fontsource bundles, and all API calls are same-origin.
- Markdown artifacts are rendered through a small custom renderer (`src/client/components/ui.tsx`) that builds React elements for paragraphs, headings, lists, bold text, and inline code only. Raw HTML is never injected, and links are not rendered as clickable anchors — URLs appear as plain text. React escapes all text by default.
- SVG artifacts from the simulation are displayed as `data:` images inside `<img>` tags; they are not embedded inline in the page DOM.
- CSV exports prefix text cells that begin with `=`, `+`, `-`, or `@` (after any spaces) with a quote to reduce spreadsheet formula injection. Imported CSV data should still be treated as untrusted.

### AI and approval guarantees

- The **hard gate is decided by the Worker** (`src/worker/gates.ts`). Agents whose job is the gated action are always held. Missing, unclear, or unreadable answers from a model are held. For agents that write to customers, the Worker also looks for gated subjects when the model says no gate is needed.
- That last check uses **keywords in six languages, so it is not a guarantee**. Text in non-Latin scripts is always held. **Approve every message to customers** is on by default and holds every live run of those agents. Keep it on. See [the limits](docs/not-implemented.md#live-models).
- Models can request the wrong amount. The approval lists figures that are not in the input, the agent's instructions, or your notes, but the owner must check it.
- A run and its approval are saved in one transaction, so a held run always has an approval to decide.
- Research is forced read-only: its gate is discarded even if a model returns one.
- Spot-check sampling is deterministic from the run id and department autonomy, so retrying the same run cannot evade sampling. Re-running creates a new run with its own sample.
- Model output is untrusted text. A live provider could produce misleading, biased, or malicious content in summaries, answers, drafts, or artifacts. Review before publishing, paying, or sending anything to a customer.
- The codebase contains **no arbitrary code execution or real tool-calling layer**. The "tools" listed on agents are informational labels used by the simulators and prompts. Headcount never sends actions, alerts, or notices outbound. The Worker's only outbound application request is to the configured model provider.

### Data and secrets

- Worker secrets are stored as Worker secrets (or `.dev.vars` locally, which is gitignored), never in `wrangler.jsonc`, source code, or the database. The settings API never returns secrets. Headcount stores only hashes of its own passcode and connected-tool tokens, and stores the provider API key encrypted at rest. A connected app holds its own credentials and polls decisions; Headcount never stores or uses them.
- `.dev.vars`, `.env*`, `.wrangler/`, and build output are excluded from version control. Never commit real credentials; `.dev.vars.example` contains placeholders only.
- The Worker logs structured JSON operational events without secrets, passcodes, session cookies, API keys, or customer text. Model provider error messages are truncated, reduced to plain explanations, and redacted for secrets and personal data before storage; avoid sending confidential data to providers whose retention policies do not meet your obligations.
- Data lives in your D1 database and Cloudflare account. Back it up (`wrangler d1 export`), set a retention period in Settings, and remove demo data before using the app with real customer information.
- When using Workers AI or an OpenAI-compatible provider, the inputs for a run (agent instructions, your company name, your company and department notes, the run's input, and recent signals) are sent to that provider. Review their data policies before connecting real customer data.

## Out of scope

- Vulnerabilities in Cloudflare's platform, Workers AI, or third-party model providers (report those to the respective vendor).
- Issues that require a compromised owner device or a leaked passcode, setup link, or `SESSION_SECRET` as the sole precondition.
- Self-XSS, missing security headers on unrelated hosts, or clickjacking that is already blocked by `frame-ancestors 'none'` / `X-Frame-Options: DENY`.
- Denial of service through high-volume traffic against your own public endpoint (apply Cloudflare rate limiting/WAF).

## Hardening checklist before going live

- [ ] The passcode is long and unique; `SESSION_SECRET` is a random 32+ byte value.
- [ ] Cloudflare Access or a WAF/IP rule limits who can reach the Worker.
- [ ] Each connected tool has its own token, sent only over HTTPS, and unused tools are removed.
- [ ] The provider API key saved in Settings is a restricted key with a spend limit at the provider.
- [ ] Demo data is removed or intentionally kept, and a verified backup (`npm run backup`) or D1 Time Travel restore has been tested.
- [ ] The monthly budget, daily limit, model prices, and retention period suit you.
- [ ] Connected apps treat operation ids as idempotency keys, check expiry and record version, and apply their own limits.
- [ ] You have reviewed the generated artifacts and trust recommendations for your own risk tolerance.
