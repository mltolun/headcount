import type { RunListResponse, RunStatus, Verdict } from '@shared/types';
import { cancelRun, createRun, dispatchRuns, evaluateRun } from '../engine';
import { body, choiceQuery, intQuery, numberIn, router } from '../http';
import { ApiError, audit } from '../lib';
import { getApprovalForRun, getEvaluation, getRun, getRunRow, listArtifacts, listRuns } from '../repo';

export const runRoutes = router();

const STATUSES: readonly RunStatus[] = [
  'queued',
  'running',
  'waiting_approval',
  'completed',
  'rejected',
  'failed',
  'cancelled',
];

runRoutes.get('/api/runs', async (c) => {
  const tenantId = c.get('tenantId');
  const limit = intQuery(c.req.query('limit'), 40, 1, 200);
  const offset = intQuery(c.req.query('offset'), 0, 0, 1_000_000);
  const { items, total } = await listRuns(
    c.env,
    {
      department: c.req.query('department'),
      agent: c.req.query('agent'),
      status: choiceQuery(c.req.query('status'), STATUSES, 'status'),
      q: c.req.query('q')?.trim().slice(0, 100),
      limit,
      offset,
    },
    tenantId,
  );
  const response: RunListResponse = { items, total, limit, offset };
  return c.json(response);
});

runRoutes.get('/api/runs/:id', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const run = await getRun(c.env, id, tenantId);
  if (!run) throw new ApiError(404, 'Run not found.');
  const [artifacts, approval, evaluation] = await Promise.all([
    listArtifacts(c.env, [id], tenantId),
    getApprovalForRun(c.env, id, tenantId),
    getEvaluation(c.env, id, tenantId),
  ]);
  return c.json({ run: { ...run, artifacts, approval, evaluation } });
});

runRoutes.post('/api/runs/:id/evaluate', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const data = await body<{ score?: unknown; verdict?: unknown; note?: unknown }>(c);
  const score = numberIn(data.score, 1, 5, 'Score', true);
  if (typeof data.verdict !== 'string' || !['good', 'needs_work', 'bad'].includes(data.verdict))
    throw new ApiError(400, 'Verdict must be good, needs_work, or bad.');
  if (data.note !== undefined && data.note !== null && typeof data.note !== 'string')
    throw new ApiError(400, 'Note must be text.');
  const evaluation = await evaluateRun(
    c.env,
    id,
    {
      score,
      verdict: data.verdict as Verdict,
      note: typeof data.note === 'string' ? data.note : null,
    },
    tenantId,
  );
  return c.json({ evaluation });
});

runRoutes.post('/api/runs/:id/rerun', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  const row = await getRunRow(c.env, id, tenantId);
  if (!row) throw new ApiError(404, 'Run not found.');
  if (row.status === 'queued' || row.status === 'running' || row.status === 'waiting_approval')
    throw new ApiError(409, 'Finish or decide this run before running it again.');
  const run = await createRun(c.env, { agentId: row.agent_id, trigger: 'manual', input: row.input }, tenantId);
  await audit(c.env, 'owner', 'run.requested', 'run', run.id, `${row.agent_name}: run again`, tenantId);
  await dispatchRuns(c.env, [run.id], tenantId);
  return c.json({ run: (await getRun(c.env, run.id, tenantId)) ?? run }, 202);
});

runRoutes.post('/api/runs/:id/cancel', async (c) => {
  const tenantId = c.get('tenantId');
  const id = c.req.param('id');
  await cancelRun(c.env, id, tenantId);
  return c.json({ run: await getRun(c.env, id, tenantId) });
});
