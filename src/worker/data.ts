import { parseCsv } from '@shared/csv';
import type { DataQueryResult, DataTableSummary } from '@shared/types';
import { ApiError, newId, nowIso, parseJson } from './lib';
import type { Env } from './types';

const MAX_DATA_ROWS = 1000;
const MAX_DATA_COLUMNS = 30;

interface DataTableRow {
  id: string;
  name: string;
  department_id: string | null;
  columns: string;
  rows: string;
  row_count: number;
  created_at: string;
  updated_at: string;
}

function mapTable(row: Omit<DataTableRow, 'rows'>): DataTableSummary {
  return {
    id: row.id,
    name: row.name,
    department_id: row.department_id ?? null,
    columns: parseJson<string[]>(row.columns, []),
    row_count: Number(row.row_count || 0),
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function validTableName(value: string): boolean {
  return (
    /^[A-Za-z][A-Za-z0-9 _-]{0,40}$/.test(value) &&
    !['select', 'insert', 'update', 'delete', 'drop'].includes(value.toLowerCase())
  );
}

export async function listDataTables(env: Env): Promise<DataTableSummary[]> {
  const { results } = await env.DB.prepare(
    'SELECT id, name, department_id, columns, row_count, created_at, updated_at FROM data_tables ORDER BY updated_at DESC',
  ).all<Omit<DataTableRow, 'rows'>>();
  return results.map(mapTable);
}

/** Parse a CSV upload into column names and JSON-safe rows. */
export function tableFromCsv(csv: string): { columns: string[]; rows: Record<string, unknown>[] } {
  const parsed = parseCsv(csv);
  const [header, ...body] = parsed;
  if (!header?.length) throw new ApiError(400, 'The CSV needs a header row.');
  if (body.length > MAX_DATA_ROWS) throw new ApiError(400, `Import at most ${MAX_DATA_ROWS} rows at a time.`);
  const columns = header.map((column) => column.trim()).filter(Boolean);
  if (!columns.length) throw new ApiError(400, 'The CSV needs at least one named column.');
  if (columns.length > MAX_DATA_COLUMNS) throw new ApiError(400, `Use at most ${MAX_DATA_COLUMNS} columns.`);
  if (new Set(columns.map((c) => c.toLowerCase())).size !== columns.length)
    throw new ApiError(400, 'Column names must be unique.');
  const rows = body.map((cells) =>
    Object.fromEntries(columns.map((column, index) => [column, (cells[index] ?? '').slice(0, 500)])),
  );
  return { columns, rows };
}

export function normalizeTableRows(
  columns: unknown,
  rows: unknown,
): { columns: string[]; rows: Record<string, unknown>[] } {
  if (!Array.isArray(columns) || !columns.length || !columns.every((column) => typeof column === 'string'))
    throw new ApiError(400, 'columns must be a non-empty list of names.');
  const cleanColumns = columns.map((column) => column.trim().slice(0, 60));
  if (cleanColumns.some((column) => !column)) throw new ApiError(400, 'Column names cannot be empty.');
  if (new Set(cleanColumns.map((c) => c.toLowerCase())).size !== cleanColumns.length)
    throw new ApiError(400, 'Column names must be unique.');
  if (!Array.isArray(rows) || rows.length > MAX_DATA_ROWS)
    throw new ApiError(400, `rows must be a list of at most ${MAX_DATA_ROWS} objects.`);
  const cleanRows: Record<string, unknown>[] = [];
  for (const raw of rows) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new ApiError(400, 'Each row must be an object.');
    const row: Record<string, unknown> = {};
    for (const column of cleanColumns) {
      const value = (raw as Record<string, unknown>)[column];
      if (typeof value === 'string') row[column] = value.slice(0, 500);
      else if (typeof value === 'number' && Number.isFinite(value)) row[column] = value;
      else if (typeof value === 'boolean' || value === null || value === undefined) row[column] = value;
      else throw new ApiError(400, 'Cell values must be text, numbers, true/false, or empty.');
    }
    cleanRows.push(row);
  }
  return { columns: cleanColumns, rows: cleanRows };
}

export async function createDataTable(
  env: Env,
  input: { name: string; department_id?: string | null; columns?: unknown; rows?: unknown; csv?: unknown },
): Promise<DataTableSummary> {
  const name = input.name.trim();
  if (!validTableName(name)) throw new ApiError(400, 'Use a table name beginning with a letter, up to 40 characters.');
  const existing = await env.DB.prepare('SELECT id FROM data_tables WHERE lower(name) = lower(?)').bind(name).first();
  if (existing) throw new ApiError(409, 'A table with that name already exists.');
  const parsed =
    typeof input.csv === 'string' && input.csv.trim()
      ? tableFromCsv(input.csv)
      : normalizeTableRows(input.columns, input.rows);
  if (JSON.stringify(parsed.rows).length > 55_000) throw new ApiError(400, 'That table is too large to store.');
  const id = newId('tbl');
  const now = nowIso();
  await env.DB.prepare(
    `INSERT INTO data_tables (id, name, department_id, columns, rows, row_count, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      id,
      name,
      input.department_id ?? null,
      JSON.stringify(parsed.columns),
      JSON.stringify(parsed.rows),
      parsed.rows.length,
      now,
      now,
    )
    .run();
  return (await listDataTables(env)).find((table) => table.id === id)!;
}

export async function deleteDataTable(env: Env, id: string): Promise<boolean> {
  const result = await env.DB.prepare('DELETE FROM data_tables WHERE id = ?').bind(id).run();
  return Boolean(result.meta.changes);
}

function matches(value: unknown, filter: unknown): boolean {
  if (typeof filter === 'number') return Number(value) === filter;
  if (typeof filter === 'boolean') return value === filter || String(value).toLowerCase() === String(filter);
  const needle = String(filter).trim().toLowerCase();
  if (!needle) return true;
  return String(value ?? '')
    .toLowerCase()
    .includes(needle);
}

/** Read-only filtered query against one accessible table. No SQL from the model or owner is executed. */
export async function queryDataTable(
  env: Env,
  tableName: string,
  departmentId: string | null,
  filter: Record<string, unknown> = {},
  limit = 20,
): Promise<DataQueryResult> {
  const row = await env.DB.prepare(
    `SELECT id, name, department_id, columns, rows, row_count, created_at, updated_at
     FROM data_tables WHERE lower(name) = lower(?)`,
  )
    .bind(tableName)
    .first<DataTableRow>();
  if (!row) throw new ApiError(404, `Table “${tableName}” was not found.`);
  if (row.department_id && departmentId && row.department_id !== departmentId)
    throw new ApiError(403, 'That table belongs to another department.');
  const columns = parseJson<string[]>(row.columns, []);
  const allowed = new Set(columns.map((c) => c.toLowerCase()));
  const filters = Object.entries(filter ?? {});
  for (const [key] of filters) if (!allowed.has(key.toLowerCase())) throw new ApiError(400, `Unknown column “${key}”.`);
  const rows = parseJson<Record<string, unknown>[]>(row.rows, []);
  const matched = rows.filter((record) =>
    filters.every(([key, expected]) => {
      const column = columns.find((c) => c.toLowerCase() === key.toLowerCase())!;
      return matches(record[column], expected);
    }),
  );
  const max = Math.max(1, Math.min(Number.isFinite(limit) ? Math.trunc(limit) : 20, 50));
  return {
    table: row.name,
    columns,
    rows: matched.slice(0, max),
    total: matched.length,
    limited: matched.length > max,
  };
}
