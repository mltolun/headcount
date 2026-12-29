import { describe, expect, it } from 'vitest';
import { explainFailure, explainProviderFailure, failureSummary, formatFailure } from '../src/shared/failures';

describe('provider failures', () => {
  it('turns a MissingSessionID JSON response into an explanation with a fix', () => {
    const body = JSON.stringify({
      type: 'error',
      error: {
        type: 'MissingSessionID',
        message: 'Request is missing x-opencode-session and cannot be routed efficiently.',
      },
    });
    const help = explainProviderFailure(400, body);
    expect(help.summary).toContain('OpenCode session header');
    expect(help.fix).toContain('Settings → Model provider');
    expect(help.settings).toBe(true);
    expect(formatFailure(help)).not.toContain('{');
    expect(formatFailure(help)).not.toContain('MissingSessionID');
  });

  it('maps auth, limits, and temporary outages to different next steps', () => {
    expect(explainProviderFailure(401, '{"error":{"message":"bad key"}}')).toMatchObject({
      summary: 'The provider rejected the API key.',
      settings: true,
    });
    expect(explainProviderFailure(429, 'slow down')).toMatchObject({
      summary: expect.stringContaining('rate-limiting'),
      settings: false,
    });
    expect(explainProviderFailure(503, 'unavailable')).toMatchObject({
      summary: expect.stringContaining('temporary server problem'),
      settings: false,
    });
  });

  it('never shows raw JSON for an unreadable or truncated provider body', () => {
    const truncated = '{"type":"error","error":{"type":"MissingSessionID","message":"Request is missing';
    const help = explainProviderFailure(400, truncated);
    expect(help.summary).toContain('OpenCode session header');
    expect(formatFailure(help)).not.toContain('{"');
    expect(formatFailure(help)).not.toContain('"type"');
  });

  it('explains older failures stored as raw provider responses', () => {
    const raw =
      'Provider returned 400: {"type":"error","error":{"type":"MissingSessionID","message":"Request is missing x-opencode-session"}}';
    expect(explainFailure(raw)).toMatchObject({
      summary: expect.stringContaining('OpenCode session header'),
      fix: expect.stringContaining('Settings → Model provider'),
      settings: true,
    });
    expect(failureSummary(raw)).not.toContain('{');
  });

  it('points key and URL failures to Settings', () => {
    expect(explainFailure('No API key is saved. Add one in Settings.')).toMatchObject({
      summary: 'The provider needs an API key before it can run.',
      settings: true,
    });
    expect(explainFailure('The saved API key could not be decrypted. Enter it again in Settings.')).toMatchObject({
      summary: 'The saved API key could not be decrypted.',
      fix: expect.stringContaining('Settings → Model provider'),
      settings: true,
    });
    expect(explainFailure('The provider base URL must use https.')).toMatchObject({
      fix: expect.stringContaining('base URL in Settings'),
      settings: true,
    });
  });

  it('leaves an ordinary unrelated error readable', () => {
    expect(explainFailure('The run was interrupted repeatedly and has no attempts left.')).toMatchObject({
      summary: 'The run was interrupted repeatedly and has no attempts left.',
      fix: null,
      settings: false,
    });
  });
});
