import { expect, test } from '@playwright/test';

test.use({ baseURL: 'http://127.0.0.1:4176' });

for (const [role, name] of [
  ['intern', 'Meera Joshi'],
  ['volunteer', 'Kabir Das'],
  ['consultant', 'Sara Paul']
]) {
  test(
    role + ' has a directory with only their own timesheet and the correct leave controls',
    async ({ page, browserName }) => {
      const otherReads = [];
      page.on('request', (request) => {
        if (!request.url().endsWith('/api')) return;
        const { method, params } = request.postDataJSON();
        if (method === 'month' && params.employee !== role) otherReads.push(params.employee);
      });
      if (role === 'volunteer') await page.setViewportSize({ width: 390, height: 844 });
      await page.goto('/?as=' + role + '&view=team');
      const nav = page.getByRole('navigation', { name: 'Main' });
      const team = page.getByRole('table', { name: 'Team directory' });
      await expect(team.locator('[data-person]')).toHaveCount(1);
      await expect(team.getByRole('button', { name: 'Workshop Coordinator' })).toBeDisabled();
      await expect(team.getByRole('button', { name })).toBeEnabled();
      if (browserName === 'chromium')
        await page.screenshot({ path: 'test-results/screens/' + role + '-team.png' });
      await team.getByRole('button', { name }).click();
      await expect(page.getByRole('heading', { name: 'My timesheet', exact: true })).toBeVisible();
      const day = page.locator('[data-field="activities"][data-date="2026-12-04"]:visible');
      await expect(day).toBeVisible();
      const leave = page.locator('[data-field=leave][data-date="2026-12-04"]:visible');
      const dashboard = nav.getByRole('button', { name: 'Dashboard', exact: true });
      if (role === 'intern') {
        await expect(leave.locator('[value="casual:2"]')).toBeDisabled();
        await expect(leave.locator('[value="comp:2"]')).toBeEnabled();
        await expect(leave.locator('[value="care:1"]')).toBeEnabled();
        await dashboard.click();
        const table = page.locator('#staff-balances');
        await expect(table.locator('tbody tr')).toHaveCount(1);
        await expect(table.locator('tbody')).toContainText(name);
        await expect(page.locator('[data-show-bank="care"]')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('.usage-panel,.expiry-summary')).toHaveCount(0);
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 844 });
          await expect(table.getByRole('button', { name: 'Balance details for ' + name })).toBeVisible();
          expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
            width
          );
          if (browserName === 'chromium')
            await page.screenshot({ path: 'test-results/screens/intern-dashboard-' + width + '.png' });
        }
        await page.locator('[data-show-bank="comp"]').click();
        await expect(table.locator('td[data-column-bank="comp"]').first()).toBeVisible();
        await expect(table.locator('tbody tr')).toHaveCount(1);
      } else {
        await expect(dashboard).toHaveCount(0);
        await expect(
          page.locator('[data-field=leave], [data-earned], [data-used], .banknums, .earned-chip')
        ).toHaveCount(0);
        await day.fill('Outreach planning');
        await expect(page.locator('[data-status]:visible')).toHaveText('All changes saved');
        await page.goto('/?as=' + role + '&view=dashboard');
        await expect(page.locator('.home-person')).toHaveText(name);
        await expect(page.locator('.home-entry [data-field=activities]')).toHaveValue(
          'Outreach planning'
        );
        await expect(page.locator('#home-stats > div')).toHaveCount(2);
        await expect(page.locator('main')).not.toContainText(/Leave taken|Comp-off|Leave for/);
        if (browserName === 'chromium')
          await page.screenshot({ path: 'test-results/screens/' + role + '-home.png' });
      }
      await page.goto('/?as=' + role + '&employee=staff-one&date=2026-12-01');
      await expect(page.locator('.home-person')).toHaveText(name);
      await expect(page.locator('main')).not.toContainText('Booked the training room.');
      expect(otherReads).toEqual([]);
    }
  );
}

test('HR can assign the new roles and sees only eligible people in leave tools', async ({ page }) => {
  await page.goto('/?as=hr-team&view=admin');
  const person = page.locator('#admin-person');
  const role = page.locator('#person-form [name=role]');
  await person.selectOption('consultant');
  await expect(role).toHaveValue('consultant');
  await expect(role.locator('option')).toHaveText(['Staff', 'Intern', 'Volunteer', 'Consultant']);
  await role.selectOption('intern');
  await expect(page.locator('#role-description')).toContainText('Probation');
  await expect(page.locator('#person-form [name=probationEnd]')).toBeHidden();
  await role.selectOption('volunteer');
  await page.getByRole('button', { name: 'Save staff changes' }).click();
  await expect(page.locator('#person-form [type="submit"]')).toBeEnabled();
  await page.reload();
  await person.selectOption('consultant');
  await expect(role).toHaveValue('volunteer');
  await role.selectOption('consultant');
  await page.getByRole('button', { name: 'Save staff changes' }).click();
  await expect(page.locator('#person-form [type="submit"]')).toBeEnabled();
  await expect(
    page.locator('#finance-form option[value="consultant"], #finance-form option[value="volunteer"]')
  ).toHaveCount(0);
  await page.getByRole('button', { name: 'Email delivery', exact: true }).click();
  await expect(page.locator('#mail-recipients')).not.toContainText('Sara Paul');
  await expect(page.locator('#mail-recipients')).toContainText('Meera Joshi');
  await page.locator('#mail-kind').selectOption('welcome');
  await expect(page.locator('#mail-recipients')).toContainText('Sara Paul');
});
