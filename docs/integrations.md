# Integration definition

How an event in your app or website reaches an agent, and how your decision gets back to the app that has to act. There is one way: the [connect contract](connect-contract.md). The app sends a record event, or the owner configures a scheduled case for proactive work from recent signals. The app waits for the owner’s edited decision by polling, carries it out with its own credentials, and reports the result. Headcount never calls the app to act. The only outbound call is an optional, signed, read-only `lookup_url` request when a run has no subject context snapshot.

## The connect contract

```
your app ──► manifest, events ──► Headcount ──► agent drafts ──► owner edits and approves
    ▲                                                                  │
    └──── fetch decision, carry it out, report result ◄────────────────┘
```

1. The app declares its events and operations with `PUT /api/connect/v1/manifest`, and the owner switches the operation on in **Settings → Connect**. It may also declare an HTTPS `lookup_url` for bounded read-only subject lookups.
2. For each record, the app sends a CloudEvent with `subject: type/id`, plus an optional `url` back to the record.
3. Agents draft an operation. The owner edits the parameters and approves or rejects it in Headcount.
4. The app fetches the decision from `GET /api/connect/v1/decisions`, carries out the approved operation with its own credentials, and reports what happened with `POST /api/connect/v1/results`.
5. Headcount shows the result and result link in the approval. Every accepted event or started scheduled window ends in a decision, including `failed` or `cancelled` when the agent run ends before proposing an action.

The product starts every call, so Headcount needs no password or database access for it, and Headcount never carries out the action itself. Headcount sends no action webhooks or callbacks; the app learns decisions by polling `GET /decisions`. The optional lookup call is read-only, signed, and bounded.

Start with [Connect an app](connect-app.md) for a full example, the [Connect SDK](../sdk/headcount-connect/README.md), the [contact-form connector template](connect-contact-form.md), the [reference adapters](../examples/connect-adapters/README.md), and [the contract](connect-contract.md) for every field and status.
