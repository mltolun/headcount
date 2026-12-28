export interface ImportItem {
  title: string;
  body: string;
  subject: string | null;
  /** 0 for the first of identical rows, then 1, 2, …, so that two equal charges are both kept. */
  n: number;
}

const MAX_IMPORT_ROWS = 2000;
/** Rows per request. */
export const IMPORT_BATCH = 100;

/** Comma, semicolon, or tab separated text with optional quotes, as spreadsheets and banks export it. */
export function parseCsv(text: string): string[][] {
  const source = text.replace(/^\ufeff/, '');
  const header = source.slice(0, source.search(/\r|\n|$/));
  const count = (d: string) => header.split(d).length;
  const delimiter = [',', ';', '\t'].reduce((best, d) => (count(d) > count(best) ? d : best));

  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endRow = () => {
    row.push(cell);
    if (row.some((c) => c.trim())) rows.push(row.map((c) => c.trim()));
    row = [];
    cell = '';
  };
  for (let i = 0; i < source.length; i++) {
    const char = source[i]!;
    if (quoted) {
      if (char !== '"') cell += char;
      else if (source[i + 1] === '"') cell += source[++i];
      else quoted = false;
    } else if (char === '"' && !cell) quoted = true;
    else if (char === delimiter) {
      row.push(cell);
      cell = '';
    } else if (char === '\n' || char === '\r') endRow();
    else cell += char;
  }
  endRow();
  return rows;
}

const TITLE = ['title', 'subject', 'description', 'merchant', 'vendor', 'payee', 'company', 'name'];
const SUBJECT = ['customer', 'company', 'merchant', 'vendor', 'payee', 'name'];

/** Turns a file with a header row into items. Columns that are not the title or amount go into the details. */
export function csvToItems(text: string): ImportItem[] {
  const [header, ...rows] = parseCsv(text);
  if (!header || !rows.length) throw new Error('The file needs a header row and at least one row below it.');
  if (rows.length > MAX_IMPORT_ROWS)
    throw new Error(`Import at most ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows at a time.`);
  const names = header.map((h) => h.toLowerCase());
  const column = (choices: string[]) => names.indexOf(choices.find((c) => names.includes(c)) ?? '');
  const title = column(TITLE);
  if (title < 0) throw new Error(`Name one column: ${TITLE.join(', ')}.`);
  const subject = column(SUBJECT);
  const amount = column(['amount', 'total', 'value']);
  const currency = column(['currency']);
  const date = column(['date', 'created', 'created_at']);

  const seen = new Map<string, number>();
  const items = rows.flatMap((row) => {
    const head = row[title];
    if (!head) return [];
    const money = amount < 0 ? '' : [row[amount], row[currency]].filter(Boolean).join(' ');
    const item = {
      title: [head, money].filter(Boolean).join(' · ').slice(0, 240),
      body: header
        .map((name, i) => (i === title || i === amount || i === currency || !row[i] ? '' : `${name}: ${row[i]}`))
        .filter(Boolean)
        .join('; ')
        .slice(0, 1000),
      subject: subject < 0 || subject === title ? null : row[subject]?.slice(0, 160) || null,
    };
    const key = JSON.stringify(item);
    const n = seen.get(key) ?? 0;
    seen.set(key, n + 1);
    return [{ ...item, n, when: date < 0 ? 0 : Date.parse(row[date] ?? '') || 0 }];
  });
  // Oldest first, so that the newest dates end up as the most recent signals.
  return items.sort((a, b) => a.when - b.when).map(({ title, body, subject, n }) => ({ title, body, subject, n }));
}
