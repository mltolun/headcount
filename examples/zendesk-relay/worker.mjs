// A relay from Zendesk to Headcount, ready to deploy as its own Worker. It checks Zendesk's signature, keeps the
// subject and description of new tickets, hides contact and payment details, and forwards them.
// Setup: docs/connect-zendesk.md
import { mask } from '../../src/shared/mask.ts';

const MAX_AGE_MS = 15 * 60 * 1000;
const MAX_BYTES = 1_000_000;

/** Zendesk sends base64(HMAC-SHA-256(timestamp + body)) with the webhook's signing secret. */
export async function verify(secret, signature, timestamp, body, now = Date.now()) {
  if (!signature || !timestamp || !(Math.abs(now - Date.parse(timestamp)) <= MAX_AGE_MS)) return false;
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, [
    'verify',
  ]);
  let bytes;
  try {
    bytes = Uint8Array.from(atob(signature), (c) => c.charCodeAt(0));
  } catch {
    return false;
  }
  return crypto.subtle.verify('HMAC', key, bytes, encoder.encode(timestamp + body));
}

/** The signal for a new public ticket, or null for any other event. */
export function toSignal(event) {
  const ticket = event?.detail;
  if (event?.type !== 'zen:event-type:ticket.created' || !ticket?.id || ticket.is_public === false) return null;
  return {
    type: 'ticket.created',
    title: mask(String(ticket.subject ?? '')).slice(0, 240) || 'Ticket without a subject',
    body: mask(String(ticket.description ?? '')).slice(0, 4000),
  };
}

export default {
  async fetch(request, env) {
    if (!env.ZENDESK_WEBHOOK_SECRET || !env.SIGNALS_TOKEN || !env.HEADCOUNT_URL)
      return new Response('Set HEADCOUNT_URL, SIGNALS_TOKEN, and ZENDESK_WEBHOOK_SECRET.', { status: 503 });
    if (request.method !== 'POST') return new Response(null, { status: 405 });
    if (Number(request.headers.get('content-length')) > MAX_BYTES) return new Response(null, { status: 413 });
    const body = await request.text();
    const signed = await verify(
      env.ZENDESK_WEBHOOK_SECRET,
      request.headers.get('x-zendesk-webhook-signature'),
      request.headers.get('x-zendesk-webhook-signature-timestamp'),
      body,
    );
    if (!signed) return new Response(null, { status: 401 });
    let event;
    try {
      event = JSON.parse(body);
    } catch {
      return new Response(null, { status: 400 });
    }
    const signal = toSignal(event);
    // Accepted and ignored, so that Zendesk does not keep retrying.
    if (!signal) return new Response(null, { status: 204 });
    const forwarded = await fetch(new URL('/api/signals', env.HEADCOUNT_URL), {
      method: 'POST',
      headers: {
        authorization: `Bearer ${env.SIGNALS_TOKEN}`,
        'content-type': 'application/json',
        'idempotency-key': `zendesk-${event.detail.id}`,
      },
      body: JSON.stringify(signal),
    });
    // Passing the status back lets Zendesk retry a failure.
    return new Response(null, { status: forwarded.status });
  },
};
