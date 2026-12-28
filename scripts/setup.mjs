// First deployment: creates the database and queues, applies migrations, sets secrets, and deploys.
// Safe to run again: existing resources, data, and secrets are kept. Use --dry-run to preview.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const dryRun = process.argv.includes('--dry-run');
const ENV = '--env='; // The top-level configuration, not "local".
// npx is a .cmd file on Windows, which only a shell can start.
const SHELL = process.platform === 'win32';

if (process.env.APP_PASSWORD && process.env.APP_PASSWORD.length < 12) {
  console.error('APP_PASSWORD needs at least 12 characters.');
  process.exit(2);
}

function run(args, { allow, quiet } = {}) {
  console.log(`$ npx wrangler ${args.join(' ')}`);
  if (dryRun) return '';
  const capture = Boolean(allow) || quiet;
  const res = spawnSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    shell: SHELL,
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : ['ignore', 'inherit', 'inherit'],
  });
  const output = `${res.stdout ?? ''}${res.stderr ?? ''}`;
  if (res.status !== 0 && !allow?.test(output)) {
    if (capture) console.error(output);
    process.exit(res.status ?? 1);
  }
  return res.stdout ?? '';
}

const EXISTS = /already (exists|taken|in use)|name .* is already/i;
run(['whoami']);
run(['d1', 'create', 'headcount-db'], { allow: EXISTS });
run(['queues', 'create', 'headcount-runs'], { allow: EXISTS });
run(['queues', 'create', 'headcount-runs-dlq'], { allow: EXISTS });
run(['d1', 'migrations', 'apply', 'headcount-db', '--remote', ENV]);

// A Worker that is not deployed yet has no secrets, so the list may fail.
const listed = run(['secret', 'list', '--format', 'json', ENV], { allow: /not found|does not exist|10007/i });
const existing = new Set((listed.trim().startsWith('[') ? JSON.parse(listed) : []).map((s) => s.name));
const secrets = {};
// A new install gets a one-time code for creating the passcode in the browser, unless APP_PASSWORD is given.
if (!existing.has('APP_PASSWORD') && !existing.has('SETUP_CODE')) {
  if (process.env.APP_PASSWORD) secrets.APP_PASSWORD = process.env.APP_PASSWORD;
  else secrets.SETUP_CODE = randomBytes(18).toString('base64url');
}
if (!existing.has('SESSION_SECRET')) secrets.SESSION_SECRET = randomBytes(32).toString('hex');

const dir = mkdtempSync(join(tmpdir(), 'headcount-'));
const report = join(dir, 'deploy.ndjson');
process.env.WRANGLER_OUTPUT_FILE_PATH = report; // Where Wrangler records the deployed address.
let address;
try {
  const file = join(dir, 'secrets.json');
  writeFileSync(file, JSON.stringify(secrets), { mode: 0o600 });
  // Quoted for the Windows shell, since the temporary folder may contain spaces.
  run(['deploy', ENV, ...(Object.keys(secrets).length ? ['--secrets-file', SHELL ? `"${file}"` : file] : [])]);
  if (existsSync(report)) {
    const entries = readFileSync(report, 'utf8').trim().split('\n');
    const deployed = entries.map((line) => JSON.parse(line)).find((entry) => entry.type === 'deploy');
    address = deployed?.targets?.find((target) => target.startsWith('https://'));
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}

if (dryRun) console.log('\nDry run: nothing was created.');
else if (secrets.SETUP_CODE) {
  console.log(
    `\nCreate your passcode by opening this link:\n${address ?? '<your address>'}/#setup=${secrets.SETUP_CODE}`,
  );
} else if (existing.has('SETUP_CODE')) {
  console.log('\nNo passcode yet, or forgot it? Run `npm run passcode:reset` for a new link.');
}
