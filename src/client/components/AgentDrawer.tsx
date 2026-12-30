import { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  CalendarClock,
  Check,
  Clock,
  FileText,
  Pause,
  Play,
  Plus,
  Save,
  ShieldAlert,
  Sparkles,
  TriangleAlert,
  UserMinus,
  UserRound,
  X,
  Zap,
} from 'lucide-react';
import { validateCustomAgentDraft, type CustomAgentDraft } from '@shared/agent-config';
import { getAgentTemplate } from '@shared/agent-templates';
import { profileOf, type GateMode } from '@shared/agents';
import { CRON_PRESETS, SIGNAL_TYPES, TIMEZONES, type SignalType } from '@shared/catalog';
import {
  AGENT_CAPABILITIES,
  type Agent,
  type AgentCapability,
  type AgentImprovement,
  type Department,
  type ImprovementListResponse,
  type ImprovementStatus,
} from '@shared/types';
import { api, patch, post } from '../api';
import { eventTypeLabel } from '../labels';
import { formatDateTime, formatRelative, friendlyError, scheduleHint } from '../utils';
import { AgentRole, Guidance } from './AgentRole';
import { ImprovementCard } from './ImprovementCard';
import { Badge, DeptChip, Drawer, Spinner, Switch, useToast } from './ui';

interface AgentDrawerProps {
  agent: Agent;
  department: Department;
  onClose: () => void;
  onChanged: () => void;
  onSaved: (agent: Agent) => void;
  onRunStarted: (runId: string) => void;
  onViewRuns: (agentId: string) => void;
  onMoreWork: (agentId: string) => void;
}

const NO_SCHEDULE = '__none__';
const CUSTOM = '__custom__';

export function AgentDrawer({
  agent,
  department,
  onClose,
  onChanged,
  onSaved,
  onRunStarted,
  onViewRuns,
  onMoreWork,
}: AgentDrawerProps) {
  const toast = useToast();
  const custom = Boolean(agent.custom);
  const [instructions, setInstructions] = useState(agent.instructions);
  const [cron, setCron] = useState<string | null>(agent.schedule_cron);
  const [tz, setTz] = useState(agent.schedule_tz || 'UTC');
  const [enabled, setEnabled] = useState(agent.enabled);
  const [name, setName] = useState(agent.name);
  const [job, setJob] = useState(agent.job);
  const [role, setRole] = useState(agent.role ?? '');
  const [never, setNever] = useState(agent.never ?? '');
  const [gateMode, setGateMode] = useState<GateMode>(agent.gate_mode ?? 'always');
  const [reads, setReads] = useState<SignalType[]>(
    (agent.reads ?? []).filter((t): t is SignalType => SIGNAL_TYPES.includes(t as SignalType)),
  );
  const [week, setWeek] = useState(Boolean(agent.week));
  const [capabilities, setCapabilities] = useState<AgentCapability[]>(agent.capabilities ?? []);
  const [saving, setSaving] = useState(false);
  const [running, setRunning] = useState(false);
  const [runInput, setRunInput] = useState('');
  const [savedFlash, setSavedFlash] = useState(false);
  const [improvements, setImprovements] = useState<AgentImprovement[] | null>(null);
  const [improving, setImproving] = useState(false);

  const loadImprovements = useCallback(async () => {
    try {
      const res = await api<ImprovementListResponse>(
        `/api/improvements?status=all&agent=${encodeURIComponent(agent.id)}&limit=12`,
      );
      setImprovements(res.items);
    } catch {
      // The drawer still works if the improvement history cannot load.
    }
  }, [agent.id]);

  useEffect(() => {
    void loadImprovements();
    const poll = window.setInterval(() => void loadImprovements(), 5_000);
    return () => window.clearInterval(poll);
  }, [loadImprovements]);

  async function checkFeedback() {
    setImproving(true);
    try {
      const res = await post<{ review: AgentImprovement }>(`/api/agents/${agent.id}/improve`);
      if (res.review.status === 'pending') toast.success('Feedback suggestion ready to review.');
      else if (res.review.status === 'no_change') toast.info(res.review.summary || 'No guidance change needed.');
      else if (res.review.status === 'failed') toast.error(res.review.error || 'Feedback review failed.');
      else toast.info('Feedback review started. The suggestion will appear here when it is ready.');
      await loadImprovements();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setImproving(false);
    }
  }

  const presetMatch = CRON_PRESETS.find((p) => p.cron === cron);
  const scheduleChoice = cron === null ? NO_SCHEDULE : presetMatch ? presetMatch.cron : CUSTOM;
  const profile = profileOf(agent);
  const readList = custom ? reads : (profile?.reads ?? []);
  const zones = TIMEZONES.includes(tz) ? TIMEZONES : [tz, ...TIMEZONES];

  const customDraft: CustomAgentDraft = {
    departmentId: String(agent.department_id),
    name,
    job,
    role,
    never,
    gateMode,
    reads,
    week,
    templateId: agent.template_id ?? null,
  };
  const customIssues = custom
    ? validateCustomAgentDraft(customDraft, department, getAgentTemplate(agent.template_id))
    : [];
  const template = getAgentTemplate(agent.template_id);
  const customDirty =
    custom &&
    (name.trim() !== agent.name ||
      job.trim() !== agent.job ||
      role.trim() !== (agent.role ?? '') ||
      never.trim() !== (agent.never ?? '') ||
      gateMode !== (agent.gate_mode ?? 'always') ||
      week !== Boolean(agent.week) ||
      [...reads].sort().join() !== [...(agent.reads ?? [])].sort().join());
  const dirty =
    instructions.trim() !== agent.instructions ||
    cron !== agent.schedule_cron ||
    tz !== (agent.schedule_tz || 'UTC') ||
    enabled !== agent.enabled ||
    [...capabilities].sort().join() !== [...(agent.capabilities ?? [])].sort().join() ||
    customDirty;

  async function save() {
    if (custom && customIssues.length) return;
    setSaving(true);
    try {
      const config = custom
        ? {
            name: name.trim(),
            job: job.trim(),
            role: role.trim(),
            never: never.trim(),
            gate_mode: gateMode,
            reads,
            week,
          }
        : {};
      const res = await patch<{ agent: Agent }>(`/api/agents/${agent.id}`, {
        instructions: instructions.trim(),
        schedule_cron: cron,
        schedule_tz: tz,
        enabled,
        capabilities,
        ...config,
      });
      onSaved(res.agent);
      toast.success(`${agent.name} updated.`);
      setSavedFlash(true);
      window.setTimeout(() => setSavedFlash(false), 2600);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  async function remove() {
    const question = custom
      ? `Delete ${agent.name}? Its past work is kept, but it will be removed from your team and cannot be added again.`
      : `Remove ${agent.name} from your team? Its work and your guidance are kept, and you can add it again.`;
    if (!window.confirm(question)) return;
    try {
      await api(`/api/agents/${agent.id}`, { method: 'DELETE' });
      toast.success(`${agent.name} removed.`);
      onChanged();
      onClose();
    } catch (err) {
      toast.error(friendlyError(err));
    }
  }

  async function runNow() {
    setRunning(true);
    try {
      const res = await post<{ run: { id: string } }>(`/api/agents/${agent.id}/run`, {
        input: runInput.trim() || undefined,
      });
      toast.success(`${agent.name} started.`);
      setRunInput('');
      onChanged();
      onRunStarted(res.run.id);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setRunning(false);
    }
  }

  return (
    <Drawer onClose={onClose} labelledBy="agent-drawer-title" className="agent">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <div className="drawer-eyebrow">
            <DeptChip id={String(agent.department_id)} name={department.name} />
            {agent.enabled ? (
              <Badge tone="green">
                <span className="live-dot" style={{ width: 5, height: 5, boxShadow: 'none' }} /> Active
              </Badge>
            ) : (
              <Badge tone="neutral">
                <Pause size={11} /> Paused
              </Badge>
            )}
            {agent.enabled && agent.next_run_at_effective ? (
              <Badge tone="neutral">
                <Clock size={11} /> Next {formatRelative(agent.next_run_at_effective)}
              </Badge>
            ) : null}
            {agent.pending_improvements ? (
              <Badge tone="yellow">
                <Sparkles size={11} /> {agent.pending_improvements} suggestion
                {agent.pending_improvements === 1 ? '' : 's'}
              </Badge>
            ) : null}
          </div>
          <h2 id="agent-drawer-title" className="drawer-title">
            {agent.name}
          </h2>
          <div className="drawer-sub">{agent.job}</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close agent">
          <X size={17} />
        </button>
      </div>

      <div className="drawer-body">
        <div className="agent-stats">
          <div className="meta-item">
            <span>Runs · 7 days</span>
            <strong>{agent.runs_7d ?? 0}</strong>
          </div>
          <div className="meta-item">
            <span>Last run</span>
            <strong>{agent.last_run_at ? formatRelative(agent.last_run_at) : 'Never'}</strong>
          </div>
          <div className="meta-item">
            <span>Waiting for you</span>
            <strong>
              {agent.pending_approvals
                ? `${agent.pending_approvals} request${agent.pending_approvals > 1 ? 's' : ''}`
                : 'Nothing'}
            </strong>
          </div>
        </div>

        <div className="section-label">
          <UserRound size={13} aria-hidden="true" /> Its role
        </div>
        {custom ? (
          <div className="custom-agent-fields">
            {template ? (
              <p className="field-hint" style={{ marginBottom: 12 }}>
                Started from the <strong>{template.label}</strong> template.
              </p>
            ) : null}
            <div className="form-row">
              <div className="field">
                <label className="field-label" htmlFor="custom-agent-name">
                  Name
                </label>
                <input
                  id="custom-agent-name"
                  className="input"
                  value={name}
                  maxLength={60}
                  onChange={(e) => setName(e.target.value)}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="custom-agent-job">
                  One-line job
                </label>
                <input
                  id="custom-agent-job"
                  className="input"
                  value={job}
                  maxLength={120}
                  onChange={(e) => setJob(e.target.value)}
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-agent-role">
                Role
              </label>
              <textarea
                id="custom-agent-role"
                className="textarea"
                value={role}
                maxLength={2000}
                onChange={(e) => setRole(e.target.value)}
              />
              <span className="field-hint">What it does, in one or two sentences. Keep it to one job.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-agent-never">
                Never
              </label>
              <textarea
                id="custom-agent-never"
                className="textarea"
                style={{ minHeight: 70 }}
                value={never}
                maxLength={1000}
                onChange={(e) => setNever(e.target.value)}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-agent-gate">
                When it needs your approval
              </label>
              <select
                id="custom-agent-gate"
                className="select full"
                value={gateMode}
                onChange={(e) => setGateMode(e.target.value as GateMode)}
              >
                <option value="always">Every run waits for me</option>
                {department.gate_action ? (
                  <option value="screened">When it asks, or its text mentions the approval subject</option>
                ) : null}
                <option value="advisory">When it asks, or a spot check picks it</option>
              </select>
              <span className="field-hint">
                {department.gate_action
                  ? `Hard gates still apply: ${department.gate_description}`
                  : `${department.name} is read-only, so nothing it writes can be posted or sent.`}
              </span>
            </div>
            <div className="field">
              <span className="field-label" id="custom-agent-reads">
                Recent signals it reads
              </span>
              <div className="pill-group" role="group" aria-labelledby="custom-agent-reads">
                {SIGNAL_TYPES.map((type) => {
                  const on = reads.includes(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      className={`pill yellow ${on ? 'active' : ''}`}
                      aria-pressed={on}
                      onClick={() => {
                        setReads(on ? reads.filter((t) => t !== type) : [...reads, type]);
                        if (on && reads.length === 1) setWeek(false);
                      }}
                    >
                      {on ? <Check size={11} /> : <Activity size={11} />} {eventTypeLabel(type)}
                    </button>
                  );
                })}
              </div>
              {reads.length ? (
                <label className="check-label" style={{ marginTop: 8 }}>
                  <input type="checkbox" checked={week} onChange={(e) => setWeek(e.target.checked)} />
                  Read the last 7 days (up to 100 signals) instead of the 8 newest
                </label>
              ) : null}
            </div>
            {customIssues.length ? (
              <div className="callout error" role="status">
                <strong>Finish these before saving:</strong>
                <ul className="agent-config-list">
                  {customIssues.map((issue) => (
                    <li key={issue}>{issue}</li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : (
          <AgentRole agent={agent} />
        )}

        <div className="section-label">
          <Activity size={13} aria-hidden="true" /> What gives it work
        </div>
        {agent.feed_warning ? (
          <div className="callout feed-callout">
            <TriangleAlert size={14} aria-hidden="true" /> {agent.feed_warning}
          </div>
        ) : null}
        <div className="chip-list">
          {(agent.feeds ?? []).map((f) => (
            <Badge key={`${f.kind}-${f.label}`}>{f.label}</Badge>
          ))}
          <button type="button" className="btn btn-sm" onClick={() => onMoreWork(agent.id)}>
            <Plus size={13} /> Give it work
          </button>
        </div>

        <div className="section-label">
          <FileText size={13} aria-hidden="true" /> Your guidance
        </div>
        <Guidance id="agent-guidance" placeholder={profile?.ask} value={instructions} onChange={setInstructions} />

        <div className="section-label">
          <Sparkles size={13} aria-hidden="true" /> Feedback &amp; improvements
        </div>
        <AgentImprovements
          items={improvements}
          busy={improving}
          onCheck={() => void checkFeedback()}
          onChanged={() => {
            void loadImprovements();
            onChanged();
          }}
          onApplied={(updated) => {
            setInstructions(updated.instructions);
            onSaved(updated);
            onChanged();
          }}
        />

        <div className="section-label">
          <ShieldAlert size={13} aria-hidden="true" /> What needs your approval
        </div>
        <p className="muted">
          {agent.feeds?.some((f) => f.kind === 'event') ? 'Everything it asks your website to do waits for you. ' : ''}
          {department.gate_description}
        </p>

        <div className="section-label">
          <Zap size={13} aria-hidden="true" /> Run it now
        </div>
        <div className="run-form">
          <textarea
            className="textarea"
            placeholder={scheduleHint(agent.id, agent)}
            value={runInput}
            maxLength={4000}
            onChange={(e) => setRunInput(e.target.value)}
            aria-label={`Optional input for ${agent.name}`}
            disabled={!enabled}
          />
          <div
            style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 9, flexWrap: 'wrap' }}
          >
            <span className="muted" style={{ fontSize: 11.5 }}>
              {enabled ? 'Leave blank for a normal run.' : 'This agent is paused. Turn it on below first.'}
            </span>
            <button type="button" className="btn btn-primary btn-sm" onClick={runNow} disabled={!enabled || running}>
              {running ? <Spinner size={13} /> : <Play size={13} />} Run now
            </button>
          </div>
        </div>

        <details className="more-settings">
          <summary>Schedule</summary>
          <div className="section-label">
            <CalendarClock size={13} aria-hidden="true" /> Schedule
          </div>
          <div className="form-row">
            <div className="field">
              <label className="field-label" htmlFor="agent-schedule">
                When it runs
              </label>
              <select
                id="agent-schedule"
                className="select full"
                value={scheduleChoice}
                onChange={(e) => {
                  const v = e.target.value;
                  if (v === NO_SCHEDULE) setCron(null);
                  else if (v === CUSTOM) setCron(cron ?? '0 9 * * 1');
                  else setCron(v);
                }}
              >
                <option value={NO_SCHEDULE}>No schedule</option>
                {CRON_PRESETS.map((p) => (
                  <option key={p.cron} value={p.cron}>
                    {p.label}
                  </option>
                ))}
                <option value={CUSTOM}>Custom…</option>
              </select>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="agent-tz">
                Timezone
              </label>
              <select
                id="agent-tz"
                className="select full"
                value={tz}
                onChange={(e) => setTz(e.target.value)}
                disabled={cron === null}
              >
                {zones.map((z) => (
                  <option key={z} value={z}>
                    {z}
                  </option>
                ))}
              </select>
            </div>
          </div>
          {cron !== null && scheduleChoice === CUSTOM && (
            <div className="field">
              <label className="field-label" htmlFor="agent-cron">
                Cron expression (minute hour day month weekday)
              </label>
              <input
                id="agent-cron"
                className="input mono"
                value={cron}
                onChange={(e) => setCron(e.target.value)}
                placeholder="0 9 * * 1-5"
                spellCheck={false}
                autoCapitalize="off"
              />
              <span className="field-hint">For example, 0 9 * * 1-5 is weekdays at 09:00.</span>
            </div>
          )}
          {cron !== null && (
            <div className="callout" style={{ marginBottom: 10, fontSize: 12.5 }}>
              <CalendarClock size={13} style={{ verticalAlign: '-2px', marginRight: 5 }} aria-hidden="true" />
              {agent.schedule_label || 'Custom schedule'}
              {agent.next_run_at_effective ? `. Next: ${formatDateTime(agent.next_run_at_effective)}, your time` : ''}
              <div className="mono muted" style={{ marginTop: 4 }}>
                {cron} · {tz}
              </div>
            </div>
          )}
          {agent.schedule_cron === null && !agent.feeds?.some((f) => f.kind === 'event') && (
            <div className="callout" style={{ marginBottom: 10, fontSize: 12.5 }}>
              This agent runs when you press <strong>Run now</strong>.
            </div>
          )}
        </details>

        <details className="more-settings">
          <summary>What it can see</summary>
          <div className="callout" style={{ fontSize: 12.5 }}>
            <ul style={{ margin: 0, paddingLeft: 18 }}>
              <li>Its role, your guidance, and what you type or the event that starts it.</li>
              <li>
                {readList.length
                  ? `${(custom ? week : profile?.week) ? 'The signals of the last 7 days, up to 100,' : 'The 8 newest signals'} of these types: ${readList.map(eventTypeLabel).join(', ')}.`
                  : 'No other signals.'}
              </li>
              <li>
                {department.notes
                  ? `Your ${department.name} reference notes.`
                  : `No ${department.name} reference notes yet. Add them on the Organization page.`}
              </li>
              <li>Your company name, and your company notes if you added any.</li>
            </ul>
            <p style={{ margin: '6px 0 0' }}>
              It cannot open your other systems. Read-only capabilities are opt-in below; simulation mode makes up
              example work instead.
            </p>
          </div>
          <div className="section-label" style={{ marginTop: 12 }}>
            Read-only capabilities
          </div>
          <div className="field">
            {AGENT_CAPABILITIES.map((capability) => {
              const on = capabilities.includes(capability);
              const labels: Record<AgentCapability, string> = {
                'knowledge.search': 'Search company knowledge documents',
                'web.search': 'Search and read public web pages',
                'data.query': 'Query imported data tables',
              };
              return (
                <label key={capability} className="check-label" style={{ display: 'flex', marginBottom: 6 }}>
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setCapabilities(
                        on
                          ? capabilities.filter((item) => item !== capability)
                          : AGENT_CAPABILITIES.filter((item) => item === capability || capabilities.includes(item)),
                      )
                    }
                  />
                  {labels[capability]}
                </label>
              );
            })}
            <span className="field-hint">
              Read-only tools only. Anything an agent drafts still waits for your approval, and live runs that used a
              tool are spot-checked.
            </span>
          </div>
        </details>

        <button type="button" className="btn btn-sm btn-ghost" onClick={() => void remove()}>
          <UserMinus size={13} /> {custom ? 'Delete custom agent' : 'Remove from my team'}
        </button>
      </div>

      <div className="drawer-footer">
        <label
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            fontSize: 12.5,
            fontWeight: 650,
            cursor: 'pointer',
          }}
        >
          <Switch checked={enabled} onChange={setEnabled} label={`Enable ${agent.name}`} />
          {enabled ? 'Active' : 'Paused'}
        </label>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => onViewRuns(agent.id)}>
            View runs
          </button>
          {savedFlash && !dirty ? (
            <span className="eval-saved">
              <Check size={13} /> Saved
            </span>
          ) : null}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={save}
            disabled={!dirty || saving || customIssues.length > 0}
          >
            {saving ? <Spinner size={13} /> : <Save size={13} />} Save changes
          </button>
        </div>
      </div>
    </Drawer>
  );
}

const IMPROVEMENT_STATUS: Record<
  ImprovementStatus,
  { label: string; tone: 'neutral' | 'green' | 'yellow' | 'red' | 'blue' }
> = {
  queued: { label: 'Queued', tone: 'blue' },
  running: { label: 'Reading feedback', tone: 'blue' },
  pending: { label: 'Ready to review', tone: 'yellow' },
  no_change: { label: 'No change needed', tone: 'neutral' },
  applied: { label: 'Applied', tone: 'green' },
  dismissed: { label: 'Dismissed', tone: 'neutral' },
  failed: { label: 'Review failed', tone: 'red' },
};

function AgentImprovements({
  items,
  busy,
  onCheck,
  onChanged,
  onApplied,
}: {
  items: AgentImprovement[] | null;
  busy: boolean;
  onCheck: () => void;
  onChanged: () => void;
  onApplied: (agent: Agent) => void;
}) {
  const pending = items?.find((item) => item.status === 'pending') ?? null;
  const active = items?.find((item) => item.status === 'queued' || item.status === 'running') ?? null;
  const history = (items ?? []).filter(
    (item) => item.status !== 'pending' && item.status !== 'queued' && item.status !== 'running',
  );

  return (
    <div className="agent-improvements">
      <p className="muted feedback-note">
        Headcount reads new ratings and approval notes in the background and drafts guidance updates here. Nothing
        changes until you apply a suggestion.
      </p>
      <div className="improvement-drawer-actions">
        <button type="button" className="btn btn-sm" onClick={onCheck} disabled={busy || Boolean(pending || active)}>
          {busy ? <Spinner size={13} /> : <Sparkles size={13} />} Check feedback now
        </button>
        {active ? (
          <span className="muted feedback-inline-status">
            <Spinner size={12} /> Reading recent feedback…
          </span>
        ) : null}
      </div>
      {pending ? (
        <ImprovementCard improvement={pending} onChanged={onChanged} onApplied={onApplied} />
      ) : items === null ? (
        <div className="empty-mini">Loading feedback history…</div>
      ) : history.length ? (
        <ul className="improvement-history">
          {history.slice(0, 4).map((item) => {
            const status = IMPROVEMENT_STATUS[item.status];
            return (
              <li key={item.id}>
                <Badge tone={status.tone}>{status.label}</Badge>
                <div className="improvement-history-body">
                  <strong>
                    {item.status === 'failed' ? item.error || 'The review failed.' : item.summary || status.label}
                  </strong>
                  <span className="muted">
                    {formatRelative(item.decided_at || item.finished_at || item.created_at)} · {item.feedback_count}{' '}
                    feedback item{item.feedback_count === 1 ? '' : 's'}
                  </span>
                </div>
              </li>
            );
          })}
        </ul>
      ) : (
        <div className="empty-mini">No feedback has been reviewed yet.</div>
      )}
    </div>
  );
}
