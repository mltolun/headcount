import { useCallback, useEffect, useRef, useState } from 'react';
import type { SettingsResponse } from '@shared/types';
import { api } from '../api';
import type { AddAgentStart } from '../components/AddAgent';
import { PageError, PageLoading } from '../components/ui';
import { friendlyError } from '../utils';
import { Connect } from './Connect';
import { ActivityCard } from './settings/ActivityCard';
import { CapabilitiesCard } from './settings/CapabilitiesCard';
import { ProviderCard } from './settings/ProviderCard';
import { StatusColumn } from './settings/StatusColumn';
import { WorkspaceCard } from './settings/WorkspaceCard';

interface SettingsProps {
  tick: number;
  onChanged: () => void;
  onNavigate: (path: string) => void;
  onAddAgent: (start: AddAgentStart) => void;
  focusConnect?: boolean;
}

export function Settings({ tick, onChanged, onNavigate, onAddAgent, focusConnect = false }: SettingsProps) {
  const [payload, setPayload] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const connectRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    let alive = true;
    api<SettingsResponse>('/api/settings')
      .then((data) => {
        if (alive) {
          setPayload(data);
          setError(null);
        }
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      })
      .finally(() => {
        if (alive) setLoading(false);
      });
    return () => {
      alive = false;
    };
  }, [nonce]);

  useEffect(() => {
    if (!focusConnect || !payload) return;
    connectRef.current?.scrollIntoView?.({ block: 'start' });
  }, [focusConnect, payload]);

  const onSaved = useCallback(
    (next: SettingsResponse) => {
      setPayload(next);
      onChanged();
    },
    [onChanged],
  );

  if (loading && !payload) return <PageLoading label="Loading settings…" />;
  if (error && !payload)
    return (
      <PageError
        message={error}
        onRetry={() => {
          setLoading(true);
          setNonce((n) => n + 1);
        }}
      />
    );
  if (!payload) return null;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <div className="eyebrow">
            <span>Version {payload.meta.app_version}</span>
          </div>
          <h1 className="page-title">Settings</h1>
        </div>
      </div>

      <div className="settings-grid">
        <div className="settings-col">
          <WorkspaceCard payload={payload} onSaved={onSaved} />
          <ProviderCard payload={payload} onSaved={onSaved} />
          <ActivityCard />
        </div>

        <StatusColumn payload={payload} onSaved={onSaved} onNavigate={onNavigate} />
      </div>

      <CapabilitiesCard tick={tick} onChanged={onChanged} />

      <section className="settings-section" id="connect" aria-labelledby="connect-title" ref={connectRef} tabIndex={-1}>
        <Connect tick={tick} onNavigate={onNavigate} onAddAgent={onAddAgent} />
      </section>
    </div>
  );
}
