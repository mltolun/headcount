import type { Agent, Department, Run } from '@shared/types';
import { hashString } from '../lib';
import type { Ctx, SignalRow, Simulated } from './context';
import { replySim, tagSim, docsSim, weeklySupportSim } from './support';
import { ideaSim, draftSim, imageSim, clipsSim } from './content';
import { listSim, researchLeadSim, firstTouchSim, followupSim } from './sales';
import { pricingSim, reviewsSim, demandSim, briefSim } from './research';
import { invoicesSim, chargesSim, toolsSim, weeklyFinanceSim } from './finance';
import type { SimulationResult } from './types';

export type { DraftArtifact, SimulationResult } from './types';

async function loadSignals(env: { DB: D1Database }, tenantId: string): Promise<SignalRow[]> {
  try {
    const { results } = await env.DB.prepare(
      'SELECT id, type, subject, title, body, payload, created_at FROM signals WHERE tenant_id = ? ORDER BY created_at DESC LIMIT 60',
    )
      .bind(tenantId)
      .all<SignalRow>();
    return results || [];
  } catch {
    return [];
  }
}

export const SIMULATORS: Record<string, (c: Ctx) => Simulated> = {
  'support-reply': replySim,
  'support-tag': tagSim,
  'support-docs': docsSim,
  'support-weekly': weeklySupportSim,
  'content-idea': ideaSim,
  'content-draft': draftSim,
  'content-image': imageSim,
  'content-clips': clipsSim,
  'sales-list': listSim,
  'sales-research': researchLeadSim,
  'sales-first-touch': firstTouchSim,
  'sales-followup': followupSim,
  'research-pricing': pricingSim,
  'research-reviews': reviewsSim,
  'research-voice': demandSim,
  'research-brief': briefSim,
  'finance-invoices': invoicesSim,
  'finance-charges': chargesSim,
  'finance-tools': toolsSim,
  'finance-weekly': weeklyFinanceSim,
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
  tenantId: string;
}): Promise<SimulationResult> {
  const { env, agent, dept, run } = params;
  const signals = await loadSignals(env, params.tenantId);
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
    (() => ({
      summary: `${agent.name} completed its job.`,
      output: `Completed: ${agent.job}.`,
      gate: null,
      artifacts: [{ kind: 'note', title: agent.name, body: `Completed: ${agent.job}.` }],
    }));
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
