import { Plus, X } from 'lucide-react';
import type { SignalSource } from '@shared/types';
import { api } from '../../api';
import type { AddAgentStart } from '../../components/AddAgent';
import { Badge, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';

/** What one product declared: who works on each event, and what agents may propose. */
export function ProductSettings({
  source,
  onChanged,
  onAddAgent,
}: {
  source: SignalSource;
  onChanged: () => void;
  onAddAgent: (start: AddAgentStart) => void;
}) {
  const toast = useToast();

  async function save(path: string, options: RequestInit) {
    try {
      await api(`/api/sources/${source.id}/${path}`, options);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  return (
    <div className="product">
      <h3 className="section-label">It sends</h3>
      {source.events.map((event) => (
        <div key={event.type} className="product-event">
          <strong>{event.description || event.type}</strong>
          <span className="field-hint">
            <code>{event.type}</code>
            {event.origin === 'owner' ? ' · configured here' : ''}
          </span>
          {event.agents.some((a) => a.enabled) ? null : (
            <span className="field-hint">
              {event.agents.length ? 'Its agent is off' : 'No agent yet'}, so {source.name} keeps these until there is
              one.
            </span>
          )}
          <div className="chip-list">
            {event.agents.map((a) => (
              <Badge key={a.id} tone={a.enabled ? 'green' : 'neutral'}>
                {a.name}
                {a.enabled ? (a.acts ? ', answers' : ', only reads') : ', off'}
                <button
                  type="button"
                  className="badge-remove"
                  aria-label={`Stop sending ${event.description || event.type} to ${a.name}`}
                  onClick={() =>
                    void save(`events/${encodeURIComponent(event.type)}/agents/${a.id}`, { method: 'DELETE' })
                  }
                >
                  <X size={11} />
                </button>
              </Badge>
            ))}
            <button
              type="button"
              className="btn btn-sm"
              aria-label={`Add an agent for ${event.description || event.type}`}
              onClick={() => onAddAgent({ event: { sourceId: source.id, type: event.type } })}
            >
              <Plus size={13} /> {event.agents.length ? 'Add another' : 'Add an agent'}
            </button>
          </div>
        </div>
      ))}
      {source.operations.length ? <h3 className="section-label">Agents may ask it to</h3> : null}
      {source.operations.map((o) => (
        <label key={o.name} className="check-label">
          <input
            type="checkbox"
            checked={o.enabled}
            onChange={(e) =>
              void save(`operations/${encodeURIComponent(o.name)}`, {
                method: 'PATCH',
                body: JSON.stringify({ enabled: e.target.checked }),
              })
            }
          />
          <span>{o.description || o.name}</span>
        </label>
      ))}
    </div>
  );
}
