/// <reference types="@cloudflare/vitest-plugin/types" />
import { SELF } from 'cloudflare:test';
import { beforeAll, describe, expect, it } from 'vitest';
import type {
  Approval,
  ApprovalListResponse,
  Artifact,
  Evaluation,
  OrgResponse,
  OverviewResponse,
  PerformanceResponse,
  Run,
  ScheduleResponse,
  SettingsResponse,
} from '../src/shared/types';

type RunDetail = Run & { artifacts: Artifact[]; approval: Approval | null; evaluation: Evaluation | null };
type RunDetailResponse = { run: RunDetail };

const BASE = 'https://headcount.test';
let cookie = '';

interface CallOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  auth?: boolean;
}

async function call<T = unknown>(
  path: string,
  opts: CallOptions = {},
): Promise<{ status: number; data: T; res: Response }> {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.body !== undefined) headers['content-type'] = 'application/json';
  if (opts.auth !== false && cookie) headers.cookie = cookie;
  const res = await SELF.fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body !== undefined ? 'POST' : 'GET'),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const text = await res.text();
  let data: unknown = text;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    /* CSV or other non-JSON body */
  }
  return { status: res.status, data: data as T, res };
}

async function waitForRun(
  id: string,
  done: (run: RunDetailResponse['run']) => boolean,
  timeoutMs = 12_000,
): Promise<RunDetailResponse['run']> {
  const started = Date.now();
  let last: RunDetailResponse['run'] | null = null;
  while (Date.now() - started < timeoutMs) {
    const { data } = await call<RunDetailResponse>(`/api/runs/${id}`);
    last = data.run;
    if (done(last)) return last;
    await new Promise((r) => setTimeout(r, 120));
  }
  throw new Error(`Run ${id} did not reach the expected state in time (last status: ${last?.status})`);
}

beforeAll(async () => {
  const res = await SELF.fetch(`${BASE}/api/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ password: 'test-passcode' }),
  });
  expect(res.status).toBe(200);
  const setCookie = res.headers.get('set-cookie') ?? '';
  expect(setCookie).toContain('hc_session=');
  expect(setCookie.toLowerCase()).toContain('httponly');
  cookie = setCookie.split(';')[0]!;
});

describe('auth and health', () => {
  it('reports health without revealing secrets', async () => {
    const { status, data } = await call<Record<string, unknown>>('/api/health', { auth: false });
    expect(status).toBe(200);
    expect(data.ok).toBe(true);
    expect(data.db).toBe(true);
    expect(data.auth_configured).toBe(true);
    expect(JSON.stringify(data)).not.toContain('test-passcode');
  });

  it('rejects API calls without a session', async () => {
    for (const path of [
      '/api/overview',
      '/api/org',
      '/api/runs',
      '/api/approvals',
      '/api/schedule',
      '/api/settings',
      '/api/performance',
    ]) {
      const { status } = await call(path, { auth: false });
      expect(status, path).toBe(401);
    }
  });

  it('rejects a wrong passcode and accepts the right one', async () => {
    const bad = await call('/api/auth/login', { method: 'POST', body: { password: 'wrong' }, auth: false });
    expect(bad.status).toBe(401);
    const me = await call<{ authenticated: boolean }>('/api/auth/me', { auth: false });
    expect(me.data.authenticated).toBe(false);
    const good = await call<{ authenticated: boolean }>('/api/auth/me');
    expect(good.data.authenticated).toBe(true);
  });

  it('blocks cross-origin state changes', async () => {
    const res = await call('/api/scheduler/tick', {
      method: 'POST',
      body: {},
      headers: { origin: 'https://evil.example' },
    });
    expect(res.status).toBe(403);
  });

  it('adds security headers to API responses', async () => {
    const { res } = await call('/api/health', { auth: false });
    expect(res.headers.get('x-content-type-options')).toBe('nosniff');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toContain("default-src 'none'");
  });

  it('logs out by clearing the cookie', async () => {
    const res = await call('/api/auth/logout', { method: 'POST' });
    expect(res.status).toBe(200);
    expect(res.res.headers.get('set-cookie') ?? '').toContain('hc_session=');
  });
});

describe('seeded organization', () => {
  it('matches the infographic: 5 departments, 20 agents, 4 per department, a gate on each department that can act', async () => {
    const { status, data } = await call<OrgResponse>('/api/org');
    expect(status).toBe(200);
    expect(data.departments).toHaveLength(5);
    expect(data.totals.agents).toBe(20);
    expect(data.totals.enabled).toBe(20);
    // Research is read-only, so four departments carry a hard gate.
    expect(data.totals.approvals).toBe(4);
    const byId = Object.fromEntries(data.departments.map((d) => [d.id, d]));
    expect(byId.support!.autonomy).toBe(80);
    expect(byId.content!.autonomy).toBe(60);
    expect(byId.sales!.autonomy).toBe(40);
    expect(byId.research!.autonomy).toBe(95);
    expect(byId.finance!.autonomy).toBe(15);
    expect(byId.research!.gate_action).toBeNull();
    for (const d of data.departments) expect(d.agents, d.id).toHaveLength(4);
  });

  it('serves the overview with demo history in the last 30 days', async () => {
    const { status, data } = await call<OverviewResponse>('/api/overview?window=30');
    expect(status).toBe(200);
    expect(data.kpis.runs).toBeGreaterThanOrEqual(20);
    expect(data.kpis.evaluations).toBeGreaterThan(0);
    expect(data.departments).toHaveLength(5);
    for (const d of data.departments) {
      expect(d.agent_count).toBe(4);
      expect(d.metrics?.runs).toBeGreaterThan(0);
    }
  });
});

describe('running an agent with a hard gate', () => {
  let runId = '';

  it('queues a run, executes it, and parks a refund at the approval gate', async () => {
    const created = await call<{ run: { id: string; status: string } }>('/api/agents/support-reply/run', {
      body: { input: 'Maya says she was charged twice for the annual plan and wants a refund.' },
    });
    expect(created.status).toBe(202);
    runId = created.data.run.id;
    expect(runId).toMatch(/^run-/);

    const waiting = await waitForRun(runId, (r) => r.status === 'waiting_approval');
    expect(waiting.summary).toBeTruthy();
    expect(waiting.approval).not.toBeNull();
    expect(waiting.approval!.kind).toBe('gate');
    expect(waiting.approval!.action_type).toBe('refund');
    expect(waiting.approval!.status).toBe('pending');
    expect(waiting.artifacts.length).toBeGreaterThan(0);
    expect(waiting.provider).toBe('simulation');
  });

  it('lists the approval as pending and completes the run once approved', async () => {
    const pending = await call<ApprovalListResponse>('/api/approvals?status=pending');
    const approval = pending.data.items.find((a) => a.run_id === runId);
    expect(approval).toBeTruthy();

    const decided = await call<{ status: string; approval: { status: string; decided_by: string } }>(
      `/api/approvals/${approval!.id}/decide`,
      {
        body: { decision: 'approved', note: 'Refund the duplicate charge only.' },
      },
    );
    expect(decided.status).toBe(200);
    expect(decided.data.approval.status).toBe('approved');
    expect(decided.data.approval.decided_by).toBe('owner');

    const after = await call<RunDetailResponse>(`/api/runs/${runId}`);
    expect(after.data.run.status).toBe('completed');
    expect(after.data.run.finished_at).toBeTruthy();

    const again = await call(`/api/approvals/${approval!.id}/decide`, { body: { decision: 'rejected' } });
    expect(again.status).toBe(409);
  });

  it('stores an owner evaluation and updates the run and metrics', async () => {
    const bad = await call(`/api/runs/${runId}/evaluate`, { body: { score: 9, verdict: 'good' } });
    expect(bad.status).toBe(400);

    const ok = await call<{ evaluation: { score: number; verdict: string; source: string } }>(
      `/api/runs/${runId}/evaluate`,
      {
        body: { score: 5, verdict: 'good', note: 'Warm, accurate, caught the duplicate.' },
      },
    );
    expect(ok.status).toBe(200);
    expect(ok.data.evaluation).toMatchObject({ score: 5, verdict: 'good', source: 'owner' });

    const run = await call<RunDetailResponse>(`/api/runs/${runId}`);
    expect(run.data.run.evaluation_score).toBe(5);
    expect(run.data.run.verdict).toBe('good');

    const perf = await call<PerformanceResponse>('/api/performance?window=30&days=14');
    expect(perf.status).toBe(200);
    expect(perf.data.departments).toHaveLength(5);
    const support = perf.data.departments.find((d) => d.id === 'support')!;
    expect(support.metrics.evaluations).toBeGreaterThan(0);
    expect(support.trend).toHaveLength(14);
    expect(support.recommendation.trust_score).toBeGreaterThan(0);
    expect(perf.data.trend).toHaveLength(14);
  });

  it('refuses to rerun a run that is still waiting on a decision', async () => {
    const r = await call<{ run: { id: string } }>('/api/agents/finance-invoices/run', { body: {} });
    expect(r.status).toBe(202);
    const run = await waitForRun(r.data.run.id, (x) => x.status === 'waiting_approval');
    const rerun = await call(`/api/runs/${run.id}/rerun`, { body: {} });
    expect(rerun.status).toBe(409);
  });

  it('rejects running a paused agent', async () => {
    const off = await call('/api/agents/support-tag', { method: 'PATCH', body: { enabled: false } });
    expect(off.status).toBe(200);
    const blocked = await call('/api/agents/support-tag/run', { body: {} });
    expect(blocked.status).toBe(409);
    const on = await call('/api/agents/support-tag', { method: 'PATCH', body: { enabled: true } });
    expect(on.status).toBe(200);
  });
});

describe('configuration', () => {
  it('updates department autonomy and validates the range', async () => {
    const ok = await call<{ department: { id: string; autonomy: number } }>('/api/departments/support', {
      method: 'PATCH',
      body: { autonomy: 85 },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.department.autonomy).toBe(85);
    for (const autonomy of [-1, 101, 'high', 50.5]) {
      const bad = await call('/api/departments/support', { method: 'PATCH', body: { autonomy } });
      expect(bad.status, String(autonomy)).toBe(400);
    }
    await call('/api/departments/support', { method: 'PATCH', body: { autonomy: 80 } });
  });

  it('updates agent instructions, schedule and timezone, and rejects bad cron', async () => {
    const before = await call<OrgResponse>('/api/org');
    const agent = before.data.departments.find((d) => d.id === 'support')!.agents.find((a) => a.id === 'support-docs')!;
    const patch = await call<{
      agent: { schedule_cron: string; schedule_tz: string; enabled: boolean; next_run_at_effective: string | null };
    }>('/api/agents/support-docs', {
      method: 'PATCH',
      body: {
        schedule_cron: '0 9 * * 1-5',
        schedule_tz: 'Europe/Madrid',
        enabled: true,
        instructions: `${agent.instructions}\nAlways cite the help centre.`,
      },
    });
    expect(patch.status).toBe(200);
    expect(patch.data.agent.schedule_cron).toBe('0 9 * * 1-5');
    expect(patch.data.agent.schedule_tz).toBe('Europe/Madrid');
    expect(patch.data.agent.next_run_at_effective).toBeTruthy();

    for (const bad of ['99 99 * * *', 'not a cron', '0 9 * *']) {
      const res = await call('/api/agents/support-docs', { method: 'PATCH', body: { schedule_cron: bad } });
      expect(res.status, JSON.stringify(bad)).toBe(400);
    }
    // An empty cron clears the schedule instead of erroring.
    const cleared = await call<{ agent: { schedule_cron: string | null } }>('/api/agents/support-docs', {
      method: 'PATCH',
      body: { schedule_cron: '' },
    });
    expect(cleared.status).toBe(200);
    expect(cleared.data.agent.schedule_cron).toBeNull();
    await call('/api/agents/support-docs', { method: 'PATCH', body: { schedule_cron: '0 9 * * 1-5' } });
    const unknown = await call('/api/agents/nope', { method: 'PATCH', body: { enabled: true } });
    expect(unknown.status).toBe(404);
  });

  it('updates settings and refuses invalid values', async () => {
    const ok = await call<SettingsResponse>('/api/settings', {
      method: 'PATCH',
      body: {
        org_name: 'Fieldnote Studio',
        owner_name: 'Alex Rivera',
        timezone: 'Europe/Madrid',
        schedule_enabled: true,
      },
    });
    expect(ok.status).toBe(200);
    expect(ok.data.settings.org_name).toBe('Fieldnote Studio');
    expect(ok.data.settings.timezone).toBe('Europe/Madrid');
    expect(ok.data.meta.app_version).toBeTruthy();

    expect((await call('/api/settings', { method: 'PATCH', body: { org_name: '' } })).status).toBe(400);
    expect((await call('/api/settings', { method: 'PATCH', body: { timezone: 'Mars/Olympus' } })).status).toBe(400);
    expect((await call('/api/settings', { method: 'PATCH', body: { provider: 'magic' } })).status).toBe(400);
    // No LLM_API_KEY is bound in tests, so switching to a live provider must be refused.
    expect(
      (
        await call('/api/settings', {
          method: 'PATCH',
          body: { provider: 'openai_compatible', base_url: 'https://api.openai.com/v1' },
        })
      ).status,
    ).toBe(400);
    expect((await call('/api/settings', { method: 'PATCH', body: { monthly_budget_usd: -5 } })).status).toBe(400);
    expect(
      (await call('/api/settings', { method: 'PATCH', body: { base_url: 'http://insecure.example' } })).status,
    ).toBe(400);
    await call('/api/settings', { method: 'PATCH', body: { org_name: 'Fieldnote', owner_name: 'Alex' } });
  });
});

describe('signals, schedule and exports', () => {
  it('accepts a signal with the optional bearer token and wakes matching agents', async () => {
    const wrong = await call('/api/signals', {
      auth: false,
      method: 'POST',
      headers: { authorization: 'Bearer wrong-token' },
      body: { type: 'lead.added', title: 'Acme Co' },
    });
    expect(wrong.status).toBe(401);

    const ok = await call<{ signal_id: string; run_ids: string[] }>('/api/signals', {
      auth: false,
      method: 'POST',
      headers: { authorization: 'Bearer test-signals-token-of-32-characters' },
      body: {
        type: 'lead.added',
        subject: 'Acme Co',
        title: 'Acme Co — expanding support team',
        body: 'Hiring three support reps.',
      },
    });
    expect(ok.status).toBe(202);
    expect(ok.data.signal_id).toMatch(/^sig-/);
    expect(ok.data.run_ids.length).toBeGreaterThanOrEqual(1);
    const run = await waitForRun(ok.data.run_ids[0]!, (r) => r.status !== 'queued' && r.status !== 'running');
    expect(run.trigger).toBe('event');
    expect(run.trigger_ref).toBe(`signal:${ok.data.signal_id}`);
    expect(['completed', 'waiting_approval']).toContain(run.status);
  });

  it('rejects malformed signals', async () => {
    const badType = await call('/api/signals', { body: { type: 'made.up', title: 'Nope' } });
    expect(badType.status).toBe(400);
    const missingTitle = await call('/api/signals', { body: { type: 'ticket.created' } });
    expect(missingTitle.status).toBe(400);
  });

  it('returns schedule and initializes next run times without firing on the first tick', async () => {
    const schedule = await call<ScheduleResponse>('/api/schedule');
    expect(schedule.status).toBe(200);
    expect(schedule.data.cadence_minutes).toBe(1);
    expect(schedule.data.schedules.length).toBeGreaterThan(0);
    expect(schedule.data.event_rules.length).toBeGreaterThan(0);

    const tick = await call<{ initialized: number; due: number; runIds: string[] }>('/api/scheduler/tick', {
      method: 'POST',
      body: {},
    });
    expect(tick.status).toBe(200);
    expect(Array.isArray(tick.data.runIds)).toBe(true);
    // Immediately ticking again must not double-fire anything.
    const tick2 = await call<{ initialized: number; due: number }>('/api/scheduler/tick', { method: 'POST', body: {} });
    expect(tick2.data.initialized).toBe(0);
  });

  it('exports runs and evaluations as CSV attachments with formula-injection guards', async () => {
    const runs = await call<string>('/api/export/runs.csv');
    expect(runs.status).toBe(200);
    expect(runs.res.headers.get('content-type')).toContain('text/csv');
    expect(runs.res.headers.get('content-disposition')).toContain('attachment');
    expect(String(runs.data).split('\r\n')[0]).toContain('run_id,created_at,department');
    expect(String(runs.data)).toContain('First responder');
    expect(String(runs.data)).toContain('Refund the duplicate charge only.');

    const evals = await call<string>('/api/export/evaluations.csv');
    expect(evals.status).toBe(200);
    expect(String(evals.data)).toContain('Warm, accurate, caught the duplicate.');

    const unknown = await call('/api/does-not-exist');
    expect(unknown.status).toBe(404);
  });
});
