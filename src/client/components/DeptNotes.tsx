import { useEffect, useState } from 'react';
import { Save } from 'lucide-react';
import { MAX_NOTES_CHARS } from '@shared/catalog';
import type { Department } from '@shared/types';
import { patch } from '../api';
import { friendlyError } from '../utils';
import { Spinner, useToast } from './ui';

/** Facts the department's agents are given on every live run. */
export function DeptNotes({ dept, onChanged }: { dept: Department; onChanged: () => void }) {
  const toast = useToast();
  const [notes, setNotes] = useState(dept.notes);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNotes(dept.notes);
  }, [dept.notes]);

  async function save() {
    setSaving(true);
    try {
      await patch(`/api/departments/${dept.id}`, { notes });
      toast.success(`${dept.name} notes saved.`);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details style={{ margin: '12px 0' }}>
      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 650 }}>
        Reference notes{dept.notes ? '' : ' (none yet)'}
      </summary>
      <div className="field" style={{ margin: '8px 0 0' }}>
        <textarea
          className="textarea"
          style={{ minHeight: 120 }}
          value={notes}
          maxLength={MAX_NOTES_CHARS}
          onChange={(e) => setNotes(e.target.value)}
          aria-label={`${dept.name} reference notes`}
          placeholder="Facts these agents should use, such as help articles, your writing style, or a price list."
        />
        <span className="field-hint">Sent to the live model on every run in {dept.name}. Do not paste secrets.</span>
      </div>
      <button
        type="button"
        className="btn btn-sm"
        style={{ marginTop: 8 }}
        onClick={save}
        disabled={saving || notes.trim() === dept.notes}
      >
        {saving ? <Spinner size={13} /> : <Save size={13} />} Save notes
      </button>
    </details>
  );
}
