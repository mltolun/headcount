// Removes the passcode and prints a new one-time link for creating another.
// Use --local for the copy on this computer.
import { spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

const local = process.argv.includes('--local');
const code = randomBytes(18).toString('base64url');
// Quoted for the Windows shell, which would otherwise split it.
const SQL = process.platform === 'win32' ? '"DELETE FROM owner_auth"' : 'DELETE FROM owner_auth';
const SESSIONS_SQL = process.platform === 'win32' ? '"DELETE FROM owner_sessions"' : 'DELETE FROM owner_sessions';

function wrangler(args, input) {
  const res = spawnSync('npx', ['wrangler', ...args], {
    encoding: 'utf8',
    input,
    shell: process.platform === 'win32',
  });
  if (res.status !== 0) {
    console.error(`${res.stdout ?? ''}${res.stderr ?? ''}`);
    process.exit(res.status ?? 1);
  }
  return res.stdout;
}

const where = local ? ['--local', '--env', 'local'] : ['--remote', '--env='];
// First, so that nothing else changes if the database is not up to date.
wrangler(['d1', 'execute', 'headcount-db', ...where, '--command', SQL]);
wrangler(['d1', 'execute', 'headcount-db', ...where, '--command', SESSIONS_SQL]);

if (local) {
  let text = readFileSync('.dev.vars', 'utf8').replace(/^APP_PASSWORD=.*$/m, 'APP_PASSWORD=');
  text = /^SETUP_CODE=.*$/m.test(text)
    ? text.replace(/^SETUP_CODE=.*$/m, `SETUP_CODE=${code}`)
    : `${text.trimEnd()}\nSETUP_CODE=${code}\n`;
  writeFileSync('.dev.vars', text);
  console.log(`Passcode removed. Restart \`npm run dev\`, then open:\nhttp://localhost:8787/#setup=${code}`);
} else {
  wrangler(['secret', 'put', 'SETUP_CODE', '--env='], code);
  const secrets = JSON.parse(wrangler(['secret', 'list', '--format', 'json', '--env=']));
  if (secrets.some((s) => s.name === 'APP_PASSWORD')) wrangler(['secret', 'delete', 'APP_PASSWORD', '--env='], 'y\n');
  console.log(`Passcode removed. Open your Headcount address with this on the end:\n/#setup=${code}`);
}
