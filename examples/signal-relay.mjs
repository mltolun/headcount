// A sample relay from a helpdesk to Headcount. It checks the sender, keeps only what the agents need,
// and forwards the ticket. Helpdesks sign requests in different ways: change `verify` and `toSignal` to match yours.
// Run: SOURCE_SECRET=... SIGNALS_TOKEN=... HEADCOUNT_URL=https://... node examples/signal-relay.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

/** Here the header is the hex HMAC-SHA-256 of the raw body. */
export function verify(secret, header, body) {
  if (!/^[0-9a-f]{64}$/.test(header ?? '')) return false;
  return timingSafeEqual(createHmac('sha256', secret).update(body).digest(), Buffer.from(header, 'hex'));
}

/** Masks addresses and long numbers. It will not catch every personal detail. */
const mask = (text) =>
  String(text ?? '')
    .replace(/[^\s@<>]+@[^\s@<>]+\.[a-z]{2,}/gi, '[email]')
    .replace(/\+?\d(?:[ -]?\d){7,}/g, '[number]');

export function toSignal(ticket) {
  return {
    type: 'ticket.created',
    source: 'helpdesk',
    subject: mask(ticket.requester_name).split(' ')[0],
    title: mask(ticket.subject) || 'Ticket without a subject',
    body: mask(ticket.description).slice(0, 4000),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { SOURCE_SECRET, SIGNALS_TOKEN, HEADCOUNT_URL } = process.env;
  if (!SOURCE_SECRET || !SIGNALS_TOKEN || !HEADCOUNT_URL)
    throw new Error('Set SOURCE_SECRET, SIGNALS_TOKEN, and HEADCOUNT_URL.');
  createServer(async (req, res) => {
    try {
      const chunks = [];
      let size = 0;
      for await (const chunk of req) {
        size += chunk.length;
        if (size > 1_000_000) return res.writeHead(413).end();
        chunks.push(chunk);
      }
      const body = Buffer.concat(chunks);
      if (req.method !== 'POST' || !verify(SOURCE_SECRET, req.headers['x-signature'], body))
        return res.writeHead(401).end();
      const ticket = JSON.parse(body.toString('utf8'));
      if (!ticket.id) return res.writeHead(400).end();
      const forwarded = await fetch(new URL('/api/signals', HEADCOUNT_URL), {
        method: 'POST',
        headers: {
          authorization: `Bearer ${SIGNALS_TOKEN}`,
          'content-type': 'application/json',
          'idempotency-key': `helpdesk-${ticket.id}`,
        },
        body: JSON.stringify(toSignal(ticket)),
      });
      // Passing the status back lets the helpdesk retry a failure.
      res.writeHead(forwarded.status).end();
    } catch (err) {
      console.error(err);
      res.writeHead(502).end();
    }
  }).listen(Number(process.env.PORT) || 3001);
}
