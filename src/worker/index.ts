import { safeError } from './lib';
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
        console.error('scheduled run failed', safeError(err));
      }),
    );
  },

  async queue(batch, env) {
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
        console.error('queue task failed', safeError(err));
        message.retry({ delaySeconds: 10 * 2 ** (message.attempts - 1) });
      }
    }
  },
} satisfies ExportedHandler<Env>;
