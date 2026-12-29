import { useState, type FormEvent } from 'react';
import { Plus, Send, Trash2 } from 'lucide-react';
import type { ApiResponses } from '@shared/api';
import type { SignalSource } from '@shared/types';
import { api, post } from '../../api';
import type { AddAgentStart } from '../../components/AddAgent';
import { Badge, Spinner, useToast } from '../../components/ui';
import { formatRelative, friendlyError } from '../../utils';
import { CopyBlock } from './CopyBlock';
import { ProductSettings } from './ProductSettings';

export function SourcesCard({
  sources,
  onChanged,
  onAddAgent,
  onAddCase,
}: {
  sources: SignalSource[];
  onChanged: () => void;
  onAddAgent: (start: AddAgentStart) => void;
  onAddCase: (source: SignalSource) => void;
}) {
  const toast = useToast();
  const [name, setName] = useState('');
  const [mask, setMask] = useState(true);
  const [busy, setBusy] = useState(false);
  const [created, setCreated] = useState<ApiResponses['POST /api/sources'] | null>(null);

  async function add(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      setCreated(await post<ApiResponses['POST /api/sources']>('/api/sources', { name: name.trim(), mask }));
      setName('');
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function remove(source: SignalSource) {
    if (!window.confirm(`Remove ${source.name}? Its token stops working at once. You cannot undo this.`)) return;
    try {
      await api(`/api/sources/${source.id}`, { method: 'DELETE' });
      if (created?.source.id === source.id) setCreated(null);
      toast.success(`${source.name} removed.`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  // Sent without the sign-in cookie, so that it proves the token works on its own.
  async function test(token: string) {
    setBusy(true);
    try {
      const res = await fetch('/api/signals', {
        method: 'POST',
        credentials: 'omit',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'ticket.created',
          title: 'Test ticket: charged twice',
          body: 'I was charged $49 twice this month. Can I get one back?',
        }),
      });
      const answer = (await res.json()) as { run_ids?: string[]; error?: string };
      if (!res.ok) throw new Error(answer.error || `Refused with ${res.status}.`);
      const n = answer.run_ids?.length ?? 0;
      toast.success(
        n
          ? `The token works. ${n} ${n === 1 ? 'agent' : 'agents'} started.`
          : 'The token works. No agent handles tickets yet.',
      );
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">Connected tools</h2>
          <p className="field-hint">Each tool gets its own token, so you can remove one without touching the others.</p>
        </div>
      </div>

      <form onSubmit={add}>
        <div className="field">
          <label className="field-label" htmlFor="source-name">
            Tool name
          </label>
          <input
            id="source-name"
            className="input"
            value={name}
            maxLength={40}
            placeholder="My website, Zendesk, Zapier…"
            onChange={(e) => setName(e.target.value)}
          />
        </div>
        <label className="check-label">
          <input type="checkbox" checked={mask} onChange={(e) => setMask(e.target.checked)} />
          Hide emails, phone numbers, and card numbers in what it sends
        </label>
        <p className="field-hint">Names and street addresses are not detected.</p>
        <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !name.trim()}>
          {busy ? <Spinner size={13} /> : <Plus size={13} />} Create token
        </button>
      </form>

      {created ? (
        <div className="callout success new-token" role="status">
          <strong>Token for {created.source.name}. Copy it now, it is not shown again.</strong>
          <CopyBlock label="Token" text={created.token} />
          <button type="button" className="btn btn-sm" onClick={() => void test(created.token)} disabled={busy}>
            <Send size={13} /> Send a test ticket
          </button>
          <span className="field-hint">
            Starts the agents that handle tickets. With a live model, this costs money.
          </span>
        </div>
      ) : null}

      {sources.length ? (
        <ul className="source-list">
          {sources.map((source) => (
            <li key={source.id} style={{ flexWrap: 'wrap' }}>
              <span className="check-body">
                <strong>{source.name}</strong>
                <span>{source.last_used_at ? `Last used ${formatRelative(source.last_used_at)}` : 'Not used yet'}</span>
              </span>
              <Badge tone={source.mask ? 'green' : 'neutral'}>{source.mask ? 'Details hidden' : 'Sent as is'}</Badge>
              <button
                type="button"
                className="icon-btn"
                aria-label={`Remove ${source.name}`}
                onClick={() => void remove(source)}
              >
                <Trash2 size={14} />
              </button>
              {source.events.length || source.operations.length ? (
                <ProductSettings source={source} onChanged={onChanged} onAddAgent={onAddAgent} />
              ) : null}
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Add a case to ${source.name}`}
                onClick={() => onAddCase(source)}
              >
                <Plus size={13} /> Add a case
              </button>
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
