import type { SecurityClassification, SecurityDecision } from '@shared/types';

export type { SecurityClassification, SecurityDecision };

/**
 * Data-handling classes the redaction policy distinguishes:
 * - public: no sensitive content detected in untrusted input
 * - shared_company_approved: owner-approved company/department facts for agent use (never instructions)
 * - customer_confidential: customer-specific PII or account data
 * - internal_confidential: internal URLs, source code, or content marked confidential/internal
 * - system_secret: credentials, API keys, tokens, private keys, database passwords
 */
export type DataClass =
  'public' | 'shared_company_approved' | 'customer_confidential' | 'internal_confidential' | 'system_secret';

export interface Finding {
  category:
    | 'prompt_injection'
    | 'secret'
    | 'pii'
    | 'confidential_business'
    | 'source_code'
    | 'internal_url'
    | 'encoded_obfuscation'
    | 'hidden_content';
  code: string;
  severity: number;
  reason: string;
  source?: string;
  dataClass?: DataClass;
}

export interface GatewayInput {
  correlationId?: string;
  /** Who or what supplied the content: signal, import, manual, owner_config, provider, etc. */
  source: string;
  /** What kind of content it is: run_input, retrieved_document, stored_document, model_output, etc. */
  kind: string;
  content: string;
  /** Owner-owned configuration may be TRUSTED, but is still inspected and sanitized. */
  trust?: 'untrusted' | 'trusted';
  /** Where the decision is being made. */
  stage?: 'ingest' | 'config' | 'prompt' | 'output';
  /** A connected product record this content belongs to, so erasing the record can erase its quarantine copy. */
  ref?: { sourceId: string; record: string };
}

export interface Inspection {
  classification: SecurityClassification;
  decision: SecurityDecision;
  riskScore: number;
  reasons: string[];
  transformations: string[];
  findings: Finding[];
  dataClasses: DataClass[];
  content: string;
  rawContentHash?: string;
}

export interface GatewayResult extends Inspection {
  correlationId: string;
  source: string;
  kind: string;
  stage: string;
}

function severityRank(value: SecurityClassification): number {
  switch (value) {
    case 'BLOCKED':
      return 5;
    case 'SUSPICIOUS':
      return 4;
    case 'SENSITIVE':
      return 3;
    case 'UNTRUSTED':
      return 2;
    case 'TRUSTED':
      return 1;
  }
}

export function combineClassification(
  values: SecurityClassification[],
  fallback: SecurityClassification,
): SecurityClassification {
  let best = fallback;
  for (const value of values) if (severityRank(value) > severityRank(best)) best = value;
  return best;
}

export function combineDecisions(decisions: SecurityDecision[]): SecurityDecision {
  const rank: Record<SecurityDecision, number> = {
    ALLOW: 0,
    ALLOW_WITH_REDACTION: 1,
    QUARANTINE: 2,
    ESCALATE: 3,
    BLOCK: 4,
  };
  return decisions.reduce<SecurityDecision>((best, current) => (rank[current] > rank[best] ? current : best), 'ALLOW');
}
