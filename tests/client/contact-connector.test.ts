import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  CONTACT_CATEGORIES,
  CONTACT_EVENT_TYPE,
  CONTACT_MANIFEST,
  CONTACT_MAX_EVENT_BYTES,
  CONTACT_MAX_MESSAGE_CHARS,
  CONTACT_SOURCE,
  CONTACT_SUBJECT_TYPE,
  ContactInputError,
  createReplyHandler,
  signContactPayload,
  toContactEvent,
  verifyContactSignature,
} from '../../examples/contact-form-connector/connector.mjs';
import worker from '../../examples/contact-form-connector/worker.mjs';

const base = {
  id: 'msg-42',
  subject: 'Admisión',
  message: 'Hola, quisiera información.',
  category: 'admision',
  language: 'es',
  version: 3,
  url: 'https://site.example/contact/42',
  name: 'Ana Pérez',
  email: 'ana@example.test',
  phone: '+34600111222',
  ip: '203.0.113.5',
};

const approvedDecision = (now: number) => ({
  id: 'dec-1',
  decision: 'approved',
  decided_at: new Date(now - 1000).toISOString(),
  expires_at: new Date(now + 60_000).toISOString(),
  event_id: 'contact-msg-42-v3-received',
  subject: 'contact_message/msg-42',
  version: '3',
  operations: [{ id: 'op-1', name: 'email.reply', params: { text: 'Respuesta aprobada' } }],
});

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('contact-form connector', () => {
  it('maps only the allowed contact fields and drops names, emails, phones, and IPs', () => {
    const event = toContactEvent(base);
    expect(event).toEqual({
      id: 'contact-msg-42-v3-received',
      source: CONTACT_SOURCE,
      type: CONTACT_EVENT_TYPE,
      subject: `${CONTACT_SUBJECT_TYPE}/msg-42`,
      data: {
        title: 'Admisión',
        text: 'Hola, quisiera información.',
        facts: { category: 'admision' },
        language: 'es',
        version: '3',
        url: 'https://site.example/contact/42',
      },
    });
    const serialized = JSON.stringify(event);
    expect(serialized).not.toContain('Ana');
    expect(serialized).not.toContain('ana@example.test');
    expect(serialized).not.toContain('600111222');
    expect(serialized).not.toContain('203.0.113.5');
  });

  it('never forwards privacy requests and rejects over-length or invalid input', () => {
    expect(toContactEvent({ ...base, category: ' Privacidad ' })).toBeNull();
    expect(toContactEvent({ ...base, category: 'privacy' })).toBeNull();
    expect(() => toContactEvent({ ...base, category: 'other' })).toThrow(ContactInputError);
    expect(() => toContactEvent({ ...base, id: 'a/b' })).toThrow(/id must be/);
    expect(() => toContactEvent({ ...base, subject: 'x'.repeat(241) })).toThrow(/subject must be at most 240/);
    expect(() => toContactEvent({ ...base, message: 'x'.repeat(CONTACT_MAX_MESSAGE_CHARS + 1) })).toThrow(
      /message must be at most 4000/,
    );
    expect(() => toContactEvent({ ...base, url: 'http://site.example' })).toThrow(/https/);
    expect(ContactInputError.name).toBe('ContactInputError');
    expect(CONTACT_MAX_MESSAGE_CHARS).toBe(4000);
    expect(CONTACT_MAX_EVENT_BYTES).toBe(16_000);
    expect([...CONTACT_CATEGORIES]).toEqual(['admision', 'correccion', 'reclamo', 'colaboracion', 'otro']);
  });

  it('uses a 12-hour reply expiry, under the provider idempotency window', () => {
    expect(CONTACT_MANIFEST.operations[0]?.name).toBe('email.reply');
    expect(CONTACT_MANIFEST.operations[0]?.expires_after_hours).toBeLessThan(24);
    expect(CONTACT_MANIFEST.events[0]?.type).toBe(CONTACT_EVENT_TYPE);
  });

  it('verifies signed contact webhooks and rejects tampered or stale requests', async () => {
    const body = JSON.stringify(base);
    const now = 1_800_000_000_000;
    const signed = await signContactPayload('form-secret-0123456789', body, Math.floor(now / 1000));
    await expect(verifyContactSignature('form-secret-0123456789', { ...signed, body, now: now + 1000 })).resolves.toBe(
      true,
    );
    const tampered = signed.signature.slice(0, -1) + (signed.signature.endsWith('0') ? '1' : '0');
    await expect(
      verifyContactSignature('form-secret-0123456789', { timestamp: signed.timestamp, signature: tampered, body, now }),
    ).resolves.toBe(false);
    await expect(verifyContactSignature('wrong-secret-0123456789', { ...signed, body, now })).resolves.toBe(false);
    await expect(
      verifyContactSignature('form-secret-0123456789', { ...signed, body, now: now + 6 * 60_000 }),
    ).resolves.toBe(false);
  });

  it('delivers an approved reply to the customer reply endpoint and handles stale, expired, and failed outcomes', async () => {
    const now = 1_800_000_000_000;
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return json({ url: 'https://site.example/messages/42' });
    });
    const handler = createReplyHandler({
      url: 'https://site.example/reply',
      secret: 'reply-secret-0123456789',
      fetch: fetchMock as unknown as typeof fetch,
      now: () => now,
    });
    const decision = approvedDecision(now);
    const result = await handler(decision, decision.operations[0]);
    expect(result).toEqual({ status: 'done', detail: 'Reply delivered.', url: 'https://site.example/messages/42' });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://site.example/reply');
    const body = String(calls[0]!.init.body);
    expect(JSON.parse(body)).toEqual({
      operation_id: 'op-1',
      subject: 'contact_message/msg-42',
      version: '3',
      text: 'Respuesta aprobada',
    });
    expect(
      await verifyContactSignature('reply-secret-0123456789', {
        timestamp: String(
          calls[0]!.init.headers && (calls[0]!.init.headers as Record<string, string>)['x-contact-timestamp'],
        ),
        signature: (calls[0]!.init.headers as Record<string, string>)['x-contact-signature'] ?? null,
        body,
        now,
      }),
    ).toBe(true);

    const noFetch = createReplyHandler({
      url: 'https://site.example/reply',
      secret: 'reply-secret-0123456789',
      fetch: (async () => {
        throw new Error('should not be called');
      }) as unknown as typeof fetch,
      now: () => now,
    });
    await expect(
      noFetch({ ...decision, expires_at: new Date(now - 1).toISOString() }, decision.operations[0]),
    ).resolves.toMatchObject({ status: 'expired' });
    await expect(noFetch(decision, { ...decision.operations[0], name: 'refund' })).resolves.toMatchObject({
      status: 'unsupported',
    });
    await expect(
      noFetch(decision, { ...decision.operations[0], params: { text: 'ok', extra: true } }),
    ).resolves.toMatchObject({ status: 'failed', retryable: false });

    const stale = createReplyHandler({
      url: 'https://site.example/reply',
      secret: 'reply-secret-0123456789',
      fetch: (async () => new Response('', { status: 409 })) as unknown as typeof fetch,
      now: () => now,
    });
    await expect(stale(decision, decision.operations[0])).resolves.toMatchObject({ status: 'stale' });
    const retryable = createReplyHandler({
      url: 'https://site.example/reply',
      secret: 'reply-secret-0123456789',
      fetch: (async () => new Response('', { status: 503 })) as unknown as typeof fetch,
      now: () => now,
    });
    await expect(retryable(decision, decision.operations[0])).rejects.toThrow(/unavailable/);
  });

  it('accepts a signed form request in the Worker and forwards a minimal CloudEvent', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(url), init: init ?? {} });
      return json({ duplicate: false }, 202);
    });
    vi.stubGlobal('fetch', fetchMock);
    const env = {
      HEADCOUNT_URL: 'https://headcount.example',
      HEADCOUNT_TOKEN: 'hcs_test',
      FORM_WEBHOOK_SECRET: 'form-secret-0123456789',
    };
    const body = JSON.stringify(base);
    const signed = await signContactPayload(env.FORM_WEBHOOK_SECRET, body);
    const response = await worker.fetch(
      new Request('https://connector.example/contact', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-contact-timestamp': signed.timestamp,
          'x-contact-signature': signed.signature,
        },
        body,
      }),
      env,
    );
    expect(response.status).toBe(202);
    await expect(response.json()).resolves.toEqual({ ok: true, duplicate: false });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe('https://headcount.example/api/connect/v1/events');
    expect(calls[0]!.init.headers).toMatchObject({ authorization: 'Bearer hcs_test' });
    const event = JSON.parse(String(calls[0]!.init.body));
    expect(event.id).toBe('contact-msg-42-v3-received');
    expect(JSON.stringify(event)).not.toContain('ana@example.test');

    const privacyBody = JSON.stringify({ ...base, category: 'privacidad' });
    const privacySigned = await signContactPayload(env.FORM_WEBHOOK_SECRET, privacyBody);
    const privacy = await worker.fetch(
      new Request('https://connector.example/contact', {
        method: 'POST',
        headers: {
          'x-contact-timestamp': privacySigned.timestamp,
          'x-contact-signature': privacySigned.signature,
        },
        body: privacyBody,
      }),
      env,
    );
    expect(privacy.status).toBe(202);
    await expect(privacy.json()).resolves.toEqual({ ok: true, skipped: 'privacy' });
    expect(calls).toHaveLength(1);

    const unsigned = await worker.fetch(
      new Request('https://connector.example/contact', { method: 'POST', body }),
      env,
    );
    expect(unsigned.status).toBe(401);
  });

  it('polls decisions on schedule and reports the delivery result to Headcount', async () => {
    const calls: { url: string; init: RequestInit }[] = [];
    const now = Date.now();
    const fetchMock = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
      const target = String(url);
      calls.push({ url: target, init: init ?? {} });
      if (target === 'https://headcount.example/api/connect/v1/decisions') {
        return json({ decisions: [approvedDecision(now)] });
      }
      if (target === 'https://site.example/reply') return json({ url: 'https://site.example/messages/42' });
      if (target === 'https://headcount.example/api/connect/v1/results')
        return json({ ok: true, recorded_at: new Date().toISOString() });
      throw new Error(`Unexpected URL ${target}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    await worker.scheduled(
      {},
      {
        HEADCOUNT_URL: 'https://headcount.example',
        HEADCOUNT_TOKEN: 'hcs_test',
        REPLY_WEBHOOK_URL: 'https://site.example/reply',
        REPLY_WEBHOOK_SECRET: 'reply-secret-0123456789',
      },
    );
    expect(calls.map((c) => c.url)).toEqual([
      'https://headcount.example/api/connect/v1/decisions',
      'https://site.example/reply',
      'https://headcount.example/api/connect/v1/results',
    ]);
    expect(JSON.parse(String(calls[2]!.init.body))).toEqual({
      operation_id: 'op-1',
      status: 'done',
      detail: 'Reply delivered.',
      url: 'https://site.example/messages/42',
    });
  });
});
