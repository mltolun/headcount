# Connect your first tool

The **Connect** page in Headcount shows what is left to set up, makes a token for each tool, and shows what has arrived. This guide goes through it in order. For a ready-made route, see [Zendesk](connect-zendesk.md) or [Zapier, Make, or n8n](connect-no-code.md).

This takes you from a test ticket on your own computer to real tickets from your helpdesk. Do the parts in order; each one ends with a check.

## Part 1: on your computer

No accounts or API keys are needed.

1. Follow [Try it](../README.md#try-it) in the README, and leave `npm run dev` running.
2. On **Organization**, press **Add an agent** and choose **First responder**. For its work, choose the signal **New ticket**, then finish the steps and press **Switch on**. If you loaded the example work, it is already there.
3. In a second terminal, in the same folder, send a test ticket:

   ```bash
   npm run signal:test
   ```

4. **Check:** it prints `Accepted. 1 agent run(s) started.` Open <http://localhost:8787/runs>. **First responder** has a new run, and **Approvals** has a refund request.

`npm run init:local` put a `SIGNALS_TOKEN` in `.dev.vars`, and the test uses it. If you made that file yourself, set `SIGNALS_TOKEN` to 32 or more random characters and restart `npm run dev`.

## Part 2: online

1. Deploy with [Put it online](../README.md#put-it-online) in the README.
2. Open your address, go to **Connect**, and create a tool.

   ![The Connect page](screenshots/connect.jpg)

   Copy the token and keep it; it is shown once.
3. Add **First responder** as in part 1, so that something handles the ticket.
4. Press **Send a test ticket** under the token.
5. **Check:** it says the token works, and the ticket appears under **Latest signals** and on **Runs**. Reject its refund request.

The `SIGNALS_TOKEN` Worker secret still works for tools already set up with it. To send the test from a terminal instead:

```bash
SIGNALS_TOKEN=your-token npm run signal:test -- https://headcount.your-subdomain.workers.dev
```

In Windows PowerShell, set `$env:SIGNALS_TOKEN="your-token"` first.

## Part 3: give the agents your facts

Simulation, the starting mode, ignores your facts and makes up example work. Before using real tickets:

1. In **Settings**, choose a live model ([model providers](configuration.md#model-providers)), and set **Monthly budget** and **Live runs per day**.
2. On **Organization**, under **Notes for your agents**, open **Reference notes** next to Support, and paste your refund policy and most common help articles. Press **Save notes**.
3. **Check:** on **Organization**, press **Send a signal** and send a new ticket. The drafted reply should follow your policy. If it does not, improve the notes, or the guidance on First responder.

## Part 4: connect your own helpdesk

If your tool can set the headers and body itself, point it straight at `/api/signals`. Otherwise, run a small relay between them. [`examples/signal-relay.mjs`](../examples/signal-relay.mjs) is a starting point. It accepts only signed requests, keeps the first name, subject, and message, and [hides contact and payment details](data-integration.md#hiding-personal-details).

1. Change `verify` to match how your helpdesk signs requests, and `toSignal` to match its fields. As written, it expects the header `x-signature` with the hex HMAC-SHA-256 of the body, and the fields `id`, `requester_name`, `subject`, and `description`.
2. Run it from your copy of the repository, with Node.js, on a host that gives it an `https` address:

   ```bash
   SOURCE_SECRET=your-helpdesk-secret SIGNALS_TOKEN=your-token HEADCOUNT_URL=https://headcount.your-subdomain.workers.dev node examples/signal-relay.mjs
   ```

3. In your helpdesk, send "ticket created" webhooks to the relay's address, signed with the same secret.
4. **Check:** open a ticket in your helpdesk. It should appear on the **Runs** page once, even if the helpdesk retries.

Before real customer data, read [Before turning it on](data-integration.md#before-turning-it-on).

## Part 5: connect your own app or website

If you control the product, use the [connect contract](connect-contract.md) instead of a one-way relay. Your app sends an event with a record id, the owner edits and approves the draft, the app fetches the decision, carries it out with its own credentials, and reports the result. See [Connect an app](connect-app.md) for the full example and the [Connect SDK](../sdk/headcount-connect/README.md). For a contact form, start from the [scoped connector template](connect-contact-form.md).

## If something fails

| What you see | What to do |
| --- | --- |
| `Could not reach …` | Check the address. Locally, `npm run dev` must be running |
| `Refused with 401` | The token is wrong or was removed. Make a new one on **Connect**; for `SIGNALS_TOKEN`, set both sides again, and locally restart `npm run dev` after editing `.dev.vars` |
| `Refused with 503` about `SIGNALS_TOKEN` | The token is shorter than 32 characters |
| `Refused with 503` about authentication | Run `npm run init:local`, or replace a short value in `.dev.vars`, then restart `npm run dev` |
| `Refused with 429` | More than 60 signals in a minute. Wait and send again |
| `0 agent run(s) started` | No agent that is switched on listens for this signal. Add one, or switch it on, on **Organization** |
| Runs stay `queued` | See [troubleshooting](configuration.md#troubleshooting) |
| The relay answers `401` | The helpdesk's signature does not match `verify`, or the secrets differ. It can also be Headcount refusing the relay's token, which the relay passes back |
