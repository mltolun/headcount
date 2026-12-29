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
- A successful login issues an HMAC-SHA-256 signed session cookie (`hc_session`). The signing key is made from `SESSION_SECRET` and the passcode (or its stored hash). It is `HttpOnly`, `SameSite=Lax`, `Path=/`, and `Secure` on HTTPS requests. Sessions last 7 days. Tokens are verified for signature, subject (`owner`), and expiry.
- Resetting the passcode, or changing `APP_PASSWORD` or `SESSION_SECRET`, ends every session. `POST /api/auth/logout` only clears the cookie in that browser: a copied token stays valid until it expires or one of those secrets changes.
- State-changing requests made with a session that present an `Origin` header require it to match the Worker's origin (defense in depth alongside `SameSite=Lax`). Sign-in, passcode setup, sign-out, and token callers are not checked.
- Sign-in attempts are throttled per IP address: after 8 attempts within 10 minutes, further attempts get `429` until the window ends. Counts are stored in D1, so the limit covers the whole deployment. An attacker with many addresses can still guess, so use a strong passcode.
- Auth is configured only when `SESSION_SECRET` has at least 32 characters, and `APP_PASSWORD`, if set, at least 12; example values are refused. Otherwise the API returns `503` and the login screen names the secret to fix. `/api/auth/me` reveals only whether secrets are usable and a passcode exists, never their values.
- Creating the passcode needs the setup code, works only while there is none, and counts towards the sign-in limit. Treat the setup link like a password until you have used it.

### Hardening for internet-facing deployments

- Use a long, unique passcode (16+ characters, stored in a password manager) and a random 32-byte `SESSION_SECRET` (`openssl rand -hex 32`).
- Put **Cloudflare Access** (or an equivalent identity-aware proxy) in front of the Worker, or restrict access with WAF rules / IP allowlists. Do not rely on the passcode alone.
- Always serve over HTTPS. HSTS is sent on every response, but browsers only honor it over HTTPS.
- Rotate `APP_PASSWORD`, `SESSION_SECRET`, `LLM_API_KEY`, and `SIGNALS_TOKEN` after any suspected exposure, and remove people or systems that no longer need access.
- Keep Wrangler and dependencies patched (`npm audit`, `npm outdated`); Dependabot or Renovate is recommended on forks.

### Model provider key

- `LLM_API_KEY` is only sent to `api.openai.com`, or to the hosts listed in the `LLM_ALLOWED_HOSTS` Worker variable. A signed-in session cannot change that list, and redirects are not followed.

### Machine access to signals

- Tokens made on the **Connect** page are 256 random bits. Only their SHA-256 hash is stored, they are shown once, and they authorize `POST /api/signals` plus the `/api/connect/v1/*` contract routes for that tool (manifest, events, decisions, results, and subject erasure). They cannot open console routes or see another tool's decisions. **They stay valid when sessions end, including after a passcode reset.** After a suspected exposure, review **Connect** and remove any tool you did not add or no longer trust.
- Connected-product calls are limited to 120 requests per minute per tool (`429` with `Retry-After` beyond that). The tool's `last_used_at` timestamp is refreshed at most every five minutes, not on every poll.
- Text from those tools and from imports has [contact and payment details hidden](docs/data-integration.md#hiding-personal-details) by pattern, unless you turn that off for a tool or an import. It is not a guarantee, and does not detect names or addresses.
- `POST /api/signals` normally requires the owner session. If the optional `SIGNALS_TOKEN` secret is configured (at least 32 characters, or it is refused), the same route also accepts `Authorization: Bearer <token>` so webhooks can deliver signals without a browser session.
- The bearer token is compared to the secret with a constant-time digest comparison, only on `POST /api/signals`, and only when the secret is set. An absent or incorrect token falls through to the normal session check and returns `401`.
- Bearer callers skip the browser `Origin` check by design (non-browser clients do not send `Origin`). Protect the token like an API key: send it only over HTTPS, store it in the calling system's secret store, and rotate it by updating the Worker secret and every sender together.
- Each agent is shown only the recent signal types its job needs, plus your company notes and your notes for its department. Do not put secrets in the notes; they are sent to the model provider.
- Hostile text in signals can reach agent prompts. It cannot execute code or carry out actions, because only an approval you give can send an action out of Headcount. Injected text can still influence what a live model writes or requests, so read approvals carefully. The API accepts 60 signals per minute, 64,000 characters per request, and 16,000 characters of `payload`; add Cloudflare rate limiting if the endpoint is public.

### Request and browser hardening

- API responses and app pages include `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, HSTS, and a `Content-Security-Policy` (`default-src 'none'` for API routes; for pages, a self-only policy that also allows `data:` and `blob:` images and inline styles). API headers are set in `src/worker/index.ts`; page headers in `public/_headers`. Run `npm run check:deploy -- <url>` to verify a deployment.
- The SPA performs no third-party requests at runtime: fonts are self-hosted via Fontsource bundles, and all API calls are same-origin.
- Markdown artifacts are rendered through a small custom renderer (`src/client/components/ui.tsx`) that builds React elements for paragraphs, headings, lists, bold text, and inline code only. Raw HTML is never injected, and links are not rendered as clickable anchors — URLs appear as plain text. React escapes all text by default.
- SVG artifacts from the simulation are displayed as `data:` images inside `<img>` tags; they are not embedded inline in the page DOM.
- CSV exports prefix text cells that begin with `=`, `+`, `-`, or `@` (after any spaces) with a quote to reduce spreadsheet formula injection. Imported CSV data should still be treated as untrusted.

### AI and approval guarantees

- The **hard gate is decided by the Worker** (`src/worker/gates.ts`). Agents whose job is the gated action are always held. Missing, unclear, or unreadable answers from a model are held. For agents that write to customers, the Worker also looks for gated subjects when the model says no gate is needed.
- That last check uses **keywords in six languages, so it is not a guarantee**. Text in non-Latin scripts is always held. **Approve every message to customers** is on by default and holds every live run of those agents. Keep it on, especially if you use the action webhook. See [the limits](docs/not-implemented.md#live-models).
- Models can request the wrong amount. The approval lists figures that are not in the input, the agent's instructions, or your notes, but the owner must check it.
- A run and its approval are saved in one transaction, so a held run always has an approval to decide.
- Research is forced read-only: its gate is discarded even if a model returns one.
- Spot-check sampling is deterministic from the run id and department autonomy, so retrying the same run cannot evade sampling. Re-running creates a new run with its own sample.
- Model output is untrusted text. A live provider could produce misleading, biased, or malicious content in summaries, answers, drafts, or artifacts. Review before publishing, paying, or sending anything to a customer.
- The codebase contains **no arbitrary code execution or real tool-calling layer**. The "tools" listed on agents are informational labels used by the simulators and prompts. The only outbound action is the optional [action webhook](#action-webhook) below. Any other must also go through the approval path. The optional alert webhook (`ALERT_WEBHOOK_URL`) sends counts of new approvals and failures, never customer text.

### Action webhook

- Off by default. It needs both `ACTION_WEBHOOK_URL` (https only) and `ACTION_WEBHOOK_SECRET`, which can be set only as Worker secrets, not in the console.
- Only approved hard gates are sent, never rejections or spot checks. Requests are signed and carry a timestamp and an idempotency key. Redirects are not followed.
- The receiver holds the real power to pay, send, or publish. It must verify the signature, ignore repeats, and apply its own limits. See the [receiver rules](docs/configuration.md#action-webhook).

### Data and secrets

- Worker secrets are stored as Worker secrets (or `.dev.vars` locally, which is gitignored), never in `wrangler.jsonc`, source code, or the database. The settings API never returns secrets. The one credential Headcount stores itself is a product's decision-notice signing secret; it is encrypted at rest with AES-GCM using a key derived from `SESSION_SECRET` (legacy plaintext values are still read until their next manifest update).
- `.dev.vars`, `.env*`, `.wrangler/`, and build output are excluded from version control. Never commit real credentials; `.dev.vars.example` contains placeholders only.
- The Worker does not log secrets, passcodes, session cookies, or API keys. Structured error messages from model providers are truncated and shown on the run, so avoid sending confidential data to providers whose retention policies do not meet your obligations.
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
- [ ] `LLM_API_KEY` is a restricted key with a spend limit at the provider.
- [ ] Demo data is removed or intentionally kept, and a backup has been taken.
- [ ] The monthly budget, daily limit, model prices, and retention period suit you.
- [ ] If the action webhook is on: **Approve every message to customers** is on, and the receiver verifies signatures, ignores repeats, and has its own limits.
- [ ] You have reviewed the generated artifacts and trust recommendations for your own risk tolerance.
