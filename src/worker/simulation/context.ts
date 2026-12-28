import type { Agent, Department, RunTrigger } from '@shared/types';
import { resolveCurrency } from '@shared/money';
import type { SimulationResult } from './types';

export type Simulated = Omit<SimulationResult, 'tokens_in' | 'tokens_out' | 'cost_usd'>;

export interface SignalRow {
  id: string;
  type: string;
  subject: string | null;
  title: string;
  body: string;
  payload: string;
  created_at: string;
}

export type Ctx = {
  env: { DB: D1Database };
  agent: Agent;
  dept: Department;
  input: string;
  customInput: boolean;
  trigger: RunTrigger;
  seed: number;
  signals: SignalRow[];
  /** The signal that started this run, if any. */
  signal?: SignalRow;
  pick: <T>(arr: T[]) => T;
};

/** The demo company works in US dollars. */
export const money = (cents: number) =>
  `$${(cents / 100).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
export const usd = (n: number) => `$${n.toFixed(2)}`;

export function pickFrom<T>(arr: T[], seed: number): T {
  return arr[seed % arr.length]!;
}

/** The first amount written with a currency sign or code, so simulated work never converts or invents one. */
export function amountFrom(text: string): { cents: number; currency: string | null } | null {
  const match = /(?:[$€£]|\b(?:USD|EUR|GBP)\b)\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(?:[€£$]|(?:USD|EUR|GBP)\b)/.exec(text);
  if (!match) return null;
  const figure = (match[1] ?? match[2]!).replace(/[.,]+$/, '');
  const [, whole = figure, decimals = ''] = /^(.*)[.,](\d{1,2})$/.exec(figure) ?? [];
  const cents = Number(whole.replace(/[.,]/g, '')) * 100 + Number(decimals.padEnd(2, '0'));
  return { cents, currency: resolveCurrency(null, text) };
}
