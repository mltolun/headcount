import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Play, Plug, Power, Sparkles, X } from 'lucide-react';
import { blankCustomAgentDraft, validateCustomAgentDraft, type CustomAgentDraft } from '@shared/agent-config';
import { getAgentTemplate } from '@shared/agent-templates';
import { DEFAULT_CUSTOM_NEVER, profileOf, STARTED_BY } from '@shared/agents';
import { CRON_PRESETS, TIMEZONES, type SignalType } from '@shared/catalog';
import type { Agent, Artifact, ConnectResponse, OrgResponse, Run, SignalSource } from '@shared/types';
import { api, patch, post } from '../api';
import { eventTypeLabel } from '../labels';
import { friendlyError, scheduleHint } from '../utils';
import { AgentConfigFields } from './AgentConfigFields';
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

type ProductEvent = SignalSource['events'][number] & { source: SignalSource; key: string };

const eventKey = (sourceId: string, type: string) => `event:${sourceId}:${type}`;

function productEvents(sources: SignalSource[]): ProductEvent[] {
  return sources.flatMap((source) =>
    source.events.map((event) => ({ ...event, source, key: eventKey(source.id, event.type) })),
  );
}

/** What there already is for this agent to work on, or null. */
function readyBecause(agent: Agent, events: ProductEvent[], readable: OrgResponse['readable']): string | null {
  const event = events.find((e) =>
    agent.custom ? e.department === agent.department_id : STARTED_BY[e.kind as SignalType]?.includes(agent.id),
  );
  if (event)
    return event.trigger === 'schedule'
      ? `${event.source.name} schedules: ${event.description || event.type}`
      : `${event.source.name} sends: ${event.description || event.type}`;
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
  const [saveError, setSaveError] = useState<string | null>(null);
  const [workFallback, setWorkFallback] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState<CustomAgentDraft | null>(null);

  function pick(next: Agent, from: ConnectResponse) {
    const events = productEvents(from.sources);
    const event = start.event
      ? events.find((e) => e.key === eventKey(start.event!.sourceId, start.event!.type))
      : events.find((e) => e.department === next.department_id && STARTED_BY[e.kind as SignalType]?.includes(next.id));
    setCustomDraft(null);
    setSaveError(null);
    setWorkFallback(null);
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
    setCustomDraft(blankCustomAgentDraft(id, dept));
    setSaveError(null);
    setWorkFallback(null);
    setStage('define');
  }

  function startWork() {
    const template = getAgentTemplate(customDraft?.templateId);
    const departmentId = current?.department_id;
    setSaveError(null);
    setWorkFallback(null);
    if (template && current) {
      if (template.work.kind === 'schedule') {
        if (template.work.cron) setCron(template.work.cron);
        setFeed('schedule');
      } else if (template.work.kind === 'event') {
        const match = events.find(
          (e) => e.department === departmentId && template.work.eventTypes?.includes(e.kind as SignalType),
        );
        if (match) {
          chooseEvent(match, current);
        } else {
          const wanted = (template.work.eventTypes ?? []).map(eventTypeLabel).join(' or ');
          setFeed('manual');
          setOperations([]);
          setWorkFallback(
            wanted
              ? `No connected event counts as ${wanted} for this department yet, so “You” is selected instead. You can connect one later, choose a schedule, or run it yourself.`
              : 'No matching connected event is available yet, so “You” is selected instead.',
          );
        }
      } else {
        setFeed('manual');
      }
    }
    setStage('work');
  }

  function chooseEvent(event: ProductEvent, forAgent: Agent) {
    setFeed(event.key);
    setWorkFallback(null);
    setSaveError(null);
    if (event.trigger === 'schedule') {
      setCron(event.schedule_cron ?? CRON_PRESETS[2]!.cron);
      setTz(event.schedule_tz || 'UTC');
    }
    setOperations(
      event.department === forAgent.department_id
        ? (event.agents.find((a) => a.id === forAgent.id)?.operations ?? [])
        : [],
    );
  }

  useEffect(() => {
    let alive = true;
    Promise.all([api<OrgResponse>('/api/org'), api<ConnectResponse>('/api/connect')])
      .then(([o, c]) => {
        if (!alive) return;
        setOrg(o);
        setConnect(c);
        setError(null);
        const requested = start.event
          ? productEvents(c.sources).find((e) => e.key === eventKey(start.event!.sourceId, start.event!.type))
          : null;
        if (requested) setDepartment(requested.department);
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
        template_id: customDraft.templateId,
      }
    : null;
  const current = agent ?? draftAgent;
  const customDept = org?.departments.find((d) => d.id === customDraft?.departmentId);
  const customValid =
    Boolean(customDraft) &&
    validateCustomAgentDraft(customDraft!, customDept, getAgentTemplate(customDraft?.templateId)).length === 0;
  const workTemplate = customDraft ? getAgentTemplate(customDraft.templateId) : undefined;
  const saveErrorNotice = saveError ? (
    <div className="callout error" role="alert">
      <strong>Could not save this agent.</strong> {saveError}
      {customDraft ? (
        <div className="template-details-line">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSaveError(null);
              setStage('define');
            }}
          >
            Edit role and limits
          </button>
        </div>
      ) : stage === 'brief' ? (
        <div className="template-details-line">
          <button
            type="button"
            className="btn btn-sm"
            onClick={() => {
              setSaveError(null);
              setStage('work');
            }}
          >
            Edit work
          </button>
        </div>
      ) : null}
    </div>
  ) : null;

  async function add() {
    if (!current) return;
    setBusy(true);
    setSaveError(null);
    try {
      const work = event
        ? {
            feed: 'event',
            source_id: event.source.id,
            type: event.type,
            operations,
            ...(event.trigger === 'schedule' ? { schedule_cron: cron, schedule_tz: tz } : {}),
          }
        : feed === 'schedule'
          ? { feed, schedule_cron: cron, schedule_tz: tz }
          : { feed };
      if (customDraft && !agent) {
        const created = await post<{ agent: Agent }>('/api/agents', {
          department_id: customDraft.departmentId,
          name: customDraft.name.trim(),
          job: customDraft.job.trim(),
          role: customDraft.role.trim(),
          never: customDraft.never.trim() || DEFAULT_CUSTOM_NEVER,
          gate_mode: customDraft.gateMode,
          reads: customDraft.reads,
          week: customDraft.week,
          template_id: customDraft.templateId ?? undefined,
          instructions: instructions.trim(),
          ...work,
        });
        setAgent(created.agent);
        onChanged();
        setStage('try');
        return;
      }
      if (!agent) return;
      const res = await post<{ agent: Agent }>(`/api/agents/${agent.id}/add`, {
        ...work,
        ...(existing ? {} : { instructions: instructions.trim() }),
      });
      onChanged();
      if (existing) {
        toast.success(`${agent.name} has new work.`);
        onClose();
      } else {
        setAgent(res.agent);
        setStage('try');
      }
    } catch (err) {
      setSaveError(friendlyError(err));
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
            <AgentConfigFields
              org={org}
              draft={customDraft}
              onChange={(next) => {
                setCustomDraft(next);
                setDepartment(next.departmentId);
              }}
              idPrefix="custom"
            />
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
            <button type="button" className="btn btn-sm btn-primary" onClick={startWork} disabled={!customValid}>
              Next <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : stage === 'work' ? (
        <>
          <div className="drawer-body">
            {saveErrorNotice}
            {!existing && workTemplate ? (
              <div className="callout template-details">
                <strong>Suggested work for this template:</strong> {workTemplate.work.note} You can choose something
                else.
              </div>
            ) : null}
            {feed === 'manual' && workFallback ? (
              <div className="callout next-step" role="status">
                <span>{workFallback}</span>
              </div>
            ) : null}
            <fieldset className="choices">
              <legend className="section-label">What gives it work?</legend>
              {events.length ? null : (
                <p className="field-hint">
                  No connected events yet. Use a schedule or run it yourself, or connect a tool in Settings.
                </p>
              )}
              {events.map((e) => (
                <Choice
                  key={e.key}
                  checked={feed === e.key}
                  onChoose={() => chooseEvent(e, current)}
                  title={e.description || e.type}
                  detail={
                    e.trigger === 'schedule'
                      ? `Headcount starts it on a schedule; ${e.source.name} polls for the approved output.${
                          e.department !== current.department_id
                            ? ` It belongs to the ${org.departments.find((d) => d.id === e.department)?.name ?? e.department} department.`
                            : ''
                        }`
                      : `Each time ${e.source.name} sends one.${
                          e.department !== current.department_id
                            ? ` ${org.departments.find((d) => d.id === e.department)?.name ?? e.department} department; this agent can only read it.`
                            : ''
                        }`
                  }
                >
                  {e.trigger === 'schedule' ? (
                    <div className="form-row">
                      <select
                        className="select full"
                        aria-label="When the scheduled case runs"
                        value={cron}
                        onChange={(ev) => setCron(ev.target.value)}
                      >
                        {CRON_PRESETS.some((p) => p.cron === cron) ? null : (
                          <option value={cron}>{e.schedule_label ?? cron}</option>
                        )}
                        {CRON_PRESETS.map((p) => (
                          <option key={p.cron} value={p.cron}>
                            {p.label}
                          </option>
                        ))}
                      </select>
                      <select
                        className="select full"
                        aria-label="Scheduled case timezone"
                        value={tz}
                        onChange={(ev) => setTz(ev.target.value)}
                      >
                        {zones.map((z) => (
                          <option key={z} value={z}>
                            {z}
                          </option>
                        ))}
                      </select>
                    </div>
                  ) : null}
                </Choice>
              ))}
              <Choice
                checked={feed === 'schedule'}
                onChoose={() => {
                  setFeed('schedule');
                  setWorkFallback(null);
                }}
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
            {saveErrorNotice}
            <h3 className="section-label">Its role</h3>
            <AgentRole agent={current} />
            {customDraft ? (
              <div className="callout template-details">
                <strong>How it is set up:</strong>{' '}
                {customDraft.gateMode === 'always'
                  ? 'every run waits for your approval'
                  : customDraft.gateMode === 'screened'
                    ? 'risky text waits for your approval'
                    : 'spot checks only'}
                .{' '}
                {customDraft.reads.length
                  ? `It reads ${customDraft.reads.map(eventTypeLabel).join(', ')}${customDraft.week ? ' from the last 7 days' : ' (8 newest)'}.`
                  : 'It reads no other signals.'}
                {customDraft.templateId
                  ? ` Started from the ${getAgentTemplate(customDraft.templateId)?.label ?? customDraft.templateId} template.`
                  : ''}
              </div>
            ) : null}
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
  if (event.department !== agent.department_id) {
    const deptName = event.department.charAt(0).toUpperCase() + event.department.slice(1);
    if (event.trigger === 'schedule') {
      return (
        <div className="callout">
          <strong>Choose an agent from {deptName}.</strong> A scheduled case needs an agent in {deptName} because its
          output goes to {event.source.name} through an action.
        </div>
      );
    }
    return (
      <div className="callout">
        <strong>Read-only assignment.</strong> This event belongs to {deptName} and this agent works in another
        department, so it can read the event but cannot ask {event.source.name} to act on it. Add an agent from the
        event's department to answer with an action.
      </div>
    );
  }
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
      {forEvent ? (
        <p className="field-hint">
          Only an agent in the event's department can answer with an action. An agent from another department can be
          added to read it and prepare work in Headcount.
        </p>
      ) : null}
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
  const [checkId, setCheckId] = useState<string | null>(null);
  const working = run?.status === 'queued' || run?.status === 'running';
  const template = getAgentTemplate(agent.template_id);
  const selectedCheck = template?.checks.find((check) => check.label === checkId);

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
        {template?.checks.length ? (
          <div className="field">
            <span className="field-label">Starter checks</span>
            <div className="pill-group" role="group" aria-label="Starter checks">
              {template.checks.map((check) => (
                <button
                  key={check.label}
                  type="button"
                  className={`pill yellow ${checkId === check.label ? 'active' : ''}`}
                  aria-pressed={checkId === check.label}
                  onClick={() => {
                    setCheckId(check.label);
                    setInput(check.input);
                    setRun(null);
                  }}
                >
                  {check.label}
                </button>
              ))}
            </div>
            {selectedCheck ? (
              <span className="field-hint">
                <strong>What to check:</strong> {selectedCheck.expect}
              </span>
            ) : (
              <span className="field-hint">Pick a check, or write your own example.</span>
            )}
          </div>
        ) : null}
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
