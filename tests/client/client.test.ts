import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, post } from '../../src/client/api';
import { FailureNotice } from '../../src/client/components/FailureNotice';
import { ImprovementCard } from '../../src/client/components/ImprovementCard';
import { Markdown, ToastProvider } from '../../src/client/components/ui';
import {
  decisionMessage,
  formatAmount,
  formatRelative,
  formatTokens,
  formatUsd,
  initials,
  scheduleHint,
  shortId,
  type DecisionResponse,
} from '../../src/client/utils';

afterEach(() => vi.unstubAllGlobals());

describe('formatting', () => {
  it('shows money in its own currency', () => {
    expect(formatAmount(4900, 'USD')).toBe('$49');
    expect(formatAmount(4950, 'EUR')).toBe('€49.50');
    expect(formatAmount(4900, null)).toBe('49 (currency not known)');
    expect(formatAmount(null, 'USD')).toBe('');
  });

  it('formats the rest', () => {
    const now = Date.parse('2026-01-02T00:00:00Z');
    expect(formatRelative('2026-01-01T23:00:00Z', now)).toBe('1h ago');
    expect(formatRelative('2026-01-02T00:05:00Z', now)).toBe('in 5m');
    expect(formatRelative('nonsense', now)).toBe('—');
    expect([formatUsd(0), formatUsd(0.001), formatUsd(2)]).toEqual(['$0', '$0.0010', '$2.00']);
    expect(formatTokens(1500)).toBe('1.5k');
    expect(initials('maya chen smith')).toBe('MC');
    expect(shortId('run-0123456789')).toBe('01234567');
    expect(scheduleHint('nobody')).toBe('Optional context for this run.');
  });

  it('says honestly what an approval did', () => {
    const message = (status: string) => decisionMessage({ approval: { status } } as DecisionResponse);
    expect(message('rejected')).toBe('Rejected.');
    expect(message('approved')).toContain('does not carry out');
  });
});

describe('API client', () => {
  const respond = (body: string, status = 200) => {
    const fetchMock = vi.fn(async (_path: string, _init?: RequestInit) => new Response(body, { status }));
    vi.stubGlobal('fetch', fetchMock);
    return fetchMock;
  };

  it('sends JSON and reads it back', async () => {
    const fetchMock = respond('{"ok":true}');
    expect(await post('/api/thing', { a: 1 })).toEqual({ ok: true });
    const init = fetchMock.mock.calls[0]![1]!;
    expect(init.body).toBe('{"a":1}');
    expect((init.headers as Headers).get('content-type')).toBe('application/json');
  });

  it('turns failures into readable errors and reports an expired session', async () => {
    const dispatchEvent = vi.fn();
    vi.stubGlobal('window', { dispatchEvent });
    respond('{"error":"Sign in to continue.","code":"UNAUTHENTICATED"}', 401);
    await expect(api('/api/runs')).rejects.toMatchObject({ message: 'Sign in to continue.', status: 401 });
    expect(dispatchEvent).toHaveBeenCalledTimes(1);

    respond('<html>', 502);
    await expect(api('/api/runs')).rejects.toThrow('Request failed (502).');

    vi.stubGlobal('fetch', () => Promise.reject(new Error('offline')));
    await expect(api('/api/runs')).rejects.toBeInstanceOf(ApiError);
  });
});

describe('FailureNotice', () => {
  it('explains a provider failure, links to Settings, and says it will not retry automatically', () => {
    const html = renderToStaticMarkup(
      createElement(FailureNotice, {
        error:
          'Provider returned 400: {"type":"error","error":{"type":"MissingSessionID","message":"Request is missing x-opencode-session."}}',
      }),
    );
    expect(html).toContain('OpenCode session header');
    expect(html).toContain('Settings → Model provider');
    expect(html).toContain('href="/settings"');
    expect(html).toContain('do not retry this run automatically');
    expect(html).not.toContain('MissingSessionID');
    expect(html).not.toContain('{&quot;');
  });
});

describe('ImprovementCard', () => {
  it('shows the feedback, the suggested guidance, and apply controls', () => {
    const html = renderToStaticMarkup(
      createElement(
        ToastProvider,
        null,
        createElement(ImprovementCard, {
          improvement: {
            id: 'fbr-1',
            agent_id: 'support-reply',
            department_id: 'support',
            status: 'pending',
            previous_instructions: '',
            proposed_instructions: 'Keep replies under 80 words.',
            summary: 'Require concise replies.',
            feedback: [
              {
                id: 'eval-1',
                run_id: 'run-1',
                score: 2,
                verdict: 'needs_work',
                note: 'Keep replies short.',
                source: 'owner',
                created_at: new Date().toISOString(),
                run_summary: 'A long reply.',
              },
            ],
            feedback_count: 1,
            first_feedback_at: new Date().toISOString(),
            last_feedback_at: new Date().toISOString(),
            provider: 'simulation',
            model: 'simulation',
            tokens_in: 0,
            tokens_out: 0,
            cost_usd: 0,
            error: null,
            created_at: new Date().toISOString(),
            started_at: null,
            finished_at: null,
            decided_at: null,
            agent_name: 'First responder',
            department_name: 'Support',
          },
          onChanged: () => undefined,
        }),
      ),
    );
    expect(html).toContain('First responder');
    expect(html).toContain('Keep replies short.');
    expect(html).toContain('Keep replies under 80 words.');
    expect(html).toContain('Apply to guidance');
    expect(html).toContain('Dismiss');
    expect(html).toContain('Changes future runs only');
  });
});

describe('Markdown', () => {
  const render = (text: string) => renderToStaticMarkup(createElement(Markdown, { text }));

  it('renders headings, lists, and emphasis', () => {
    expect(render('# Title\n\n1. **One**\n2. `two`\n\n- three\n  more')).toBe(
      '<div class="md"><h1>Title</h1><ol><li><strong>One</strong></li><li><code>two</code></li></ol><ul><li>three more</li></ul></div>',
    );
  });

  it('never produces HTML or links from the text', () => {
    const html = render('<img src=x onerror=alert(1)> [click](javascript:alert(1))');
    expect(html).not.toContain('<img');
    expect(html).not.toContain('<a');
    expect(html).toContain('&lt;img');
  });
});
