import { Settings as SettingsIcon } from 'lucide-react';
import { explainFailure } from '@shared/failures';

export function FailureNotice({
  error,
  title = 'This run failed.',
  retryNote = 'Fixes do not retry this run automatically. After fixing it, press Run again.',
}: {
  error: string | null | undefined;
  title?: string | null;
  /** How this screen starts a fresh attempt, or null when there is no retry control here. */
  retryNote?: string | null;
}) {
  const help = explainFailure(error);
  if (!help) return null;
  return (
    <div className="callout error">
      {title ? <strong>{title}</strong> : null} {title ? ' ' : null}
      {help.summary}
      {help.fix ? <div style={{ marginTop: 6 }}>{help.fix}</div> : null}
      {help.settings || retryNote ? (
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap', marginTop: 10 }}>
          {help.settings ? (
            <a className="btn btn-sm" href="/settings">
              <SettingsIcon size={13} /> Open Settings
            </a>
          ) : null}
          {retryNote ? (
            <span className="muted" style={{ fontSize: 12 }}>
              {retryNote}
            </span>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
