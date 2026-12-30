import { useState } from 'react';
import { Save, Timer } from 'lucide-react';
import { TIMEZONES } from '@shared/catalog';
import type { Settings } from '@shared/types';
import { post } from '../../api';
import { Badge, Spinner, Switch, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';
import { numeric, useForm, useSave, type SettingsCardProps } from './form';

const fromSettings = (s: Settings) => ({
  orgName: s.org_name,
  ownerName: s.owner_name,
  timezone: s.timezone,
  scheduleEnabled: s.schedule_enabled,
  retention: String(s.retention_days),
  maxAmount: String(s.max_amount),
});

export function WorkspaceCard({ payload, onSaved }: SettingsCardProps) {
  const s = payload.settings;
  const [form, set] = useForm(fromSettings(s));
  const { orgName, ownerName, timezone, scheduleEnabled, retention, maxAmount } = form;
  const { saving, save: send } = useSave(onSaved);
  const toast = useToast();
  const [signingOut, setSigningOut] = useState(false);
  const zones = TIMEZONES.includes(s.timezone) ? TIMEZONES : [s.timezone, ...TIMEZONES];
  const dirty =
    orgName.trim() !== s.org_name ||
    ownerName.trim() !== s.owner_name ||
    timezone !== s.timezone ||
    scheduleEnabled !== s.schedule_enabled ||
    numeric(retention) !== s.retention_days ||
    numeric(maxAmount) !== s.max_amount;

  const save = () =>
    send(
      {
        org_name: orgName,
        owner_name: ownerName,
        timezone,
        schedule_enabled: scheduleEnabled,
        retention_days: numeric(retention),
        max_amount: numeric(maxAmount),
      },
      'Workspace saved.',
    );

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">Workspace</h2>
        </div>
        <Badge tone={s.schedule_enabled ? 'green' : 'neutral'}>
          <Timer size={11} /> Scheduler {s.schedule_enabled ? 'on' : 'paused'}
        </Badge>
      </div>
      <div className="form-row">
        <div className="field">
          <label className="field-label" htmlFor="set-org">
            Company name
          </label>
          <input
            id="set-org"
            className="input"
            value={orgName}
            maxLength={60}
            onChange={(e) => set({ orgName: e.target.value })}
          />
        </div>
        <div className="field">
          <label className="field-label" htmlFor="set-owner">
            Your name
          </label>
          <input
            id="set-owner"
            className="input"
            value={ownerName}
            maxLength={40}
            onChange={(e) => set({ ownerName: e.target.value })}
          />
        </div>
      </div>
      <div className="form-row">
        <div className="field">
          <label className="field-label" htmlFor="set-tz">
            Workspace timezone
          </label>
          <select
            id="set-tz"
            className="select full"
            value={timezone}
            onChange={(e) => set({ timezone: e.target.value })}
          >
            {zones.map((z) => (
              <option key={z} value={z}>
                {z}
              </option>
            ))}
          </select>
          <span className="field-hint">Agents using this timezone change with it. Others keep their own.</span>
        </div>
        <div className="field">
          <span className="field-label">Scheduled runs</span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, paddingTop: 4 }}>
            <Switch
              checked={scheduleEnabled}
              onChange={(scheduleEnabled) => set({ scheduleEnabled })}
              label="Scheduled runs enabled"
            />
            <span style={{ fontSize: 13 }}>{scheduleEnabled ? 'On' : 'Paused'}</span>
          </div>
          <span className="field-hint">You can still run agents by hand while this is paused.</span>
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="set-retention">
          Delete finished work after (days)
        </label>
        <input
          id="set-retention"
          className="input"
          type="number"
          min={0}
          max={3650}
          value={retention}
          onChange={(e) => set({ retention: e.target.value })}
        />
        <span className="field-hint">
          0 keeps everything; otherwise at least 35. Also deletes old signals and activity.
        </span>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="set-max-amount">
          Largest amount an agent may request
        </label>
        <input
          id="set-max-amount"
          className="input"
          type="number"
          min={0}
          step={1}
          value={maxAmount}
          onChange={(e) => set({ maxAmount: e.target.value })}
        />
        <span className="field-hint">
          In whole currency units, such as dollars or euros. A larger figure is left off the request for you to check.
        </span>
      </div>
      <div className="settings-actions">
        <button type="button" className="btn btn-primary" onClick={save} disabled={!dirty || saving}>
          {saving ? <Spinner size={14} /> : <Save size={14} />} Save workspace
        </button>
        {dirty ? (
          <span className="muted" style={{ fontSize: 12 }}>
            Unsaved changes
          </span>
        ) : null}
      </div>
      <div className="settings-actions" style={{ marginTop: 10 }}>
        <button
          type="button"
          className="btn"
          disabled={signingOut}
          onClick={async () => {
            if (!window.confirm('Sign out every browser and device? You will need the passcode again.')) return;
            setSigningOut(true);
            try {
              await post('/api/auth/logout-all');
              window.location.assign('/');
            } catch (err) {
              toast.error(friendlyError(err));
              setSigningOut(false);
            }
          }}
        >
          {signingOut ? <Spinner size={14} /> : null} Sign out everywhere
        </button>
      </div>
    </section>
  );
}
