import { useState, type ReactNode } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  Bell,
  Bot,
  Check,
  CircleDollarSign,
  Cloud,
  KeyRound,
  ListChecks,
  Minus,
  Rocket,
  Trash2,
  Webhook,
} from 'lucide-react';
import type { SettingsResponse } from '@shared/types';
import { api } from '../../api';
import { Spinner, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';
import type { SettingsCardProps } from './form';
import { StartDialog } from './StartDialog';

export function StatusColumn({
  payload,
  onSaved,
  onNavigate,
}: SettingsCardProps & { onNavigate: (path: string) => void }) {
  const toast = useToast();
  const [clearingDemo, setClearingDemo] = useState(false);
  const [starting, setStarting] = useState(false);
  const s = payload.settings;
  const meta = payload.meta;
  const overBudget = meta.month_spend_usd >= s.monthly_budget_usd;

  async function clearDemo() {
    if (
      !window.confirm(
        'Remove the demo runs, approvals, ratings, and signals? Your own work is kept. You cannot undo this.',
      )
    )
      return;
    setClearingDemo(true);
    try {
      onSaved(await api<SettingsResponse>('/api/demo', { method: 'DELETE' }));
      toast.success('Demo data removed.');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setClearingDemo(false);
    }
  }

  return (
    <div className="settings-col">
      <section className="card setting-card">
        <div className="setting-card-head">
          <div>
            <h2 className="card-title">Status</h2>
          </div>
        </div>
        <div className="check-list">
          <HealthRow
            ok={meta.queue_binding}
            label="Queue"
            detail={meta.queue_binding ? 'Connected' : 'Not connected. Runs still work, but are less reliable'}
            icon={<ListChecks size={12} />}
          />
          <HealthRow
            ok={meta.ai_binding}
            optional={s.provider !== 'workers_ai'}
            label="Workers AI"
            detail={meta.ai_binding ? 'Available' : 'Not connected. Only needed for Workers AI models'}
            icon={<Cloud size={12} />}
          />
          <HealthRow
            ok={meta.api_key_configured}
            optional={s.provider !== 'openai_compatible'}
            label="Provider API key"
            detail={
              meta.api_key_configured ? 'LLM_API_KEY is set' : 'Not set. Only needed for OpenAI-compatible providers'
            }
            icon={<KeyRound size={12} />}
          />
          <HealthRow
            ok={!overBudget}
            label="Monthly budget"
            detail={
              overBudget
                ? `Used up: $${meta.month_spend_usd.toFixed(2)} of $${s.monthly_budget_usd.toFixed(2)}. Live models are stopped`
                : `About $${meta.month_spend_usd.toFixed(2)} of $${s.monthly_budget_usd.toFixed(2)} used`
            }
            icon={<CircleDollarSign size={12} />}
          />
          <HealthRow
            ok={meta.action_webhook}
            optional
            label="Action webhook"
            detail={
              meta.action_webhook
                ? 'Approved actions are sent to your system'
                : 'Not set up. Approvals are only recorded'
            }
            icon={<Webhook size={12} />}
          />
          <HealthRow
            ok={meta.alerts}
            optional
            label="Alerts"
            detail={
              meta.alerts
                ? 'New approvals and failures are sent to your chat'
                : 'Not set up. Check the dashboard for approvals and failures'
            }
            icon={<Bell size={12} />}
          />
          <HealthRow
            ok={!meta.demo_mode}
            label="Demo data"
            detail={meta.demo_mode ? 'Loaded, and counts toward trust scores' : 'None loaded'}
            icon={<Bot size={12} />}
          />
        </div>
        {meta.demo_mode || s.provider === 'simulation' ? (
          <button
            type="button"
            className="btn btn-primary"
            style={{ marginTop: 12, marginRight: 8 }}
            onClick={() => setStarting(true)}
          >
            <Rocket size={14} /> Start for real
          </button>
        ) : null}
        {starting ? (
          <StartDialog payload={payload} onSaved={onSaved} onClose={() => setStarting(false)} onNavigate={onNavigate} />
        ) : null}
        {meta.demo_mode ? (
          <button
            type="button"
            className="btn btn-danger"
            style={{ marginTop: 12 }}
            onClick={clearDemo}
            disabled={clearingDemo}
          >
            {clearingDemo ? <Spinner size={14} /> : <Trash2 size={14} />} Remove demo data
          </button>
        ) : null}
      </section>

      <section className="card setting-card">
        <div className="setting-card-head">
          <div>
            <h2 className="card-title">Export</h2>
          </div>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <a className="btn" href="/api/export/runs.csv" download>
            <ArrowDownToLine size={14} /> Newest 5,000 runs (CSV)
          </a>
          <a className="btn" href="/api/export/evaluations.csv" download>
            <ArrowDownToLine size={14} /> Newest 5,000 ratings (CSV)
          </a>
        </div>
      </section>
    </div>
  );
}

function HealthRow({
  ok,
  optional = false,
  label,
  detail,
  icon,
}: {
  ok: boolean;
  optional?: boolean;
  label: string;
  detail: string;
  icon: ReactNode;
}) {
  return (
    <div className="check-row">
      <span className={`check-icon ${ok ? 'ok' : optional ? '' : 'warn'}`}>
        {ok ? <Check size={13} /> : optional ? <Minus size={13} /> : <AlertTriangle size={13} />}
      </span>
      <span className="check-body">
        <strong>{label}</strong>
        <span>{detail}</span>
      </span>
      <span className="muted" aria-hidden="true">
        {icon}
      </span>
    </div>
  );
}
