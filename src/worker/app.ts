import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { requireAuth } from './auth';
import { router } from './http';
import { ApiError } from './lib';
import { approvalRoutes } from './routes/approvals';
import { connectRoutes } from './routes/connect';
import { exportRoutes } from './routes/exports';
import { insightRoutes } from './routes/insights';
import { organizationRoutes } from './routes/organization';
import { publicRoutes } from './routes/public';
import { runRoutes } from './routes/runs';
import { schedulingRoutes } from './routes/scheduling';
import { settingsRoutes } from './routes/settings';

const app = router();

app.onError((err, c) => {
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status as ContentfulStatusCode);
  console.error('unhandled API error', err);
  return c.json({ error: 'Something went wrong on our side. Check the Worker logs.' }, 500);
});

app.use('/api/*', async (c, next) => {
  await next();
  c.header('Cache-Control', 'no-store');
});

// Stops reading oversized bodies early. Four bytes per character covers the 64,000-character limit.
app.use(
  '/api/*',
  bodyLimit({ maxSize: 256_000, onError: (c) => c.json({ error: 'Request body is too large.' }, 413) }),
);

app.route('/', publicRoutes);

// Everything below needs a session.
app.use('/api/*', requireAuth);

for (const routes of [
  insightRoutes,
  organizationRoutes,
  runRoutes,
  approvalRoutes,
  schedulingRoutes,
  connectRoutes,
  settingsRoutes,
  exportRoutes,
])
  app.route('/', routes);

app.all('/api/*', (c) => c.json({ error: 'API route not found.' }, 404));

export { app };
