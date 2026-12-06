import { test, expect } from '@playwright/test';
import { mkdir, readFile } from 'node:fs/promises';
import { strFromU8, unzipSync } from 'fflate';

test('staff download a colleague’s selected financial year as an Excel workbook on a phone', async ({
  page
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:4174/test-embed');
  const app = page.frameLocator('iframe[title="Timesheet"]');
  await expect(app.getByText('View only', { exact: true })).toBeVisible();
  const download = page.waitForEvent('download');
  await app.locator('#export-menu summary').click();
  await app.getByRole('button', { name: 'Excel (.xlsx)' }).click();
  const file = await download;
  expect(file.suggestedFilename()).toBe('Workshop Coordinator - Timesheet FY 2026-27.xlsx');
  const target = info.outputPath('staff-workbook.xlsx');
  await mkdir(info.outputDir, { recursive: true });
  await file.saveAs(target);
  const repeat = page.waitForEvent('download');
  await app.getByRole('link', { name: 'Download the Excel file' }).click();
  expect((await repeat).suggestedFilename()).toBe(file.suggestedFilename());
  const sheet = strFromU8(unzipSync(new Uint8Array(await readFile(target)))['xl/worksheets/sheet1.xml']);
  expect(sheet).toContain('Planned the December programme.');
  expect(sheet).toContain('1 April 2026 to 31 March 2027');
  await expect(app.locator('body')).toHaveJSProperty('scrollWidth', 390);
});

test('HR downloads a backup, uploads it, reviews verification, and explicitly restores the live test app', async ({
  page
}, info) => {
  const base = 'http://127.0.0.1:4175/';
  await page.goto(base + '?as=hr-team&view=admin');
  await page.getByRole('button', { name: 'Backup and restore', exact: true }).click();
  await expect(page.getByRole('link', { name: 'Open backup folder in Drive' })).toBeVisible();
  await page.getByRole('button', { name: 'View backups' }).click();
  const download = page.waitForEvent('download');
  await page
    .getByRole('button', { name: /Download backup from/ })
    .first()
    .click();
  const file = await download;
  const path = info.outputPath('timesheet-backup.zip');
  await mkdir(info.outputDir, { recursive: true });
  await file.saveAs(path);
  await expect(page.getByRole('link', { name: 'Download the backup ZIP' })).toBeVisible();
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Restore backup', exact: true }).click();
  await page.getByLabel('Backup ZIP file').setInputFiles(path);
  const confirm = page.getByRole('button', { name: 'Restore live timesheets' });
  await expect(confirm).toBeVisible();
  await page.keyboard.press('Escape');
  await page.reload();
  await page.getByRole('button', { name: 'Backup and restore', exact: true }).click();
  await page.getByRole('button', { name: 'Restore backup', exact: true }).click();
  await expect(confirm).toBeVisible();
  await confirm.click();
  await page.getByRole('link', { name: 'Open restored timesheet' }).click();
  await expect(page.getByRole('heading', { name: 'Home', exact: true })).toBeVisible();
  await page.goto(base + '?as=staff-one&date=2026-12-01');
  await expect(page.locator('.sheet [data-date="2026-12-01"][data-field="activities"]')).toContainText(
    'Planned the December programme.'
  );
});
