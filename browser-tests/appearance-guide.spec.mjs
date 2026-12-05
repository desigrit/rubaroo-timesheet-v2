import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('display mode follows the device, persists locally per account and updates other tabs', async ({
  page,
  context,
  browserName
}) => {
  await page.emulateMedia({ colorScheme: 'dark', reducedMotion: 'reduce' });
  await page.goto('/?as=staff-one');
  const settings = page.getByRole('button', { name: 'Appearance settings' });
  await settings.click();
  const screen = page.locator('html');
  await expect(screen).toHaveAttribute('data-tone', 'dark');
  const dialog = page.getByRole('dialog', { name: 'Appearance' });
  await expect(dialog.getByRole('radio', { name: 'System' })).toBeChecked();
  await page.emulateMedia({ colorScheme: 'light', reducedMotion: 'reduce' });
  await expect(screen).toHaveAttribute('data-tone', 'light');
  await dialog.getByText('Dark', { exact: true }).click();
  await dialog.getByText('Jamun', { exact: true }).click();
  await expect(screen).toHaveAttribute('data-tone', 'dark');
  await expect(screen).toHaveAttribute('data-palette', 'jamun');
  await mkdir('test-results/screens', { recursive: true });
  if (browserName === 'chromium')
    await page.screenshot({ path: 'test-results/screens/appearance-dark-jamun.png' });
  await page.keyboard.press('Escape');
  await expect(settings).toBeFocused();
  await page.reload();
  await expect(screen).toHaveAttribute('data-palette', 'jamun');
  await expect(screen).toHaveAttribute('data-tone', 'dark');
  const another = await context.newPage();
  await another.goto('/?as=staff-one');
  await another.getByRole('button', { name: 'Appearance settings' }).click();
  await another.getByText('Gulmohar', { exact: true }).click();
  await expect(screen).toHaveAttribute('data-palette', 'gulmohar');
  await another.close();
  await page.goto('/?as=staff-two');
  await expect(screen).toHaveAttribute('data-palette', 'rubaroo');
  await expect(screen).toHaveAttribute('data-tone', 'light');
  await settings.click();
  await dialog.getByRole('radio', { name: 'System' }).focus();
  await page.keyboard.press('ArrowRight');
  await expect(dialog.getByRole('radio', { name: 'Light', exact: true })).toBeChecked();
  await page.keyboard.press('Escape');
  await page.goto('/?as=staff-one');
  await expect(screen).toHaveAttribute('data-palette', 'gulmohar');
});

test('the illustrated guide keeps the active policy, HR notes and a working clock example', async ({
  page,
  browserName
}) => {
  const methods = [];
  await page.route('**/api', async (route) => {
    const { method } = route.request().postDataJSON();
    methods.push(method);
    if (method !== 'bootstrap') return route.continue();
    const response = await route.fetch(),
      payload = await response.json();
    payload.result.rules = { ...payload.result.rules, expiryDays: 73, halfMinutes: 195 };
    payload.result.instructions = 'Bring the outreach register on Friday.';
    await route.fulfill({ json: payload });
  });
  await page.goto('/?as=staff-one&view=instructions');
  await expect(page.getByRole('heading', { name: 'Your timesheet field guide' })).toBeVisible();
  await expect(page.locator('.guide-art')).toHaveCount(5);
  await expect(page.getByText(/73 days after/)).toBeVisible();
  await expect(page.getByText(/3 hours 15 minutes/)).toBeVisible();
  await expect(page.getByText('Bring the outreach register on Friday.')).toBeVisible();
  await mkdir('test-results/screens', { recursive: true });
  if (browserName === 'chromium')
    await page.screenshot({ path: 'test-results/screens/stick-figure-guide-desktop.png' });
  const clock = page.getByLabel('Try a time');
  for (const [value, result] of [
    ['noon', '12:00 pm'],
    ['7:30p', '7:30 pm'],
    ['25:99', 'Try 1930, 7:30p or noon.'],
    ['', 'Type a time to try it.']
  ]) {
    await clock.fill(value);
    await expect(page.locator('#guide-clock-result')).toHaveText(result);
  }
  await clock.fill('1930');
  await page.getByRole('button', { name: 'Use comp-off' }).click();
  await expect(page.getByRole('heading', { name: 'Earning and using comp-off' })).toBeFocused();
  expect(methods).toEqual(['bootstrap']);
  for (const w of [390, 320]) {
    await page.setViewportSize({ width: w, height: 844 });
    await page.evaluate(() => scrollTo(0, 0));
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(w);
    if (browserName === 'chromium' && w === 390)
      await page.screenshot({ path: 'test-results/screens/stick-figure-guide-phone.png' });
  }
});

test('the compact calendar keeps India today marked and shows leave and actual earnings ahead of hours', async ({
  page,
  browserName
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  // Use the isolated server to exercise ledger acknowledgements without editing another test's dates.
  await page.goto('http://127.0.0.1:4175/?as=staff-one&date=2026-12-05');
  const row = page.locator('[data-expand="2026-12-05"]');
  const today = page.locator('.mobile-row[aria-current=date]');
  await expect(today).toHaveAttribute('data-expand', '2026-12-04');
  await expect(today).toContainText('Today');
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  const form = page.locator('.mobile-form');
  await form.locator('[data-field=checkIn]').fill('0900');
  await form.locator('[data-field=checkOut]').fill('1200');
  await expect(row.locator('.earned-chip')).toContainText('+½ comp-off');
  await form.locator('[data-field=leave]').selectOption('care:1');
  await expect(row.locator('[data-row-leave]')).toContainText('Care');
  await form.locator('[data-field=checkOut]').fill('1400');
  await expect(row.locator('.earned-chip')).toContainText('+1 comp-off');
  await expect(row.locator('.row-summary')).toContainText('05:00');
  await row.click();
  await expect(row).toHaveAttribute('aria-expanded', 'false');
  for (const width of [720, 390, 320]) {
    await page.setViewportSize({ width, height: 844 });
    const boxes = await Promise.all(
      ['.leave-chip', '.earned-chip', '.row-summary'].map((s) => row.locator(s).boundingBox())
    );
    expect(boxes[0].x + boxes[0].width).toBeLessThanOrEqual(boxes[1].x + 1);
    expect(boxes[1].x + boxes[1].width).toBeLessThanOrEqual(boxes[2].x + 1);
    expect(boxes[2].x + boxes[2].width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
    const clipped = await row.locator('.leave-chip').evaluate((el) => getComputedStyle(el).textOverflow);
    expect(clipped).toBe('ellipsis');
    if (browserName === 'chromium' && width === 390)
      await page.screenshot({ path: 'test-results/screens/mobile-calendar-credit.png' });
  }
  await expect(today).toHaveAttribute('aria-current', 'date');
  await expect(page.locator('[data-expand="2026-12-01"] .earned-chip')).toHaveCount(0);
});
