import { TrendingDown, TrendingUp } from 'lucide-react';
import { RISK_POLICY } from '@shared/metrics';
import type { PerformanceResponse, Recommendation } from '@shared/types';
import { AutonomyControl } from '../../components/AutonomyControl';
import { Badge, Spinner } from '../../components/ui';
import { deptColor } from '../../utils';
import { ACTION_META } from './meta';

export function TrustDials({
  data: { departments },
  windowLabel,
  applying,
  onApply,
  onChanged,
}: {
  data: PerformanceResponse;
  windowLabel: string;
  applying: string | null;
  onApply: (departmentId: string, rec: Recommendation) => void;
  onChanged: () => void;
}) {
  const thoughts = departments.filter(
    (d) => d.recommendation.action === 'loosen' || d.recommendation.action === 'tighten',
  );
  return (
    <section className="card trust-card" aria-label="Autonomy dials">
      <div className="trust-card-head">
        <div>
          <h2 className="card-title" style={{ fontSize: 22 }}>
            Autonomy by department
          </h2>
        </div>
        <span className="muted" style={{ fontSize: 12, maxWidth: 430, lineHeight: 1.4 }}>
          Suggestions use the {windowLabel} and change nothing until you apply them.
          {thoughts.length > 0 ? ` ${thoughts.length} suggested now.` : ' None right now.'}
        </span>
      </div>
      {departments.map((dept) => {
        const rec = dept.recommendation;
        const m = dept.metrics;
        const c = deptColor(dept.id);
        const risk = RISK_POLICY[dept.id] ?? { label: 'Moderate cost of error', loosenAt: 88, minSamples: 3 };
        const meta = ACTION_META[rec.action];
        const canApply = rec.delta !== 0 && rec.suggested_autonomy !== dept.autonomy;
        return (
          <div className="trust-row" key={dept.id} id={`dial-${dept.id}`}>
            <div className="trust-dept">
              <div className="trust-dept-name">
                <span className="swatch" style={{ background: c.bg }} />
                {dept.name}
              </div>
              <div className="risk-label">
                <span className="trust-pct" title="60% average rating, 40% share of requests you approved">
                  {rec.trust_score}
                  <small>/100 trust</small>
                </span>
              </div>
              <div className="risk-label">
                Raise at {risk.loosenAt}, after {risk.minSamples} ratings or decisions
              </div>
            </div>

            <div>
              <AutonomyControl showGate dept={dept} onChanged={onChanged} />
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 }}>
                <Badge tone="neutral">
                  {m.runs} run{m.runs === 1 ? '' : 's'}
                </Badge>
                <Badge tone="neutral">{m.evaluations} rated</Badge>
                <Badge tone="neutral">{m.approvals_decided} decided</Badge>
              </div>
            </div>

            <div className="trust-side">
              <div className="trust-side-top">
                <Badge tone={meta.tone}>{meta.label}</Badge>
                <span className="mini-stat">
                  Quality <strong>{m.avg_quality === null ? '—' : `${m.avg_quality.toFixed(1)}/5`}</strong>
                </span>
                <span className="mini-stat">
                  Approved <strong>{m.approval_rate === null ? '—' : `${Math.round(m.approval_rate)}%`}</strong>
                </span>
              </div>
              <div className="rec-line">
                <span className="rec-title">{rec.title}</span>
                {canApply ? (
                  <button
                    type="button"
                    className="btn btn-sm btn-primary"
                    onClick={() => onApply(dept.id, rec)}
                    disabled={applying !== null}
                  >
                    {applying === dept.id ? (
                      <Spinner size={12} />
                    ) : rec.delta > 0 ? (
                      <TrendingUp size={13} />
                    ) : (
                      <TrendingDown size={13} />
                    )}
                    Apply {rec.delta > 0 ? `+${rec.delta}` : rec.delta} → {rec.suggested_autonomy}%
                  </button>
                ) : null}
              </div>
              <div className="rec-detail">{rec.detail}</div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
