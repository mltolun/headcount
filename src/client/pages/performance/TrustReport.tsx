import { ArrowRight, TrendingDown, TrendingUp } from 'lucide-react';
import { RISK_POLICY } from '@shared/metrics';
import type { PerformanceResponse } from '@shared/types';
import { Badge } from '../../components/ui';
import { deptColor } from '../../utils';
import { ACTION_META } from './meta';

export function TrustReport({
  departments,
  windowLabel,
  onNavigate,
}: {
  departments: PerformanceResponse['departments'];
  windowLabel: string;
  onNavigate: (path: string) => void;
}) {
  return (
    <section className="card trust-card" aria-label="Trust and autonomy">
      <div className="trust-card-head">
        <div>
          <h2 className="card-title" style={{ fontSize: 22 }}>
            Trust and autonomy by department
          </h2>
        </div>
        <span className="muted" style={{ fontSize: 12, maxWidth: 470, lineHeight: 1.4 }}>
          Scores and suggestions use the {windowLabel}. This section only reports them — change how closely a department
          is checked in Organization.
        </span>
      </div>
      {departments.map((dept) => {
        const rec = dept.recommendation;
        const m = dept.metrics;
        const c = deptColor(dept.id);
        const risk = RISK_POLICY[dept.id] ?? { label: 'Moderate cost of error', loosenAt: 88, minSamples: 3 };
        const meta = ACTION_META[rec.action];
        const off = 100 - dept.autonomy;
        const caption =
          dept.autonomy >= 100
            ? 'No spot checks.'
            : off === 100
              ? 'Every run is spot-checked.'
              : `About ${off}% of ordinary runs are spot-checked.`;
        return (
          <div className="trust-row" key={dept.id} id={`trust-${dept.id}`}>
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
              <div className="trust-auto">
                <strong>{dept.autonomy}% autonomy</strong>
                {rec.delta !== 0 ? (
                  <Badge tone={meta.tone}>
                    {rec.delta > 0 ? <TrendingUp size={11} aria-hidden="true" /> : <TrendingDown size={11} />}
                    Suggested {rec.delta > 0 ? `+${rec.delta}` : rec.delta} → {rec.suggested_autonomy}%
                  </Badge>
                ) : null}
              </div>
              <div className="dial-caption">{caption}</div>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Change in Organization: ${dept.name} check frequency`}
                onClick={() => onNavigate('/organization')}
              >
                Change in Organization <ArrowRight size={13} />
              </button>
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
              </div>
              <div className="rec-detail">{rec.detail}</div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
