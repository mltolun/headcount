import { MAX_NOTES_CHARS } from '@shared/catalog';
import type { Department } from '@shared/types';
import { patch } from '../api';
import { NotesEditor } from './NotesEditor';

/** Facts the department's agents are given on every live run. */
export function DeptNotes({ dept, onChanged }: { dept: Department; onChanged: () => void | Promise<void> }) {
  return (
    <NotesEditor
      title="Reference notes"
      label={`${dept.name} reference notes`}
      hint={`Sent to the live model on every run in ${dept.name}. Do not paste secrets.`}
      placeholder="Facts these agents should use, such as help articles, your writing style, or a price list."
      saved={dept.notes}
      max={MAX_NOTES_CHARS}
      savedMessage={`${dept.name} notes saved.`}
      onSave={async (notes) => {
        await patch(`/api/departments/${dept.id}`, { notes });
        await onChanged();
      }}
    />
  );
}
