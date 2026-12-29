import { Send } from 'lucide-react';
import type { Approval, Proposal } from '@shared/types';
import { Badge } from './ui';

export type Edits = Record<string, Record<string, unknown>>;

/** The changed operations, in the shape the decision endpoint takes. */
export const editList = (edits: Edits) => Object.entries(edits).map(([id, params]) => ({ id, params }));

function Outcome({ operation: o }: { operation: Proposal }) {
  const badge = !o.status ? (
    <Badge tone="yellow">Waiting for the product</Badge>
  ) : o.status === 'done' ? (
    <Badge tone="green">Done</Badge>
  ) : (
    <Badge tone="red">
      {o.status === 'failed' && o.retryable ? 'Failed, will retry' : `Not done: ${o.status}`}
      {o.detail ? ` — ${o.detail}` : ''}
    </Badge>
  );
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {badge}
      {o.url ? (
        <a className="card-link" href={o.url} target="_blank" rel="noreferrer">
          Open result
        </a>
      ) : null}
    </span>
  );
}

/** What a connected product will be asked to do. Text can be changed until the request is decided. */
export function Operations({
  approval,
  edits,
  onEdit,
}: {
  approval: Approval;
  edits: Edits;
  onEdit: (edits: Edits) => void;
}) {
  const pending = approval.status === 'pending';
  const operations = approval.operations?.filter((o) => o.name !== 'none' || !pending);
  if (!operations?.length) return null;
  return (
    <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
      {operations.map((o) => {
        const params = edits[o.id] ?? o.params;
        return (
          <div key={o.id} className="approval-card-context">
            <strong style={{ display: 'inline-flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <span>
                <Send size={12} />{' '}
                {o.name === 'none' ? `Tell the product about ${o.record}` : `${o.name} · ${o.record}`}
              </span>
              {o.record_url ? (
                <a className="card-link" href={o.record_url} target="_blank" rel="noreferrer">
                  Open record
                </a>
              ) : null}
            </strong>
            {Object.entries(params).map(([key, value]) =>
              pending && typeof value === 'string' ? (
                <label key={key} className="field" style={{ display: 'block', marginTop: 6 }}>
                  <span className="field-label">{key}</span>
                  <textarea
                    className="input"
                    rows={Math.min(12, Math.max(2, Math.ceil(value.length / 70) + value.split('\n').length - 1))}
                    style={{ width: '100%', resize: 'vertical' }}
                    value={value}
                    onChange={(e) => onEdit({ ...edits, [o.id]: { ...params, [key]: e.target.value } })}
                  />
                </label>
              ) : (
                <div key={key} style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
                  <span className="muted">{key}: </span>
                  {typeof value === 'string' ? value : JSON.stringify(value)}
                </div>
              ),
            )}
            {pending ? null : (
              <div style={{ marginTop: 6 }}>
                <Outcome operation={o} />
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
