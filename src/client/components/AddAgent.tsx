import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Play, Plug, Power, Sparkles, X } from 'lucide-react';
import { DEFAULT_CUSTOM_NEVER, profileOf, STARTED_BY, type GateMode } from '@shared/agents';
import { CRON_PRESETS, SIGNAL_TYPES, TIMEZONES, type SignalType } from '@shared/catalog';
import type { Agent, Artifact, ConnectResponse, OrgResponse, Run, SignalSource } from '@shared/types';
import { api, patch, post } from '../api';
import { eventTypeLabel } from '../labels';
import { friendlyError, scheduleHint } from '../utils';
import { AgentRole, Guidance } from './AgentRole';
import { ArtifactCard } from './ArtifactCard';
import { CompanyNotes } from './CompanyNotes';
import { FailureNotice } from './FailureNotice';
import { Badge, DeptChip, Drawer, Markdown, PageError, PageLoading, Spinner, useToast } from './ui';

export interface AddAgentStart {
  agentId?: string;
  departmentId?: string;
  event?: { sourceId: string; type: string };
  /** Open the create-custom-agent form directly. */
  custom?: boolean;
}

interface AddAgentProps {
  start: AddAgentStart;
  onClose: () => void;
  onChanged: () => void;
  onNavigate: (path: string) => void;
}

type Stage = 'pick' | 'define' | 'work' | 'brief' | 'try';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'pick', label: 'Agent' },
  { id: 'work', label: 'Work' },
  { id: 'brief', label: 'Guidance' },
  { id: 'try', label: 'Try it' },
];
const CUSTOM_STAGES: { id: Stage; label: string }[] = [
  { id: 'pick', label: 'Agent' },
  { id: 'define', label: 'Role' },
  { id: 'work', label: 'Work' },
  { id: 'brief', label: 'Guidance' },
  { id: 'try', label: 'Try it' },
];

interface CustomDraft {
  departmentId: string;
  name: string;
  job: string;
  role: string;
  never: string;
  gateMode: GateMode;
  reads: SignalType[];
  week: boolean;
}

interface StarterTemplate {
  id: string;
  label: string;
  departmentId: string;
  name: string;
  job: string;
  role: string;
  never?: string;
  gateMode: GateMode;
  reads: SignalType[];
  week: boolean;
}

const STARTER_TEMPLATES: StarterTemplate[] = [
  {
    id: 'tagger',
    label: 'Ticket tagger',
    departmentId: 'support',
    name: 'Ticket tagger',
    job: 'tags each new ticket by what caused it',
    role: 'Read the message and name the one likely cause in a few words, with up to two secondary causes. Point out possible bugs for the weekly review.',
    never: 'Invent a cause the message does not support.',
    gateMode: 'advisory',
    reads: [],
    week: false,
  },
  {
    id: 'failure-analyst',
    label: 'Failure analyst',
    departmentId: 'support',
    name: 'Failure analyst',
    job: 'sums up what recent tickets say broke',
    role: 'Review the recent tickets you are shown. Name the top causes with counts, how many customers were affected, and one concrete fix for each. Keep it short.',
    never: 'Invent causes, counts, or customers that are not in the signals.',
    gateMode: 'advisory',
    reads: ['ticket.created'],
    week: true,
  },
  {
    id: 'demand-tracker',
    label: 'Demand tracker',
    departmentId: 'research',
    name: 'Demand tracker',
    job: 'sums up what customers keep asking for',
    role: 'Cluster the customer questions and tickets you are shown into themes. Rank what keeps coming up, show counts, and label each as answer, fix, or build.',
    never: 'Count or describe anything you were not shown.',
    gateMode: 'advisory',
    reads: ['ticket.created', 'question.received'],
    week: true,
  },
  {
    id: 'followup',
    label: 'Follow-up writer',
    departmentId: 'sales',
    name: 'Follow-up writer',
    job: 'drafts follow-ups to unanswered threads',
    role: 'Draft a short next message for the conversation you are given. Add one useful new point and ask one easy question.',
    never: 'Offer a price, discount, or terms the notes do not give, or press someone who said no.',
    gateMode: 'screened',
    reads: ['lead.added'],
    week: false,
  },
];

type ProductEvent = SignalSource['events'][number] & { source: SignalSource; key: string };

const eventKey = (sourceId: string, type: string) => `event:${sourceId}:${type}`;

function productEvents(sources: SignalSource[]): ProductEvent[] {
  return sources.flatMap((source) =>
    source.events.map((event) => ({ ...event, source, key: eventKey(source.id, event.type) })),
  );
}

/** What there already is for this agent to work on, or null. */
function readyBecause(agent: Agent, events: ProductEvent[], readable: OrgResponse['readable']): string | null {
  const event = events.find((e) => STARTED_BY[e.kind as SignalType]?.includes(agent.id));
  if (event) return `${event.source.name} sends: ${event.description || event.type}`;
  const past = (profileOf(agent)?.reads ?? []).reduce((sum, type) => sum + (readable[type] ?? 0), 0);
  return past ? `Can read ${past} past ${past === 1 ? 'signal' : 'signals'}` : null;
}

/** Choose an agent, say where its work comes from, brief it, and see it work before switching it on. */
export function AddAgent({ start, onClose, onChanged, onNavigate }: AddAgentProps) {
  const toast = useToast();
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [connect, setConnect] = useState<ConnectResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [stage, setStage] = useState<Stage>('pick');
  const [department, setDepartment] = useState(start.departmentId ?? '');
  const [agent, setAgent] = useState<Agent | null>(null);
  const [feed, setFeed] = useState('manual');
  const [operations, setOperations] = useState<string[]>([]);
  const [cron, setCron] = useState(CRON_PRESETS[2]!.cron);
  const [tz, setTz] = useState('UTC');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);
  const [customDraft, setCustomDraft] = useState<CustomDraft | null>(null);

  function pick(next: Agent, from: ConnectResponse) {
    const events = productEvents(from.sources);
    const event = start.event
      ? events.find((e) => e.key === eventKey(start.event!.sourceId, start.event!.type))
      : events.find((e) => STARTED_BY[e.kind as SignalType]?.includes(next.id));
    setCustomDraft(null);
    setAgent(next);
    setInstructions(next.instructions);
    setTz(next.schedule_tz || 'UTC');
    if (next.schedule_cron) setCron(next.schedule_cron);
    if (event) chooseEvent(event, next);
    else setFeed(next.schedule_cron ? 'schedule' : 'manual');
    setStage('work');
  }

  function startCustom(fromOrg: OrgResponse, deptId?: string) {
    const dept =
      fromOrg.departments.find((d) => d.id === deptId) ??
      fromOrg.departments.find((d) => d.id === 'support') ??
      fromOrg.departments[0];
    const id = dept?.id ?? 'support';
    setDepartment(id);
    setAgent(null);
    setInstructions('');
    setFeed('manual');
    setOperations([]);
    setCustomDraft({
      departmentId: id,
      name: '',
      job: '',
      role: '',
      never: DEFAULT_CUSTOM_NEVER,
      gateMode: dept?.gate_action ? 'always' : 'advisory',
      reads: [],
      week: false,
    });
    setStage('define');
  }

  function chooseEvent(event: ProductEvent, forAgent: Agent) {
    setFeed(event.key);
    const taken = event.agents.some((a) => a.acts && a.id !== forAgent.id);
    // Suggested only to the agent whose job is to answer, and only if nobody does yet.
    const answers = STARTED_BY[event.kind as SignalType]?.[0] === forAgent.id && !taken;
    setOperations(answers ? event.source.operations.map((o) => o.name) : []);
  }

  useEffect(() => {
    let alive = true;
    Promise.all([api<OrgResponse>('/api/org'), api<ConnectResponse>('/api/connect')])
      .then(([o, c]) => {
        if (!alive) return;
        setOrg(o);
        setConnect(c);
        setError(null);
        const all = [...o.catalogue, ...o.departments.flatMap((d) => d.agents)];
        const given = all.find((a) => a.id === start.agentId);
        if (given) pick(given, c);
        else if (start.custom) startCustom(o, start.departmentId);
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      });
    return () => {
      alive = false;
    };
    // The parent opens a new drawer for each start, so it never changes here.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  const events = connect ? productEvents(connect.sources) : [];
  const event = events.find((e) => e.key === feed);
  const existing = Boolean(agent?.added) && stage !== 'try' && !customDraft;
  const zones = [...new Set([tz, ...TIMEZONES])];

  const draftAgent: Agent | null = customDraft
    ? {
        id: '__new_custom__',
        department_id: customDraft.departmentId,
        name: customDraft.name.trim() || 'New custom agent',
        job: customDraft.job.trim() || 'A custom job you define',
        instructions,
        schedule_cron: null,
        schedule_tz: tz,
        enabled: false,
        next_run_at: null,
        last_run_at: null,
        sort_order: Number.MAX_SAFE_INTEGER,
        added: false,
        custom: true,
        role: customDraft.role.trim(),
        never: customDraft.never.trim() || DEFAULT_CUSTOM_NEVER,
        gate_mode: customDraft.gateMode,
        reads: customDraft.reads,
        week: customDraft.week,
      }
    : null;
  const current = agent ?? draftAgent;
  const customDept = org?.departments.find((d) => d.id === customDraft?.departmentId);
  const customValid =
    Boolean(customDraft) &&
    customDraft!.name.trim().length >= 2 &&
    customDraft!.name.trim().length <= 60 &&
    customDraft!.job.trim().length >= 3 &&
    customDraft!.job.trim().length <= 120 &&
    customDraft!.role.trim().length >= 10 &&
    customDraft!.role.trim().length <= 2000 &&
    customDraft!.never.trim().length >= 3 &&
    customDraft!.never.trim().length <= 1000;

  function changeCustomDepartment(id: string) {
    const nextDept = org?.departments.find((d) => d.id === id);
    setDepartment(id);
    setCustomDraft((d) =>
      d
        ? {
            ...d,
            departmentId: id,
            gateMode: nextDept?.gate_action ? (d.gateMode === 'advisory' ? 'always' : d.gateMode) : 'advisory',
          }
        : d,
    );
  }

  function applyTemplate(template: StarterTemplate) {
    const dept = org?.departments.find((d) => d.id === template.departmentId);
    setDepartment(template.departmentId);
    setCustomDraft({
      departmentId: template.departmentId,
      name: template.name,
      job: template.job,
      role: template.role,
      never: template.never ?? DEFAULT_CUSTOM_NEVER,
      gateMode: dept?.gate_action ? template.gateMode : 'advisory',
      reads: template.reads,
      week: template.week,
    });
  }

  async function add() {
    if (!current) return;
    setBusy(true);
    try {
      const work = event
        ? { feed: 'event', source_id: event.source.id, type: event.type, operations }
        : feed === 'schedule'
          ? { feed, schedule_cron: cron, schedule_tz: tz }
          : { feed };
      let target = agent;
      if (customDraft && !target) {
        const created = await post<{ agent: Agent }>('/api/agents', {
          department_id: customDraft.departmentId,
          name: customDraft.name.trim(),
          job: customDraft.job.trim(),
          role: customDraft.role.trim(),
          never: customDraft.never.trim() || DEFAULT_CUSTOM_NEVER,
          gate_mode: customDraft.gateMode,
          reads: customDraft.reads,
          week: customDraft.week,
          instructions: instructions.trim(),
        });
        target = created.agent;
        setAgent(target);
      }
      if (!target) return;
      const res = await post<{ agent: Agent }>(`/api/agents/${target.id}/add`, {
        ...work,
        ...(existing || customDraft ? {} : { instructions: instructions.trim() }),
      });
      onChanged();
      if (existing) {
        toast.success(`${target.name} has new work.`);
        onClose();
      } else {
        setAgent(res.agent);
        setStage('try');
      }
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const stages = customDraft ? CUSTOM_STAGES : STAGES;
  const step = stages.findIndex((s) => s.id === stage);
  return (
    <Drawer onClose={onClose} labelledBy="add-agent-title">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <h2 id="add-agent-title" className="drawer-title">
            {existing ? `More work for ${agent!.name}` : current ? current.name : 'Add an agent'}
          </h2>
          <div className="drawer-sub">{current ? current.job : 'Add one when there is a job for it.'}</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>
      </div>

      {existing ? null : (
        <ol className="stages" aria-label="Steps">
          {stages.map((s, i) => (
            <li key={s.id} className={i < step ? 'done' : ''} aria-current={s.id === stage ? 'step' : undefined}>
              {i < step ? <Check size={12} aria-hidden="true" /> : <span>{i + 1}</span>} {s.label}
            </li>
          ))}
        </ol>
      )}

      {!org || !connect ? (
        <div className="drawer-body">
          {error ? (
            <PageError message={error} onRetry={() => setNonce((n) => n + 1)} />
          ) : (
            <PageLoading label="Loading agents…" />
          )}
        </div>
      ) : stage === 'pick' || !current ? (
        <PickStage
          org={org}
          events={start.event ? events.filter((e) => e.type === start.event!.type) : events}
          connected={connect.sources.length > 0}
          forEvent={Boolean(start.event)}
          department={department}
          onDepartment={setDepartment}
          onPick={(next) => pick(next, connect)}
          onCustom={() => startCustom(org, department)}
          onNavigate={onNavigate}
        />
      ) : stage === 'define' && customDraft ? (
        <>
          <div className="drawer-body">
            <h3 className="section-label">Start from a template</h3>
            <div className="pill-group" role="group" aria-label="Starter templates">
              {STARTER_TEMPLATES.map((template) => (
                <button key={template.id} type="button" className="pill yellow" onClick={() => applyTemplate(template)}>
                  <Sparkles size={11} aria-hidden="true" /> {template.label}
                </button>
              ))}
            </div>
            <p className="field-hint" style={{ marginBottom: 14 }}>
              Templates fill the form below. Change anything before continuing.
            </p>
            <div className="field">
              <label className="field-label" htmlFor="custom-dept">
                Department
              </label>
              <select
                id="custom-dept"
                className="select full"
                value={customDraft.departmentId}
                onChange={(e) => changeCustomDepartment(e.target.value)}
              >
                {org.departments.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.name}
                  </option>
                ))}
              </select>
              <span className="field-hint">
                {customDept?.gate_action
                  ? `Hard gates still apply: ${customDept.gate_description}`
                  : `${customDept?.name ?? 'This department'} is read-only, so this agent only prepares work for you.`}
              </span>
            </div>
            <div className="form-row">
              <div className="field">
                <label className="field-label" htmlFor="custom-name">
                  Name
                </label>
                <input
                  id="custom-name"
                  className="input"
                  value={customDraft.name}
                  maxLength={60}
                  placeholder="e.g. Corrections clerk"
                  onChange={(e) => setCustomDraft({ ...customDraft, name: e.target.value })}
                />
              </div>
              <div className="field">
                <label className="field-label" htmlFor="custom-job">
                  One-line job
                </label>
                <input
                  id="custom-job"
                  className="input"
                  value={customDraft.job}
                  maxLength={120}
                  placeholder="drafts replies to school corrections"
                  onChange={(e) => setCustomDraft({ ...customDraft, job: e.target.value })}
                />
              </div>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-role">
                Role
              </label>
              <textarea
                id="custom-role"
                className="textarea"
                value={customDraft.role}
                maxLength={2000}
                placeholder="Draft a reply to the school that sent corrections. Say what you received and what happens next. Do not claim the changes were applied."
                onChange={(e) => setCustomDraft({ ...customDraft, role: e.target.value })}
              />
              <span className="field-hint">What it does, in one or two sentences. Keep it to one job.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-never">
                Never
              </label>
              <textarea
                id="custom-never"
                className="textarea"
                style={{ minHeight: 70 }}
                value={customDraft.never}
                maxLength={1000}
                onChange={(e) => setCustomDraft({ ...customDraft, never: e.target.value })}
              />
            </div>
            <div className="field">
              <label className="field-label" htmlFor="custom-gate">
                When it needs your approval
              </label>
              <select
                id="custom-gate"
                className="select full"
                value={customDraft.gateMode}
                onChange={(e) => setCustomDraft({ ...customDraft, gateMode: e.target.value as GateMode })}
              >
                <option value="always">Every run waits for me</option>
                {customDept?.gate_action ? (
                  <option value="screened">When it asks, or its text mentions the approval subject</option>
                ) : null}
                <option value="advisory">When it asks, or a spot check picks it</option>
              </select>
            </div>
            <div className="field">
              <span className="field-label" id="custom-reads">
                Recent signals it reads
              </span>
              <div className="pill-group" role="group" aria-labelledby="custom-reads">
                {SIGNAL_TYPES.map((type) => {
                  const on = customDraft.reads.includes(type);
                  return (
                    <button
                      key={type}
                      type="button"
                      className={`pill yellow ${on ? 'active' : ''}`}
                      aria-pressed={on}
                      onClick={() =>
                        setCustomDraft({
                          ...customDraft,
                          reads: on ? customDraft.reads.filter((t) => t !== type) : [...customDraft.reads, type],
                          week: on ? customDraft.week : false,
                        })
                      }
                    >
                      {on ? <Check size={11} /> : <Sparkles size={11} />} {eventTypeLabel(type)}
                    </button>
                  );
                })}
              </div>
              {customDraft.reads.length ? (
                <label className="check-label" style={{ marginTop: 8 }}>
                  <input
                    type="checkbox"
                    checked={customDraft.week}
                    onChange={(e) => setCustomDraft({ ...customDraft, week: e.target.checked })}
                  />
                  Read the last 7 days (up to 100 signals) instead of the 8 newest
                </label>
              ) : null}
            </div>
          </div>
          <div className="drawer-footer">
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setCustomDraft(null);
                setStage('pick');
              }}
            >
              <ArrowLeft size={13} /> Back
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => setStage('work')}
              disabled={!customValid}
            >
              Next <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : stage === 'work' ? (
        <>
          <div className="drawer-body">
            <fieldset className="choices">
              <legend className="section-label">What gives it work?</legend>
              {events.map((e) => (
                <Choice
                  key={e.key}
                  checked={feed === e.key}
                  onChoose={() => chooseEvent(e, current)}
                  title={e.description || e.type}
                  detail={`Each time ${e.source.name} sends one.`}
                />
              ))}
              <Choice
                checked={feed === 'schedule'}
                onChoose={() => setFeed('schedule')}
                title="A schedule"
                detail={scheduleDetail(current, org.readable)}
              >
                <div className="form-row">
                  <select
                    className="select full"
                    aria-label="When it runs"
                    value={cron}
                    onChange={(e) => setCron(e.target.value)}
                  >
                    {CRON_PRESETS.some((p) => p.cron === cron) ? null : (
                      <option value={cron}>{current.schedule_label ?? cron}</option>
                    )}
                    {CRON_PRESETS.map((p) => (
                      <option key={p.cron} value={p.cron}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                  <select
                    className="select full"
                    aria-label="Timezone"
                    value={tz}
                    onChange={(e) => setTz(e.target.value)}
                  >
                    {zones.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
              </Choice>
              <Choice
                checked={feed === 'manual'}
                onChoose={() => setFeed('manual')}
                title="You"
                detail="It works only when you open it and press Run now."
              />
            </fieldset>

            {event ? (
              <Outcome event={event} agent={current} operations={operations} onOperations={setOperations} />
            ) : (
              <p className="field-hint">You read its work in Headcount. Nothing is sent to your website.</p>
            )}
          </div>
          <div className="drawer-footer">
            {existing || start.agentId ? (
              <button type="button" className="btn btn-sm" onClick={onClose}>
                Cancel
              </button>
            ) : (
              <button
                type="button"
                className="btn btn-sm"
                onClick={() => {
                  if (customDraft) {
                    setStage('define');
                  } else {
                    setAgent(null);
                    setStage('pick');
                  }
                }}
              >
                <ArrowLeft size={13} /> Back
              </button>
            )}
            {existing ? (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => void add()} disabled={busy}>
                {busy ? <Spinner size={13} /> : <Check size={13} />} Save
              </button>
            ) : (
              <button type="button" className="btn btn-sm btn-primary" onClick={() => setStage('brief')}>
                Next <ArrowRight size={13} />
              </button>
            )}
          </div>
        </>
      ) : stage === 'brief' ? (
        <>
          <div className="drawer-body">
            <h3 className="section-label">Its role</h3>
            <AgentRole agent={current} />
            <h3 className="section-label">Your guidance</h3>
            <Guidance
              id="add-guidance"
              placeholder={profileOf(current)?.ask}
              value={instructions}
              onChange={setInstructions}
            />
            <CompanyNotes />
          </div>
          <div className="drawer-footer">
            <button type="button" className="btn btn-sm" onClick={() => setStage('work')} disabled={busy}>
              <ArrowLeft size={13} /> Back
            </button>
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void add()} disabled={busy}>
              {busy ? <Spinner size={13} /> : <Check size={13} />} Add to my team
            </button>
          </div>
        </>
      ) : (
        <TryStage
          agent={current}
          live={connect.checklist.live_model}
          acts={Boolean(event) && operations.length > 0}
          needsInput={feed !== 'schedule'}
          onClose={onClose}
          onChanged={onChanged}
          onNavigate={onNavigate}
        />
      )}
    </Drawer>
  );
}

function scheduleDetail(agent: Agent, readable: OrgResponse['readable']): string {
  const profile = profileOf(agent);
  const reads = profile?.reads ?? [];
  if (!reads.length) return 'It works only from your guidance and notes.';
  const past = reads.reduce((sum, type) => sum + (readable[type] ?? 0), 0);
  return past
    ? profile?.week
      ? 'It reads the last 7 days, up to 100 signals.'
      : 'It reads the 8 newest signals of its kind.'
    : 'It reads recent signals of its kind, and there are none yet.';
}

function Choice({
  checked,
  onChoose,
  title,
  detail,
  children,
}: {
  checked: boolean;
  onChoose: () => void;
  title: string;
  detail: string;
  children?: React.ReactNode;
}) {
  return (
    <div className={`choice ${checked ? 'active' : ''}`}>
      <label>
        <input type="radio" name="feed" checked={checked} onChange={onChoose} />
        <span>
          <strong>{title}</strong>
          <span>{detail}</span>
        </span>
      </label>
      {checked && children ? <div className="choice-more">{children}</div> : null}
    </div>
  );
}

function Outcome({
  event,
  agent,
  operations,
  onOperations,
}: {
  event: ProductEvent;
  agent: Agent;
  operations: string[];
  onOperations: (names: string[]) => void;
}) {
  const other = event.agents.find((a) => a.acts && a.id !== agent.id);
  return (
    <fieldset className="choices">
      <legend className="section-label">What may it ask {event.source.name} to do?</legend>
      {event.source.operations.map((o) => (
        <label key={o.name} className="check-label">
          <input
            type="checkbox"
            checked={operations.includes(o.name)}
            onChange={(e) =>
              onOperations(e.target.checked ? [...operations, o.name] : operations.filter((n) => n !== o.name))
            }
          />
          <span>{o.description || o.name}</span>
        </label>
      ))}
      <p className="field-hint">
        {operations.length
          ? 'Nothing happens until you approve each one.'
          : 'Nothing. It only writes for you to read in Headcount.'}
      </p>
      {other && operations.length ? (
        <div className="callout" role="status">
          {other.name} answers these now. Only one agent can, so {agent.name} will take over and {other.name} will only
          write for you to read.
        </div>
      ) : null}
    </fieldset>
  );
}

function PickStage({
  org,
  events,
  connected,
  forEvent,
  department,
  onDepartment,
  onPick,
  onCustom,
  onNavigate,
}: {
  org: OrgResponse;
  events: ProductEvent[];
  connected: boolean;
  forEvent: boolean;
  department: string;
  onDepartment: (id: string) => void;
  onPick: (agent: Agent) => void;
  onCustom: () => void;
  onNavigate: (path: string) => void;
}) {
  // For one event, an agent already on the team can take it too.
  const order = org.departments.map((d) => d.id);
  const all = [...org.catalogue, ...(forEvent ? org.departments.flatMap((d) => d.agents) : [])].sort(
    (a, b) => order.indexOf(a.department_id) - order.indexOf(b.department_id) || a.sort_order - b.sort_order,
  );
  const shown = all
    .filter((a) => !department || a.department_id === department)
    .filter((a) => !forEvent || !events[0]?.agents.some((taken) => taken.id === a.id))
    .map((agent) => ({ agent, ready: readyBecause(agent, events, org.readable) }));
  const rank = (id: string) => events.findIndex((e) => STARTED_BY[e.kind as SignalType]?.[0] === id);
  const suggested = shown
    .filter((s) => s.ready)
    .sort((a, b) => Number(rank(b.agent.id) >= 0) - Number(rank(a.agent.id) >= 0));
  const rest = shown.filter((s) => !s.ready);
  const name = (id: string) => org.departments.find((d) => d.id === id)?.name;

  const list = (items: typeof shown) => (
    <ul className="agent-list">
      {items.map(({ agent, ready }) => (
        <li key={agent.id}>
          <button type="button" onClick={() => onPick(agent)}>
            <span className="agent-list-head">
              <strong>{agent.name}</strong>
              <DeptChip id={agent.department_id} name={name(agent.department_id)} />
              {agent.added ? <Badge>On your team</Badge> : null}
            </span>
            <span>{agent.job}</span>
            <span className={ready ? 'has' : 'needs'}>
              {ready ?? `Needs: ${profileOf(agent)?.needs ?? 'your input'}`}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );

  return (
    <div className="drawer-body">
      {connected ? null : (
        <div className="callout next-step">
          <span>
            <strong>Connect your website first.</strong> Then Headcount can suggest agents that have real work to do.
          </span>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate('/settings#connect')}>
            <Plug size={13} /> Connect
          </button>
        </div>
      )}
      <select
        className="select full"
        aria-label="Department"
        value={department}
        onChange={(e) => onDepartment(e.target.value)}
      >
        <option value="">All departments</option>
        {org.departments.map((d) => (
          <option key={d.id} value={d.id}>
            {d.name}
          </option>
        ))}
      </select>
      <div className="callout next-step" style={{ marginTop: 12 }}>
        <span>
          <strong>Need a different job?</strong> Define a custom agent with its own role, never, and approval mode.
        </span>
        <button type="button" className="btn btn-sm" onClick={onCustom}>
          <Sparkles size={13} /> Create a custom agent
        </button>
      </div>
      {suggested.length ? (
        <>
          <h3 className="section-label">Has work now</h3>
          {list(suggested)}
        </>
      ) : null}
      {rest.length ? (
        <>
          <h3 className="section-label">{suggested.length ? 'Needs something first' : 'All agents'}</h3>
          {list(rest)}
        </>
      ) : null}
      {shown.length ? null : <div className="empty-mini">Every agent here is already on your team.</div>}
    </div>
  );
}

type TestRun = Run & { artifacts: Artifact[] };

function TryStage({
  agent,
  live,
  acts,
  needsInput,
  onClose,
  onChanged,
  onNavigate,
}: {
  agent: Agent;
  live: boolean;
  acts: boolean;
  needsInput: boolean;
  onClose: () => void;
  onChanged: () => void;
  onNavigate: (path: string) => void;
}) {
  const toast = useToast();
  const [input, setInput] = useState('');
  const [run, setRun] = useState<TestRun | null>(null);
  const [busy, setBusy] = useState(false);
  const working = run?.status === 'queued' || run?.status === 'running';

  useEffect(() => {
    if (!run || !working) return;
    const timer = window.setInterval(() => {
      api<{ run: TestRun }>(`/api/runs/${run.id}`)
        .then((data) => setRun(data.run))
        .catch(() => undefined);
    }, 1400);
    return () => window.clearInterval(timer);
  }, [run, working]);

  async function test() {
    setBusy(true);
    try {
      const res = await post<{ run: Run }>(`/api/agents/${agent.id}/run`, {
        input: input.trim() || undefined,
        test: true,
      });
      setRun((await api<{ run: TestRun }>(`/api/runs/${res.run.id}`)).run);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  async function switchOn() {
    setBusy(true);
    try {
      await patch(`/api/agents/${agent.id}`, { enabled: true });
      toast.success(`${agent.name} is on.`);
      onChanged();
      onClose();
    } catch (err) {
      toast.error(friendlyError(err));
      setBusy(false);
    }
  }

  const tried = run && !working;
  return (
    <>
      <div className="drawer-body">
        <p className="muted">
          {agent.name} is on your team, but still off. See what it does with one example. Nothing is sent to anyone.
        </p>
        <div className="field">
          <label className="field-label" htmlFor="try-input">
            Example{needsInput ? '' : ' (optional)'}
          </label>
          <textarea
            id="try-input"
            className="textarea"
            value={input}
            maxLength={4000}
            placeholder={scheduleHint(agent.id, agent)}
            onChange={(e) => setInput(e.target.value)}
          />
          <span className="field-hint">Use a real message if you can, without names or addresses.</span>
        </div>
        <button
          type="button"
          className={`btn btn-sm ${tried ? '' : 'btn-primary'}`}
          onClick={() => void test()}
          disabled={busy || working || (needsInput && !input.trim())}
        >
          {working ? <Spinner size={13} /> : <Play size={13} />} {working ? 'Working…' : tried ? 'Try again' : 'Try it'}
        </button>

        <div role="status" style={{ marginTop: 14 }}>
          {tried && run.status === 'failed' ? (
            <FailureNotice
              error={run.error || 'The run failed.'}
              retryNote="Fixes do not retry this run automatically. After fixing it, press Try again."
            />
          ) : tried && run.artifacts.length ? (
            run.artifacts.map((a) => <ArtifactCard key={a.id} artifact={a} />)
          ) : tried ? (
            <Markdown text={run.output || run.summary || 'It returned nothing.'} />
          ) : null}
        </div>

        {live ? null : (
          <div className="callout next-step">
            <span>
              <strong>This is made-up work.</strong> Headcount is in simulation, which ignores your guidance and notes.
              {acts ? ' Do not approve its answers to real people.' : ''} Choose a live model first.
            </span>
            <button type="button" className="btn btn-sm" onClick={() => onNavigate('/settings')}>
              Open settings
            </button>
          </div>
        )}
      </div>
      <div className="drawer-footer">
        <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
          Leave it off for now
        </button>
        <button
          type="button"
          className={`btn btn-sm ${tried ? 'btn-primary' : ''}`}
          onClick={() => void switchOn()}
          disabled={busy || working}
        >
          <Power size={13} /> Switch on
        </button>
      </div>
    </>
  );
}
