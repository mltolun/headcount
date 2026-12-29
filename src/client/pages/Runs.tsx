import { useCallback, useEffect, useMemo, useState } from 'react';
import { Activity, ArrowDownToLine, ChevronDown, RefreshCw, Search, SlidersHorizontal } from 'lucide-react';
import { failureSummary } from '@shared/failures';
import type { Agent, OrgResponse, Run, RunListResponse } from '@shared/types';
import { api } from '../api';
import {
  Badge,
  DeptChip,
  EmptyState,
  PageError,
  PageLoading,
  Spinner,
  StatusBadge,
  VerdictBadge,
} from '../components/ui';
import { formatLatency, formatRelative, formatUsd, friendlyError } from '../utils';

interface RunsProps {
  tick: number;
  search: string;
  onOpenRun: (runId: string) => void;
}

const STATUSES: { value: string; label: string }[] = [
  { value: '', label: 'Any status' },
  { value: 'completed', label: 'Completed' },
  { value: 'waiting_approval', label: 'Needs you' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'failed', label: 'Failed' },
  { value: 'cancelled', label: 'Cancelled' },
  { value: 'queued', label: 'Queued' },
  { value: 'running', label: 'Running' },
];

const PAGE = 40;

export function Runs({ tick, search, onOpenRun }: RunsProps) {
  const initial = new URLSearchParams(search);
  const [department, setDepartment] = useState(initial.get('department') || '');
  const [agentId, setAgentId] = useState(initial.get('agent') || '');
  const [status, setStatus] = useState(initial.get('status') || '');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [items, setItems] = useState<Run[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [nonce, setNonce] = useState(0);

  // Keep filters in sync when a link like /runs?agent=support-reply arrives.
  useEffect(() => {
    const params = new URLSearchParams(search);
    setDepartment(params.get('department') || '');
    setAgentId(params.get('agent') || '');
    setStatus(params.get('status') || '');
  }, [search]);

  // Search once typing pauses.
  useEffect(() => {
    const timer = window.setTimeout(() => setQuery(q.trim()), 250);
    return () => window.clearTimeout(timer);
  }, [q]);

  useEffect(() => {
    api<OrgResponse>('/api/org')
      .then(setOrg)
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    const params = new URLSearchParams();
    if (department) params.set('department', department);
    if (agentId) params.set('agent', agentId);
    if (status) params.set('status', status);
    if (query) params.set('q', query);
    params.set('limit', String(PAGE));
    params.set('offset', '0');
    api<RunListResponse>(`/api/runs?${params.toString()}`)
      .then((res) => {
        if (!alive) return;
        setItems(res.items);
        setTotal(res.total);
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      })
      .finally(() => {
        if (alive) {
          setLoading(false);
          setRefreshing(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [department, agentId, status, query, tick, nonce]);

  const loadMore = useCallback(async () => {
    setLoadingMore(true);
    try {
      const params = new URLSearchParams();
      if (department) params.set('department', department);
      if (agentId) params.set('agent', agentId);
      if (status) params.set('status', status);
      if (query) params.set('q', query);
      params.set('limit', String(PAGE));
      params.set('offset', String(items.length));
      const res = await api<RunListResponse>(`/api/runs?${params.toString()}`);
      setItems((prev) => [...prev, ...res.items]);
      setTotal(res.total);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoadingMore(false);
    }
  }, [department, agentId, status, query, items.length]);

  const agents = useMemo(() => {
    const all = org?.departments.flatMap((d) => d.agents.map((a) => ({ ...a, department_name: d.name }))) ?? [];
    if (department) return all.filter((a) => a.department_id === department);
    return all;
  }, [org, department]);

  useEffect(() => {
    // If the chosen agent is no longer in the selected department, clear it.
    if (agentId && department && org) {
      const a = org.departments.flatMap((d) => d.agents).find((x) => x.id === agentId);
      if (a && a.department_id !== department) setAgentId('');
    }
  }, [department, agentId, org]);

  const filtersActive = Boolean(department || agentId || status || q.trim());

  const deptOptions = org?.departments ?? [];
  const activeAgent = org?.departments.flatMap((d) => d.agents).find((a) => a.id === agentId) as
    (Agent & { department_name?: string }) | undefined;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Runs</h1>
          <p className="page-sub">
            Every piece of work your agents have done. Open one to read it, rate it, or run it again.
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              setRefreshing(true);
              setNonce((n) => n + 1);
            }}
            disabled={refreshing || loading}
          >
            {refreshing || loading ? <Spinner size={14} /> : <RefreshCw size={14} />} Refresh
          </button>
          <a className="btn btn-primary" href="/api/export/runs.csv" download>
            <ArrowDownToLine size={15} /> Export CSV
          </a>
        </div>
      </div>

      <div className="filters-bar">
        <div className="pill-group" role="group" aria-label="Filter by department">
          <button
            type="button"
            className={`pill yellow ${department === '' ? 'active' : ''}`}
            onClick={() => setDepartment('')}
          >
            All<span className="pill-count">{department === '' && !agentId && !status ? total : ''}</span>
          </button>
          {deptOptions.map((d) => (
            <button
              key={d.id}
              type="button"
              className={`pill yellow ${department === d.id ? 'active' : ''}`}
              onClick={() => setDepartment(department === d.id ? '' : d.id)}
            >
              {d.name}
            </button>
          ))}
        </div>
        <select
          className="select"
          value={agentId}
          onChange={(e) => setAgentId(e.target.value)}
          aria-label="Filter by agent"
        >
          <option value="">All agents</option>
          {agents.map((a) => (
            <option key={a.id} value={a.id}>
              {department ? a.name : `${a.department_name} · ${a.name}`}
            </option>
          ))}
        </select>
        <select
          className="select"
          value={status}
          onChange={(e) => setStatus(e.target.value)}
          aria-label="Filter by status"
        >
          {STATUSES.map((s) => (
            <option key={s.value} value={s.value}>
              {s.label}
            </option>
          ))}
        </select>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
          <Search
            size={14}
            style={{ position: 'absolute', left: 12, pointerEvents: 'none', color: 'var(--muted)' }}
            aria-hidden="true"
          />
          <input
            className="input input-pill"
            style={{ paddingLeft: 32 }}
            placeholder="Search summaries, agents…"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            aria-label="Search runs"
          />
        </div>
        {filtersActive && (
          <button
            type="button"
            className="btn btn-sm btn-ghost"
            onClick={() => {
              setDepartment('');
              setAgentId('');
              setStatus('');
              setQ('');
            }}
          >
            Clear filters
          </button>
        )}
      </div>

      <div className="card table-card">
        <div className="card-head" style={{ padding: '14px 16px 0', marginBottom: 10 }}>
          <div className="card-kicker" style={{ marginBottom: 0 }}>
            {loading
              ? 'Loading runs…'
              : `${total} ${query ? 'matching ' : ''}run${total === 1 ? '' : 's'}${activeAgent ? ` for ${activeAgent.name}` : department ? ` in ${deptOptions.find((d) => d.id === department)?.name ?? department}` : ''}`}
          </div>
          <span className="muted" style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
            <SlidersHorizontal size={12} /> Newest first
          </span>
        </div>

        {error ? (
          <div style={{ padding: 16 }}>
            <PageError message={error} onRetry={() => setNonce((n) => n + 1)} />
          </div>
        ) : loading && items.length === 0 ? (
          <PageLoading label="Loading runs…" />
        ) : items.length === 0 ? (
          <EmptyState
            icon={<Activity size={25} />}
            title={filtersActive ? 'No runs match these filters' : 'No runs yet'}
          >
            {filtersActive
              ? 'Try another department, or clear the filters.'
              : 'Open an agent on the Organization page and press Run now.'}
          </EmptyState>
        ) : (
          <div className="table-scroll">
            <table className="hc-table">
              <thead>
                <tr>
                  <th>Agent</th>
                  <th>What happened</th>
                  <th>Status</th>
                  <th>Rating</th>
                  <th>Cost</th>
                  <th>When</th>
                </tr>
              </thead>
              <tbody>
                {items.map((run) => (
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
                      {run.status === 'failed' && run.error
                        ? failureSummary(run.error) || run.summary || 'Run failed.'
                        : run.summary || run.error || 'Working…'}
                      {run.approval && (
                        <div className="cell-sub" style={{ marginTop: 5 }}>
                          <Badge
                            tone={
                              run.approval.status === 'pending'
                                ? 'yellow'
                                : run.approval.status === 'approved'
                                  ? 'green'
                                  : 'red'
                            }
                          >
                            {run.approval.kind === 'spot_check' ? 'Spot check' : 'Approval'} ·{' '}
                            {run.approval.status === 'pending' ? 'waiting' : run.approval.status}
                          </Badge>
                        </div>
                      )}
                    </td>
                    <td>
                      <StatusBadge status={run.status} />
                    </td>
                    <td>
                      {run.evaluation_score ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                          <span className="badge badge-neutral">{run.evaluation_score}/5</span>
                          <VerdictBadge verdict={run.verdict} />
                        </div>
                      ) : (
                        <span className="muted">Unrated</span>
                      )}
                    </td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <span className="mono">{formatUsd(run.cost_usd)}</span>
                      <div className="cell-sub">{formatLatency(run.latency_ms)}</div>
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
            Showing {items.length} of {total} run{total === 1 ? '' : 's'}.
          </span>
          {items.length < total && (
            <button type="button" className="btn btn-sm" onClick={loadMore} disabled={loadingMore}>
              {loadingMore ? <Spinner size={13} /> : <ChevronDown size={13} />} Load{' '}
              {Math.min(PAGE, total - items.length)} more
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
