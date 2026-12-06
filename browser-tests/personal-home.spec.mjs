import { expect, test } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
test('Home keeps personal calendar suggestions private, and a tab crosses midnight and resumes several days later', async ({
  page
}) => {
  const saved = [];
  await page.clock.install({ time: new Date('2026-12-04T18:29:00Z') });
  await page.route('**/api', async (route) => {
    const { method, params } = route.request().postDataJSON();
    if (method === 'saveDay') saved.push(params);
    if (method !== 'bootstrap') return route.continue();
    const response = await route.fetch(),
      payload = await response.json();
    payload.result.serverNow = '2026-12-04T18:29:00Z';
    return route.fulfill({ json: payload });
  });
  await page.goto('/?as=staff-two');
  await expect(page.locator('#home-date')).toHaveAttribute('datetime', '2026-12-04');
  await page.getByRole('button', { name: /^Add .*Programme planning/ }).click();
  await expect(page.locator('[data-field=activities]')).toHaveValue(/Programme planning/);
  await page.clock.fastForward(1700);
  await expect
    .poll(() =>
      saved.some((s) => s.date === '2026-12-04' && s.patch.activities.includes('Programme planning'))
    )
    .toBe(true);
  await mkdir('test-results/screens', { recursive: true });
  await page.screenshot({ path: 'test-results/screens/personal-home-desktop.png', fullPage: true });
  await page.clock.fastForward(60000);
  await expect(page.locator('#home-date')).toHaveAttribute('datetime', '2026-12-05');
  await page.clock.fastForward(3 * 86400000);
  await page.evaluate(() => window.dispatchEvent(new Event('focus')));
  await expect(page.locator('#home-date')).toHaveAttribute('datetime', '2026-12-08');
  await expect(page.locator('[data-field=activities]')).not.toHaveValue(/Programme planning/);
  await page.setViewportSize({ width: 390, height: 844 });
  await page.screenshot({ path: 'test-results/screens/personal-home-phone.png', fullPage: true });
  await page.getByRole('navigation').getByRole('button', { name: 'Team', exact: true }).click();
  await page.getByRole('button', { name: 'Workshop Coordinator' }).click();
  await expect(page.locator('[data-meetings]')).toHaveCount(0);
});
test('HR composes, reviews and records email for a selected recipient and can edit automation', async ({
  page
}) => {
  await page.goto('/?as=hr-team&view=admin');
  await page.getByRole('button', { name: 'Email delivery' }).click();
  await page.locator('#recipient-picker summary').click();
  await page.getByRole('checkbox', { name: 'Programme Associate' }).check();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.getByRole('button', { name: 'Review email' }).click();
  await expect(page.getByRole('dialog')).toContainText('1 person');
  await page.getByRole('button', { name: 'Queue email' }).click();
  await expect(page.locator('#mail-log')).toContainText('Sent by HR');
  await page.getByRole('button', { name: 'Automation', exact: true }).click();
  await expect(page.locator('#schedule-annual')).toContainText('Day in April');
  await mkdir('test-results/screens', { recursive: true });
  await page.screenshot({ path: 'test-results/screens/hr-email-automation.png', fullPage: true });
});
test('a colleague exports a real PDF for the selected year', async ({ page }) => {
  await page.goto('/?as=staff-two&employee=staff-one&date=2026-06-01');
  await page.locator('#export-menu summary').click();
  const download = page.waitForEvent('download');
  await page.getByRole('button', { name: 'PDF (.pdf)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toMatch(/Workshop Coordinator.*2026-27\.pdf$/);
  const bytes = await readFile(await file.path());
  expect(bytes.subarray(0, 5).toString()).toBe('%PDF-');
  expect(bytes.length).toBeGreaterThan(5000);
});
