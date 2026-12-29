import { useCallback, useEffect, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import type { Agent, AgentImprovement, Department, ImprovementListResponse, OrgResponse } from '@shared/types';
import { api } from '../api';
import { CompanyNotes } from '../components/CompanyNotes';
import type { AddAgentStart } from '../components/AddAgent';
import { DeptNotes } from '../components/DeptNotes';
import { EmptyTeam } from '../components/EmptyTeam';
import { ImprovementCard } from '../components/ImprovementCard';
import { OrgChart } from '../components/OrgChart';
import { PageError, PageLoading } from '../components/ui';
import { deptColor, friendlyError } from '../utils';

interface OrganizationProps {
  tick: number;
  onOpenAgent: (agent: Agent, dept: Department) => void;
  onNavigate: (path: string) => void;
  onAddAgent: (start: AddAgentStart) => void;
}

export function Organization({ tick, onOpenAgent, onNavigate, onAddAgent }: OrganizationProps) {
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [improvements, setImprovements] = useState<AgentImprovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const load = useCallback(() => setReload((r) => r + 1), []);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api<OrgResponse>('/api/org'),
      api<ImprovementListResponse>('/api/improvements?status=pending&limit=50'),
    ])
      .then(([data, pending]) => {
        if (!alive) return;
        setOrg(data);
        setImprovements(pending.items);
        setError(null);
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
  }, [tick, reload]);

  if (loading && !org) return <PageLoading label="Loading organization…" />;
  if (error && !org) return <PageError message={error} onRetry={load} />;
  if (!org) return null;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Organization</h1>
          <p className="page-sub">Add an agent when there is a job for it. Select one to change or run it.</p>
        </div>
        <div className="head-actions">
          {org.totals.agents ? (
            <button type="button" className="btn btn-primary" onClick={() => onAddAgent({})}>
              <Plus size={15} /> Add an agent
            </button>
          ) : null}
        </div>
      </div>

      {org.totals.agents ? null : <EmptyTeam onAdd={() => onAddAgent({})} onNavigate={onNavigate} />}

      {improvements.length > 0 ? (
        <section className="card card-pad improvement-inbox" aria-labelledby="improvements-title">
          <div className="improvement-inbox-head">
            <div>
              <div className="card-kicker">
                <Sparkles size={11} aria-hidden="true" /> Feedback coach
              </div>
              <h2 className="card-title" id="improvements-title">
                {improvements.length} guidance update{improvements.length === 1 ? '' : 's'} ready to review
              </h2>
              <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>
                Headcount reads new ratings and approval notes in the background and drafts changes to each agent’s
                guidance. Nothing changes until you apply it.
              </p>
            </div>
          </div>
          <div className="improvement-list">
            {improvements.map((improvement) => (
              <ImprovementCard key={improvement.id} improvement={improvement} onChanged={load} />
            ))}
          </div>
        </section>
      ) : null}

      <OrgChart
        owner="You"
        departments={org.departments}
        onAgent={onOpenAgent}
        onDept={(d) => onNavigate(`/performance?dept=${d.id}`)}
        onGate={() => onNavigate('/approvals')}
        onAdd={(d) => onAddAgent({ departmentId: d.id })}
      />

      <section className="card card-pad notes-card" aria-labelledby="notes-title">
        <h2 className="card-title" id="notes-title">
          Notes for your agents
        </h2>
        <p className="muted">
          Facts a live model is given. How often you check each department is set on{' '}
          <button type="button" className="card-link" onClick={() => onNavigate('/performance')}>
            Performance
          </button>
          .
        </p>
        <CompanyNotes />
        {org.departments.map((dept) => (
          <div className="notes-row" key={dept.id} id={`dept-card-${dept.id}`}>
            <span className="swatch" style={{ background: deptColor(dept.id).bg }} />
            <strong>{dept.name}</strong>
            <DeptNotes dept={dept} onChanged={load} />
          </div>
        ))}
      </section>
    </div>
  );
}
