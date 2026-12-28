import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';

async function signIn(page: Page) {
  await page.goto('/');
  await page
    .getByLabel(/passcode/i)
    .first()
    .fill('e2e-passcode');
  await page.getByRole('button', { name: /sign in|open|enter|unlock/i }).click();
  await expect(page.getByRole('navigation', { name: 'Workspace' })).toBeVisible();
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
  for (const path of ['/', '/organization', '/runs', '/approvals', '/schedule', '/performance', '/settings']) {
    await page.goto(path);
    await expect(page.locator('h1')).toBeVisible();
    await page.waitForLoadState('networkidle');
    await expectAccessible(page);
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth),
      path,
    ).toBeLessThanOrEqual(0);
  }
  expect(errors).toEqual([]);
});

test('a refund request is held, approved, and recorded', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  await page.locator('.dept-agent-row', { hasText: 'First responder' }).click();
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
  const opener = page.locator('.dept-agent-row').first();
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

test('a signal sent from the dashboard starts agents', async ({ page }) => {
  await signIn(page);
  await page.getByRole('button', { name: 'Send a signal' }).first().click();
  await page.getByRole('button', { name: 'Send signal' }).click();
  await expect(page.getByText(/Signal sent\. \d+ agents? started\./)).toBeVisible();
});

test('department notes are saved and shown to its agents', async ({ page }) => {
  await signIn(page);
  await page.goto('/organization');
  const card = page.locator('#dept-card-support');
  await card.getByText('Reference notes').click();
  await card.getByLabel('Support reference notes').fill('Refunds are allowed for 30 days.');
  await card.getByRole('button', { name: 'Save notes' }).click();
  await expect(page.getByText('Support notes saved.')).toBeVisible();
  await card.getByRole('button', { name: /First responder/ }).click();
  const drawer = page.getByRole('dialog');
  await expect(drawer.getByText('Your Support reference notes.')).toBeVisible();
  await page.screenshot({ path: '/tmp/opencode/agent-panel.png' });
  await card.screenshot({ path: '/tmp/opencode/dept-card.png' });
  const results = await new AxeBuilder({ page }).include('[role="dialog"]').analyze();
  expect(results.violations).toEqual([]);
});

// Last, because it removes the data the other tests read.
test('demo data can be removed from Settings', async ({ page }) => {
  await signIn(page);
  await page.goto('/settings');
  page.on('dialog', (dialog) => dialog.accept());
  await page.getByRole('button', { name: 'Remove demo data' }).click();
  await expect(page.getByText('Demo data removed.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Remove demo data' })).toHaveCount(0);
});
