import type { Agent, Department, GatedAction, Run, Settings } from '@shared/types';
import { PermanentError, errorMessage, parseJson } from './lib';
import type { DraftArtifact, SimulationResult } from './simulation';
import type { Env } from './types';

interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

interface LlmJson {
  summary?: unknown;
  output?: unknown;
  artifacts?: unknown;
  gate?: unknown;
}

export type Usage = Pick<SimulationResult, 'tokens_in' | 'tokens_out' | 'cost_usd'>;

const MAX_ARTIFACTS = 4;
/** Reasoning models spend part of this on thinking before they answer. */
export const MAX_TOKENS = 4096;

function buildMessages(
  agent: Agent,
  dept: Department,
  orgName: string,
  companyNotes: string,
  input: string,
  signalLines: string[],
): ChatMessage[] {
  const gate = dept.gate_action;
  const system = [
    `You are "${agent.name}", a single-job AI agent in the ${dept.name} department of ${orgName}, a small company run by one person.`,
    `Your one job: ${agent.job}.`,
    `Your standing instructions:\n${agent.instructions}`,
    `Owner approval policy for ${dept.name}: ${dept.gate_description}`,
    gate
      ? `If this run produces a "${gate}" action (it must be approved by the owner before anything happens), set "gate" to {"type":"${gate}","title":"short imperative title","description":"one or two sentences with the specifics","amount_cents": the amount times 100 as a positive integer, or null, "currency": its ISO 4217 code such as USD or EUR, or null}. Otherwise set "gate" to null. Never claim the gated action has already happened.`
      : 'This department is read-only. Always set "gate" to null. Never claim to have changed, sent, published, or contacted anything.',
    'Return ONLY valid JSON with this exact shape:',
    '{"summary":"one sentence for the activity feed","output":"short markdown wrap-up of what you did","artifacts":[{"kind":"short_snake_case","title":"short title","body":"the actual deliverable in markdown"}],"gate":null}',
    'Rules: 1–3 artifacts, each self-contained and genuinely useful. No greetings around the JSON. No markdown code fences. Do not invent customer names, quotes, or numbers not present in the input or context; if data is missing, say what you would need.',
    'You can open no system, website, or file. This message is all the company information you have.',
    'You only prepare work. You cannot send, publish, pay, or change anything, so write "Drafted" or "Prepared", never "Sent" or "Refunded".',
    'Money: copy amounts, currencies, and percentages exactly as written. Do not add them up or convert them. If someone was charged twice, the refund is one charge, not both.',
  ].join('\n\n');
  const notes = [
    companyNotes ? `\n\nThe owner’s notes about the company:\n${companyNotes}` : '',
    dept.notes ? `\n\nThe owner’s reference notes for ${dept.name}:\n${dept.notes}` : '',
  ].join('');
  const signals = signalLines.length ? `\n\nRecent workspace signals (newest first):\n${signalLines.join('\n')}` : '';
  const user = `Trigger: ${input ? 'provided input' : 'scheduled/manual run with no extra input'}\nInput:\n${input || '(none — use your standing instructions and the workspace context)'}${notes}${signals}`;
  return [
    { role: 'system', content: system },
    { role: 'user', content: user },
  ];
}

interface ModelAnswer {
  content: string;
  tokensIn?: number;
  tokensOut?: number;
  truncated: boolean;
}

function extractContent(data: unknown): ModelAnswer {
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = data as Record<string, any>;
  let content = '';
  if (d && typeof d.response === 'string') content = d.response;
  else if (d && Array.isArray(d.choices) && d.choices[0]?.message?.content)
    content = String(d.choices[0].message.content);
  else if (d && typeof d.output_text === 'string') content = d.output_text;
  else if (typeof data === 'string') content = data;
  const usage = d?.usage;
  return {
    content,
    truncated: d?.choices?.[0]?.finish_reason === 'length',
    tokensIn:
      typeof usage?.prompt_tokens === 'number'
        ? usage.prompt_tokens
        : typeof usage?.input_tokens === 'number'
          ? usage.input_tokens
          : undefined,
    tokensOut:
      typeof usage?.completion_tokens === 'number'
        ? usage.completion_tokens
        : typeof usage?.output_tokens === 'number'
          ? usage.output_tokens
          : undefined,
  };
}

/** Some models put raw line breaks inside JSON strings, which JSON.parse rejects. */
function escapeLineBreaks(json: string): string {
  return json.replace(/"(?:[^"\\]|\\.)*"/gs, (s) => s.replace(/\r?\n/g, '\\n').replace(/\t/g, '\\t'));
}

function parseModelPayload(
  raw: string,
  dept: Department,
): { summary: string; output: string; artifacts: DraftArtifact[]; gate: GatedAction | null; malformed?: string } {
  let text = raw.trim();
  const fenced = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text);
  if (fenced) text = fenced[1]!.trim();
  if (!text.startsWith('{')) {
    const start = text.indexOf('{');
    const end = text.lastIndexOf('}');
    if (start >= 0 && end > start) text = text.slice(start, end + 1);
  }
  const parsed = parseJson<LlmJson | null>(escapeLineBreaks(text), null);
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    const output = raw.trim() || 'The model returned an empty response.';
    return {
      summary: output.split('\n')[0]!.slice(0, 180),
      output,
      artifacts: [{ kind: 'note', title: 'Agent output', body: output }],
      gate: null,
      malformed: 'The model did not answer in the expected format.',
    };
  }

  const summary =
    String(parsed.summary || '')
      .trim()
      .slice(0, 240) || 'Completed the run.';
  const output = String(parsed.output || '').trim() || summary;
  const rawArtifacts = Array.isArray(parsed.artifacts) ? parsed.artifacts : [];
  const artifacts: DraftArtifact[] = rawArtifacts.slice(0, MAX_ARTIFACTS).map((a) => {
    const item = (a || {}) as Record<string, unknown>;
    return {
      kind:
        String(item.kind || 'note')
          .toLowerCase()
          .replace(/[^a-z0-9_]/g, '_')
          .slice(0, 40) || 'note',
      title: String(item.title || 'Output').slice(0, 160),
      body: String(item.body || item.content || '').slice(0, 12000),
      meta:
        item.meta && typeof item.meta === 'object' && !Array.isArray(item.meta)
          ? (item.meta as Record<string, unknown>)
          : {},
    };
  });
  if (!artifacts.length) artifacts.push({ kind: 'note', title: 'Agent output', body: output });

  // Only an explicit null means "no gate needed"; anything unreadable is held for the owner.
  let gate: GatedAction | null = null;
  let malformed: string | undefined;
  if (dept.gate_action && parsed.gate !== null) {
    malformed = 'The model gave an unclear answer about whether approval is needed.';
  }
  if (dept.gate_action && parsed.gate && typeof parsed.gate === 'object') {
    const g = parsed.gate as Record<string, unknown>;
    const title = String(g.title || '')
      .trim()
      .slice(0, 180);
    if (title && (g.type === undefined || g.type === dept.gate_action)) {
      malformed = undefined;
      const amt =
        typeof g.amount_cents === 'number' && Number.isFinite(g.amount_cents) ? Math.round(g.amount_cents) : null;
      gate = {
        type: dept.gate_action,
        title,
        description: String(g.description || '')
          .trim()
          .slice(0, 800),
        amount_cents: amt,
        currency: typeof g.currency === 'string' ? g.currency.trim().toUpperCase().slice(0, 3) : null,
      };
    }
  }
  return { summary, output, artifacts, gate, malformed };
}

async function callWorkersAi(
  env: Env,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<ModelAnswer> {
  if (!env.AI) throw new PermanentError('Workers AI binding is not configured on this Worker.');
  let data: unknown;
  try {
    data = await env.AI.run(model, { messages, max_tokens: maxTokens, temperature: 0.4 });
  } catch (err) {
    // 5xxx codes reject the request itself, for example an unknown or retired model.
    throw /^(AiError: )?5\d{3}:/.test(errorMessage(err)) ? new PermanentError(errorMessage(err)) : err;
  }
  return extractContent(data);
}

const DEFAULT_BASE_URL = 'https://api.openai.com/v1';

/** Why the API key may not be sent to this address, or null if it may. */
export function providerUrlError(env: Env, url: URL): string | null {
  if (url.protocol !== 'https:') return 'The provider base URL must use https.';
  const configured = (env.LLM_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim().toLowerCase())
    .filter(Boolean);
  const allowed = configured.length ? configured : [new URL(DEFAULT_BASE_URL).host];
  if (allowed.includes(url.host)) return null;
  return `The API key may not be sent to ${url.host}. Add it to the LLM_ALLOWED_HOSTS Worker variable.`;
}

async function callOpenAiCompatible(
  env: Env,
  settings: Settings,
  messages: ChatMessage[],
  maxTokens: number,
): Promise<ModelAnswer> {
  if (!env.LLM_API_KEY)
    throw new PermanentError('LLM_API_KEY is not set. Add it with `wrangler secret put LLM_API_KEY`.');
  const base = (settings.base_url || DEFAULT_BASE_URL).replace(/\/+$/, '');
  let url: URL;
  try {
    url = new URL(base.endsWith('/chat/completions') ? base : `${base}/chat/completions`);
  } catch {
    throw new PermanentError('The provider base URL is not a valid URL.');
  }
  const refused = providerUrlError(env, url);
  if (refused) throw new PermanentError(refused);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${env.LLM_API_KEY}` },
    body: JSON.stringify({ model: settings.model, messages, max_tokens: maxTokens, temperature: 0.4 }),
    // A redirect could carry the key to a host that is not allowed.
    redirect: 'manual',
    signal: AbortSignal.timeout(120_000),
  });
  if (!res.ok) {
    const body = (await res.text()).slice(0, 400);
    const message = `Provider returned ${res.status}: ${body}`;
    const retryable = res.status === 408 || res.status === 429 || res.status >= 500;
    throw retryable ? new Error(message) : new PermanentError(message);
  }
  return extractContent(await res.json());
}

/** Run one agent against Workers AI or an OpenAI-compatible endpoint. */
export async function callLlm(params: {
  env: Env;
  settings: Settings;
  agent: Agent;
  dept: Department;
  run: Pick<Run, 'id' | 'trigger' | 'trigger_ref'>;
  input: string;
  signalLines: string[];
  /** Called as soon as the provider answers, so usage is kept even when the answer cannot be used. */
  onUsage: (usage: Usage) => Promise<void>;
}): Promise<SimulationResult> {
  const { env, settings, agent, dept, input, signalLines } = params;
  const messages = buildMessages(agent, dept, settings.org_name, settings.company_notes, input, signalLines);
  const call =
    settings.provider === 'workers_ai'
      ? await callWorkersAi(env, settings.model, messages, MAX_TOKENS)
      : await callOpenAiCompatible(env, settings, messages, MAX_TOKENS);

  const estIn = call.tokensIn ?? Math.ceil(messages.reduce((s, m) => s + m.content.length, 0) / 4);
  const estOut = call.tokensOut ?? Math.ceil(call.content.length / 4);
  const usage: Usage = {
    tokens_in: estIn,
    tokens_out: estOut,
    cost_usd: (estIn * settings.price_in_usd + estOut * settings.price_out_usd) / 1_000_000,
  };
  await params.onUsage(usage);
  if (call.truncated)
    throw new PermanentError(
      `The model hit the ${MAX_TOKENS}-token limit before finishing its answer. Try a different model.`,
    );
  if (!call.content) throw new Error('The model returned no text.');
  return { ...parseModelPayload(call.content, dept), ...usage };
}
