import { ApiError } from './lib';
import type { Env } from './types';

interface EventFeedFields {
  source_id?: unknown;
  type?: unknown;
  operations?: unknown;
}

/** Statements that give one agent an event and replace the operations it may propose for that event. */
export function eventFeedStatementsFor(
  db: D1Database,
  sourceId: string,
  type: string,
  agentId: string,
  operations: string[],
): D1PreparedStatement[] {
  const acts = operations.length > 0;
  const statements: D1PreparedStatement[] = [];
  if (acts) {
    // Two agents answering the same message would send two answers.
    statements.push(
      db.prepare('UPDATE product_event_agents SET acts = 0 WHERE source_id = ? AND type = ?').bind(sourceId, type),
      db
        .prepare(
          `UPDATE product_operations SET enabled = 1
           WHERE source_id = ? AND name IN (SELECT value FROM json_each(?))`,
        )
        .bind(sourceId, JSON.stringify(operations)),
    );
  }
  statements.push(
    db
      .prepare(
        `INSERT INTO product_event_agents (source_id, type, agent_id, acts) VALUES (?, ?, ?, ?)
         ON CONFLICT(source_id, type, agent_id) DO UPDATE SET acts = excluded.acts`,
      )
      .bind(sourceId, type, agentId, acts ? 1 : 0),
    db
      .prepare('DELETE FROM product_event_agent_operations WHERE source_id = ? AND type = ? AND agent_id = ?')
      .bind(sourceId, type, agentId),
  );
  for (const operation of operations) {
    statements.push(
      db
        .prepare(
          `INSERT INTO product_event_agent_operations (source_id, type, agent_id, operation_name)
           VALUES (?, ?, ?, ?)`,
        )
        .bind(sourceId, type, agentId, operation),
    );
  }
  return statements;
}

/** Validate an event assignment and return its statements. The agent's department must own the event. */
export async function eventFeedStatements(
  env: Env,
  agentId: string,
  agentDepartmentId: string,
  data: EventFeedFields,
): Promise<D1PreparedStatement[]> {
  const operations = data.operations ?? [];
  if (typeof data.source_id !== 'string' || typeof data.type !== 'string' || !Array.isArray(operations))
    throw new ApiError(400, 'source_id and type are required.');
  if (!operations.every((name) => typeof name === 'string'))
    throw new ApiError(400, 'operations must be a list of action names.');
  const declared = await env.DB.prepare(
    `SELECT e.department, d.name FROM product_events e
     JOIN departments d ON d.id = e.department WHERE e.source_id = ? AND e.type = ?`,
  )
    .bind(data.source_id, data.type)
    .first<{ department: string; name: string }>();
  if (!declared) throw new ApiError(404, 'Event not found.');
  if (operations.length > 0 && declared.department !== agentDepartmentId)
    throw new ApiError(
      400,
      `This event belongs to the ${declared.name} department. Only an agent in that department can ask the tool to act on it; another department's agent must stay read-only.`,
    );
  const { results: known } = await env.DB.prepare('SELECT name FROM product_operations WHERE source_id = ?')
    .bind(data.source_id)
    .all<{ name: string }>();
  if (!operations.every((name) => known.some((o) => o.name === name))) throw new ApiError(404, 'Operation not found.');
  return eventFeedStatementsFor(env.DB, data.source_id, data.type, agentId, operations);
}
