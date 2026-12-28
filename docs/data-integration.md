# Company data

What agents know today, and a first approach to connecting more.

## What a live agent is given

- Its job and instructions, and its department's approval rule.
- Your company name.
- Your **reference notes** for its department. Add them on the Organization page, up to 8,000 characters per department.
- What you type, or the signal that started it.
- Up to 8 recent signals of the types below, each cut to 220 characters of body.

Nothing else. No agent can open your systems or the web, or see earlier runs. Simulation mode uses none of the notes and makes up example work.

| Vertical | Recent signals each agent sees | Put in the notes | Still missing |
| --- | --- | --- | --- |
| Support | Doc writer: tickets and questions. Failure analyst: tickets. First responder and Tagger: none | Help articles, refund policy, tag list | Customer and order history |
| Content | Idea miner and Voice writer: questions. Visual maker and Clip cutter: none | Writing style, brand rules, examples | The draft to illustrate, video transcripts |
| Sales | List builder, First-touch writer, Follow-up: leads. Account researcher: none | Ideal customer, price list, what you never promise | CRM, email threads, web research |
| Research | Demand tracker: tickets and questions. Monday brief: all four types. Pricing watcher and Review reader: none | Competitors and their last known prices | Competitor pages, reviews, business figures |
| Finance | Expense sorter, SaaS auditor, Numbers writer: charges. Invoice clerk: none | Chart of accounts, list of paid tools | Invoices, ledger, balances, tool usage |

The limits are there so that one customer's ticket or a card charge does not end up in a message to someone else. Agents that read several signals can still repeat what is in them, so read approvals before acting.

## A first integration

### Recommendation

Start with **one inbound feed into Support: new tickets from your helpdesk**, together with your refund policy and help articles in the Support notes.

- It needs no change to Headcount. `POST /api/signals` already accepts a [`SIGNALS_TOKEN`](configuration.md#signals-and-external-webhooks) and ignores repeats of an `Idempotency-Key`.
- It is one way. Headcount gets no credentials for your helpdesk, so it cannot read or change anything there.
- It covers the whole loop: a ticket arrives, a reply is drafted, you approve it, and you can judge the quality.

Card charges into Finance are a good second feed. They are structured, and Expense sorter only categorizes them.

### What to build

A small relay that you run, for example a second Worker:

1. Verify that the request really comes from your helpdesk, using its signature. Without this, anyone who finds the address can put text in front of your agents.
2. Keep only the fields the job needs: ticket id, requester's first name, subject, and message. Leave out email addresses, phone numbers, and payment details.
3. Send them to `/api/signals` with the ticket id as the `Idempotency-Key`.

[`examples/signal-relay.mjs`](../examples/signal-relay.mjs) does all three for one signing scheme and field layout; change both to match your helpdesk. Follow [the walkthrough](walkthrough.md).

### Before turning it on

- Ticket text goes to your model provider. Check that your terms with the provider and your customers allow it.
- Set **Settings → Delete finished work after** to limit how long ticket text is kept.
- Set the daily run limit and monthly budget. Each ticket starts two runs, First responder and Tagger.
- Keep **Approve every message to customers** on.

### How to judge it

Run it for two weeks and rate every reply. Decide in advance what is good enough, for example four in five rated 4 or higher with no invented facts. If it falls short, improve the notes before adding connectors.

## Later steps

| Step | Adds | Cost and risk |
| --- | --- | --- |
| 1. Inbound feeds (above) | Live events | Small. No credentials in Headcount |
| 2. Lookup at run time, read only | Order or customer history for the one ticket in hand | Medium. Needs a stored credential, a failure path, and care that one customer's data never reaches another's reply |
| 3. Search over documents | More help content than the notes can hold | Medium. Only worth it once 8,000 characters is too few |
| 4. Tools the model can call | The model chooses what to read | Large. Text in a ticket could steer what it reads |

Write actions should keep going through the [action webhook](configuration.md#action-webhook), after your approval.
