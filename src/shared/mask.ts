// Hides contact and payment details before text is stored or sent to a model. Used by the Worker and the relays in
// examples/, which Node runs directly, so keep this file free of imports and of syntax that needs compiling.
// Pattern matching cannot find names or street addresses.

// Lengths are capped at what an address can be; without caps, a long run of text takes seconds to scan.
const EMAIL = /[^\s@<>()]{1,64}@[^\s@<>()]{1,255}\.[a-z]{2,24}/gi;

/** Numbers that agents need and that identify no one on their own. */
const KEEP = [
  // Dates: 2026-12-28, 28-12-2026, 28/12/2026, 28.12.2026.
  /\b\d{4}-\d{2}-\d{2}\b/g,
  /\b\d{1,2}([-/.])\d{1,2}\1\d{4}\b/g,
  // Amounts written next to a currency.
  /(?:[$€£¥]|\b(?:USD|EUR|GBP|JPY|CHF|CAD|AUD)\b)\s?\d(?:[\d.,]| (?=\d{3}\b))*/g,
  /\b\d(?:[\d.,]| (?=\d{3}\b))*\s?(?:[€£¥]|(?:USD|EUR|GBP|JPY|CHF|CAD|AUD)\b)/g,
  // Order, invoice, and ticket references.
  /\b(?:order|invoice|ticket)(?:\s+(?:number|no\.?|id))?\s*[#:]?\s*\d{4,12}\b/gi,
];

const HIDE: [RegExp, string][] = [
  [/\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g, '[number]'],
  // Card endings, such as "ending 4242" or "last four digits: 4242".
  [/\b(ending(?:\s+in)?|last\s+(?:4|four)(?:\s+digits)?)(\s*(?:is|are|:)?\s*)\d{4}\b/gi, '$1$2[number]'],
  // Phone numbers: international, (415) 555-0132, and 555.123.4567.
  [/\+\d(?:[ .()-]{0,2}\d){6,}/g, '[number]'],
  [/\(\d{2,4}\)[ .-]?\d{3}[ .-]?\d{3,4}\b/g, '[number]'],
  [/\b\d{3}[.-]\d{3}[.-]\d{4}\b/g, '[number]'],
  // Any other run of eight or more digits, such as a card or account number.
  [/\d(?:[ -]?\d){7,}/g, '[number]'],
];

export function mask(text: string): string {
  const kept: string[] = [];
  // Each kept piece waits in the private use area, where no pattern above can reach it.
  const hold = (match: string) => String.fromCharCode(0xe000 + kept.push(match) - 1);
  let out = text.replace(/[\ue000-\uf8ff]/g, '').replace(EMAIL, '[email]');
  for (const pattern of KEEP) out = out.replace(pattern, hold);
  for (const [pattern, replacement] of HIDE) out = out.replace(pattern, replacement);
  // Repeated, because a kept piece can sit inside another.
  while (/[\ue000-\uf8ff]/.test(out)) out = out.replace(/[\ue000-\uf8ff]/g, (c) => kept[c.charCodeAt(0) - 0xe000]!);
  return out;
}
