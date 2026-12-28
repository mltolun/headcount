import { describe, expect, it } from 'vitest';
import { csvToItems, parseCsv } from '@shared/csv';
import { mask } from '@shared/mask';

describe('hiding personal details', () => {
  it.each([
    ['maya@example.com', '[email]'],
    ['+34 600 123 456', '[number]'],
    ['+1 (415) 555-0132', '[number]'],
    ['(415) 555-0132', '[number]'],
    ['555.123.4567', '[number]'],
    ['600123456', '[number]'],
    ['4242 4242 4242 4242', '[number]'],
    ['ES91 2100 0418 4502 0005 1332', '[number]'],
    ['card ending 4242', 'card ending [number]'],
    ['last four digits: 4242', 'last four digits: [number]'],
  ])('hides %s', (text, expected) => {
    expect(mask(text)).toBe(expected);
  });

  it.each([
    'Charged twice on 2026-12-01',
    'from 28-12-2026 to 02/01/2027',
    'Order 10482937 and invoice #20261200',
    'amount 12 500 000 JPY, or $1,250,000.00, or EUR 12500000',
    'I paid $49 twice for 3 seats in 2026',
  ])('keeps %s', (text) => {
    expect(mask(text)).toBe(text);
  });

  it('stays quick on very large input', () => {
    const started = performance.now();
    for (const piece of ['a', '1', 'a.', '@', '1 ', '+1 (']) mask(piece.repeat(64_000 / piece.length));
    expect(performance.now() - started).toBeLessThan(2000);
  });
});

describe('reading a CSV file', () => {
  it('handles quotes, semicolons, and a byte order mark', () => {
    expect(parseCsv('\ufeffa;b\r\n"x;y";"say ""hi"""\n\n')).toEqual([
      ['a', 'b'],
      ['x;y', 'say "hi"'],
    ]);
  });

  it('builds charges, oldest first, and keeps identical rows apart', () => {
    const items = csvToItems(
      'Date,Merchant,Amount,Currency\n2026-12-20,Figma,45.00,USD\n2026-12-01,Notion,10,USD\n2026-12-01,Notion,10,USD\n',
    );
    expect(items.map((i) => [i.title, i.n])).toEqual([
      ['Notion · 10 USD', 0],
      ['Notion · 10 USD', 1],
      ['Figma · 45.00 USD', 0],
    ]);
    expect(items[0]).toMatchObject({ body: 'Date: 2026-12-01', subject: null });
  });

  it('keeps the company of a lead as its subject', () => {
    expect(csvToItems('Name,Company,Notes\nMaya,Acme,Hiring')[0]).toMatchObject({
      title: 'Acme',
      body: 'Name: Maya; Notes: Hiring',
    });
    expect(csvToItems('Title,Customer\nAsked about SSO,Acme')[0]).toMatchObject({ subject: 'Acme' });
  });

  it('says what is wrong with a file', () => {
    expect(() => csvToItems('title\n')).toThrow('header row');
    expect(() => csvToItems('foo,bar\n1,2')).toThrow('Name one column');
    expect(() => csvToItems(`title\n${'x\n'.repeat(2001)}`)).toThrow('at most 2,000');
  });
});
