import { useState, type FormEvent } from 'react';
import { Radio, Send, Wand2, X } from 'lucide-react';
import { SIGNAL_TYPES, type SignalType } from '@shared/catalog';
import { post } from '../api';
import { SIGNAL_SAMPLES, eventTypeDescription, eventTypeLabel } from '../labels';
import { friendlyError } from '../utils';
import { Drawer, Spinner, useToast } from './ui';

export function SignalsDialog({ onClose, onSent }: { onClose: () => void; onSent: () => void }) {
  const toast = useToast();
  const [type, setType] = useState<SignalType>('ticket.created');
  const [subject, setSubject] = useState(SIGNAL_SAMPLES['ticket.created'].subject);
  const [title, setTitle] = useState(SIGNAL_SAMPLES['ticket.created'].title);
  const [body, setBody] = useState(SIGNAL_SAMPLES['ticket.created'].body);
  const [busy, setBusy] = useState(false);

  function pickType(next: SignalType) {
    setType(next);
    const sample = SIGNAL_SAMPLES[next];
    setSubject(sample.subject);
    setTitle(sample.title);
    setBody(sample.body);
  }

  function fillSample() {
    const sample = SIGNAL_SAMPLES[type];
    setSubject(sample.subject);
    setTitle(sample.title);
    setBody(sample.body);
  }

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!title.trim()) {
      toast.error('Add a title first.');
      return;
    }
    setBusy(true);
    try {
      const res = await post<{ signal_id: string; run_ids: string[] }>('/api/signals', {
        type,
        subject: subject.trim() || null,
        title: title.trim(),
        body: body.trim(),
        source: 'console',
      });
      if (res.run_ids.length) {
        toast.success(`Signal sent. ${res.run_ids.length} agent${res.run_ids.length > 1 ? 's' : ''} started.`);
      } else {
        toast.info('Signal saved, but no active agent uses it.');
      }
      onSent();
      onClose();
    } catch (err) {
      toast.error(friendlyError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Drawer onClose={onClose} labelledBy="signal-dialog-title">
      <div className="drawer-head">
        <div className="drawer-head-main">
          <div className="drawer-eyebrow">
            <span className="badge badge-blue">
              <Radio size={11} /> Signal
            </span>
          </div>
          <h2 id="signal-dialog-title" className="drawer-title">
            Send a signal
          </h2>
          <div className="drawer-sub">Tell agents that something happened. They start working straight away.</div>
        </div>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close signal dialog">
          <X size={17} />
        </button>
      </div>

      <form onSubmit={submit} style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
        <div className="drawer-body">
          <div className="field">
            <label className="field-label" htmlFor="signal-type">
              Signal type
            </label>
            <select
              id="signal-type"
              className="select full"
              value={type}
              onChange={(e) => pickType(e.target.value as SignalType)}
            >
              {SIGNAL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {eventTypeLabel(t)}
                </option>
              ))}
            </select>
            <span className="field-hint">{eventTypeDescription(type)}</span>
          </div>

          <div className="field">
            <label className="field-label" htmlFor="signal-subject">
              Who or what it is about (optional)
            </label>
            <input
              id="signal-subject"
              className="input"
              value={subject}
              maxLength={160}
              onChange={(e) => setSubject(e.target.value)}
              placeholder="Customer name, company, or system"
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="signal-title">
              Title
            </label>
            <input
              id="signal-title"
              className="input"
              value={title}
              maxLength={240}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="What happened, in one line"
              required
            />
          </div>

          <div className="field">
            <label className="field-label" htmlFor="signal-body">
              Details
            </label>
            <textarea
              id="signal-body"
              className="textarea"
              style={{ minHeight: 128 }}
              value={body}
              maxLength={4000}
              onChange={(e) => setBody(e.target.value)}
              placeholder="Anything the agent should know"
            />
          </div>

          <div className="callout" style={{ fontSize: 12.5 }}>
            Refunds, posts, offers, and money still wait for your approval.
          </div>
        </div>

        <div className="drawer-footer">
          <button type="button" className="btn btn-sm btn-ghost" onClick={fillSample} disabled={busy}>
            <Wand2 size={13} /> Use example
          </button>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn btn-sm" onClick={onClose} disabled={busy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-sm btn-primary" disabled={busy || !title.trim()}>
              {busy ? <Spinner size={13} /> : <Send size={13} />} Send signal
            </button>
          </div>
        </div>
      </form>
    </Drawer>
  );
}
