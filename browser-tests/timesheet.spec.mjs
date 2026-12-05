import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';
const file = (d) => '[data-date="' + d + '"]',
  cell = (p, d, k) => p.locator('.sheet ' + file(d) + '[data-field="' + k + '"]');
test('staff can reach the Google account chooser from their profile and the blocked-access screen', async ({
  page
}) => {
  await page.goto('/?as=staff-two&view=sheet');
  const profile = page.getByLabel('Google account, staff-two@example.org');
  await profile.click();
  await expect(page.locator('#account-email')).toHaveText('staff-two@example.org');
  const link = page.getByRole('link', { name: 'Switch Google account' });
  const url = new URL(await link.getAttribute('href'));
  expect(url.origin).toBe('https://accounts.google.com');
  expect(url.pathname).toBe('/AccountChooser');
  expect(url.searchParams.get('continue')).toBe('http://127.0.0.1:4173/');
  await page.keyboard.press('Escape');
  await expect(link).toBeHidden();
  await page.route('**/api', (route) =>
    route.fulfill({
      json: {
        ok: false,
        code: 'forbidden',
        message: 'Sign in with an active Rubaroo Workspace account.'
      }
    })
  );
  await page.reload();
  await expect(page.getByRole('link', { name: 'Choose a Google account' })).toHaveAttribute(
    'href',
    url.href
  );
  await expect(page.getByRole('navigation', { name: 'Main' })).toBeHidden();
});
test('laptop edits two days automatically and opens the selected day in one click', async ({ page }) => {
  await page.goto('/?as=staff-one&view=sheet');
  await expect(page.locator('[data-row="2026-12-04"]')).toHaveClass(/selected/);
  await expect(page.getByRole('button', { name: /^Save/ })).toHaveCount(0);
  await expect(cell(page, '2026-12-01', 'checkOut')).toHaveValue('4:30 pm');
  await cell(page, '2026-12-02', 'checkOut').fill('5:00 pm');
  await cell(page, '2026-12-03', 'activities').fill('Ran the school workshop.\nCollected feedback.');
  await cell(page, '2026-12-03', 'checkIn').fill('9:00 am');
  await cell(page, '2026-12-03', 'checkOut').fill('4:30 pm');
  await expect(page.locator('[data-status]').first()).toHaveText('All changes saved');
  await page.reload();
  await expect(cell(page, '2026-12-03', 'activities')).toHaveValue(/Collected feedback/);
  await expect(cell(page, '2026-12-03', 'checkOut')).toHaveValue('4:30 pm');
  await expect(page.locator('.sheet [data-total="2026-12-03"]')).toHaveText('07:30');
  await cell(page, '2026-12-03', 'activities').focus();
  await page.getByRole('button', { name: 'Day editor', exact: true }).click();
  await expect(page.locator('.panelhead h2')).toHaveText(/^Thursday,? 3 December$/);
  await mkdir('test-results/screens', { recursive: true });
  await page.screenshot({ path: 'test-results/screens/laptop-day-editor.png' });
  await page.getByRole('button', { name: 'Calendar', exact: true }).click();
  await page.screenshot({ path: 'test-results/screens/laptop-calendar.png' });
});
test('mobile expands a day, preserves a draft through a failed network save, and persists it', async ({
  page
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/?as=staff-one&view=sheet');
  await expect(page.locator('[data-expand="2026-12-04"]')).toHaveAttribute('aria-expanded', 'true');
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0);
  await page.locator('[data-expand="2026-12-02"]').click();
  await expect(page.locator('.mobile-form [data-field=checkIn]')).toHaveValue('9:15 am');
  let pause = true;
  await page.route('**/api', async (r) => {
    if (r.request().postDataJSON()?.method === 'saveDay' && pause) return r.abort();
    return r.continue();
  });
  await page.locator('.mobile-form textarea[data-field=reflection]').fill('Worked at the school.');
  await expect(page.locator('[data-status]').first()).toContainText(/retrying/);
  await page.locator('[data-expand="2026-12-03"]').click();
  pause = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await expect(page.locator('[data-status]').first()).toHaveText('All changes saved');
  await page.reload();
  await page.locator('[data-expand="2026-12-02"]').click();
  await expect(page.locator('.mobile-form textarea[data-field=reflection]')).toHaveValue(
    'Worked at the school.'
  );
  await mkdir('test-results/screens', { recursive: true });
  await page.screenshot({ path: 'test-results/screens/phone-calendar.png' });
  await page.locator('#jump').fill('2026-12-15');
  const midmonth = page.locator('[data-expand="2026-12-15"]');
  await expect(midmonth).toHaveAttribute('aria-expanded', 'true');
  const before = await midmonth.boundingBox();
  await midmonth.click();
  await expect(midmonth).toHaveAttribute('aria-expanded', 'false');
  expect(Math.abs((await midmonth.boundingBox()).y - before.y)).toBeLessThan(4);
});
test('colleagues have a read-only view, HR has access to corrections and roster', async ({ page }) => {
  await page.goto('/?as=staff-two&view=sheet');
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await page.getByRole('button', { name: 'Workshop Coordinator' }).click();
  await expect(page.locator('h1')).toContainText('Workshop Coordinator');
  await expect(page.getByRole('button', { name: 'Team', exact: true })).toHaveAttribute(
    'aria-current',
    'page'
  );
  await expect(page.getByText('View only', { exact: true })).toBeVisible();
  await expect(page.getByText('All changes saved', { exact: true })).toBeHidden();
  await expect(page.locator('.sheet [data-field]')).toHaveCount(0);
  await expect(page.locator('[data-row="2026-12-01"] .cout')).toHaveText('4:30 pm');
  await page.getByRole('button', { name: 'Leaves dashboard', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Leaves dashboard' })).toBeVisible();
  await expect(page.getByRole('columnheader', { name: 'Comp-off', exact: true })).toBeVisible();
  await page.goto('/?as=hr-team');
  await page.getByRole('button', { name: 'HR', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Staff and access' })).toBeVisible();
});
test('a partial clock edit survives reload and a compact 24-hour time saves in 12-hour format', async ({
  page
}) => {
  await page.goto('/?as=staff-one&view=sheet');
  const time = cell(page, '2026-12-01', 'checkOut');
  await time.fill('19:');
  await time.press('Tab');
  await expect(time).toHaveAttribute('aria-invalid', 'true');
  await page.reload();
  await expect(time).toHaveValue('19:');
  await time.fill('1930');
  await time.press('Tab');
  await expect(time).toHaveValue('7:30 pm');
  await expect(page.locator('[data-status]').first()).toHaveText('All changes saved');
  await page.reload();
  await expect(time).toHaveValue('7:30 pm');
});
