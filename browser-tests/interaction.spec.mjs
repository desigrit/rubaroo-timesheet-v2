import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('one shared address opens the signed-in timesheet, and the date stays visible across a wide calendar', async ({
  page
}) => {
  await page.setViewportSize({ width: 768, height: 900 });
  for (const account of ['staff-one', 'staff-two']) {
    await page.goto('/?as=' + account);
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
    await page.getByRole('navigation').getByRole('button', { name: 'My timesheet' }).click();
    await expect(page.getByRole('heading', { name: 'My timesheet' })).toBeVisible();
    await expect(page.getByLabel('Google account, ' + account + '@example.org')).toBeVisible();
    const recorded = page.locator('.sheet [data-date="2026-12-01"][data-field="checkIn"]');
    await expect(recorded).toHaveValue(account === 'staff-one' ? '9:00 am' : '');
  }
  const table = page.getByRole('region', { name: 'Monthly timesheet' });
  const date = table.locator('[data-row="2026-12-04"] td').first();
  const before = await date.boundingBox();
  await table.evaluate((el) => {
    el.scrollLeft = 280;
  });
  expect(await table.evaluate((el) => el.scrollLeft)).toBeGreaterThan(100);
  expect(Math.abs((await date.boundingBox()).x - before.x)).toBeLessThan(2);
  await expect(page.locator('#jump + time')).toHaveText('4 Dec 2026');
  const next = page.getByRole('button', { name: 'Next month', exact: true });
  await next.focus();
  await next.press('Enter');
  await expect(page.getByRole('heading', { name: 'January 2027' })).toBeVisible();
  await expect(next).toBeFocused();
  await page.getByRole('button', { name: 'Previous month', exact: true }).click();
  await expect(page.locator('#jump + time')).toHaveText('1 Dec 2026');
  await page.goto('/?as=owner');
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'Leaves dashboard' })).toBeVisible();
});

test('a long dialog keeps its X in reach, restores focus, and allows a pending autosave to finish', async ({
  page,
  browserName
}) => {
  await page.setViewportSize({ width: 320, height: 550 });
  let releaseSave, requestStarted;
  const waitForSave = new Promise((resolve) => {
    requestStarted = resolve;
  });
  const holdSave = new Promise((resolve) => {
    releaseSave = resolve;
  });
  await page.route('**/api', async (route) => {
    const { method } = route.request().postDataJSON();
    if (method === 'bootstrap') {
      const response = await route.fetch();
      const payload = await response.json();
      payload.result.instructions = Array.from(
        { length: 70 },
        (_, i) => 'Day ' + (i + 1) + '. Record the activity and the hours worked.'
      ).join('\n');
      return route.fulfill({ json: payload });
    }
    if (method === 'saveDay') {
      requestStarted();
      await holdSave;
    }
    return route.continue();
  });
  await page.goto('/?as=staff-two&date=2026-12-07');
  const row = page.locator('[data-expand="2026-12-08"]');
  await row.focus();
  await row.press('Enter');
  await expect(row).toBeFocused();
  await page.keyboard.press('Tab');
  await expect(page.locator('.mobile-form [data-field="checkIn"]')).toBeFocused();
  const reflection = page.locator('.mobile-form [data-field="reflection"]');
  const note = 'Facilitated the school session on ' + browserName + '.';
  await reflection.fill(note);
  await waitForSave;
  const trigger = page.getByRole('button', { name: 'Staff instructions' });
  await trigger.click();
  const dialog = page.getByRole('dialog', { name: 'Staff instructions' });
  const close = dialog.getByRole('button', { name: 'Close dialog' });
  await expect(close).toBeFocused();
  await expect(close).toHaveText('');
  const header = await close.boundingBox();
  const bounds = await dialog.boundingBox();
  expect(header.width).toBeGreaterThanOrEqual(44);
  expect(header.height).toBeGreaterThanOrEqual(44);
  expect(bounds.x + bounds.width - header.x - header.width).toBeLessThan(20);
  expect(header.y - bounds.y).toBeLessThan(16);
  await close.press('Tab');
  const body = dialog.getByRole('region', { name: 'Staff instructions' });
  await expect(body).toBeFocused();
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  expect(await body.evaluate((el) => el.scrollTop)).toBeGreaterThan(100);
  expect((await close.boundingBox()).y).toBe(header.y);
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  await expect(trigger).toBeFocused();
  releaseSave();
  await expect(page.locator('[data-status]')).toHaveText('All changes saved');
  await trigger.click();
  await close.click();
  await expect(trigger).toBeFocused();
  await page.goto('/?date=2026-12-08');
  await expect(reflection).toHaveValue(note);
  await page.setViewportSize({ width: 390, height: 320 });
  await reflection.scrollIntoViewIfNeeded();
  await expect(reflection).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});

test('closing an edit conflict or a delivery review with X or Escape leaves its decision pending', async ({
  page
}) => {
  let saves = 0,
    retries = 0;
  await page.route('**/api', async (route) => {
    const { method, params } = route.request().postDataJSON();
    if (method === 'saveDay') {
      saves++;
      return route.fulfill({
        json: {
          ok: true,
          result: {
            conflict: true,
            fields: ['activities'],
            entry: { fields: { activities: 'Already recorded' } }
          }
        }
      });
    }
    if (method === 'admin') {
      const response = await route.fetch();
      const payload = await response.json();
      payload.result.mail = [
        { id: 'held', kind: 'Monthly summary', employee: 'staff-two', state: 'uncertain' }
      ];
      return route.fulfill({ json: payload });
    }
    if (method === 'retryMail') {
      retries++;
      return route.fulfill({ json: { ok: true, result: {} } });
    }
    return route.continue();
  });
  await page.goto('/?as=staff-two&view=sheet');
  await page.locator('.sheet [data-date="2026-12-09"][data-field="activities"]').fill('My update');
  const review = page.getByRole('button', { name: 'Review edits' });
  await review.click();
  const conflict = page.getByRole('dialog', { name: 'Pending edits' });
  await expect(conflict).toContainText('Already recorded');
  await conflict.getByRole('button', { name: 'Close dialog' }).click();
  await expect(review).toBeFocused();
  await review.press('Enter');
  await expect(conflict).toContainText('My update');
  await page.keyboard.press('Escape');
  expect(saves).toBe(1);
  await page.goto('/?as=hr-team');
  await page.getByRole('button', { name: 'HR', exact: true }).click();
  await page.getByRole('button', { name: 'Email delivery', exact: true }).click();
  await page.getByRole('button', { name: 'History', exact: true }).click();
  const delivery = page.getByRole('button', { name: 'Review delivery' });
  await delivery.click();
  const confirmation = page.getByRole('dialog', { name: 'Check sent mail' });
  await expect(confirmation.getByRole('button', { name: 'Close dialog' })).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(delivery).toBeFocused();
  expect(retries).toBe(0);
});

test('team and HR stay within the phone viewport and monthly leave details stay readable', async ({
  page,
  browserName
}) => {
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto('/?as=hr-team');
  await page.getByRole('button', { name: 'Team', exact: true }).click();
  await expect(page.getByRole('table', { name: 'Team directory' })).toBeVisible();
  await page.getByRole('button', { name: 'Workshop Coordinator' }).click();
  await expect(page.getByText('View only', { exact: true })).toBeVisible();
  await page.getByLabel('Reason for HR corrections').fill('Verified with staff');
  await page.getByLabel('Reason for HR corrections').press('Tab');
  await expect(page.getByText('View only', { exact: true })).toHaveCount(0);
  await expect(page.locator('.mobile-form [data-field="activities"]')).toBeEditable();
  await page.getByRole('button', { name: 'HR', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Staff and access' })).toBeVisible();
  await page.getByRole('combobox', { name: 'HR section', exact: true }).selectOption('history');
  await page.getByRole('button', { name: 'Show recent changes' }).click();
  await expect(page.getByRole('region', { name: 'Correction history records' })).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await page.getByRole('button', { name: 'Leaves dashboard', exact: true }).click();
  const details = page.getByRole('button', { name: /Balance details for/ }).first();
  await details.click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByRole('heading', { name: 'Comp-off' })).toBeVisible();
  await expect(dialog.getByText('Available', { exact: true })).toHaveCount(3);
  expect(await dialog.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  if (browserName === 'chromium') {
    await mkdir('test-results/screens', { recursive: true });
    await page.screenshot({ path: 'test-results/screens/phone-balance-details.png' });
  }
  await page.keyboard.press('Escape');
  await expect(details).toBeFocused();
});
