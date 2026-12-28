import { useEffect, useState, type ChangeEvent } from 'react';
import { FileUp, Save } from 'lucide-react';
import { friendlyError } from '../utils';
import { Spinner, useToast } from './ui';

interface NotesEditorProps {
  title: string;
  label: string;
  hint: string;
  placeholder: string;
  saved: string;
  max: number;
  savedMessage: string;
  onSave: (notes: string) => Promise<void>;
}

/** A collapsible text box for facts, filled by typing or from text files. */
export function NotesEditor(props: NotesEditorProps) {
  const { title, label, hint, placeholder, saved, max, savedMessage, onSave } = props;
  const toast = useToast();
  const [notes, setNotes] = useState(saved);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    setNotes(saved);
  }, [saved]);

  async function addFiles(e: ChangeEvent<HTMLInputElement>) {
    const input = e.target;
    let next = notes.trim();
    for (const file of Array.from(input.files ?? [])) {
      const text = (await file.text()).trim();
      // A NUL byte means a PDF, spreadsheet, or other file that is not plain text.
      if (!text || text.includes('\0')) {
        toast.error(`${file.name} has no plain text to add.`);
        continue;
      }
      const joined = next ? `${next}\n\n${text}` : text;
      if (joined.length > max)
        toast.error(`${file.name} does not fit. These notes hold ${max.toLocaleString('en-US')} characters.`);
      else next = joined;
    }
    setNotes(next);
    input.value = '';
  }

  async function save() {
    setSaving(true);
    try {
      await onSave(notes);
      toast.success(savedMessage);
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setSaving(false);
    }
  }

  return (
    <details style={{ margin: '12px 0' }}>
      <summary style={{ cursor: 'pointer', fontSize: 13, fontWeight: 650 }}>
        {title}
        {saved ? '' : ' (none yet)'}
      </summary>
      <div className="field" style={{ margin: '8px 0 0' }}>
        <textarea
          className="textarea"
          style={{ minHeight: 120 }}
          value={notes}
          maxLength={max}
          onChange={(e) => setNotes(e.target.value)}
          aria-label={label}
          placeholder={placeholder}
        />
        <span className="field-hint">
          {hint} {notes.length.toLocaleString('en-US')} of {max.toLocaleString('en-US')} characters.
        </span>
      </div>
      <div className="notes-actions">
        <button type="button" className="btn btn-sm" onClick={save} disabled={saving || notes.trim() === saved}>
          {saving ? <Spinner size={13} /> : <Save size={13} />} Save notes
        </button>
        <label className="btn btn-sm btn-ghost file-btn">
          <FileUp size={13} /> Add a text file
          <input type="file" accept=".txt,.md,.csv,text/plain,text/markdown,text/csv" multiple onChange={addFiles} />
        </label>
      </div>
    </details>
  );
}
