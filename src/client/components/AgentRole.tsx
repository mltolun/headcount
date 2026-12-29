import { profileOf } from '@shared/agents';
import type { Agent } from '@shared/types';

/** What an agent does and never does. Built-in roles are fixed; custom roles are configured by the owner. */
export function AgentRole({ agent }: { agent: Agent }) {
  const profile = profileOf(agent);
  if (!profile) return null;
  return (
    <div className="callout agent-role">
      <p>{profile.role}</p>
      <p>
        <strong>Never:</strong> {profile.never}
      </p>
      <span className="field-hint">
        {agent.custom
          ? 'Configured for this agent, with the approval rule below.'
          : 'Built in, because its approval rule is written for this job.'}
      </span>
    </div>
  );
}

interface GuidanceProps {
  id: string;
  placeholder?: string;
  value: string;
  onChange: (value: string) => void;
}

/** The owner's own words, on top of the role. */
export function Guidance({ id, placeholder, value, onChange }: GuidanceProps) {
  return (
    <div className="field">
      <textarea
        id={id}
        className="textarea"
        style={{ minHeight: 124 }}
        value={value}
        maxLength={6000}
        placeholder={placeholder}
        onChange={(e) => onChange(e.target.value)}
        aria-label="Your guidance"
      />
      <span className="field-hint">
        Optional, and only for this agent. Facts that every agent needs go in the company notes.
      </span>
    </div>
  );
}
