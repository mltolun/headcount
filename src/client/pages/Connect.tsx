import { useCallback, useEffect, useState } from 'react';
import { RefreshCw } from 'lucide-react';
import type { ConnectResponse, SignalSource } from '@shared/types';
import { api } from '../api';
import type { AddAgentStart } from '../components/AddAgent';
import { SetupSteps } from '../components/SetupSteps';
import { PageError, PageLoading } from '../components/ui';
import { formatRelative, friendlyError } from '../utils';
import { CaseDrawer } from './connect/CaseDrawer';
import { ImportCard } from './connect/ImportCard';
import { Recipes } from './connect/Recipes';
import { SourcesCard } from './connect/SourcesCard';

export function Connect({
  tick,
  onNavigate,
  onAddAgent,
}: {
  tick: number;
  onNavigate: (path: string) => void;
  onAddAgent: (start: AddAgentStart) => void;
}) {
  const [data, setData] = useState<ConnectResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [caseSource, setCaseSource] = useState<SignalSource | null>(null);
  const reload = useCallback(() => setNonce((n) => n + 1), []);

  useEffect(() => {
    let alive = true;
    api<ConnectResponse>('/api/connect')
      .then((next) => {
        if (!alive) return;
        setData(next);
        setError(null);
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      });
    return () => {
      alive = false;
    };
  }, [tick, nonce]);

  if (error && !data) return <PageError message={error} onRetry={reload} />;
  if (!data) return <PageLoading label="Loading connections…" />;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <div className="card-kicker">Settings</div>
          <h2 className="section-title" id="connect-title">
            Connect
          </h2>
          <p className="page-sub">
            Bring in your own data. Headcount gets no passwords for your tools and never calls into them.
          </p>
        </div>
      </div>

      <div className="settings-grid">
        <div className="settings-col">
          <SourcesCard sources={data.sources} onChanged={reload} onAddAgent={onAddAgent} onAddCase={setCaseSource} />
          <Recipes />
        </div>
        <div className="settings-col">
          <section className="card setting-card">
            <div className="setting-card-head">
              <h2 className="card-title">Setup</h2>
            </div>
            <SetupSteps checklist={data.checklist} onNavigate={onNavigate} />
          </section>
          <ImportCard onChanged={reload} />
          <section className="card setting-card">
            <div className="setting-card-head">
              <h2 className="card-title">Latest signals</h2>
              <button type="button" className="card-link" onClick={reload}>
                <RefreshCw size={13} /> Refresh
              </button>
            </div>
            {data.recent.length ? (
              <ul className="source-list">
                {data.recent.map((s) => (
                  <li key={s.id}>
                    <span className="check-body">
                      <strong>{s.title}</strong>
                      <span>
                        {s.type} from {s.source} · {formatRelative(s.created_at)}
                      </span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <div className="empty-mini">Nothing has arrived yet.</div>
            )}
          </section>
        </div>
      </div>
      {caseSource ? (
        <CaseDrawer key={caseSource.id} source={caseSource} onClose={() => setCaseSource(null)} onChanged={reload} />
      ) : null}
    </div>
  );
}
