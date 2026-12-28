// Sends one test ticket, to check that outside tools can reach Headcount.
// Usage: npm run signal:test                      (your local copy, token from .dev.vars)
//        SIGNALS_TOKEN=... npm run signal:test -- https://your-worker.workers.dev
import { existsSync, readFileSync } from 'node:fs';

const base = (process.argv[2] ?? 'http://localhost:8787').replace(/\/+$/, '');
const local = ['localhost', '127.0.0.1'].includes(new URL(base).hostname);

let token = process.env.SIGNALS_TOKEN;
// The token in .dev.vars is only ever sent to this computer.
if (!token && local && existsSync('.dev.vars'))
  token = /^SIGNALS_TOKEN=["']?([^"'\r\n]*)/m.exec(readFileSync('.dev.vars', 'utf8'))?.[1];
if (!token) {
  console.error(
    local
      ? 'Set SIGNALS_TOKEN in .dev.vars, then restart `npm run dev`.'
      : 'Set the SIGNALS_TOKEN environment variable.',
  );
  process.exit(2);
}

const res = await fetch(`${base}/api/signals`, {
  method: 'POST',
  headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
  body: JSON.stringify({
    type: 'ticket.created',
    source: 'test',
    subject: 'Test customer',
    title: 'Charged twice',
    body: 'I was charged $49 twice this month. Can I get one back?',
  }),
}).catch((err) => {
  console.error(`Could not reach ${base}. Is it running? (${err.cause?.code ?? err.message})`);
  process.exit(1);
});
const answer = await res.json().catch(() => ({}));
if (!res.ok) {
  console.error(`Refused with ${res.status}: ${answer.error ?? 'no message'}`);
  process.exit(1);
}
console.log(`Accepted. ${answer.run_ids.length} agent run(s) started. Open ${base}/runs to see them.`);
