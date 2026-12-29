import { useEffect, useState } from 'react';
import { ArrowRight, TrendingDown, TrendingUp } from 'lucide-react';
import { RISK_POLICY } from '@shared/metrics';
import type { PerformanceResponse, Recommendation } from '@shared/types';
import { patch } from '../api';
import { deptColor, friendlyError } from '../utils';
import { ACTION_META } from '../pages/performance/meta';
import { AutonomyControl } from './AutonomyControl';
import { Badge, Spinner, useToast } from './ui';

/**
 * Department check-frequency settings. Performance reports trust and
 * recommendations; this is the only place where the setting changes.
 */
export function DepartmentChecks({
  departments,
  windowLabel,
  onChanged,
  onNavigate,
}: {
  departments: PerformanceResponse['departments'];
  windowLabel: string;
  onChanged: () => void;
  onNavigate: (path: string) => void;
}) {
  const toast = useToast();
  const [applying, setApplying] = useState<string | null>(null);
  const [optimistic, setOptimistic] = useState<Record<string, number>>({});

  useEffect(() => {
    setOptimistic({});
  }, [departments]);

  async function applyRecommendation(deptId: string, rec: Recommendation) {
    setApplying(deptId);
    try {
      await patch(`/api/departments/${deptId}`, { autonomy: rec.suggested_autonomy });
      setOptimistic((prev) => ({ ...prev, [deptId]: rec.suggested_autonomy }));
      toast.success(`Autonomy is now ${rec.suggested_autonomy}%.`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setApplying(null);
    }
  }

  return (
    <section className="card trust-card" id="department-checks" aria-label="Department checks">
      <div className="trust-card-head">
        <div>
          <div className="card-kicker">Configuration</div>
          <h2 className="card-title" style={{ fontSize: 22 }}>
            How closely each department is checked
          </h2>
        </div>
        <span className="muted" style={{ fontSize: 12, maxWidth: 470, lineHeight: 1.4 }}>
          Suggestions use the {windowLabel}. Nothing changes until you move a dial or apply a suggestion.
        </span>
      </div>
      {departments.map((dept) => {
        const rec = dept.recommendation;
        const m = dept.metrics;
        const c = deptColor(dept.id);
        const risk = RISK_POLICY[dept.id] ?? { label: 'Moderate cost of error', loosenAt: 88, minSamples: 3 };
        const meta = ACTION_META[rec.action];
        const currentAutonomy = optimistic[dept.id] ?? dept.autonomy;
        const canApply =
          rec.delta !== 0 && rec.suggested_autonomy !== currentAutonomy && rec.suggested_autonomy !== dept.autonomy;
        return (
          <div className="trust-row" key={dept.id} id={`dept-check-${dept.id}`}>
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
              <AutonomyControl
                showGate
                dept={{ ...dept, autonomy: currentAutonomy }}
                disabled={applying === dept.id}
                onChanged={() => {
                  setOptimistic((prev) => {
                    const next = { ...prev };
                    delete next[dept.id];
                    return next;
                  });
                  onChanged();
                }}
              />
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
                    onClick={() => void applyRecommendation(dept.id, rec)}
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
              <div className="rec-line">
                <button
                  type="button"
                  className="card-link"
                  aria-label={`See ${dept.name} trust report`}
                  onClick={() => onNavigate(`/?dept=${dept.id}`)}
                >
                  See trust report <ArrowRight size={12} />
                </button>
              </div>
            </div>
          </div>
        );
      })}
    </section>
  );
}
