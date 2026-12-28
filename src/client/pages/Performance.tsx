import { useCallback, useEffect, useMemo, useState } from 'react';
import { ArrowDownToLine, CheckCircle2, Gauge, Scale, Sparkles } from 'lucide-react';
import type { PerformanceResponse, Recommendation } from '@shared/types';
import { api, patch } from '../api';
import { PageError, PageLoading, useToast } from '../components/ui';
import { formatDateTime, formatPct, formatUsd, friendlyError } from '../utils';
import { QualityLine, RunBars } from './performance/Charts';
import { Explainer } from './performance/Explainer';
import { Scorecards } from './performance/Scorecards';
import { TrustDials } from './performance/TrustDials';

interface PerformanceProps {
  tick: number;
  search: string;
  onNavigate: (path: string) => void;
  onChanged: () => void;
}

const WINDOWS = [7, 30, 90];

export function Performance({ tick, search, onNavigate, onChanged }: PerformanceProps) {
  const toast = useToast();
  const [windowDays, setWindowDays] = useState(30);
  const [trendDays, setTrendDays] = useState(14);
  const [data, setData] = useState<PerformanceResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [applying, setApplying] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const deptParam = new URLSearchParams(search).get('dept') || '';

  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    api<PerformanceResponse>(`/api/performance?window=${windowDays}&days=${trendDays}`)
      .then((res) => {
        if (!alive) return;
        setData(res);
        setError(null);
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [windowDays, trendDays, tick, nonce]);

  const selected = useMemo(() => data?.departments.find((d) => d.id === deptParam) ?? null, [data, deptParam]);

  async function applyRecommendation(deptId: string, rec: Recommendation) {
    setApplying(deptId);
    try {
      await patch(`/api/departments/${deptId}`, { autonomy: rec.suggested_autonomy });
      toast.success(`Autonomy is now ${rec.suggested_autonomy}%.`);
      reload();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setApplying(null);
    }
  }

  if (loading && !data) return <PageLoading label="Loading performance…" />;
  if (error && !data)
    return (
      <PageError
        message={error}
        onRetry={() => {
          setLoading(true);
          reload();
        }}
      />
    );
  if (!data) return null;

  const totals = data.totals;
  const trend = selected ? selected.trend : data.trend;
  const windowLabel = windowDays === 7 ? 'last 7 days' : windowDays === 30 ? 'last 30 days' : 'last 90 days';
  const totalRunsInTrend = trend.reduce((s, p) => s + p.runs, 0);
  const scoredDays = trend.filter((p) => p.avg_quality !== null).length;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Performance</h1>
          <p className="page-sub">
            Your ratings and decisions give each department a trust score. Use it to decide how often to check its work.
          </p>
        </div>
        <div className="head-actions">
          <a className="btn" href="/api/export/evaluations.csv" download>
            <ArrowDownToLine size={15} /> Export ratings
          </a>
          <a className="btn btn-primary" href="/api/export/runs.csv?window=90" download>
            <ArrowDownToLine size={15} /> Export runs
          </a>
        </div>
      </div>

      <div className="filters-bar" style={{ justifyContent: 'space-between' }}>
        <div className="pill-group" role="group" aria-label="Performance window">
          {WINDOWS.map((w) => (
            <button
              key={w}
              type="button"
              className={`pill yellow ${w === windowDays ? 'active' : ''}`}
              onClick={() => setWindowDays(w)}
              aria-pressed={w === windowDays}
            >
              {w} days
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
          <span className="muted" style={{ fontSize: 11.5 }}>
            as of {formatDateTime(data.generated_at)}
          </span>
        </div>
      </div>

      <section className="kpi-grid four" aria-label="Performance summary">
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Runs · {windowLabel}</span>
            <span className="kpi-icon">
              <Gauge size={14} />
            </span>
          </div>
          <div className="kpi-value">{totals.runs}</div>
          <div className="kpi-sub">
            {totals.completed} completed · {totals.failed + totals.rejected} rejected or failed ·{' '}
            {totals.active + totals.waiting} open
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
            <span className="kpi-label">Average quality</span>
            <span className="kpi-icon">
              <Sparkles size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {totals.avg_quality === null ? '—' : totals.avg_quality.toFixed(2)}
            <small> / 5</small>
          </div>
          <div className="kpi-sub">
            {totals.evaluations
              ? `from ${totals.evaluations} rated run${totals.evaluations > 1 ? 's' : ''}`
              : 'no ratings yet'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Finished alone</span>
            <span className="kpi-icon">
              <CheckCircle2 size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {totals.straight_through_rate === null ? '—' : formatPct(totals.straight_through_rate)}
          </div>
          <div className="kpi-sub">
            {totals.gated_runs} approval{totals.gated_runs === 1 ? '' : 's'} · {totals.spot_checks} spot check
            {totals.spot_checks === 1 ? '' : 's'} · {formatUsd(totals.cost_usd)} spend
          </div>
        </div>
      </section>

      <TrustDials
        data={data}
        windowLabel={windowLabel}
        applying={applying}
        onApply={applyRecommendation}
        onChanged={() => {
          reload();
          onChanged();
        }}
      />

      <div className="filters-bar" style={{ marginTop: 4 }}>
        <div className="pill-group" role="group" aria-label="Chart department filter">
          <button
            type="button"
            className={`pill yellow ${deptParam === '' ? 'active' : ''}`}
            onClick={() => onNavigate('/performance')}
            aria-pressed={deptParam === ''}
          >
            All departments
          </button>
          {data.departments.map((d) => (
            <button
              key={d.id}
              type="button"
              className={`pill yellow ${deptParam === d.id ? 'active' : ''}`}
              onClick={() => onNavigate(`/performance?dept=${d.id}`)}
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
        <Scorecards departments={data.departments} onNavigate={onNavigate} />
      </details>

      <details className="fold-section">
        <summary className="card-title fold">How the trust score works</summary>
        <Explainer departments={data.departments} />
      </details>
    </div>
  );
}
