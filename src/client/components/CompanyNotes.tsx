import { useEffect, useState } from 'react';
import { MAX_COMPANY_NOTES_CHARS } from '@shared/catalog';
import type { SettingsResponse } from '@shared/types';
import { api, patch } from '../api';
import { NotesEditor } from './NotesEditor';

/** Facts every agent is given, whatever its department. */
export function CompanyNotes() {
  const [saved, setSaved] = useState<string | null>(null);

  useEffect(() => {
    let alive = true;
    api<SettingsResponse>('/api/settings')
      .then((data) => {
        if (alive) setSaved(data.settings.company_notes);
      })
      // Left hidden: an empty box here could overwrite notes that failed to load.
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  if (saved === null) return null;
  return (
    <div className="company-notes">
      <NotesEditor
        title="Company notes"
        label="Company notes"
        hint="Sent to the live model on every run of every agent, including those that write to customers. Do not paste secrets."
        placeholder="What you sell, who it is for, your prices, and how you like to sound."
        saved={saved}
        max={MAX_COMPANY_NOTES_CHARS}
        savedMessage="Company notes saved."
        onSave={async (notes) => {
          const next = await patch<SettingsResponse>('/api/settings', { company_notes: notes });
          setSaved(next.settings.company_notes);
        }}
      />
    </div>
  );
}
