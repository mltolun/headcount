import { useState, type FormEvent } from 'react';
import { Rocket, X } from 'lucide-react';
import type { ApiResponses } from '@shared/api';
import { TIMEZONES } from '@shared/catalog';
import type { SettingsResponse } from '@shared/types';
import { post } from '../../api';
import { Drawer, Spinner, useToast } from '../../components/ui';
import { friendlyError } from '../../utils';
import type { SettingsCardProps } from './form';

/** Names that came with the install or the demo, not from the owner. */
const PLACEHOLDERS = ['My Company', 'Fieldnote', 'Owner', 'Alex'];

export function StartDialog({
  payload,
  onSaved,
  onClose,
  onNavigate,
}: SettingsCardProps & { onClose: () => void; onNavigate: (path: string) => void }) {
  const toast = useToast();
  const s = payload.settings;
  const given = (value: string) => (PLACEHOLDERS.includes(value) ? '' : value);
  const browserZone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [orgName, setOrgName] = useState(given(s.org_name));
  const [ownerName, setOwnerName] = useState(given(s.owner_name));
  const [timezone, setTimezone] = useState(s.timezone === 'UTC' ? browserZone : s.timezone);
  const [understood, setUnderstood] = useState(false);
  const [busy, setBusy] = useState(false);
  const zones = [...new Set([timezone, s.timezone, ...TIMEZONES])];
  const ready = orgName.trim() && ownerName.trim() && understood;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!ready) return;
    setBusy(true);
    try {
      const res = await post<ApiResponses['POST /api/start']>('/api/start', {
        org_name: orgName,
        owner_name: ownerName,
        timezone,
      });
      onSaved(res as SettingsResponse);
      toast.success(`Ready. Removed ${res.removed_runs} simulated runs. Now connect your website.`);
      onClose();
      onNavigate('/settings#connect');
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer onClose={onClose} labelledBy="start-dialog-title">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <h2 id="start-dialog-title" className="drawer-title">
            Start for real
          </h2>
          <div className="drawer-sub">Replace the trial with your own company.</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close">
          <X size={17} />
        </button>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="drawer-body">
          <div className="field">
            <label className="field-label" htmlFor="start-org">
              Company name
            </label>
            <input
              id="start-org"
              className="input"
              value={orgName}
              maxLength={60}
              onChange={(e) => setOrgName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="start-owner">
              Your name
            </label>
            <input
              id="start-owner"
              className="input"
              value={ownerName}
              maxLength={40}
              onChange={(e) => setOwnerName(e.target.value)}
              required
            />
          </div>
          <div className="field">
            <label className="field-label" htmlFor="start-tz">
              Timezone
            </label>
            <select
              id="start-tz"
              className="select full"
              value={timezone}
              onChange={(e) => setTimezone(e.target.value)}
            >
              {zones.map((z) => (
                <option key={z} value={z}>
                  {z}
                </option>
              ))}
            </select>
          </div>
          <div className="callout" style={{ fontSize: 12.5, marginBottom: 12 }}>
            This deletes the demo data and all simulated work, including its approvals and ratings.{' '}
            <strong>Your team starts empty</strong>, and you add agents as you need them. It keeps your notes,
            instructions, connected tools, imported files, work from real models, and passcode.
            {s.provider === 'simulation'
              ? ' Scheduled runs are paused until you choose a model and turn them on in Settings.'
              : ''}
          </div>
          <label style={{ display: 'flex', gap: 8 }}>
            <input type="checkbox" checked={understood} onChange={(e) => setUnderstood(e.target.checked)} />I understand
            this cannot be undone
          </label>
        </div>

        <div className="drawer-footer">
          <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
            Cancel
          </button>
          <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !ready}>
            {busy ? <Spinner size={13} /> : <Rocket size={13} />} Start for real
          </button>
        </div>
      </form>
    </Drawer>
  );
}
