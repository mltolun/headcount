# Headcount

Run a small company with AI agents, and approve anything risky yourself.

Headcount has seven ready-made agents in five departments, and you add the ones you need. They draft support replies, posts, sales emails, research, and invoices. Before any refund, post, offer, or payment, they stop and ask you. You rate their work, and the ratings help you decide how closely to check each department.

It is a self-hosted, single-owner open-source alpha, not a multi-tenant SaaS. It runs in your own Cloudflare account. You can try it on your computer first, with example work and no accounts or API keys.

![The dashboard, with four requests waiting for approval](docs/screenshots/dashboard.jpg)

> **This is an alpha, and it does not act for you.** Approving a refund records your decision. You make the refund yourself, or connect your own app with the [connect contract](docs/connect-contract.md) so it can fetch the decision and carry it out with its own credentials. See [what is not implemented](docs/not-implemented.md).

## Try it

This runs on your own computer. You need no Cloudflare account and no API key.

**You need** [Node.js](https://nodejs.org) 22.19 or newer (`node --version` shows yours). Headcount is developed and tested on Linux.

**1. Get the code.**

```bash
git clone https://github.com/mltolun/headcount.git
cd headcount
```

**2. Install and set up.** Run these one at a time:

```bash
npm install
npm run init:local          # creates your secrets and prints a setup link
npm run db:migrate:local    # creates the local database
npm run demo:local          # optional: a week of example work
```

**3. Start it.**

```bash
npm run dev
```

**4. Create your passcode.** Open the link from step 2 and choose a passcode of at least 12 characters. It signs you in. Run `npm run init:local` again if you need the link.

Forgot the passcode? Run `npm run passcode:reset -- --local`.

Press `Ctrl+C` to stop. Next time, only `npm run dev` is needed.

Then try this:

1. Open **Organization** and select **First responder**. Without the example work your team is empty, so press **Add an agent** first.
2. Type `Maya was charged $49 twice and wants a refund`, then press **Run now**.
3. The agent drafts a reply and asks for a $49 refund. Approve or reject it.
4. Rate the work from 1 to 5.

![A run with a draft reply and a refund request](docs/screenshots/run-drawer.jpg)

Other local commands:

| Command | What it does |
| --- | --- |
| `npm run db:reset:local` | Starts again with an empty database |
| `npm run backup` | Saves a timestamped D1 SQL backup to `backups/` (`--local` for local state) |
| `npm run demo:local` | Loads the example work, replacing an earlier copy |
| `npm run dev:worker` and `npm run dev:web` | Reload on changes. Run both, then open port 5173 |

Wrangler warns that `ai` and `secrets` are missing from `env.local`. Both are expected: leaving out `ai` avoids a Cloudflare login, and leaving out `secrets` loads everything in `.dev.vars`.

## The agents

**Your team starts empty.** Add an agent when there is a job for it, in four steps: choose the agent, say what gives it work, add your guidance, and try it on one example. It stays off until you switch it on.

![Choosing an agent that has work waiting](docs/screenshots/add-agent.jpg)

| Department | Agents | What waits for you |
| --- | --- | --- |
| Support | First responder | Refunds and credits |
| Content | Idea miner, Writer | Anything that gets posted |
| Sales | Sales writer | New offers and prices |
| Research | Weekly review | Nothing, because it only reads |
| Finance | Invoice clerk, Expense sorter | Anything that moves money |

**Ready-made roles are fixed, and the guidance is yours.** Each built-in role says what the agent does and never does, because its approval rule is written for that job. From **Organization → Add an agent → Create a custom agent** (or **Settings → Connect → Add a case**), you can also configure a **custom agent** with its own role, never, approval mode, and recent signals, still bound by its department's hard gate. The same starter templates, covering every department, fill the form in both Organization and Connect. Each carries a contract: its approval floor, readable signals, and base limits stay in place, while you can add stricter limits, choose a stricter approval setting, rename it, and edit the job and role. Templates also recommend a work source and include starter checks to run before switching the agent on. Starting blank remains available when none fits. In the guidance, say how to sound, what people usually ask, and what never to promise. A new built-in role takes [a small code change](CONTRIBUTING.md#adding-or-changing-an-agent); see [configured cases](docs/connect-contract.md#configured-cases) for an example.

## How it works

**Agents start** when you press Run now, on a schedule, or when another tool reports an event such as a new support ticket.

**Agents know only what you give them:** their role, your guidance, your company and reference notes, the input, and recent signals of the types their job needs. They cannot open your helpdesk, CRM, or accounts. On a live model you can opt each agent into read-only **capabilities**: search your company knowledge documents, search and read public web pages, or query imported data tables. See [company data](docs/data-integration.md) and [configuration](docs/configuration.md).

**Risky work waits.** The server decides what needs approval, so a model cannot skip it by not asking. With a real model, every message to a customer waits for you too, unless you turn that off. You can edit the draft before approving, and those edits feed the feedback coach. A completed or approved run can hand off to one next agent; handoffs do not chain further.

**You can see what happened after approval.** Approved runs move from pending to executed or failed when the connected app reports back, or when you record the outcome yourself. Pending approvals, edits, handoffs, capabilities, knowledge documents, and data tables are in **Settings** and the API.

**Outside text is not trusted.** Credentials and most contact details are removed before a model sees them, and links you did not write are removed from its answers. This lowers the risk of prompt injection and does not remove it, so [read what it misses](docs/security-gateway.md).

**Other work is spot-checked.** Each department has an autonomy setting. At 80%, about one ordinary run in five waits for you. With a real model, work that read outside text (your input or recent signals) always waits, because it can carry hidden instructions.

**You rate the work.** Ratings and approvals make up a trust score. When a department does well, Headcount suggests checking it less. When it does badly, it suggests checking more. Nothing changes until you agree.

**Feedback also improves your agents.** In the background, Headcount reads new ratings and approval notes for each agent and drafts an updated guidance suggestion. Suggestions wait on **Organization** and in the agent drawer with the feedback they came from; apply or dismiss them, and see what was proposed, applied, or failed in the history and activity log. Applied guidance affects future runs only.

![Autonomy and suggestions for each department](docs/screenshots/performance.jpg)

New words here? See the [glossary](docs/glossary.md).

## The screens

| Screen | What you do there |
| --- | --- |
| **Dashboard** | See the week, trust scores and trends, what is waiting, recent runs, and export ratings and runs |
| **Organization** | Add agents, open one to change it, set how closely each department is checked, manage notes, and review feedback suggestions |
| **Runs** | Read and rate any piece of work |
| **Approvals** | Approve or reject, with the whole draft in front of you |
| **Schedule** | See when agents run next |
| **Settings** | Set your company, choose a model and enter its API key, set limits, read the activity log, and connect tools in the Connect section |

![The organization chart: five departments and their agents](docs/screenshots/organization.jpg)

![A request waiting for approval, with the full draft](docs/screenshots/approvals.jpg)

## Use a real model

Headcount starts with simulated work. In **Settings** you can switch to:

- **Workers AI**, which is billed to your Cloudflare account. The default model is `@cf/openai/gpt-oss-120b`.
- **Any OpenAI-compatible provider**, using your own API key entered in **Settings**. The key is stored encrypted, only its last four characters are shown, and it is only sent to the https base URL you save.

![Model provider in Settings, set to Simulation, with the model and monthly budget](docs/screenshots/provider.jpg)

A monthly budget and a daily limit stop live runs when you reach them. Spending is an estimate, so set a limit with your provider too.

Models make mistakes. In our tests, two of them asked to refund $98 for a duplicate $49 charge. Headcount lists figures that were not in the original message, but always check before approving.

## Put it online

**You need** a Cloudflare account on a plan that includes D1 and Queues. A new account also needs a `workers.dev` subdomain, which you choose in the dashboard under **Workers & Pages**.

**1. Install and sign in to Cloudflare.**

```bash
npm install
npx wrangler login
```

**2. Deploy.**

```bash
npm run setup -- --dry-run    # optional: shows what it will do
npm run setup
```

This creates the database and queues, sets the secrets, and deploys. **At the end it prints a link for creating your passcode.** Open it straight away, and don't share it.

**3. Check it,** using that address:

```bash
npm run check:deploy -- https://headcount.<your-subdomain>.workers.dev
```

**4. Create your passcode** with that link, then open **Settings** and press **Start for real** to set your company and timezone. It starts with no agents and in Simulation mode. Connect your website, then add your first agent.

Forgot the passcode? Run `npm run passcode:reset`, and open your address with the ending it prints.

It is safe to run `npm run setup` again. The [configuration guide](docs/configuration.md) covers doing each step by hand, [updates and backups](docs/configuration.md#upgrading-and-rolling-back), and [troubleshooting](docs/configuration.md#troubleshooting). Read the [security checklist](SECURITY.md#hardening-checklist-before-going-live) before using real customer data.

## Connect your tools

![A connected tool in Settings, with its case and the operations it may request](docs/screenshots/connect.jpg)

The **Connect** section in **Settings** makes a token for each app, configures cases, imports CSV files, and shows what is left to set up. The [connect contract](docs/connect-contract.md) is the only integration path: your app sends a record event, you edit and approve the draft, the app fetches the decision by polling, carries it out with its own credentials, and reports the result back. A case can also run on a schedule, so agents draft a post or digest from recent signals without an incoming event. Headcount sends no webhooks and holds no credentials for your app.

- [Reference Connect adapters](examples/connect-adapters/README.md): email/helpdesk, content publishing, CRM, finance, and an approval notifier
- [Connect an app or website](docs/connect-app.md): the full two-way loop
- [Scheduled outputs](docs/connect-app.md#5-scheduled-outputs): proactive work, such as a weekly post, that the app polls for
- [Connect SDK](sdk/headcount-connect/README.md): a dependency-free client for the Connect contract
- [Connect your first app](docs/walkthrough.md): from a manual run on your computer to a live integration
- [Contact form](docs/connect-contact-form.md): a scoped, signed connector template

## Documentation

Start with the [documentation index](docs/README.md).

- [Connect your first tool](docs/walkthrough.md): step by step
- [Connect an app or website](docs/connect-app.md) and the [connect contract](docs/connect-contract.md): the two-way loop
- [Configuration guide](docs/configuration.md): setup, schedules, Connect events, trust scores, and troubleshooting
- [Company data](docs/data-integration.md): what agents know, and how to connect your tools
- [Glossary](docs/glossary.md): what the words mean
- [What is not implemented](docs/not-implemented.md): missing features and known limits
- [Security](SECURITY.md): how access and approvals work, and how to report a problem
- [Prompt injection and sensitive data](docs/security-gateway.md): what is checked, and what gets through
- [API description](docs/openapi.json) (OpenAPI)
- [Contributing](CONTRIBUTING.md): code layout, tests, and releases
- [Roadmap](docs/roadmap.md) and [maintainer guide](docs/maintaining.md)
- [Changelog](CHANGELOG.md)

Built with TypeScript, [Hono](https://hono.dev), and React on Cloudflare Workers, D1, and Queues.

## Questions and problems

[Open an issue](https://github.com/mltolun/headcount/issues/new/choose) to ask a question or report a bug. Report security problems [privately](SECURITY.md#reporting-a-vulnerability).

## License

[MIT](LICENSE)
