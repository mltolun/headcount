import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { requireAuth } from './auth';
import { router } from './http';
import { ApiError, logError } from './lib';
import { SecurityBlockedError } from './security/gateway';
import { approvalRoutes } from './routes/approvals';
import { capabilityRoutes } from './routes/capabilities';
import { connectRoutes } from './routes/connect';
import { exportRoutes } from './routes/exports';
import { improvementRoutes } from './routes/improvements';
import { insightRoutes } from './routes/insights';
import { organizationRoutes } from './routes/organization';
import { productRoutes } from './routes/products';
import { publicRoutes } from './routes/public';
import { runRoutes } from './routes/runs';
import { schedulingRoutes } from './routes/scheduling';
import { securityRoutes } from './routes/security';
import { settingsRoutes } from './routes/settings';

const app = router();

app.onError((err, c) => {
  if (err instanceof SecurityBlockedError) {
    // Only the signed-in owner learns why. Telling a sender would help it work around the rules.
    const detail = c.get('owner')
      ? {
          error: err.message,
          decision: err.decision,
          classification: err.classification,
          risk_score: err.riskScore,
          reasons: err.reasons,
        }
      : { error: 'The content was refused by the security policy.' };
    return c.json({ ...detail, code: err.code, correlation_id: err.correlationId }, 400);
  }
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status as ContentfulStatusCode);
  logError('api.unhandled', err, {
    request_id: c.get('requestId') ?? null,
    method: c.req.method,
    path: new URL(c.req.url).pathname,
  });
  return c.json({ error: 'Something went wrong on our side. Check the Worker logs.' }, 500);
});

app.use('/api/*', async (c, next) => {
  const incoming = c.req.header('x-request-id');
  const requestId = incoming && /^[A-Za-z0-9._-]{8,100}$/.test(incoming) ? incoming : crypto.randomUUID();
  c.set('requestId', requestId);
  await next();
  c.header('Cache-Control', 'no-store');
  c.header('X-Request-Id', requestId);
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
  improvementRoutes,
  runRoutes,
  approvalRoutes,
  capabilityRoutes,
  schedulingRoutes,
  connectRoutes,
  productRoutes,
  settingsRoutes,
  exportRoutes,
  securityRoutes,
])
  app.route('/', routes);

app.all('/api/*', (c) => c.json({ error: 'API route not found.' }, 404));

export { app };
