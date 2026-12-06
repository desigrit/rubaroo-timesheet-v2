import { expect, test } from '@playwright/test';

test.use({ video: { mode: 'on', size: { width: 1280, height: 760 } } });

// Observe native animations without changing their timing or the input events that start them.
async function observeMotion(page) {
  await page.addInitScript(() => {
    window.playedCues = [];
    const original = Element.prototype.animate;
    Element.prototype.animate = function (...args) {
      const animation = original.apply(this, args);
      queueMicrotask(() => {
        if (animation.id)
          window.playedCues.push({ group: animation.id, part: this.dataset.cue || 'underline' });
      });
      return animation;
    };
  });
}
const groups = (page) => page.evaluate(() => window.playedCues.map((cue) => cue.group));
const finish = (page) =>
  page.evaluate(() =>
    Promise.allSettled(
      document
        .getAnimations()
        .filter((a) => a.id)
        .map((a) => a.finished)
    )
  );

test.describe('Desktop button motion', () => {
  test.use({ viewport: { width: 1280, height: 760 } });
  test('tabs, display modes, swatches and export respond to real input', async ({ page }) => {
    await observeMotion(page);
    await page.emulateMedia({ reducedMotion: 'no-preference', colorScheme: 'light' });
    await page.goto('/?as=hr-team&view=home');
    const nav = page.getByRole('navigation', { name: 'Main' });
    const settings = page.getByRole('button', { name: 'Appearance settings' });
    const dialog = page.getByRole('dialog', { name: 'Appearance' });
    await expect(nav.locator('[data-page="home"] .tab-indicator')).toBeVisible();
    const gearBox = await settings.boundingBox();
    expect(await groups(page)).toEqual([]);
    for (const route of ['team', 'dashboard', 'instructions', 'admin', 'home', 'sheet']) {
      const button = nav.locator('[data-page="' + route + '"]');
      await button.click();
      await expect(button).toHaveAttribute('aria-current', 'page');
      await finish(page);
      expect(await settings.boundingBox()).toEqual(gearBox);
    }
    const exportMenu = page.locator('#export-menu');
    await exportMenu.locator('summary').press('Enter');
    await expect(exportMenu).toHaveAttribute('open', '');
    await expect.poll(() => groups(page)).toContain('export-icon');
    await finish(page);
    await page.keyboard.press('Escape');
    await settings.press('Enter');
    await expect(dialog).toBeVisible();
    expect(await groups(page)).not.toContain('appearance-palette');
    for (const name of ['Dark', 'Pride', 'Light', 'Jamun', 'System']) {
      const radio = dialog.getByRole('radio', { name, exact: true });
      await radio.locator('..').click();
      await expect(radio).toBeChecked();
      await finish(page);
    }
    const parts = await page.evaluate(() => window.playedCues.map((cue) => cue.part));
    expect(parts).toEqual(
      expect.arrayContaining([
        'underline',
        'ink',
        'gather',
        'page',
        'handle',
        'gear',
        'download',
        'moon',
        'star',
        'ripple',
        'sun',
        'rays',
        'scan'
      ])
    );
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'jamun');
    await expect(nav.locator('[aria-current="page"] .tab-indicator')).toBeVisible();
    expect(await groups(page)).toEqual([]);
  });
});

test.describe('Phone button motion', () => {
  test.use({ hasTouch: true, viewport: { width: 390, height: 844 } });
  test('rapid phone navigation continues from the visible underline and reduced motion stops it', async ({
    page
  }) => {
    await observeMotion(page);
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/?as=hr-team&view=home');
    const nav = page.getByRole('navigation', { name: 'Main' });
    await expect(nav.locator('[data-page="home"] .tab-indicator')).toBeVisible();
    const state = await nav.evaluate((bar) => {
      const team = bar.querySelector('[data-page="team"]');
      const dashboard = bar.querySelector('[data-page="dashboard"]');
      team.click();
      const marker = bar.querySelector('.tab-indicator');
      const first = marker.getAnimations()[0];
      first.pause();
      first.currentTime = 90;
      const before = marker.getBoundingClientRect();
      dashboard.click();
      const second = marker.getAnimations()[0];
      second.pause();
      second.currentTime = 0;
      const after = marker.getBoundingClientRect();
      dashboard.click();
      return {
        drift: Math.abs(before.left - after.left) + Math.abs(before.width - after.width),
        firstCancelled: first.playState === 'idle',
        sameOnRefresh: marker.getAnimations()[0] === second,
        selected: marker.parentElement.dataset.page
      };
    });
    expect(state).toMatchObject({ firstCancelled: true, sameOnRefresh: true, selected: 'dashboard' });
    expect(state.drift).toBeLessThan(1);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await expect
      .poll(() => page.evaluate(() => document.getAnimations().filter((a) => a.id).length))
      .toBe(0);
    const previous = await groups(page);
    const settings = page.getByRole('button', { name: 'Appearance settings' });
    await nav.locator('[data-page="instructions"]').tap();
    await expect(nav.locator('[data-page="instructions"] .tab-indicator')).toBeVisible();
    await settings.click();
    const dialog = page.getByRole('dialog', { name: 'Appearance' });
    await dialog.getByRole('radio', { name: 'Light', exact: true }).focus();
    await page.keyboard.press('ArrowRight');
    await expect(dialog.getByRole('radio', { name: 'Dark', exact: true })).toBeChecked();
    await dialog.getByRole('radio', { name: 'Pride', exact: true }).check();
    await expect(page.locator('html')).toHaveAttribute('data-tone', 'dark');
    await expect(page.locator('html')).toHaveAttribute('data-palette', 'pride');
    expect(await groups(page)).toEqual(previous);
    await page.keyboard.press('Escape');
    await expect(settings).toBeFocused();
  });
});
