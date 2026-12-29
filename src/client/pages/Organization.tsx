import { useCallback, useEffect, useState } from 'react';
import { Plus, Sparkles } from 'lucide-react';
import type {
  Agent,
  AgentImprovement,
  Department,
  ImprovementListResponse,
  OrgResponse,
  PerformanceResponse,
} from '@shared/types';
import { api } from '../api';
import { CompanyNotes } from '../components/CompanyNotes';
import type { AddAgentStart } from '../components/AddAgent';
import { DepartmentChecks } from '../components/DepartmentChecks';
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
  const [performance, setPerformance] = useState<PerformanceResponse | null>(null);
  const [improvements, setImprovements] = useState<AgentImprovement[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    try {
      const [data, pending, report] = await Promise.all([
        api<OrgResponse>('/api/org'),
        api<ImprovementListResponse>('/api/improvements?status=pending&limit=50'),
        api<PerformanceResponse>('/api/performance?window=30&days=14'),
      ]);
      setOrg(data);
      setImprovements(pending.items);
      setPerformance(report);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    }
  }, []);

  useEffect(() => {
    let alive = true;
    void load().finally(() => {
      if (alive) setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [tick, load]);

  if (loading && !org) return <PageLoading label="Loading organization…" />;
  if (error && !org) return <PageError message={error} onRetry={load} />;
  if (!org) return null;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Organization</h1>
          <p className="page-sub">
            Your team and shared notes. Add agents, change guidance, and review feedback suggestions here.
          </p>
        </div>
        <div className="head-actions">
          {org.totals.agents ? (
            <button type="button" className="btn btn-primary" onClick={() => onAddAgent({})}>
              <Plus size={15} /> Add an agent
            </button>
          ) : null}
        </div>
      </div>

      {org.totals.agents ? null : (
        <EmptyTeam onAdd={() => onAddAgent({})} onCustom={() => onAddAgent({ custom: true })} onNavigate={onNavigate} />
      )}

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

      {performance ? (
        <DepartmentChecks
          departments={performance.departments}
          windowLabel="last 30 days"
          onChanged={load}
          onNavigate={onNavigate}
        />
      ) : null}

      <section className="card card-pad notes-card" aria-labelledby="notes-title">
        <h2 className="card-title" id="notes-title">
          Notes for your agents
        </h2>
        <p className="muted">
          Facts a live model is given. How often each department is checked is set under{' '}
          <a href="#department-checks" className="card-link">
            Department checks
          </a>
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
