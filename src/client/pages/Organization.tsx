import { useCallback, useEffect, useState } from 'react';
import { ArrowRight, Bot, Lock, PauseCircle, Plus, ShieldCheck } from 'lucide-react';
import type { Agent, Department, OrgResponse } from '@shared/types';
import { api } from '../api';
import { AutonomyControl } from '../components/AutonomyControl';
import { DeptNotes } from '../components/DeptNotes';
import { OrgChart } from '../components/OrgChart';
import { Badge, DeptChip, PageError, PageLoading } from '../components/ui';
import { deptColor, friendlyError } from '../utils';
import { eventTypeLabel } from '../labels';

interface OrganizationProps {
  tick: number;
  onOpenAgent: (agent: Agent, dept: Department) => void;
  onNavigate: (path: string) => void;
  onOpenSignals: () => void;
}

export function Organization({ tick, onOpenAgent, onNavigate, onOpenSignals }: OrganizationProps) {
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [reload, setReload] = useState(0);

  const load = useCallback(() => setReload((r) => r + 1), []);

  useEffect(() => {
    let alive = true;
    api<OrgResponse>('/api/org')
      .then((data) => {
        if (!alive) return;
        setOrg(data);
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
          <p className="page-sub">
            Select an agent to change its instructions or schedule, or to run it. Yellow boxes show what always needs
            your approval.
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn" onClick={onOpenSignals}>
            <Plus size={15} /> Send a signal
          </button>
          <button type="button" className="btn btn-primary" onClick={() => onNavigate('/performance')}>
            Performance <ArrowRight size={15} />
          </button>
        </div>
      </div>

      <OrgChart
        owner="You"
        departments={org.departments}
        onAgent={onOpenAgent}
        onDept={(d) => {
          document.getElementById(`dept-card-${d.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
        }}
        onGate={() => onNavigate('/approvals')}
      />

      <div className="section-label" style={{ marginTop: 26, fontSize: 11 }}>
        Departments
      </div>
      <div className="org-dept-grid">
        {org.departments.map((dept) => {
          const c = deptColor(dept.id);
          return (
            <section className="card dept-card" key={dept.id} id={`dept-card-${dept.id}`}>
              <div className="dept-card-strip" style={{ background: c.bg }} />
              <div className="card-pad">
                <div className="card-head" style={{ alignItems: 'flex-start', marginBottom: 10 }}>
                  <div>
                    <div className="card-kicker">
                      {dept.agents.length} agents · {dept.enabled_agents} active
                    </div>
                    <h2 className="card-title" style={{ fontSize: 24 }}>
                      {dept.name}
                    </h2>
                    <p className="muted" style={{ margin: '4px 0 0', fontSize: 13 }}>
                      {dept.tagline}
                    </p>
                  </div>
                  <DeptChip
                    id={dept.id}
                    name={dept.pending_approvals ? `${dept.pending_approvals} waiting` : 'Nothing waiting'}
                  />
                </div>

                <div className={`dept-gate ${dept.gate_action ? '' : 'readonly'}`}>
                  {dept.gate_action ? (
                    <Lock size={15} aria-hidden="true" />
                  ) : (
                    <ShieldCheck size={15} aria-hidden="true" />
                  )}
                  <div>
                    <strong>
                      {dept.gate_action
                        ? `Needs approval: ${dept.approval_label.charAt(0).toLowerCase()}${dept.approval_label.slice(1)}`
                        : 'Read only'}
                    </strong>
                    <span>{dept.gate_description}</span>
                  </div>
                </div>

                <div style={{ margin: '14px 0 4px' }}>
                  <AutonomyControl dept={dept} onChanged={load} />
                </div>

                <DeptNotes dept={dept} onChanged={load} />

                <div className="dept-agent-list">
                  {dept.agents.map((agent) => (
                    <button
                      type="button"
                      key={agent.id}
                      className="dept-agent-row"
                      onClick={() => onOpenAgent(agent, dept)}
                    >
                      <span className="dept-agent-icon" style={{ background: agent.enabled ? c.bg : '#e9e4d9' }}>
                        {agent.enabled ? <Bot size={15} /> : <PauseCircle size={15} />}
                      </span>
                      <span className="dept-agent-body">
                        <span className="dept-agent-name">{agent.name}</span>
                        <span className="dept-agent-job">{agent.job}</span>
                      </span>
                      <span className="dept-agent-meta">
                        {agent.enabled ? (
                          agent.schedule_cron ? (
                            <Badge tone="neutral">{agent.schedule_label || 'Scheduled'}</Badge>
                          ) : agent.event_types.length ? (
                            <Badge tone="blue">{eventTypeLabel(agent.event_types[0]!)}</Badge>
                          ) : (
                            <Badge tone="neutral">On demand</Badge>
                          )
                        ) : (
                          <Badge tone="neutral">Paused</Badge>
                        )}
                      </span>
                    </button>
                  ))}
                </div>

                <div
                  style={{ marginTop: 12, display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}
                >
                  <span className="muted" style={{ fontSize: 11.5 }}>
                    {dept.pending_approvals
                      ? `${dept.pending_approvals} request${dept.pending_approvals > 1 ? 's' : ''} waiting`
                      : 'Nothing waiting'}
                  </span>
                  <button
                    type="button"
                    className="card-link"
                    onClick={() => onNavigate(`/performance?dept=${dept.id}`)}
                  >
                    See {dept.name} performance <ArrowRight size={13} />
                  </button>
                </div>
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
