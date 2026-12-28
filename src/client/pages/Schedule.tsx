import { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarClock, ChevronRight, Play, Send } from 'lucide-react';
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
  // Soonest first; paused agents, which have no next time, last.
  const nextAt = (s: ScheduleResponse['schedules'][number]) => (s.enabled && s.next_run_at_effective) || '9999';
  const schedules = [...data.schedules].sort((a, b) => nextAt(a).localeCompare(nextAt(b)));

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
          <button type="button" className="btn" onClick={tickNow} disabled={ticking}>
            {ticking ? <Spinner size={15} /> : <Play size={15} />} Start due agents now
          </button>
        </div>
      </div>

      <div className="scheduler-bar">
        <Switch
          checked={enabled}
          onChange={(v) => void toggleSchedules(v)}
          disabled={toggling}
          label="Schedules enabled"
        />
        <strong>{enabled ? 'Schedules are on' : 'Schedules are paused'}</strong>
        <span className="muted">
          {enabled ? 'Headcount checks every minute for agents that are due.' : 'Nothing starts on schedule.'}
        </span>
      </div>

      <div className="schedule-grid">
        <section className="card card-pad">
          <div className="card-head">
            <h2 className="card-title">Scheduled agents</h2>
          </div>
          {schedules.length === 0 ? (
            <EmptyState icon={<CalendarClock size={24} />} title="Nothing scheduled">
              Open an agent to give it a schedule.
            </EmptyState>
          ) : (
            <div className="next-list">
              {schedules.map((s) => {
                const at = s.enabled ? s.next_run_at_effective : null;
                const chip = at ? utcChip(at) : null;
                return (
                  <div className="next-item" key={s.id}>
                    <div className="next-date" style={{ background: deptColor(String(s.department_id)).soft }}>
                      <strong>{chip?.weekday ?? '—'}</strong>
                      <span>{chip?.date ?? 'Paused'}</span>
                    </div>
                    <div className="next-main">
                      <div className="next-agent">
                        <button
                          type="button"
                          className="card-link"
                          onClick={() => openAgent(s.id, String(s.department_id))}
                        >
                          {s.name}
                        </button>
                        <DeptChip id={String(s.department_id)} name={s.department_name} />
                        {s.enabled ? null : <Badge tone="neutral">Paused</Badge>}
                      </div>
                      <div className="next-job">{s.schedule_label || s.human_schedule}</div>
                    </div>
                    {at ? (
                      <div className="next-right">
                        <strong>{chip?.time} UTC</strong>
                        <span>{formatRelative(at)}</span>
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="card card-pad">
          <div className="card-head">
            <h2 className="card-title">Signals</h2>
          </div>
          <p className="muted" style={{ fontSize: 12.5, lineHeight: 1.45, marginBottom: 10 }}>
            A signal reports that something happened. Send an example to try one, or{' '}
            <a href="/connect">connect a tool</a>.
          </p>
          <ul className="signal-list">
            {SIGNAL_TYPES.map((type) => {
              const listeners = rulesByType.get(type) ?? [];
              return (
                <li key={type}>
                  <div className="signal-head">
                    <strong title={eventTypeDescription(type)}>{eventTypeLabel(type)}</strong>
                    <button
                      type="button"
                      className="btn btn-sm"
                      onClick={() => sendSignal(type)}
                      disabled={signaling !== null}
                      aria-label={`Send an example: ${eventTypeLabel(type)}`}
                    >
                      {signaling === type ? <Spinner size={13} /> : <Send size={13} />} Send example
                    </button>
                  </div>
                  {listeners.length === 0 ? (
                    <span className="muted">No active agent uses this signal.</span>
                  ) : (
                    <div className="signal-agents">
                      <span className="muted">Starts</span>
                      {listeners.map((l) => (
                        <button
                          key={l.id}
                          type="button"
                          className="card-link"
                          onClick={() => openAgent(l.id, String(l.department_id))}
                        >
                          {l.name} <ChevronRight size={12} />
                        </button>
                      ))}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      </div>
    </div>
  );
}
