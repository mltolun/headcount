import { useState, type FormEvent } from 'react';
import { Plus, RefreshCw, ShieldOff, Trash2 } from 'lucide-react';
import type { ApiResponses } from '@shared/api';
import type { SignalSource } from '@shared/types';
import { api, post } from '../../api';
import type { AddAgentStart } from '../../components/AddAgent';
import { Badge, Spinner, useToast } from '../../components/ui';
import { formatDateTime, formatRelative, friendlyError } from '../../utils';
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
  const [rotated, setRotated] = useState<{
    id: string;
    name: string;
    token: string;
    previousExpires: string | null;
  } | null>(null);
  const [rotating, setRotating] = useState<string | null>(null);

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

  async function rotate(source: SignalSource) {
    if (
      !window.confirm(
        `Rotate ${source.name}’s token? The new token works at once, and the old one keeps working for 24 hours before it stops.`,
      )
    )
      return;
    setRotating(source.id);
    try {
      const made = await post<ApiResponses['POST /api/sources/{id}/rotate']>(`/api/sources/${source.id}/rotate`, {});
      setRotated({
        id: source.id,
        name: source.name,
        token: made.token,
        previousExpires: made.source.previous_token_expires_at,
      });
      if (created?.source.id === source.id) setCreated(null);
      toast.success(`${source.name} has a new token.`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setRotating(null);
    }
  }

  async function revokePrevious(source: SignalSource) {
    if (!window.confirm(`Stop accepting ${source.name}’s old token now? The current token keeps working.`)) return;
    try {
      await post(`/api/sources/${source.id}/revoke-previous`, {});
      toast.success('Old token revoked.');
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  async function remove(source: SignalSource) {
    if (!window.confirm(`Remove ${source.name}? Its token stops working at once. You cannot undo this.`)) return;
    try {
      await api(`/api/sources/${source.id}`, { method: 'DELETE' });
      if (created?.source.id === source.id) setCreated(null);
      if (rotated?.id === source.id) setRotated(null);
      toast.success(`${source.name} removed.`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">Connected tools</h2>
          <p className="field-hint">
            Each tool gets its own token, so you can rotate or remove one without touching the others.
          </p>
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
            placeholder="My website, contact form, helpdesk…"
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
          <span className="field-hint">
            Use it with the Connect contract below. Events you send with it appear under Latest signals.
          </span>
        </div>
      ) : null}

      {rotated ? (
        <div className="callout success new-token" role="status">
          <strong>New token for {rotated.name}. Copy it now, it is not shown again.</strong>
          <CopyBlock label="Token" text={rotated.token} />
          <span className="field-hint">
            Replace the token in the tool now.{' '}
            {rotated.previousExpires
              ? `The old token keeps working until ${formatDateTime(rotated.previousExpires)}.`
              : 'The old token has stopped.'}
          </span>
        </div>
      ) : null}

      {sources.length ? (
        <ul className="source-list">
          {sources.map((source) => (
            <li key={source.id} style={{ flexWrap: 'wrap' }}>
              <span className="check-body">
                <strong>{source.name}</strong>
                <span>
                  {source.last_seen_at || source.last_used_at
                    ? `Last seen ${formatRelative(source.last_seen_at ?? source.last_used_at)}`
                    : 'Not used yet'}
                  {' · '}
                  {source.manifest_at
                    ? `Manifest ${formatRelative(source.manifest_at)}${
                        source.manifest_product
                          ? ` (${source.manifest_product}${
                              source.manifest_language ? `, ${source.manifest_language}` : ''
                            })`
                          : ''
                      }`
                    : 'No manifest yet'}
                </span>
                {source.previous_token_expires_at ? (
                  <span className="field-hint">
                    Old token still accepted until {formatDateTime(source.previous_token_expires_at)}.{' '}
                    <button
                      type="button"
                      className="btn btn-sm"
                      aria-label={`Revoke old token for ${source.name}`}
                      onClick={() => void revokePrevious(source)}
                    >
                      <ShieldOff size={12} /> Revoke old token
                    </button>
                  </span>
                ) : null}
              </span>
              <Badge tone={source.mask ? 'green' : 'neutral'}>{source.mask ? 'Details hidden' : 'Sent as is'}</Badge>
              <button
                type="button"
                className="btn btn-sm"
                aria-label={`Rotate token for ${source.name}`}
                disabled={rotating === source.id}
                onClick={() => void rotate(source)}
              >
                {rotating === source.id ? <Spinner size={13} /> : <RefreshCw size={13} />} Rotate token
              </button>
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
