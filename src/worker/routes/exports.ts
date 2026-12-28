import { router } from '../http';
import { clamp, csvCell, windowStartIso } from '../lib';

export const exportRoutes = router();

function csvResponse(filename: string, header: string[], rows: unknown[][]): Response {
  const lines = [header.map(csvCell).join(','), ...rows.map((row) => row.map(csvCell).join(','))];
  return new Response(lines.join('\r\n') + '\r\n', {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
}

/** Column names in the file, in the order the query selects them. */
const RUN_COLUMNS = [
  'run_id',
  'created_at',
  'department',
  'agent',
  'trigger',
  'status',
  'summary',
  'verdict',
  'score',
  'tokens_in',
  'tokens_out',
  'cost_usd',
  'latency_ms',
  'approval_kind',
  'approval_status',
  'approval_title',
  'decided_at',
  'decision_note',
  'delivery_status',
];

exportRoutes.get('/api/export/runs.csv', async (c) => {
  const windowDays = Number(c.req.query('window')) || 0;
  const clause = windowDays > 0 ? 'WHERE r.created_at >= ?' : '';
  const stmt = c.env.DB.prepare(
    `SELECT r.id AS run_id, r.created_at, d.name AS department, a.name AS agent, r.trigger,
            CASE WHEN r.cancelled_at IS NOT NULL THEN 'cancelled' ELSE r.status END AS status, r.summary, r.verdict,
            r.evaluation_score AS score, r.tokens_in, r.tokens_out, r.cost_usd, r.latency_ms, ap.kind AS approval_kind,
            ap.status AS approval_status, ap.title AS approval_title, ap.decided_at, ap.decision_note, ap.delivery_status
     FROM runs r JOIN departments d ON d.id = r.department_id JOIN agents a ON a.id = r.agent_id
     LEFT JOIN approvals ap ON ap.run_id = r.id ${clause} ORDER BY r.created_at DESC LIMIT 5000`,
  );
  const { results } = await (windowDays > 0 ? stmt.bind(windowStartIso(clamp(windowDays, 1, 365))) : stmt).all();
  return csvResponse(
    'headcount-runs.csv',
    RUN_COLUMNS,
    results.map((r) => RUN_COLUMNS.map((column) => r[column])),
  );
});

const EVALUATION_COLUMNS = [
  'evaluation_id',
  'created_at',
  'department',
  'agent',
  'run_id',
  'score',
  'verdict',
  'source',
  'note',
];

exportRoutes.get('/api/export/evaluations.csv', async (c) => {
  const { results } = await c.env.DB.prepare(
    `SELECT e.id AS evaluation_id, e.created_at, d.name AS department, a.name AS agent, e.run_id, e.score, e.verdict,
            e.source, e.note
     FROM evaluations e JOIN departments d ON d.id = e.department_id JOIN runs r ON r.id = e.run_id JOIN agents a ON a.id = r.agent_id
     ORDER BY e.created_at DESC LIMIT 5000`,
  ).all();
  return csvResponse(
    'headcount-evaluations.csv',
    EVALUATION_COLUMNS,
    results.map((e) => EVALUATION_COLUMNS.map((column) => e[column])),
  );
});
