import { createHmac } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { accept, decide, verify } from '../../examples/webhook-receiver.mjs';

describe('sample webhook receiver', () => {
  const body = '{"a":1}';
  const header = (t: number) => `t=${t},v1=${createHmac('sha256', 's').update(`${t}.${body}`).digest('hex')}`;

  it('accepts only a fresh, correctly signed request', async () => {
    expect(await verify('s', header(1000), body, 1100)).toBe(true);
    expect(await verify('other', header(1000), body, 1100)).toBe(false);
    expect(await verify('s', header(1000), `${body} `, 1100)).toBe(false);
    expect(await verify('s', header(1000), body, 2000)).toBe(false);
    expect(await verify('s', undefined, body, 1000)).toBe(false);
  });

  it('takes each approval once, whatever the unsigned headers say', () => {
    const sent = JSON.stringify({ approval_id: 'apr-1', action: { type: 'refund' } });
    expect(accept(sent)).toEqual({ id: 'apr-1', action: { type: 'refund' } });
    expect(accept(sent)).toBeNull();
  });

  it('leaves anything unclear to a person', () => {
    const action = { source: 'agent', type: 'refund', currency: 'USD', amount_cents: 4900 };
    expect(decide(action)).toBe('automatic');
    for (const change of [{ source: 'policy' }, { currency: 'EUR' }, { amount_cents: null }, { amount_cents: 99_999 }])
      expect(decide({ ...action, ...change })).toBe('manual');
  });
});
