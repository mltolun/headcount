import { describe, expect, it } from 'vitest';
import {
  RISK_POLICY,
  buildTrend,
  computeMetrics,
  recommend,
  trustScore,
  type MetricBucket,
} from '../src/shared/metrics';

const bucket = (over: Partial<MetricBucket> = {}): MetricBucket => ({
  department_id: 'support',
  date: '2026-12-20',
  runs: 0,
  completed: 0,
  failed: 0,
  rejected: 0,
  cancelled: 0,
  waiting: 0,
  active: 0,
  approved: 0,
  declined: 0,
  pending: 0,
  gates: 0,
  spot_checks: 0,
  straight_through: 0,
  score_sum: 0,
  score_count: 0,
  latency_sum: 0,
  latency_count: 0,
  cost_usd: 0,
  tokens: 0,
  ...over,
});

describe('computeMetrics', () => {
  it('returns zeros and null rates when there is no work', () => {
    expect(computeMetrics([])).toMatchObject({
      runs: 0,
      cost_usd: 0,
      tokens: 0,
      success_rate: null,
      approval_rate: null,
      avg_quality: null,
      avg_latency_ms: null,
      straight_through_rate: null,
    });
  });

  it('adds up buckets before calculating rates and averages', () => {
    const m = computeMetrics([
      bucket({
        runs: 4,
        completed: 2,
        failed: 1,
        active: 1,
        approved: 1,
        gates: 1,
        straight_through: 1,
        score_sum: 4,
        score_count: 1,
        latency_sum: 6000,
        latency_count: 3,
        cost_usd: 0.04,
        tokens: 700,
      }),
      bucket({
        date: '2026-12-19',
        runs: 1,
        waiting: 1,
        pending: 1,
        spot_checks: 1,
        score_sum: 5,
        score_count: 1,
        latency_sum: 2000,
        latency_count: 1,
        cost_usd: 0.02,
        tokens: 150,
      }),
    ]);
    expect(m).toMatchObject({
      runs: 5,
      success_rate: 66.7,
      approval_rate: 100,
      approvals_decided: 1,
      approvals_pending: 1,
      gated_runs: 1,
      spot_checks: 1,
      straight_through_rate: 20,
      avg_quality: 4.5,
      evaluations: 2,
      avg_latency_ms: 2000,
      cost_usd: 0.06,
      tokens: 850,
    });
  });

  it('keeps cancelled runs out of the success rate', () => {
    expect(computeMetrics([bucket({ runs: 3, completed: 2, cancelled: 1 })])).toMatchObject({
      success_rate: 100,
      cancelled: 1,
      failed: 0,
    });
  });
});

describe('trustScore', () => {
  it('uses neutral priors for thin evidence', () => {
    // 70 quality prior * 0.6 + 80 acceptance prior * 0.4 = 74
    expect(trustScore({ avg_quality: null, approval_rate: null })).toBe(74);
  });

  it('blends quality at 60% and acceptance at 40%', () => {
    expect(trustScore({ avg_quality: 5, approval_rate: 100 })).toBe(100);
    expect(trustScore({ avg_quality: 4.5, approval_rate: 75 })).toBe(84);
    expect(trustScore({ avg_quality: 3, approval_rate: 50 })).toBe(56);
    expect(trustScore({ avg_quality: 0, approval_rate: 0 })).toBe(0);
  });

  it('treats a missing rating or decision as its own prior, not zero', () => {
    expect(trustScore({ avg_quality: 5, approval_rate: null })).toBe(Math.round(100 * 0.6 + 80 * 0.4));
    expect(trustScore({ avg_quality: null, approval_rate: 100 })).toBe(Math.round(70 * 0.6 + 100 * 0.4));
  });
});

describe('recommend', () => {
  const metrics = (over: Partial<Parameters<typeof recommend>[2]> = {}) => ({
    avg_quality: 4.8,
    approval_rate: 95,
    evaluations: 5,
    approvals_decided: 5,
    runs: 10,
    ...over,
  });

  it('observes while evidence is thin', () => {
    const rec = recommend('support', 80, metrics({ evaluations: 1, approvals_decided: 1 }));
    expect(rec.action).toBe('observe');
    expect(rec.delta).toBe(0);
    expect(rec.suggested_autonomy).toBe(80);
    expect(rec.detail).toContain('Needs 1 more rating');
  });

  it('loosens by 5 when trust clears the department bar with enough evidence', () => {
    const rec = recommend('support', 80, metrics());
    expect(rec.action).toBe('loosen');
    expect(rec.delta).toBe(5);
    expect(rec.suggested_autonomy).toBe(85);
    expect(rec.trust_score).toBe(Math.round((4.8 / 5) * 100 * 0.6 + 95 * 0.4));
    expect(rec.sample_size).toBe(10);
  });

  it('never suggests autonomy above 100', () => {
    const rec = recommend('support', 98, metrics());
    expect(rec.action).toBe('loosen');
    expect(rec.suggested_autonomy).toBe(100);
  });

  it('holds at 100 without asking for more', () => {
    const rec = recommend('research', 100, metrics());
    expect(rec.action).toBe('hold');
    expect(rec.delta).toBe(0);
  });

  it('tightens by 10 on weak approval acceptance', () => {
    const rec = recommend('content', 60, metrics({ approval_rate: 50, approvals_decided: 4 }));
    expect(rec.action).toBe('tighten');
    expect(rec.delta).toBe(-10);
    expect(rec.suggested_autonomy).toBe(50);
    expect(rec.detail).toContain('50%');
  });

  it('tightens by 10 on weak quality', () => {
    const rec = recommend('content', 15, metrics({ avg_quality: 2.4, evaluations: 3 }));
    expect(rec.action).toBe('tighten');
    expect(rec.suggested_autonomy).toBe(5);
    expect(rec.detail).toContain('2.4 out of 5');
  });

  it('does not tighten from a single bad decision or rating', () => {
    const oneDecision = recommend('content', 60, metrics({ approval_rate: 0, approvals_decided: 1, evaluations: 0 }));
    const oneRating = recommend('content', 60, metrics({ avg_quality: 1, evaluations: 1, approvals_decided: 0 }));
    expect(oneDecision.action).toBe('observe');
    expect(oneRating.action).toBe('observe');
  });

  it('holds when trust is below the bar but nothing is wrong', () => {
    const rec = recommend(
      'finance',
      15,
      metrics({ avg_quality: 4.2, approval_rate: 85, evaluations: 6, approvals_decided: 6 }),
    );
    expect(rec.action).toBe('hold');
    expect(rec.delta).toBe(0);
    expect(rec.suggested_autonomy).toBe(15);
  });

  it('applies a higher bar to finance than to research', () => {
    // 4.25/5 quality -> 85 * 0.6 = 51; 85 acceptance -> 34; trust = 85.
    const m = metrics({ avg_quality: 4.25, approval_rate: 85, evaluations: 6, approvals_decided: 6 });
    expect(recommend('finance', 15, m).action).toBe('hold'); // bar 94
    expect(recommend('research', 95, m).action).toBe('loosen'); // bar 82
  });
});

describe('RISK_POLICY', () => {
  it('covers all five departments and asks more evidence of higher-risk ones', () => {
    expect(Object.keys(RISK_POLICY).sort()).toEqual(['content', 'finance', 'research', 'sales', 'support']);
    expect(RISK_POLICY.finance!.loosenAt).toBeGreaterThan(RISK_POLICY.research!.loosenAt);
    expect(RISK_POLICY.finance!.minSamples).toBeGreaterThanOrEqual(RISK_POLICY.support!.minSamples);
  });
});

describe('buildTrend', () => {
  const now = new Date('2026-12-20T15:00:00.000Z');

  it('zero-fills every day in UTC, oldest first', () => {
    const trend = buildTrend([], 3, now);
    expect(trend.map((d) => d.date)).toEqual(['2026-12-18', '2026-12-19', '2026-12-20']);
    expect(trend.every((d) => d.runs === 0 && d.avg_quality === null)).toBe(true);
  });

  it('combines departments per day and ignores days outside the range', () => {
    const trend = buildTrend(
      [
        bucket({ date: '2026-12-18', runs: 1, completed: 1, approved: 1, score_sum: 9, score_count: 2 }),
        bucket({ date: '2026-12-18', department_id: 'sales', runs: 1, failed: 1 }),
        bucket({ date: '2026-12-10', runs: 9 }),
        bucket({ runs: 1, rejected: 1, score_sum: 2, score_count: 1 }),
      ],
      3,
      now,
    );
    expect(trend[0]).toMatchObject({ runs: 2, completed: 1, failed: 1, approvals: 1, avg_quality: 4.5 });
    expect(trend[1]).toMatchObject({ runs: 0, avg_quality: null });
    expect(trend[2]).toMatchObject({ runs: 1, rejected: 1, avg_quality: 2 });
  });
});
