import { useCallback, useEffect, useState } from 'react';
import { Check, ClipboardCheck, FileText, RotateCw, ShieldAlert, ShieldCheck, Star, X } from 'lucide-react';
import type { Approval, Artifact, Evaluation, Run, Verdict } from '@shared/types';
import { api, post } from '../api';
import {
  formatAmount,
  formatFullDateTime,
  formatLatency,
  formatTokens,
  formatUsd,
  friendlyError,
  kindLabel,
} from '../utils';
import { ArtifactCard } from './ArtifactCard';
import { FailureNotice } from './FailureNotice';
import { editList, Operations, type Edits } from './Operations';
import { useDecision } from './useDecision';
import { ApprovalStatusBadge, Badge, DeptChip, Drawer, PageLoading, Spinner, StatusBadge, useToast } from './ui';

type RunDetail = Run & {
  artifacts: Artifact[];
  approval: Approval | null;
  evaluation: Evaluation | null;
};

const TRIGGER_TEXT: Record<string, string> = {
  manual: 'Manual',
  schedule: 'Scheduled',
  event: 'Signal',
  seed: 'Demo',
};

interface RunDrawerProps {
  runId: string;
  onClose: () => void;
  onChanged: () => void;
  onOpenRun?: (runId: string) => void;
}

export function RunDrawer({ runId, onClose, onChanged, onOpenRun }: RunDrawerProps) {
  const [detail, setDetail] = useState<RunDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);

  useEffect(() => {
    let alive = true;
    setLoading(true);
    setError(null);
    setDetail(null);
    api<{ run: RunDetail }>(`/api/runs/${runId}`)
      .then((data) => {
        if (alive) setDetail(data.run);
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
  }, [runId, reloadKey]);

  // Poll while the run is still in flight. Queue + inline execution usually finish within a second or two.
  const active = detail ? detail.status === 'queued' || detail.status === 'running' : false;
  useEffect(() => {
    if (!active) return;
    const timer = window.setInterval(() => {
      api<{ run: RunDetail }>(`/api/runs/${runId}`)
        .then((data) => {
          setDetail((prev) => {
            if (prev && (prev.status === 'queued' || prev.status === 'running') && data.run.status !== prev.status) {
              onChanged();
            }
            return data.run;
          });
        })
        .catch(() => undefined);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [active, runId, onChanged]);

  const refresh = useCallback(() => setReloadKey((k) => k + 1), []);
  const afterMutation = useCallback(() => {
    onChanged();
    refresh();
  }, [onChanged, refresh]);

  return (
    <Drawer onClose={onClose} labelledBy="run-drawer-title">
      {loading && !detail ? (
        <>
          <div className="drawer-head">
            <div className="drawer-head-main">
              <div className="drawer-eyebrow">
                <span className="skeleton" style={{ width: 120, height: 16 }} />
              </div>
              <div id="run-drawer-title" className="drawer-title">
                Loading run…
              </div>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close run">
              <X size={17} />
            </button>
          </div>
          <div className="drawer-body">
            <PageLoading label="Loading run…" />
          </div>
        </>
      ) : error && !detail ? (
        <>
          <div className="drawer-head">
            <div className="drawer-head-main">
              <div id="run-drawer-title" className="drawer-title">
                Run unavailable
              </div>
            </div>
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close run">
              <X size={17} />
            </button>
          </div>
          <div className="drawer-body">
            <div className="callout error">{error}</div>
            <div style={{ marginTop: 12 }}>
              <button type="button" className="btn btn-sm" onClick={refresh}>
                Try again
              </button>
            </div>
          </div>
        </>
      ) : detail ? (
        <RunDetailView detail={detail} onClose={onClose} onChanged={afterMutation} onOpenRun={onOpenRun} />
      ) : null}
    </Drawer>
  );
}

function RunDetailView({
  detail,
  onClose,
  onChanged,
  onOpenRun,
}: {
  detail: RunDetail;
  onClose: () => void;
  onChanged: () => void;
  onOpenRun?: (runId: string) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const inFlight = detail.status === 'queued' || detail.status === 'running';

  async function rerun() {
    setBusy(true);
    try {
      const res = await post<{ run: Run }>(`/api/runs/${detail.id}/rerun`);
      toast.success('New run queued.');
      onChanged();
      onOpenRun?.(res.run.id);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function cancel() {
    setBusy(true);
    try {
      await post(`/api/runs/${detail.id}/cancel`);
      toast.success('Run cancelled.');
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="drawer-head">
        <div className="drawer-head-main">
          <div className="drawer-eyebrow">
            <DeptChip id={String(detail.department_id)} name={detail.department_name} />
            <StatusBadge status={detail.status} />
            <Badge tone="neutral">{TRIGGER_TEXT[detail.trigger] || detail.trigger}</Badge>
          </div>
          <h2 id="run-drawer-title" className="drawer-title">
            {detail.agent_name || detail.agent_id}
          </h2>
          <div className="drawer-sub">
            {detail.agent_job || 'Agent'} · started {formatFullDateTime(detail.created_at)}
          </div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close run">
          <X size={17} />
        </button>
      </div>

      <div className="drawer-body">
        {inFlight ? (
          <div className="summary-callout" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Spinner size={17} />
            <span>{detail.status === 'queued' ? 'Waiting to start…' : 'Working…'}</span>
          </div>
        ) : detail.error ? (
          <FailureNotice error={detail.error} />
        ) : detail.summary ? (
          <div className="summary-callout">{detail.summary}</div>
        ) : null}

        {detail.provider === 'simulation' && !inFlight ? (
          <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}>
            Simulated. Anything not in the input is made up.
          </p>
        ) : null}

        {detail.input ? (
          <>
            <div className="section-label">Input</div>
            <div className="callout" style={{ whiteSpace: 'pre-wrap' }}>
              {detail.input}
            </div>
          </>
        ) : null}

        {detail.approval ? (
          <ApprovalBox approval={detail.approval} onChanged={onChanged} hideFailureDetail={Boolean(detail.error)} />
        ) : null}

        {detail.artifacts.length > 0 && (
          <>
            <div className="section-label">
              <FileText size={13} aria-hidden="true" /> Work
            </div>
            {detail.artifacts.map((a) => (
              <ArtifactCard key={a.id} artifact={a} />
            ))}
          </>
        )}

        {!inFlight && (
          <>
            <div className="section-label">
              <ClipboardCheck size={13} aria-hidden="true" /> Your rating
            </div>
            <EvalBox run={detail} evaluation={detail.evaluation} onChanged={onChanged} />
          </>
        )}

        <div className="section-label">Run details</div>
        <div className="meta-grid">
          <div className="meta-item">
            <span>Trigger</span>
            <strong>{TRIGGER_TEXT[detail.trigger] || detail.trigger}</strong>
          </div>
          <div className="meta-item">
            <span>Model</span>
            <strong>{detail.model || '—'}</strong>
          </div>
          <div className="meta-item">
            <span>Time taken</span>
            <strong>{formatLatency(detail.latency_ms)}</strong>
          </div>
          <div className="meta-item">
            <span>Tokens</span>
            <strong>
              {formatTokens(detail.tokens_in)} in / {formatTokens(detail.tokens_out)} out
            </strong>
          </div>
          <div className="meta-item">
            <span>Cost</span>
            <strong>{formatUsd(detail.cost_usd)}</strong>
          </div>
          <div className="meta-item">
            <span>Finished</span>
            <strong>{detail.finished_at ? formatFullDateTime(detail.finished_at) : '—'}</strong>
          </div>
        </div>
        <div className="mono muted" style={{ marginTop: 8 }}>
          {detail.id}
        </div>
      </div>

      <div className="drawer-footer">
        <span className="muted" style={{ fontSize: 12 }}>
          {detail.status === 'completed' && !detail.approval && detail.trigger !== 'manual'
            ? 'Needed no approval'
            : detail.evaluation_score
              ? `Rated ${detail.evaluation_score}/5`
              : ''}
        </span>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {inFlight && (
            <button type="button" className="btn btn-sm" onClick={cancel} disabled={busy}>
              {busy ? <Spinner size={13} /> : <X size={13} />} Cancel run
            </button>
          )}
          {!inFlight && detail.status !== 'waiting_approval' && (
            <button type="button" className="btn btn-sm" onClick={rerun} disabled={busy}>
              {busy ? <Spinner size={13} /> : <RotateCw size={13} />} Run again
            </button>
          )}
          <button type="button" className="btn btn-sm btn-primary" onClick={onClose}>
            Done
          </button>
        </div>
      </div>
    </>
  );
}

function ApprovalBox({
  approval,
  onChanged,
  hideFailureDetail,
}: {
  approval: Approval;
  onChanged: () => void;
  hideFailureDetail: boolean;
}) {
  const [note, setNote] = useState('');
  const [edits, setEdits] = useState<Edits>({});
  const { busy, decide } = useDecision(() => {
    setNote('');
    onChanged();
  });
  const pending = approval.status === 'pending';

  return (
    <div className={`approval-box ${pending ? 'pending' : ''}`} style={{ marginTop: 16 }}>
      <div className="approval-box-top">
        <Badge tone={approval.kind === 'gate' ? 'yellow' : 'blue'}>
          {approval.kind === 'gate' ? <ShieldAlert size={12} /> : <ShieldCheck size={12} />}
          {kindLabel(approval.kind)}
        </Badge>
        {!pending && <ApprovalStatusBadge status={approval.status} outcome={approval.product_outcome} />}
      </div>
      <div className="approval-box-title">{approval.title}</div>
      {approval.product_outcome === 'failed' && !hideFailureDetail ? (
        <FailureNotice
          error={approval.description}
          title="This event could not be prepared."
          retryNote="Fixes do not retry this event automatically. After fixing it, press Run again."
        />
      ) : approval.product_outcome === 'failed' ? (
        <div className="approval-box-desc">No action was proposed because the run failed.</div>
      ) : (
        <div className="approval-box-desc">{approval.description}</div>
      )}
      <Operations approval={approval} edits={edits} onEdit={setEdits} />
      {approval.amount_cents !== null && approval.amount_cents !== undefined && (
        <div className="approval-amount">{formatAmount(approval.amount_cents, approval.currency)}</div>
      )}
      {pending ? (
        <>
          <div className="decision-row">
            <input
              className="input"
              placeholder="Add a note (optional)"
              value={note}
              maxLength={600}
              onChange={(e) => setNote(e.target.value)}
              aria-label="Decision note"
            />
          </div>
          <div className="decision-row" style={{ marginTop: 9 }}>
            <button
              type="button"
              className="btn btn-primary"
              disabled={busy !== null}
              onClick={() => decide(approval.id, 'approved', note, editList(edits))}
            >
              {busy === `${approval.id}:approved` ? <Spinner size={14} /> : <Check size={15} />} Approve
            </button>
            <button
              type="button"
              className="btn btn-danger"
              disabled={busy !== null}
              onClick={() => decide(approval.id, 'rejected', note)}
            >
              {busy === `${approval.id}:rejected` ? <Spinner size={14} /> : <X size={15} />} Reject
            </button>
          </div>
        </>
      ) : (
        <div className="callout" style={{ marginTop: 10 }}>
          <strong>
            {approval.product_outcome === 'failed'
              ? 'Run failed before an action was proposed'
              : approval.product_outcome === 'cancelled'
                ? 'Run cancelled before an action was proposed'
                : approval.status === 'approved'
                  ? 'Approved'
                  : 'Rejected'}
          </strong>
          {' · '}
          {formatFullDateTime(approval.decided_at)}
          {approval.decision_note ? <div style={{ marginTop: 4 }}>“{approval.decision_note}”</div> : null}
        </div>
      )}
    </div>
  );
}

function EvalBox({ run, evaluation, onChanged }: { run: Run; evaluation: Evaluation | null; onChanged: () => void }) {
  const toast = useToast();
  const [score, setScore] = useState<number | null>(evaluation?.score ?? run.evaluation_score ?? null);
  const [verdict, setVerdict] = useState<Verdict | null>(evaluation?.verdict ?? run.verdict ?? null);
  const [note, setNote] = useState(evaluation?.note ?? '');
  const [busy, setBusy] = useState(false);
  const [savedAt, setSavedAt] = useState<string | null>(null);

  // If the evaluation changed elsewhere (e.g. a gate decision), sync it in.
  const saved = evaluation ? JSON.stringify([evaluation.score, evaluation.verdict, evaluation.note]) : null;
  useEffect(() => {
    if (!saved) return;
    const [nextScore, nextVerdict, nextNote] = JSON.parse(saved) as [number | null, Verdict | null, string | null];
    setScore(nextScore);
    setVerdict(nextVerdict);
    setNote(nextNote ?? '');
  }, [saved]);

  const dirty =
    score !== (evaluation?.score ?? null) ||
    verdict !== (evaluation?.verdict ?? null) ||
    note.trim() !== (evaluation?.note ?? '');

  async function save() {
    if (!score || !verdict) {
      toast.error('Choose a score and a verdict first.');
      return;
    }
    setBusy(true);
    try {
      await post(`/api/runs/${run.id}/evaluate`, { score, verdict, note: note.trim() || null });
      toast.success('Rating saved.');
      setSavedAt(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }));
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const sourceNote =
    evaluation?.source === 'decision'
      ? 'From your approval decision. Add a score to count it as a rating.'
      : evaluation?.source === 'seed'
        ? 'From the demo data.'
        : evaluation
          ? 'Counts toward the trust score.'
          : 'Counts toward the trust score.';

  return (
    <div className="eval-box">
      <div className="score-row">
        {[1, 2, 3, 4, 5].map((n) => (
          <button
            key={n}
            type="button"
            className={`score-btn ${score === n ? 'active' : ''}`}
            onClick={() => setScore(n)}
            aria-label={`Score ${n} out of 5`}
            aria-pressed={score === n}
          >
            {n}
          </button>
        ))}
        <span className="score-note">{score ? `${score}/5` : 'Pick 1–5'} · 1 is unusable, 5 needs no changes</span>
      </div>
      <div className="verdict-row">
        {(['good', 'needs_work', 'bad'] as Verdict[]).map((v) => (
          <button
            key={v}
            type="button"
            className={`verdict-pill ${v} ${verdict === v ? 'active' : ''}`}
            onClick={() => setVerdict(v)}
            aria-pressed={verdict === v}
          >
            {v === 'good' ? 'Good' : v === 'needs_work' ? 'Needs work' : 'Bad'}
          </button>
        ))}
      </div>
      <textarea
        className="textarea"
        style={{ marginTop: 11, minHeight: 62 }}
        placeholder="What was good or wrong? (optional)"
        value={note}
        maxLength={1000}
        onChange={(e) => setNote(e.target.value)}
        aria-label="Rating note"
      />
      <div className="eval-foot">
        <span className="muted" style={{ fontSize: 11.5, display: 'inline-flex', alignItems: 'center', gap: 5 }}>
          <Star size={12} aria-hidden="true" /> {sourceNote}
        </span>
        <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          {savedAt && !dirty ? (
            <span className="eval-saved">
              <Check size={13} /> Saved {savedAt}
            </span>
          ) : null}
          <button type="button" className="btn btn-sm btn-primary" onClick={save} disabled={busy || !dirty}>
            {busy ? <Spinner size={13} /> : <Check size={14} />} {evaluation ? 'Update rating' : 'Save rating'}
          </button>
        </div>
      </div>
    </div>
  );
}
