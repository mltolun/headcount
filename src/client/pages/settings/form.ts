import { useEffect, useState } from 'react';
import type { SettingsResponse } from '@shared/types';
import { patch } from '../../api';
import { useToast } from '../../components/ui';
import { friendlyError } from '../../utils';

export interface SettingsCardProps {
  payload: SettingsResponse;
  onSaved: (next: SettingsResponse) => void;
}

/** An empty field is not zero; NaN is sent as null and rejected by the API. */
export const numeric = (value: string) => (value.trim() === '' ? NaN : Number(value));

/** Form fields that reset when the saved values change, so saving one card keeps the edits in another. */
export function useForm<T extends Record<string, unknown>>(saved: T) {
  const [form, setForm] = useState(saved);
  const key = JSON.stringify(saved);
  useEffect(() => {
    setForm(JSON.parse(key) as T);
  }, [key]);
  const set = (change: Partial<T>) => setForm((prev) => ({ ...prev, ...change }));
  return [form, set] as const;
}

export function useSave(onSaved: (next: SettingsResponse) => void) {
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  async function save(changes: Record<string, unknown>, message: string): Promise<boolean> {
    setSaving(true);
    try {
      onSaved(await patch<SettingsResponse>('/api/settings', changes));
      toast.success(message);
      return true;
    } catch (err) {
      toast.error(friendlyError(err));
      return false;
    } finally {
      setSaving(false);
    }
  }
  return { saving, save };
}
