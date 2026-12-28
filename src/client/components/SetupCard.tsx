import { useEffect, useState } from 'react';
import { ArrowRight, X } from 'lucide-react';
import type { ConnectResponse } from '@shared/types';
import { api } from '../api';
import { STEP_COUNT, SetupSteps, nextStep, stepsDone } from './SetupSteps';

const HIDDEN_KEY = 'hc:setup-hidden';

/** The setup checklist on the dashboard, until it is finished or dismissed. */
export function SetupCard({ tick, onNavigate }: { tick: number; onNavigate: (path: string) => void }) {
  const [checklist, setChecklist] = useState<ConnectResponse['checklist'] | null>(null);
  const [hidden, setHidden] = useState(() => window.localStorage.getItem(HIDDEN_KEY) === '1');

  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (hidden) return;
    let alive = true;
    api<ConnectResponse>('/api/connect')
      .then((data) => {
        if (alive) setChecklist(data.checklist);
      })
      // The dashboard works without it.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [hidden, tick]);

  const next = checklist && nextStep(checklist);
  if (hidden || !checklist || !next) return null;
  return (
    <section className="card setup-card" aria-labelledby="setup-title">
      <div className="setup-line">
        <h2 id="setup-title">Set up your own data</h2>
        <span className="muted">
          {stepsDone(checklist)} of {STEP_COUNT} done
        </span>
        <button type="button" className="card-link" onClick={() => onNavigate(next.path)}>
          Next: {next.label} <ArrowRight size={13} />
        </button>
        <button type="button" className="card-link" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide steps' : 'All steps'}
        </button>
        <button
          type="button"
          className="icon-btn"
          aria-label="Hide the setup checklist"
          title="Hide. It stays on the Connect page."
          onClick={() => {
            window.localStorage.setItem(HIDDEN_KEY, '1');
            setHidden(true);
          }}
        >
          <X size={15} />
        </button>
      </div>
      {open ? <SetupSteps checklist={checklist} onNavigate={onNavigate} /> : null}
    </section>
  );
}
