import { AGENT_PROFILES } from '@shared/agents';
import { formatMoney, resolveCurrency } from '@shared/money';
import type { Agent, Department, GatedAction } from '@shared/types';
import type { SimulationResult } from './simulation';

const SCREEN_PATTERNS: Partial<Record<GatedAction['type'], RegExp>> = {
  // English, then Spanish, Portuguese, French, Italian, and German.
  refund:
    /refund|credit|money back|reimburs|chargeback|compensat|waive|billing adjustment|charged twice|(double|duplicate)[- ]charge|re+mbols|devol|cr[ée]dit|abono|estorno|rembours|\bun avoir\b|rimbors|erstatt|gutschrift|r[üu]ckzahl|entschädig/i,
  offer:
    /offer|discount|pric(e|ing)|promo|coupon|\bdeal\b|%|free (month|trial|seat)|[$€£]|descuento|oferta|precio|gratis|desconto|preço|grátis|remise|réduction|offre|prix|gratuit|sconto|offerta|prezzo|rabatt|angebot|preis|kostenlos|gutschein/i,
};

/** Text the keyword lists cannot read. */
const OTHER_SCRIPT = /[^\P{L}\p{Script=Latin}]/u;

const ACTION_LABEL: Record<GatedAction['type'], string> = {
  refund: 'possible refund or credit',
  publish: 'content before publishing',
  offer: 'possible offer or price',
  money: 'possible money movement',
};

const cents = (text: string): number => {
  const digits = text.replace(/[.,]+$/, '');
  const [, whole = digits, decimals = ''] = /^(.*)[.,](\d{1,2})$/.exec(digits) ?? [];
  return Number(whole.replace(/[.,]/g, '')) * 100 + Number(decimals.padEnd(2, '0'));
};

/** Amounts of money and percentages, with the symbol or code on either side. */
const FIGURE = /(?:[$€£]|\b(?:USD|EUR|GBP)\b)\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(?:[$€£%]|(?:USD|EUR|GBP)\b)/g;

/** Models misread amounts, so list the figures they request or promise that the agent was never given. */
function figureWarning(
  agent: Agent,
  notes: string,
  input: string | null,
  gate: GatedAction | null,
  result: SimulationResult,
): string {
  const figures = (text: string) => new Set((text.match(/\d[\d.,]*/g) ?? []).map(cents));
  const known = figures(`${input ?? ''}\n${agent.instructions}`);
  // A price in the notes may be quoted, but is not by itself a reason to pay that amount.
  const quotable = new Set([...known, ...figures(notes)]);
  const unknown = new Map<number, string>();
  if (gate?.amount_cents && !known.has(gate.amount_cents))
    unknown.set(gate.amount_cents, (gate.amount_cents / 100).toFixed(2));
  const text = [gate?.title, gate?.description, result.summary, ...result.artifacts.map((a) => a.body)].join('\n');
  for (const match of text.matchAll(FIGURE)) {
    const value = cents(match[1] ?? match[2]!);
    if (value && !quotable.has(value) && !unknown.has(value)) unknown.set(value, match[0].trim().replace(/[.,]+$/, ''));
  }
  if (!unknown.size) return '';
  const list = [...unknown.values()].slice(0, 4).join(', ');
  return ` Check ${unknown.size === 1 ? 'this figure, which is' : 'these figures, which are'} not in the input: ${list}.`;
}

const sentence = (text: string): string => (!text || /[.!?…]$/.test(text) ? text : `${text}.`);

/** Keep only a positive whole amount within the owner's limit, and say what was wrong with any other. */
function checkAmount(gate: GatedAction, input: string | null, max: number) {
  const raw = gate.amount_cents ?? null;
  if (raw === null) return { amount: null, currency: null, note: '' };
  if (!Number.isSafeInteger(raw) || raw <= 0)
    return { amount: null, currency: null, note: ' The agent gave an amount that is not valid, so it was left out.' };
  const currency = resolveCurrency(gate.currency, input ?? '');
  if (raw > max)
    return {
      amount: null,
      currency: null,
      note: ` The agent asked for ${formatMoney(raw, currency)}, which is above your limit, so the amount was left out.`,
    };
  return { amount: raw, currency, note: currency ? '' : ' The currency is not clear, so check it.' };
}

export interface GateDecision {
  gate: GatedAction | null;
  /** Hold for review even though the department has no gated action. */
  forceReview: boolean;
}

/** Decide on the server whether a run must stop. Unknown agents in gated departments always stop. */
export function resolveGate(
  agent: Agent,
  dept: Department,
  input: string | null,
  result: SimulationResult,
  live: boolean,
  strict: boolean,
  maxAmountCents = Number.MAX_SAFE_INTEGER,
): GateDecision {
  if (!dept.gate_action) return { gate: null, forceReview: Boolean(result.malformed) };
  const warning = live ? figureWarning(agent, dept.notes, input, result.gate, result) : '';
  if (result.gate) {
    const paysOut = dept.gate_action === 'refund' || dept.gate_action === 'money';
    const { amount, currency, note } = checkAmount(result.gate, input, maxAmountCents);
    const noAmount =
      live && paysOut && !result.gate.amount_cents
        ? ' The agent did not give an amount, so read its work closely.'
        : '';
    const notes = `${noAmount}${note}${warning}`;
    const description = `${sentence(result.gate.description.slice(0, 1199 - notes.length))}${notes}`.trim();
    // A refused amount leaves nothing typed to act on, so it goes to a person.
    const source = result.gate.amount_cents != null && amount === null ? 'policy' : 'agent';
    return {
      gate: { ...result.gate, description, type: dept.gate_action, amount_cents: amount, currency, source },
      forceReview: false,
    };
  }

  const mode = AGENT_PROFILES[agent.id]?.gate ?? 'always';
  let reason: string | null = null;
  if (result.malformed) {
    reason = result.malformed;
  } else if (mode === 'always') {
    reason = `${agent.name} always needs your approval.`;
  } else if (mode === 'screened' && live && strict) {
    reason = 'You approve every message to customers.';
  } else if (mode === 'screened' && live) {
    const text = [input, result.summary, result.output, ...result.artifacts.flatMap((a) => [a.title, a.body])].join(
      '\n',
    );
    const pattern = SCREEN_PATTERNS[dept.gate_action];
    if (!pattern || pattern.test(text))
      reason = 'The agent did not ask for approval, but its work mentions a gated subject.';
    else if (OTHER_SCRIPT.test(text))
      reason = 'The agent did not ask for approval, and its work is in a language Headcount cannot check.';
  }
  if (!reason) return { gate: null, forceReview: false };
  return {
    gate: {
      type: dept.gate_action,
      title: `Review ${agent.name}: ${ACTION_LABEL[dept.gate_action]}`,
      description: `${reason} Nothing has been sent or carried out. The agent’s summary: ${sentence(result.summary)}${warning}`,
      amount_cents: null,
      currency: null,
      source: 'policy',
    },
    forceReview: false,
  };
}
