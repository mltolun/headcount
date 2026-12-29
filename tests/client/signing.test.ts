import { describe, expect, it } from 'vitest';
import { hmacSha256, signHmac, verifyHmac } from '@shared/signing';

describe('shared webhook signing', () => {
  it('produces stable hex and base64 signatures and verifies them in constant time', async () => {
    expect(Buffer.from(await hmacSha256('secret', 'message')).toString('hex')).toBe(
      '8b5f48702995c1598c573db1e21866a9b825d4a794d169d7060a03605796360b',
    );
    const hex = await signHmac('secret', 'message', 'hex');
    const base64 = await signHmac('secret', 'message', 'base64');
    expect(hex).toBe('8b5f48702995c1598c573db1e21866a9b825d4a794d169d7060a03605796360b');
    expect(base64).toBe('i19IcCmVwVmMVz2x4hhmqbgl1KeU0WnXBgoDYFeWNgs=');
    expect(await verifyHmac('secret', 'message', hex, 'hex')).toBe(true);
    expect(await verifyHmac('secret', 'message', base64, 'base64')).toBe(true);
    expect(await verifyHmac('secret', 'message', hex.toUpperCase(), 'hex')).toBe(true);
    expect(await verifyHmac('secret', 'message', hex, 'base64')).toBe(false);
    expect(await verifyHmac('other', 'message', hex, 'hex')).toBe(false);
    expect(await verifyHmac('secret', 'message changed', hex, 'hex')).toBe(false);
    expect(await verifyHmac('secret', 'message', 'not-base64!', 'base64')).toBe(false);
    expect(await verifyHmac('', 'message', hex, 'hex')).toBe(false);
  });
});
