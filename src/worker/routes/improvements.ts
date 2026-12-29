import { choiceQuery, intQuery, router } from '../http';
import { applyImprovement, dismissImprovement, listImprovements, requestImprovementReview } from '../improvements';

export const improvementRoutes = router();

improvementRoutes.get('/api/improvements', async (c) => {
  const status = choiceQuery(c.req.query('status'), ['pending', 'all'] as const, 'status') ?? ('pending' as const);
  const agent = c.req.query('agent')?.trim().slice(0, 100) || undefined;
  const limit = intQuery(c.req.query('limit'), 50, 1, 100);
  const offset = intQuery(c.req.query('offset'), 0, 0, 100_000);
  return c.json(await listImprovements(c.env, { status, agentId: agent, limit, offset }));
});

improvementRoutes.post('/api/improvements/:id/apply', async (c) => {
  return c.json(await applyImprovement(c.env, c.req.param('id')));
});

improvementRoutes.post('/api/improvements/:id/dismiss', async (c) => {
  return c.json({ improvement: await dismissImprovement(c.env, c.req.param('id')) });
});

improvementRoutes.post('/api/agents/:id/improve', async (c) => {
  return c.json({ review: await requestImprovementReview(c.env, c.req.param('id')) });
});
