import { ArrowRight } from 'lucide-react';
import type { PerformanceResponse } from '@shared/types';
import { Badge } from '../../components/ui';
import { deptColor, formatLatency, formatPct, formatUsd } from '../../utils';
import { ACTION_META } from './meta';

export function Scorecards({
  departments,
  onNavigate,
}: {
  departments: PerformanceResponse['departments'];
  onNavigate: (path: string) => void;
}) {
  return (
    <div className="scorecard-grid">
      {departments.map((dept) => {
        const m = dept.metrics;
        const c = deptColor(dept.id);
        const meta = ACTION_META[dept.recommendation.action];
        return (
          <article className="card scorecard" key={dept.id}>
            <div className="scorecard-head">
              <div className="scorecard-name">
                <span className="scorecard-swatch" style={{ background: c.bg }} />
                {dept.name}
              </div>
              <Badge tone={meta.tone}>{meta.label}</Badge>
            </div>
            <div className="stat-row">
              <span>Runs</span>
              <strong>{m.runs}</strong>
            </div>
            <div className="stat-row">
              <span>Completed</span>
              <strong>
                {m.completed} ({m.success_rate === null ? '—' : formatPct(m.success_rate)})
              </strong>
            </div>
            <div className="stat-row">
              <span>Finished alone</span>
              <strong>{m.straight_through_rate === null ? '—' : formatPct(m.straight_through_rate)}</strong>
            </div>
            <div className="stat-row">
              <span>Approved</span>
              <strong>
                {m.approval_rate === null ? '—' : formatPct(m.approval_rate)} ({m.approvals_approved}/
                {m.approvals_decided})
              </strong>
            </div>
            <div className="stat-row">
              <span>Approvals / spot checks</span>
              <strong>
                {m.gated_runs} / {m.spot_checks}
              </strong>
            </div>
            <div className="stat-row">
              <span>Average quality</span>
              <strong>
                {m.avg_quality === null ? '—' : `${m.avg_quality.toFixed(2)} / 5`} ({m.evaluations})
              </strong>
            </div>
            <div className="stat-row">
              <span>Average time</span>
              <strong>{formatLatency(m.avg_latency_ms)}</strong>
            </div>
            <div className="stat-row">
              <span>Spend</span>
              <strong>{formatUsd(m.cost_usd)}</strong>
            </div>
            <div className="scorecard-foot">
              <span className="muted" style={{ fontSize: 11.5 }}>
                {dept.autonomy}% autonomy · {m.approvals_pending ? `${m.approvals_pending} waiting` : 'nothing waiting'}
              </span>
              <button type="button" className="card-link" onClick={() => onNavigate(`/runs?department=${dept.id}`)}>
                View runs <ArrowRight size={12} />
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
