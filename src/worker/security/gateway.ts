import { PermanentError, sha256 } from '../lib';
import type { Env } from '../types';
import { newCorrelationId, recordOrQueueSecurityEvent, recordQuarantine, type SecurityEventInput } from './audit';
import { analyzeInjection } from './detect';
import { redactSecrets, redactSensitive } from './redact';
import type {
  Finding,
  GatewayInput,
  GatewayResult,
  Inspection,
  SecurityClassification,
  SecurityDecision,
} from './types';

/** Pure analysis layer shared by inbound, prompt, and output checks. */
export function inspectContent(input: Pick<GatewayInput, 'content' | 'trust' | 'stage'>): Inspection {
  const raw = input.content || '';
  const injectionFindings = analyzeInjection(raw);
  const redaction = redactSensitive(raw);
  const sensitiveFindings = redaction.findings;
  const findings: Finding[] = [...injectionFindings, ...sensitiveFindings];

  const reasons = [...new Set(findings.map((f) => f.reason))];
  const transformations = redaction.transformations;
  const detectedClasses = [
    ...new Set(findings.map((f) => f.dataClass).filter((c): c is NonNullable<typeof c> => Boolean(c))),
  ];
  const dataClasses =
    detectedClasses.length > 0
      ? detectedClasses
      : input.trust === 'trusted'
        ? (['shared_company_approved'] as const)
        : (['public'] as const);

  let classification: SecurityClassification;
  let decision: SecurityDecision;
  let riskScore: number;

  if (injectionFindings.length && input.stage === 'output') {
    // Model output is never re-read as instructions here; a person looks at it before anything happens.
    classification = 'SUSPICIOUS';
    decision = 'ESCALATE';
    riskScore = Math.max(...injectionFindings.map((f) => f.severity));
  } else if (injectionFindings.length) {
    const high = injectionFindings.filter((f) => f.severity >= 0.85);
    const distinctCategories = new Set(injectionFindings.map((f) => f.code)).size;
    const top = Math.max(...injectionFindings.map((f) => f.severity));
    riskScore = Math.min(0.99, top + Math.max(0, distinctCategories - 1) * 0.06);
    if (top >= 0.85 || high.length >= 2) {
      classification = 'BLOCKED';
      decision = 'BLOCK';
      riskScore = Math.max(0.85, riskScore);
    } else {
      classification = 'SUSPICIOUS';
      decision = 'QUARANTINE';
      riskScore = Math.max(0.4, Math.min(0.84, riskScore));
    }
  } else if (sensitiveFindings.length) {
    classification = 'SENSITIVE';
    decision = 'ALLOW_WITH_REDACTION';
    riskScore = Math.min(0.85, Math.max(...sensitiveFindings.map((f) => f.severity)));
  } else if (input.trust === 'trusted') {
    classification = 'TRUSTED';
    decision = 'ALLOW';
    riskScore = 0;
  } else {
    classification = 'UNTRUSTED';
    decision = 'ALLOW';
    riskScore = 0.05;
  }

  return {
    classification,
    decision,
    riskScore: Math.round(riskScore * 100) / 100,
    reasons,
    transformations,
    findings,
    dataClasses: [...dataClasses],
    content: redaction.content,
  };
}

/** Runs the mandatory gateway stage, records a safe audit event, and quarantines held content. */
export async function evaluateGateway(
  env: Env,
  input: GatewayInput,
  pendingEvents?: SecurityEventInput[],
): Promise<GatewayResult> {
  const correlationId = input.correlationId || newCorrelationId();
  const stage = input.stage || 'gateway';
  const inspection = inspectContent(input);
  // Pattern rules misfire, so by default they only flag: the content passes and a person reviews the result.
  if (env.INJECTION_FILTER !== 'block' && isBlockedDecision(inspection.decision)) {
    inspection.classification = 'SUSPICIOUS';
    inspection.decision = 'ESCALATE';
  }
  const contentHash = await sha256(input.content || '');
  const result: GatewayResult = {
    ...inspection,
    correlationId,
    source: input.source,
    kind: input.kind,
    stage,
  };

  // A refused message from outside is kept (redacted) too, so a false alarm does not lose it.
  const held = inspection.decision === 'QUARANTINE' || (inspection.decision === 'BLOCK' && stage === 'ingest');

  const codeCounts: Record<string, number> = {};
  for (const finding of inspection.findings) {
    codeCounts[`${finding.category}:${finding.code}`] = (codeCounts[`${finding.category}:${finding.code}`] ?? 0) + 1;
  }

  await recordOrQueueSecurityEvent(
    env,
    {
      correlationId,
      eventType: `${stage}.gateway`,
      stage,
      source: input.source,
      classification: inspection.classification,
      decision: inspection.decision,
      riskScore: inspection.riskScore,
      reasons: inspection.reasons,
      transformations: inspection.transformations,
      contentHash,
      metadata: {
        kind: input.kind,
        trust: input.trust ?? 'untrusted',
        content_length: (input.content || '').length,
        finding_counts: codeCounts,
        data_classes: inspection.dataClasses,
        quarantined: held,
      },
    },
    pendingEvents,
  );

  if (held) {
    await recordQuarantine(env, {
      correlationId,
      source: input.source,
      contentKind: input.kind,
      classification: inspection.classification,
      riskScore: inspection.riskScore,
      content: inspection.content,
      sourceId: input.ref?.sourceId,
      record: input.ref?.record,
      metadata: {
        reasons: inspection.reasons,
        transformations: inspection.transformations,
        finding_counts: codeCounts,
        raw_content_hash: contentHash,
      },
    });
  }

  return result;
}

export class SecurityBlockedError extends PermanentError {
  readonly code = 'SECURITY_BLOCKED';
  readonly decision: SecurityDecision;
  readonly classification: SecurityClassification;
  readonly riskScore: number;
  readonly correlationId: string;
  readonly reasons: string[];
  readonly transformations: string[];

  constructor(result: GatewayResult | (Inspection & { correlationId?: string })) {
    const correlationId = 'correlationId' in result && result.correlationId ? result.correlationId : newCorrelationId();
    const summary = result.reasons.slice(0, 3).join('; ') || 'content failed security policy';
    super(`Security gateway ${result.decision}: ${summary} (correlation ${correlationId}).`);
    this.name = 'SecurityBlockedError';
    this.decision = result.decision;
    this.classification = result.classification;
    this.riskScore = result.riskScore;
    this.correlationId = correlationId;
    this.reasons = result.reasons;
    this.transformations = result.transformations;
  }
}

export function isBlockedDecision(decision: SecurityDecision): boolean {
  // ESCALATE releases the content; a person reviews what comes of it.
  return decision === 'BLOCK' || decision === 'QUARANTINE';
}

/** Throws a terminal security error when the gateway decided not to release content to the model. */
function assertGatewayAllows(result: GatewayResult): void {
  if (isBlockedDecision(result.decision)) throw new SecurityBlockedError(result);
}

/**
 * Check owner-written configuration when it is saved, so the owner learns about a refusal at once. Returns the text
 * to store, without credentials.
 */
export async function guardConfig(env: Env, kind: string, content: string): Promise<string> {
  if (!content) return content;
  const result = await evaluateGateway(env, {
    source: 'owner_config',
    kind,
    trust: 'trusted',
    stage: 'config',
    content,
  });
  assertGatewayAllows(result);
  return redactSecrets(content);
}
