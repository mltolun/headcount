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

type ParamPath = (string | number)[];

function setAtPath(root: unknown, path: ParamPath, value: unknown): unknown {
  if (!path.length) return value;
  const [head, ...rest] = path as [string | number, ...(string | number)[]];
  if (Array.isArray(root)) {
    const copy = root.slice();
    copy[Number(head)] = setAtPath(root[Number(head)], rest, value);
    return copy;
  }
  const out = { ...(root as Record<string, unknown>) };
  out[String(head)] = setAtPath(out[String(head)], rest, value);
  return out;
}

function ParamField({
  name,
  value,
  path,
  pending,
  onChange,
}: {
  name: string;
  value: unknown;
  path: ParamPath;
  pending: boolean;
  onChange: (path: ParamPath, value: unknown) => void;
}) {
  if (typeof value === 'string' && pending) {
    return (
      <label className="field" style={{ display: 'block', marginTop: 6 }}>
        <span className="field-label">{path.join('.')}</span>
        <textarea
          className="input"
          rows={Math.min(12, Math.max(2, Math.ceil(value.length / 70) + value.split('\n').length - 1))}
          style={{ width: '100%', resize: 'vertical' }}
          value={value}
          onChange={(e) => onChange(path, e.target.value)}
        />
      </label>
    );
  }
  if (value && typeof value === 'object') {
    const entries: [string | number, unknown][] = Array.isArray(value)
      ? value.map((item, index) => [index, item])
      : Object.entries(value as Record<string, unknown>);
    if (!entries.length) {
      return (
        <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
          <span className="muted">{path.join('.')}: </span>
          {JSON.stringify(value)}
        </div>
      );
    }
    if (!pending) {
      return (
        <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
          <span className="muted">{name}: </span>
          {JSON.stringify(value)}
        </div>
      );
    }
    return (
      <fieldset
        style={{ border: '1px solid var(--line, #d8d0bd)', borderRadius: 8, padding: '6px 10px', marginTop: 6 }}
      >
        <legend className="field-label">{path.join('.')}</legend>
        {entries.map(([key, item]) => (
          <ParamField
            key={`${path.join('.')}.${String(key)}`}
            name={String(key)}
            value={item}
            path={[...path, key]}
            pending={pending}
            onChange={onChange}
          />
        ))}
      </fieldset>
    );
  }
  return (
    <div style={{ marginTop: 4, whiteSpace: 'pre-wrap' }}>
      <span className="muted">{path.join('.')}: </span>
      {typeof value === 'string' ? value : JSON.stringify(value)}
    </div>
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
        const setParam = (path: ParamPath, value: unknown) =>
          onEdit({ ...edits, [o.id]: setAtPath(params, path, value) as Record<string, unknown> });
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
            {Object.entries(params).map(([key, value]) => (
              <ParamField key={key} name={key} value={value} path={[key]} pending={pending} onChange={setParam} />
            ))}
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
