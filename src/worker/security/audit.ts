import type { QuarantineItem, SecurityEvent } from '@shared/types';
import { newId } from '../lib';
import type { Env } from '../types';
import type { SecurityClassification, SecurityDecision } from './types';

export function newCorrelationId(prefix = 'corr'): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export interface SecurityEventInput {
  correlationId: string;
  eventType: string;
  stage: string;
  source: string;
  classification: SecurityClassification;
  decision: SecurityDecision;
  riskScore: number;
  reasons: string[];
  transformations: string[];
  contentHash?: string | null;
  metadata?: Record<string, unknown>;
  createdAt?: string;
}

function securityEventStatement(env: Env, event: SecurityEventInput): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO security_events
      (correlation_id, event_type, stage, source, classification, decision, risk_score,
       reasons, transformations, content_hash, metadata, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ).bind(
    event.correlationId,
    event.eventType,
    event.stage,
    event.source,
    event.classification,
    event.decision,
    event.riskScore,
    JSON.stringify(event.reasons),
    JSON.stringify(event.transformations),
    event.contentHash ?? null,
    JSON.stringify(event.metadata ?? {}),
    event.createdAt ?? new Date().toISOString(),
  );
}

/** Structured security audit record. Callers pass hashes and metadata only, never raw confidential content. */
async function recordSecurityEvent(env: Env, event: SecurityEventInput): Promise<void> {
  await securityEventStatement(env, event).run();
}

/** Queue a security event for one batched write, or write it now when no buffer was supplied. */
export async function recordOrQueueSecurityEvent(
  env: Env,
  event: SecurityEventInput,
  pending?: SecurityEventInput[],
): Promise<void> {
  if (pending) {
    pending.push(event);
    return;
  }
  await recordSecurityEvent(env, event);
}

const SECURITY_EVENT_BATCH = 100;

/** Write buffered security events in chunks, so one run does O(1) D1 batch calls instead of one per field/signal. */
export async function flushSecurityEvents(env: Env, events: SecurityEventInput[]): Promise<void> {
  if (!events.length) return;
  const now = new Date().toISOString();
  for (let i = 0; i < events.length; i += SECURITY_EVENT_BATCH) {
    const chunk = events.slice(i, i + SECURITY_EVENT_BATCH);
    await env.DB.batch(
      chunk.map((event) => securityEventStatement(env, { ...event, createdAt: event.createdAt ?? now })),
    );
  }
}

export interface QuarantineInput {
  correlationId: string;
  source: string;
  contentKind: string;
  classification: SecurityClassification;
  riskScore: number;
  /** Already secret/PII-redacted by the gateway. */
  content: string;
  sourceId?: string;
  record?: string;
  metadata?: Record<string, unknown>;
}

export async function recordQuarantine(env: Env, item: QuarantineInput): Promise<string> {
  const id = newId('quar');
  await env.DB.prepare(
    `INSERT INTO security_quarantine
      (id, correlation_id, source, content_kind, classification, risk_score, content, metadata, status, created_at,
       source_id, record)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending_review', ?, ?, ?)`,
  )
    .bind(
      id,
      item.correlationId,
      item.source,
      item.contentKind,
      item.classification,
      item.riskScore,
      item.content.slice(0, 16_000),
      JSON.stringify(item.metadata ?? {}),
      new Date().toISOString(),
      item.sourceId ?? null,
      item.record ?? null,
    )
    .run();
  return id;
}

interface SecurityEventRow {
  id: number;
  correlation_id: string;
  event_type: string;
  stage: string;
  source: string;
  classification: string;
  decision: string;
  risk_score: number;
  reasons: string;
  transformations: string;
  content_hash: string | null;
  metadata: string;
  created_at: string;
}

interface QuarantineRow {
  id: string;
  correlation_id: string;
  source: string;
  content_kind: string;
  classification: string;
  risk_score: number;
  content: string;
  metadata: string;
  status: string;
  created_at: string;
}

function parseArray(value: string): string[] {
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.map(String) : [];
  } catch {
    return [];
  }
}

function parseObject(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export async function listSecurityEvents(
  env: Env,
  limit = 100,
  offset = 0,
  eventType?: string,
): Promise<{ items: SecurityEvent[]; total: number }> {
  const clause = eventType ? 'WHERE event_type = ?' : '';
  const binds = eventType ? [eventType] : [];
  const [list, count] = await Promise.all([
    env.DB.prepare(
      `SELECT id, correlation_id, event_type, stage, source, classification, decision, risk_score,
              reasons, transformations, content_hash, metadata, created_at
       FROM security_events ${clause} ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
      .bind(...binds, limit, offset)
      .all<SecurityEventRow>(),
    env.DB.prepare(`SELECT COUNT(*) AS total FROM security_events ${clause}`)
      .bind(...binds)
      .first<{ total: number }>(),
  ]);
  return {
    items: list.results.map((row) => ({
      id: Number(row.id),
      correlation_id: row.correlation_id,
      event_type: row.event_type,
      stage: row.stage,
      source: row.source,
      classification: row.classification as SecurityClassification,
      decision: row.decision as SecurityDecision,
      risk_score: Number(row.risk_score),
      reasons: parseArray(row.reasons),
      transformations: parseArray(row.transformations),
      content_hash: row.content_hash,
      metadata: parseObject(row.metadata),
      created_at: row.created_at,
    })),
    total: Number(count?.total ?? 0),
  };
}

export async function listQuarantine(
  env: Env,
  limit = 100,
  offset = 0,
): Promise<{ items: QuarantineItem[]; total: number }> {
  const [list, count] = await Promise.all([
    env.DB.prepare(
      `SELECT id, correlation_id, source, content_kind, classification, risk_score, content, metadata, status, created_at
       FROM security_quarantine ORDER BY created_at DESC, id DESC LIMIT ? OFFSET ?`,
    )
      .bind(limit, offset)
      .all<QuarantineRow>(),
    env.DB.prepare('SELECT COUNT(*) AS total FROM security_quarantine').first<{ total: number }>(),
  ]);
  return {
    items: list.results.map((row) => ({
      id: row.id,
      correlation_id: row.correlation_id,
      source: row.source,
      content_kind: row.content_kind,
      classification: row.classification as SecurityClassification,
      risk_score: Number(row.risk_score),
      content: row.content,
      metadata: parseObject(row.metadata),
      status: row.status as QuarantineItem['status'],
      created_at: row.created_at,
    })),
    total: Number(count?.total ?? 0),
  };
}
