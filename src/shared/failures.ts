/** A failure as an explanation the owner can act on, rather than raw provider output. */
export interface FailureExplanation {
  summary: string;
  fix: string | null;
  /** Whether the fix lives in Settings → Model provider. */
  settings: boolean;
}

function clean(value: string): string {
  return value.replace(/\s+/g, ' ').replace(/[“”"]/g, '').trim().slice(0, 240);
}

function providerDetail(body: string): { message: string; type: string } {
  const text = body.trim();
  if (!text) return { message: '', type: '' };
  try {
    const parsed = JSON.parse(text) as Record<string, unknown>;
    const error = parsed.error;
    if (typeof error === 'string') return { message: clean(error), type: '' };
    if (error && typeof error === 'object') {
      const inner = error as Record<string, unknown>;
      return {
        message: typeof inner.message === 'string' ? clean(inner.message) : '',
        type: typeof inner.type === 'string' ? clean(inner.type) : '',
      };
    }
    return {
      message: typeof parsed.message === 'string' ? clean(parsed.message) : '',
      type: typeof parsed.type === 'string' ? clean(parsed.type) : '',
    };
  } catch {
    // The body may be truncated JSON or HTML. Pull out a message/type if present, but never show raw JSON.
    const field = (name: string) => {
      const matches = [...text.matchAll(new RegExp(`"${name}"\\s*:\\s*"((?:\\\\.|[^"\\\\])*)"?`, 'g'))];
      const raw = matches.at(-1)?.[1];
      if (!raw) return '';
      try {
        return clean(JSON.parse(`"${raw}"`) as string);
      } catch {
        return clean(raw);
      }
    };
    const message = field('message');
    const type = field('type');
    if (message || type) return { message, type };
    if (text.startsWith('{') || text.startsWith('[') || text.startsWith('<')) return { message: '', type: '' };
    return { message: clean(text), type: '' };
  }
}

/** Map an HTTP failure from an OpenAI-compatible endpoint to a clear explanation and fix. */
export function explainProviderFailure(status: number, body: string): FailureExplanation {
  const { message, type } = providerDetail(body);
  const lower = `${type} ${message}`.toLowerCase();
  if (type === 'MissingSessionID' || lower.includes('x-opencode-session') || lower.includes('missing session')) {
    return {
      summary: 'The provider could not route the request because it was missing an OpenCode session header.',
      fix: 'Check that the base URL in Settings → Model provider points to the OpenCode Go endpoint, then run again.',
      settings: true,
    };
  }
  if (status === 401 || status === 403) {
    return {
      summary: 'The provider rejected the API key.',
      fix: 'Check or replace the API key in Settings → Model provider, then run again.',
      settings: true,
    };
  }
  if (status === 404) {
    return {
      summary: message
        ? `The provider could not find that model or endpoint: ${message}.`
        : 'The provider could not find that model or endpoint.',
      fix: 'Check the model name and base URL in Settings → Model provider.',
      settings: true,
    };
  }
  if (status === 402) {
    return {
      summary: 'The provider account is out of credit or has reached its plan limit.',
      fix: 'Check billing and limits with your provider, or raise the budget in Settings.',
      settings: true,
    };
  }
  if (status === 429) {
    return {
      summary: 'The provider is busy, rate-limiting requests, or at its account limit.',
      fix: 'Wait a moment and run again. Check your provider plan limits if it keeps happening.',
      settings: false,
    };
  }
  if (status === 408) {
    return {
      summary: 'The provider timed out before answering.',
      fix: 'Run again in a moment.',
      settings: false,
    };
  }
  if (status >= 500) {
    return {
      summary: `The provider had a temporary server problem (${status}).`,
      fix: 'Run again in a moment. If it keeps happening, check the provider status page.',
      settings: false,
    };
  }
  if (status === 400) {
    return {
      summary: message ? `The provider rejected the request: ${message}.` : 'The provider rejected the request.',
      fix: 'Check the model name, base URL, and API key in Settings → Model provider.',
      settings: true,
    };
  }
  return {
    summary: message
      ? `The provider rejected the request (${status}): ${message}.`
      : `The provider returned an unexpected error (${status}).`,
    fix: 'Check the model name, base URL, and API key in Settings → Model provider.',
    settings: true,
  };
}

/** The stored form of a provider failure: explanation and next step without raw JSON. */
export function formatFailure(explanation: FailureExplanation): string {
  return explanation.fix ? `${explanation.summary} ${explanation.fix}` : explanation.summary;
}

/** Explain a stored run error, including older runs that saved the provider's raw JSON response. */
export function explainFailure(raw: string | null | undefined): FailureExplanation | null {
  const text = (raw ?? '').trim();
  if (!text) return null;
  const legacy = /^Provider returned (\d{3}):\s*([\s\S]*)$/i.exec(text);
  if (legacy) return explainProviderFailure(Number(legacy[1]), legacy[2] ?? '');
  if (/no api key is saved/i.test(text)) {
    return {
      summary: 'The provider needs an API key before it can run.',
      fix: 'Add or replace the API key in Settings → Model provider, then run again.',
      settings: true,
    };
  }
  if (/saved api key could not be decrypted/i.test(text)) {
    return {
      summary: 'The saved API key could not be decrypted.',
      fix: 'Enter the API key again in Settings → Model provider, then run again.',
      settings: true,
    };
  }
  if (/workers ai binding is not configured/i.test(text)) {
    return {
      summary: 'Workers AI is not enabled on this deployment.',
      fix: 'Add the Workers AI binding in wrangler.jsonc and redeploy, or choose another provider in Settings.',
      settings: true,
    };
  }
  if (/provider base url/i.test(text)) {
    return {
      summary: clean(text.replace(/\.$/, '')),
      fix: 'Update the base URL in Settings → Model provider, then run again.',
      settings: true,
    };
  }
  if (/model hit the \d+-token limit/i.test(text)) {
    return {
      summary: clean(text),
      fix: 'Try again or choose a model with a larger output limit in Settings → Model provider.',
      settings: true,
    };
  }
  return { summary: clean(text), fix: null, settings: /settings/i.test(text) };
}

/** One readable line for run tables. */
export function failureSummary(raw: string | null | undefined): string {
  return explainFailure(raw)?.summary ?? '';
}
