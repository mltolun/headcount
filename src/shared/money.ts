/** Amounts are stored as hundredths of the currency unit, for every currency. */

const CURRENCIES = new Set(
  'AED ARS AUD BRL CAD CHF CLP CNY COP CZK DKK EUR GBP HKD HUF IDR ILS INR JPY KRW MXN MYR NOK NZD PHP PLN RON SAR SEK SGD THB TRY TWD USD ZAR'.split(
    ' ',
  ),
);

/** A bare "$" is read as USD, but does not contradict a model that names another dollar or peso. */
const DOLLARS = new Set(['USD', 'AUD', 'CAD', 'HKD', 'NZD', 'SGD', 'MXN', 'ARS', 'CLP', 'COP', 'TWD']);

const SYMBOLS: Record<string, string> = {
  R$: 'BRL',
  A$: 'AUD',
  AU$: 'AUD',
  C$: 'CAD',
  CA$: 'CAD',
  NZ$: 'NZD',
  HK$: 'HKD',
  $: 'USD',
  '€': 'EUR',
  '£': 'GBP',
  '₹': 'INR',
  '¥': '¥',
};

const MENTION = /(?:\b(?:R|AU|A|CA|C|NZ|HK))?\$|[€£₹¥]|\b[A-Z]{3}\b|\beuros?\b/gi;

function mentioned(text: string): Set<string> {
  const found = new Set<string>();
  for (const [token] of text.matchAll(MENTION)) {
    const upper = token.toUpperCase();
    if (SYMBOLS[upper]) found.add(SYMBOLS[upper]);
    else if (/^euros?$/i.test(token)) found.add('EUR');
    // Codes must be written in capitals, so words like "try" are not read as currencies.
    else if (CURRENCIES.has(token)) found.add(token);
  }
  return found;
}

/**
 * The currency of an amount: what the agent named, checked against the input it was given.
 * Null when it cannot be known, including when the two disagree.
 */
export function resolveCurrency(stated: unknown, input: string): string | null {
  const seen = mentioned(input);
  const code = typeof stated === 'string' ? stated.trim().toUpperCase() : '';
  if (CURRENCIES.has(code)) {
    if (!seen.size || seen.has(code)) return code;
    if (seen.has('USD') && DOLLARS.has(code)) return code;
    if (seen.has('¥') && (code === 'JPY' || code === 'CNY')) return code;
    return null;
  }
  const [only] = seen;
  return seen.size === 1 && only && CURRENCIES.has(only) ? only : null;
}

/** With `exact`, whole amounts keep their ".00". */
export function formatMoney(cents: number, currency: string | null | undefined, exact = false): string {
  const value = cents / 100;
  const digits = { minimumFractionDigits: !exact && value % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 };
  if (!currency) return `${value.toLocaleString('en-US', digits)} (currency not known)`;
  return value.toLocaleString('en-US', { style: 'currency', currency, ...digits });
}
