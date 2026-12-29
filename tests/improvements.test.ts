/// <reference types="@cloudflare/vitest-plugin/types" />
import { env as testEnv } from 'cloudflare:test';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { app } from '../src/worker/app';
import { createSessionToken } from '../src/worker/auth';
import { liveUsage, runScheduler } from '../src/worker/engine';
import { executeFeedbackReview, queueNextFeedbackReview } from '../src/worker/improvements';
import { setSetting } from '../src/worker/lib';
import type { ImprovementListResponse } from '../src/shared/types';
import type { Env, QueueMessage } from '../src/worker/types';

const base = { ...(testEnv as unknown as Env), RUN_QUEUE: undefined };

async function call<T = unknown>(
  env: Env,
  path: string,
  method: 'GET' | 'POST' | 'PATCH' = 'GET',
  body?: unknown,
): Promise<{ status: number; data: T }> {
  const { token } = await createSessionToken(env);
  const res = await app.request(
    path,
    {
      method,
      headers: {
        cookie: `hc_session=${token}`,
        ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    },
    env,
  );
  return { status: res.status, data: (await res.json()) as T };
}

async function addRun(env: Env, agentId: string, id: string, summary = 'Did the work') {
  const row = await env.DB.prepare('SELECT department_id FROM agents WHERE id = ?')
    .bind(agentId)
    .first<{ department_id: string }>();
  const now = new Date().toISOString();
  await env.DB.prepare(
    `INSERT INTO runs (id, agent_id, department_id, trigger, status, input, summary, output, provider, model,
       created_at, started_at, finished_at)
     VALUES (?, ?, ?, 'manual', 'completed', 'A test request', ?, 'A full draft answer.', 'simulation', 'simulation', ?, ?, ?)`,
  )
    .bind(id, agentId, row!.department_id, summary, now, now, now)
    .run();
}

async function rate(
  env: Env,
  runId: string,
  input: { score: number; verdict: 'good' | 'needs_work' | 'bad'; note?: string },
) {
  const res = await call(env, `/api/runs/${runId}/evaluate`, 'POST', input);
  expect(res.status).toBe(200);
}

const pending = (env: Env) => call<ImprovementListResponse>(env, '/api/improvements?status=pending');

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  await base.DB.batch([
    base.DB.prepare('DELETE FROM agent_feedback_reviews'),
    base.DB.prepare('DELETE FROM agent_feedback_seen'),
    base.DB.prepare("DELETE FROM runs WHERE id LIKE 'run-imp-%'"),
    base.DB.prepare(
      "UPDATE agents SET instructions = '', added = 1, enabled = 1, next_run_at = NULL WHERE id IN ('support-reply', 'content-idea')",
    ),
    base.DB.prepare('UPDATE agents SET next_run_at = NULL'),
    base.DB.prepare("UPDATE settings SET value = 'simulation' WHERE key = 'provider'"),
    base.DB.prepare(
      "DELETE FROM settings WHERE key IN ('monthly_budget_usd', 'daily_run_limit', 'price_in_usd', 'price_out_usd')",
    ),
  ]);
});

describe('background feedback coach', () => {
  it('reads new ratings in the background, proposes guidance, and applies it once', async () => {
    await addRun(base, 'support-reply', 'run-imp-1', 'Wrote a very long reply about billing.');
    await rate(base, 'run-imp-1', {
      score: 2,
      verdict: 'needs_work',
      note: 'Keep replies under 80 words and avoid billing jargon.',
    });

    await runScheduler(base, new Date());
    const first = await pending(base);
    expect(first.data.pending).toBe(1);
    expect(first.data.items).toHaveLength(1);
    const suggestion = first.data.items[0]!;
    expect(suggestion).toMatchObject({
      agent_id: 'support-reply',
      status: 'pending',
      feedback_count: 1,
      previous_instructions: '',
      provider: 'simulation',
    });
    expect(suggestion.summary).toContain('Add 1 feedback lesson');
    expect(suggestion.proposed_instructions).toContain('Keep replies under 80 words');
    expect(suggestion.feedback[0]).toMatchObject({ run_id: 'run-imp-1', source: 'owner', score: 2 });
    expect(await base.DB.prepare('SELECT COUNT(*) AS n FROM agent_feedback_seen').first<{ n: number }>()).toEqual({
      n: 1,
    });

    // No duplicate suggestion for the same feedback.
    await runScheduler(base, new Date());
    expect((await pending(base)).data.pending).toBe(1);

    const applied = await call<{ improvement: { status: string }; agent: { instructions: string } }>(
      base,
      `/api/improvements/${suggestion.id}/apply`,
      'POST',
    );
    expect(applied.status).toBe(200);
    expect(applied.data.improvement.status).toBe('applied');
    expect(applied.data.agent.instructions).toBe(suggestion.proposed_instructions);
    const audit = await base.DB.prepare(
      "SELECT actor, action FROM audit_log WHERE action = 'agent.improved' ORDER BY id DESC LIMIT 1",
    ).first();
    expect(audit).toEqual({ actor: 'owner', action: 'agent.improved' });

    await runScheduler(base, new Date());
    expect((await pending(base)).data.pending).toBe(0);

    // Editing the rating is new feedback and gets reviewed again.
    await rate(base, 'run-imp-1', {
      score: 3,
      verdict: 'needs_work',
      note: 'Now add the next step at the end.',
    });
    await runScheduler(base, new Date());
    const next = await pending(base);
    expect(next.data.pending).toBe(1);
    expect(next.data.items[0]!.proposed_instructions).toContain('next step at the end');
  });

  it('keeps feedback and suggestions per agent', async () => {
    await addRun(base, 'support-reply', 'run-imp-2', 'Drafted a support reply.');
    await addRun(base, 'content-idea', 'run-imp-3', 'Suggested a post idea.');
    await rate(base, 'run-imp-2', { score: 2, verdict: 'needs_work', note: 'Support note only.' });
    await rate(base, 'run-imp-3', { score: 2, verdict: 'needs_work', note: 'Content note only.' });

    await runScheduler(base, new Date());
    await runScheduler(base, new Date());
    const result = await pending(base);
    expect(result.data.items).toHaveLength(2);
    const support = result.data.items.find((item) => item.agent_id === 'support-reply')!;
    const content = result.data.items.find((item) => item.agent_id === 'content-idea')!;
    expect(support.feedback).toHaveLength(1);
    expect(support.proposed_instructions).toContain('Support note only.');
    expect(support.proposed_instructions).not.toContain('Content note only.');
    expect(content.proposed_instructions).toContain('Content note only.');
    expect(content.proposed_instructions).not.toContain('Support note only.');
  });

  it('tracks a pending review on the agent, rejects stale applies, and consumes dismissed feedback', async () => {
    await addRun(base, 'support-reply', 'run-imp-4');
    await rate(base, 'run-imp-4', { score: 1, verdict: 'bad', note: 'Do not guess the invoice date.' });
    const made = await call<{ review: { id: string; status: string } }>(
      base,
      '/api/agents/support-reply/improve',
      'POST',
    );
    expect(made.status).toBe(200);
    expect(made.data.review.status).toBe('pending');

    const org = await call<{ departments: { agents: { id: string; pending_improvements?: number }[] }[] }>(
      base,
      '/api/org',
    );
    const agent = org.data.departments.flatMap((d) => d.agents).find((a) => a.id === 'support-reply');
    expect(agent?.pending_improvements).toBe(1);

    await call(base, '/api/agents/support-reply', 'PATCH', { instructions: 'My own updated guidance.' });
    const stale = await call(base, `/api/improvements/${made.data.review.id}/apply`, 'POST');
    expect(stale.status).toBe(409);
    expect((await pending(base)).data.pending).toBe(1);

    const dismissed = await call<{ improvement: { status: string } }>(
      base,
      `/api/improvements/${made.data.review.id}/dismiss`,
      'POST',
    );
    expect(dismissed.status).toBe(200);
    expect(dismissed.data.improvement.status).toBe('dismissed');
    await runScheduler(base, new Date());
    expect((await pending(base)).data.pending).toBe(0);
    const agentRow = await base.DB.prepare("SELECT instructions FROM agents WHERE id = 'support-reply'").first<{
      instructions: string;
    }>();
    expect(agentRow?.instructions).toBe('My own updated guidance.');
  });

  it('uses the live provider, tracks spend, and records failures without consuming feedback', async () => {
    await addRun(base, 'support-reply', 'run-imp-5');
    await rate(base, 'run-imp-5', { score: 2, verdict: 'needs_work', note: 'Keep replies concise.' });
    await setSetting(base, 'provider', 'workers_ai');
    const seen: unknown[] = [];
    const env: Env = {
      ...base,
      AI: {
        run: async (_model, inputs) => {
          seen.push(inputs);
          return {
            response: JSON.stringify({
              change: true,
              summary: 'Require concise replies.',
              instructions: 'Keep replies under 80 words and avoid jargon.',
            }),
          };
        },
      },
    };
    const made = await call<{ review: { id: string; status: string; provider: string; tokens_in: number } }>(
      env,
      '/api/agents/support-reply/improve',
      'POST',
    );
    expect(made.data.review).toMatchObject({
      status: 'pending',
      provider: 'workers_ai',
    });
    expect(made.data.review.tokens_in).toBeGreaterThan(0);
    const messages = seen[0] as { messages: { content: string }[] };
    expect(messages.messages[0]!.content).toContain('feedback coach');
    expect(messages.messages[1]!.content).toContain('Keep replies concise.');
    const usage = await liveUsage(base);
    expect(usage.live_calls_today).toBe(1);
    expect(usage.month_spend_usd).toBeGreaterThan(0);

    // A failed provider call leaves the feedback unseen; the scheduler waits before retrying.
    await base.DB.prepare('DELETE FROM agent_feedback_reviews').run();
    await base.DB.prepare('DELETE FROM agent_feedback_seen').run();
    const failing: Env = {
      ...base,
      AI: {
        run: async () => {
          throw new Error('503 overloaded');
        },
      },
    };
    const failed = await call<{ review: { status: string; error: string | null } }>(
      failing,
      '/api/agents/support-reply/improve',
      'POST',
    );
    expect(failed.data.review.status).toBe('failed');
    expect(failed.data.review.error).toContain('503 overloaded');
    expect(await base.DB.prepare('SELECT COUNT(*) AS n FROM agent_feedback_seen').first<{ n: number }>()).toEqual({
      n: 0,
    });
    expect(await queueNextFeedbackReview(base, new Date())).toBeNull();

    const later = new Date(Date.now() + 16 * 60_000);
    const retried = await queueNextFeedbackReview(
      { ...base, AI: { run: async () => ({ response: '{"change":false,"summary":"Nothing new."}' }) } },
      later,
    );
    expect(retried?.status).toBe('no_change');
  });

  it('respects the monthly budget for live reviews', async () => {
    await addRun(base, 'support-reply', 'run-imp-6');
    await rate(base, 'run-imp-6', { score: 2, verdict: 'needs_work', note: 'Be clearer.' });
    await setSetting(base, 'provider', 'workers_ai');
    await setSetting(base, 'monthly_budget_usd', '0');
    const ai = vi.fn(async () => ({ response: '{"change":false,"summary":"none"}' }));
    const env: Env = { ...base, AI: { run: ai } };
    const made = await call<{ review: { status: string; error: string | null } }>(
      env,
      '/api/agents/support-reply/improve',
      'POST',
    );
    expect(made.data.review.status).toBe('failed');
    expect(made.data.review.error).toContain('monthly budget');
    expect(ai).not.toHaveBeenCalled();
  });

  it('queues one review at a time on the queue and can execute it later', async () => {
    await addRun(base, 'support-reply', 'run-imp-7');
    await rate(base, 'run-imp-7', { score: 2, verdict: 'needs_work', note: 'Always name the order number.' });
    const messages: QueueMessage[] = [];
    const queuedEnv: Env = {
      ...base,
      RUN_QUEUE: {
        send: async (message: QueueMessage) => void messages.push(message),
      } as unknown as Queue<QueueMessage>,
    };
    const queued = await queueNextFeedbackReview(queuedEnv, new Date());
    expect(queued?.status).toBe('queued');
    expect(messages).toEqual([{ type: 'feedback', reviewId: queued!.id }]);
    expect(await queueNextFeedbackReview(queuedEnv, new Date())).toBeNull();
    await executeFeedbackReview(base, queued!.id);
    const done = await pending(base);
    expect(done.data.items[0]!.status).toBe('pending');
    expect(done.data.items[0]!.proposed_instructions).toContain('Always name the order number.');
  });

  it('returns 409 when there is no new feedback to review', async () => {
    const res = await call(base, '/api/agents/support-reply/improve', 'POST');
    expect(res.status).toBe(409);
  });
});
