import type { ApprovalListResponse } from '@shared/types';
import { deliveryConfigured, retryDelivery } from '../delivery';
import { decideApproval } from '../engine';
import { body, choiceQuery, intQuery, router } from '../http';
import { ApiError } from '../lib';
import { getApproval, listApprovals, listArtifacts } from '../repo';

export const approvalRoutes = router();

approvalRoutes.get('/api/approvals', async (c) => {
  const status =
    choiceQuery(c.req.query('status'), ['pending', 'decided', 'all'] as const, 'status') ?? ('pending' as const);
  const limit = intQuery(c.req.query('limit'), 50, 1, 200);
  const offset = intQuery(c.req.query('offset'), 0, 0, 1_000_000);
  const { items, total } = await listApprovals(c.env, status, limit, offset);
  // The work travels with each open request, so it is in front of the owner when they decide.
  const artifacts = await listArtifacts(
    c.env,
    items.filter((a) => a.status === 'pending').map((a) => a.run_id),
  );
  const response: ApprovalListResponse = {
    items: items.map((a) =>
      a.status === 'pending' ? { ...a, artifacts: artifacts.filter((art) => art.run_id === a.run_id) } : a,
    ),
    total,
    limit,
    offset,
  };
  return c.json(response);
});

approvalRoutes.post('/api/approvals/:id/decide', async (c) => {
  const id = c.req.param('id');
  const data = await body<{ decision?: unknown; note?: unknown; operations?: unknown }>(c);
  if (data.decision !== 'approved' && data.decision !== 'rejected')
    throw new ApiError(400, 'Decision must be approved or rejected.');
  if (data.note !== undefined && data.note !== null && typeof data.note !== 'string')
    throw new ApiError(400, 'Note must be text.');
  const edits = data.operations ?? [];
  if (!Array.isArray(edits) || !edits.every((e) => typeof (e as { id?: unknown } | null)?.id === 'string'))
    throw new ApiError(400, 'operations must be a list of { id, params }.');
  const note = typeof data.note === 'string' ? data.note : null;
  const result = await decideApproval(c.env, id, data.decision, note, edits as { id: string; params: unknown }[]);
  return c.json({ ...result, approval: await getApproval(c.env, id) });
});

approvalRoutes.post('/api/approvals/:id/redeliver', async (c) => {
  const id = c.req.param('id');
  if (!deliveryConfigured(c.env)) throw new ApiError(409, 'No action webhook is configured.');
  if (!(await retryDelivery(c.env, id))) throw new ApiError(409, 'Only a failed delivery can be retried.');
  return c.json({ approval: await getApproval(c.env, id) });
});
