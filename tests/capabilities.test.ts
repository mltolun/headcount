/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDataTable,
  deleteDataTable,
  listDataTables,
  normalizeTableRows,
  queryDataTable,
  tableFromCsv,
} from '../src/worker/data';
import {
  chunkText,
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  listKnowledgeDocuments,
  searchKnowledge,
} from '../src/worker/knowledge';
import { createRun, decideApproval, executeRun } from '../src/worker/engine';
import { getApprovalForRun, getRun, listArtifacts } from '../src/worker/repo';
import { lookupSubjectContext } from '../src/worker/products';
import { executeTool, toolDefinitions } from '../src/worker/tools';
import { htmlToText, parseDuckDuckGoResults, webFetch, webSearch } from '../src/worker/web';
import type { Env } from '../src/worker/types';

const base: Env = { ...(testEnv as unknown as Env), RUN_QUEUE: undefined };

function withModel(answers: string[]): { env: Env; prompts: { role: string; content: string }[][] } {
  const prompts: { role: string; content: string }[][] = [];
  let index = 0;
  const env = {
    ...base,
    AI: {
      run: async (_model: string, inputs: Record<string, unknown>) => {
        prompts.push((inputs.messages as { role: string; content: string }[]) ?? []);
        const answer = answers[Math.min(index++, answers.length - 1)]!;
        return { response: answer };
      },
    },
  };
  return { env, prompts };
}

const finalAnswer = (extra: Record<string, unknown> = {}) =>
  JSON.stringify({ summary: 'Done', output: 'Done', artifacts: [], gate: null, ...extra });

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await base.DB.prepare("UPDATE settings SET value = 'simulation' WHERE key = 'provider'").run();
  await base.DB.prepare('DELETE FROM knowledge_documents').run();
  await base.DB.prepare('DELETE FROM data_tables').run();
  await base.DB.prepare('DELETE FROM agent_handoffs').run();
  await base.DB.prepare(
    "DELETE FROM settings WHERE key IN ('strict_gates', 'daily_run_limit', 'monthly_budget_usd')",
  ).run();
  await base.DB.prepare('UPDATE departments SET autonomy = 100').run();
  await base.DB.prepare('DELETE FROM provider_credentials').run();
});

describe('company knowledge', () => {
  it('chunks, stores, scopes, searches, and deletes documents', async () => {
    expect(chunkText('')).toEqual([]);
    expect(chunkText('short text')).toEqual(['short text']);
    const long = Array.from({ length: 240 }, (_, i) => `Sentence ${i} about refund policy and credits.`).join(' ');
    const chunks = chunkText(long);
    expect(chunks.length).toBeGreaterThan(1);
    expect(chunks.length).toBeLessThanOrEqual(60);

    const company = await createKnowledgeDocument(base, {
      title: 'Company refund policy',
      body: 'Refunds are available within 30 days of purchase.',
      department_id: null,
    });
    const support = await createKnowledgeDocument(base, {
      title: 'Support credits guide',
      body: 'Credits can be applied to the next invoice for support incidents.',
      department_id: 'support',
    });
    expect(company.chunk_count).toBe(1);
    expect((await listKnowledgeDocuments(base)).length).toBe(2);

    const supportHits = await searchKnowledge(base, 'refund policy credits', 'support');
    expect(supportHits.map((hit) => hit.title)).toEqual(
      expect.arrayContaining(['Company refund policy', 'Support credits guide']),
    );
    const financeHits = await searchKnowledge(base, 'credits', 'finance');
    expect(financeHits.every((hit) => hit.department_id === null)).toBe(true);
    expect(await searchKnowledge(base, '   ', 'support')).toEqual([]);

    expect(await deleteKnowledgeDocument(base, support.id)).toBe(true);
    expect(await deleteKnowledgeDocument(base, support.id)).toBe(false);
  });
});

describe('imported read-only data tables', () => {
  it('validates input, stores tables, and queries with department scoping', async () => {
    expect(() => tableFromCsv('')).toThrow();
    expect(() => tableFromCsv('name\n')).not.toThrow();
    expect(() => tableFromCsv('name,NAME\nA,B')).toThrow();
    expect(() => normalizeTableRows([], [])).toThrow();
    expect(() => normalizeTableRows(['a'], [{ a: { nested: true } }])).toThrow();
    expect(normalizeTableRows(['a'], [{ a: 'ok', b: 1 }])).toEqual({ columns: ['a'], rows: [{ a: 'ok' }] });
    expect(normalizeTableRows(['a'], [{ a: 4 }])).toEqual({ columns: ['a'], rows: [{ a: 4 }] });

    const table = await createDataTable(base, {
      name: 'Orders',
      department_id: 'support',
      csv: 'customer,amount\nMaya,49\nMaya,49\nLiam,20\n',
    });
    expect(table.row_count).toBe(3);
    expect(table.columns).toEqual(['customer', 'amount']);
    expect((await listDataTables(base)).map((item) => item.name)).toEqual(['Orders']);
    await expect(createDataTable(base, { name: 'Orders', csv: 'a\n1' })).rejects.toMatchObject({ status: 409 });
    await expect(createDataTable(base, { name: '1bad', csv: 'a\n1' })).rejects.toMatchObject({ status: 400 });

    const result = await queryDataTable(base, 'orders', 'support', { customer: 'maya' }, 1);
    expect(result.total).toBe(2);
    expect(result.limited).toBe(true);
    expect(result.rows).toEqual([{ customer: 'Maya', amount: '49' }]);
    const owner = await queryDataTable(base, 'Orders', null, { amount: '20' });
    expect(owner.rows).toEqual([{ customer: 'Liam', amount: '20' }]);
    await expect(queryDataTable(base, 'Orders', 'finance')).rejects.toMatchObject({ status: 403 });
    await expect(queryDataTable(base, 'Orders', 'support', { missing: 'x' })).rejects.toMatchObject({ status: 400 });
    await expect(queryDataTable(base, 'Missing', 'support')).rejects.toMatchObject({ status: 404 });
    expect(await deleteDataTable(base, table.id)).toBe(true);
    expect(await deleteDataTable(base, table.id)).toBe(false);
  });
});

describe('read-only web research', () => {
  it('parses search results and readable page text', () => {
    const ddg = `<a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fexample.com%2Fa">Example &amp; Co</a>
      <a class="result__snippet">A useful snippet</a>
      <a class="result__a" href="http://insecure.example/b">Insecure</a>`;
    expect(parseDuckDuckGoResults(ddg)).toEqual([
      { title: 'Example & Co', url: 'https://example.com/a', snippet: 'A useful snippet' },
    ]);
    const parsed = htmlToText(
      '<html><head><title>My &amp; Page</title><style>x{}</style></head><body><script>alert(1)</script><p>Hello&nbsp;world</p></body></html>',
    );
    expect(parsed.title).toBe('My & Page');
    expect(parsed.text).toBe('Hello world');
  });

  it('uses Tavily, Brave, and DuckDuckGo search providers', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      fetchMock.mockResolvedValueOnce(
        new Response(JSON.stringify({ results: [{ title: 'T', url: 'https://example.com/t', content: 'snip' }] }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      );
      const tavily = await webSearch({ ...base, TAVILY_API_KEY: 'key' }, 'query');
      expect(tavily[0]).toMatchObject({ title: 'T', url: 'https://example.com/t' });
      expect(String(fetchMock.mock.calls[0]![0])).toContain('api.tavily.com');

      fetchMock.mockResolvedValueOnce(
        new Response(
          JSON.stringify({ web: { results: [{ title: 'B', url: 'https://example.com/b', description: 'desc' }] } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        ),
      );
      const brave = await webSearch({ ...base, BRAVE_SEARCH_API_KEY: 'key' }, 'query');
      expect(brave[0]).toMatchObject({ title: 'B', url: 'https://example.com/b' });
      expect(String(fetchMock.mock.calls[1]![0])).toContain('api.search.brave.com');

      fetchMock.mockResolvedValueOnce(
        new Response('<a class="result__a" href="https://example.com/d">DDG</a>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        }),
      );
      const ddg = await webSearch(base, 'query');
      expect(ddg[0]).toMatchObject({ title: 'DDG', url: 'https://example.com/d' });
      expect(String(fetchMock.mock.calls[2]![0])).toContain('duckduckgo.com');

      fetchMock.mockResolvedValueOnce(new Response('bad', { status: 503 }));
      await expect(webSearch(base, 'query')).rejects.toThrow('DuckDuckGo search failed');
      await expect(webSearch(base, '   ')).rejects.toThrow('A web search needs a query');
      fetchMock.mockResolvedValueOnce(new Response('bad', { status: 500 }));
      await expect(webSearch({ ...base, TAVILY_API_KEY: 'key' }, 'query')).rejects.toThrow('Tavily search failed');
      fetchMock.mockResolvedValueOnce(new Response('bad', { status: 500 }));
      await expect(webSearch({ ...base, BRAVE_SEARCH_API_KEY: 'key' }, 'query')).rejects.toThrow('Brave search failed');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('fetches public pages, follows redirects, and refuses unsafe or non-text targets', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch');
    try {
      fetchMock
        .mockResolvedValueOnce(new Response('', { status: 302, headers: { location: 'https://example.com/final' } }))
        .mockResolvedValueOnce(
          new Response('<html><head><title>Final</title></head><body><p>Useful text</p></body></html>', {
            status: 200,
            headers: { 'content-type': 'text/html; charset=utf-8' },
          }),
        );
      const page = await webFetch('https://example.com/start');
      expect(page).toMatchObject({ url: 'https://example.com/final', title: 'Final' });
      expect(page.text).toContain('Useful text');

      fetchMock.mockResolvedValueOnce(
        new Response('plain', { status: 200, headers: { 'content-type': 'text/plain' } }),
      );
      expect((await webFetch('https://example.com/plain')).text).toBe('plain');
      fetchMock.mockResolvedValue(
        new Response('<p>redirect</p>', { status: 302, headers: { location: 'https://example.com/again' } }),
      );
      await expect(webFetch('https://example.com/a')).rejects.toThrow('redirected too many times');
      fetchMock.mockResolvedValueOnce(new Response('x', { status: 200, headers: { 'content-type': 'image/png' } }));
      await expect(webFetch('https://example.com/img')).rejects.toThrow('not a readable');
      fetchMock.mockResolvedValueOnce(
        new Response('big', { status: 200, headers: { 'content-type': 'text/plain', 'content-length': '999999' } }),
      );
      await expect(webFetch('https://example.com/big')).rejects.toThrow('too large');
      fetchMock.mockResolvedValueOnce(new Response('missing', { status: 404 }));
      await expect(webFetch('https://example.com/missing')).rejects.toThrow('returned 404');
      await expect(webFetch('http://example.com')).rejects.toThrow('https');
      await expect(webFetch('https://127.0.0.1/x')).rejects.toThrow('public address');
      await expect(webFetch('not a url')).rejects.toThrow('not a valid URL');
      await expect(webFetch('')).rejects.toThrow('needs one URL');
    } finally {
      fetchMock.mockRestore();
    }
  });
});

describe('read-only tools in agent runs', () => {
  it('requests tools, executes them, and sends guarded results back to the model', async () => {
    expect(toolDefinitions(['web.search']).map((tool) => tool.name)).toEqual(['web.search', 'web.fetch']);
    expect(toolDefinitions(['knowledge.search', 'data.query']).map((tool) => tool.name)).toEqual([
      'knowledge.search',
      'data.query',
    ]);
    await createKnowledgeDocument(base, {
      title: 'Refund policy',
      body: 'Refund requests are approved within two business days. Marker-REFUND-42.',
      department_id: 'support',
    });
    const { env, prompts } = withModel([
      JSON.stringify({ tool_calls: [{ name: 'knowledge.search', arguments: { query: 'refund' } }] }),
      finalAnswer({ summary: 'Answered the refund question.', output: 'Answered from the refund policy.' }),
    ]);
    await base.DB.prepare("UPDATE settings SET value = 'workers_ai' WHERE key = 'provider'").run();
    const { id } = await createRun(env, {
      agentId: 'support-reply',
      trigger: 'manual',
      input: 'What is our refund policy?',
    });
    await executeRun(env, id);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]!.at(-1)!.content).toContain('Marker-REFUND-42');
    const run = await getRun(base, id);
    expect(run!.status).toBe('waiting_approval');
    expect(run!.summary).toContain('refund');
  });

  it('keeps server-returned web citations but strips invented links', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      const url = String(input);
      if (url.includes('duckduckgo')) {
        return new Response(
          '<a class="result__a" href="https://example.com/source">Source page</a><a class="result__snippet">Facts</a>',
          { status: 200, headers: { 'content-type': 'text/html' } },
        );
      }
      return new Response('<title>Page</title><p>Fetched facts</p>', {
        status: 200,
        headers: { 'content-type': 'text/html' },
      });
    });
    try {
      const { env } = withModel([
        JSON.stringify({
          tool_calls: [
            { name: 'web.search', arguments: { query: 'market fact' } },
            { name: 'web.fetch', arguments: { url: 'https://example.com/source' } },
          ],
        }),
        finalAnswer({
          artifacts: [
            {
              kind: 'note',
              title: 'Research',
              body: 'See https://example.com/source and https://evil.example/invented',
            },
          ],
        }),
      ]);
      await base.DB.prepare("UPDATE settings SET value = 'workers_ai' WHERE key = 'provider'").run();
      const { id } = await createRun(env, { agentId: 'research-brief', trigger: 'manual', input: 'Find facts' });
      await executeRun(env, id);
      const artifacts = await listArtifacts(base, [id]);
      expect(artifacts[0]!.body).toContain('https://example.com/source');
      expect(artifacts[0]!.body).not.toContain('evil.example');
    } finally {
      fetchMock.mockRestore();
    }
  });

  it('reports tool errors and unauthorized tool requests safely', async () => {
    const { env, prompts } = withModel([
      JSON.stringify({ tool_calls: [{ name: 'web.fetch', arguments: { url: 'https://127.0.0.1/secret' } }] }),
      finalAnswer(),
    ]);
    await base.DB.prepare("UPDATE settings SET value = 'workers_ai' WHERE key = 'provider'").run();
    const { id } = await createRun(env, { agentId: 'research-brief', trigger: 'manual', input: 'Read something' });
    await executeRun(env, id);
    expect(prompts[1]!.at(-1)!.content).toContain('Tool error');
    expect(prompts[1]!.at(-1)!.content).toContain('public address');

    await base.DB.prepare("UPDATE agents SET capabilities = '[]' WHERE id = 'content-idea'").run();
    const unauthorized = withModel([
      JSON.stringify({ tool_calls: [{ name: 'web.search', arguments: { query: 'x' } }] }),
      finalAnswer(),
    ]);
    const second = await createRun(unauthorized.env, { agentId: 'content-idea', trigger: 'manual', input: 'x' });
    await executeRun(unauthorized.env, second.id);
    const events = await base.DB.prepare(
      "SELECT COUNT(*) AS n FROM security_events WHERE event_type = 'tool.unauthorized'",
    ).first<{ n: number }>();
    expect(Number(events!.n)).toBeGreaterThan(0);
    await base.DB.prepare(
      'UPDATE agents SET capabilities = \'["knowledge.search","web.search"]\' WHERE id = \'content-idea\'',
    ).run();
  });

  it('executes data queries and rejects unknown tools or bad arguments', async () => {
    await createDataTable(base, {
      name: 'Charges',
      department_id: 'finance',
      columns: ['vendor', 'amount'],
      rows: [{ vendor: 'Acme', amount: 12 }],
    });
    const out = await executeTool(base, 'finance', 'data.query', { table: 'Charges', filter: { vendor: 'acme' } });
    expect(out.content).toContain('Acme');
    await expect(executeTool(base, 'support', 'data.query', { table: 'Charges' })).rejects.toThrow(
      'another department',
    );
    await expect(executeTool(base, 'finance', 'web.search', {})).rejects.toThrow('query');
    await expect(executeTool(base, 'finance', 'nope', {})).rejects.toThrow('Unknown tool');
    await expect(executeTool(base, 'finance', 'knowledge.search', { query: 'x' })).resolves.toMatchObject({
      content: 'No matching knowledge documents were found.',
    });
  });
});

describe('approval edits, handoffs, outcomes, and Connect lookups', () => {
  it('records draft edits before approval and feeds them to the feedback loop', async () => {
    const { id } = await createRun(base, { agentId: 'content-draft', trigger: 'manual', input: 'Write a launch post' });
    await executeRun(base, id);
    const approval = await getApprovalForRun(base, id);
    expect(approval!.status).toBe('pending');
    const [artifact] = await listArtifacts(base, [id]);
    await expect(
      decideApproval(base, approval!.id, 'approved', null, [], [{ id: 'missing', body: 'x' }]),
    ).rejects.toMatchObject({ status: 400 });
    await decideApproval(
      base,
      approval!.id,
      'approved',
      null,
      [],
      [{ id: artifact!.id, body: 'Owner edited launch post body.' }],
    );
    expect((await listArtifacts(base, [id]))[0]!.body).toBe('Owner edited launch post body.');
    const edit = await base.DB.prepare('SELECT before_body, after_body FROM approval_edits WHERE run_id = ?')
      .bind(id)
      .first<{ before_body: string; after_body: string }>();
    expect(edit!.after_body).toBe('Owner edited launch post body.');
    const evaluation = await base.DB.prepare('SELECT verdict, note FROM evaluations WHERE run_id = ?')
      .bind(id)
      .first<{ verdict: string; note: string }>();
    expect(evaluation!.verdict).toBe('needs_work');
    expect(evaluation!.note).toContain('Owner edited');
    const outcome = await base.DB.prepare('SELECT status, edited FROM run_outcomes WHERE run_id = ?')
      .bind(id)
      .first<{ status: string; edited: number }>();
    expect(outcome).toEqual({ status: 'pending', edited: 1 });
    expect(await base.DB.prepare('SELECT COUNT(*) AS n FROM approval_edits WHERE run_id = ?').bind(id).first()).toEqual(
      {
        n: 1,
      },
    );
  });

  it('starts a handoff child run once and does not chain further', async () => {
    await base.DB.prepare("UPDATE agents SET enabled = 1 WHERE id = 'content-draft'").run();
    await base.DB.prepare(
      "INSERT INTO agent_handoffs (id, from_agent_id, to_agent_id, created_at) VALUES ('h-test', 'research-brief', 'content-draft', ?)",
    )
      .bind(new Date().toISOString())
      .run();
    const { id } = await createRun(base, { agentId: 'research-brief', trigger: 'manual', input: 'Weekly review' });
    await executeRun(base, id);
    const parent = await getRun(base, id);
    if (parent!.status === 'waiting_approval') {
      const approval = await getApprovalForRun(base, id);
      await decideApproval(base, approval!.id, 'approved');
    }
    const children = await base.DB.prepare('SELECT id, trigger_ref, input FROM runs WHERE trigger_ref = ?')
      .bind(`handoff:${id}`)
      .all<{ id: string; trigger_ref: string; input: string }>();
    expect(children.results).toHaveLength(1);
    expect(children.results[0]!.input).toContain('Handoff from');
    expect(
      await base.DB.prepare('SELECT COUNT(*) AS n FROM runs WHERE trigger_ref = ?')
        .bind(`handoff:${children.results[0]!.id}`)
        .first<{ n: number }>(),
    ).toEqual({ n: 0 });
    await base.DB.prepare('DELETE FROM agent_handoffs').run();
  });

  it('uses a Connect lookup during a live product run when no snapshot exists', async () => {
    const now = new Date().toISOString();
    await base.DB.prepare(
      `INSERT INTO signal_sources (id, name, token_hash, mask, created_at, lookup_url, lookup_secret)
       VALUES ('src-run-lookup', 'Run lookup', 'hash-run-lookup', 1, ?, 'https://example.com/lookup', 'secret-run')`,
    )
      .bind(now)
      .run();
    await base.DB.prepare(
      "INSERT INTO product_events (source_id, type, department, description, kind, origin) VALUES ('src-run-lookup', 'org.example.lookup', 'support', 'Lookup event', 'ticket.created', 'owner')",
    ).run();
    await base.DB.prepare(
      "INSERT INTO product_event_agents (source_id, type, agent_id, acts) VALUES ('src-run-lookup', 'org.example.lookup', 'support-reply', 1)",
    ).run();
    await base.DB.prepare(
      `INSERT INTO signals (id, type, source, title, body, source_id, external_id, record, kind, created_at)
       VALUES ('sig-run-lookup', 'org.example.lookup', 'Run lookup', 'Question', 'What plan am I on?', 'src-run-lookup', 'evt-1', 'ticket/1', 'ticket.created', ?)`,
    )
      .bind(now)
      .run();
    await base.DB.prepare("UPDATE settings SET value = 'workers_ai' WHERE key = 'provider'").run();
    await base.DB.prepare("UPDATE agents SET enabled = 1 WHERE id = 'support-reply'").run();
    const lookupFetch = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
      if (String(input) === 'https://example.com/lookup') {
        return new Response(
          JSON.stringify({ summary: 'Lookup says the customer is on Pro.', facts: { plan: 'Pro' } }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      throw new Error(`Unexpected fetch ${String(input)}`);
    });
    try {
      const { env, prompts } = withModel([finalAnswer({ summary: 'Answered with lookup context.' })]);
      const { id } = await createRun(env, {
        agentId: 'support-reply',
        trigger: 'event',
        triggerRef: 'signal:sig-run-lookup',
        input: '',
      });
      await executeRun(env, id);
      expect(prompts[0]!.at(-1)!.content).toContain('Lookup says the customer is on Pro.');
      const stored = await base.DB.prepare(
        "SELECT snapshot FROM product_subject_context WHERE source_id = 'src-run-lookup' AND record = 'ticket/1'",
      ).first<{ snapshot: string }>();
      expect(stored!.snapshot).toContain('Lookup says the customer is on Pro.');
    } finally {
      lookupFetch.mockRestore();
      await base.DB.prepare("DELETE FROM signal_sources WHERE id = 'src-run-lookup'").run();
      await base.DB.prepare("DELETE FROM signals WHERE id = 'sig-run-lookup'").run();
      await base.DB.prepare("DELETE FROM runs WHERE trigger_ref = 'signal:sig-run-lookup'").run();
    }
  });

  it('signs and stores a bounded lookup response from a connected product', async () => {
    const source = await base.DB.prepare(
      `INSERT INTO signal_sources (id, name, token_hash, mask, created_at, lookup_url, lookup_secret)
       VALUES ('src-lookup', 'Lookup app', 'hash-lookup', 1, ?, 'https://example.com/lookup', 'secret-lookup')`,
    )
      .bind(new Date().toISOString())
      .run();
    expect(source.meta.changes).toBe(1);
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
      expect(String(input)).toBe('https://example.com/lookup');
      expect(new Headers(init?.headers).get('x-headcount-signature')).toMatch(/^[0-9a-f]{64}$/);
      expect(String(init?.body)).toContain('ticket/7');
      return new Response(
        JSON.stringify({
          summary: 'Customer is on Pro.',
          facts: { plan: 'Pro', tickets: 3 },
          recent: ['Asked about exports'],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    });
    try {
      expect(await lookupSubjectContext(base, 'src-lookup', 'ticket/7', 'evt-7')).toBe(true);
      const stored = await base.DB.prepare(
        "SELECT snapshot FROM product_subject_context WHERE source_id = 'src-lookup' AND record = 'ticket/7'",
      ).first<{ snapshot: string }>();
      expect(stored!.snapshot).toContain('Customer is on Pro.');
      expect(stored!.snapshot).toContain('tickets');
    } finally {
      fetchMock.mockRestore();
      await base.DB.prepare("DELETE FROM signal_sources WHERE id = 'src-lookup'").run();
    }
  });
});
