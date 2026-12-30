import type { AgentCapability } from '@shared/types';
import { queryDataTable } from './data';
import { searchKnowledge } from './knowledge';
import { PermanentError } from './lib';
import type { Env } from './types';
import { webFetch, webSearch } from './web';

export interface ToolDefinition {
  name: string;
  description: string;
  arguments: string;
}

export interface ToolExecution {
  content: string;
  /** URLs supplied by the server (not invented by the model) that citations may mention. */
  citations: string[];
}

const TOOL_DEFINITIONS: Record<string, ToolDefinition> = {
  'web.search': {
    name: 'web.search',
    description: 'Search the public web for current facts. Read-only.',
    arguments: '{"query":"search terms"}',
  },
  'web.fetch': {
    name: 'web.fetch',
    description: 'Read one public HTTPS page returned by search or supplied by the owner. Read-only.',
    arguments: '{"url":"https://..."}',
  },
  'knowledge.search': {
    name: 'knowledge.search',
    description: "Search the owner's company knowledge and this department's documents. Read-only.",
    arguments: '{"query":"what to look for"}',
  },
  'data.query': {
    name: 'data.query',
    description: 'Read rows from an imported company or department table with simple filters. Read-only.',
    arguments: '{"table":"table name","filter":{"column":"text"},"limit":20}',
  },
};

export function toolDefinitions(capabilities: AgentCapability[]): ToolDefinition[] {
  const names = new Set<string>();
  for (const capability of capabilities) {
    if (capability === 'web.search') {
      names.add('web.search');
      names.add('web.fetch');
    } else if (capability === 'knowledge.search') names.add('knowledge.search');
    else if (capability === 'data.query') names.add('data.query');
  }
  return Object.values(TOOL_DEFINITIONS).filter((tool) => names.has(tool.name));
}

function textArg(args: Record<string, unknown>, key: string, max: number): string {
  const value = args[key];
  if (typeof value !== 'string' || !value.trim() || value.length > max)
    throw new PermanentError(`${key} must be text under ${max} characters.`);
  return value.trim();
}

/** Execute one read-only tool. The caller sends the returned content through the security gateway. */
export async function executeTool(
  env: Env,
  departmentId: string,
  name: string,
  rawArgs: unknown,
): Promise<ToolExecution> {
  const args =
    rawArgs && typeof rawArgs === 'object' && !Array.isArray(rawArgs) ? (rawArgs as Record<string, unknown>) : {};
  if (name === 'web.search') {
    const query = textArg(args, 'query', 240);
    const results = await webSearch(env, query, 5);
    return {
      content: results.length
        ? results.map((r, index) => `${index + 1}. ${r.title}\n${r.url}\n${r.snippet || '(no snippet)'}`).join('\n\n')
        : 'No web results were returned.',
      citations: results.map((r) => r.url),
    };
  }
  if (name === 'web.fetch') {
    const url = textArg(args, 'url', 1000);
    const page = await webFetch(url);
    return { content: `Title: ${page.title}\nURL: ${page.url}\n\n${page.text}`, citations: [page.url] };
  }
  if (name === 'knowledge.search') {
    const query = textArg(args, 'query', 500);
    const results = await searchKnowledge(env, query, departmentId, 5);
    return {
      content: results.length
        ? results.map((r, index) => `[${index + 1}] ${r.title}\n${r.excerpt}`).join('\n\n')
        : 'No matching knowledge documents were found.',
      citations: [],
    };
  }
  if (name === 'data.query') {
    const table = textArg(args, 'table', 80);
    const filter =
      args.filter && typeof args.filter === 'object' && !Array.isArray(args.filter)
        ? (args.filter as Record<string, unknown>)
        : {};
    const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? args.limit : 20;
    const result = await queryDataTable(env, table, departmentId, filter, limit);
    return {
      content: JSON.stringify({
        table: result.table,
        columns: result.columns,
        total: result.total,
        limited: result.limited,
        rows: result.rows,
      }),
      citations: [],
    };
  }
  throw new PermanentError(`Unknown tool: ${name}.`);
}
