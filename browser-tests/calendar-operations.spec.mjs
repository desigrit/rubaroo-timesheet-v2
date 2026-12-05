import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('a missing month callback recovers once and accepts the previous year-list format', async ({
  page
}) => {
  let months = 0,
    years = 0,
    releaseFirst;
  const hold = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  await page.route('**/api', async (route) => {
    const { method } = route.request().postDataJSON();
    if (method === 'years') years++;
    if (method !== 'month') return route.continue();
    months++;
    if (months === 1) {
      await hold;
      return route.abort();
    }
    const response = await route.fetch();
    const payload = await response.json();
    delete payload.result.years;
    await route.fulfill({ json: payload });
  });
  await page.goto('/?as=staff-one&view=sheet');
  await expect(page.getByRole('heading', { name: 'December 2026' })).toBeVisible();
  await page.clock.install();
  try {
    await page.locator('#jump').fill('2026-10-01');
    await expect.poll(() => months).toBe(1);
    await page.clock.fastForward(8100);
    await expect(page.getByRole('heading', { name: 'October 2026' })).toBeVisible();
    expect(months).toBe(2);
    expect(years).toBe(1);
  } finally {
    releaseFirst();
  }
});

test('a calendar with two missing replies offers a working retry', async ({ page }) => {
  let attempts = 0,
    release;
  const held = new Promise((resolve) => {
    release = resolve;
  });
  await page.route('**/api', async (route) => {
    if (route.request().postDataJSON().method !== 'month' || ++attempts > 2) return route.continue();
    await held;
    await route.abort();
  });
  await page.goto('/?as=staff-two&view=sheet');
  await expect(page.getByRole('heading', { name: 'December 2026' })).toBeVisible();
  await page.clock.install();
  try {
    await page.locator('#jump').fill('2027-02-01');
    await expect.poll(() => attempts).toBe(1);
    await page.clock.fastForward(8100);
    await expect.poll(() => attempts).toBe(2);
    await page.clock.fastForward(12100);
    await expect(page.getByRole('alert')).toContainText('too long');
    await page.getByRole('button', { name: 'Try again' }).click();
    await expect(page.getByRole('heading', { name: 'February 2027' })).toBeVisible();
  } finally {
    release();
  }
});

test('first calendar uses one request, a revisited month is immediate, leave tags follow selection and the instructions open', async ({
  page
}) => {
  const reads = [];
  page.on('request', (r) => {
    if (r.url().endsWith('/api')) reads.push(r.postDataJSON().method);
  });
  await page.goto('/?as=staff-two&view=sheet');
  await expect(page.getByRole('heading', { name: 'December 2026' })).toBeVisible();
  expect(reads).toEqual(['bootstrap']);
  await page.getByRole('button', { name: 'Previous month' }).click();
  await expect(page.getByRole('heading', { name: 'November 2026' })).toBeVisible();
  await page.getByRole('button', { name: 'Next month' }).click();
  await expect(page.getByRole('heading', { name: 'December 2026' })).toBeVisible();
  expect(reads).toEqual(['bootstrap']);
  const leave = page.locator('.sheet [data-field="leave"][data-date="2026-12-18"]');
  await leave.selectOption('comp:1');
  await expect(leave).toHaveAttribute('data-leave-tone', 'comp');
  await expect(page.locator('[data-status]').first()).toHaveText('All changes saved');
  await page.getByRole('button', { name: 'Instructions', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Earning and using comp-off' })).toBeVisible();
  await expect(page.getByText(/oldest eligible credit first/)).toBeVisible();
  await page.goto('/?as=staff-one&employee=staff-two');
  await expect(page.locator('.sheet [data-row="2026-12-18"] [data-leave-tone=comp]')).toHaveText(
    'Comp Off · half day'
  );
});

test('March financial-year banner and HR calendar work on desktop and mobile', async ({ page }) => {
  await mkdir('test-results/screens', { recursive: true });
  const url = 'http://127.0.0.1:4174/';
  await page.goto(url + '?as=staff-one&view=sheet');
  await expect(page.getByRole('heading', { name: 'March 2027' })).toBeVisible();
  await expect(page.getByRole('complementary', { name: 'Financial year reminder' })).toBeHidden();
  await page.goto(url + '?as=owner');
  const review = page.getByRole('button', { name: 'Review financial year' });
  await expect(page.getByRole('heading', { name: 'Staff balances' })).toBeVisible();
  const sizes = [
    ['laptop', 1440, 900],
    ['phone', 390, 844]
  ];
  async function capture(name) {
    for (const [device, width, height] of sizes) {
      await page.setViewportSize({ width, height });
      await page.evaluate(() => {
        window.scrollTo(0, 0);
        document.activeElement?.blur();
      });
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      await page.screenshot({ path: 'test-results/screens/' + device + '-' + name + '.png' });
    }
  }
  await capture('fy-banner');
  await review.click();
  const title = page.getByRole('heading', { name: 'Financial year', exact: true });
  await expect(title).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Holiday name' }).first()).toHaveValue(
    'Ambedkar Jayanti'
  );
  await expect(review).toBeHidden();
  await expect(page.locator('.holiday-row time').first()).toHaveText('14 Apr 2027');
  await capture('financial-year');
  const bounds = await page
    .locator('.holiday-row')
    .first()
    .evaluate((row) => {
      const [date, name] = [...row.querySelectorAll('input')].map((el) => el.getBoundingClientRect());
      return date.right <= name.left || date.bottom <= name.top;
    });
  expect(bounds).toBe(true);
  await page.getByRole('button', { name: 'Add holiday' }).click();
  await page.locator('[name=holiday-date]').last().fill('2027-08-15');
  await page.locator('[name=holiday-name]').last().fill('Independence Day');
  await page.getByRole('combobox', { name: 'Calendar', exact: true }).selectOption('2026');
  await page.getByRole('combobox', { name: 'Calendar', exact: true }).selectOption('2027');
  await expect(page.locator('[name=holiday-name]').last()).toHaveValue('Independence Day');
  await page.getByRole('button', { name: 'Confirm financial year' }).click();
  await expect(review).toBeHidden();
  await expect(page.getByRole('button', { name: 'Update holidays' })).toBeVisible();
  await expect(page.locator('.year-state')).toHaveAttribute('data-state', 'confirmed');
  await page.locator('.year-state').screenshot({ path: 'test-results/screens/reviewed-state.png' });
  await page.reload();
  await expect(page.getByRole('heading', { name: 'Leaves dashboard' })).toBeVisible();
  await expect(review).toBeHidden();
  await page.goto(url + '?as=staff-one&date=2027-08-15');
  await expect(page.locator('.mobile-form')).toContainText('Independence Day');
});
