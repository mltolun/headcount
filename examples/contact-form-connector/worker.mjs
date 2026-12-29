// A small customer-side Worker for a contact form. It accepts signed submissions, keeps only the fields
// Headcount needs, sends CloudEvents with the Connect SDK, and hands approved replies to the customer's
// own reply endpoint. Headcount never receives Supabase, Resend, or other customer credentials.
import { ContactInputError, createReplyHandler, toContactEvent, verifyContactSignature } from './connector.mjs';
import { HeadcountConnectClient } from '../../sdk/headcount-connect/index.mjs';

const MAX_REQUEST_BYTES = 32_000;
const ASCII = { 'content-type': 'application/json' };

function json(body, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: ASCII });
}

function clientFor(env) {
  return new HeadcountConnectClient({ url: env.HEADCOUNT_URL, token: env.HEADCOUNT_TOKEN });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (request.method === 'GET' && url.pathname === '/health') return json({ ok: true });
    if (url.pathname !== '/contact') return json({ error: 'not_found' }, 404);
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    if (!env.HEADCOUNT_URL || !env.HEADCOUNT_TOKEN || !env.FORM_WEBHOOK_SECRET) {
      return json({ error: 'not_configured' }, 503);
    }

    const declaredLength = Number(request.headers.get('content-length'));
    if (Number.isFinite(declaredLength) && declaredLength > MAX_REQUEST_BYTES) {
      return json({ error: 'request_too_large' }, 413);
    }
    const body = await request.text();
    if (new TextEncoder().encode(body).length > MAX_REQUEST_BYTES) {
      return json({ error: 'request_too_large' }, 413);
    }
    const verified = await verifyContactSignature(env.FORM_WEBHOOK_SECRET, {
      timestamp: request.headers.get('x-contact-timestamp'),
      signature: request.headers.get('x-contact-signature'),
      body,
    });
    if (!verified) return json({ error: 'unauthorized' }, 401);

    let payload;
    try {
      payload = JSON.parse(body);
    } catch {
      return json({ error: 'invalid_json' }, 400);
    }
    let event;
    try {
      event = toContactEvent(payload);
    } catch (error) {
      if (error instanceof ContactInputError) return json({ error: error.code, message: error.message }, error.status);
      throw error;
    }
    // Privacy requests are acknowledged so the sender does not retry, but are never sent to Headcount.
    if (!event) return json({ ok: true, skipped: 'privacy' }, 202);

    try {
      const result = await clientFor(env).sendEvent(event);
      return json({ ok: true, duplicate: result.duplicate === true }, result.duplicate ? 200 : 202);
    } catch (error) {
      console.error('Headcount event failed', { status: error?.status ?? null, message: error?.message ?? error });
      // Auth/config errors are permanent; return them as a bad gateway instead of inviting endless retries.
      const permanent = [400, 401, 403, 404, 413].includes(error?.status);
      return json({ error: 'headcount_failed' }, permanent ? 502 : 503);
    }
  },

  async scheduled(event, env) {
    if (!env.HEADCOUNT_URL || !env.HEADCOUNT_TOKEN || !env.REPLY_WEBHOOK_URL || !env.REPLY_WEBHOOK_SECRET) {
      return;
    }
    try {
      await clientFor(env).processDecisions({
        onOperation: createReplyHandler({ url: env.REPLY_WEBHOOK_URL, secret: env.REPLY_WEBHOOK_SECRET }),
      });
    } catch (error) {
      console.error('Headcount decision sync failed', error?.message ?? error);
      throw error;
    }
  },
};
