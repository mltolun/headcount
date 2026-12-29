import { AGENT_PROFILES, profileOf } from '@shared/agents';
import { DEPT_COLORS } from '@shared/catalog';
import { formatMoney } from '@shared/money';
import type { Agent, Approval, ApprovalKind, RunStatus, Verdict } from '@shared/types';

export const STATUS_LABEL: Record<RunStatus, string> = {
  queued: 'Queued',
  running: 'Running',
  waiting_approval: 'Needs you',
  completed: 'Completed',
  rejected: 'Rejected',
  failed: 'Failed',
  cancelled: 'Cancelled',
};

export function deptColor(id: string): { bg: string; soft: string; text: string; border: string } {
  return DEPT_COLORS[id] || { bg: '#EFEADD', soft: '#F7F4EC', text: '#3A3731', border: '#CFC8B8' };
}

export function formatRelative(iso: string | null | undefined, now = Date.now()): string {
  if (!iso) return '—';
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return '—';
  const diff = Math.round((now - t) / 1000);
  const future = diff < 0;
  const s = Math.abs(diff);
  if (s < 45) return future ? 'in a moment' : 'just now';
  if (s < 3600) return future ? `in ${Math.max(1, Math.round(s / 60))}m` : `${Math.max(1, Math.round(s / 60))}m ago`;
  if (s < 86400)
    return future ? `in ${Math.max(1, Math.round(s / 3600))}h` : `${Math.max(1, Math.round(s / 3600))}h ago`;
  if (s < 86400 * 7)
    return future ? `in ${Math.max(1, Math.round(s / 86400))}d` : `${Math.max(1, Math.round(s / 86400))}d ago`;
  return new Date(iso).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export function formatFullDateTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleString(undefined, {
    year: 'numeric',
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

/** Upcoming schedule chips are shown in UTC so they match cron expressions. */
export function utcChip(iso: string): { weekday: string; time: string; date: string } {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return { weekday: '—', time: '—', date: '—' };
  const weekday = d.toLocaleDateString('en-US', { weekday: 'short', timeZone: 'UTC' });
  const time = d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', timeZone: 'UTC' });
  const date = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return { weekday, time, date };
}

export function formatLatency(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return '—';
  if (ms < 1000) return `${Math.round(ms)}ms`;
  return `${(ms / 1000).toFixed(ms < 10000 ? 1 : 0)}s`;
}

export function formatUsd(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n === 0) return '$0';
  if (n < 0.01) return `$${n.toFixed(4)}`;
  return `$${n.toFixed(2)}`;
}

export function formatAmount(cents: number | null | undefined, currency: string | null | undefined): string {
  if (cents === null || cents === undefined) return '';
  return formatMoney(cents, currency);
}

export function formatTokens(n: number | null | undefined): string {
  if (n === null || n === undefined) return '—';
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1000) return `${(n / 1000).toFixed(1)}k`;
  return String(n);
}

export function formatPct(n: number | null | undefined, digits = 0): string {
  if (n === null || n === undefined) return '—';
  return `${n.toFixed(digits)}%`;
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]!.toUpperCase())
    .join('');
}

export function shortId(id: string): string {
  return id.replace(/^(run|apr|art|eval|sig)-/, '').slice(0, 8);
}

export function greeting(date = new Date()): string {
  const h = date.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

export function kindLabel(kind: ApprovalKind | undefined): string {
  return kind === 'spot_check' ? 'Spot check' : 'Needs approval';
}

export function verdictLabel(v: Verdict | null | undefined): string {
  if (v === 'good') return 'Good';
  if (v === 'needs_work') return 'Needs work';
  if (v === 'bad') return 'Bad';
  return '';
}

export function statusTone(status: RunStatus): 'neutral' | 'green' | 'yellow' | 'red' | 'blue' | 'ink' {
  switch (status) {
    case 'completed':
      return 'green';
    case 'waiting_approval':
      return 'yellow';
    case 'rejected':
    case 'failed':
      return 'red';
    case 'running':
      return 'blue';
    case 'queued':
    case 'cancelled':
      return 'neutral';
  }
}

export function friendlyError(err: unknown): string {
  return err instanceof Error ? err.message : 'Something went wrong.';
}

export function scheduleHint(agentId: string, agent?: Agent): string {
  const hint = agent ? profileOf(agent)?.hint : AGENT_PROFILES[agentId]?.hint;
  return hint ?? 'Optional context for this run.';
}

export interface DecisionResponse {
  approval: Approval;
}

export function decisionMessage({ approval }: DecisionResponse): string {
  if (approval.status === 'rejected') return 'Rejected.';
  if (approval.delivery_status === 'delivered') return 'Approved and sent to your action webhook.';
  if (approval.delivery_status === 'pending')
    return 'Approved. Your action webhook did not accept it yet, so it will be retried.';
  return 'Approved. Headcount does not carry out the action for you.';
}
