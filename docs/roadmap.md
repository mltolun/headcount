# Roadmap

Not promises or dates, only the order of what seems most useful. Known limits are in [What is not implemented](not-implemented.md).

1. Run it on Cloudflare over several weeks, with a load test, and fix what that shows.
2. Publish the Connect SDK to npm.
3. Add more Connect reference adapters for common helpdesk, CMS, CRM, and finance tools.

## Done

- Read-only web research through `web.search` and `web.fetch` tools (`src/worker/web.ts`, per-agent capability `web.search`).
- Company knowledge search with editable documents and chunked retrieval (`knowledge.search`).
- Imported read-only data tables with filtered queries (`data.query`).
- Approval draft edits captured as diffs and fed into the feedback coach.
- One-step agent handoffs after a run completes or is approved.
- Run outcomes after approval and outcome summary.
- Signed, bounded read-only Connect lookups for a subject when no context snapshot exists.
- Reference Connect adapters for email/helpdesk, content publishing, CRM, finance, and an owner approval notifier.
