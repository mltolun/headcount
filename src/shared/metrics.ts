import type { DayPoint, Metrics, Recommendation } from './types';

const round1 = (n: number) => Math.round(n * 10) / 10;
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Totals for one department on one UTC day, by the day the run was created. */
export interface MetricBucket {
  department_id: string;
  date: string;
  runs: number;
  completed: number;
  failed: number;
  rejected: number;
  cancelled: number;
  waiting: number;
  active: number;
  approved: number;
  declined: number;
  pending: number;
  gates: number;
  spot_checks: number;
  /** Completed without ever needing an approval. */
  straight_through: number;
  score_sum: number;
  score_count: number;
  latency_sum: number;
  latency_count: number;
  cost_usd: number;
  tokens: number;
}

/** Pure metrics calculation. All percentages are 0–100, null when there is no denominator. */
export function computeMetrics(buckets: MetricBucket[]): Metrics {
  const sum = (key: Exclude<keyof MetricBucket, 'department_id' | 'date'>) => buckets.reduce((s, b) => s + b[key], 0);
  const runs = sum('runs');
  const completed = sum('completed');
  const failed = sum('failed');
  const rejected = sum('rejected');
  // Cancelling is the owner's choice, so it does not count against the success rate.
  const terminal = completed + failed + rejected;
  const approved = sum('approved');
  const decided = approved + sum('declined');
  const scores = sum('score_count');
  const latencies = sum('latency_count');
  return {
    runs,
    completed,
    failed,
    rejected,
    cancelled: sum('cancelled'),
    waiting: sum('waiting'),
    active: sum('active'),
    success_rate: terminal ? round1((completed / terminal) * 100) : null,
    approval_rate: decided ? round1((approved / decided) * 100) : null,
    approvals_decided: decided,
    approvals_approved: approved,
    approvals_pending: sum('pending'),
    gated_runs: sum('gates'),
    spot_checks: sum('spot_checks'),
    straight_through_rate: runs ? round1((sum('straight_through') / runs) * 100) : null,
    avg_quality: scores ? round2(sum('score_sum') / scores) : null,
    evaluations: scores,
    avg_latency_ms: latencies ? Math.round(sum('latency_sum') / latencies) : null,
    cost_usd: round2(sum('cost_usd')),
    tokens: sum('tokens'),
  };
}

/**
 * Trust score blends judged output quality (60%) with how often the owner accepts
 * what the department asks for (40%). Neutral priors (70 / 80) avoid punishing a
 * department for having no evaluations yet.
 */
export function trustScore(m: Pick<Metrics, 'avg_quality' | 'approval_rate'>): number {
  const quality = m.avg_quality === null ? 70 : (m.avg_quality / 5) * 100;
  const acceptance = m.approval_rate === null ? 80 : m.approval_rate;
  return Math.round(quality * 0.6 + acceptance * 0.4);
}

/** Higher-cost mistakes earn a wider safety margin before checks are loosened. */
export const RISK_POLICY: Record<string, { loosenAt: number; minSamples: number; label: string }> = {
  support: { loosenAt: 85, minSamples: 3, label: 'A customer is unhappy' },
  content: { loosenAt: 88, minSamples: 4, label: 'The mistake is public' },
  sales: { loosenAt: 90, minSamples: 4, label: 'You promise the wrong price' },
  research: { loosenAt: 82, minSamples: 2, label: 'Little; it only reads' },
  finance: { loosenAt: 94, minSamples: 6, label: 'Money is lost' },
};

export function recommend(
  departmentId: string,
  currentAutonomy: number,
  m: Pick<Metrics, 'avg_quality' | 'approval_rate' | 'evaluations' | 'approvals_decided' | 'runs'>,
  risk: { loosenAt: number; minSamples: number; label: string } = RISK_POLICY[departmentId] ?? {
    loosenAt: 88,
    minSamples: 3,
    label: 'A customer is unhappy',
  },
): Recommendation {
  const score = trustScore(m);
  const qualitySamples = m.evaluations;
  const decisionSamples = m.approvals_decided;
  const sampleSize = qualitySamples + decisionSamples;
  const clamp = (n: number) => Math.max(0, Math.min(100, n));
  const base = { current_autonomy: currentAutonomy, trust_score: score, sample_size: sampleSize };

  const lowAcceptance = m.approval_rate !== null && m.approval_rate < 70 && decisionSamples >= 2;
  const lowQuality = m.avg_quality !== null && m.avg_quality < 3.2 && qualitySamples >= 2;

  if (lowAcceptance || lowQuality) {
    const delta = -10;
    const reason = lowAcceptance
      ? `You approved only ${m.approval_rate}% of requests.`
      : `The average rating is ${m.avg_quality} out of 5.`;
    return {
      ...base,
      action: 'tighten',
      delta,
      suggested_autonomy: clamp(currentAutonomy + delta),
      title: 'Lower autonomy',
      detail: `${reason} Check more of its work for now.`,
    };
  }

  if (currentAutonomy >= 100) {
    return {
      ...base,
      action: 'hold',
      delta: 0,
      suggested_autonomy: 100,
      title: 'Already at 100%',
      detail:
        m.approval_rate === null || m.approval_rate >= 85
          ? 'Ordinary work is never spot-checked. Keep rating it.'
          : `You approved ${m.approval_rate}% of requests. Watch the next few.`,
    };
  }

  if (sampleSize < risk.minSamples) {
    return {
      ...base,
      action: 'observe',
      delta: 0,
      suggested_autonomy: currentAutonomy,
      title: 'Not enough ratings yet',
      detail: `Needs ${risk.minSamples - sampleSize} more rating${risk.minSamples - sampleSize === 1 ? '' : 's'} or decision${risk.minSamples - sampleSize === 1 ? '' : 's'}.`,
    };
  }

  if (score >= risk.loosenAt) {
    const delta = 5;
    return {
      ...base,
      action: 'loosen',
      delta,
      suggested_autonomy: clamp(currentAutonomy + delta),
      title: 'Raise autonomy',
      detail: `The score is ${score}, and it needed ${risk.loosenAt}. You can check less of its work.`,
    };
  }

  return {
    ...base,
    action: 'hold',
    delta: 0,
    suggested_autonomy: currentAutonomy,
    title: 'Keep as it is',
    detail: `The score is ${score}. It needs ${risk.loosenAt} before you check less.`,
  };
}

/** Build a zero-filled daily trend (UTC) for the last `days` days, oldest first. */
export function buildTrend(buckets: MetricBucket[], days: number, now = new Date()): DayPoint[] {
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Array.from({ length: days }, (_, i) => {
    const date = new Date(today - (days - 1 - i) * 86400_000).toISOString().slice(0, 10);
    const m = computeMetrics(buckets.filter((b) => b.date === date));
    return {
      date,
      runs: m.runs,
      completed: m.completed,
      failed: m.failed,
      rejected: m.rejected,
      approvals: m.approvals_decided + m.approvals_pending,
      avg_quality: m.avg_quality,
    };
  });
}
