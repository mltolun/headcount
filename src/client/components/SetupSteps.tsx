import { ArrowRight, Check, Minus } from 'lucide-react';
import type { ConnectResponse } from '@shared/types';

const STEPS: { key: keyof ConnectResponse['checklist']; label: string; detail: string; path: string; go: string }[] = [
  {
    key: 'facts',
    label: 'Give the agents your facts',
    detail: 'Company notes, or your refund policy and help articles in the Support notes.',
    path: '/organization',
    go: 'Add notes',
  },
  {
    key: 'live_model',
    label: 'Choose a live model',
    detail: 'Simulated work ignores your facts.',
    path: '/settings',
    go: 'Open settings',
  },
  {
    key: 'source',
    label: 'Connect an app',
    detail: 'Make a token for your website or app.',
    path: '/settings#connect',
    go: 'Connect',
  },
  {
    key: 'agent',
    label: 'Add your first agent',
    detail: 'Pick one that has work from the tool you connected.',
    path: '/organization',
    go: 'Add an agent',
  },
  {
    key: 'first_event',
    label: 'Receive the first event',
    detail: 'Send a CloudEvent from your app, or import a CSV file.',
    path: '/settings#connect',
    go: 'Open',
  },
  {
    key: 'approve_all',
    label: 'Keep approval on for customer messages',
    detail: 'So nothing written from outside text goes unread.',
    path: '/settings',
    go: 'Open settings',
  },
];

export const stepsDone = (checklist: ConnectResponse['checklist']) => STEPS.filter((s) => checklist[s.key]).length;
export const STEP_COUNT = STEPS.length;
export const nextStep = (checklist: ConnectResponse['checklist']) => STEPS.find((s) => !checklist[s.key]);

export function SetupSteps({
  checklist,
  onNavigate,
}: {
  checklist: ConnectResponse['checklist'];
  onNavigate: (path: string) => void;
}) {
  return (
    <ul className="setup-steps">
      {STEPS.map((step) => {
        const done = checklist[step.key];
        return (
          <li key={step.key} className="check-row">
            <span className={`check-icon ${done ? 'ok' : ''}`}>{done ? <Check size={13} /> : <Minus size={13} />}</span>
            <span className="check-body">
              <strong>
                {step.label}
                <span className="sr-only">{done ? ' (done)' : ' (to do)'}</span>
              </strong>
              <span>{step.detail}</span>
            </span>
            {done ? null : (
              <button type="button" className="card-link" onClick={() => onNavigate(step.path)}>
                {step.go} <ArrowRight size={13} />
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
