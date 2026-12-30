import { describe, expect, it, vi } from 'vitest';
// @ts-expect-error - plain dependency-free .mjs example files
import { checkApprovals } from '../../examples/connect-adapters/approval-notifier.mjs';
// @ts-expect-error - plain dependency-free .mjs example files
import { getProfile, PROFILES } from '../../examples/connect-adapters/profiles.mjs';
// @ts-expect-error - plain dependency-free .mjs example files
import { createAdapter } from '../../examples/connect-adapters/server.mjs';

describe('Connect reference adapters', () => {
  it('declares valid manifests for every integration profile', () => {
    for (const key of ['email-helpdesk', 'content-publishing', 'crm', 'finance']) {
      const profile = getProfile(key);
      expect(profile.manifest.product).toBeTruthy();
      expect(profile.manifest.events.length).toBeGreaterThan(0);
      expect(profile.manifest.operations.length).toBeGreaterThan(0);
      for (const operation of profile.manifest.operations) {
        expect(operation.name).toMatch(/^[a-z][a-z0-9_.]*$/);
        expect(operation.params.type).toBe('object');
      }
    }
    expect(() => getProfile('missing')).toThrow('Unknown adapter profile');
  });

  it('maps inbound support, CRM, and finance payloads into Connect events', () => {
    const adapter = createAdapter({ profile: PROFILES['email-helpdesk'], env: {} });
    const mapped = adapter.normalizeInbound({
      id: 42,
      message: 'My order did not arrive',
      subject: 'Where is my order?',
      from: 'maya@example.com',
      customer: { summary: 'Pro customer', facts: { plan: 'Pro' }, recent: ['Earlier email'] },
    });
    expect(mapped.event).toMatchObject({
      type: 'org.example.helpdesk.message.received',
      subject: 'message/42',
    });
    expect(mapped.event.source).toContain('urn:headcount-adapter:');
    expect(mapped.context).toMatchObject({ summary: 'Pro customer', facts: { plan: 'Pro' } });

    const crm = createAdapter({ profile: PROFILES.crm, env: {} });
    expect(
      crm.normalizeInbound({ id: 7, lead: { name: 'Sam', company: 'Acme', notes: 'Asked for pricing' } })!.event
        .subject,
    ).toBe('lead/7');
    const finance = createAdapter({ profile: PROFILES.finance, env: {} });
    expect(
      finance.normalizeInbound({ id: 9, invoice: { number: 'INV-9', amount: 490, currency: 'USD' } })!.event.subject,
    ).toBe('invoice/9');
    expect(adapter.normalizeInbound({})).toBeNull();
    expect(createAdapter({ profile: PROFILES['content-publishing'], env: {} }).normalizeInbound({})).toBeNull();
  });

  it('executes approved operations idempotently and reports provider failures', async () => {
    const profile = PROFILES['email-helpdesk'];
    const ok = vi.fn(
      async (_url?: unknown, _init?: RequestInit) =>
        new Response(JSON.stringify({ url: 'https://tool.example/sent/1' }), { status: 200 }),
    );
    const sent = await profile.executeOperation(
      { subject: 'message/42' },
      { id: 'op-1', name: 'email.reply', params: { text: 'Here is the answer.' } },
      { EMAIL_SEND_URL: 'https://tool.example/send' },
      ok,
    );
    expect(sent).toMatchObject({ status: 'done', url: 'https://tool.example/sent/1' });
    expect(JSON.parse(String(ok.mock.calls[0]![1]!.body))).toMatchObject({
      operationId: 'op-1',
      record: 'message/42',
      text: 'Here is the answer.',
    });

    const serverError = await profile.executeOperation(
      { subject: 'message/42' },
      { id: 'op-2', name: 'email.reply', params: { text: 'x' } },
      { EMAIL_SEND_URL: 'https://tool.example/send' },
      async () => new Response('down', { status: 503 }),
    );
    expect(serverError).toMatchObject({ status: 'failed', retryable: true });
    const clientError = await profile.executeOperation(
      { subject: 'message/42' },
      { id: 'op-3', name: 'email.reply', params: { text: 'x' } },
      { EMAIL_SEND_URL: 'https://tool.example/send' },
      async () => new Response('bad', { status: 400 }),
    );
    expect(clientError).toMatchObject({ status: 'failed', retryable: false });
    expect(
      await profile.executeOperation(
        { subject: 'message/42' },
        { id: 'op-4', name: 'other.action', params: {} },
        {},
        ok,
      ),
    ).toEqual({ status: 'unsupported', detail: 'This adapter only sends email.reply.' });
    await expect(
      profile.executeOperation(
        { subject: 'message/42' },
        { id: 'op-5', name: 'email.reply', params: { text: 'x' } },
        {},
        ok,
      ),
    ).rejects.toThrow('outbound webhook URL');
  });

  it('notifies only when approvals are waiting and never decides for the owner', async () => {
    const calls: { url: string; init?: RequestInit }[] = [];
    const fetchImpl = vi.fn(async (url: string, init?: RequestInit) => {
      calls.push({ url, init });
      if (url.endsWith('/api/auth/login'))
        return new Response(JSON.stringify({ ok: true }), {
          status: 200,
          headers: { 'set-cookie': 'hc_session=abc; Path=/' },
        });
      if (url.includes('/api/approvals'))
        return new Response(
          JSON.stringify({
            total: 1,
            items: [{ title: 'Refund $49', agent_name: 'First responder', department_name: 'Support' }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      return new Response('ok', { status: 200 });
    });
    const result = await checkApprovals({
      url: 'https://headcount.example/',
      passcode: 'secret',
      notifyUrl: 'https://hooks.example/notify',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({ notified: true, pending: 1 });
    expect(calls[1]!.init?.headers).toMatchObject({ cookie: 'hc_session=abc' });
    expect(JSON.parse(String(calls[2]!.init?.body)).text).toContain('Refund $49');

    const quiet = vi.fn(async (url: string) => {
      if (url.endsWith('/api/auth/login'))
        return new Response('{}', { status: 200, headers: { 'set-cookie': 'hc_session=abc' } });
      return new Response(JSON.stringify({ total: 0, items: [] }), { status: 200 });
    });
    expect(
      await checkApprovals({
        url: 'https://headcount.example',
        passcode: 'secret',
        notifyUrl: 'https://hooks.example/notify',
        fetchImpl: quiet as unknown as typeof fetch,
      }),
    ).toEqual({ notified: false, pending: 0 });
  });
});
