import { AGENT_PROFILES } from '@shared/agents';

/** What an agent does and never does. The owner cannot change it here. */
export function AgentRole({ agentId }: { agentId: string }) {
  const profile = AGENT_PROFILES[agentId];
  if (!profile) return null;
  return (
    <div className="callout agent-role">
      <p>{profile.role}</p>
      <p>
        <strong>Never:</strong> {profile.never}
      </p>
      <span className="field-hint">Built in, because its approval rule is written for this job.</span>
    </div>
  );
}

interface GuidanceProps {
  id: string;
  agentId: string;
  value: string;
  onChange: (value: string) => void;
}

/** The owner's own words, on top of the role. */
export function Guidance({ id, agentId, value, onChange }: GuidanceProps) {
  return (
    <div className="field">
      <textarea
        id={id}
        className="textarea"
        style={{ minHeight: 124 }}
        value={value}
        maxLength={6000}
        placeholder={AGENT_PROFILES[agentId]?.ask}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Your guidance"
      />
      <span className="field-hint">
        Optional, and only for this agent. Facts that every agent needs go in the company notes.
      </span>
    </div>
  );
}
