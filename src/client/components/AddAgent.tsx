import { useEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Play, Plug, Power, X } from 'lucide-react';
import { profileOf, STARTED_BY } from '@shared/agents';
import { CRON_PRESETS, SIGNAL_TYPES, TIMEZONES, type SignalType } from '@shared/catalog';
import type { Agent, Artifact, ConnectResponse, OrgResponse, Run, SignalSource } from '@shared/types';
import { api, patch, post } from '../api';
import { eventTypeDescription, eventTypeLabel } from '../labels';
import { friendlyError, scheduleHint } from '../utils';
import { AgentRole, Guidance } from './AgentRole';
import { ArtifactCard } from './ArtifactCard';
import { CompanyNotes } from './CompanyNotes';
import { Badge, DeptChip, Drawer, Markdown, PageError, PageLoading, Spinner, useToast } from './ui';

export interface AddAgentStart {
  agentId?: string;
  departmentId?: string;
  event?: { sourceId: string; type: string };
}

interface AddAgentProps {
  start: AddAgentStart;
  onClose: () => void;
  onChanged: () => void;
  onNavigate: (path: string) => void;
}

type Stage = 'pick' | 'work' | 'brief' | 'try';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'pick', label: 'Agent' },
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
  const [signal, setSignal] = useState<SignalType>('ticket.created');
  const [cron, setCron] = useState(CRON_PRESETS[2]!.cron);
  const [tz, setTz] = useState('UTC');
  const [instructions, setInstructions] = useState('');
  const [busy, setBusy] = useState(false);

  function pick(next: Agent, from: ConnectResponse) {
    const events = productEvents(from.sources);
    const listens = SIGNAL_TYPES.find((type) => STARTED_BY[type].includes(next.id));
    const event = start.event
      ? events.find((e) => e.key === eventKey(start.event!.sourceId, start.event!.type))
      : events.find((e) => STARTED_BY[e.kind as SignalType]?.includes(next.id));
    setAgent(next);
    setInstructions(next.instructions);
    setTz(next.schedule_tz || 'UTC');
    if (next.schedule_cron) setCron(next.schedule_cron);
    if (listens) setSignal(listens);
    if (event) chooseEvent(event, next);
    else setFeed(listens && from.sources.length ? 'signal' : next.schedule_cron ? 'schedule' : 'manual');
    setStage('work');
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
  const existing = Boolean(agent?.added) && stage !== 'try';
  const zones = [...new Set([tz, ...TIMEZONES])];

  async function add() {
    if (!agent) return;
    setBusy(true);
    try {
      const work = event
        ? { feed: 'event', source_id: event.source.id, type: event.type, operations }
        : feed === 'signal'
          ? { feed, type: signal }
          : feed === 'schedule'
            ? { feed, schedule_cron: cron, schedule_tz: tz }
            : { feed };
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
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const step = STAGES.findIndex((s) => s.id === stage);
  return (
    <Drawer onClose={onClose} labelledBy="add-agent-title">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <h2 id="add-agent-title" className="drawer-title">
            {existing ? `More work for ${agent!.name}` : agent ? agent.name : 'Add an agent'}
          </h2>
          <div className="drawer-sub">{agent ? agent.job : 'Add one when there is a job for it.'}</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>
      </div>

      {existing ? null : (
        <ol className="stages" aria-label="Steps">
          {STAGES.map((s, i) => (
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
      ) : stage === 'pick' || !agent ? (
        <PickStage
          org={org}
          events={start.event ? events.filter((e) => e.type === start.event!.type) : events}
          connected={connect.sources.length > 0}
          forEvent={Boolean(start.event)}
          department={department}
          onDepartment={setDepartment}
          onPick={(next) => pick(next, connect)}
          onNavigate={onNavigate}
        />
      ) : stage === 'work' ? (
        <>
          <div className="drawer-body">
            <fieldset className="choices">
              <legend className="section-label">What gives it work?</legend>
              {events.map((e) => (
                <Choice
                  key={e.key}
                  checked={feed === e.key}
                  onChoose={() => chooseEvent(e, agent)}
                  title={e.description || e.type}
                  detail={`Each time ${e.source.name} sends one.`}
                />
              ))}
              <Choice
                checked={feed === 'signal'}
                onChoose={() => setFeed('signal')}
                title={events.length ? 'A signal from another tool' : 'A signal from a connected tool'}
                detail="Such as a helpdesk, a form, or an automation."
              >
                <select
                  className="select full"
                  aria-label="Signal"
                  value={signal}
                  onChange={(e) => setSignal(e.target.value as SignalType)}
                >
                  {SIGNAL_TYPES.map((type) => (
                    <option key={type} value={type}>
                      {eventTypeLabel(type)}: {eventTypeDescription(type)}
                    </option>
                  ))}
                </select>
              </Choice>
              <Choice
                checked={feed === 'schedule'}
                onChoose={() => setFeed('schedule')}
                title="A schedule"
                detail={scheduleDetail(agent, org.readable)}
              >
                <div className="form-row">
                  <select
                    className="select full"
                    aria-label="When it runs"
                    value={cron}
                    onChange={(e) => setCron(e.target.value)}
                  >
                    {CRON_PRESETS.some((p) => p.cron === cron) ? null : (
                      <option value={cron}>{agent.schedule_label ?? cron}</option>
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
              <Outcome event={event} agent={agent} operations={operations} onOperations={setOperations} />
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
                  setAgent(null);
                  setStage('pick');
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
            <AgentRole agent={agent} />
            <h3 className="section-label">Your guidance</h3>
            <Guidance
              id="add-guidance"
              placeholder={profileOf(agent)?.ask}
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
          agent={agent}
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
  onNavigate,
}: {
  org: OrgResponse;
  events: ProductEvent[];
  connected: boolean;
  forEvent: boolean;
  department: string;
  onDepartment: (id: string) => void;
  onPick: (agent: Agent) => void;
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
          <button type="button" className="btn btn-sm btn-primary" onClick={() => onNavigate('/connect')}>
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
            <div className="callout error">{run.error || 'The run failed.'}</div>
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
