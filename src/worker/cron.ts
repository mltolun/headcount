import { Cron } from 'croner';

/** Validate a standard 5-field cron expression and timezone. */
export function validateCron(expr: string, timezone = 'UTC'): { ok: true } | { ok: false; error: string } {
  const trimmed = expr.trim();
  if (trimmed.split(/\s+/).length !== 5) {
    return { ok: false, error: 'Use a standard 5-field cron expression (minute hour day-of-month month day-of-week).' };
  }
  try {
    const job = new Cron(trimmed, { timezone, paused: true });
    const next = job.nextRun(new Date());
    job.stop();
    if (!next) return { ok: false, error: 'This expression never fires.' };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : 'Invalid cron expression.' };
  }
}

/** Next occurrence strictly after `from`, as an ISO timestamp. */
export function nextCronRun(expr: string, timezone = 'UTC', from: Date = new Date()): string | null {
  try {
    const job = new Cron(expr.trim(), { timezone, paused: true });
    const next = job.nextRun(from);
    job.stop();
    return next ? next.toISOString() : null;
  } catch {
    return null;
  }
}

function fmtTime(hour: string, minute: string): string {
  return `${hour.padStart(2, '0')}:${minute.padStart(2, '0')}`;
}

function dowLabel(field: string): string | null {
  if (field === '*') return null;
  if (field === '1-5') return 'Weekdays';
  const names: Record<string, string> = {
    '0': 'Sundays',
    '1': 'Mondays',
    '2': 'Tuesdays',
    '3': 'Wednesdays',
    '4': 'Thursdays',
    '5': 'Fridays',
    '6': 'Saturdays',
    '7': 'Sundays',
  };
  const parts = field.split(',');
  const mapped = parts.map((p) => names[p.trim()]);
  if (mapped.some((m) => !m)) return null;
  if (mapped.length === 1) {
    const m = mapped[0]!;
    return m === 'Sundays'
      ? 'Every Sunday'
      : m === 'Mondays'
        ? 'Every Monday'
        : m === 'Tuesdays'
          ? 'Every Tuesday'
          : m === 'Wednesdays'
            ? 'Every Wednesday'
            : m === 'Thursdays'
              ? 'Every Thursday'
              : m === 'Fridays'
                ? 'Every Friday'
                : 'Every Saturday';
  }
  return mapped.length === 2 ? mapped.join(' and ') : mapped.join(', ').replace(/, ([^,]*)$/, ', and $1');
}

/** Friendly explanation for the common cron shapes used by Headcount schedules. */
export function humanCron(expr: string, timezone = 'UTC'): string {
  const parts = expr.trim().split(/\s+/);
  if (parts.length !== 5) return expr;
  const [min, hour, dom, month, dow] = parts as [string, string, string, string, string];
  const tz = timezone === 'UTC' ? 'UTC' : timezone;

  const step = /^\*\/(\d+)$/.exec(min);
  if (step && hour === '*' && dom === '*' && month === '*' && dow === '*') {
    const n = Number(step[1]);
    return n === 1 ? 'Every minute' : `Every ${n} minutes`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*') {
    const time = fmtTime(hour, min);
    const day = dowLabel(dow);
    if (!day) return `Every day at ${time} ${tz}`;
    if (day === 'Weekdays') return `Weekdays at ${time} ${tz}`;
    return `${day} at ${time} ${tz}`;
  }
  if (/^[\d,]+$/.test(min) && /^\d+$/.test(hour) && dom === '*' && month === '*') {
    const times = min.split(',').map((m) => fmtTime(hour, m));
    const day = dowLabel(dow);
    return `${day ?? 'Every day'} at ${times.join(', ')} ${tz}`;
  }
  if (/^\d+$/.test(min) && /^[\d,]+$/.test(hour) && dom === '*' && month === '*' && dow === '*') {
    const hours = hour.split(',');
    const times = hours
      .map((h) => `${fmtTime(h, min)}`)
      .slice(0, 4)
      .map((t, i, a) => (i === a.length - 1 && a.length > 1 ? `& ${t}` : t));
    return `Every day at ${times.join(' ')} ${tz}`;
  }
  if (/^\d+$/.test(min) && /^\d+$/.test(hour) && /^\d+$/.test(dom) && month === '*' && dow === '*') {
    return `Monthly on day ${dom} at ${fmtTime(hour, min)} ${tz}`;
  }
  return `${expr} (${tz})`;
}
