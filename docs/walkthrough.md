# Connect your first tool

This takes you from a test ticket on your own computer to real tickets from your helpdesk. Do the parts in order; each one ends with a check.

## Part 1: on your computer

No accounts or API keys are needed.

1. Follow [Try it](../README.md#try-it) in the README, and leave `npm run dev` running.
2. In a second terminal, in the same folder, send a test ticket:

   ```bash
   npm run signal:test
   ```

3. **Check:** it prints `Accepted. 2 agent run(s) started.` Open <http://localhost:8787/runs>. **First responder** and **Tagger** each have a new run, and **Approvals** has a refund request.

`npm run init:local` put a `SIGNALS_TOKEN` in `.dev.vars`, and the test uses it. If you made that file yourself, set `SIGNALS_TOKEN` to 32 or more random characters and restart `npm run dev`.

## Part 2: online

1. Deploy with [Put it online](../README.md#put-it-online) in the README. Note the address it prints.
2. Make a token and keep a copy in your password manager:

   ```bash
   node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
   ```

3. Give it to your Worker. Paste the token when asked. This takes effect without another deploy:

   ```bash
   npx wrangler secret put SIGNALS_TOKEN --env=""
   ```

4. Send a test ticket, with your own address and token.

   macOS and Linux:

   ```bash
   SIGNALS_TOKEN=your-token npm run signal:test -- https://headcount.your-subdomain.workers.dev
   ```

   Windows PowerShell:

   ```powershell
   $env:SIGNALS_TOKEN="your-token"
   npm run signal:test -- https://headcount.your-subdomain.workers.dev
   ```

5. **Check:** it says `Accepted`, and the runs appear on the **Runs** page. The test ticket is now real data in your workspace; reject its refund request.

## Part 3: give the agents your facts

Simulation, the starting mode, ignores your facts and makes up example work. Before using real tickets:

1. In **Settings**, choose a live model ([model providers](configuration.md#model-providers)), and set the monthly budget and daily limit.
2. On **Organization**, find the Support card, open **Reference notes**, and paste your refund policy and most common help articles. Press **Save notes**.
3. **Check:** send the test ticket again. The drafted reply should follow your policy. If it does not, improve the notes.

## Part 4: connect your helpdesk

Helpdesks cannot usually send Headcount's format themselves, so you run a small relay between them. [`examples/signal-relay.mjs`](../examples/signal-relay.mjs) is a starting point. It accepts only signed requests, keeps the first name, subject, and message, and masks email addresses and long numbers.

1. Change `verify` to match how your helpdesk signs requests, and `toSignal` to match its fields. As written, it expects the header `x-signature` with the hex HMAC-SHA-256 of the body, and the fields `id`, `requester_name`, `subject`, and `description`.
2. Run it with Node.js on a host that gives it an `https` address:

   ```bash
   SOURCE_SECRET=your-helpdesk-secret SIGNALS_TOKEN=your-token HEADCOUNT_URL=https://headcount.your-subdomain.workers.dev node examples/signal-relay.mjs
   ```

3. In your helpdesk, send "ticket created" webhooks to the relay's address, signed with the same secret.
4. **Check:** open a ticket in your helpdesk. It should appear on the **Runs** page once, even if the helpdesk retries.

Before real customer data, read [Before turning it on](data-integration.md#before-turning-it-on).

## If something fails

| What you see | What to do |
| --- | --- |
| `Could not reach …` | Check the address. Locally, `npm run dev` must be running |
| `Refused with 401` | The token sent differs from the Worker's. Set both again; locally, restart `npm run dev` after editing `.dev.vars` |
| `Refused with 503` about `SIGNALS_TOKEN` | The token is shorter than 32 characters |
| `Refused with 503` about authentication | Run `npm run init:local`, then restart `npm run dev` |
| `Refused with 429` | More than 60 signals in a minute. Wait and send again |
| `0 agent run(s) started` | The agents that listen for this signal are paused |
| Runs stay `queued` | See [troubleshooting](configuration.md#troubleshooting) |
| The relay answers `401` | The helpdesk's signature does not match `verify`, or the secrets differ |
