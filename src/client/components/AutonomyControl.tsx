import { useEffect, useRef, useState } from 'react';
import type { Department } from '@shared/types';
import { patch } from '../api';
import { friendlyError } from '../utils';
import { Spinner, useToast } from './ui';

/**
 * The autonomy dial. Dragging updates the label instantly and persists ~0.6s
 * after the last change so a drag is a single request, not twenty.
 */
export function AutonomyControl({
  dept,
  onChanged,
  disabled = false,
  showGate = false,
}: {
  dept: Department;
  onChanged: () => void;
  disabled?: boolean;
  showGate?: boolean;
}) {
  const toast = useToast();
  const [value, setValue] = useState(dept.autonomy);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const timer = useRef<number | null>(null);

  useEffect(() => {
    setValue(dept.autonomy);
  }, [dept.id, dept.autonomy]);

  useEffect(() => {
    if (value === dept.autonomy) return;
    if (timer.current) window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      void (async () => {
        setSaving(true);
        setSaved(false);
        try {
          await patch(`/api/departments/${dept.id}`, { autonomy: value });
          setSaved(true);
          window.setTimeout(() => setSaved(false), 1800);
          onChanged();
        } catch (err) {
          toast.error(friendlyError(err));
          setValue(dept.autonomy);
        } finally {
          setSaving(false);
        }
      })();
    }, 600);
    return () => {
      if (timer.current) window.clearTimeout(timer.current);
    };
  }, [value, dept.autonomy, dept.id, onChanged, toast]);

  const off = 100 - value;
  const caption =
    value >= 100
      ? 'No spot checks.'
      : off === 100
        ? 'You check every run.'
        : `You spot-check about ${off}% of ordinary runs.`;

  const always =
    showGate && dept.gate_action
      ? ` Always needs approval: ${dept.approval_label.charAt(0).toLowerCase()}${dept.approval_label.slice(1)}.`
      : '';

  return (
    <div>
      <div className="dial-labels">
        <span>Check more</span>
        <span style={{ color: 'var(--ink)', fontWeight: 750 }}>
          Autonomy {value}%
          {saving ? (
            <span className="muted" style={{ marginLeft: 6, fontWeight: 500 }}>
              <Spinner size={10} /> saving
            </span>
          ) : null}
          {saved && !saving ? <span style={{ marginLeft: 6, color: 'var(--green)' }}>saved</span> : null}
        </span>
        <span>Check less</span>
      </div>
      <input
        className="range"
        type="range"
        min={0}
        max={100}
        step={5}
        value={value}
        disabled={disabled}
        style={{ ['--pct' as string]: `${value}%` }}
        onChange={(e) => setValue(Number(e.target.value))}
        aria-label={`${dept.name} autonomy`}
        aria-valuetext={`${value}% autonomy`}
      />
      <div className="dial-caption">
        {caption}
        {always} With a real model, work that read outside text is always checked.
      </div>
    </div>
  );
}
