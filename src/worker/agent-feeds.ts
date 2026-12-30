import { nextCronRun } from './cron';
import { ApiError } from './lib';
import { parseRecordType, parseScheduleCron, parseScheduleTimezone } from './product-schedules';
import type { Env } from './types';

interface EventFeedFields {
  source_id?: unknown;
  type?: unknown;
  operations?: unknown;
  schedule_cron?: unknown;
  schedule_tz?: unknown;
  record_type?: unknown;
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
    `SELECT e.department, d.name, e.trigger, e.schedule_cron, e.schedule_tz, e.record_type FROM product_events e
     JOIN departments d ON d.id = e.department WHERE e.source_id = ? AND e.type = ?`,
  )
    .bind(data.source_id, data.type)
    .first<{
      department: string;
      name: string;
      trigger: 'event' | 'schedule';
      schedule_cron: string | null;
      schedule_tz: string;
      record_type: string | null;
    }>();
  if (!declared) throw new ApiError(404, 'Event not found.');
  if (operations.length > 0 && declared.department !== agentDepartmentId)
    throw new ApiError(
      400,
      `This event belongs to the ${declared.name} department. Only an agent in that department can ask the tool to act on it; another department's agent must stay read-only.`,
    );
  if (declared.trigger === 'schedule' && operations.length === 0)
    throw new ApiError(400, 'A scheduled case needs at least one action assigned to its agent.');
  const { results: known } = await env.DB.prepare('SELECT name FROM product_operations WHERE source_id = ?')
    .bind(data.source_id)
    .all<{ name: string }>();
  if (!operations.every((name) => known.some((o) => o.name === name))) throw new ApiError(404, 'Operation not found.');

  const statements = eventFeedStatementsFor(env.DB, data.source_id, data.type, agentId, operations);
  const hasScheduleFields =
    data.schedule_cron !== undefined || data.schedule_tz !== undefined || data.record_type !== undefined;
  if (declared.trigger === 'event') {
    if (hasScheduleFields) throw new ApiError(400, 'This case accepts incoming events, not a schedule.');
    return statements;
  }
  if (hasScheduleFields) {
    const tz = parseScheduleTimezone(data.schedule_tz, declared.schedule_tz || 'UTC');
    const cron =
      data.schedule_cron === undefined ? declared.schedule_cron : parseScheduleCron(data.schedule_cron, tz, true);
    const recordType =
      data.record_type === undefined ? (declared.record_type ?? 'output') : parseRecordType(data.record_type);
    statements.push(
      env.DB.prepare(
        `UPDATE product_events SET schedule_cron = ?, schedule_tz = ?, next_run_at = ?, record_type = ?
         WHERE source_id = ? AND type = ?`,
      ).bind(cron, tz, cron ? nextCronRun(cron, tz, new Date()) : null, recordType, data.source_id, data.type),
    );
  }
  return statements;
}
