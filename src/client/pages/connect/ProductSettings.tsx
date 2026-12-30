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
      <h3 className="section-label">Cases</h3>
      {source.events.map((event) => (
        <div key={event.type} className="product-event">
          <strong>{event.description || event.type}</strong>
          <span className="field-hint">
            <code>{event.type}</code>
            {event.origin === 'owner' ? ' · configured here' : ''}
            {event.trigger === 'schedule'
              ? ` · ${event.schedule_cron ? `runs ${event.schedule_label ?? event.schedule_cron}` : 'no schedule yet'}`
              : ' · accepts events'}
          </span>
          {event.agents.some((a) => a.enabled) ? null : (
            <span className="field-hint">
              {event.trigger === 'schedule'
                ? event.agents.length
                  ? 'Its agent is off, so its schedule will not run.'
                  : 'No agent yet, so its schedule will not run.'
                : `${event.agents.length ? 'Its agent is off' : 'No agent yet'}, so ${source.name} keeps these until there is one.`}
            </span>
          )}
          {event.trigger === 'schedule' && event.schedule_cron && event.agents.some((a) => a.enabled) ? (
            <span className="field-hint">
              The tool polls <code>GET /api/connect/v1/decisions</code> for approved output.
            </span>
          ) : null}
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
              <Plus size={13} />{' '}
              {event.trigger === 'schedule' && !event.agents.length
                ? 'Schedule and choose agent'
                : event.agents.length
                  ? 'Add another'
                  : 'Add an agent'}
            </button>
          </div>
          {event.agents.some((a) => a.acts) ? (
            <span className="field-hint">
              {event.agents
                .filter((a) => a.acts)
                .map(
                  (a) =>
                    `${a.name} may ask: ${
                      a.operations.length
                        ? a.operations
                            .map((name) =>
                              source.operations.find((operation) => operation.name === name)?.enabled === false
                                ? `${name} (switched off)`
                                : name,
                            )
                            .join(', ')
                        : 'nothing yet'
                    }.`,
                )
                .join(' ')}
            </span>
          ) : null}
        </div>
      ))}
      {source.operations.length ? (
        <>
          <h3 className="section-label">Operations allowed on {source.name}</h3>
          <p className="field-hint">
            This is the source-wide switch. An operation is offered to an agent only when it is switched on here and
            assigned to that agent for the event it handles.
          </p>
        </>
      ) : null}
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
