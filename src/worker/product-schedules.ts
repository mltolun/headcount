import { validateCron } from './cron';
import { ApiError, validTimezone } from './lib';

/** The generated record type used in decisions for a scheduled output, e.g. `post`. */
export const RECORD_TYPE = /^[A-Za-z0-9_.-]{1,60}$/;

/** The trigger_ref prefix for a run started by a scheduled connected case. */
export const CASE_REF_PREFIX = 'case:';

/** Compact, stable id for one schedule window, safe inside a record id. */
export function scheduleWindow(iso: string): string {
  return iso.replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');
}

export function caseTriggerRef(sourceId: string, type: string, window: string): string {
  return `${CASE_REF_PREFIX}${sourceId}:${type}:${window}`;
}

export function parseCaseTriggerRef(ref: string | null | undefined): {
  sourceId: string;
  type: string;
  window: string;
} | null {
  if (!ref?.startsWith(CASE_REF_PREFIX)) return null;
  const parts = ref.slice(CASE_REF_PREFIX.length).split(':');
  if (parts.length !== 3 || parts.some((part) => !part)) return null;
  const [sourceId, type, window] = parts as [string, string, string];
  return { sourceId, type, window };
}

export function parseRecordType(value: unknown, fallback?: string | null): string {
  const raw = value === undefined ? fallback : typeof value === 'string' ? value.trim() : null;
  if (!raw || !RECORD_TYPE.test(raw))
    throw new ApiError(400, 'Record type must be 1–60 letters, digits, dots, dashes, or underscores.');
  return raw;
}

export function parseScheduleTimezone(value: unknown, fallback = 'UTC'): string {
  if (value === undefined) return fallback;
  if (typeof value !== 'string' || !validTimezone(value))
    throw new ApiError(400, 'Choose a valid IANA timezone (for example Europe/Madrid).');
  return value;
}

export function parseScheduleCron(value: unknown, timezone: string, allowEmpty = false): string | null {
  if (value === null || value === '') {
    if (allowEmpty) return null;
    throw new ApiError(400, 'Choose a schedule for this case.');
  }
  if (typeof value !== 'string') throw new ApiError(400, 'Schedule must be a cron string.');
  const cron = value.trim().replace(/\s+/g, ' ');
  if (!cron) {
    if (allowEmpty) return null;
    throw new ApiError(400, 'Choose a schedule for this case.');
  }
  const validation = validateCron(cron, timezone);
  if (!validation.ok) throw new ApiError(400, validation.error);
  return cron;
}
