import type { QuarantineListResponse, SecurityEventListResponse } from '@shared/types';
import { body, intQuery, router } from '../http';
import { ApiError, audit } from '../lib';
import { listQuarantine, listSecurityEvents } from '../security/audit';

export const securityRoutes = router();

securityRoutes.get('/api/security/events', async (c) => {
  const limit = intQuery(c.req.query('limit'), 100, 1, 500);
  const offset = intQuery(c.req.query('offset'), 0, 0, 1_000_000);
  const eventType = c.req.query('type')?.trim().slice(0, 80) || undefined;
  const { items, total } = await listSecurityEvents(c.env, limit, offset, eventType);
  const response: SecurityEventListResponse = { items, total, limit, offset };
  return c.json(response);
});

securityRoutes.get('/api/security/quarantine', async (c) => {
  const limit = intQuery(c.req.query('limit'), 100, 1, 500);
  const offset = intQuery(c.req.query('offset'), 0, 0, 1_000_000);
  const { items, total } = await listQuarantine(c.env, limit, offset);
  const response: QuarantineListResponse = { items, total, limit, offset };
  return c.json(response);
});

securityRoutes.post('/api/security/quarantine/:id/review', async (c) => {
  const id = c.req.param('id');
  const data = await body<{ decision?: unknown }>(c);
  if (data.decision !== 'approve' && data.decision !== 'discard')
    throw new ApiError(400, 'Decision must be approve or discard.');
  const status = data.decision === 'approve' ? 'approved' : 'discarded';
  const updated = await c.env.DB.prepare(
    "UPDATE security_quarantine SET status = ?1, content = CASE ?1 WHEN 'discarded' THEN '' ELSE content END WHERE id = ?2 AND status = 'pending_review'",
  )
    .bind(status, id)
    .run();
  if (!updated.meta.changes) throw new ApiError(404, 'Quarantined item not found.');
  await audit(c.env, 'owner', `quarantine.${status}`, 'quarantine', id, null);
  return c.json({ ok: true, status });
});
