# Integration definition

How an event in your tools reaches an agent, and how your decision gets back to the tool that has to act. There are two ways: the simple one below, for tools that only send events, and the [connect contract](connect-contract.md), for a product you can change.

```
your tool ──► connector ──► POST /api/signals ──► agents ──► your approval
    ▲                                                             │
    └──────────── receiver ◄──── action webhook ◄─────────────────┘
```

A **connector** turns a tool's event into a signal. A **receiver** turns an approved action into a change in a tool. Both are yours to run. Headcount holds no password for any of your tools.

## Signals and the action webhook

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

## Products

A product that follows the [connect contract](connect-contract.md) sends events with a record id, declares what it can do, fetches your decisions with your edits, and reports the result. That closes each gap above.
