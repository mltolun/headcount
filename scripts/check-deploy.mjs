// Usage: npm run check:deploy -- https://your-worker.workers.dev
const base = process.argv[2]?.replace(/\/+$/, '');
if (!base) {
  console.error('Usage: npm run check:deploy -- <url>');
  process.exit(2);
}

const problems = [];
const health = await fetch(`${base}/api/health`);
const status = await health.json().catch(() => ({}));
if (!health.ok || !status.ok || !status.db) problems.push(`/api/health: ${health.status} ${JSON.stringify(status)}`);
for (const key of ['version', 'auth_configured', 'time', 'missing'])
  if (Object.prototype.hasOwnProperty.call(status, key))
    problems.push(`/api/health leaks ${key}; keep only { ok, db } public`);

const locked = await fetch(`${base}/api/overview`);
if (locked.status !== 401) problems.push(`/api/overview without a session: expected 401, got ${locked.status}`);

const HEADERS = [
  'content-security-policy',
  'x-content-type-options',
  'x-frame-options',
  'referrer-policy',
  'strict-transport-security',
];
for (const path of ['/', '/runs', '/api/health']) {
  const res = await fetch(base + path);
  if (!res.ok) problems.push(`${path}: ${res.status}`);
  for (const name of HEADERS) if (!res.headers.has(name)) problems.push(`${path}: missing ${name}`);
}

if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}
console.log(`${base}: healthy, locked, minimal health, and sending security headers`);
