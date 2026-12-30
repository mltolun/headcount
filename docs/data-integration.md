# Company data

What agents know, and the ways to give them more.

## Ways to share

| You want to share | How | Needs |
| --- | --- | --- |
| Facts about the whole company | **Organization → Notes for your agents → Company notes**, typed or from a text file | Nothing else |
| Facts for one department | **Organization → Notes for your agents → Reference notes**, next to the department, typed or from a text file | Nothing else |
| One thing that just happened | Type it when you run an agent | Nothing else |
| A list of charges, leads, tickets, or questions | **Settings → Connect → Import a CSV file** | A file with a header row |
| New events and decisions for your own app or website | [Connect an app](connect-app.md) with the [connect contract](connect-contract.md) | Code, or a configured case on Connect |
| Proactive outputs from recent signals, such as posts or digests | A scheduled case in [Connect an app](connect-app.md#5-scheduled-outputs) | An owner-configured schedule; the app polls decisions |

Headcount gets no password for connected tools and cannot read or change anything in them. A connected product sends events and fetches decisions through the [connect contract](connect-contract.md); it carries out approved operations itself. Headcount sends nothing to your tools, only your prompts and data to your model provider.

In **Settings → Connect → Connected tools → Add a case**, you can configure an event and an optional action for a tool without the tool sending a manifest first. The same step can assign a ready-made agent or create a custom agent with its own role, approval mode, and recent signals. See [configured cases](connect-contract.md#configured-cases) for a worked example.

## What a live agent is given

- Its role, your guidance for it, and its department's approval rule.
- Your company name.
- Your **company notes**, up to 4,000 characters. Every agent gets these, including those that write to customers.
- Your **reference notes** for its department, up to 8,000 characters.
- What you type, or the event that started it. A run started by a connected event gets that event, not the recent signals.
- The 8 newest signals of the types below, each cut to 700 characters. Weekly review gets the last 7 days instead, up to 100 signals and 20,000 characters, and is told when some were left out.

Nothing else. No agent can open your systems or the web, or see earlier runs. Simulation mode uses none of the notes and makes up example work.

| Vertical | Recent signals each agent sees | Put in the notes | Still missing |
| --- | --- | --- | --- |
| Support | First responder: none | Help articles, refund policy | Customer and order history |
| Content | Idea miner and Writer: questions | Writing style, brand rules, examples | Your published pages |
| Sales | Sales writer: leads | What you offer, price list, what you never promise | CRM, email threads |
| Research | Weekly review: all four types | What you are working on | Visits, sales, and other figures |
| Finance | Expense sorter: charges. Invoice clerk: none | Categories, payment terms | Invoices, ledger, tool usage |

The limits are there so that one customer's ticket or a card charge does not end up in a message to someone else. Agents that read several signals can still repeat what is in them, so read approvals before acting.

## Importing a file

The first row names the columns. One must be `title`, `subject`, `description`, `merchant`, `vendor`, `payee`, `company`, or `name`. `amount`, `currency`, and `date` are recognised; the other columns become the details. Commas, semicolons, and tabs all work, up to 2,000 rows.

- Importing starts no agent and costs nothing.
- Rows count as newest at the time you import them, even if the file is old, until later events arrive.
- Importing the same file again adds nothing. Identical rows within one file are all kept.
- **Most agents still read only the 8 newest signals.** A file does not give an agent your full history, and no agent can total it.
- Rows are deleted by the retention setting like other signals, counted from the day you imported them.

## Hiding personal details

For tools with their own token, imports, and both sample relays, Headcount replaces email addresses, phone numbers, card and bank numbers, and other runs of eight or more digits, unless you turn this off for a tool or an import. Dates, amounts written with a currency, and numbers marked as an order, invoice, or ticket are kept.

It works by pattern, so it **does not detect names or street addresses**, and can miss unusual formats or hide a harmless long number. It does not apply to the owner session.

## A first integration

### Recommendation

Start with **one Connect event into Support: a new message from your app or contact form**, together with your refund policy and help articles in the Support notes.

- The app sends a CloudEvent and polls for the decision.
- It covers the whole loop: a message arrives, a reply is drafted, you approve it, the app carries it out and reports the result, and you can judge the quality.

Card charges into Finance are a good second feed. They are structured, and Expense sorter only categorizes them.

### Before turning it on

- Message text goes to your model provider. Check that your terms with them and your customers allow it.
- Set **Settings → Delete finished work after** to limit how long ticket text is kept.
- Set **Settings → Live runs per day** and **Monthly budget**. Each ticket starts one run.
- Keep **Approve every message to customers** on.

### How to judge it

Run it for two weeks and rate every reply. Decide in advance what is good enough, for example four in five rated 4 or higher with no invented facts. If it falls short, improve the notes before connecting more apps.

## Later steps

| Step | Adds | Cost and risk |
| --- | --- | --- |
| 1. Inbound feeds (available) | Live events | Small. No credentials in Headcount |
| 2. Lookup at run time, read only | Order or customer history for the one ticket in hand | Medium. Needs a stored credential, a failure path, and care that one customer's data never reaches another's reply |
| 3. Search over documents | More help content than the notes can hold | Medium. Only worth it once the notes are too small |
| 4. Tools the model can call | The model chooses what to read | Large. Text in a ticket could steer what it reads |

Write actions should happen only in your product after it fetches an approved decision through the [connect contract](connect-contract.md).
