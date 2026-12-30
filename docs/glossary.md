# Glossary

| Word | Meaning |
| --- | --- |
| **Agent** | One job with a role and your guidance, such as First responder. Built-in roles are fixed; custom agents are configured by the owner. It drafts work; it cannot send, pay, post, or browse |
| **Custom agent** | An agent configured from Organization, Connect, or the API with its own role, never, approval mode, and recent signals, still bound by its department's hard gate |
| **Case** | A configured event (and optional action) on a connected tool, plus the agent that handles it. Created on Connect without a product manifest |
| **Role** | What an agent does and never does. Built in, because its approval rule depends on it |
| **Guidance** | Your own words for one agent: how to sound, what people ask, what never to promise |
| **Notes** | Facts you give to all agents (company notes) or to one department (reference notes) |
| **Department** | A group of agents that share notes, an autonomy setting, and an approval rule |
| **Run** | One piece of work by one agent |
| **Signal** | A stored report that something happened, created by a connected app's event, CSV import, or demo data. Agents read recent signals, and a connected event starts the agent assigned to it. A scheduled case reads these signals without an incoming event and delivers its approved output as a decision the app polls for |
| **Approval** | A run waiting for your yes or no |
| **Gate** (hard gate) | The rule that holds risky work, such as a refund, at every setting. Shown as **Needs approval** |
| **Spot check** | Ordinary work picked for you to look at |
| **Autonomy** | How much ordinary work skips a spot check, per department. At 80%, about one run in five waits for you |
| **Rating** | Your score of a finished run, from 1 to 5 |
| **Trust score** | A number out of 100 made from your ratings and approvals. Headcount uses it to suggest an autonomy change |
| **Feedback coach** | The background review that reads new ratings and approval notes for an agent and proposes an update to its guidance, which waits for the owner to apply or dismiss |
| **Guidance suggestion** | A proposed change to an agent's guidance, with the feedback it was built from and a record of whether it was applied, dismissed, or needed no change |
| **Simulation** | The starting mode. Made-up example work, with no model and no cost |
| **Live model** | Workers AI or an OpenAI-compatible provider |
| **Product** | A connected tool, such as your website, that sends events, fetches your decisions, and carries them out |
| **Token** | The password one connected app uses for the Connect contract: sending events, polling decisions, reporting results, and erasing subjects |
