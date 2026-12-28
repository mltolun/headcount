// A sample receiver for Headcount's action webhook. It verifies and logs; put your own action where marked.
// Run: ACTION_WEBHOOK_SECRET=... node examples/webhook-receiver.mjs
import { createHmac, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { pathToFileURL } from 'node:url';

const MAX_AGE_SECONDS = 300;
const MAX_REFUND_CENTS = 10_000;

export function verify(secret, header, body, now = Date.now() / 1000) {
  const match = /^t=(\d+),v1=([0-9a-f]{64})$/.exec(header ?? '');
  if (!match || Math.abs(now - Number(match[1])) > MAX_AGE_SECONDS) return false;
  const expected = createHmac('sha256', secret).update(`${match[1]}.${body}`).digest();
  return timingSafeEqual(expected, Buffer.from(match[2], 'hex'));
}

/** What to do with a verified action: 'automatic' only for a typed request within your own limits. */
export function decide(action) {
  if (action.source !== 'agent' || action.type !== 'refund') return 'manual';
  if (action.currency !== 'USD' || !(action.amount_cents > 0) || action.amount_cents > MAX_REFUND_CENTS)
    return 'manual';
  return 'automatic';
}

// Keep these somewhere durable in a real receiver, so a restart does not forget them.
const seen = new Set();

/** The action in a verified body, or null for a repeat. The id is read from the body because it is signed. */
export function accept(body) {
  const { approval_id: id, action } = JSON.parse(body);
  if (seen.has(id)) return null;
  seen.add(id);
  return { id, action };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const secret = process.env.ACTION_WEBHOOK_SECRET;
  if (!secret) throw new Error('Set ACTION_WEBHOOK_SECRET.');
  createServer(async (req, res) => {
    let body = '';
    for await (const chunk of req.setEncoding('utf8')) {
      body += chunk;
      if (body.length > 1_000_000) return res.writeHead(413).end();
    }
    if (req.method !== 'POST' || !verify(secret, req.headers['x-headcount-signature'], body))
      return res.writeHead(401).end();
    const fresh = accept(body);
    if (fresh) {
      // Your refund, publish, or send call goes here for 'automatic' actions.
      console.log('%s', fresh.id, decide(fresh.action), fresh.action);
    }
    res.writeHead(200).end('ok');
  }).listen(Number(process.env.PORT) || 3000);
}
