import { bodyLimit } from 'hono/body-limit';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import { requireAuth } from './auth';
import { router } from './http';
import { ApiError, safeError } from './lib';
import { recordCrossTenantAccess } from './security/access';
import { SecurityBlockedError } from './security/gateway';
import { approvalRoutes } from './routes/approvals';
import { connectRoutes } from './routes/connect';
import { exportRoutes } from './routes/exports';
import { insightRoutes } from './routes/insights';
import { organizationRoutes } from './routes/organization';
import { publicRoutes } from './routes/public';
import { runRoutes } from './routes/runs';
import { schedulingRoutes } from './routes/scheduling';
import { securityRoutes } from './routes/security';
import { settingsRoutes } from './routes/settings';

const app = router();

app.onError(async (err, c) => {
  if (err instanceof SecurityBlockedError) {
    // Only the signed-in owner learns why. Telling a sender would help it work around the rules.
    const detail =
      c.get('actor') === 'owner'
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
  if (err instanceof ApiError && err.status === 404 && c.get('tenantId')) {
    await recordCrossTenantAccess(c.env, c.get('tenantId'), c.req.path).catch((failure) =>
      console.error('security record failed', safeError(failure)),
    );
  }
  if (err instanceof ApiError) return c.json({ error: err.message }, err.status as ContentfulStatusCode);
  console.error('unhandled API error', safeError(err));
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
  securityRoutes,
])
  app.route('/', routes);

app.all('/api/*', (c) => c.json({ error: 'API route not found.' }, 404));

export { app };
