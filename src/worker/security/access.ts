import type { Env } from '../types';
import { newCorrelationId, recordSecurityEvent } from './audit';

const TABLES = ['runs', 'approvals', 'signal_sources', 'security_quarantine'] as const;

/**
 * After a “not found”, check whether the id belongs to another tenant. The record goes to the owner of the data,
 * so the caller learns nothing from its own log.
 */
export async function recordCrossTenantAccess(env: Env, tenantId: string, path: string): Promise<void> {
  const ids = JSON.stringify(path.split('/').slice(3));
  for (const table of TABLES) {
    const row = await env.DB.prepare(
      `SELECT tenant_id, id FROM ${table} WHERE id IN (SELECT value FROM json_each(?)) AND tenant_id != ?`,
    )
      .bind(ids, tenantId)
      .first<{ tenant_id: string; id: string }>();
    if (!row) continue;
    await recordSecurityEvent(env, {
      tenantId: row.tenant_id,
      correlationId: newCorrelationId('access'),
      eventType: 'tenant.cross_access',
      stage: 'access',
      source: 'api',
      classification: 'BLOCKED',
      decision: 'BLOCK',
      riskScore: 0.9,
      reasons: ['Another tenant asked for one of this tenant’s records'],
      transformations: [],
      metadata: { record: table, record_id: row.id, requested_by: tenantId },
    });
    return;
  }
}
