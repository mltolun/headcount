// Starts Headcount with fresh demo data and a fixed passcode for the browser tests.
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const STATE = '.wrangler/e2e';
const wrangler = (...args) => {
  const res = spawnSync('npx', ['wrangler', ...args, '--env', 'local', '--persist-to', STATE], {
    shell: process.platform === 'win32',
    stdio: ['ignore', 'inherit', 'inherit'],
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

rmSync(STATE, { recursive: true, force: true });
wrangler('d1', 'migrations', 'apply', 'headcount-db', '--local');
wrangler('d1', 'execute', 'headcount-db', '--local', '--file', 'seeds/demo.sql');

// Blank webhooks, so approving in a test never reaches a real one set in .dev.vars.
const vars = [
  'APP_PASSWORD:e2e-passcode',
  'SESSION_SECRET:e2e-session-secret-0123456789abcdef',
  'ACTION_WEBHOOK_URL:',
  'ALERT_WEBHOOK_URL:',
];
const server = spawn(
  'npx',
  ['wrangler', 'dev', '--env', 'local', '--persist-to', STATE, '--port', '8788', ...vars.flatMap((v) => ['--var', v])],
  { stdio: 'inherit', shell: process.platform === 'win32' },
);
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('exit', (code) => process.exit(code ?? 0));
