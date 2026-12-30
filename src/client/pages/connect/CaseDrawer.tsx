import { useEffect, useMemo, useState } from 'react';
import { ArrowLeft, ArrowRight, Check, X } from 'lucide-react';
import { blankCustomAgentDraft, validateCustomAgentDraft, type CustomAgentDraft } from '@shared/agent-config';
import { AGENT_TEMPLATES, getAgentTemplate } from '@shared/agent-templates';
import { STARTED_BY } from '@shared/agents';
import { CRON_PRESETS, SIGNAL_TYPES, TIMEZONES, type SignalType } from '@shared/catalog';
import type { Agent, CaseCreationResponse, OrgResponse } from '@shared/types';
import { api, post } from '../../api';
import { eventTypeDescription, eventTypeLabel } from '../../labels';
import { AgentConfigFields } from '../../components/AgentConfigFields';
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
const DEFAULT_SCHEDULE_ACTION: Record<string, { name: string; description: string }> = {
  content: { name: 'post.publish', description: 'Publish the approved post' },
  research: { name: 'digest.deliver', description: 'Deliver the approved report' },
  sales: { name: 'message.send', description: 'Send the approved message' },
  finance: { name: 'document.deliver', description: 'Deliver the approved document' },
  support: { name: 'message.send', description: 'Send the approved answer' },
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

function agentsForDepartment(org: OrgResponse, department: string): TeamAgent[] {
  const block = org.departments.find((d) => d.id === department);
  return [
    ...(block?.agents ?? []).map((a) => ({ ...a, department_name: block?.name })),
    ...org.catalogue.filter((a) => a.department_id === department),
  ];
}

function suggestedAgentId(org: OrgResponse, department: string, kind: SignalType): string {
  const choices = agentsForDepartment(org, department);
  return choices.find((a) => a.id === STARTED_BY[kind]?.[0])?.id ?? choices[0]?.id ?? '';
}

/** A new user can define an event and the agent that handles it without writing a manifest or code. */
export function CaseDrawer({ source, onClose, onChanged }: CaseDrawerProps) {
  const toast = useToast();
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [stage, setStage] = useState<Stage>('case');
  const [busy, setBusy] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  const [role, setRole] = useState<'event' | 'schedule'>('event');
  const [description, setDescription] = useState('');
  const [type, setType] = useState(`org.${slug(source.name)}.event`);
  const [department, setDepartment] = useState('support');
  const [kind, setKind] = useState<SignalType>('ticket.created');
  const [cron, setCron] = useState(CRON_PRESETS[2]!.cron);
  const [tz, setTz] = useState('UTC');
  const [recordType, setRecordType] = useState('');

  const [agentMode, setAgentMode] = useState<'existing' | 'custom'>('existing');
  const [agentId, setAgentId] = useState('');
  const [customDraft, setCustomDraft] = useState<CustomAgentDraft>(() => blankCustomAgentDraft('support'));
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
        const dept = next.departments.find((d) => d.id === department) ?? next.departments[0];
        setCustomDraft((current) => ({
          ...current,
          departmentId: department,
          gateMode: dept?.gate_action ? (current.gateMode === 'advisory' ? 'always' : current.gateMode) : 'advisory',
        }));
        const pick = suggestedAgentId(next, department, kind);
        if (pick) setAgentId(pick);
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

  const agents = useMemo<TeamAgent[]>(() => (org ? agentsForDepartment(org, department) : []), [org, department]);
  const selectedAgent = agents.find((a) => a.id === agentId);
  const dept = org?.departments.find((d) => d.id === department);

  function changeTrigger(next: 'event' | 'schedule') {
    setRole(next);
    setSaveError(null);
    if (next === 'schedule') {
      setWithAction(true);
      const action = DEFAULT_SCHEDULE_ACTION[department] ?? DEFAULT_SCHEDULE_ACTION.support!;
      setOpName(action.name);
      setOpDescription(action.description);
    }
  }

  function changeDepartment(next: string) {
    const nextKind = DEFAULT_KIND[next] ?? 'question.received';
    setDepartment(next);
    setKind(nextKind);
    if (role === 'schedule') {
      const action = DEFAULT_SCHEDULE_ACTION[next] ?? DEFAULT_SCHEDULE_ACTION.support!;
      setOpName(action.name);
      setOpDescription(action.description);
    }
    if (org) setAgentId(suggestedAgentId(org, next, nextKind));
    setSaveError(null);
    const nextDept = org?.departments.find((d) => d.id === next);
    setCustomDraft((current) => {
      const template = getAgentTemplate(current.templateId);
      return {
        ...current,
        departmentId: next,
        templateId: template && template.departmentId === next ? current.templateId : null,
        gateMode: nextDept?.gate_action ? (current.gateMode === 'advisory' ? 'always' : current.gateMode) : 'advisory',
        week: current.reads.length ? current.week : false,
      };
    });
  }

  function changeKind(next: SignalType) {
    setKind(next);
    if (org) setAgentId(suggestedAgentId(org, department, next));
    setSaveError(null);
  }

  useEffect(() => {
    if (agentMode === 'custom') return;
    if (!agents.some((a) => a.id === agentId) && agents.length) setAgentId(agents[0]!.id);
  }, [agentMode, agentId, agents]);

  const zones = [...new Set([tz, ...TIMEZONES])];
  const recordTypeValid = !recordType.trim() || /^[A-Za-z0-9_.-]{1,60}$/.test(recordType.trim());
  const scheduleValid =
    role === 'event' || (CRON_PRESETS.some((p) => p.cron === cron) && Boolean(tz) && recordTypeValid);
  const caseValid =
    description.trim().length >= 2 &&
    /^[A-Za-z0-9._-]{3,100}$/.test(type.trim()) &&
    !SIGNAL_TYPES.includes(type.trim() as SignalType) &&
    Boolean(dept) &&
    scheduleValid;
  const agentValid =
    agentMode === 'existing'
      ? Boolean(agentId)
      : validateCustomAgentDraft(customDraft, dept, getAgentTemplate(customDraft.templateId)).length === 0;
  const actionCore =
    /^[a-z][a-z0-9_.]{0,39}$/.test(opName.trim()) &&
    opName.trim() !== 'none' &&
    opDescription.trim().length > 0 &&
    Number.isInteger(Number(expires)) &&
    Number(expires) >= 1 &&
    Number(expires) <= 720;
  const actionValid = role === 'schedule' ? withAction && actionCore : !withAction || actionCore;

  async function create() {
    if (!caseValid || !agentValid || !actionValid) return;
    setBusy(true);
    setSaveError(null);
    try {
      const operation = withAction
        ? {
            name: opName.trim(),
            description: opDescription.trim(),
            expires_after_hours: Number(expires),
          }
        : undefined;
      const agent =
        agentMode === 'custom'
          ? {
              mode: 'custom' as const,
              config: {
                name: customDraft.name.trim(),
                job: customDraft.job.trim(),
                role: customDraft.role.trim(),
                never: customDraft.never.trim(),
                gate_mode: customDraft.gateMode,
                reads: customDraft.reads,
                week: customDraft.week,
                template_id: customDraft.templateId ?? undefined,
                instructions: instructions.trim(),
              },
            }
          : { mode: 'existing' as const, id: agentId };
      const created = await post<CaseCreationResponse>(`/api/sources/${source.id}/cases`, {
        type: type.trim(),
        description: description.trim(),
        department,
        kind,
        trigger: role,
        ...(role === 'schedule'
          ? {
              schedule_cron: cron,
              schedule_tz: tz,
              ...(recordType.trim() ? { record_type: recordType.trim() } : {}),
            }
          : {}),
        ...(operation ? { operation } : {}),
        agent,
      });
      const added = created.agent;
      toast.success(
        added?.enabled
          ? `Case created. ${added.name} is already on and will answer it.`
          : `Case created for ${added?.name ?? agentLabel}. It is switched off: open Organization to try it and switch it on.`,
      );
      onChanged();
      onClose();
    } catch (err) {
      setSaveError(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  const step = STAGES.findIndex((s) => s.id === stage);
  const agentLabel =
    agentMode === 'custom' ? customDraft.name.trim() || 'New custom agent' : (selectedAgent?.name ?? 'No agent chosen');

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
              <label className="field-label" htmlFor="case-trigger">
                When does it run?
              </label>
              <select
                id="case-trigger"
                className="select full"
                value={role}
                onChange={(e) => changeTrigger(e.target.value as 'event' | 'schedule')}
              >
                <option value="event">When the tool sends an event</option>
                <option value="schedule">On a schedule</option>
              </select>
              <span className="field-hint">
                {role === 'schedule'
                  ? 'Headcount starts this case. The tool does not send anything; it polls GET /api/connect/v1/decisions for the approved output.'
                  : 'Each time the tool sends a CloudEvent, Headcount starts an agent to handle it.'}
              </span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="case-description">
                {role === 'schedule' ? 'What does it produce?' : 'What arrives?'}
              </label>
              <input
                id="case-description"
                className="input"
                value={description}
                maxLength={200}
                placeholder={role === 'schedule' ? 'e.g. Weekly post draft' : 'e.g. Contact form message'}
                onChange={(e) => setDescription(e.target.value)}
              />
              <span className="field-hint">A short name the owner recognises in Connect and Runs.</span>
            </div>
            <div className="field">
              <label className="field-label" htmlFor="case-type">
                {role === 'schedule' ? 'Output type' : 'Event type'}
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
                {role === 'schedule' ? (
                  <>
                    Used in the decision’s <code>event_id</code>. The tool does not send it as an incoming event.
                  </>
                ) : (
                  <>
                    The tool sends this as <code>type</code> in its CloudEvent. Use your own name, not a built-in signal
                    type.
                  </>
                )}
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
              {role === 'event' ? (
                <div className="field">
                  <label className="field-label" htmlFor="case-kind">
                    Counts as
                  </label>
                  <select
                    id="case-kind"
                    className="select full"
                    value={kind}
                    onChange={(e) => changeKind(e.target.value as SignalType)}
                  >
                    {SIGNAL_TYPES.map((t) => (
                      <option key={t} value={t}>
                        {eventTypeLabel(t)}
                      </option>
                    ))}
                  </select>
                  <span className="field-hint">{eventTypeDescription(kind)}</span>
                </div>
              ) : null}
            </div>
            {role === 'schedule' ? (
              <div className="form-row">
                <div className="field">
                  <label className="field-label" htmlFor="case-schedule">
                    Schedule
                  </label>
                  <select
                    id="case-schedule"
                    className="select full"
                    value={cron}
                    onChange={(e) => setCron(e.target.value)}
                  >
                    {CRON_PRESETS.map((p) => (
                      <option key={p.cron} value={p.cron}>
                        {p.label}
                      </option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label className="field-label" htmlFor="case-tz">
                    Timezone
                  </label>
                  <select id="case-tz" className="select full" value={tz} onChange={(e) => setTz(e.target.value)}>
                    {zones.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
            ) : null}
            <div className="callout">
              {role === 'schedule'
                ? 'Headcount starts this case on its schedule and reads recent signals. The approved output waits for you, then the tool fetches it from GET /api/connect/v1/decisions. Headcount never calls the tool.'
                : 'Your tool sends cases to Headcount; Headcount never calls the tool. A case can also be created by a product manifest later, and this configuration stays.'}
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
                      {agents.some((a) => a.added) ? (
                        <optgroup label={`${dept?.name ?? 'This department'} — on your team`}>
                          {agents
                            .filter((a) => a.added)
                            .map((a) => (
                              <option key={a.id} value={a.id}>
                                {a.name}
                                {a.custom ? ' (custom)' : ''}
                              </option>
                            ))}
                        </optgroup>
                      ) : null}
                      {agents.some((a) => !a.added) ? (
                        <optgroup label="Add from the catalogue (switched off)">
                          {agents
                            .filter((a) => !a.added)
                            .map((a) => (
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
                    ) : (
                      <p className="field-hint">
                        No agent in {dept?.name ?? 'this department'} yet. Add one from the catalogue or create a custom
                        agent for this case.
                      </p>
                    )}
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
                    <AgentConfigFields
                      org={org}
                      draft={customDraft}
                      onChange={setCustomDraft}
                      idPrefix="case-agent"
                      showDepartment={false}
                      templates={AGENT_TEMPLATES.filter((template) => template.departmentId === department)}
                    />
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
                        placeholder={
                          getAgentTemplate(customDraft.templateId)?.guidancePlaceholder ??
                          'How should it sound? What must it never promise?'
                        }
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
            <button
              type="button"
              className="btn btn-sm"
              onClick={() => {
                setSaveError(null);
                setStage('case');
              }}
            >
              <ArrowLeft size={13} /> Back
            </button>
            <button
              type="button"
              className="btn btn-sm btn-primary"
              disabled={!agentValid}
              onClick={() => {
                setSaveError(null);
                setStage('action');
              }}
            >
              Next <ArrowRight size={13} />
            </button>
          </div>
        </>
      ) : (
        <>
          <div className="drawer-body">
            {saveError ? (
              <div className="callout error" role="alert">
                <strong>The case could not be added.</strong> {saveError}
                <div className="template-details-line">
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSaveError(null);
                      setStage('agent');
                    }}
                  >
                    Edit the agent
                  </button>{' '}
                  <button
                    type="button"
                    className="btn btn-sm"
                    onClick={() => {
                      setSaveError(null);
                      setStage('case');
                    }}
                  >
                    Edit the event
                  </button>
                </div>
              </div>
            ) : null}
            {role === 'schedule' ? (
              <p className="field-hint">
                A scheduled case delivers its work through this action. Every result waits for your approval, and the
                tool fetches it with <code>GET /api/connect/v1/decisions</code>.
              </p>
            ) : (
              <label className="check-label">
                <input type="checkbox" checked={withAction} onChange={(e) => setWithAction(e.target.checked)} />
                <span>
                  <strong>Let this agent ask the tool to do something</strong>
                  <span className="field-hint">
                    Headcount never carries it out. The tool fetches the approved action and executes it.
                  </span>
                </span>
              </label>
            )}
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
                {role === 'schedule' ? (
                  <div className="field">
                    <label className="field-label" htmlFor="case-record-type">
                      Record type (optional)
                    </label>
                    <input
                      id="case-record-type"
                      className="input mono"
                      value={recordType}
                      maxLength={60}
                      spellCheck={false}
                      placeholder={opName.split('.')[0] || 'output'}
                      onChange={(e) => setRecordType(e.target.value)}
                    />
                    <span className="field-hint">
                      Decisions use <code>{recordType.trim() || opName.split('.')[0] || 'output'}/&lt;window&gt;</code>{' '}
                      as their subject, such as <code>post/20261231T080000Z</code>.
                    </span>
                  </div>
                ) : null}
                <p className="field-hint">
                  The action carries one <code>text</code> field (up to 4,000 characters). Every action waits for your
                  approval, and approvals are fetched with <code>GET /api/connect/v1/decisions</code>.
                </p>
              </div>
            ) : null}

            <div className="callout">
              <strong>Review</strong>
              <div>
                {role === 'schedule' ? 'Output' : 'Event'}: {description.trim() || '—'} <code>{type.trim()}</code>
              </div>
              {role === 'schedule' ? (
                <div>
                  Runs on a schedule: {CRON_PRESETS.find((p) => p.cron === cron)?.label ?? cron} ({tz}).
                </div>
              ) : null}
              <div>
                Starts <strong>{agentLabel}</strong> in <DeptChip id={department} name={dept?.name} />
                {role === 'schedule' ? '' : `, counted as ${eventTypeLabel(kind)}`}.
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
