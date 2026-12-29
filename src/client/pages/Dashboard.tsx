import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowDownToLine,
  ArrowRight,
  CalendarClock,
  CircleDollarSign,
  Inbox,
  ListChecks,
  Scale,
  Sparkles,
  Star,
  Zap,
} from 'lucide-react';
import { failureSummary } from '@shared/failures';
import type { OrgResponse, OverviewResponse, PerformanceResponse } from '@shared/types';
import { api } from '../api';
import { SetupCard } from '../components/SetupCard';
import { DeptChip, EmptyState, PageError, PageLoading, StatusBadge } from '../components/ui';
import {
  deptColor,
  formatDateTime,
  formatPct,
  formatRelative,
  formatUsd,
  friendlyError,
  greeting,
  utcChip,
} from '../utils';
import { QualityLine, RunBars } from './performance/Charts';
import { Explainer } from './performance/Explainer';
import { Scorecards } from './performance/Scorecards';
import { TrustReport } from './performance/TrustReport';

interface DashboardProps {
  tick: number;
  search: string;
  onOpenRun: (runId: string) => void;
  onNavigate: (path: string) => void;
  onRefreshShell: () => void;
}

const WINDOWS = [7, 30, 90];

export function Dashboard({ tick, search, onOpenRun, onNavigate, onRefreshShell }: DashboardProps) {
  const [days, setDays] = useState(7);
  const [trendDays, setTrendDays] = useState(14);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [performance, setPerformance] = useState<PerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const deptParam = new URLSearchParams(search).get('dept') || '';

  const load = useCallback(async () => {
    setError(null);
    try {
      const [ov, og, pf] = await Promise.all([
        api<OverviewResponse>(`/api/overview?window=${days}`),
        api<OrgResponse>('/api/org'),
        api<PerformanceResponse>(`/api/performance?window=${days}&days=${trendDays}`),
      ]);
      setOverview(ov);
      setOrg(og);
      setPerformance(pf);
      onRefreshShell();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [days, trendDays, onRefreshShell]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [ov, og, pf] = await Promise.all([
          api<OverviewResponse>(`/api/overview?window=${days}`),
          api<OrgResponse>('/api/org'),
          api<PerformanceResponse>(`/api/performance?window=${days}&days=${trendDays}`),
        ]);
        if (!alive) return;
        setOverview(ov);
        setOrg(og);
        setPerformance(pf);
        setError(null);
      } catch (err) {
        if (alive) setError(friendlyError(err));
      } finally {
        if (alive) setLoading(false);
      }
    })();
    return () => {
      alive = false;
    };
  }, [days, trendDays, tick]);

  const selected = useMemo(
    () => performance?.departments.find((d) => d.id === deptParam) ?? null,
    [performance, deptParam],
  );

  if (loading && !overview) return <PageLoading label="Loading dashboard…" />;
  if (error && !overview)
    return (
      <PageError
        message={error}
        onRetry={() => {
          setLoading(true);
          void load();
        }}
      />
    );
  if (!overview || !performance) return null;

  const { kpis, org: orgInfo, pending_approvals: pending, recent_runs: recent, upcoming } = overview;
  const suggestions =
    org?.departments.flatMap((d) => d.agents).reduce((sum, agent) => sum + (agent.pending_improvements ?? 0), 0) ?? 0;
  const oldestPending = pending[0]?.created_at ?? null;
  const windowLabel = `last ${days} days`;
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

  const totals = performance.totals;
  const trend = selected ? selected.trend : performance.trend;
  const totalRunsInTrend = trend.reduce((s, p) => s + p.runs, 0);
  const scoredDays = trend.filter((p) => p.avg_quality !== null).length;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <div className="eyebrow">
            <span>{orgInfo.name}</span>
            <span className="dot" />
            <span>{today}</span>
            <span className="dot" />
            <span>{orgInfo.schedule_enabled ? 'Schedules on' : 'Schedules paused'}</span>
          </div>
          <h1 className="page-title">
            {greeting()}, {orgInfo.owner}.
          </h1>
          <p className="page-sub">
            {pending.length
              ? `${pending.length} request${pending.length > 1 ? 's are' : ' is'} waiting for your decision.`
              : 'Nothing is waiting for you.'}
          </p>
        </div>
        <div className="head-actions">
          <a className="btn" href="/api/export/evaluations.csv" download>
            <ArrowDownToLine size={15} /> Export ratings
          </a>
          <a className="btn" href="/api/export/runs.csv?window=90" download>
            <ArrowDownToLine size={15} /> Export runs
          </a>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('/approvals')}>
            <Inbox size={15} /> Review {pending.length ? `${pending.length} waiting` : 'inbox'}
          </button>
        </div>
      </div>

      <SetupCard tick={tick} onNavigate={onNavigate} />

      <div className="filters-bar" style={{ justifyContent: 'space-between' }}>
        <div className="pill-group" role="group" aria-label="Dashboard window">
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              className={`pill ${w === days ? 'active' : ''}`}
              onClick={() => setDays(w)}
              aria-pressed={w === days}
            >
              Last {w} days
            </button>
          ))}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
          <span className="muted" style={{ fontSize: 12 }}>
            Charts
          </span>
          <select
            className="select"
            value={trendDays}
            onChange={(e) => setTrendDays(Number(e.target.value))}
            aria-label="Charts"
          >
            <option value={7}>Last 7 days</option>
            <option value={14}>Last 14 days</option>
            <option value={30}>Last 30 days</option>
          </select>
          <span className="muted" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
            <span className={`live-dot ${overview.meta.simulation ? 'sim' : ''}`} />
            {overview.meta.simulation ? 'Simulated work' : `Live model: ${overview.org.model}`}
          </span>
        </div>
      </div>

      <section className="kpi-grid six" aria-label="Key numbers">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Runs</span>
            <span className="kpi-icon">
              <Activity size={14} />
            </span>
          </div>
          <div className="kpi-value">{kpis.runs}</div>
          <div className="kpi-sub">
            {kpis.completed} completed · {kpis.active} in progress · {kpis.failed + kpis.rejected} stopped
          </div>
        </div>
        <div className="kpi-card accent">
          <div className="kpi-top">
            <span className="kpi-label">Needs you</span>
            <span className="kpi-icon">
              <Inbox size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {pending.length}
            <small> waiting</small>
          </div>
          <div className="kpi-sub">
            {oldestPending ? `Oldest: ${formatRelative(oldestPending)}` : 'Nothing to decide'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Approved</span>
            <span className="kpi-icon">
              <Scale size={14} />
            </span>
          </div>
          <div className="kpi-value">{totals.approval_rate === null ? '—' : formatPct(totals.approval_rate)}</div>
          <div className="kpi-sub">
            {totals.approvals_decided
              ? `${totals.approvals_approved} of ${totals.approvals_decided} requests`
              : 'no decisions yet'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Finished alone</span>
            <span className="kpi-icon">
              <Zap size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {kpis.straight_through_rate === null ? '—' : formatPct(kpis.straight_through_rate)}
          </div>
          <div className="kpi-sub">
            {totals.gated_runs} approval{totals.gated_runs === 1 ? '' : 's'} · {totals.spot_checks} spot check
            {totals.spot_checks === 1 ? '' : 's'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Quality</span>
            <span className="kpi-icon">
              <Star size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {kpis.avg_quality === null ? '—' : kpis.avg_quality.toFixed(1)}
            <small> / 5</small>
          </div>
          <div className="kpi-sub">
            {kpis.evaluations ? `from ${kpis.evaluations} rating${kpis.evaluations > 1 ? 's' : ''}` : 'no ratings yet'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Spend</span>
            <span className="kpi-icon">
              <CircleDollarSign size={14} />
            </span>
          </div>
          <div className="kpi-value">{formatUsd(kpis.cost_usd)}</div>
          <div className="kpi-sub">
            {overview.meta.simulation
              ? 'example figures, nothing was charged'
              : `${kpis.tokens.toLocaleString()} tokens`}
          </div>
        </div>
      </section>

      {org && !org.totals.agents ? (
        <section className="card card-pad empty-team" aria-labelledby="empty-team-title">
          <div>
            <h2 className="card-title" id="empty-team-title">
              Your team is empty
            </h2>
            <p className="muted">Set up your team, add agents, and manage their guidance in Organization.</p>
          </div>
          <div className="head-actions">
            <button type="button" className="btn btn-primary" onClick={() => onNavigate('/organization')}>
              Open Organization <ArrowRight size={15} />
            </button>
          </div>
        </section>
      ) : null}

      <div className="dash-grid">
        <section className="card table-card">
          <div className="card-head" style={{ padding: '16px 18px 0', marginBottom: 10 }}>
            <div>
              <h2 className="card-title">Recent runs</h2>
            </div>
            <button type="button" className="card-link" onClick={() => onNavigate('/runs')}>
              All runs <ArrowRight size={13} />
            </button>
          </div>
          {recent.length === 0 ? (
            <EmptyState icon={<Sparkles size={25} />} title="No runs yet">
              Open an agent and press Run now, or connect an app.
            </EmptyState>
          ) : (
            <div className="table-scroll">
              <table className="hc-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>What it did</th>
                    <th>Status</th>
                    <th>When</th>
                  </tr>
                </thead>
                <tbody>
                  {recent.map((run) => (
                    <tr key={run.id} className="clickable" onClick={() => onOpenRun(run.id)}>
                      <td>
                        <button type="button" className="cell-main row-open">
                          {run.agent_name}
                        </button>
                        <div className="cell-sub">
                          <DeptChip id={String(run.department_id)} name={run.department_name} />
                        </div>
                      </td>
                      <td className="cell-summary">
                        {(run.status === 'failed' && run.error ? failureSummary(run.error) : '') ||
                          run.summary ||
                          run.error ||
                          (run.status === 'queued' || run.status === 'running' ? 'Working…' : '—')}
                        {run.evaluation_score ? <div className="cell-sub">Rated {run.evaluation_score}/5</div> : null}
                      </td>
                      <td>
                        <StatusBadge status={run.status} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span className="muted">{formatRelative(run.created_at)}</span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-foot">
            <span>
              Showing the newest {recent.length} of {kpis.runs} runs in the {windowLabel}.
            </span>
            <button type="button" className="card-link" onClick={() => onNavigate('/runs')}>
              See all runs <ArrowRight size={13} />
            </button>
          </div>
        </section>

        <div className="dash-side">
          {suggestions > 0 ? (
            <section className="card side-card improvement-side" aria-label="Feedback suggestions">
              <div className="card-head">
                <div>
                  <h2 className="card-title">
                    <Sparkles size={15} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
                    Feedback ready
                  </h2>
                </div>
              </div>
              <p className="muted" style={{ margin: '0 0 10px', fontSize: 12.5, lineHeight: 1.45 }}>
                Headcount’s feedback coach drafted {suggestions} guidance suggestion{suggestions === 1 ? '' : 's'} from
                your ratings and approval notes. Review them before they change an agent.
              </p>
              <button
                type="button"
                className="btn btn-sm btn-primary btn-block"
                onClick={() => onNavigate('/organization')}
              >
                Review suggestions
              </button>
            </section>
          ) : null}
          <section className="card side-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Waiting for you</h2>
              </div>
              <button type="button" className="card-link" onClick={() => onNavigate('/approvals')}>
                All <ArrowRight size={13} />
              </button>
            </div>
            {pending.length === 0 ? (
              <div className="empty-mini">Nothing to decide right now.</div>
            ) : (
              <div className="approval-mini-list">
                {pending.slice(0, 4).map((a) => (
                  <button key={a.id} type="button" className="approval-mini" onClick={() => onOpenRun(a.run_id)}>
                    <span className="approval-rail" style={{ background: deptColor(String(a.department_id)).bg }} />
                    <span className="approval-mini-body">
                      <span className="approval-mini-title" style={{ display: 'block' }}>
                        {a.title}
                      </span>
                      <span className="approval-mini-meta">
                        <DeptChip id={String(a.department_id)} name={a.department_name} />
                        <span>{a.agent_name}</span>
                        <span>· {formatRelative(a.created_at)}</span>
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            )}
            <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
              <button
                type="button"
                className="btn btn-sm btn-primary"
                style={{ flex: 1, margin: 0 }}
                onClick={() => onNavigate('/approvals')}
              >
                <ListChecks size={14} /> Review approvals
              </button>
            </div>
          </section>

          <section className="card side-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Coming up</h2>
              </div>
              <button type="button" className="card-link" onClick={() => onNavigate('/schedule')}>
                Schedule <ArrowRight size={13} />
              </button>
            </div>
            {upcoming.length === 0 ? (
              <div className="empty-mini">No agent has a schedule. Open one to set it.</div>
            ) : (
              upcoming.slice(0, 5).map((u) => {
                const chip = utcChip(u.next_run_at);
                return (
                  <div className="upcoming-row" key={`${u.agent_id}-${u.next_run_at}`}>
                    <div className="date-chip">
                      <strong>{chip.weekday}</strong>
                      <span>{chip.time}</span>
                    </div>
                    <div className="upcoming-body">
                      <div className="upcoming-name">{u.agent_name}</div>
                      <div className="upcoming-meta">
                        {u.department_name} · {u.job}
                      </div>
                    </div>
                    <div className="upcoming-time">{formatRelative(u.next_run_at)}</div>
                  </div>
                );
              })
            )}
            {upcoming.length > 0 && (
              <div
                className="muted"
                style={{ fontSize: 11, marginTop: 9, display: 'flex', alignItems: 'center', gap: 5 }}
              >
                <CalendarClock size={12} /> Times are in UTC.
              </div>
            )}
          </section>
        </div>
      </div>

      <section className="performance-section" aria-labelledby="performance-title">
        <div className="section-head">
          <div>
            <div className="card-kicker">Reporting</div>
            <h2 className="section-title" id="performance-title">
              Trust, quality, and trends
            </h2>
            <p className="muted section-sub">
              Reports on quality, approvals, and trust. Change how closely a department is checked in Organization.
            </p>
          </div>
          <span className="muted" style={{ fontSize: 11.5 }}>
            as of {formatDateTime(performance.generated_at)}
          </span>
        </div>

        <TrustReport departments={performance.departments} windowLabel={windowLabel} onNavigate={onNavigate} />

        <div className="filters-bar" style={{ marginTop: 4 }}>
          <div className="pill-group" role="group" aria-label="Chart department filter">
            <button
              type="button"
              className={`pill yellow ${deptParam === '' ? 'active' : ''}`}
              onClick={() => onNavigate('/')}
              aria-pressed={deptParam === ''}
            >
              All departments
            </button>
            {performance.departments.map((d) => (
              <button
                key={d.id}
                type="button"
                className={`pill yellow ${deptParam === d.id ? 'active' : ''}`}
                onClick={() => onNavigate(`/?dept=${d.id}`)}
                aria-pressed={deptParam === d.id}
              >
                {d.name}
              </button>
            ))}
          </div>
          <span className="muted" style={{ fontSize: 12 }}>
            Last {trendDays} days, in UTC
          </span>
        </div>

        <div className="chart-grid">
          <section className="card chart-card">
            <div className="card-head" style={{ marginBottom: 6 }}>
              <div>
                <h2 className="card-title">Runs per day</h2>
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                {totalRunsInTrend} run{totalRunsInTrend === 1 ? '' : 's'} in {trendDays} days
              </span>
            </div>
            <RunBars trend={trend} />
            <div className="chart-legend">
              <span>
                <i className="legend-dot" /> Completed
              </span>
              <span>
                <i className="legend-dot stop" /> Rejected or failed
              </span>
            </div>
          </section>

          <section className="card chart-card">
            <div className="card-head" style={{ marginBottom: 6 }}>
              <div>
                <h2 className="card-title">Average rating per day</h2>
              </div>
              <span className="muted" style={{ fontSize: 12 }}>
                {scoredDays} day{scoredDays === 1 ? '' : 's'} with ratings
              </span>
            </div>
            <QualityLine trend={trend} />
          </section>
        </div>

        <details className="fold-section">
          <summary className="card-title fold">Numbers by department, {windowLabel}</summary>
          <Scorecards departments={performance.departments} onNavigate={onNavigate} />
        </details>

        <details className="fold-section">
          <summary className="card-title fold">How the trust score works</summary>
          <Explainer departments={performance.departments} />
        </details>
      </section>
    </div>
  );
}
