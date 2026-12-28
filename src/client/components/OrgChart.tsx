import { Bot, ChevronRight, Lock, PauseCircle } from 'lucide-react';
import type { Agent, Department } from '@shared/types';
import { eventTypeLabel } from '../labels';
import { deptColor, utcChip } from '../utils';

type DeptWithAgents = Department & { agents?: Agent[]; agent_count?: number; enabled_agents?: number };

interface OrgChartProps {
  departments: DeptWithAgents[];
  owner: string;
  compact?: boolean;
  activeAgentId?: string | null;
  onAgent: (agent: Agent, dept: Department) => void;
  onDept?: (dept: Department) => void;
  onGate?: (dept: Department) => void;
}

/**
 * The 1 → 5 → 20 chart. Each column is one department: its head, four agents,
 * and what needs the owner's approval.
 */
export function OrgChart({
  departments,
  owner,
  compact = false,
  activeAgentId,
  onAgent,
  onDept,
  onGate,
}: OrgChartProps) {
  const totalAgents = departments.reduce((sum, d) => sum + (d.agents?.length ?? d.agent_count ?? 0), 0);
  const gateCount = departments.filter((d) => Boolean(d.gate_action)).length;

  return (
    <section className={`card org-board ${compact ? 'compact' : ''}`} aria-label="Organization chart">
      <div className="org-head">
        <div>
          <h2 className="card-title" style={{ marginBottom: 4 }}>
            {totalAgents} agents in {departments.length} departments
          </h2>
          <p className="muted" style={{ margin: 0, fontSize: 12.5, lineHeight: 1.4 }}>
            {gateCount} departments need your approval before anything risky. Research only reads.
          </p>
        </div>
        {!compact && (
          <div className="tag-row" style={{ marginTop: 0, justifyContent: 'flex-end' }}>
            <span className="badge badge-yellow">Yellow: needs your approval</span>
            <span className="badge badge-neutral">White: works on its own</span>
          </div>
        )}
      </div>

      <div className="org-top">
        <div className="you-box">
          <strong>{owner || 'You'}</strong>
          <span>Owner</span>
        </div>
      </div>
      <div className="org-stem" />
      <div className="org-bus" />
      <div className="org-row">
        {departments.map((dept) => {
          const c = deptColor(dept.id);
          const agents = dept.agents ?? [];
          const pending = dept.pending_approvals ?? 0;
          const enabledCount = dept.enabled_agents ?? agents.filter((a) => a.enabled).length;
          const count = dept.agent_count ?? agents.length;
          return (
            <div className="org-col" key={dept.id}>
              <div className="org-drop" />
              <button
                type="button"
                className="dept-head"
                style={{ ['--dept-bg' as string]: c.bg }}
                onClick={() => onDept?.(dept)}
                title={`${dept.name} — ${dept.tagline}`}
              >
                <span className="dept-head-top">
                  <span className="dept-name">{dept.name}</span>
                  <span className="dept-count">{count} agents</span>
                </span>
                <span className="dept-tagline">{dept.tagline}</span>
                <span className="dept-head-meta">
                  <span
                    className="autonomy-chip"
                    title="Chance that ordinary work skips a spot check. Live work that read outside text is always checked."
                  >
                    {dept.autonomy}% autonomy
                  </span>
                  {pending > 0 ? (
                    <span className="pending-chip">{pending} waiting</span>
                  ) : !compact ? (
                    <span className="muted" style={{ fontSize: 10, fontWeight: 650 }}>
                      {enabledCount}/{count || agents.length} active
                    </span>
                  ) : null}
                </span>
              </button>

              {agents.map((agent) => (
                <div key={agent.id} style={{ display: 'contents' }}>
                  <div className="chain-link" />
                  <button
                    type="button"
                    className={`agent-box ${agent.enabled ? '' : 'paused'} ${activeAgentId === agent.id ? 'is-running' : ''}`}
                    onClick={() => onAgent(agent, dept)}
                    title={`${agent.name} — ${agent.job}`}
                  >
                    <span className="agent-box-name">
                      {agent.enabled ? (
                        <Bot size={13} aria-hidden="true" />
                      ) : (
                        <PauseCircle size={13} aria-hidden="true" />
                      )}
                      {agent.name}
                    </span>
                    <span className="agent-box-job">{agent.job}</span>
                    {!compact && (
                      <span className="agent-box-meta">
                        {agent.enabled && agent.next_run_at_effective ? (
                          <>
                            <span>
                              Next: {utcChip(agent.next_run_at_effective).weekday}{' '}
                              {utcChip(agent.next_run_at_effective).time} UTC
                            </span>
                          </>
                        ) : !agent.enabled ? (
                          <span>Paused</span>
                        ) : agent.event_types.length ? (
                          <span>On: {eventTypeLabel(agent.event_types[0]!).toLowerCase()}</span>
                        ) : (
                          <span>On demand</span>
                        )}
                      </span>
                    )}
                  </button>
                </div>
              ))}

              {agents.length === 0 && !compact && <div className="chain-link" aria-hidden="true" />}
              <div className="chain-link" />
              {dept.gate_action ? (
                <button
                  type="button"
                  className="gate-box"
                  onClick={() => onGate?.(dept)}
                  title={`${dept.approval_label}: ${dept.gate_description}`}
                >
                  <span className="gate-kicker">
                    <Lock size={10} style={{ verticalAlign: '-1px', marginRight: 3 }} aria-hidden="true" />
                    Needs approval
                  </span>
                  <span className="gate-label">{dept.approval_label}</span>
                  <span className="gate-meta">
                    {pending > 0 ? `${pending} waiting for you` : 'Always asks you'}
                    <ChevronRight size={11} aria-hidden="true" />
                  </span>
                </button>
              ) : (
                <button
                  type="button"
                  className="gate-box readonly"
                  onClick={() => onDept?.(dept)}
                  title={dept.gate_description}
                >
                  <span className="gate-kicker">Read only</span>
                  <span className="gate-label">No approval needed</span>
                  <span className="gate-meta">Spot checks only</span>
                </button>
              )}
            </div>
          );
        })}
      </div>
    </section>
  );
}
