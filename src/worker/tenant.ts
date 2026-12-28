/**
 * Tenant identity comes only from server-verified credentials: a signed owner session, a hashed connected-tool
 * token, or the deployment-level SIGNALS_TOKEN for the default workspace. Request bodies, query strings and headers
 * are never used to choose a tenant.
 */
export const DEFAULT_TENANT = 'default';

interface TenantRow {
  id: string;
  name: string;
  status: 'active' | 'suspended';
}

export async function activeTenant(env: { DB: D1Database }, tenantId: string): Promise<TenantRow | null> {
  if (!tenantId || typeof tenantId !== 'string') return null;
  return env.DB.prepare("SELECT id, name, status FROM tenants WHERE id = ? AND status = 'active'")
    .bind(tenantId)
    .first<TenantRow>();
}
