import type { KnowledgeDocument, KnowledgeSearchResult } from '@shared/types';
import { newId, nowIso } from './lib';
import type { Env } from './types';

const CHUNK_CHARS = 1100;
const MAX_CHUNKS = 60;

interface KnowledgeRow {
  id: string;
  title: string;
  body: string;
  department_id: string | null;
  chunk_count: number;
  created_at: string;
  updated_at: string;
}

function mapDocument(row: KnowledgeRow): KnowledgeDocument {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    department_id: row.department_id ?? null,
    chunk_count: Number(row.chunk_count || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

/** Split a document into overlapping searchable pieces without cutting words where possible. */
export function chunkText(text: string, size = CHUNK_CHARS): string[] {
  const clean = text.replace(/\r\n/g, '\n').trim();
  if (!clean) return [];
  if (clean.length <= size) return [clean];
  const chunks: string[] = [];
  let rest = clean;
  while (rest.length && chunks.length < MAX_CHUNKS) {
    if (rest.length <= size) {
      chunks.push(rest.trim());
      break;
    }
    let cut = rest.lastIndexOf('\n\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf('\n', size);
    if (cut < size * 0.5) cut = rest.lastIndexOf(' ', size);
    if (cut < size * 0.5) cut = size;
    chunks.push(rest.slice(0, cut).trim());
    const next = cut - 120;
    rest = rest.slice(Math.max(0, next)).trimStart();
  }
  return chunks.filter(Boolean);
}

export async function listKnowledgeDocuments(env: Env): Promise<KnowledgeDocument[]> {
  const { results } = await env.DB.prepare(
    'SELECT * FROM knowledge_documents ORDER BY updated_at DESC, id DESC',
  ).all<KnowledgeRow>();
  return results.map(mapDocument);
}

async function getKnowledgeDocument(env: Env, id: string): Promise<KnowledgeDocument | null> {
  const row = await env.DB.prepare('SELECT * FROM knowledge_documents WHERE id = ?').bind(id).first<KnowledgeRow>();
  return row ? mapDocument(row) : null;
}

export async function createKnowledgeDocument(
  env: Env,
  input: { title: string; body: string; department_id: string | null },
): Promise<KnowledgeDocument> {
  const id = newId('doc');
  const now = nowIso();
  const chunks = chunkText(input.body);
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO knowledge_documents (id, title, body, department_id, chunk_count, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
    ).bind(id, input.title, input.body, input.department_id, chunks.length, now, now),
    ...chunks.map((body, index) =>
      env.DB.prepare('INSERT INTO knowledge_chunks (id, document_id, chunk_index, body) VALUES (?, ?, ?, ?)').bind(
        newId('chunk'),
        id,
        index,
        body,
      ),
    ),
  ]);
  return (await getKnowledgeDocument(env, id))!;
}

export async function deleteKnowledgeDocument(env: Env, id: string): Promise<boolean> {
  const result = await env.DB.prepare('DELETE FROM knowledge_documents WHERE id = ?').bind(id).run();
  return Boolean(result.meta.changes);
}

const STOP_WORDS = new Set([
  'the',
  'and',
  'for',
  'with',
  'that',
  'this',
  'from',
  'what',
  'when',
  'where',
  'which',
  'about',
  'into',
  'your',
  'have',
  'has',
  'are',
  'was',
  'were',
  'will',
  'can',
  'could',
  'should',
  'would',
  'please',
  'tell',
  'give',
  'find',
  'show',
]);

function searchTerms(query: string): string[] {
  return [...new Set(query.toLowerCase().match(/[a-z0-9][a-z0-9_-]{1,}/g) ?? [])]
    .filter((term) => term.length >= 2 && !STOP_WORDS.has(term))
    .slice(0, 8);
}

function excerpt(body: string, terms: string[]): string {
  const lower = body.toLowerCase();
  const first =
    terms
      .map((term) => lower.indexOf(term))
      .filter((index) => index >= 0)
      .sort((a, b) => a - b)[0] ?? 0;
  const start = Math.max(0, first - 180);
  const text = body.slice(start, start + 700);
  return `${start > 0 ? '…' : ''}${text.trim()}${start + 700 < body.length ? '…' : ''}`;
}

/** Keyword search over company and department knowledge. Scores by term frequency and title hits. */
export async function searchKnowledge(
  env: Env,
  query: string,
  departmentId?: string | null,
  limit = 5,
): Promise<KnowledgeSearchResult[]> {
  const terms = searchTerms(query);
  if (!terms.length) return [];
  const conditions = terms.map(() => '(instr(lower(c.body), ?) > 0 OR instr(lower(d.title), ?) > 0)').join(' OR ');
  const binds: unknown[] = terms.flatMap((term) => [term, term]);
  const deptClause = departmentId ? 'AND (d.department_id IS NULL OR d.department_id = ?)' : '';
  if (departmentId) binds.push(departmentId);
  const { results } = await env.DB.prepare(
    `SELECT c.document_id, c.body, d.title, d.department_id
     FROM knowledge_chunks c JOIN knowledge_documents d ON d.id = c.document_id
     WHERE (${conditions}) ${deptClause}
     LIMIT 250`,
  )
    .bind(...binds)
    .all<{ document_id: string; body: string; title: string; department_id: string | null }>();
  const scored = results.map((row) => {
    const lowerBody = row.body.toLowerCase();
    const lowerTitle = row.title.toLowerCase();
    let score = 0;
    for (const term of terms) {
      score += lowerBody.split(term).length - 1;
      if (lowerTitle.includes(term)) score += 3;
    }
    return { row, score };
  });
  scored.sort((a, b) => b.score - a.score || a.row.title.localeCompare(b.row.title));
  return scored.slice(0, Math.max(1, Math.min(limit, 10))).map(({ row, score }) => ({
    document_id: row.document_id,
    title: row.title,
    department_id: row.department_id ?? null,
    excerpt: excerpt(row.body, terms),
    score,
  }));
}
