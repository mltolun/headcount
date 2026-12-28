import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Activity,
  CalendarClock,
  ChevronRight,
  Clock3,
  Play,
  Plus,
  Radio,
  RefreshCw,
  Send,
  Timer,
  Zap,
} from 'lucide-react';
import type { Agent, Department, OrgResponse, ScheduleResponse, SettingsResponse } from '@shared/types';
import { api, patch, post } from '../api';
import { Badge, DeptChip, EmptyState, PageError, PageLoading, Spinner, Switch, useToast } from '../components/ui';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { SIGNAL_SAMPLES, eventTypeDescription, eventTypeLabel } from '../labels';
import { deptColor, formatRelative, friendlyError, utcChip } from '../utils';

interface ScheduleProps {
  tick: number;
  onOpenAgent: (agent: Agent, dept: Department) => void;
  onChanged: () => void;
}

export function Schedule({ tick, onOpenAgent, onChanged }: ScheduleProps) {
  const toast = useToast();
  const [data, setData] = useState<ScheduleResponse | null>(null);
  const [org, setOrg] = useState<OrgResponse | null>(null);
  const [settings, setSettings] = useState<SettingsResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [ticking, setTicking] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [signaling, setSignaling] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  const [lastTick, setLastTick] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [s, o, st] = await Promise.all([
        api<ScheduleResponse>('/api/schedule'),
        api<OrgResponse>('/api/org'),
        api<SettingsResponse>('/api/settings'),
      ]);
      setData(s);
      setOrg(o);
      setSettings(st);
      setError(null);
    } catch (err) {
      setError(friendlyError(err));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load, tick, nonce]);

  const deptMap = useMemo(() => {
    const m = new Map<string, Department>();
    for (const d of org?.departments ?? []) {
      const { agents: _agents, ...dept } = d;
      m.set(d.id, dept);
    }
    return m;
  }, [org]);

  const agentMap = useMemo(() => {
    const m = new Map<string, Agent>();
    for (const d of org?.departments ?? []) for (const a of d.agents) m.set(a.id, a);
    return m;
  }, [org]);

  function openAgent(agentId: string, departmentId: string) {
    const agent = agentMap.get(agentId);
    const dept = deptMap.get(departmentId);
    if (agent && dept) onOpenAgent(agent, dept);
  }

  async function tickNow() {
    setTicking(true);
    try {
      const res = await post<{ skipped?: boolean; initialized: number; due: number; runIds: string[] }>(
        '/api/scheduler/tick',
      );
      if (res.skipped) toast.info('Schedules are paused, so nothing was started.');
      else if (res.due > 0) toast.success(`Started ${res.due} scheduled run${res.due > 1 ? 's' : ''}.`);
      else if (res.initialized > 0)
        toast.success(
          `Set the next time for ${res.initialized} agent${res.initialized > 1 ? 's' : ''}. Nothing was due yet.`,
        );
      else toast.info('Nothing is due right now.');
      setLastTick(new Date().toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' }));
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setTicking(false);
    }
  }

  async function toggleSchedules(next: boolean) {
    setToggling(true);
    try {
      const res = await patch<SettingsResponse>('/api/settings', { schedule_enabled: next });
      setSettings(res);
      toast.success(next ? 'Schedules are on.' : 'Schedules are paused. You can still run agents and send signals.');
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setToggling(false);
    }
  }

  async function sendSignal(type: SignalType) {
    setSignaling(type);
    try {
      const sample = SIGNAL_SAMPLES[type];
      const res = await post<{ signal_id: string; run_ids: string[] }>('/api/signals', {
        type,
        subject: sample.subject,
        title: sample.title,
        body: sample.body,
        source: 'console-sample',
      });
      if (res.run_ids.length) {
        toast.success(`Signal sent. ${res.run_ids.length} agent${res.run_ids.length > 1 ? 's' : ''} started.`);
      } else {
        toast.info('Signal saved, but no active agent uses it.');
      }
      await load();
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSignaling(null);
    }
  }

  if (loading && !data) return <PageLoading label="Loading schedule…" />;
  if (error && !data)
    return (
      <PageError
        message={error}
        onRetry={() => {
          setLoading(true);
          setNonce((n) => n + 1);
        }}
      />
    );
  if (!data) return null;

  const enabled = settings?.settings.schedule_enabled ?? true;
  const rulesByType = new Map<string, ScheduleResponse['event_rules']>();
  for (const rule of data.event_rules) {
    for (const ev of rule.event_types) {
      rulesByType.set(ev, [...(rulesByType.get(ev) ?? []), rule]);
    }
  }
  const activeSchedules = data.schedules.filter((s) => s.enabled).length;

  return (
    <div>
      <div className="page-head">
        <div className="page-head-main">
          <h1 className="page-title">Schedule</h1>
          <p className="page-sub">
            Agents start at set times, or when something happens, such as a new support ticket. Times are in UTC.
          </p>
        </div>
        <div className="head-actions">
          <button type="button" className="btn btn-primary" onClick={tickNow} disabled={ticking}>
            {ticking ? <Spinner size={15} /> : <Play size={15} />} Tick now
          </button>
        </div>
      </div>

      <div className="kpi-grid four">
        <div className={`kpi-card ${enabled ? '' : 'accent'}`}>
          <div className="kpi-top">
            <span className="kpi-label">Scheduler</span>
            <span className="kpi-icon">
              <Timer size={14} />
            </span>
          </div>
          <div className="kpi-value" style={{ fontSize: 28 }}>
            {enabled ? 'On' : 'Paused'}
          </div>
          <div className="kpi-sub" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <Switch
              checked={enabled}
              onChange={(v) => void toggleSchedules(v)}
              disabled={toggling}
              label="Schedules enabled"
            />
            {enabled ? 'Checks every minute' : 'Nothing starts on schedule'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Scheduled agents</span>
            <span className="kpi-icon">
              <CalendarClock size={14} />
            </span>
          </div>
          <div className="kpi-value">
            {activeSchedules}
            <small> / {data.schedules.length}</small>
          </div>
          <div className="kpi-sub">{data.schedules.length - activeSchedules} paused</div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Next run</span>
            <span className="kpi-icon">
              <Clock3 size={14} />
            </span>
          </div>
          <div className="kpi-value" style={{ fontSize: 28 }}>
            {data.upcoming[0] ? formatRelative(data.upcoming[0].next_run_at) : '—'}
          </div>
          <div className="kpi-sub">
            {data.upcoming[0]
              ? `${data.upcoming[0].agent_name}, ${utcChip(data.upcoming[0].next_run_at).time} UTC`
              : 'No active schedules'}
          </div>
        </div>
        <div className="kpi-card">
          <div className="kpi-top">
            <span className="kpi-label">Agents on signals</span>
            <span className="kpi-icon">
              <Radio size={14} />
            </span>
          </div>
          <div className="kpi-value">{data.event_rules.length}</div>
          <div className="kpi-sub">start when something happens</div>
        </div>
      </div>

      <div className="schedule-grid">
        <section className="card card-pad">
          <div className="card-head">
            <div>
              <h2 className="card-title">Upcoming runs</h2>
            </div>
            <Badge tone="neutral">
              <Clock3 size={11} /> UTC
            </Badge>
          </div>
          {data.upcoming.length === 0 ? (
            <EmptyState icon={<CalendarClock size={24} />} title="Nothing scheduled">
              Open an agent to give it a schedule.
            </EmptyState>
          ) : (
            <div className="next-list">
              {data.upcoming.map((u) => {
                const chip = utcChip(u.next_run_at);
                const c = deptColor(u.department_id);
                return (
                  <div className="next-item" key={`${u.agent_id}-${u.next_run_at}`}>
                    <div className="next-date" style={{ background: c.soft }}>
                      <strong>{chip.weekday}</strong>
                      <span>{chip.date}</span>
                    </div>
                    <div className="next-main">
                      <div className="next-agent">
                        <button
                          type="button"
                          className="card-link"
                          onClick={() => openAgent(u.agent_id, u.department_id)}
                        >
                          {u.agent_name}
                        </button>
                        <DeptChip id={u.department_id} name={u.department_name} />
                      </div>
                      <div className="next-job">{u.job}</div>
                    </div>
                    <div className="next-right">
                      <strong>{chip.time} UTC</strong>
                      <span>{formatRelative(u.next_run_at)}</span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <div className="settings-col">
          <section className="card side-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">How scheduling works</h2>
              </div>
              <span className="kpi-icon">
                <Zap size={14} />
              </span>
            </div>
            <ol className="steps">
              <li>
                <span className="step-num">1</span>
                <span>Every minute, Headcount looks for agents that are due.</span>
              </li>
              <li>
                <span className="step-num">2</span>
                <span>Each one gets a single run, even if it missed several times.</span>
              </li>
              <li>
                <span className="step-num">3</span>
                <span>The agent does its work and saves the result.</span>
              </li>
              <li>
                <span className="step-num">4</span>
                <span>If it needs approval, it waits for you on the Approvals page.</span>
              </li>
            </ol>
            <div className="note-card">
              <strong>Tick now</strong> does the every-minute check by hand. Use it when running Headcount locally,
              where schedules do not start by themselves.{lastTick ? ` Last used at ${lastTick}.` : ''}
            </div>
          </section>

          <section className="card side-card">
            <div className="card-head">
              <div>
                <h2 className="card-title">Try a signal</h2>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={() => {
                  void load();
                  onChanged();
                }}
                aria-label="Refresh schedule"
              >
                <RefreshCw size={14} />
              </button>
            </div>
            <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.45, marginBottom: 10 }}>
              A signal tells agents that something happened. Select one to send an example.
            </p>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 7 }}>
              {SIGNAL_TYPES.map((type) => {
                const listeners = rulesByType.get(type) ?? [];
                return (
                  <button
                    key={type}
                    type="button"
                    className="event-row"
                    onClick={() => sendSignal(type)}
                    disabled={signaling !== null}
                    title={eventTypeDescription(type)}
                  >
                    <span className="event-icon">
                      <Send size={14} />
                    </span>
                    <span className="event-body">
                      <span className="event-title" style={{ display: 'block' }}>
                        {eventTypeLabel(type)}
                      </span>
                      <span className="event-meta" style={{ display: 'flex' }}>
                        <span className="mono">{type}</span> ·{' '}
                        {listeners.length
                          ? `${listeners.length} agent${listeners.length === 1 ? '' : 's'}`
                          : 'no agents'}
                      </span>
                    </span>
                    {signaling === type ? <Spinner size={15} /> : <Plus size={15} />}
                  </button>
                );
              })}
            </div>
            <div className="note-card" style={{ marginTop: 12 }}>
              Your other tools can send signals too, with <span className="code-chip">POST /api/signals</span>. See{' '}
              <span className="code-chip">docs/configuration.md</span>.
            </div>
          </section>
        </div>
      </div>

      <div className="chart-grid" style={{ alignItems: 'start' }}>
        <section className="card table-card">
          <div className="card-head" style={{ padding: '16px 18px 0', marginBottom: 10 }}>
            <div>
              <h2 className="card-title">Scheduled agents</h2>
            </div>
          </div>
          {data.schedules.length === 0 ? (
            <EmptyState icon={<CalendarClock size={24} />} title="No scheduled agents">
              Open an agent to give it a schedule.
            </EmptyState>
          ) : (
            <div className="table-scroll">
              <table className="hc-table">
                <thead>
                  <tr>
                    <th>Agent</th>
                    <th>Runs</th>
                    <th>Cron</th>
                    <th>Next (UTC)</th>
                    <th>State</th>
                  </tr>
                </thead>
                <tbody>
                  {data.schedules.map((s) => (
                    <tr key={s.id} className="clickable" onClick={() => openAgent(s.id, String(s.department_id))}>
                      <td>
                        <button type="button" className="cell-main row-open">
                          {s.name}
                        </button>
                        <div className="cell-sub">{s.department_name}</div>
                      </td>
                      <td>
                        <div className="cell-main" style={{ fontWeight: 600 }}>
                          {s.schedule_label || s.human_schedule}
                        </div>
                      </td>
                      <td>
                        <span className="code-chip">{s.schedule_cron}</span>
                      </td>
                      <td style={{ whiteSpace: 'nowrap' }}>
                        {s.enabled && s.next_run_at_effective ? (
                          <>
                            <div>
                              {utcChip(s.next_run_at_effective).date}, {utcChip(s.next_run_at_effective).time}
                            </div>
                            <div className="cell-sub">{formatRelative(s.next_run_at_effective)}</div>
                          </>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td>{s.enabled ? <Badge tone="green">Active</Badge> : <Badge tone="neutral">Paused</Badge>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <div>
              <h2 className="card-title">Signals</h2>
            </div>
            <Badge tone="blue">
              <Activity size={11} /> {data.event_rules.length} agents
            </Badge>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {SIGNAL_TYPES.map((type) => {
              const listeners = rulesByType.get(type) ?? [];
              return (
                <div
                  key={type}
                  style={{
                    border: '1.5px solid var(--ink)',
                    borderRadius: 11,
                    padding: '10px 11px',
                    background: '#fff',
                  }}
                >
                  <div
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      justifyContent: 'space-between',
                      gap: 8,
                      flexWrap: 'wrap',
                    }}
                  >
                    <strong style={{ fontSize: 13.5 }}>{eventTypeLabel(type)}</strong>
                    <span className="code-chip">{type}</span>
                  </div>
                  <div className="muted" style={{ fontSize: 11.5, lineHeight: 1.4, margin: '4px 0 7px' }}>
                    {eventTypeDescription(type)}
                  </div>
                  {listeners.length === 0 ? (
                    <span className="muted" style={{ fontSize: 12 }}>
                      No active agent uses this signal.
                    </span>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {listeners.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          className="card-link"
                          style={{ justifyContent: 'space-between', width: '100%', textDecoration: 'none' }}
                          onClick={() => openAgent(l.id, String(l.department_id))}
                        >
                          <span>
                            {l.name}{' '}
                            <span className="muted" style={{ fontWeight: 500 }}>
                              · {l.department_name}
                            </span>
                          </span>
                          <ChevronRight size={13} />
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      </div>
    </div>
  );
}
