import type { AgentHandoff, RunOutcome } from '@shared/types';
import { createDataTable, deleteDataTable, listDataTables, queryDataTable } from '../data';
import { body, numberIn, router } from '../http';
import {
  createKnowledgeDocument,
  deleteKnowledgeDocument,
  listKnowledgeDocuments,
  searchKnowledge,
} from '../knowledge';
import { ApiError, audit, newId, nowIso } from '../lib';
import { guardConfig } from '../security/gateway';
import { getAgent } from '../repo';
import { webFetch, webSearch } from '../web';
import type { Env } from '../types';

export const capabilityRoutes = router();

async function departmentOrNull(env: Env, value: unknown): Promise<string | null> {
  if (value === undefined || value === null || value === '') return null;
  if (typeof value !== 'string') throw new ApiError(400, 'department_id must be a department id or null.');
  const row = await env.DB.prepare('SELECT id FROM departments WHERE id = ?').bind(value).first();
  if (!row) throw new ApiError(400, 'Choose a real department.');
  return value;
}

capabilityRoutes.get('/api/knowledge', async (c) => c.json({ documents: await listKnowledgeDocuments(c.env) }));

capabilityRoutes.post('/api/knowledge', async (c) => {
  const data = await body<{ title?: unknown; body?: unknown; department_id?: unknown }>(c);
  const title = typeof data.title === 'string' ? data.title.trim() : '';
  const rawBody = typeof data.body === 'string' ? data.body.trim() : '';
  if (!title || title.length > 120) throw new ApiError(400, 'Title must be 1–120 characters.');
  if (!rawBody || rawBody.length > 20_000) throw new ApiError(400, 'Body must be 1–20,000 characters.');
  const department_id = await departmentOrNull(c.env, data.department_id);
  const cleanTitle = await guardConfig(c.env, 'knowledge_title', title);
  const cleanBody = await guardConfig(c.env, 'knowledge_body', rawBody);
  const document = await createKnowledgeDocument(c.env, { title: cleanTitle, body: cleanBody, department_id });
  await audit(c.env, 'owner', 'knowledge.created', 'knowledge', document.id, document.title);
  return c.json({ document }, 201);
});

capabilityRoutes.delete('/api/knowledge/:id', async (c) => {
  const id = c.req.param('id');
  const removed = await deleteKnowledgeDocument(c.env, id);
  if (!removed) throw new ApiError(404, 'Knowledge document not found.');
  await audit(c.env, 'owner', 'knowledge.deleted', 'knowledge', id, 'Document removed');
  return c.json({ ok: true });
});

capabilityRoutes.post('/api/knowledge/search', async (c) => {
  const data = await body<{ query?: unknown; department_id?: unknown }>(c);
  const query = typeof data.query === 'string' ? data.query.trim() : '';
  if (!query || query.length > 500) throw new ApiError(400, 'Query must be 1–500 characters.');
  const department_id = await departmentOrNull(c.env, data.department_id);
  const results = await searchKnowledge(c.env, query, department_id, 8);
  return c.json({ results });
});

capabilityRoutes.get('/api/data/tables', async (c) => c.json({ tables: await listDataTables(c.env) }));

capabilityRoutes.post('/api/data/tables', async (c) => {
  const data = await body<{
    name?: unknown;
    department_id?: unknown;
    csv?: unknown;
    columns?: unknown;
    rows?: unknown;
  }>(c);
  const name = typeof data.name === 'string' ? data.name.trim() : '';
  if (!name) throw new ApiError(400, 'Give the table a name.');
  if (data.csv !== undefined && typeof data.csv !== 'string') throw new ApiError(400, 'csv must be text.');
  const department_id = await departmentOrNull(c.env, data.department_id);
  const table = await createDataTable(c.env, {
    name,
    department_id,
    csv: data.csv,
    columns: data.columns,
    rows: data.rows,
  });
  await audit(c.env, 'owner', 'data.table_created', 'data_table', table.id, `${table.name} (${table.row_count} rows)`);
  return c.json({ table }, 201);
});

capabilityRoutes.delete('/api/data/tables/:id', async (c) => {
  const id = c.req.param('id');
  const removed = await deleteDataTable(c.env, id);
  if (!removed) throw new ApiError(404, 'Table not found.');
  await audit(c.env, 'owner', 'data.table_deleted', 'data_table', id, 'Table removed');
  return c.json({ ok: true });
});

capabilityRoutes.post('/api/data/query', async (c) => {
  const data = await body<{ table?: unknown; filter?: unknown; limit?: unknown }>(c);
  const table = typeof data.table === 'string' ? data.table.trim() : '';
  if (!table) throw new ApiError(400, 'table is required.');
  if (
    data.filter !== undefined &&
    (typeof data.filter !== 'object' || data.filter === null || Array.isArray(data.filter))
  )
    throw new ApiError(400, 'filter must be an object.');
  const limit = data.limit === undefined ? 20 : numberIn(data.limit, 1, 50, 'limit', true);
  const result = await queryDataTable(c.env, table, null, (data.filter ?? {}) as Record<string, unknown>, limit);
  return c.json({ result });
});

capabilityRoutes.post('/api/web/search', async (c) => {
  const data = await body<{ query?: unknown }>(c);
  const query = typeof data.query === 'string' ? data.query.trim() : '';
  if (!query || query.length > 240) throw new ApiError(400, 'Query must be 1–240 characters.');
  const results = await webSearch(c.env, query, 5);
  await audit(c.env, 'owner', 'web.search', 'web', null, query.slice(0, 200));
  return c.json({ results });
});

capabilityRoutes.post('/api/web/fetch', async (c) => {
  const data = await body<{ url?: unknown }>(c);
  const url = typeof data.url === 'string' ? data.url.trim() : '';
  if (!url || url.length > 1000) throw new ApiError(400, 'url must be 1–1000 characters.');
  const page = await webFetch(url);
  await audit(c.env, 'owner', 'web.fetch', 'web', null, page.url.slice(0, 200));
  return c.json({ page });
});

async function listHandoffs(env: Env): Promise<AgentHandoff[]> {
  const { results } = await env.DB.prepare(
    `SELECT h.id, h.from_agent_id, fa.name AS from_agent_name, fa.department_id AS from_department_id,
            h.to_agent_id, ta.name AS to_agent_name, ta.department_id AS to_department_id, h.created_at
     FROM agent_handoffs h
     JOIN agents fa ON fa.id = h.from_agent_id
     JOIN agents ta ON ta.id = h.to_agent_id
     ORDER BY h.created_at DESC`,
  ).all<AgentHandoff>();
  return results;
}

capabilityRoutes.get('/api/handoffs', async (c) => c.json({ handoffs: await listHandoffs(c.env) }));

capabilityRoutes.post('/api/handoffs', async (c) => {
  const data = await body<{ from_agent_id?: unknown; to_agent_id?: unknown }>(c);
  const fromId = typeof data.from_agent_id === 'string' ? data.from_agent_id : '';
  const toId = typeof data.to_agent_id === 'string' ? data.to_agent_id : '';
  if (!fromId || !toId) throw new ApiError(400, 'Choose both agents.');
  if (fromId === toId) throw new ApiError(400, 'An agent cannot hand work to itself.');
  const [from, to] = await Promise.all([getAgent(c.env, fromId), getAgent(c.env, toId)]);
  if (!from || !to) throw new ApiError(404, 'Agent not found.');
  if (!from.added || !to.added) throw new ApiError(409, 'Both agents must be on your team.');
  const id = newId('handoff');
  try {
    await c.env.DB.prepare(
      'INSERT INTO agent_handoffs (id, from_agent_id, to_agent_id, created_at) VALUES (?, ?, ?, ?)',
    )
      .bind(id, fromId, toId, nowIso())
      .run();
  } catch {
    throw new ApiError(409, 'That handoff already exists.');
  }
  await audit(c.env, 'owner', 'handoff.created', 'handoff', id, `${from.name} → ${to.name}`);
  const handoff = (await listHandoffs(c.env)).find((item) => item.id === id)!;
  return c.json({ handoff }, 201);
});

capabilityRoutes.delete('/api/handoffs/:id', async (c) => {
  const id = c.req.param('id');
  const row = await c.env.DB.prepare('DELETE FROM agent_handoffs WHERE id = ? RETURNING from_agent_id, to_agent_id')
    .bind(id)
    .first<{ from_agent_id: string; to_agent_id: string }>();
  if (!row) throw new ApiError(404, 'Handoff not found.');
  await audit(c.env, 'owner', 'handoff.deleted', 'handoff', id, `${row.from_agent_id} → ${row.to_agent_id}`);
  return c.json({ ok: true });
});

interface OutcomeRow {
  run_id: string;
  approval_id: string | null;
  status: RunOutcome['status'];
  edited: number;
  detail: string | null;
  created_at: string;
  updated_at: string;
  agent_name?: string;
  department_name?: string;
}

function mapOutcome(row: OutcomeRow): RunOutcome {
  return {
    run_id: row.run_id,
    approval_id: row.approval_id ?? null,
    status: row.status,
    edited: row.edited === 1,
    detail: row.detail ?? null,
    created_at: row.created_at,
    updated_at: row.updated_at,
    agent_name: row.agent_name,
    department_name: row.department_name,
  };
}

capabilityRoutes.get('/api/outcomes', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT o.*, a.name AS agent_name, d.name AS department_name
     FROM run_outcomes o JOIN runs r ON r.id = o.run_id
     JOIN agents a ON a.id = r.agent_id JOIN departments d ON d.id = r.department_id
     ORDER BY o.updated_at DESC, o.run_id LIMIT 100`,
  ).all<OutcomeRow>();
  const items = results.map(mapOutcome);
  const count = (status: RunOutcome['status']) => items.filter((item) => item.status === status).length;
  return c.json({
    summary: {
      pending: count('pending'),
      executed: count('executed'),
      failed: count('failed'),
      rejected: count('rejected'),
      edited: items.filter((item) => item.edited).length,
      items,
    },
  });
});

capabilityRoutes.post('/api/runs/:id/outcome', async (c) => {
  const runId = c.req.param('id');
  const data = await body<{ status?: unknown; detail?: unknown }>(c);
  if (data.status !== 'executed' && data.status !== 'failed')
    throw new ApiError(400, 'status must be executed or failed.');
  if (data.detail !== undefined && data.detail !== null && typeof data.detail !== 'string')
    throw new ApiError(400, 'detail must be text.');
  const run = await c.env.DB.prepare('SELECT id, status FROM runs WHERE id = ?').bind(runId).first();
  if (!run) throw new ApiError(404, 'Run not found.');
  const detail = typeof data.detail === 'string' ? data.detail.trim().slice(0, 600) : null;
  const now = nowIso();
  const existing = await c.env.DB.prepare('SELECT run_id FROM run_outcomes WHERE run_id = ?').bind(runId).first();
  if (!existing && (run as { status: string }).status !== 'completed')
    throw new ApiError(409, 'Only completed or approved runs can record an outcome.');
  await c.env.DB.prepare(
    `INSERT INTO run_outcomes (run_id, approval_id, status, edited, detail, created_at, updated_at)
     VALUES (?, (SELECT id FROM approvals WHERE run_id = ?), ?, 0, ?, ?, ?)
     ON CONFLICT(run_id) DO UPDATE SET status = excluded.status, detail = excluded.detail, updated_at = excluded.updated_at`,
  )
    .bind(runId, runId, data.status, detail, now, now)
    .run();
  await audit(c.env, 'owner', 'outcome.recorded', 'run', runId, `${data.status}${detail ? `: ${detail}` : ''}`);
  const row = await c.env.DB.prepare(
    `SELECT o.*, a.name AS agent_name, d.name AS department_name
     FROM run_outcomes o JOIN runs r ON r.id = o.run_id
     JOIN agents a ON a.id = r.agent_id JOIN departments d ON d.id = r.department_id
     WHERE o.run_id = ?`,
  )
    .bind(runId)
    .first<OutcomeRow>();
  return c.json({ outcome: mapOutcome(row!) });
});
