import { useCallback, useEffect, useState } from 'react';
import { Inbox, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import type { ApprovalListResponse, OrgResponse } from '@shared/types';
import { api } from '../api';
import { ApprovalCard } from '../components/ApprovalCard';
import { EmptyState, PageError, PageLoading, Spinner } from '../components/ui';
import { useDecision } from '../components/useDecision';
import { deptColor, friendlyError } from '../utils';

interface ApprovalsProps {
  tick: number;
  onOpenRun: (runId: string) => void;
  onChanged: () => void;
}

type Tab = 'pending' | 'decided';

const PAGE = 50;
const MAX_SHOWN = 200;
const EMPTY: ApprovalListResponse = { items: [], total: 0, limit: PAGE, offset: 0 };

export function Approvals({ tick, onOpenRun, onChanged }: ApprovalsProps) {
  const [tab, setTab] = useState<Tab>('pending');
  const [lists, setLists] = useState<Record<Tab, ApprovalListResponse>>({ pending: EMPTY, decided: EMPTY });
  // How many rows are shown per tab, so a background refresh keeps the pages already loaded.
  const [shownCount, setShownCount] = useState<Record<Tab, number>>({ pending: PAGE, decided: PAGE });
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [nonce, setNonce] = useState(0);

  const load = useCallback(async () => {
    try {
      const [p, d, o] = await Promise.all([
        api<ApprovalListResponse>(`/api/approvals?status=pending&limit=${shownCount.pending}`),
        api<ApprovalListResponse>(`/api/approvals?status=decided&limit=${shownCount.decided}`),
        api<OrgResponse>('/api/org'),
      ]);
      setLists({ pending: p, decided: d });
      setOrg(o);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, [shownCount]);

  useEffect(() => {
    void load();
  }, [load, tick, nonce]);

  const { busy, decide } = useDecision(async (id) => {
    setNotes((prev) => {
      const next = { ...prev };
      delete next[id];
      return next;
    });
    await load();
    onChanged();
  });

  if (loading && !org) return <PageLoading label="Loading approvals…" />;
  if (error && !org)
    return (
      <PageError
        message={error}
        onRetry={() => {
          setLoading(true);
          setNonce((n) => n + 1);
        }}
      />
    );

  const { items: shown, total } = lists[tab];
  const depts = org?.departments ?? [];

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Approvals</h1>
          <p className="page-sub">
            Refunds, posts, offers, and money requests that need your go wait here, along with runs picked for a spot
            check.
          </p>
        </div>
        <div className="head-actions">
          <button
            type="button"
            className="btn"
            onClick={() => {
              void load();
              onChanged();
            }}
          >
            {loading ? <Spinner size={14} /> : <RefreshCw size={14} />} Refresh
          </button>
        </div>
      </div>

      <div className="gate-strip" aria-label="Approval gates by department">
        {depts.map((d) => {
          const c = deptColor(d.id);
          const count = d.pending_approvals ?? 0;
          return (
            <div className="gate-chip" key={d.id}>
              <span className="gate-chip-dot" style={{ background: c.bg, color: c.text }}>
                {d.gate_action ? <Lock size={11} /> : <ShieldCheck size={12} />}
              </span>
              <span className="gate-chip-body">
                <span className="gate-chip-name" style={{ display: 'block' }}>
                  {d.name}
                  {count > 0 ? ` · ${count} waiting` : ''}
                </span>
                <span className="gate-chip-rule">{d.approval_label}</span>
              </span>
            </div>
          );
        })}
      </div>

      <div className="filters-bar">
        <div className="pill-group" role="group" aria-label="Approval list">
          <button
            type="button"
            className={`pill yellow ${tab === 'pending' ? 'active' : ''}`}
            onClick={() => setTab('pending')}
            aria-pressed={tab === 'pending'}
          >
            Waiting<span className="pill-count">{lists.pending.total}</span>
          </button>
          <button
            type="button"
            className={`pill ${tab === 'decided' ? 'active' : ''}`}
            onClick={() => setTab('decided')}
            aria-pressed={tab === 'decided'}
          >
            Decided<span className="pill-count">{lists.decided.total}</span>
          </button>
        </div>
        <span className="muted" style={{ fontSize: 12 }}>
          {tab === 'pending'
            ? 'Headcount records your decision. It does not pay, send, or publish anything itself.'
            : 'Your decisions count toward each department’s trust score.'}
        </span>
      </div>

      {error ? <PageError message={error} onRetry={() => setNonce((n) => n + 1)} /> : null}

      {shown.length === 0 ? (
        <div className="card">
          {tab === 'pending' ? (
            <EmptyState icon={<ShieldCheck size={27} />} title="Nothing to decide">
              New requests will appear here and on the dashboard.
            </EmptyState>
          ) : (
            <EmptyState icon={<Inbox size={27} />} title="No decisions yet">
              Requests you approve or reject are kept here, with your notes.
            </EmptyState>
          )}
        </div>
      ) : (
        <div className="approval-list">
          {shown.map((a) => (
            <ApprovalCard
              key={a.id}
              approval={a}
              note={notes[a.id] ?? ''}
              busy={busy}
              onNote={(note) => setNotes((prev) => ({ ...prev, [a.id]: note }))}
              onDecide={(decision) => decide(a.id, decision, notes[a.id] ?? '')}
              onOpenRun={onOpenRun}
              onChanged={() => void load()}
            />
          ))}
          {shown.length < total ? (
            <div className="table-foot">
              <span>
                Showing {shown.length} of {total}.
                {shown.length >= MAX_SHOWN ? ' Export runs from Settings to see older decisions.' : ''}
              </span>
              {shown.length < MAX_SHOWN ? (
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => setShownCount((n) => ({ ...n, [tab]: Math.min(MAX_SHOWN, n[tab] + PAGE) }))}
                >
                  Load more
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      )}
    </div>
  );
}
