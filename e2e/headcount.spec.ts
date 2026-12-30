import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
  await page.goto('/');
  await page
    .getByLabel(/passcode/i)
    .first()
    .fill('e2e-passcode');
  await page.getByRole('button', { name: /sign in|open|enter|unlock/i }).click();
  await expect(page.getByRole('button', { name: 'Sign out' })).toBeVisible();
}

async function expectAccessible(page: Page) {
  const { violations } = await new AxeBuilder({ page }).withTags(['wcag2a', 'wcag2aa', 'wcag21aa']).analyze();
  expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target.join(' ')).join(', ')}`)).toEqual([]);
}

test('every page loads without errors, overflow, or accessibility violations @mobile', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (err) => errors.push(err.message));
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  await page.goto('/');
  await expect(page.getByLabel(/passcode/i).first()).toBeVisible();
  await expectAccessible(page);
  await signIn(page);
  const menu = page.locator('.menu-toggle');
  if (await menu.isVisible()) {
    await menu.click();
    const nav = page.getByRole('navigation', { name: 'Workspace' });
    for (const name of ['Dashboard', 'Organization', 'Runs', 'Approvals', 'Schedule', 'Settings'])
      await expect(nav.getByRole('button', { name })).toBeInViewport();
    await expect(nav.getByRole('button', { name: 'Performance' })).toHaveCount(0);
    await expect(nav.getByRole('button', { name: 'Connect' })).toHaveCount(0);
    await expectAccessible(page);
  }
  for (const path of ['/', '/organization', '/runs', '/approvals', '/schedule', '/settings']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectAccessible(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      path,
    ).toBeLessThanOrEqual(0);
  }
  // Old links still land on the merged screens.
  await page.goto('/performance?dept=support');
  await expect(page).toHaveURL(/\/\?dept=support$/);
  await expect(page.getByRole('heading', { name: 'Trust and autonomy by department' })).toBeVisible();
  await page.goto('/connect');
  await expect(page).toHaveURL(/\/settings#connect$/);
  await page.goto('/settings#connect');
  await expect(page.getByRole('heading', { name: 'Connect', exact: true })).toBeVisible();
  expect(errors).toEqual([]);
});

test('dashboard merges operations and performance reporting', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: /Recent runs/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Trust and autonomy by department' })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Runs per day' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Export ratings/ })).toBeVisible();
  await expect(page.getByRole('region', { name: 'Organization chart' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Add an agent/ })).toHaveCount(0);

  await page.goto('/organization');
  await expect(page.getByRole('region', { name: 'Organization chart' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Add an agent', exact: true })).toBeVisible();
});

test('Dashboard reports trust and check frequency while Organization changes it', async ({ page }) => {
  await signIn(page);
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Trust and autonomy by department' })).toBeVisible();
  await expect(page.locator('input[type="range"]')).toHaveCount(0);
  await expect(page.getByRole('button', { name: /^Apply / })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Change in Organization/ }).first()).toBeVisible();

  await page.goto('/organization');
  await expect(page.getByRole('heading', { name: 'How closely each department is checked' })).toBeVisible();
  await expect(page.locator('input[type="range"]').first()).toBeVisible();
});

test('Connect is a section inside Settings', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await expect(page.getByRole('heading', { name: 'Connect', exact: true })).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Workspace', exact: true })).toBeVisible();
  await expect(page.locator('#connect')).toBeVisible();
});

test('a refund request is held, approved, and recorded', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  await page.locator('.agent-box', { hasText: 'First responder' }).click();
  await page.getByLabel(/Optional input/).fill('Please refund my $75 duplicate charge.');
  await page.getByRole('button', { name: 'Run now' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('Refund $75.00 to the customer')).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page);
  await drawer.getByLabel('Decision note').fill('Duplicate only');
  await drawer.getByRole('button', { name: 'Approve' }).click();
  await expect(page.getByText('Headcount does not carry out the action for you')).toBeVisible();
  await expect(drawer.getByText('“Duplicate only”')).toBeVisible();
});

test('the drawer keeps focus inside and gives it back when closed', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  const opener = page.locator('.agent-box').first();
  await opener.click();
  for (let i = 0; i < 40; i++) await page.keyboard.press('Tab');
  expect(await page.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  await page.keyboard.press('Escape');
  await expect(opener).toBeFocused();
});

test('an expired session inside a drawer returns to sign-in', async ({ page, context }) => {
  await signIn(page);
  await page.goto('/runs');
  await expect(page.locator('tr.clickable').first()).toBeVisible();
  await context.clearCookies();
  await page.locator('tr.clickable').first().click();
  await expect(page.getByLabel(/passcode/i).first()).toBeVisible();
});

test('runs open from the keyboard and can be searched', async ({ page }) => {
  await signIn(page);
  await page.goto('/runs');
  await page.locator('.row-open').first().press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByLabel('Search runs').fill('no such work anywhere');
  await expect(page.getByText('No runs match these filters')).toBeVisible();
});

test('a request shows its work, can be rejected, and then rated', async ({ page }) => {
  await signIn(page);
  await page.goto('/approvals');
  const card = page.locator('.approval-card').first();
  await expect(card.getByRole('region', { name: /^Work for/ })).toBeVisible();
  const title = await card.locator('.approval-card-title').innerText();
  await card.getByRole('button', { name: 'Reject' }).click();
  await expect(page.getByText('Rejected.', { exact: true })).toBeVisible();

  await page.getByRole('button', { name: /^Decided/ }).click();
  const decided = page.locator('.approval-card', { hasText: title }).first();
  await decided.getByRole('button', { name: 'See the work' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByRole('button', { name: 'Score 2 out of 5' }).click();
  await drawer.getByRole('button', { name: 'Needs work' }).click();
  await drawer.getByRole('button', { name: /rating$/ }).click();
  await expect(page.getByText('Rating saved.')).toBeVisible();
});

test('a provider API key is saved from Settings and never shown again', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await page.getByRole('radio', { name: /OpenAI-compatible/ }).click();
  await page.getByLabel('Base URL').fill('https://api.openai.com/v1');
  await page.getByLabel('API key', { exact: true }).fill('sk-e2e-secret-key-1234');
  await page.getByRole('button', { name: 'Save provider' }).click();
  await expect(page.getByText('Saved. New runs use OpenAI-compatible.')).toBeVisible();
  await expect(page.getByLabel('API key', { exact: true })).toHaveValue('');
  await expect(page.getByText('A key is saved (…1234)')).toBeVisible();
  await expect(page.locator('body')).not.toContainText('sk-e2e-secret-key-1234');

  await page.reload();
  await expect(page.getByText('A key is saved (…1234)')).toBeVisible();
  await page.getByRole('radio', { name: /Simulation/ }).click();
  await page.getByRole('button', { name: 'Remove saved key' }).click();
  await expect(page.getByText('The saved key will be removed when you save.')).toBeVisible();
  await page.getByRole('button', { name: 'Save provider' }).click();
  await expect(page.getByText('Saved. Agents now use simulated work.')).toBeVisible();
  await expect(page.getByText(/A key is saved/)).toHaveCount(0);
});

test('saving one settings card keeps the edits in the other', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await page.getByLabel('Monthly budget (USD)').fill('31');
  await page.getByLabel('Company name').fill('Renamed');
  await page.getByRole('button', { name: 'Save workspace' }).click();
  await expect(page.getByText('Workspace saved.')).toBeVisible();
  await expect(page.getByLabel('Monthly budget (USD)')).toHaveValue('31');
  await page.getByRole('button', { name: 'Save provider' }).click();
  await page.reload();
  await expect(page.getByLabel('Company name')).toHaveValue('Renamed');
  await expect(page.getByLabel('Monthly budget (USD)')).toHaveValue('31');
});

test('department notes are saved and shown to its agents', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  const card = page.locator('#dept-card-support');
  await card.getByText('Reference notes').click();
  await card.getByLabel('Support reference notes').fill('Refunds are allowed for 30 days.');
  await card.getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('Support notes saved.')).toBeVisible();
  await page.locator('.agent-box', { hasText: 'First responder' }).click();
  const drawer = page.getByRole('dialog');
  await drawer.getByText('What it can see').click();
  await expect(drawer.getByText('Your Support reference notes.')).toBeVisible();
  await page.screenshot({ path: '/tmp/opencode/agent-panel.png' });
  await card.screenshot({ path: '/tmp/opencode/dept-card.png' });
  const results = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(results.violations).toEqual([]);
});

test('a tool is connected and removed without a terminal', async ({ page }) => {
  await signIn(page);
  await expect(page.getByRole('heading', { name: 'Set up your own data' })).toBeVisible();
  await page.goto('/settings#connect');
  await page.getByLabel('Tool name').fill('Contact form');
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByText('Copy it now, it is not shown again.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'How to connect' })).toBeVisible();
  await expectAccessible(page);
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove Contact form' }).click();
  await expect(page.getByText('Contact form removed.')).toBeVisible();
});

test('a CSV file of charges is previewed and imported once', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings#connect');
  const file = {
    name: 'charges.csv',
    mimeType: 'text/csv',
    buffer: Buffer.from('date,merchant,amount,currency\n2026-12-01,Notion,10,USD\n2026-12-02,Figma,45,USD\n'),
  };
  await page.getByLabel('File', { exact: true }).setInputFiles(file);
  await expect(page.getByText('Figma · 45 USD')).toBeVisible();
  await page.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(page.getByText('2 imported.')).toBeVisible();
  await page.getByLabel('File', { exact: true }).setInputFiles(file);
  await page.getByRole('button', { name: 'Import 2 rows' }).click();
  await expect(page.getByText('0 imported, 2 already there.')).toBeVisible();
});

test('company notes can be filled from a text file', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  await page.getByText('Company notes').click();
  await page
    .locator('.company-notes input[type="file"]')
    .setInputFiles({ name: 'about.md', mimeType: 'text/markdown', buffer: Buffer.from('We sell a notes app.') });
  await expect(page.getByLabel('Company notes', { exact: true })).toHaveValue('We sell a notes app.');
  await page.locator('.company-notes').getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('Company notes saved.')).toBeVisible();
});

test('demo data can be removed from Settings', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(page.getByText('Demo data removed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove demo data' })).toHaveCount(0);
});

test('a new user configures a case and a custom agent on Connect', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings#connect');
  await page.getByLabel('Tool name').fill('Example tool');
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByText('Copy it now, it is not shown again.')).toBeVisible();

  await page.getByRole('button', { name: 'Add a case to Example tool' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Add a case' })).toBeVisible();
  await dialog.getByLabel('What arrives?').fill('School correction');
  await dialog.getByLabel('Event type').fill('org.example.school.correction.received');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Next' }).click();

  await dialog.getByRole('radio', { name: /Create a custom agent/ }).check();
  await dialog.getByLabel('Name').fill('Corrections clerk');
  await dialog.getByLabel('One-line job').fill('drafts replies to school corrections');
  await dialog
    .getByLabel('Role', { exact: true })
    .fill(
      'Draft a reply confirming the corrections were received and will be reviewed. Never claim they were applied.',
    );
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel(/Let this agent ask the tool/).check();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Create case' }).click();

  await expect(page.getByText(/Case created for Corrections clerk/)).toBeVisible();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByText('School correction')).toBeVisible();
  await expect(page.getByText('configured here')).toBeVisible();
  await expect(page.getByText('Its agent is off, so Example tool keeps these')).toBeVisible();
  await expectAccessible(page);

  await page.goto('/organization');
  await page.locator('.agent-box', { hasText: 'Corrections clerk' }).click();
  await expect(dialog.getByLabel('Role', { exact: true })).toHaveValue(/Draft a reply confirming/);
  await page.keyboard.press('Escape');
});

test('a custom agent can be created from Organization with a starter template', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  await page.getByRole('button', { name: 'Add an agent', exact: true }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Create a custom agent' }).click();
  await dialog.getByRole('button', { name: /Demand tracker/ }).click();
  await expect(dialog.getByLabel('Name')).toHaveValue('Demand tracker');
  await expect(dialog.getByLabel('One-line job')).toHaveValue('sums up what customers keep asking for');
  await expect(dialog.getByLabel('Department')).toHaveValue('research');
  await expect(dialog.getByRole('button', { name: /Customer question/ })).toHaveAttribute('aria-pressed', 'true');
  await expectAccessible(page);

  await dialog.getByRole('button', { name: 'Next' }).click();
  await expect(dialog.getByRole('radio', { name: /^A schedule/ })).toBeChecked();
  await expect(dialog.getByLabel('When it runs')).toHaveValue('0 8 * * 1');
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Your guidance').fill('Keep it under 150 words.');
  await dialog.getByRole('button', { name: 'Add to my team' }).click();

  await dialog.getByLabel('Example').fill('Customers keep asking for SSO and CSV export.');
  await dialog.getByRole('button', { name: 'Try it' }).click();
  await expect(dialog.getByText(/Simulation mode is generic for custom agents/)).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Leave it off for now' }).click();
  await expect(page.locator('.agent-box', { hasText: 'Demand tracker' })).toBeVisible();
  await expectAccessible(page);
});

test('feedback becomes a reviewable guidance suggestion and can be applied', async ({ page }) => {
  await signIn(page);
  const created = await page.request.post('/api/agents/content-idea/run', {
    data: { input: 'How do I keep customer notes organized?' },
  });
  expect(created.ok()).toBe(true);
  const run = (await created.json()).run as { id: string; status: string };
  for (let i = 0; i < 30; i++) {
    const detail = (await (await page.request.get(`/api/runs/${run.id}`)).json()) as { run: { status: string } };
    if (!['queued', 'running'].includes(detail.run.status)) break;
    await page.waitForTimeout(150);
  }
  const rated = await page.request.post(`/api/runs/${run.id}/evaluate`, {
    data: { score: 2, verdict: 'needs_work', note: 'Make idea titles shorter and more concrete.' },
  });
  expect(rated.ok()).toBe(true);
  const reviewed = await page.request.post('/api/agents/content-idea/improve');
  expect(reviewed.ok()).toBe(true);
  let reviewStatus = ((await reviewed.json()) as { review: { status: string } }).review.status;
  for (let i = 0; i < 40 && reviewStatus !== 'pending'; i++) {
    await page.waitForTimeout(150);
    const list = (await (await page.request.get('/api/improvements?status=all&limit=5')).json()) as {
      items: { agent_id: string; status: string }[];
    };
    reviewStatus = list.items.find((item) => item.agent_id === 'content-idea')?.status ?? reviewStatus;
  }
  expect(reviewStatus).toBe('pending');

  await page.goto('/organization');
  await expect(page.getByRole('heading', { name: /1 guidance update ready to review/ })).toBeVisible();
  const card = page.locator('.improvement-card', { hasText: 'Idea miner' });
  await expect(card).toBeVisible();
  await expectAccessible(page);
  await card.getByRole('button', { name: 'Apply to guidance' }).click();
  await expect(page.getByText(/guidance updated/)).toBeVisible();
  await expect(page.locator('.improvement-inbox')).toHaveCount(0);

  await page.locator('.agent-box', { hasText: 'Idea miner' }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByLabel('Your guidance')).toHaveValue(/Make idea titles shorter and more concrete/);
  await expectAccessible(page);
});

test('health is minimal and a rotated tool token can be revoked immediately', async ({ page }) => {
  await signIn(page);
  const health = await page.request.get('/api/health');
  expect(health.status()).toBe(200);
  expect(await health.json()).toEqual({ ok: true, db: true });
  await page.goto('/settings#connect');
  const name = `Rotary tool ${Date.now()}`;
  await page.getByLabel('Tool name').fill(name);
  await page.getByRole('button', { name: 'Create token' }).click();
  await expect(page.getByText('Copy it now, it is not shown again.')).toBeVisible();
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: `Rotate token for ${name}` }).click();
  await expect(page.getByText(`Rotary tool`, { exact: false }).first()).toBeVisible();
  const revoke = page.getByRole('button', { name: `Revoke old token for ${name}` });
  await expect(revoke).toBeVisible();
  await revoke.click();
  await expect(page.getByText('Old token revoked.')).toBeVisible();
  await expect(page.getByRole('button', { name: `Revoke old token for ${name}` })).toHaveCount(0);
  await expectAccessible(page);
});

test('signing out everywhere revokes the session and returns to sign in', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Sign out everywhere' }).click();
  await expect(page.getByLabel(/passcode/i).first()).toBeVisible();
  await expect(page.getByRole('button', { name: 'Sign out' })).toHaveCount(0);
});

// Last, because it removes the data the other tests read.
test('the workspace can be started for real from Settings', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  await page.getByRole('button', { name: 'Start for real' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('Company name').fill('Acme');
  await dialog.getByLabel('Your name').fill('Sam');
  await dialog.getByLabel('I understand this cannot be undone').check();
  await dialog.getByRole('button', { name: 'Start for real' }).click();
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole('heading', { name: 'Connect', exact: true })).toBeVisible();

  // The team starts empty, and the first agent comes from what the website sends.
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Your team is empty' })).toBeVisible();
  await expectAccessible(page);
  await page.goto('/organization');
  await expect(page.getByRole('button', { name: 'Create your own' })).toBeVisible();
  await expectAccessible(page);
  const made = await (await page.request.post('/api/sources', { data: { name: 'Website' } })).json();
  const sent = await page.request.put('/api/connect/v1/manifest', {
    headers: { authorization: `Bearer ${made.token}` },
    data: {
      events: [{ type: 'org.example.contact', department: 'support', description: 'Contact form message' }],
      operations: [
        {
          name: 'email.reply',
          description: 'Email the answer',
          params: { type: 'object', properties: { text: { type: 'string', maxLength: 4000 } } },
        },
      ],
    },
  });
  expect(sent.ok()).toBe(true);
  await page.goto('/settings#connect');
  await expect(page.getByText('No agent yet, so Website keeps these')).toBeVisible();
  await expectAccessible(page);
  await page.getByRole('button', { name: 'Add an agent for Contact form message' }).click();
  await expect(dialog.getByRole('button', { name: /First responder/ })).toContainText('Website sends');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: /First responder/ }).click();
  await expect(dialog.getByLabel('Contact form message')).toBeChecked();
  await expect(dialog.getByLabel('Email the answer')).not.toBeChecked();
  await dialog.getByLabel('Email the answer').check();
  await expect(dialog.getByLabel('Email the answer')).toBeChecked();
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Next' }).click();
  await dialog.getByLabel('Your guidance').fill('Answer parents briefly.');
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Add to my team' }).click();
  await dialog.getByLabel('Example').fill('The opening hours are wrong.');
  await dialog.getByRole('button', { name: 'Try it' }).click();
  await expect(dialog.locator('.artifact-card').first()).toBeVisible({ timeout: 15_000 });
  await expectAccessible(page);
  await dialog.getByRole('button', { name: 'Switch on' }).click();
  await expect(page.getByText('First responder, answers')).toBeVisible();
  await page.goto('/organization');
  await expect(page.locator('.agent-box')).toHaveCount(1);
  await expectAccessible(page);
});
