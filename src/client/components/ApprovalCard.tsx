import { useState } from 'react';
import { ArrowRight, Check, Clock3, Lock, ShieldCheck, X } from 'lucide-react';
import type { Approval } from '@shared/types';
import { deptColor, formatAmount, formatDateTime, formatRelative, kindLabel } from '../utils';
import { ArtifactCard } from './ArtifactCard';
import { FailureNotice } from './FailureNotice';
import { editList, Operations, type Edits } from './Operations';
import { ApprovalStatusBadge, Badge, DeptChip, Spinner } from './ui';

export function ApprovalCard({
  approval: a,
  note,
  busy,
  onNote,
  onDecide,
  onOpenRun,
}: {
  approval: Approval;
  note: string;
  busy: string | null;
  onNote: (note: string) => void;
  onDecide: (
    decision: 'approved' | 'rejected',
    operations: ReturnType<typeof editList>,
    artifactEdits?: { id: string; body: string }[],
  ) => void;
  onOpenRun: (runId: string) => void;
}) {
  const [edits, setEdits] = useState<Edits>({});
  const [draftEdits, setDraftEdits] = useState<Record<string, string>>({});
  const c = deptColor(String(a.department_id));
  const isPending = a.status === 'pending';
  const isBusy = busy?.startsWith(`${a.id}:`);
  return (
    <article className="card approval-card">
      <div style={{ background: c.bg }} aria-hidden="true" />
      <div className="approval-card-inner">
        <div className="approval-card-top">
          <div className="approval-card-badges">
            <DeptChip id={String(a.department_id)} name={a.department_name} />
            <Badge tone={a.kind === 'gate' ? 'yellow' : 'blue'}>
              {a.kind === 'gate' ? <Lock size={11} /> : <ShieldCheck size={11} />}
              {kindLabel(a.kind)}
            </Badge>
            {isPending ? (
              <Badge tone="ink">
                <Clock3 size={11} /> {formatRelative(a.created_at)}
              </Badge>
            ) : (
              <ApprovalStatusBadge status={a.status} outcome={a.product_outcome} />
            )}
          </div>
        </div>

        <h2 className="approval-card-title">{a.title}</h2>
        {a.product_outcome === 'failed' ? (
          <FailureNotice
            error={a.description}
            title="This event could not be prepared."
            retryNote="Fixes do not retry this event automatically. After fixing it, open the run and press Run again, or send the event again."
          />
        ) : (
          <p className="approval-card-desc" style={{ marginBottom: 0 }}>
            {a.description}
          </p>
        )}
        {a.amount_cents !== null && a.amount_cents !== undefined ? (
          <div className="approval-amount">{formatAmount(a.amount_cents, a.currency)}</div>
        ) : null}

        <div className="approval-card-meta">
          <span>
            <strong>{a.agent_name}</strong> · {a.agent_job}
          </span>
          <span>·</span>
          <span>Opened {formatDateTime(a.created_at)}</span>
        </div>

        {(a.run_input || a.run_summary) && (
          <div className="approval-card-context">
            {a.run_input ? (
              <>
                <strong>Input</strong>
                {a.run_input}
              </>
            ) : (
              <>
                <strong>Summary</strong>
                {a.run_summary}
              </>
            )}
          </div>
        )}

        {/* Beside an editable proposal, a second copy of the draft would leave unclear which one is sent. */}
        {a.artifacts?.length && !a.operations?.some((o) => o.name !== 'none') ? (
          <div className="approval-work" role="region" aria-label={`Work for ${a.title}`}>
            {a.artifacts.map((artifact) => (
              <ArtifactCard key={artifact.id} artifact={artifact} />
            ))}
            {isPending ? (
              <details className="approval-card-context">
                <summary>Edit the draft before approving (optional)</summary>
                {a.artifacts.map((artifact) => (
                  <label key={artifact.id} className="field" style={{ marginTop: 8 }}>
                    <span className="field-label">{artifact.title}</span>
                    <textarea
                      className="textarea"
                      rows={5}
                      value={draftEdits[artifact.id] ?? artifact.body}
                      onChange={(e) => setDraftEdits((prev) => ({ ...prev, [artifact.id]: e.target.value }))}
                    />
                  </label>
                ))}
              </details>
            ) : null}
          </div>
        ) : null}

        <Operations approval={a} edits={edits} onEdit={setEdits} />

        {isPending ? (
          <>
            <div className="approval-card-actions">
              <input
                className="input"
                placeholder="Add a note (optional)"
                value={note}
                maxLength={600}
                onChange={(e) => onNote(e.target.value)}
                aria-label={`Decision note for ${a.title}`}
              />
            </div>
            <div className="approval-card-actions" style={{ marginTop: 9 }}>
              <button
                type="button"
                className="btn btn-primary"
                disabled={isBusy}
                onClick={() =>
                  onDecide(
                    'approved',
                    editList(edits),
                    (a.artifacts ?? [])
                      .filter(
                        (artifact) =>
                          draftEdits[artifact.id] !== undefined && draftEdits[artifact.id] !== artifact.body,
                      )
                      .map((artifact) => ({ id: artifact.id, body: draftEdits[artifact.id]! })),
                  )
                }
              >
                {busy === `${a.id}:approved` ? <Spinner size={14} /> : <Check size={15} />}
                {a.kind === 'gate' ? 'Approve' : 'Looks good'}
              </button>
              <button
                type="button"
                className="btn btn-danger"
                disabled={isBusy}
                onClick={() => onDecide('rejected', [], [])}
              >
                {busy === `${a.id}:rejected` ? <Spinner size={14} /> : <X size={15} />}
                Reject
              </button>
              <button type="button" className="btn btn-ghost" onClick={() => onOpenRun(a.run_id)}>
                See the work <ArrowRight size={14} />
              </button>
            </div>
          </>
        ) : (
          <div className="approval-card-context" style={{ marginTop: 12 }}>
            <strong>
              {a.product_outcome === 'failed'
                ? 'Headcount could not finish this event'
                : a.product_outcome === 'cancelled'
                  ? 'This run was cancelled'
                  : a.status === 'approved'
                    ? 'You approved this'
                    : 'You rejected this'}{' '}
              · {formatDateTime(a.decided_at)}
            </strong>
            {a.product_outcome === 'failed'
              ? 'Check the provider settings before trying again.'
              : a.decision_note
                ? `“${a.decision_note}”`
                : 'No note was left.'}
          </div>
        )}
        {!isPending && (
          <div className="approval-card-actions">
            <button type="button" className="btn btn-sm" onClick={() => onOpenRun(a.run_id)}>
              See the work <ArrowRight size={13} />
            </button>
          </div>
        )}
      </div>
    </article>
  );
}
