import { useState } from 'react';
import { Check, Clock3, Sparkles, Star, X } from 'lucide-react';
import type { Agent, AgentImprovement } from '@shared/types';
import { post } from '../api';
import { formatRelative, friendlyError, verdictLabel } from '../utils';
import { Badge, Spinner, useToast } from './ui';

function feedbackBadge(item: AgentImprovement['feedback'][number]) {
  if (item.score) return `${item.score}/5`;
  return item.verdict ? verdictLabel(item.verdict) : 'Feedback';
}

export function ImprovementCard({
  improvement,
  onChanged,
  onApplied,
}: {
  improvement: AgentImprovement;
  onChanged: () => void;
  onApplied?: (agent: Agent) => void;
}) {
  const toast = useToast();
  const [busy, setBusy] = useState<'apply' | 'dismiss' | null>(null);
  const proposed = improvement.proposed_instructions || '';
  const count = improvement.feedback_count || improvement.feedback.length;

  async function apply() {
    setBusy('apply');
    try {
      const res = await post<{ improvement: AgentImprovement; agent: Agent }>(
        `/api/improvements/${improvement.id}/apply`,
      );
      toast.success(`${res.agent.name}'s guidance updated. Future runs use it.`);
      onApplied?.(res.agent);
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  async function dismiss() {
    setBusy('dismiss');
    try {
      await post(`/api/improvements/${improvement.id}/dismiss`);
      toast.success('Suggestion dismissed. Its feedback will not be reviewed again.');
      onChanged();
    } catch (err) {
      toast.error(friendlyError(err));
      onChanged();
    } finally {
      setBusy(null);
    }
  }

  return (
    <article className="improvement-card">
      <div className="improvement-head">
        <div>
          <div className="card-kicker">Feedback suggestion</div>
          <h3 className="improvement-title">
            {improvement.agent_name || 'Agent'}
            {improvement.department_name ? (
              <span className="muted improvement-dept"> · {improvement.department_name}</span>
            ) : null}
          </h3>
        </div>
        <Badge tone="yellow">
          <Sparkles size={11} aria-hidden="true" /> Ready to review
        </Badge>
      </div>

      <p className="improvement-summary">{improvement.summary || 'Suggested guidance update.'}</p>

      <details className="improvement-feedback">
        <summary>
          Based on {count} feedback item{count === 1 ? '' : 's'}
          {improvement.last_feedback_at ? ` · newest ${formatRelative(improvement.last_feedback_at)}` : ''}
        </summary>
        <ul>
          {improvement.feedback.map((item) => (
            <li key={item.id}>
              <div className="improvement-feedback-meta">
                <Badge tone={item.verdict === 'good' ? 'green' : item.verdict === 'bad' ? 'red' : 'yellow'}>
                  <Star size={10} aria-hidden="true" /> {feedbackBadge(item)}
                </Badge>
                <span className="muted">
                  {item.source === 'decision' ? 'Approval note' : 'Your rating'} · {formatRelative(item.created_at)}
                </span>
              </div>
              {item.note ? <p>“{item.note}”</p> : <p className="muted">No note was left.</p>}
              {item.run_summary ? <div className="improvement-run">Work: {item.run_summary}</div> : null}
            </li>
          ))}
        </ul>
      </details>

      <div className="improvement-compare">
        <div>
          <span className="improvement-label">
            <Clock3 size={11} aria-hidden="true" /> Current guidance
          </span>
          <pre>{improvement.previous_instructions || '(empty)'}</pre>
        </div>
        <div>
          <span className="improvement-label">
            <Sparkles size={11} aria-hidden="true" /> Suggested guidance
          </span>
          <pre>{proposed || '(empty)'}</pre>
        </div>
      </div>

      <div className="improvement-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => void apply()} disabled={busy !== null}>
          {busy === 'apply' ? <Spinner size={13} /> : <Check size={13} />} Apply to guidance
        </button>
        <button type="button" className="btn btn-sm" onClick={() => void dismiss()} disabled={busy !== null}>
          {busy === 'dismiss' ? <Spinner size={13} /> : <X size={13} />} Dismiss
        </button>
        <span className="muted improvement-hint">Changes future runs only. Past work stays as it is.</span>
      </div>
    </article>
  );
}
