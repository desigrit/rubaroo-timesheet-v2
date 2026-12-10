import { expect, test } from '@playwright/test';
import { mkdir } from 'node:fs/promises';

test('Pride colours all six routes in light and dark at desktop and phone widths', async ({
  page,
  browserName
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/?as=hr-team&view=home');
  const settings = page.getByRole('button', { name: 'Appearance settings' });
  const dialog = page.getByRole('dialog', { name: 'Appearance' });
  const nav = page.getByRole('navigation', { name: 'Main' });
  await settings.click();
  await dialog.getByRole('radio', { name: 'Pride', exact: true }).check();
  await dialog.getByText('Light', { exact: true }).click();
  await page.keyboard.press('Escape');
  const routeHeaders = [
    ['home', '.home-intro'],
    ['sheet', '.sheet-heading'],
    ['team', '.team-page > h1'],
    ['dashboard', '.dashboard-heading'],
    ['instructions', '.guide-cover'],
    ['admin', '.hr-page > h1']
  ];
  await mkdir('test-results/screens', { recursive: true });
  for (const [mode, width] of [
    ['light', 1440],
    ['dark', 390]
  ]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 880 });
    if (mode === 'dark') {
      await settings.click();
      await dialog.getByText('Dark', { exact: true }).click();
      await page.keyboard.press('Escape');
    }
    const colours = await nav
      .locator('button:visible')
      .evaluateAll((items) => items.map((e) => getComputedStyle(e).color));
    expect(new Set(colours).size).toBe(6);
    for (const [route, selector] of routeHeaders) {
      await nav.locator('[data-page="' + route + '"]').click();
      const head = page.locator(selector);
      await expect(head).toBeVisible();
      await expect(head).toHaveCSS('background-image', /radial-gradient/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      if (route === 'home') {
        const stats = await page
          .locator('#home-stats > div')
          .evaluateAll((items) => items.map((e) => getComputedStyle(e).backgroundColor));
        expect(new Set(stats).size).toBe(3);
      }
      if (browserName === 'chromium' && ['home', 'sheet', 'dashboard', 'instructions'].includes(route))
        await page.screenshot({ path: 'test-results/screens/pride-' + mode + '-' + route + '.png' });
    }
  }
  await page.setViewportSize({ width: 320, height: 780 });
  await nav.locator('[data-page="sheet"]').click();
  await page.locator('#export-menu summary').click();
  await expect(page.getByRole('button', { name: 'New Google Sheet' })).toBeInViewport();
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(320);
});

test('New Google Sheet is first and a lost response retries the same colleague and year', async ({
  page,
  context
}) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await context.route('https://docs.google.com/**', (route) =>
    route.fulfill({ contentType: 'text/html', body: '<title>Exported sheet</title>' })
  );
  const requests = [];
  await page.route('**/api', async (route) => {
    const { method, params } = route.request().postDataJSON();
    if (method !== 'exportTimesheet' || params.format !== 'sheets') return route.continue();
    const saved = await route.fetch();
    requests.push(params);
    if (requests.length === 1)
      return route.fulfill({
        json: { ok: false, code: 'temporary', message: 'Google timed out. Try again.' }
      });
    return route.fulfill({ response: saved });
  });
  await page.goto('/?as=staff-two&employee=staff-one&date=2026-12-01');
  await expect(page.getByText('View only', { exact: true })).toBeVisible();
  const menu = page.locator('#export-menu');
  const openMenu = () => menu.locator('summary').click();
  await openMenu();
  await expect(menu.getByRole('button')).toHaveText(['New Google Sheet', 'Excel (.xlsx)', 'PDF (.pdf)']);
  await menu.getByRole('button', { name: 'New Google Sheet' }).click();
  await expect(page.locator('#sheet-export-ready')).toContainText('Google timed out');
  const opened = page.waitForEvent('popup');
  await page.getByRole('button', { name: 'Try again', exact: true }).click();
  const sheet = await opened;
  await expect(sheet).toHaveTitle('Exported sheet');
  const link = page.getByRole('link', { name: 'Open Google Sheet' });
  await expect(link).toHaveAttribute(
    'href',
    /^https:\/\/docs\.google\.com\/spreadsheets\/d\/sheet-.*\/edit\?authuser=staff-two%40example.org$/
  );
  await expect(link).toHaveAttribute('target', '_blank');
  expect(requests[0].request).toBe(requests[1].request);
  expect(requests[0].year).toBe(2026);
  expect(requests[0].employee).toBe('staff-one');
  const original = await link.getAttribute('href');
  expect(sheet.url()).toBe(original);
  await sheet.close();
  await page.evaluate(() => {
    window.open = () => null;
  });
  await openMenu();
  await menu.getByRole('button', { name: 'New Google Sheet' }).click();
  await expect(link).not.toHaveAttribute('href', original);
  expect(requests[2].request).not.toBe(requests[0].request);
});
test('navigation holds its position and HR can edit leave types and select email recipients', async ({
  page
}) => {
  await page.goto('/?as=hr-team&view=admin');
  await expect(page.getByRole('heading', { name: 'Staff and access' })).toBeVisible();
  const measure = () =>
    page.evaluate(() =>
      ['header', '#tabs', '#fy', '#appearance-trigger'].map((sel) => {
        const r = document.querySelector(sel).getBoundingClientRect();
        return [r.x, r.y, r.width, r.height].map(Math.round);
      })
    );
  const initial = await measure();
  for (const name of ['Dashboard', 'Instructions', 'Team', 'HR']) {
    const nav = page
      .getByRole('navigation', { name: 'Main' })
      .getByRole('button', { name, exact: true });
    await nav.click();
    await expect(nav).toHaveAttribute('aria-current', 'page');
    expect(await measure()).toEqual(initial);
  }
  await expect(page.locator('.header-year')).not.toContainText('Financial year');
  await expect(page.getByText('Original workbook values', { exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Backup and restore' })).toBeVisible();
  await page.getByRole('button', { name: 'Leave rules', exact: true }).click();
  const originalRows = await page.locator('.leave-type-row').count();
  await page.getByRole('button', { name: 'Add leave type', exact: true }).click();
  const row = page.locator('.leave-type-row').last();
  await row.getByRole('textbox').fill('Study Leave');
  await row.getByRole('button').click();
  await expect(page.locator('.leave-type-row')).toHaveCount(originalRows);
  await page.getByRole('button', { name: 'Email delivery', exact: true }).click();
  await page.getByLabel('Choose recipients').click();
  await page.getByLabel('Find staff').fill('Workshop');
  await expect(page.getByLabel('Programme Associate', { exact: true })).toBeHidden();
  await page.getByLabel('Workshop Coordinator', { exact: true }).check();
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Remove Workshop Coordinator' })).toBeVisible();
  await page.getByLabel('Choose recipients').click();
  await page.getByLabel(/^All staff/).check();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('button', { name: 'Remove all recipients' })).toBeVisible();
  await page.getByRole('button', { name: 'Remove all recipients' }).click();
  await expect(page.locator('#recipient-summary')).toHaveText('Choose recipients');
});

test('staff details stay together, reflow on phones and save as one form', async ({
  page,
  browserName
}) => {
  const writes = [];
  page.on('request', (request) => {
    if (request.method() === 'POST' && new URL(request.url()).pathname === '/api') {
      const call = request.postDataJSON();
      if (call.method === 'person') writes.push(call.params.person);
    }
  });
  await page.goto('http://127.0.0.1:4175/?as=hr-team&view=admin');
  const form = page.getByRole('form', { name: 'Staff details' });
  const field = (name) => form.locator('[name="' + name + '"]');
  await expect(form.locator('legend')).toHaveText(['Profile', 'Employment', 'Reporting', 'Access']);
  for (const title of ['Profile', 'Employment', 'Reporting', 'Access'])
    await expect(form.getByRole('group', { name: title, exact: true })).toBeVisible();
  await expect(form.getByRole('button')).toHaveCount(1);
  await form.getByRole('button', { name: 'Add staff member' }).click();
  await expect(field('name')).toBeFocused();
  expect(writes).toHaveLength(0);
  await field('name').fill('Meera Rao');
  await field('email').fill('meera.rao@example.org');
  await field('birthday').fill('1993-08-17');
  await field('anniversary').fill('2021-02-14');
  await field('position').fill('Youth Programme Facilitator');
  await field('joined').fill('2026-11-10');
  await field('probationEnd').fill('2027-02-10');
  await field('supervisorName').fill('Dev Shah');
  await field('supervisor').fill('dev.shah@example.org');
  await field('mentor').fill('Asha Iyer');
  await expect(field('ended')).toBeHidden();
  await expect(field('role')).toBeEnabled();
  await expect(field('role').locator('option')).toHaveText([
    'Staff',
    'Intern',
    'Volunteer',
    'Consultant'
  ]);
  for (const width of [1440, 900, 390, 320]) {
    await page.setViewportSize({ width, height: 880 });
    const geometry = await form.evaluate((el) => {
      const cell = (name) =>
        el
          .querySelector('[name="' + name + '"]')
          .closest('label')
          .getBoundingClientRect();
      const pairs = [
        ['name', 'email'],
        ['birthday', 'anniversary'],
        ['position', 'employmentType'],
        ['joined', 'probationEnd'],
        ['supervisorName', 'supervisor']
      ];
      return {
        pairs: pairs.map(([a, b]) => {
          const first = cell(a),
            second = cell(b);
          return {
            sideBySide: Math.abs(first.y - second.y) < 2 && first.right <= second.left,
            stacked: Math.abs(first.x - second.x) < 2 && first.bottom <= second.top
          };
        }),
        wide: el.clientWidth >= 32 * parseFloat(getComputedStyle(document.documentElement).fontSize),
        pageWidth: document.documentElement.scrollWidth
      };
    });
    expect(geometry.pageWidth).toBeLessThanOrEqual(width);
    if (width === 1440) expect(geometry.wide).toBe(true);
    if (width <= 390) expect(geometry.wide).toBe(false);
    for (const pair of geometry.pairs) expect(geometry.wide ? pair.sideBySide : pair.stacked).toBe(true);
    if (browserName === 'chromium' && [1440, 390].includes(width)) {
      await mkdir('test-results/screens', { recursive: true });
      await page.evaluate(() => {
        document.activeElement.blur();
        window.scrollTo({ top: 0, behavior: 'instant' });
      });
      await page.screenshot({
        path: 'test-results/screens/staff-form-' + (width === 1440 ? 'desktop' : 'phone') + '.png',
        fullPage: true
      });
    }
  }
  await field('employmentType').selectOption('active');
  await expect(field('probationEnd')).toBeHidden();
  await expect(field('ended')).toBeHidden();
  await field('employmentType').selectOption('inactive');
  await field('ended').fill('2026-12-01');
  await field('hasTimesheet').uncheck();
  await field('mentor').press('Enter');
  await expect(form.getByRole('button', { name: 'Save staff changes' })).toBeVisible();
  const person = await page.locator('#admin-person').inputValue();
  expect(person).toBeTruthy();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toMatchObject({
    name: 'Meera Rao',
    email: 'meera.rao@example.org',
    joined: '2026-11-10',
    employmentType: 'inactive',
    ended: '2026-12-01',
    role: 'staff',
    hasTimesheet: false,
    supervisorName: 'Dev Shah',
    mentor: 'Asha Iyer'
  });
  await field('mentor').fill('Priya Nair');
  const saved = page.waitForResponse(
    (r) => r.url().endsWith('/api') && r.request().postDataJSON()?.method === 'person'
  );
  await form.getByRole('button', { name: 'Save staff changes' }).click();
  const response = await saved;
  expect((await response.json()).ok).toBe(true);
  await page.reload();
  await page.locator('#admin-person').selectOption(person);
  await expect(field('mentor')).toHaveValue('Priya Nair');
  await expect(field('ended')).toHaveValue('2026-12-01');
  await expect(field('hasTimesheet')).not.toBeChecked();
  expect(writes).toHaveLength(2);
});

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

test('the illustrated guide keeps the active policy, HR notes and concise steps', async ({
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
  await expect(page.getByRole('heading', { name: 'Timesheet guide' })).toBeVisible();
  await expect(page.locator('.guide-art')).toHaveCount(5);
  await expect(page.getByText(/73 days after/)).toBeVisible();
  await expect(page.getByText(/3 hours 15 minutes/)).toBeVisible();
  await expect(page.getByText('Bring the outreach register on Friday.')).toBeVisible();
  await mkdir('test-results/screens', { recursive: true });
  if (browserName === 'chromium')
    await page.screenshot({ path: 'test-results/screens/stick-figure-guide-desktop.png' });
  await expect(page.getByLabel('Try a time')).toHaveCount(0);
  await expect(page.locator('.guide-copy ul')).toHaveCount(4);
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
  const holiday = 'Youth volunteers’ annual community gathering';
  await page.route('**/api', async (route) => {
    if (route.request().postDataJSON().method !== 'bootstrap') return route.continue();
    const response = await route.fetch(),
      payload = await response.json();
    payload.result.calendar.data.labels['2026-12-05'] = holiday;
    await route.fulfill({ json: payload });
  });
  await page.goto('http://127.0.0.1:4175/?as=staff-one&date=2026-12-05');
  const row = page.locator('[data-expand="2026-12-05"]');
  const today = page.locator('.mobile-row[aria-current=date]');
  await expect(today).toHaveAttribute('data-expand', '2026-12-04');
  await expect(today).toContainText('Today');
  await expect(row).toHaveAttribute('aria-expanded', 'true');
  await expect(page.locator('.mobile-form .daylabel')).toHaveText(holiday);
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
    if (width === 390)
      expect(await row.locator('.earned-chip').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
        true
      );
    if (width === 320)
      expect(await row.locator('.row-summary').evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
        true
      );
    if (browserName === 'chromium' && width === 390)
      await page.screenshot({ path: 'test-results/screens/mobile-calendar-credit.png' });
  }
  await expect(today).toHaveAttribute('aria-current', 'date');
  await expect(page.locator('[data-expand="2026-12-01"] .earned-chip')).toHaveCount(0);
});

test('all themes keep calendar, dashboard, team and HR controls readable', async ({
  page,
  browserName
}) => {
  await page.goto('/?as=hr-team');
  const settings = page.getByRole('button', { name: 'Appearance settings' }),
    dialog = page.getByRole('dialog', { name: 'Appearance' });
  const contrast = (locator) =>
    locator.evaluate((el) => {
      const luminance = (colour) =>
        colour
          .match(/[\d.]+/g)
          .slice(0, 3)
          .map(Number)
          .map((value) => {
            const s = value / 255;
            return s <= 0.04045 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
          })
          .reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
      let parent = el;
      while (parent.parentElement && getComputedStyle(parent).backgroundColor === 'rgba(0, 0, 0, 0)')
        parent = parent.parentElement;
      const a = luminance(getComputedStyle(el).color),
        b = luminance(getComputedStyle(parent).backgroundColor);
      return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
    });
  for (const [theme, palette] of [
    ['Rubaroo', 'rubaroo'],
    ['Gulmohar', 'gulmohar'],
    ['Jamun', 'jamun'],
    ['Pride', 'pride'],
    ['Monsoon', 'monsoon'],
    ['Marigold', 'marigold']
  ]) {
    for (const mode of ['Light', 'Dark']) {
      await settings.click();
      await dialog.getByRole('radio', { name: theme, exact: true }).check();
      await dialog.getByText(mode, { exact: true }).click();
      await expect(page.locator('html')).toHaveAttribute('data-palette', palette);
      await expect(page.locator('html')).toHaveAttribute('data-tone', mode.toLowerCase());
      expect(await contrast(dialog.getByText('Display mode'))).toBeGreaterThanOrEqual(4.5);
      await page.keyboard.press('Escape');
      expect(await contrast(page.locator('h1'))).toBeGreaterThanOrEqual(4.5);
    }
  }
  for (const [tab, target, selector] of [
    ['Team', 'Team', '.section-intro'],
    ['Dashboard', 'Dashboard', '.usage-intro p'],
    ['HR', 'HR and operations', '.hr-group [aria-current=true]']
  ]) {
    await page.getByRole('button', { name: tab, exact: true }).click();
    await expect(page.getByRole('heading', { name: target, exact: true })).toBeVisible();
    expect(await contrast(page.locator(selector))).toBeGreaterThanOrEqual(4.5);
    if (browserName === 'chromium')
      await page.screenshot({ path: 'test-results/screens/dark-' + tab.toLowerCase() + '.png' });
  }
});
