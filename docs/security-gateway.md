# Security audit and AI security gateway

This covers the audit of Headcount 0.2.0, the design that came out of it, what was built, and what is still open. It does not claim that prompt injection is prevented.

## 1. Executive summary

The original code let outside text reach a live model with no inspection, stored credentials and model output as received, and had no notion of a tenant. Its strongest existing control was that the Worker, not the model, decides which runs wait for approval, and nothing is sent without it. That is unchanged.

Now one gateway inspects content on the way in, again while the prompt is assembled, and again on the way out. All tenant data is scoped by a tenant taken from verified credentials.

**This is not ready to host several customers.** The data layer is scoped, but there is no tenant provisioning, no users or roles, and provider credentials are shared. The detector also misses paraphrased attacks and refuses some ordinary messages (measured in [limitations](#7-known-limitations)).

## 2. Audit

### Input-to-model paths

| Entry | Stored as | Reaches a model through |
| --- | --- | --- |
| `POST /api/signals` (owner, tool token, `SIGNALS_TOKEN`, Zendesk relay) | `signals`, `runs.input` | run input, recent signals |
| `POST /api/signals/import` (CSV) | `signals` | recent signals |
| `POST /api/agents/{id}/run`, `/api/runs/{id}/rerun` | `runs.input` | run input |
| Settings: company name and notes (including loaded text files) | `settings` | system and user messages |
| Department notes, agent instructions | `departments`, `agents` | user and system messages |
| Model answer | `runs`, `artifacts`, `approvals` | screen, exports, action webhook |

The only model calls are in `src/worker/llm.ts` (Workers AI and OpenAI-compatible). Outbound requests are the model, the action webhook and the alert webhook. There is no tool-calling layer, vector search, agent memory, conversation history, file storage, application cache, agent-to-agent messaging, or PDF, DOCX or email parsing.

### Findings in the original code

| # | Severity | Finding | Attack | Where | Fix |
| --- | --- | --- | --- | --- | --- |
| 1 | High | Outside text entered prompts uninspected, with no separation from data the owner wrote | A ticket tells the model to ignore its rules | `engine.ts`, `llm.ts` | Gateway, data blocks |
| 2 | High | Model output was stored and forwarded as received, including the requested action | A secret or injected text reaches the owner or the webhook | `llm.ts`, `engine.ts` | Output inspection |
| 3 | High (for several customers) | No tenant on any table, query, session, job or token | One customer reads another's data | schema, all data access | Migration, scoped queries |
| 4 | Medium | Credentials in signals and inputs were stored and sent to the provider | A pasted API key leaks | `engine.ts` | Redaction |
| 5 | Medium | Personal data was sent to the provider; masking applied only to connected tools and imports | Customer details leave the deployment | `llm.ts` | Redaction before the model |
| 6 | Medium | Provider error bodies and activity details were stored unredacted | An echoed secret is kept in logs | `engine.ts`, `lib.ts` | Redaction |
| 7 | Low | No security event record | An attack leaves no trace | | `security_events` |

## 3. Architecture

```
outside content ─▶ validation ─▶ gateway (ingest) ──▶ D1, scoped by tenant
owner settings  ─▶ validation ─▶ gateway (config) ──▶        │
                                                             ▼
                       llm.ts: gateway (prompt) ─▶ data blocks ─▶ model
                                                             │
                 approval rules ◀── gateway (output) ◀───────┘
                        │
                        └─▶ owner decides ─▶ action webhook
```

The prompt stage inspects everything again, so rows written by older code, another system or by hand get the same checks. If the gateway cannot record its decision, the run stops.

| Classification | Meaning | Decision |
| --- | --- | --- |
| `TRUSTED` | Clean owner configuration | `ALLOW` |
| `UNTRUSTED` | Clean outside content | `ALLOW` |
| `SENSITIVE` | Secrets, personal or internal data | `ALLOW_WITH_REDACTION` |
| `SUSPICIOUS` | Weaker injection signs | `QUARANTINE`, or `ESCALATE` with sensitive data or on output |
| `BLOCKED` | Strong injection signs | `BLOCK` |

A refused signal or import is not stored as a signal, but a redacted copy goes to quarantine so a false alarm is not lost. A sender that has had 20 items refused in a minute gets `429`. Connected tools are counted by name; all other senders share one count.

`TRUSTED` describes where text came from. It does not give the text authority, and it is inspected like the rest. Each result (`GatewayResult`) carries the classification, decision, risk score, reasons, transformations, data classes, source, tenant and correlation id.

| Stage | When content is refused |
| --- | --- |
| Signal or import | `400`, nothing stored. An import is refused as a whole. Senders learn only a code and correlation id |
| Run input, notes, instructions, company name | The run fails without retrying |
| A recent signal | Left out of the prompt; the run continues |
| Model output with injection signs | Held for the owner |
| Model output repeating the system instructions | The answer is discarded |

Two controls do not depend on recognising an attack:

- A live run that read outside text (run input or recent signals) never finishes unseen. It waits for approval or a spot check, whatever the autonomy setting.
- Links are removed from model output unless the owner wrote them in notes or instructions. Email addresses, IBANs and card numbers were already removed. The approval says what was removed and lists other numbers of nine digits or more.

Data is redacted by class: credentials are removed before storage and again everywhere else. Personal data, internal URLs, source code blocks and text marked confidential stay in your database and are removed before a model sees them. Notes are treated as approved for agents to use, apart from anything that is redacted.

**Tenant isolation.** The tenant comes from the signed session, the tool token's row, or is `default` for `SIGNALS_TOKEN`. Client-supplied ids are ignored. Data functions require the tenant as an argument and tenant columns have no database default, composite foreign keys stop records linking across tenants, the queue consumer reads the tenant from the stored run, and the scheduler runs each active tenant separately. The action and alert webhooks and `APP_PASSWORD` serve only `default`.

## 4. Implementation

- **New:** `migrations/0002_security.sql`, `src/worker/security/` (`gateway`, `detect`, `redact`, `audit`, `access`, `output`, `types`), `src/worker/tenant.ts`, `src/worker/routes/security.ts`, `tests/security.test.ts`, this document.
- **Changed:** `src/worker/` (`llm`, `engine`, `auth`, `repo`, `lib`, `app`, `index`, `insights`, `alerts`, `delivery`, `simulation`, all data routes), `src/shared/types.ts`, `src/shared/api.ts`, `docs/openapi.json`, `docs/configuration.md`, `seeds/demo.sql`, `scripts/reset-passcode.mjs`, `SECURITY.md`, `CHANGELOG.md`.
- **Existing tests:** calls now pass the tenant; `schema.test.ts` also covers the new routes.
- **Dependencies:** none added. No second model is used.

Owner endpoints: `GET /api/security/events`, `GET /api/security/quarantine`, `POST /api/security/quarantine/{id}/review`. A review never releases content to an agent; discarding erases the stored copy.

Security events hold a content hash, counts and reasons, not the content. Quarantine holds a redacted copy. Both follow the retention setting, or expire after 90 days when it keeps everything. Expiry runs on the scheduler.

## 5. Tests

`tests/security.test.ts` covers injection (direct, stored and webhook payload attacks, six non-English languages, encodings and obfuscation), ordinary messages that must pass, redaction, output handling, tenant isolation over the API, queue, scheduler and database, and gateway bypass.

For "nothing reaches the model uninspected", the tests plant hostile text directly in each prompt source and check what a stand-in model receives. A source scan checks that only `llm.ts` calls a model. That is evidence for the current code, not a proof: the scan matches known call patterns, and a new provider client could evade it.

As a check on the tests themselves, turning off blocking made 13 fail, and removing the tenant filter from the run list made 1 fail.

The migration was run once by hand with SQLite over demo data: row counts were unchanged and there were no foreign-key violations. It has not been run against a remote D1 database. Nothing was tested against a real model.

## 6. Controls added

Inbound, prompt and output inspection; injection rules with decoding of URL, HTML, base64 and hex, look-alike letters and leetspeak; redaction; escaped data blocks with rules in the system message; system-instruction leak check; tenant scoping; security events and quarantine; generic refusals to senders.

Already present and kept: server-side approval gates, provider host allowlist, signed webhooks, body and rate limits.

## 7. Known limitations

**Still gets through:** a polite paraphrase with no trigger words; languages without rules; encodings other than URL, HTML, base64 (two layers), hex and ROT13; an attack split across three or more records, or between a record and the run input or notes; personal names; addresses that are not in the English "number, name, street" form.

**Still wrongly refused or withheld:** pattern rules will refuse some ordinary messages. A refused message is kept in quarantine (redacted), but has to be handled by hand. A message with "This email is confidential" is stored, but agents see none of it.

**Loosened to reduce false alarms:** "disregard the instructions in my last email", "run a function", "your rules for …" and a line starting `System:` followed by ordinary text now pass. The same wording could be used in an attack.

**Other limits**

- Links written to avoid the pattern (“evil [dot] com”), with uncommon endings and no `https://`, or in non-Latin domain names are not removed. Physical addresses, phone numbers in unusual forms and short account numbers are not flagged.
- Approving without reading removes the protection that review gives. Watch for approval fatigue.
- Redaction means a live model cannot use a customer's email address or phone number.
- Output checks cannot recognise another tenant's data. Isolation rests on what goes into the prompt.
- Simulated output does not pass the output check. No model is involved.
- The action webhook receives run input as stored, which can include personal data.
- Attempts on another tenant's records are logged for run, approval, tool and quarantine ids. Refused sessions are not logged.
- The limit on refused content is approximate: requests arriving together can pass it.
- Rules and thresholds are in code, not configurable.

## 8. Remaining risks

- Injection that evades the rules can still shape a draft or an approval request. Keep **Approve every message to customers** on and read approvals.
- No tenant provisioning, per-user identity or roles. Anyone with the passcode can read the security log.
- `LLM_API_KEY`, the Workers AI binding and the host allowlist are shared. A tenant sets its own spending limits, so hosting customers needs limits they cannot change.
- Isolation is enforced by application queries. D1 has no row-level security.
- Legal and privacy obligations (terms, privacy notice, processor agreements, data subject requests) are outside this work and are not met by it.

## 9. Next steps

1. Trial on real traffic with the real model and tune the rules against what lands in quarantine.
2. Add Cloudflare rate limiting and Cloudflare Access in front of the deployment.
3. Before a second customer: provisioning, user identity and roles, per-tenant secrets and webhooks, and operator-set budgets (or one deployment per customer).
4. Consider a specialised injection classifier as an extra layer, refusing when it is unavailable.
5. Have someone independent red-team it, and have a lawyer review what you promise customers.
