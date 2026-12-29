import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AlertCircle, Check, Info, Loader2, X } from 'lucide-react';
import type { Approval, ApprovalStatus, RunStatus, Verdict } from '@shared/types';
import { post } from '../api';
import { STATUS_LABEL, deptColor, friendlyError, statusTone, verdictLabel } from '../utils';

/* ───────────────────────────── Toasts ───────────────────────────── */

type ToastKind = 'success' | 'error' | 'info';
interface ToastItem {
  id: number;
  kind: ToastKind;
  message: string;
}

interface ToastApi {
  show: (message: string, kind?: ToastKind) => void;
  success: (message: string) => void;
  error: (message: string) => void;
  info: (message: string) => void;
}

const ToastContext = createContext<ToastApi | null>(null);

export function useToast(): ToastApi {
  const ctx = useContext(ToastContext);
  if (!ctx) throw new Error('useToast must be used inside ToastProvider');
  return ctx;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const counter = useRef(0);

  const dismiss = useCallback((id: number) => {
    setItems((list) => list.filter((t) => t.id !== id));
  }, []);

  const show = useCallback(
    (message: string, kind: ToastKind = 'success') => {
      const id = ++counter.current;
      setItems((list) => [...list.slice(-2), { id, kind, message }]);
      window.setTimeout(() => dismiss(id), kind === 'error' ? 5200 : 3400);
    },
    [dismiss],
  );

  const api = useMemo<ToastApi>(
    () => ({
      show,
      success: (m) => show(m, 'success'),
      error: (m) => show(m, 'error'),
      info: (m) => show(m, 'info'),
    }),
    [show],
  );

  return (
    <ToastContext.Provider value={api}>
      {children}
      <div className="toast-wrap" role="status" aria-live="polite">
        {items.map((t) => (
          <div key={t.id} className={`toast ${t.kind === 'error' ? 'error' : ''}`}>
            {t.kind === 'error' ? (
              <AlertCircle size={16} />
            ) : t.kind === 'success' ? (
              <Check size={16} />
            ) : (
              <Info size={16} />
            )}
            <span>{t.message}</span>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/* ───────────────────────────── Small atoms ───────────────────────────── */

export function Spinner({ size = 18 }: { size?: number }) {
  return <Loader2 size={size} className="spin" aria-hidden="true" />;
}

export function Badge({
  tone = 'neutral',
  children,
  title,
}: {
  tone?: 'neutral' | 'green' | 'yellow' | 'red' | 'blue' | 'purple' | 'ink';
  children: ReactNode;
  title?: string;
}) {
  return (
    <span className={`badge badge-${tone}`} title={title}>
      {children}
    </span>
  );
}

export function StatusBadge({ status }: { status: RunStatus }) {
  const tone = statusTone(status);
  return (
    <Badge tone={tone}>
      {status === 'running' && <Spinner size={11} />}
      {STATUS_LABEL[status]}
    </Badge>
  );
}

export function VerdictBadge({ verdict }: { verdict: Verdict | null | undefined }) {
  if (!verdict) return null;
  const tone = verdict === 'good' ? 'green' : verdict === 'needs_work' ? 'yellow' : 'red';
  return <Badge tone={tone}>{verdictLabel(verdict)}</Badge>;
}

export function ApprovalStatusBadge({
  status,
  outcome,
}: {
  status: ApprovalStatus;
  outcome?: Approval['product_outcome'];
}) {
  if (outcome === 'failed') return <Badge tone="red">Run failed</Badge>;
  if (outcome === 'cancelled') return <Badge tone="red">Cancelled</Badge>;
  if (status === 'approved')
    return (
      <span className="stamp approved">
        <Check size={12} /> Approved
      </span>
    );
  if (status === 'rejected')
    return (
      <span className="stamp rejected">
        <X size={12} /> Rejected
      </span>
    );
  return <Badge tone="yellow">Needs you</Badge>;
}

/** Shows what happened when an approved action was sent to the owner's webhook. */
export function DeliveryNote({ approval, onChanged }: { approval: Approval; onChanged: () => void }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  if (!approval.delivery_status) return null;

  async function retry() {
    setBusy(true);
    try {
      await post(`/api/approvals/${approval.id}/redeliver`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
      {approval.delivery_status === 'delivered' ? <Badge tone="green">Sent to webhook</Badge> : null}
      {approval.delivery_status === 'pending' ? <Badge tone="yellow">Webhook retrying</Badge> : null}
      {approval.delivery_status === 'failed' ? <Badge tone="red">Webhook failed</Badge> : null}
      {approval.delivery_error ? <span className="muted">{approval.delivery_error}</span> : null}
      {approval.delivery_status === 'failed' ? (
        <button type="button" className="btn btn-sm" onClick={retry} disabled={busy}>
          Send again
        </button>
      ) : null}
    </div>
  );
}

export function DeptChip({ id, name, short }: { id: string; name?: string; short?: boolean }) {
  const c = deptColor(id);
  const label = name || (short ? id : id.charAt(0).toUpperCase() + id.slice(1));
  return (
    <span className="dept-chip" style={{ background: c.soft, color: c.text, borderColor: c.border }}>
      {label}
    </span>
  );
}

export function EmptyState({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className="empty-state">
      <div className="empty-state-icon">{icon}</div>
      <h3>{title}</h3>
      {children ? <p>{children}</p> : null}
    </div>
  );
}

export function PageLoading({ label = 'Loading…' }: { label?: string }) {
  return (
    <div className="page-loading">
      <Spinner size={26} />
      <span>{label}</span>
    </div>
  );
}

export function PageError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <div className="page-error" role="alert">
      <span>{message}</span>
      {onRetry ? (
        <button type="button" className="btn btn-sm" onClick={onRetry}>
          Try again
        </button>
      ) : null}
    </div>
  );
}

export function Switch({
  checked,
  onChange,
  disabled,
  label,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
  label: string;
}) {
  return (
    <label className="switch">
      <input
        type="checkbox"
        checked={checked}
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span className="track" />
    </label>
  );
}

/* ───────────────────────────── Drawer ───────────────────────────── */

export function Drawer({
  onClose,
  labelledBy,
  className = '',
  children,
}: {
  onClose: () => void;
  labelledBy: string;
  className?: string;
  children: ReactNode;
}) {
  const panelRef = useRef<HTMLDivElement | null>(null);
  const onCloseRef = useRef(onClose);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  // Runs once per opening: re-running on a new onClose would pull focus out of a field mid-typing.
  useEffect(() => {
    const opener = document.activeElement;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
      const panel = panelRef.current;
      if (e.key !== 'Tab' || !panel) return;
      const items = [
        ...panel.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex="0"]'),
      ].filter((el) => !el.matches(':disabled') && el.getClientRects().length > 0);
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      const outside = !panel.contains(active);
      if (e.shiftKey ? outside || active === panel || active === first : outside || active === last) {
        e.preventDefault();
        (e.shiftKey ? last : first)?.focus();
      }
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    panelRef.current?.focus();
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus();
    };
  }, []);

  return (
    <>
      <button type="button" className="drawer-backdrop" aria-label="Close panel" onClick={onClose} />
      <div
        className={`drawer ${className}`}
        role="dialog"
        aria-modal="true"
        aria-labelledby={labelledBy}
        ref={panelRef}
        tabIndex={-1}
      >
        {children}
      </div>
    </>
  );
}

/* ───────────────────────────── Tiny safe markdown ───────────────────────────── */

function inline(text: string, keyPrefix: string): ReactNode[] {
  // Handles **bold** and `code` only — never raw HTML.
  const parts: ReactNode[] = [];
  const regex = /(\*\*[^*]+\*\*|`[^`]+`)/g;
  let last = 0;
  let match: RegExpExecArray | null;
  let i = 0;
  while ((match = regex.exec(text))) {
    if (match.index > last) parts.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('**')) parts.push(<strong key={`${keyPrefix}-b${i}`}>{token.slice(2, -2)}</strong>);
    else parts.push(<code key={`${keyPrefix}-c${i}`}>{token.slice(1, -1)}</code>);
    last = match.index + token.length;
    i++;
  }
  if (last < text.length) parts.push(text.slice(last));
  return parts;
}

/** Minimal markdown-ish renderer built from React nodes. Safe for model output. */
export function Markdown({ text }: { text: string }) {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  let listOrdered = false;
  let para: string[] = [];
  let listKey = 0;

  const flushPara = () => {
    if (!para.length) return;
    blocks.push(<p key={`p${blocks.length}`}>{inline(para.join('\n'), `p${blocks.length}`)}</p>);
    para = [];
  };
  const flushList = () => {
    if (!list.length) return;
    const items = list.map((item, i) => <li key={i}>{inline(item, `li${listKey}-${i}`)}</li>);
    blocks.push(listOrdered ? <ol key={`l${listKey}`}>{items}</ol> : <ul key={`l${listKey}`}>{items}</ul>);
    list = [];
    listKey++;
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (!line.trim()) {
      flushPara();
      flushList();
      continue;
    }
    const heading = /^(#{1,3})\s+(.*)$/.exec(line);
    if (heading) {
      flushPara();
      flushList();
      const level = heading[1]!.length;
      const content = inline(heading[2]!, `h${blocks.length}`);
      blocks.push(
        level === 1 ? (
          <h1 key={`h${blocks.length}`}>{content}</h1>
        ) : level === 2 ? (
          <h2 key={`h${blocks.length}`}>{content}</h2>
        ) : (
          <h3 key={`h${blocks.length}`}>{content}</h3>
        ),
      );
      continue;
    }
    const bullet = /^(\s*)[-•*]\s+(.*)$/.exec(line);
    if (bullet) {
      flushPara();
      if (list.length && listOrdered) flushList();
      listOrdered = false;
      list.push(bullet[2]!);
      continue;
    }
    const numbered = /^(\s*)\d+[.)]\s+(.*)$/.exec(line);
    if (numbered) {
      flushPara();
      if (list.length && !listOrdered) flushList();
      listOrdered = true;
      list.push(numbered[2]!);
      continue;
    }
    if (/^\s{2,}\S/.test(line) && list.length) {
      // Continuation line of the previous list item (e.g. "Why: …").
      list[list.length - 1] = `${list[list.length - 1]} ${line.trim()}`;
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  return <div className="md">{blocks}</div>;
}
