# Integration definition

How an event in your tools reaches an agent, and how your decision gets back to the tool that has to act. There are two ways. The [connect contract](connect-contract.md) is the recommended two-way loop for an app or website you control: send a record event, wait for the owner’s edited decision, carry it out, and report the result. The simpler [signals and action webhook](#one-way-signals-and-the-action-webhook) path remains for tools that can only send events.

## Recommended: the connect contract

```
your app ──► manifest, events ──► Headcount ──► agent drafts ──► owner edits and approves
    ▲                                                                  │
    └──── fetch decision, carry it out, report result ◄────────────────┘
```

1. The app declares its events and operations with `PUT /api/connect/v1/manifest`, and the owner switches the operation on in **Connect**.
2. For each record, the app sends a CloudEvent with `subject: type/id`, plus an optional `url` back to the record.
3. Agents draft an operation. The owner edits the parameters and approves or rejects it in Headcount.
4. The app fetches the decision from `GET /api/connect/v1/decisions`, carries out the approved operation with its own credentials, and reports what happened with `POST /api/connect/v1/results`.
5. Headcount shows the result and result link in the approval. Every accepted event ends in a decision, including `failed` or `cancelled` when the agent run ends before proposing an action.

The product starts every call, so Headcount needs no password or database access for it, and Headcount never carries out the action itself. An optional signed notice tells the app when a decision is ready; polling remains the source of truth.

Start with [Connect an app](connect-app.md) for a full example, the [Connect SDK](../sdk/headcount-connect/README.md), the [contact-form connector template](connect-contact-form.md), and [the contract](connect-contract.md) for every field and status.

## One-way signals and the action webhook

Use this for a tool you cannot change, or only want to feed into Headcount. It has no record correlation and no result returned to the sender.

```
your tool ──► connector ──► POST /api/signals ──► agents ──► your approval
    ▲                                                             │
    └──────────── receiver ◄──── action webhook ◄─────────────────┘
```

A **connector** turns a tool's event into a signal. A **receiver** turns an approved action into a change in a tool. Both are yours to run. Headcount holds no password for any of your tools.

### In: signals

A connector sends [`POST /api/signals`](configuration.md#signals-and-external-webhooks) with its own token from **Connect** and an `Idempotency-Key`. Every active agent that listens for the type gets one run, with `subject: title — body` as its input.

| Signal | Typical sender | Starts |
| --- | --- | --- |
| `ticket.created` | Helpdesk | First responder |
| `question.received` | Forum, chat, form | Idea miner |
| `lead.added` | CRM, signup form | Sales writer |
| `charge.created` | Bank or card feed | Expense sorter |

Which signals wake an agent can be changed on the agent. The other agents do not start from a signal: they run on a schedule or by hand, and some [read recent signals](data-integration.md#what-a-live-agent-is-given).

### Out: decisions

With `ACTION_WEBHOOK_URL` and `ACTION_WEBHOOK_SECRET` set, each approved **hard gate** is sent as a signed [`action.approved`](configuration.md#action-webhook) request, and retried until it is received.

| Not sent | Effect |
| --- | --- |
| Rejections | The tool never learns the draft was refused |
| Spot checks and runs that needed no approval | Tags, research, and lists stay in Headcount |

There is one webhook address. A receiver chooses the destination from `action.type` and `run.department_id`.

### What this way cannot do

1. **The action does not say what it is about.** It carries no ticket, lead, or charge id. A receiver cannot tell which ticket to answer.
2. **The id cannot be passed along.** `payload` is not kept for tools that hide personal details, and is never sent out.
3. **Approved replies look like manual tasks.** With **Approve every message to customers** on, a reply held by the Worker has `source: "policy"`, which receivers are told to leave to a person.
4. **Drafts are not labelled reliably.** A live model names its own artifact `kind`, so a receiver cannot safely pick out the reply.
5. **Nothing comes back.** Headcount records that the request was received, not that the refund, post, or email happened.

The connect contract closes each of those gaps.
