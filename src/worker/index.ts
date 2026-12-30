import { logError, logEvent } from './lib';
import { app } from './app';
import { executeRun, runScheduler } from './engine';
import { executeFeedbackReview } from './improvements';
import type { Env, QueueMessage } from './types';

/** API responses only. Pages are served as static assets and get their headers from public/_headers. */
function harden(response: Response): Response {
  const headers = new Headers(response.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('X-Frame-Options', 'DENY');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set('Strict-Transport-Security', 'max-age=31536000');
  headers.set('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

export default {
  async fetch(request, env, ctx) {
    if (new URL(request.url).pathname.startsWith('/api/')) return harden(await app.fetch(request, env, ctx));
    return env.ASSETS.fetch(request);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(
      runScheduler(env, new Date(controller.scheduledTime)).catch((err) => {
        logError('scheduler.failed', err, { scheduled_time: new Date(controller.scheduledTime).toISOString() });
      }),
    );
  },

  async queue(batch, env) {
    if (batch.queue === 'headcount-runs-dlq') {
      for (const message of batch.messages) {
        const body = message.body as Partial<QueueMessage> | undefined;
        const type = body?.type ?? null;
        const entityId =
          type === 'run'
            ? (body as { runId?: string }).runId
            : type === 'feedback'
              ? (body as { reviewId?: string }).reviewId
              : null;
        logEvent('error', 'queue.dead_letter', {
          queue: batch.queue,
          job_type: type,
          entity_id: entityId ?? null,
          attempts: message.attempts,
        });
        try {
          await env.DB.prepare(
            "INSERT INTO audit_log (actor, action, entity_type, entity_id, detail, created_at) VALUES ('system', 'queue.dead_lettered', 'queue', ?, ?, ?)",
          )
            .bind(entityId ?? null, JSON.stringify({ type, attempts: message.attempts }), new Date().toISOString())
            .run();
        } catch (err) {
          logError('queue.dead_letter.audit_failed', err, { entity_id: entityId ?? null });
        }
        message.ack();
      }
      return;
    }
    for (const message of batch.messages) {
      const body = message.body as QueueMessage | undefined;
      if (!body) {
        message.ack();
        continue;
      }
      try {
        if (body.type === 'run' && typeof body.runId === 'string') {
          await executeRun(env, body.runId);
        } else if (body.type === 'feedback' && typeof body.reviewId === 'string') {
          await executeFeedbackReview(env, body.reviewId);
        } else {
          message.ack();
          continue;
        }
        message.ack();
      } catch (err) {
        logError('queue.task_failed', err, {
          queue: batch.queue,
          job_type: body.type,
          entity_id: body.type === 'run' ? body.runId : body.reviewId,
          attempts: message.attempts,
        });
        message.retry({ delaySeconds: 10 * 2 ** (message.attempts - 1) });
      }
    }
  },
} satisfies ExportedHandler<Env>;
