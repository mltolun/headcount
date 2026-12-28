/**
 * Checks on model output that do not depend on recognising an attack: whatever persuaded the model, a link it was not
 * given by the owner is taken out, and anything that could redirect money or mail is pointed out to the reviewer.
 */

const TLDS =
  'com|net|org|io|co|app|dev|ai|me|info|biz|xyz|top|link|site|online|shop|click|ru|cn|uk|de|fr|es|it|pt|nl|eu|us|example';
const LINK = new RegExp(
  `\\b(?:(?:https?|ftp):\\/\\/|www\\.|mailto:|data:text)[^\\s<>()\\[\\]"'\`]+|(?<![@\\w.-])(?:[a-z0-9-]+\\.)+(?:${TLDS})\\b(?:\\/[^\\s<>()\\[\\]"'\`]*)?`,
  'gi',
);
/** Nine digits or more, so that dates are left alone. */
const LONG_NUMBER = /\b\d(?:[ -]?\d){8,}\b/g;
const REMOVED = /\[REDACTED:(email|iban|payment_card)\]/g;
const NAMES: Record<string, string> = { email: 'email address', iban: 'bank account', payment_card: 'card number' };

const trim = (link: string) => link.replace(/[.,;:!?*_]+$/, '').toLowerCase();

/** Removes every link the owner did not write into their notes or instructions. */
export function stripLinks(text: string, ownerText: string): { text: string; removed: number } {
  const allowed = new Set((ownerText.match(LINK) ?? []).map(trim));
  let removed = 0;
  const cleaned = text.replace(LINK, (link) => {
    if (allowed.has(trim(link))) return link;
    removed++;
    return `[link removed]${link.slice(trim(link).length)}`;
  });
  return { text: cleaned, removed };
}

/** What the reviewer should check by hand. Empty when there is nothing. */
export function outputWarning(texts: string[], ownerText: string, removedLinks: number): string {
  const all = texts.join('\n');
  const removed = new Set([...all.matchAll(REMOVED)].map((match) => NAMES[match[1]!]!));
  if (removedLinks) removed.add(removedLinks === 1 ? 'a link' : `${removedLinks} links`);
  const digits = (value: string) => value.replace(/\D/g, '');
  const known = new Set((ownerText.match(LONG_NUMBER) ?? []).map(digits));
  const numbers = [...new Set((all.match(LONG_NUMBER) ?? []).filter((n) => !known.has(digits(n))))].slice(0, 4);
  return [
    removed.size ? ` Removed from the answer: ${[...removed].join(', ')}.` : '',
    numbers.length ? ` Check these numbers before using them: ${numbers.join(', ')}.` : '',
  ].join('');
}
