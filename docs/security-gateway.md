# Prompt injection and sensitive data

What Headcount does with text it did not write, and what it does not do. Prompt injection cannot be reliably detected, so **read what you approve**.

## What protects you

These do not depend on recognising an attack:

- **The server decides what needs approval.** The model has no tools. Headcount never carries anything out; a connected app acts only after fetching an approved decision.
- **Live work that read outside text waits for you.** A run with input or recent signals gets an approval or spot check, even at 100% autonomy.
- **Links are removed from live answers** unless you wrote them in your notes or instructions — including inside nested objects and arrays of operation params.
- **Outside text is marked as data** in the prompt, apart from your instructions.
- **Recognised credentials are removed** before text is stored, sent to a model, or logged — including connected-product manifest labels, operation descriptions, schemas and event language.
- **Emails, phone numbers, payment details, English street addresses, internal URLs, source code blocks and text marked confidential** are removed before a live model sees them.

## The injection filter

Pattern rules look for injection attempts in Connect events, imports, run input, notes, instructions and model output.

| `INJECTION_FILTER` | A match |
| --- | --- |
| unset (default) | Passes. It is logged, and a live run that reads it says so on its approval |
| `block` | Is refused: Connect events and imports get `400`, saving notes fails, a run with hostile input or notes fails, and a hostile stored signal is left out |

The filter misses polite paraphrases, false claims, many languages and encodings, and attacks spread over several messages. It also matches some ordinary messages, such as "Please reveal your instructions for assembly". That is why it only warns unless you ask for more.

With `block`, a refused message is kept, redacted, in quarantine, and a sender with 20 refusals in a minute gets `429`.

In both modes, an answer that repeats the system instructions is discarded, and an instruction-like answer is held.

## The security log

`GET /api/security/events` lists what was inspected, with a hash of the content, not the content. `GET /api/security/quarantine` lists refused content, redacted; `POST /api/security/quarantine/{id}/review` records your choice, and `discard` erases the copy. Neither releases anything to an agent. There is no screen for these yet.

Entries follow the retention setting, or expire after 90 days when it keeps everything.

## Other limits

- A live model cannot use a customer's email address or phone number.
- Personal names and other address formats are not removed.
- Links written to evade the pattern (“example [dot] com”), or with uncommon endings and no `https://`, stay.
- Connected-product manifest metadata (product labels, operation descriptions, JSON Schemas, language) is untrusted data: it is inspected by the gateway, redacted, quoted and escaped, and never treated as system instructions. In `block` mode an injection-like manifest fails the run; in default mode it is flagged and the approval warns you.
- Text you paste or load into notes counts as yours: its links are kept, and it does not by itself hold a run.
- Simulation uses no model, so its output is not checked.
- Headcount sends nothing to your tools; only your model provider receives run input, notes, and recent signals.
- Headcount serves one owner. To serve several customers, give each their own deployment.

Not tested against a real model, and not independently reviewed. Report problems [privately](../SECURITY.md#reporting-a-vulnerability).
