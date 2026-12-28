import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  CalendarClock,
  CircleDollarSign,
  Clock3,
  Inbox,
  ListChecks,
  Plus,
  Sparkles,
  Star,
  TrendingUp,
  Zap,
} from 'lucide-react';
import type { Agent, Department, OrgResponse, OverviewResponse } from '@shared/types';
import { api } from '../api';
import { OrgChart } from '../components/OrgChart';
import { DeptChip, EmptyState, PageError, PageLoading, StatusBadge } from '../components/ui';
import { deptColor, formatPct, formatRelative, formatUsd, friendlyError, greeting, shortId, utcChip } from '../utils';

interface DashboardProps {
  tick: number;
  onOpenRun: (runId: string) => void;
  onOpenAgent: (agent: Agent, dept: Department) => void;
  onNavigate: (path: string) => void;
  onRefreshShell: () => void;
  onOpenSignals: () => void;
}

const WINDOWS = [7, 30, 90];

export function Dashboard({ tick, onOpenRun, onOpenAgent, onNavigate, onRefreshShell, onOpenSignals }: DashboardProps) {
  const [days, setDays] = useState(7);
  const [overview, setOverview] = useState<OverviewResponse | null>(null);
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setError(null);
    try {
      const [ov, og] = await Promise.all([
        api<OverviewResponse>(`/api/overview?window=${days}`),
        api<OrgResponse>('/api/org'),
      ]);
      setOverview(ov);
      setOrg(og);
      onRefreshShell();
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [days, onRefreshShell]);

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const [ov, og] = await Promise.all([
          api<OverviewResponse>(`/api/overview?window=${days}`),
          api<OrgResponse>('/api/org'),
        ]);
        if (!alive) return;
        setOverview(ov);
        setOrg(og);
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
  }, [days, tick]);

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
  if (!overview) return null;

  const { kpis, org: orgInfo, pending_approvals: pending, recent_runs: recent, upcoming, activity } = overview;
  const oldestPending = pending[0]?.created_at ?? null;
  const windowLabel = days === 7 ? '7 days' : days === 30 ? '30 days' : '90 days';
  const today = new Date().toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });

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
          <button type="button" className="btn" onClick={onOpenSignals}>
            <Plus size={15} /> Send a signal
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('/approvals')}>
            <Inbox size={15} /> Review {pending.length ? `${pending.length} waiting` : 'inbox'}
          </button>
        </div>
      </div>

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
        <span className="muted" style={{ fontSize: 12, display: 'inline-flex', alignItems: 'center', gap: 6 }}>
          <span className={`live-dot ${overview.meta.simulation ? 'sim' : ''}`} />
          {overview.meta.simulation ? 'Simulated work' : `Live model: ${overview.org.model}`}
        </span>
      </div>

      <section className="kpi-grid" aria-label="Key numbers">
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
            <span className="kpi-label">Finished alone</span>
            <span className="kpi-icon">
              <Zap size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {kpis.straight_through_rate === null ? '—' : formatPct(kpis.straight_through_rate)}
          </div>
          <div className="kpi-sub">needed no approval</div>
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

      {org && (
        <OrgChart
          compact
          owner={orgInfo.owner}
          departments={org.departments}
          onAgent={onOpenAgent}
          onDept={(d) => onNavigate(`/performance?dept=${d.id}`)}
          onGate={() => onNavigate('/approvals')}
        />
      )}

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
              Open an agent and press Run now, or send a signal.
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
                        {run.summary ||
                          run.error ||
                          (run.status === 'queued' || run.status === 'running' ? 'Working…' : '—')}
                        {run.evaluation_score ? <div className="cell-sub">Rated {run.evaluation_score}/5</div> : null}
                      </td>
                      <td>
                        <StatusBadge status={run.status} />
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        <span className="muted">{formatRelative(run.created_at)}</span>
                        <div className="cell-sub mono">{shortId(run.id)}</div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          <div className="table-foot">
            <span>
              Showing the newest {recent.length} of {kpis.runs} runs in the last {windowLabel}.
            </span>
            <button type="button" className="card-link" onClick={() => onNavigate('/runs')}>
              See all runs <ArrowRight size={13} />
            </button>
          </div>
        </section>

        <div className="dash-side">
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
                style={{ flex: 1 }}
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

      <section className="card table-card">
        <div className="card-head" style={{ padding: '16px 18px 0', marginBottom: 10 }}>
          <div>
            <h2 className="card-title">Latest activity</h2>
          </div>
          <button type="button" className="card-link" onClick={() => onNavigate('/settings')}>
            <TrendingUp size={13} /> Workspace settings
          </button>
        </div>
        {activity.length === 0 ? (
          <div className="empty-mini">Nothing has happened yet.</div>
        ) : (
          <div className="table-scroll" tabIndex={0} role="region" aria-label="Activity log">
            <table className="hc-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Who</th>
                  <th>What happened</th>
                </tr>
              </thead>
              <tbody>
                {activity.map((entry) => (
                  <tr key={entry.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className="muted" style={{ display: 'inline-flex', alignItems: 'center', gap: 5 }}>
                        <Clock3 size={12} /> {formatRelative(entry.created_at)}
                      </span>
                    </td>
                    <td>
                      <span className="badge badge-neutral">{entry.actor}</span>
                    </td>
                    <td>
                      <span className="mono" style={{ marginRight: 7 }}>
                        {entry.action}
                      </span>
                      {entry.detail || '—'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
