import { createHmac } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import relay, { toSignal, verify } from '../../examples/zendesk-relay/worker.mjs';

const env = { HEADCOUNT_URL: 'https://headcount.test', SIGNALS_TOKEN: 'hcs_token', ZENDESK_WEBHOOK_SECRET: 'secret' };
const event = {
  type: 'zen:event-type:ticket.created',
  detail: { id: '5158', subject: 'Charged twice', description: 'She said "twice".\nMail me: a@example.com' },
};

const sign = (timestamp: string, body: string) =>
  createHmac('sha256', 'secret')
    .update(timestamp + body)
    .digest('base64');

function delivery(payload: unknown, signature?: string) {
  const timestamp = new Date().toISOString();
  const body = JSON.stringify(payload);
  return new Request('https://relay.test', {
    method: 'POST',
    body,
    headers: {
      'x-zendesk-webhook-signature': signature ?? sign(timestamp, body),
      'x-zendesk-webhook-signature-timestamp': timestamp,
    },
  });
}

afterEach(() => vi.unstubAllGlobals());

describe('Zendesk relay', () => {
  it('accepts only a recent, correctly signed body', async () => {
    const now = Date.parse('2026-12-28T10:00:00Z');
    const at = '2026-12-28T10:00:00Z';
    expect(await verify('secret', sign(at, '{}'), at, '{}', now)).toBe(true);
    expect(await verify('other', sign(at, '{}'), at, '{}', now)).toBe(false);
    expect(await verify('secret', sign(at, '{}'), at, '{"a":1}', now)).toBe(false);
    expect(await verify('secret', sign(at, '{}'), at, '{}', now + 3_600_000)).toBe(false);
    expect(await verify('secret', 'not base64!', at, '{}', now)).toBe(false);
    expect(await verify('secret', null, at, '{}', now)).toBe(false);
    expect(await verify('secret', sign('x', '{}'), 'x', '{}', now)).toBe(false);
  });

  it('forwards a new ticket, cleaned, with the ticket id as its key', async () => {
    const send = vi.fn().mockResolvedValue(new Response(null, { status: 202 }));
    vi.stubGlobal('fetch', send);
    expect((await relay.fetch(delivery(event), env)).status).toBe(202);
    const [url, init] = send.mock.calls[0]!;
    expect(String(url)).toBe('https://headcount.test/api/signals');
    expect(init.headers).toMatchObject({ authorization: 'Bearer hcs_token', 'idempotency-key': 'zendesk-5158' });
    expect(JSON.parse(init.body)).toEqual({
      type: 'ticket.created',
      title: 'Charged twice',
      body: 'She said "twice".\nMail me: [email]',
    });
  });

  it('forwards nothing that is unsigned, private, or another kind of event', async () => {
    const send = vi.fn();
    vi.stubGlobal('fetch', send);
    expect((await relay.fetch(delivery(event, 'AAAA'), env)).status).toBe(401);
    const other = { ...event, type: 'zen:event-type:ticket.status_changed' };
    expect((await relay.fetch(delivery(other), env)).status).toBe(204);
    expect(toSignal({ ...event, detail: { ...event.detail, is_public: false } })).toBeNull();
    expect((await relay.fetch(delivery(event), { ...env, SIGNALS_TOKEN: undefined })).status).toBe(503);
    expect(send).not.toHaveBeenCalled();
  });
});
