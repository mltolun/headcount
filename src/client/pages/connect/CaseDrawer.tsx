import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, Plus, X } from 'lucide-react';
import { STARTED_BY, type GateMode } from '@shared/agents';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import type { Agent, OrgResponse } from '@shared/types';
import { api, post } from '../../api';
import { eventTypeDescription, eventTypeLabel } from '../../labels';
import { DeptChip, Drawer, PageError, PageLoading, Spinner, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';

interface CaseDrawerProps {
  source: { id: string; name: string };
  onClose: () => void;
  onChanged: () => void;
}

type Stage = 'case' | 'agent' | 'action';
const STAGES: { id: Stage; label: string }[] = [
  { id: 'case', label: 'Event' },
  { id: 'agent', label: 'Agent' },
  { id: 'action', label: 'Action' },
];
const DEFAULT_KIND: Record<string, SignalType> = {
  support: 'ticket.created',
  sales: 'lead.added',
  finance: 'charge.created',
};
const slug = (text: string) =>
  text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 30) || 'tool';

type TeamAgent = Agent & { department_name?: string };

/** A new user can define an event and the agent that handles it without writing a manifest or code. */
export function CaseDrawer({ source, onClose, onChanged }: CaseDrawerProps) {
  const toast = useToast();
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [stage, setStage] = useState<Stage>('case');
  const [busy, setBusy] = useState(false);

  const [description, setDescription] = useState('');
  const [type, setType] = useState(`org.${slug(source.name)}.event`);
  const [department, setDepartment] = useState('support');
  const [kind, setKind] = useState<SignalType>('ticket.created');

  const [agentMode, setAgentMode] = useState<'existing' | 'custom'>('existing');
  const [agentId, setAgentId] = useState('');
  const [customName, setCustomName] = useState('');
  const [customJob, setCustomJob] = useState('');
  const [customRole, setCustomRole] = useState('');
  const [customNever, setCustomNever] = useState('Invent facts or promise anything your notes do not say.');
  const [gateMode, setGateMode] = useState<GateMode>('always');
  const [reads, setReads] = useState<SignalType[]>([]);
  const [week, setWeek] = useState(false);
  const [instructions, setInstructions] = useState('');

  const [withAction, setWithAction] = useState(false);
  const [opName, setOpName] = useState('email.reply');
  const [opDescription, setOpDescription] = useState('Send the approved answer back to the tool');
  const [expires, setExpires] = useState('72');

  useEffect(() => {
    let alive = true;
    api<OrgResponse>('/api/org')
      .then((next) => {
        if (!alive) return;
        setOrg(next);
        setError(null);
        const team = next.departments.flatMap((d) => d.agents);
        const all = [...team, ...next.catalogue];
        const suggested = STARTED_BY[kind]?.[0];
        const pick = all.find((a) => a.id === suggested) ?? team[0] ?? next.catalogue[0] ?? null;
        if (pick) setAgentId(pick.id);
        else setAgentMode('custom');
      })
      .catch((err) => {
        if (alive) setError(friendlyError(err));
      });
    return () => {
      alive = false;
    };
    // Only reload when retrying; the first suggestion is enough while the drawer is open.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [nonce]);

  const agents = useMemo<TeamAgent[]>(() => {
    if (!org) return [];
    return [
      ...org.departments.flatMap((d) => d.agents.map((a) => ({ ...a, department_name: d.name }))),
      ...org.catalogue,
    ];
  }, [org]);
  const selectedAgent = agents.find((a) => a.id === agentId);
  const dept = org?.departments.find((d) => d.id === department);
  const gateAction = dept?.gate_action ?? null;

  function changeDepartment(next: string) {
    setDepartment(next);
    const nextDept = org?.departments.find((d) => d.id === next);
    setKind(DEFAULT_KIND[next] ?? 'question.received');
    setGateMode(nextDept?.gate_action ? 'always' : 'advisory');
    setWeek(false);
  }

  useEffect(() => {
    if (agentMode === 'custom') return;
    if (!agentId && agents.length) setAgentId(agents[0]!.id);
  }, [agentMode, agentId, agents]);

  const caseValid =
    description.trim().length >= 2 &&
    /^[A-Za-z0-9._-]{3,100}$/.test(type.trim()) &&
    !SIGNAL_TYPES.includes(type.trim() as SignalType) &&
    Boolean(dept);
  const agentValid =
    agentMode === 'existing'
      ? Boolean(agentId)
      : customName.trim().length >= 2 && customJob.trim().length >= 3 && customRole.trim().length >= 10;
  const actionValid =
    !withAction ||
    (/^[a-z][a-z0-9_.]{0,39}$/.test(opName.trim()) &&
      opName.trim() !== 'none' &&
      opDescription.trim().length > 0 &&
      Number.isInteger(Number(expires)) &&
      Number(expires) >= 1 &&
      Number(expires) <= 720);

  async function create() {
    if (!caseValid || !agentValid || !actionValid) return;
    setBusy(true);
    try {
      const operation = withAction
        ? {
            name: opName.trim(),
            description: opDescription.trim(),
            expires_after_hours: Number(expires),
          }
        : undefined;
      await post(`/api/sources/${source.id}/cases`, {
        type: type.trim(),
        description: description.trim(),
        department,
        kind,
        ...(operation ? { operation } : {}),
      });
      let chosenId = agentId;
      if (agentMode === 'custom') {
        const created = await post<{ agent: Agent }>('/api/agents', {
          department_id: department,
          name: customName.trim(),
          job: customJob.trim(),
          role: customRole.trim(),
          never: customNever.trim(),
          gate_mode: gateMode,
          reads,
          week,
          instructions: instructions.trim(),
        });
        chosenId = created.agent.id;
      }
      const added = await post<{ agent: Agent }>(`/api/agents/${chosenId}/add`, {
        feed: 'event',
        source_id: source.id,
        type: type.trim(),
        operations: operation ? [operation.name] : [],
      });
      toast.success(
        added.agent.enabled
          ? `Case created. ${added.agent.name} is already on and will answer it.`
          : `Case created for ${added.agent.name}. It is switched off: open Organization to try it and switch it on.`,
      );
      onChanged();
      onClose();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const step = STAGES.findIndex((s) => s.id === stage);
  const agentLabel =
    agentMode === 'custom' ? customName.trim() || 'New custom agent' : (selectedAgent?.name ?? 'No agent chosen');

  return (
    <Drawer onClose={onClose} labelledBy="case-drawer-title">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <h2 id="case-drawer-title" className="drawer-title">
            Add a case
          </h2>
          <div className="drawer-sub">For {source.name}. Say what arrives and who handles it.</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>
      </div>

      <ol className="stages" aria-label="Steps">
        {STAGES.map((s, i) => (
          <li key={s.id} className={i < step ? 'done' : ''} aria-current={s.id === stage ? 'step' : undefined}>
            {i < step ? <Check size={12} aria-hidden="true" /> : <span>{i + 1}</span>} {s.label}
          </li>
        ))}
      </ol>

      {!org ? (
        <div className="drawer-body">
          {error ? (
            <PageError message={error} onRetry={() => setNonce((n) => n + 1)} />
          ) : (
            <PageLoading label="Loading agents…" />
          )}
        </div>
      ) : stage === 'case' ? (
        <>
          <div className="drawer-body">
            <div className="field">
              <label className="field-label" htmlFor="case-description">
                What arrives?
              </label>
              <input
                id="case-description"
                className="input"
                value={description}
                maxLength={200}
                placeholder="e.g. Contact form message"
                onChange={(e) => setDescription(e.target.value)}
              />
              <span className="field-hint">A short name the owner recognises in Connect and Runs.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="case-type">
                Event type
              </label>
              <input
                id="case-type"
                className="input mono"
                value={type}
                maxLength={100}
                spellCheck={false}
                autoCapitalize="off"
                onChange={(e) => setType(e.target.value)}
              />
              <span className="field-hint">
                The tool sends this as <code>type</code> in its CloudEvent. Use your own name, not a built-in signal
                type.
              </span>
            </div>
            <div className="form-row">
              <div className="field">
                <label className="field-label" htmlFor="case-department">
                  Department
                </label>
                <select
                  id="case-department"
                  className="select full"
                  value={department}
                  onChange={(e) => changeDepartment(e.target.value)}
                >
                  {org.departments.map((d) => (
                    <option key={d.id} value={d.id}>
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
              <div className="field">
                <label className="field-label" htmlFor="case-kind">
                  Counts as
                </label>
                <select
                  id="case-kind"
                  className="select full"
                  value={kind}
                  onChange={(e) => setKind(e.target.value as SignalType)}
                >
                  {SIGNAL_TYPES.map((t) => (
                    <option key={t} value={t}>
                      {eventTypeLabel(t)}
                    </option>
                  ))}
                </select>
                <span className="field-hint">{eventTypeDescription(kind)}</span>
              </div>
            </div>
            <div className="callout">
              Your tool sends cases to Headcount; Headcount never calls the tool. A case can also be created by a
              product manifest later, and this configuration stays.
            </div>
          </div>
          <div className="drawer-footer">
            <button type="button" className="btn btn-sm" onClick={onClose}>
              Cancel
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!caseValid}
              onClick={() => setStage('agent')}
            >
              Next <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : stage === 'agent' ? (
        <>
          <div className="drawer-body">
            <fieldset className="choices">
              <legend className="section-label">Who handles it?</legend>
              <div className={`choice ${agentMode === 'existing' ? 'active' : ''}`}>
                <label>
                  <input
                    type="radio"
                    name="case-agent-mode"
                    checked={agentMode === 'existing'}
                    onChange={() => setAgentMode('existing')}
                  />
                  <span>
                    <strong>An agent from my team or the catalogue</strong>
                    <span>Reuse a ready-made role. A new one is added switched off.</span>
                  </span>
                </label>
                {agentMode === 'existing' ? (
                  <div className="choice-more">
                    <select
                      className="select full"
                      aria-label="Agent for this case"
                      value={agentId}
                      onChange={(e) => setAgentId(e.target.value)}
                    >
                      <option value="">Choose an agent…</option>
                      {org.departments.map((d) => {
                        const mine = d.agents;
                        if (!mine.length) return null;
                        return (
                          <optgroup key={d.id} label={`${d.name} — on your team`}>
                            {mine.map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                                {a.custom ? ' (custom)' : ''}
                              </option>
                            ))}
                          </optgroup>
                        );
                      })}
                      {org.catalogue.length ? (
                        <optgroup label="Add from the catalogue (switched off)">
                          {org.catalogue.map((a) => (
                            <option key={a.id} value={a.id}>
                              {a.name}
                              {a.custom ? ' (custom)' : ''}
                            </option>
                          ))}
                        </optgroup>
                      ) : null}
                    </select>
                    {selectedAgent ? (
                      <p className="field-hint">
                        <strong>{selectedAgent.name}</strong> · {selectedAgent.job}
                        {selectedAgent.added ? '' : ' — added to your team switched off.'}
                      </p>
                    ) : null}
                  </div>
                ) : null}
              </div>
              <div className={`choice ${agentMode === 'custom' ? 'active' : ''}`}>
                <label>
                  <input
                    type="radio"
                    name="case-agent-mode"
                    checked={agentMode === 'custom'}
                    onChange={() => setAgentMode('custom')}
                  />
                  <span>
                    <strong>Create a custom agent</strong>
                    <span>Configure a role just for this case, without code.</span>
                  </span>
                </label>
                {agentMode === 'custom' ? (
                  <div className="choice-more">
                    <div className="form-row">
                      <div className="field">
                        <label className="field-label" htmlFor="case-agent-name">
                          Name
                        </label>
                        <input
                          id="case-agent-name"
                          className="input"
                          value={customName}
                          maxLength={60}
                          placeholder="e.g. Corrections clerk"
                          onChange={(e) => setCustomName(e.target.value)}
                        />
                      </div>
                      <div className="field">
                        <label className="field-label" htmlFor="case-agent-job">
                          One-line job
                        </label>
                        <input
                          id="case-agent-job"
                          className="input"
                          value={customJob}
                          maxLength={120}
                          placeholder="drafts replies to school corrections"
                          onChange={(e) => setCustomJob(e.target.value)}
                        />
                      </div>
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="case-agent-role">
                        Role
                      </label>
                      <textarea
                        id="case-agent-role"
                        className="textarea"
                        value={customRole}
                        maxLength={2000}
                        placeholder="Draft a reply to the school that sent corrections. Say what you received and what happens next. Do not claim the changes were applied."
                        onChange={(e) => setCustomRole(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="case-agent-never">
                        Never
                      </label>
                      <input
                        id="case-agent-never"
                        className="input"
                        value={customNever}
                        maxLength={1000}
                        onChange={(e) => setCustomNever(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label className="field-label" htmlFor="case-agent-gate">
                        When it needs your approval
                      </label>
                      <select
                        id="case-agent-gate"
                        className="select full"
                        value={gateAction ? gateMode : 'advisory'}
                        disabled={!gateAction}
                        onChange={(e) => setGateMode(e.target.value as GateMode)}
                      >
                        <option value="always">Every run waits for me</option>
                        {gateAction ? (
                          <option value="screened">When it asks, or its text mentions the approval subject</option>
                        ) : null}
                        <option value="advisory">When it asks, or a spot check picks it</option>
                      </select>
                      <span className="field-hint">
                        {gateAction
                          ? `Hard gates still apply: ${dept?.gate_description}`
                          : `${dept?.name} is read-only, so this agent only prepares work for you.`}
                      </span>
                    </div>
                    <div className="field">
                      <span className="field-label" id="case-agent-reads">
                        Recent signals it reads
                      </span>
                      <div className="pill-group" role="group" aria-labelledby="case-agent-reads">
                        {SIGNAL_TYPES.map((t) => {
                          const on = reads.includes(t);
                          return (
                            <button
                              key={t}
                              type="button"
                              className={`pill yellow ${on ? 'active' : ''}`}
                              aria-pressed={on}
                              onClick={() => setReads(on ? reads.filter((x) => x !== t) : [...reads, t])}
                            >
                              {on ? <Check size={11} /> : <Plus size={11} />} {eventTypeLabel(t)}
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
                    <div className="field">
                      <label className="field-label" htmlFor="case-agent-instructions">
                        Guidance (optional)
                      </label>
                      <textarea
                        id="case-agent-instructions"
                        className="textarea"
                        style={{ minHeight: 80 }}
                        value={instructions}
                        maxLength={6000}
                        placeholder="How should it sound? What must it never promise?"
                        onChange={(e) => setInstructions(e.target.value)}
                      />
                    </div>
                  </div>
                ) : null}
              </div>
            </fieldset>
            <div className="callout next-step">
              <span>New agents and custom agents stay off until you test them and switch them on in Organization.</span>
            </div>
          </div>
          <div className="drawer-footer">
            <button type="button" className="btn btn-sm" onClick={() => setStage('case')}>
              <ArrowLeft size={13} /> Back
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!agentValid}
              onClick={() => setStage('action')}
            >
              Next <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="drawer-body">
            <label className="check-label">
              <input type="checkbox" checked={withAction} onChange={(e) => setWithAction(e.target.checked)} />
              <span>
                <strong>Let this agent ask the tool to do something</strong>
                <span className="field-hint">
                  Headcount never carries it out. The tool fetches the approved action and executes it.
                </span>
              </span>
            </label>
            {withAction ? (
              <div className="choice-more" style={{ paddingLeft: 0, marginTop: 8 }}>
                <div className="form-row">
                  <div className="field">
                    <label className="field-label" htmlFor="case-op-name">
                      Action name
                    </label>
                    <input
                      id="case-op-name"
                      className="input mono"
                      value={opName}
                      maxLength={40}
                      spellCheck={false}
                      onChange={(e) => setOpName(e.target.value)}
                    />
                    <span className="field-hint">The tool must recognise this name, such as email.reply.</span>
                  </div>
                  <div className="field">
                    <label className="field-label" htmlFor="case-op-expires">
                      Expires after (hours)
                    </label>
                    <input
                      id="case-op-expires"
                      className="input"
                      type="number"
                      min={1}
                      max={720}
                      value={expires}
                      onChange={(e) => setExpires(e.target.value)}
                    />
                  </div>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="case-op-description">
                    What it does
                  </label>
                  <input
                    id="case-op-description"
                    className="input"
                    value={opDescription}
                    maxLength={300}
                    onChange={(e) => setOpDescription(e.target.value)}
                  />
                </div>
                <p className="field-hint">
                  The action carries one <code>text</code> field (up to 4,000 characters). Every action waits for your
                  approval, and approvals are fetched with <code>GET /api/connect/v1/decisions</code>.
                </p>
              </div>
            ) : null}

            <div className="callout">
              <strong>Review</strong>
              <div>
                Event: {description.trim() || '—'} <code>{type.trim()}</code>
              </div>
              <div>
                Starts <strong>{agentLabel}</strong> in <DeptChip id={department} name={dept?.name} />, counted as{' '}
                {eventTypeLabel(kind)}.
              </div>
              <div>Action: {withAction ? opName.trim() : 'None — it writes for you to read.'}</div>
              {agentMode === 'existing' && selectedAgent && !selectedAgent.added ? (
                <div>{selectedAgent.name} will be added to your team switched off.</div>
              ) : null}
            </div>
          </div>
          <div className="drawer-footer">
            <button type="button" className="btn btn-sm" onClick={() => setStage('agent')} disabled={busy}>
              <ArrowLeft size={13} /> Back
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              onClick={() => void create()}
              disabled={busy || !caseValid || !agentValid || !actionValid}
            >
              {busy ? <Spinner size={13} /> : <Check size={13} />} Create case
            </button>
          </div>
        </>
      )}
    </Drawer>
  );
}
