# Connect your first app

The **Settings → Connect** section shows what is left to set up, makes a token for each tool, and shows what has arrived. This guide goes from a manual run on your own computer to a real app using the [connect contract](connect-contract.md).

## Part 1: on your computer

No accounts or API keys are needed.

1. Follow [Try it](../README.md#try-it) in the README, and leave `npm run dev` running.
2. On **Organization**, press **Add an agent** and add **First responder**. Under **What gives it work?**, choose **You**, finish the steps, and switch it on. If you loaded the example work, it is already there.
3. Open **First responder** and type `I was charged twice for the annual plan. Can I get a refund?`, then press **Run now**.
4. **Check:** **Runs** has the new run, and **Approvals** has a refund request. Approve or reject it.

Manual runs are the quickest way to test an agent. A connected app starts the same agents with its events.

## Part 2: give the agent your facts

Simulation, the starting mode, ignores your facts and makes up example work. Before using real messages:

1. In **Settings**, choose a live model ([model providers](configuration.md#model-providers)), and set **Monthly budget** and **Live runs per day**.
2. On **Organization**, under **Notes for your agents**, open **Reference notes** next to Support, and paste your refund policy and most common help articles. Press **Save notes**.
3. **Check:** open **First responder**, type a new ticket in **Run now**, and run it. The drafted reply should follow your policy. If it does not, improve the notes, or the guidance on First responder.

## Part 3: connect your app or website

Headcount accepts outside events only through the [connect contract](connect-contract.md). The app starts every call; Headcount never calls your app and holds no credentials for it. For proactive work such as a weekly post or digest, the owner can configure a scheduled case: Headcount starts the agent from recent signals, and the app polls for the approved decision.

1. In **Settings → Connect**, create a tool and copy its token. It is shown once.
2. Follow [Connect an app](connect-app.md) to declare a manifest, send an event, poll for the owner's decision, carry out the approved operation with your own credentials, and report the result.
3. For a complete runnable connector, use the [scoped contact-form template](connect-contact-form.md).
4. **Check:** send one event from your app. It appears under **Latest signals** and starts the agent you assigned in **Settings → Connect**. After you decide, the app fetches the decision from `GET /api/connect/v1/decisions`, carries it out, and reports the result with `POST /api/connect/v1/results`.

The [Connect SDK](../sdk/headcount-connect/README.md) wraps those calls. There is no one-way signal endpoint and no outbound webhook: polling `GET /api/connect/v1/decisions` is the only way your app learns a decision.

## If something fails

| What you see | What to do |
| --- | --- |
| `Could not reach …` | Check the address. Locally, `npm run dev` must be running |
| A connected app gets `401` | The token is wrong or was removed. Make a new one in **Settings → Connect** |
| `429` from a contract route | More than 120 contract calls for that tool in a minute. Wait for `Retry-After` and poll less often |
| `503` from `POST /api/connect/v1/events` | No active agent handles that event, or no operation is switched on. Add an agent or switch the operation on in **Settings → Connect**; the app keeps the event and retries |
| `400` saying the type is not in the manifest | Send the manifest again with that event, or add a case in **Settings → Connect** |
| `503` saying "Authentication is not configured" | Local `.dev.vars` has a short secret. Set `SESSION_SECRET` to at least 32 characters (`openssl rand -hex 32`), or give `APP_PASSWORD` at least 12, then restart `npm run dev`. `npm run init:local` never changes an existing file |
| Runs stay `queued` | See [troubleshooting](configuration.md#troubleshooting) |
