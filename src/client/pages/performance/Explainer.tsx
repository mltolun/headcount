import { Gauge, Lightbulb, ShieldCheck, Wrench } from 'lucide-react';
import { RISK_POLICY } from '@shared/metrics';
import type { PerformanceResponse } from '@shared/types';

export function Explainer({ departments }: { departments: PerformanceResponse['departments'] }) {
  return (
    <div className="explainer-grid">
      <section className="card card-pad">
        <h2 className="card-title">How the trust score works</h2>
        <div className="formula-box">
          <span className="formula-part">
            60% quality <em>average rating ÷ 5 × 100</em>
          </span>
          <span>+</span>
          <span className="formula-part">
            40% approved <em>approved ÷ decided × 100</em>
          </span>
          <span>=</span>
          <span className="formula-part" style={{ background: 'var(--yellow)' }}>
            Trust score
          </span>
        </div>
        <p style={{ fontSize: 13, lineHeight: 1.55, color: '#49443b', marginBottom: 10 }}>
          With no ratings yet, quality counts as 70. With no decisions yet, approved counts as 80. The riskier the
          department, the higher the score it needs:
        </p>
        <table className="risk-table">
          <thead>
            <tr>
              <th>Department</th>
              <th>Raise at</th>
              <th>Minimum evidence</th>
              <th>If it gets it wrong</th>
            </tr>
          </thead>
          <tbody>
            {departments.map((d) => {
              const risk = RISK_POLICY[d.id] ?? { loosenAt: 88, minSamples: 3, label: 'Moderate cost of error' };
              return (
                <tr key={d.id}>
                  <td>
                    <strong>{d.name}</strong>
                  </td>
                  <td>{risk.loosenAt}+</td>
                  <td>{risk.minSamples} ratings or decisions</td>
                  <td>{risk.label}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div className="note-card" style={{ marginTop: 12 }}>
          Headcount suggests raising autonomy by 5 once the score is reached, and lowering it by 10 when you approve
          fewer than 70% of requests or the average rating falls below 3.2.
        </div>
      </section>

      <section className="card card-pad">
        <h2 className="card-title">What autonomy changes</h2>
        <div className="check-list" style={{ marginTop: 12 }}>
          <div className="check-row">
            <span className="check-icon warn">
              <ShieldCheck size={13} />
            </span>
            <span className="check-body">
              <strong>Risky work always asks</strong>
              <span>
                Work that needs your approval waits for you at any setting. Research only reads, so it has nothing to
                approve.
              </span>
            </span>
          </div>
          <div className="check-row">
            <span className="check-icon ok">
              <Gauge size={13} />
            </span>
            <span className="check-body">
              <strong>The dial sets spot checks</strong>
              <span>At 80%, about one ordinary run in five waits for you. At 15%, most do.</span>
            </span>
          </div>
          <div className="check-row">
            <span className="check-icon">
              <Wrench size={13} />
            </span>
            <span className="check-body">
              <strong>Retries cannot dodge a check</strong>
              <span>Whether a run is checked depends on its ID, so trying again gives the same answer.</span>
            </span>
          </div>
          <div className="check-row">
            <span className="check-icon">
              <Lightbulb size={13} />
            </span>
            <span className="check-body">
              <strong>Ratings count more than approvals</strong>
              <span>Ratings make up 60% of the score, and approvals 40%.</span>
            </span>
          </div>
        </div>
      </section>
    </div>
  );
}
