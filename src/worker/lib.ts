import type { Settings } from '@shared/types';
import { redactSensitive } from './security/redact';
import type { Env } from './types';

const DEFAULT_SETTINGS: Settings = {
  org_name: 'My Company',
  owner_name: 'Owner',
  provider: 'simulation',
  model: '@cf/openai/gpt-oss-120b',
  base_url: '',
  timezone: 'UTC',
  schedule_enabled: true,
  monthly_budget_usd: 25,
  daily_run_limit: 200,
  price_in_usd: 0.35,
  price_out_usd: 0.75,
  strict_gates: true,
  max_amount: 10_000,
  retention_days: 0,
  company_notes: '',
};

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** A run failure that retrying cannot fix, such as missing configuration or a rejected request. */
export class PermanentError extends Error {}

export function nowIso(): string {
  return new Date().toISOString();
}

export function newId(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

export async function sha256(text: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

export function parseJson<T>(value: string | null | undefined, fallback: T): T {
  if (!value) return fallback;
  try {
    return JSON.parse(value) as T;
  } catch {
    return fallback;
  }
}

/** Stable non-cryptographic hash for deterministic spot-check sampling. */
export function hashString(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** True when a run should be sampled for a human spot check at this autonomy level. */
export function shouldSpotCheck(runId: string, autonomy: number): boolean {
  if (autonomy >= 100) return false;
  if (autonomy <= 0) return true;
  return hashString(runId) % 100 < 100 - autonomy;
}

export function clamp(n: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, n));
}

export function windowStartIso(days: number, now = new Date()): string {
  return new Date(now.getTime() - days * 86400_000).toISOString();
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}

/** An error's text without credentials or personal data, safe to log or store. */
export function safeError(err: unknown): string {
  return redactSensitive(errorMessage(err)).content.slice(0, 600);
}

export type LogLevel = 'info' | 'warn' | 'error';

/** One JSON line per operational event, so Cloudflare logs can be filtered and alerted on. */
export function logEvent(level: LogLevel, event: string, fields: Record<string, unknown> = {}): void {
  const line = JSON.stringify({ ts: nowIso(), level, event, ...fields });
  if (level === 'error') console.error(line);
  else if (level === 'warn') console.warn(line);
  else console.log(line);
}

export function logError(event: string, err: unknown, fields: Record<string, unknown> = {}): void {
  logEvent('error', event, { ...fields, error: safeError(err) });
}

export function csvCell(value: unknown): string {
  if (value === null || value === undefined) return '';
  // Text a spreadsheet could read as a formula is prefixed; numbers are left alone.
  const s = typeof value === 'string' && /^\s*[=+\-@\t\r]/.test(value) ? `'${value}` : String(value);
  return /[",\n\r]/.test(s) ? `"${s.replaceAll('"', '""')}"` : s;
}

export async function getSettings(env: Env): Promise<Settings> {
  const { results } = await env.DB.prepare('SELECT key, value FROM settings').all<{ key: string; value: string }>();
  const map = new Map((results || []).map((r) => [r.key, r.value]));
  const provider = map.get('provider');
  const num = (
    key: 'monthly_budget_usd' | 'daily_run_limit' | 'price_in_usd' | 'price_out_usd' | 'retention_days' | 'max_amount',
  ) => {
    const value = Number(map.get(key) ?? DEFAULT_SETTINGS[key]);
    return Number.isFinite(value) ? value : DEFAULT_SETTINGS[key];
  };
  return {
    org_name: map.get('org_name') || DEFAULT_SETTINGS.org_name,
    owner_name: map.get('owner_name') || DEFAULT_SETTINGS.owner_name,
    provider: provider === 'workers_ai' || provider === 'openai_compatible' ? provider : 'simulation',
    model: map.get('model') || DEFAULT_SETTINGS.model,
    base_url: map.get('base_url') || '',
    timezone: map.get('timezone') || DEFAULT_SETTINGS.timezone,
    schedule_enabled: (map.get('schedule_enabled') ?? '1') === '1',
    monthly_budget_usd: num('monthly_budget_usd'),
    daily_run_limit: num('daily_run_limit'),
    price_in_usd: num('price_in_usd'),
    price_out_usd: num('price_out_usd'),
    strict_gates: (map.get('strict_gates') ?? '1') === '1',
    retention_days: num('retention_days'),
    max_amount: num('max_amount'),
    company_notes: map.get('company_notes') || DEFAULT_SETTINGS.company_notes,
  };
}

export function settingStatement(env: Env, key: string, value: string): D1PreparedStatement {
  return env.DB.prepare(
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  ).bind(key, value, nowIso());
}

export async function setSetting(env: Env, key: string, value: string): Promise<void> {
  await settingStatement(env, key, value).run();
}

export async function isDemoMode(env: Env): Promise<boolean> {
  const row = await env.DB.prepare("SELECT value FROM settings WHERE key = 'demo_mode'").first<{ value: string }>();
  return row?.value === '1';
}

export async function audit(
  env: Env,
  actor: string,
  action: string,
  entityType: string,
  entityId: string | null,
  detail: string | null,
): Promise<void> {
  try {
    await env.DB.prepare(
      'INSERT INTO audit_log (actor, action, entity_type, entity_id, detail, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    )
      .bind(actor, action, entityType, entityId, detail && redactSensitive(detail).content.slice(0, 600), nowIso())
      .run();
  } catch (err) {
    console.error('audit write failed', safeError(err));
  }
}

export function validTimezone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz }).format(new Date());
    return true;
  } catch {
    return false;
  }
}
