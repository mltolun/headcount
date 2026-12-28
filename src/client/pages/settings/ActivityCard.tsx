import { useState } from 'react';
import type { OverviewResponse } from '@shared/types';
import { api } from '../../api';
import { useToast } from '../../components/ui';
import { activityLabel, actorLabel } from '../../labels';
import { formatRelative, friendlyError } from '../../utils';

/** The latest entries of the audit log, loaded when first opened. */
export function ActivityCard() {
  const toast = useToast();
  const [entries, setEntries] = useState<OverviewResponse['activity'] | null>(null);

  async function load() {
    try {
      setEntries((await api<OverviewResponse>('/api/overview?window=7')).activity);
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  return (
    <section className="card setting-card">
      <details onToggle={(e) => e.currentTarget.open && void load()}>
        <summary className="card-title fold">Activity log</summary>
        {entries === null ? (
          <div className="empty-mini">Loading…</div>
        ) : entries.length === 0 ? (
          <div className="empty-mini">Nothing has happened yet.</div>
        ) : (
          <ul className="activity-list">
            {entries.map((entry) => (
              <li key={entry.id}>
                <strong>{activityLabel(entry.action)}</strong>
                <span>{entry.detail}</span>
                <span className="muted">
                  {actorLabel(entry.actor)} · {formatRelative(entry.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </details>
    </section>
  );
}
