# Connect contract, version 1 (draft)

How any product and Headcount talk to each other. The calls below are built, with a small dependency-free client and an end-to-end app example in [Connect an app](connect-app.md). Request and response schemas are in [openapi.json](openapi.json).

## Principles

1. **The product starts every call.** Headcount needs no address, password, or database access for the product.
2. **Nothing is done without a decision** by the owner.
3. **The product carries out actions,** with its own credentials and its own checks.
4. **Only what a draft needs is sent.** Names, addresses, and payment details stay in the product.
5. **Any message may arrive twice.** Both sides must give the same result.

```
product                                                   Headcount
   │ PUT  /manifest   what I send and what I can do   ──►      │  owner switches it on
   │ POST /events     something happened              ──►      │  agents draft
   │                                                           │  owner edits and decides
   │ GET  /decisions  what was decided?               ──►      │
   │ POST /results    done, or why not                ──►      │
```

All paths start with `/api/connect/v1`, over HTTPS, with JSON bodies.

## Key

The owner creates one key per product, as a connected tool in **Settings → Connect**. The product sends it as `Authorization: Bearer <key>`. A key sees only its own product's decisions and cannot open the console. A missing, unknown, or removed key gets `401`. Removing it stops it at once, and also removes the manifest and the decisions not yet fetched.

## Manifest

The product declares its events and operations with `PUT /manifest`.

```json
{
  "product": "example-shop",
  "language": "en",
  "events": [
    { "type": "com.example.shop.message.received", "department": "support", "description": "A customer wrote to us" }
  ],
  "operations": [
    {
      "name": "email.reply",
      "description": "Email the answer to the person who wrote",
      "expires_after_hours": 72,
      "params": {
        "type": "object",
        "required": ["text"],
        "additionalProperties": false,
        "properties": { "text": { "type": "string", "maxLength": 4000 } }
      }
    }
  ]
}
```

- **A new or changed operation is off until the owner switches it on.** Switching it on makes it available only where it is assigned to an agent for an event. A key cannot widen what agents may propose.
- The owner can also configure an event, an optional action, and its agent in **Settings → Connect** without sending a manifest. The case, action, and agent assignment are saved in one transaction, so a failed agent setup leaves no half-created case. Owner-configured events and operations are marked `origin: "owner"` and are kept when a manifest arrives; they are not removed or overwritten by the product.
- `department` decides who can act. Only an agent in that department can propose the event's operations. Agents in other departments may be assigned to read the event and write only. Each acting agent gets only the operations selected for it on that event.
- `kind` is optional and says what an event counts as: `ticket.created`, `question.received`, `lead.added`, or `charge.created`. Agents that sum up recent signals read it as that. Without it, Headcount goes by the department: tickets for support, leads for sales, charges for finance, and questions for the rest.
- `params` uses JSON Schema. Headcount checks a proposal against it before showing it, and the product checks again.
- A manifest lists up to 20 events and up to 20 operations.
- In version 1, every operation needs approval.

## Events

`POST /events`, as a [CloudEvent](https://cloudevents.io/) with `Content-Type: application/cloudevents+json`.

```json
{
  "specversion": "1.0",
  "id": "message-812-received",
  "source": "urn:product:example-shop",
  "type": "com.example.shop.message.received",
  "subject": "message/812",
  "time": "2026-12-28T10:00:00Z",
  "data": {
    "title": "Where is my order?",
    "text": "I ordered last week and have heard nothing.",
    "facts": { "order_status": "shipped", "shipped_on": "2026-12-24" },
    "language": "en",
    "version": "1",
    "url": "https://shop.example/admin/messages/812"
  }
}
```

| Field | Meaning |
| --- | --- |
| `id` | Unique in the product. The same `source` and `id` is accepted once |
| `subject` | The record this is about, as `type/id`. It comes back with every decision |
| `title` (required), `text` | What the agents read. Treated as untrusted text |
| `facts` | Figures and states the draft may rely on, so the model does not have to guess |
| `version` | Changes when the record changes. It comes back with the decision |
| `url` | An `https://` address where the owner can open the record. Stored and shown next to the decision. Never fetched |

An event is at most 16 KB. The event type must be in the manifest, or the product gets `400`.

| Answer | What the product does |
| --- | --- |
| `202` accepted, `200` already received | Marks it sent. A repeat gets `200` even if its agent or operation has since been switched off |
| `429` | Waits for `Retry-After` |
| `503` | The agent that answers is missing or off, or no operation is switched on. Keeps the event and retries |
| `5xx` or no answer | Retries, waiting longer each time |
| Any other `4xx` | Does not retry. Records the error for a person |

## Decisions

`GET /decisions` returns up to 50 decisions that have no final result, oldest first. There is no cursor to lose: a decision stays on the list until the product reports on it.

```json
{
  "decisions": [
    {
      "id": "dec-41",
      "decision": "approved",
      "decided_at": "2026-12-28T11:20:00Z",
      "expires_at": "2026-12-31T11:20:00Z",
      "event_id": "message-812-received",
      "subject": "message/812",
      "version": "1",
      "operations": [
        { "id": "op-77", "name": "email.reply", "params": { "text": "Your order left on 24 December…" } }
      ]
    }
  ]
}
```

- `params` hold the text **as approved, including the owner's edits**.
- A rejection has `"decision": "rejected"` and one entry with the name `none`, so the product can reopen the item.
- Every accepted event gets a terminal decision. If the acting run fails or is cancelled before it can propose an action, the decision is `"failed"` or `"cancelled"` with a `reason`, and one `none` operation to acknowledge. The console shows these as a failed or cancelled run, not as an owner rejection.
- `subject` and `version` are copied from the event by Headcount. A model never writes them.
- In version 1, only work that an event started can propose an operation.

The product chooses how often to ask. That sets the delay. Headcount sends no callback or webhook, so polling is the only way a product learns about a decision. A decision stays on the polling list until the product reports a final result.

## Results

`POST /results`, once for each operation.

```json
{ "operation_id": "op-77", "status": "done", "detail": "Sent", "url": "https://shop.example/admin/messages/812" }
```

| `status` | Meaning | Final |
| --- | --- | --- |
| `done` | Carried out, or a rejection noted | Yes |
| `failed` with `"retryable": true` | Did not work; the product will try again | No |
| `failed` | Did not work and will not be retried | Yes |
| `stale` | The record changed since the draft | Yes |
| `expired` | Decided too long ago | Yes |
| `unsupported` | The product does not know this operation | Yes |

The first final result wins. Anything that is not `done` is shown to the owner. An unknown `operation_id` gets `404`, and one the owner has not decided yet gets `409`.

## What the product must do

For each operation, in this order:

1. Skip it if this `id` was already carried out, and report `done` again.
2. Check that the name is one it declared and the params are valid.
3. Check `expires_at`, and that `version` still matches the record.
4. Apply its own limits, such as a largest refund.
5. Carry it out, passing `id` to the outside service as an idempotency key where that service accepts one.
6. Store the `id`, then report.

A crash between steps 5 and 6 is why step 5 matters.

## Configured cases

For a tool that only sends CloudEvents, or while a product integration is still being built:

1. Create the connected tool in **Settings → Connect** and keep its token.
2. Press **Add a case** on that tool. Describe what arrives, choose the event type (not a built-in signal type), department, and what it counts as. Optionally let the agent propose one action, which accepts one `text` field and expires after a number of hours.
3. Choose a ready-made agent or **Create a custom agent** with its own role, never, approval mode, and recent signals it reads. Starter templates match the department and keep their approval floor, readable signals, and base limits in place; a new or custom agent starts switched off until you test it and switch it on in **Organization**.
4. Send events with the normal `POST /api/connect/v1/events` call. If the case has an action, poll `GET /api/connect/v1/decisions` and report results with `POST /api/connect/v1/results`.

An action created with a case is on because the owner created it; every proposal still waits for approval. A custom agent is still bound by its department's hard gate and the server's approval rules.

## Personal data

- The product leaves out names, addresses, and payment details. Headcount [hides common patterns](data-integration.md#hiding-personal-details) as a second line of defence, which does not catch names.
- To greet someone by name, the product adds the greeting when it sends.
- Some records should never be sent, such as requests about data rights and private messages between users.
- `DELETE /subjects/{type}/{id}` erases Headcount's copies of a record, including signals, work, decisions, and any quarantined content copy. Security-event metadata (hashes and classifications, not content) remains until normal retention. The product calls it when it deletes its own.

## Versions

New optional fields may be added to version 1, and both sides ignore fields they do not know. A change that would break a product gets a new path, `/v2`.

## Products without a server

A product that is only a website and a hosted database can follow the contract from a scheduled job. The job reads new records, sends events, asks for decisions, and runs the operations. It needs no public address. Operations that today run in the visitor's browser have to move into the job.

## Limits in version 1

- One agent for each event may propose operations, once each, and only the operations assigned to it for that event. Others can only write for the owner.
- A key is replaced by making a new one, so decisions not yet fetched with the old key are lost.
- Running a failed or cancelled event again from **Runs** creates a new approval; the product may receive another decision for the same event.
- Each key may make 120 requests a minute. More get `429` with `Retry-After` in seconds.

Headcount has no one-way signal endpoint and sends no outbound webhooks. The connect contract is the only integration path.

## Open questions

- Should a low-risk operation, such as adding a tag, ever run without approval? Version 1 says no.
- Should periodic figures, such as weekly statistics, be events or notes? An event that starts a research agent is the simplest first try.
- Should the Connect SDK be published to npm as well as copied from this repository?
