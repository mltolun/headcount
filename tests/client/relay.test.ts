import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { toSignal, verify } from '../../examples/signal-relay.mjs';

describe('sample signal relay', () => {
  it('accepts only a correctly signed body', async () => {
    const body = Buffer.from('{"id":1}');
    const signature = createHmac('sha256', 's').update(body).digest('hex');
    expect(await verify('s', signature, body)).toBe(true);
    expect(await verify('other', signature, body)).toBe(false);
    expect(await verify('s', signature, Buffer.from('{"id":2}'))).toBe(false);
    expect(await verify('s', undefined, body)).toBe(false);
  });

  it('forwards a first name and masks addresses and numbers', () => {
    const signal = toSignal({
      requester_name: 'Maya Chen',
      subject: 'Charged twice $49',
      description: 'Reach me at maya@example.com or +34 600 123 456.',
      phone: '600123456',
    });
    expect(signal).toEqual({
      type: 'ticket.created',
      source: 'helpdesk',
      subject: 'Maya',
      title: 'Charged twice $49',
      body: 'Reach me at [email] or [number].',
    });
  });
});
