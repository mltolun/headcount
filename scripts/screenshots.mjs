// Takes the screenshots used in the docs, from a fresh copy with the demo data. Run with `npm run screenshots`.
// Needs `npx playwright install chromium` once.
/* global document -- the page.evaluate callback runs in the browser. */
import { chromium } from '@playwright/test';
import { spawn, spawnSync } from 'node:child_process';
import { rmSync } from 'node:fs';

const STATE = '.wrangler/screenshots';
const PORT = 8795;
const BASE = `http://localhost:${PORT}`;
const PASSCODE = 'screenshot-passcode';
const shell = process.platform === 'win32';

const wrangler = (...args) => {
  const res = spawnSync('npx', ['wrangler', ...args, '--env', 'local', '--persist-to', STATE], {
    shell,
    stdio: ['ignore', 'ignore', 'inherit'],
  });
  if (res.status !== 0) process.exit(res.status ?? 1);
};

rmSync(STATE, { recursive: true, force: true });
wrangler('d1', 'migrations', 'apply', 'headcount-db', '--local');
wrangler('d1', 'execute', 'headcount-db', '--local', '--file', 'seeds/demo.sql');

const vars = [`APP_PASSWORD:${PASSCODE}`, 'SESSION_SECRET:screenshot-session-secret-0123456789'];
const server = spawn(
  'npx',
  [
    'wrangler',
    'dev',
    '--env',
    'local',
    '--persist-to',
    STATE,
    '--port',
    String(PORT),
    ...vars.flatMap((v) => ['--var', v]),
  ],
  { stdio: ['ignore', 'ignore', 'inherit'], shell, detached: !shell },
);
const stop = () => (shell ? server.kill() : process.kill(-server.pid));

let browser;
try {
  for (let i = 0; ; i++) {
    if (
      await fetch(`${BASE}/api/health`).then(
        (r) => r.ok,
        () => false,
      )
    )
      break;
    if (i === 60) throw new Error('Headcount did not start.');
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 1280, height: 853 }, deviceScaleFactor: 1.5625 });
  await page.goto(BASE);
  await page
    .getByLabel(/passcode/i)
    .first()
    .fill(PASSCODE);
  await page.getByRole('button', { name: /sign in|open|enter|unlock/i }).click();
  await page.getByRole('button', { name: 'Sign out' }).waitFor();

  const shoot = async (name) => {
    // Lets drawers finish sliding in and toasts disappear.
    await page.locator('.toast').first().waitFor({ state: 'detached' });
    await page.waitForTimeout(600);
    await page.screenshot({ path: `docs/screenshots/${name}.jpg`, type: 'jpeg', quality: 80 });
    console.log(`docs/screenshots/${name}.jpg`);
  };
  const open = async (path) => {
    await page.goto(`${BASE}${path}`);
    await page.locator('h1').waitFor();
    await page.waitForLoadState('networkidle');
  };

  await open('/');
  await shoot('dashboard');
  for (const name of ['organization', 'approvals']) {
    await open(`/${name}`);
    await shoot(name);
  }
  await open('/');
  await page.locator('#performance-title').scrollIntoViewIfNeeded();
  await shoot('performance');
  await open('/settings');
  await page.locator('section.setting-card', { hasText: 'Model provider' }).scrollIntoViewIfNeeded();
  await shoot('provider');
  // The Connect section in Settings quotes its own address; show a real-looking one instead of this test server.
  await open('/settings#connect');
  await page.evaluate((local) => {
    for (const block of document.querySelectorAll('pre'))
      block.textContent = block.textContent.replace(local, 'https://headcount.your-subdomain.workers.dev');
  }, BASE);
  await page.locator('#connect').scrollIntoViewIfNeeded();
  await shoot('connect');
  // Last on Connect, so that the other pictures show the demo as it is.
  const { token } = await (await page.request.post(`${BASE}/api/sources`, { data: { name: 'Our website' } })).json();
  await page.request.put(`${BASE}/api/connect/v1/manifest`, {
    headers: { authorization: `Bearer ${token}` },
    data: {
      events: [{ type: 'com.example.contact', department: 'support', description: 'Message from the contact form' }],
      operations: [
        { name: 'email.reply', description: 'Email the answer to the person who wrote', params: { type: 'object' } },
      ],
    },
  });
  // Load the page again: a same-page #hash visit would keep the list from before the manifest.
  await open('/');
  await open('/settings#connect');
  await page.getByRole('button', { name: /^Add an agent for/ }).click();
  await page
    .getByRole('dialog')
    .getByRole('button', { name: /First responder/ })
    .waitFor();
  await shoot('add-agent');
  await open('/organization');
  await page.locator('.agent-box', { hasText: 'First responder' }).click();
  await page.getByLabel(/Optional input/).fill('Maya was charged $49 twice and wants a refund');
  await page.getByRole('button', { name: 'Run now' }).click();
  await page.getByRole('dialog').getByLabel('Decision note').waitFor({ timeout: 15_000 });
  await shoot('run-drawer');
} finally {
  await browser?.close();
  stop();
}
