import { describe, expect, it, vi } from 'vitest';
import { HeadcountConnectClient, HeadcountConnectError } from '../../sdk/headcount-connect/index.mjs';

type Call = { url: string; init: RequestInit };

function server(responses: Response[]) {
  const calls: Call[] = [];
  const fetch = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(url), init: init ?? {} });
    const next = responses.shift();
    if (!next) throw new Error('No response queued');
    return next;
  });
  return { calls, fetch };
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...(status === 429 ? { 'retry-after': '1' } : {}) },
  });

describe('connect client', () => {
  it('sends a CloudEvent with the product token and retries a temporary refusal', async () => {
    const { calls, fetch } = server([json({ error: 'Busy' }, 503), json({ duplicate: false }, 202)]);
    const sleep = vi.fn(async () => undefined);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example/',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
      sleep,
    });
    await expect(
      client.sendEvent({
        id: 'contact-1',
        source: 'urn:product:site',
        type: 'org.example.contact',
        subject: 'message/1',
        data: { title: 'Hello' },
      }),
    ).resolves.toEqual({ duplicate: false });
    expect(calls).toHaveLength(2);
    expect(calls[0]!.url).toBe('https://headcount.example/api/connect/v1/events');
    expect(calls[0]!.init.method).toBe('POST');
    expect(calls[0]!.init.headers).toMatchObject({
      authorization: 'Bearer hcs_abc',
      'content-type': 'application/cloudevents+json',
    });
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      specversion: '1.0',
      id: 'contact-1',
      subject: 'message/1',
    });
    expect(sleep).toHaveBeenCalledTimes(1);
  });

  it('reports a readable error without retrying a permanent refusal', async () => {
    const { calls, fetch } = server([json({ error: 'That event is not in the manifest.' }, 400)]);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
    });
    await expect(
      client.sendEvent({
        id: 'contact-1',
        source: 'urn:product:site',
        type: 'org.example.contact',
        subject: 'message/1',
        data: { title: 'Hello' },
      }),
    ).rejects.toMatchObject({
      name: 'HeadcountConnectError',
      message: 'That event is not in the manifest.',
      status: 400,
    });
    expect(calls).toHaveLength(1);
    await expect(client.sendEvent({ id: '', source: 's', type: 't', subject: 'm/1', data: {} })).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(calls).toHaveLength(1);
  });

  it('registers a manifest and erases a subject by type and id', async () => {
    const { calls, fetch } = server([json({ product: 'site' }), json({ erased: true })]);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
    });
    await expect(client.putManifest({ product: 'site', events: [], operations: [] })).resolves.toEqual({
      product: 'site',
    });
    await expect(client.deleteSubject('contact_message', 42)).resolves.toEqual({ erased: true });
    expect(calls[0]!.init.method).toBe('PUT');
    expect(calls[0]!.url).toBe('https://headcount.example/api/connect/v1/manifest');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ product: 'site', events: [], operations: [] });
    expect(calls[1]!.init.method).toBe('DELETE');
    expect(calls[1]!.url).toBe('https://headcount.example/api/connect/v1/subjects/contact_message/42');
  });

  it('saves subject context and validates its input', async () => {
    const { calls, fetch } = server([json({ stored: true, expires_at: '2026-12-31T11:20:00Z' })]);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
    });
    const snapshot = { summary: 'Pro plan', facts: { seats: 3 }, recent: ['Opened export'], ttl_seconds: 3600 };
    await expect(client.putContext('message', 'a b/1', snapshot)).resolves.toEqual({
      stored: true,
      expires_at: '2026-12-31T11:20:00Z',
    });
    expect(calls[0]!.url).toBe('https://headcount.example/api/connect/v1/subjects/message/a%20b%2F1/context');
    expect(calls[0]!.init.method).toBe('PUT');
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual(snapshot);
    await expect(client.putContext('', 1, snapshot)).rejects.toBeInstanceOf(TypeError);
    await expect(client.putContext('message', '', snapshot)).rejects.toBeInstanceOf(TypeError);
    await expect(client.putContext('message', 1, null as unknown as Record<string, unknown>)).rejects.toBeInstanceOf(
      TypeError,
    );
    expect(calls).toHaveLength(1);
  });

  it('processes decisions, reports failures as retryable, and acknowledges no-action outcomes', async () => {
    const { calls, fetch } = server([
      json({
        decisions: [
          {
            id: 'dec-1',
            decision: 'approved',
            decided_at: '2026-12-28T11:20:00Z',
            expires_at: '2026-12-31T11:20:00Z',
            event_id: 'contact-1',
            subject: 'message/1',
            version: '1',
            operations: [
              { id: 'op-1', name: 'email.reply', params: { text: 'Approved reply' } },
              { id: 'op-2', name: 'email.reply', params: { text: 'Will fail' } },
            ],
          },
          {
            id: 'dec-2',
            decision: 'failed',
            decided_at: '2026-12-28T11:25:00Z',
            expires_at: '2026-12-31T11:25:00Z',
            event_id: 'contact-2',
            subject: 'message/2',
            version: '1',
            reason: 'The model provider was unavailable.',
            operations: [{ id: 'op-3', name: 'none', params: {} }],
          },
        ],
      }),
      json({ ok: true, recorded_at: '2026-12-28T11:30:00Z' }),
      json({ ok: true, recorded_at: '2026-12-28T11:30:01Z' }),
      json({ ok: true, recorded_at: '2026-12-28T11:30:02Z' }),
    ]);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
    });
    const seen: string[] = [];
    const handled = await client.processDecisions({
      onOperation: async (decision, operation) => {
        seen.push(decision.subject);
        if (operation.id === 'op-2') throw new Error('Mailbox unavailable');
        return { status: 'done', url: 'https://site.example/messages/1' };
      },
      onNoAction: (decision) => {
        seen.push(`${decision.decision}:${decision.subject}`);
      },
    });
    expect(handled).toEqual({ decisions: 2, operations: 3 });
    expect(seen).toEqual(['message/1', 'message/1', 'failed:message/2']);
    expect(calls.map((c) => c.url)).toEqual([
      'https://headcount.example/api/connect/v1/decisions',
      'https://headcount.example/api/connect/v1/results',
      'https://headcount.example/api/connect/v1/results',
      'https://headcount.example/api/connect/v1/results',
    ]);
    expect(calls.slice(1).map((c) => JSON.parse(String(c.init.body)))).toEqual([
      { operation_id: 'op-1', status: 'done', url: 'https://site.example/messages/1' },
      { operation_id: 'op-2', status: 'failed', retryable: true, detail: 'Mailbox unavailable' },
      { operation_id: 'op-3', status: 'done', detail: 'Recorded failed: no action to carry out.' },
    ]);
  });

  it('refuses to process proposed operations without a handler', async () => {
    const { fetch } = server([
      json({
        decisions: [
          {
            id: 'dec-1',
            decision: 'approved',
            operations: [{ id: 'op-1', name: 'email.reply', params: {} }],
          },
        ],
      }),
    ]);
    const client = new HeadcountConnectClient({
      url: 'https://headcount.example',
      token: 'hcs_abc',
      fetch: fetch as typeof globalThis.fetch,
    });
    await expect(client.processDecisions({})).rejects.toBeInstanceOf(TypeError);
    expect(new HeadcountConnectError('x', { status: 400 }).status).toBe(400);
  });
});
