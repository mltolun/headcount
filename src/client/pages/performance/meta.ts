import type { TrustAction } from '@shared/types';

export const ACTION_META: Record<TrustAction, { label: string; tone: 'green' | 'red' | 'neutral' | 'yellow' }> = {
  loosen: { label: 'Raise', tone: 'green' },
  tighten: { label: 'Lower', tone: 'red' },
  hold: { label: 'Keep', tone: 'neutral' },
  observe: { label: 'Too early', tone: 'yellow' },
};
