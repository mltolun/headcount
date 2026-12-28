import { Hono, type Context } from 'hono';
import { ApiError, clamp } from './lib';
import type { AppEnv } from './types';

export const router = () => new Hono<AppEnv>();

const MAX_BODY_CHARS = 64_000;

export async function body<T extends Record<string, unknown>>(c: Context<AppEnv>, allowEmpty = false): Promise<T> {
  const raw = await c.req.text();
  let parsed: unknown;
  if (raw.length > MAX_BODY_CHARS) throw new ApiError(413, 'Request body is too large.');
  if (!raw.trim()) {
    if (allowEmpty) return {} as T;
    throw new ApiError(400, 'Request body is required.');
  }
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new ApiError(400, 'Request body must be valid JSON.');
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
    throw new ApiError(400, 'Request body must be a JSON object.');
  return parsed as T;
}

export function parseWindow(raw: string | undefined, fallback: number, max = 90): number {
  const n = Number(raw);
  if (!raw || !Number.isFinite(n)) return fallback;
  return clamp(Math.round(n), 1, max);
}

/** Whole number from a query string, or the fallback. */
export function intQuery(raw: string | undefined, fallback: number, min: number, max: number): number {
  const n = Math.trunc(Number(raw));
  return raw && Number.isFinite(n) ? clamp(n, min, max) : fallback;
}

/** One of the allowed words from a query string. Anything else is an error rather than silently ignored. */
export function choiceQuery<T extends string>(raw: string | undefined, choices: readonly T[], label: string) {
  if (!raw) return undefined;
  if (!choices.includes(raw as T)) throw new ApiError(400, `${label} must be one of: ${choices.join(', ')}.`);
  return raw as T;
}

/** A JSON number in range. Rejects null, booleans, and numeric strings, which Number() would accept. */
export function numberIn(value: unknown, min: number, max: number, label: string, whole = false): number {
  if (
    typeof value !== 'number' ||
    !Number.isFinite(value) ||
    value < min ||
    value > max ||
    (whole && !Number.isInteger(value))
  ) {
    throw new ApiError(
      400,
      `${label} must be a ${whole ? 'whole ' : ''}number from ${min} to ${max.toLocaleString('en-US')}.`,
    );
  }
  return value;
}

export function boolean(value: unknown, label: string): boolean {
  if (typeof value !== 'boolean') throw new ApiError(400, `${label} must be true or false.`);
  return value;
}
