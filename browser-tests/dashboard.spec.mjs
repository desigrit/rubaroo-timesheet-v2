import { test, expect } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('the shared dashboard charts the ledger, handles zero earnings and keeps all three leave types usable on a phone', async ({
  page
}) => {
  const examples = [
    ['Ananya Rao', 9, 3, 9, 2, 4, 2, 2],
    ['Farah Khan', 9, 5.5, 9, 4, 3, 3.5, -0.5],
    ['Kabir Das', 6, 1, 8, 2, 1, 0.5, 0.5],
    ['Meera Shah', 9, 4, 9, 1.5, 2, 3, -1],
    ['Nikhil Joshi', 0, 1, 2, 0, 0, 0, 0],
    ['Sara Paul', 9, 6, 9, 3, 5, 4, 2]
  ];
  const dates = [];
  await page.route('**/api', (route) => {
    const { method, params } = route.request().postDataJSON();
    if (method !== 'dashboard') return route.continue();
    dates.push(params.date);
    const result = examples.map(([name, ce, cu, le, lu, oe, ou, available], i) => ({
      person: { id: 'example-' + i, name },
      asOf: params.date,
      casual: ce - cu,
      care: le - lu,
      comp: available,
      detail: {
        casual: { earned: ce, used: cu, adjusted: 0 },
        care: { earned: le, used: lu, adjusted: 0 },
        comp: { earned: oe, used: ou, adjusted: 0, shortfall: Math.max(0, -available) }
      }
    }));
    return route.fulfill({ json: { ok: true, result } });
  });
  await page.goto('/?as=staff-two&view=dashboard&date=2026-12-04');
  const table = page.getByRole('table', { name: 'Staff balances' });
  await expect(table).toBeVisible();
  await expect(page.locator('.date-picker time')).toHaveText('4 Dec 2026');
  await expect(page.locator('.brandmark')).toHaveJSProperty('complete', true);
  expect(await page.locator('.brandmark').evaluate((img) => img.naturalWidth)).toBeGreaterThan(0);
  await expect(page.locator('.summary-bar.bank-casual')).toContainText('20.5 of 42 days');
  await expect(page.locator('.summary-bar.bank-casual')).toContainText('48.8%');
  await expect(table.getByRole('row', { name: /Meera Shah/ })).toContainText('150%');
  await expect(table.getByRole('row', { name: /Nikhil Joshi/ })).toContainText('N/A');
  await mkdir('test-results/screens', { recursive: true });
  await page.screenshot({ path: 'test-results/screens/laptop-dashboard.png', fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  const select = page.getByRole('group', { name: 'Leave type' });
  await select.getByRole('button', { name: 'Comp-off' }).click();
  await expect(
    table.getByRole('row', { name: /Farah Khan/ }).getByText('-0.5', { exact: true })
  ).toBeVisible();
  await expect(table.getByRole('columnheader', { name: 'Earned', exact: true })).toHaveCount(1);
  await page.screenshot({ path: 'test-results/screens/phone-dashboard.png', fullPage: true });
  await page.setViewportSize({ width: 320, height: 720 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
  await table.getByRole('button', { name: 'Balance details for Meera Shah' }).click();
  await expect(page.getByRole('dialog')).toContainText('outstanding shortfall is 1 day.');
  await page.getByRole('button', { name: 'Close dialog', exact: true }).click();
  await expect(table.getByRole('button', { name: 'Balance details for Meera Shah' })).toBeFocused();
  await select.getByRole('button', { name: 'Care leave' }).click();
  expect(dates).toEqual(['2026-12-04']);
  await page.locator('#balance-date').fill('2026-03-31');
  await expect(page.getByText(/Financial year 2025–26/)).toBeVisible();
  await expect(select.getByRole('button', { name: 'Care leave' })).toHaveAttribute(
    'aria-pressed',
    'true'
  );
  expect(dates.at(-1)).toBe('2026-03-31');
});
