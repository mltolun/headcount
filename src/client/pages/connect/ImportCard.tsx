import { useState, type ChangeEvent } from 'react';
import { Upload } from 'lucide-react';
import type { ApiResponses } from '@shared/api';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { IMPORT_BATCH, csvToItems, type ImportItem } from '@shared/csv';
import { post } from '../../api';
import { Spinner, useToast } from '../../components/ui';
import { eventTypeLabel } from '../../labels';
import { friendlyError } from '../../utils';

/** Small enough that a batch of long rows stays under the request size limit. */
const MAX_BATCH_CHARS = 40_000;

function batches(items: ImportItem[]): ImportItem[][] {
  const out: ImportItem[][] = [];
  let size = 0;
  for (const item of items) {
    const length = JSON.stringify(item).length;
    const last = out.at(-1);
    if (!last || last.length === IMPORT_BATCH || size + length > MAX_BATCH_CHARS) {
      out.push([item]);
      size = length;
    } else {
      last.push(item);
      size += length;
    }
  }
  return out;
}

export function ImportCard({ onChanged }: { onChanged: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<SignalType>('charge.created');
  const [items, setItems] = useState<ImportItem[]>([]);
  const [mask, setMask] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<string | null>(null);

  async function read(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setDone(null);
    try {
      setItems(csvToItems(await file.text()));
      setProblem(null);
    } catch (err) {
      setItems([]);
      setProblem(friendlyError(err));
    }
  }

  async function send() {
    setBusy(true);
    let imported = 0;
    let duplicates = 0;
    try {
      for (const batch of batches(items)) {
        const res = await post<ApiResponses['POST /api/signals/import']>('/api/signals/import', {
          type,
          mask,
          items: batch,
        });
        imported += res.imported;
        duplicates += res.duplicates;
      }
      setItems([]);
      setDone(`${imported} imported${duplicates ? `, ${duplicates} already there` : ''}.`);
      onChanged();
    } catch (err) {
      // Importing the same file again skips the rows that made it.
      toast.error(`${friendlyError(err)} ${imported} rows were imported before this.`);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card setting-card">
      <div className="setting-card-head">
        <div>
          <h2 className="card-title">Import a CSV file</h2>
          <p className="field-hint">For card charges, leads, or past tickets and questions. No agent starts.</p>
        </div>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="import-type">
          What the rows are
        </label>
        <select
          id="import-type"
          className="select full"
          value={type}
          onChange={(e) => setType(e.target.value as SignalType)}
        >
          {SIGNAL_TYPES.map((t) => (
            <option key={t} value={t}>
              {eventTypeLabel(t)}
            </option>
          ))}
        </select>
      </div>
      <div className="field">
        <label className="field-label" htmlFor="import-file">
          File
        </label>
        <input id="import-file" type="file" accept=".csv,.tsv,text/csv" onChange={read} />
        <span className="field-hint">
          The first row names the columns. One must be title, subject, description, merchant, company, or name. Amount,
          currency, and date are recognised.
        </span>
      </div>
      <label className="check-label">
        <input type="checkbox" checked={mask} onChange={(e) => setMask(e.target.checked)} />
        Hide emails, phone numbers, and card numbers
      </label>
      <div className="callout import-limit">
        Most agents read only the <strong>8 newest</strong> signals of the types their job needs. Weekly review reads up
        to 100. A large file does not give them a full history or totals.
      </div>

      {problem ? (
        <div className="callout error" role="alert">
          {problem}
        </div>
      ) : null}
      {done ? (
        <div className="callout success" role="status">
          {done}
        </div>
      ) : null}
      {items.length ? (
        <>
          <p className="field-hint">
            {items.length} rows. The newest {Math.min(3, items.length)}:
          </p>
          <ul className="import-preview">
            {items.slice(-3).map((item, i) => (
              <li key={i}>
                <strong>{item.title}</strong>
                {item.body ? <span>{item.body}</span> : null}
              </li>
            ))}
          </ul>
          <button type="button" className="btn btn-sm btn-primary" onClick={() => void send()} disabled={busy}>
            {busy ? <Spinner size={13} /> : <Upload size={13} />} Import {items.length} rows
          </button>
        </>
      ) : null}
    </section>
  );
}
