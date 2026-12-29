import type { Agent, Department, Run } from '@shared/types';
import { hashString } from '../lib';
import type { Ctx, SignalRow, Simulated } from './context';
import { replySim } from './support';
import { ideaSim, draftSim } from './content';
import { firstTouchSim } from './sales';
import { briefSim } from './research';
import { invoicesSim, chargesSim } from './finance';
import type { SimulationResult } from './types';

export type { DraftArtifact, SimulationResult } from './types';

async function loadSignals(env: { DB: D1Database }): Promise<SignalRow[]> {
  try {
    const { results } = await env.DB.prepare(
      'SELECT id, type, kind, subject, title, body, payload, created_at FROM signals ORDER BY created_at DESC LIMIT 60',
    ).all<SignalRow>();
    return results || [];
  } catch {
    return [];
  }
}

export const SIMULATORS: Record<string, (c: Ctx) => Simulated> = {
  'support-reply': replySim,
  'content-idea': ideaSim,
  'content-draft': draftSim,
  'sales-first-touch': firstTouchSim,
  'research-brief': briefSim,
  'finance-invoices': invoicesSim,
  'finance-charges': chargesSim,
};

/**
 * Deterministic local execution. It reads real workspace signals and produces
 * agent-shaped artifacts and approval gates with zero external dependencies.
 */
export async function simulateAgent(params: {
  env: { DB: D1Database };
  agent: Agent;
  dept: Department;
  run: Pick<Run, 'id' | 'input' | 'trigger' | 'trigger_ref'>;
  customInput?: string;
}): Promise<SimulationResult> {
  const { env, agent, dept, run } = params;
  const signals = await loadSignals(env);
  const input = params.customInput?.trim() ? params.customInput.trim() : run.input || '';
  const seed = hashString(run.id);
  const ctx: Ctx = {
    env,
    agent,
    dept,
    input,
    trigger: run.trigger,
    seed,
    signals,
    signal: signals.find((s) => run.trigger_ref === `signal:${s.id}`),
    customInput: Boolean(input),
    pick: (arr) => arr[seed % arr.length]!,
  };
  const fn =
    SIMULATORS[agent.id] ||
    (() => {
      const body = `${agent.job}\n\nSimulation mode is generic for custom agents and does not model this role yet. Connect a live model in Settings to test the real work.`;
      return {
        summary: `${agent.name} returned a simulated placeholder.`,
        output: body,
        gate: null,
        artifacts: [{ kind: 'note', title: agent.name, body }],
      };
    });
  const result = fn(ctx);
  const tokensIn = Math.max(
    140,
    Math.round((agent.instructions.length + input.length + result.output.length * 0.6) / 3.6),
  );
  const tokensOut = Math.max(48, Math.round(result.output.length / 3.8));
  return {
    ...result,
    tokens_in: tokensIn,
    tokens_out: tokensOut,
    cost_usd: 0,
  };
}
