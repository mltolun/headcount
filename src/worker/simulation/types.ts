import type { GatedAction } from '@shared/types';

export interface DraftArtifact {
  kind: string;
  title: string;
  body: string;
  meta?: Record<string, unknown>;
}

export interface SimulationResult {
  summary: string;
  output: string;
  artifacts: DraftArtifact[];
  gate: GatedAction | null;
  /** Set when a live model's answer could not be read safely; the run is then held for review. */
  malformed?: string;
  tokens_in: number;
  tokens_out: number;
  cost_usd: number;
}
