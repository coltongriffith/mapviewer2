import { test, expect } from '@playwright/test';

// The simple editor (public/3d/mode.js, src/three-d/simple-run.js): three steps, Fine-tune for the rest, Publish
// cards that use the editor's own exports, and "All settings" back to the full editor. Automated browsers get the
// full editor unless ?simple=1, so the other specs are unaffected.

test.beforeEach(async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
});

test('simple editor: Add data, Look, Publish; Fine-tune reaches every Layout setting', async ({ page }) => {
  await page.goto('/3d?simple=1');
  await expect(page.locator('.step:visible')).toHaveText([/Add data/, /Look/, /Publish/]);
  await page.locator('#step-brand').click();
  await expect(page.locator('#pane-brand h2').first()).toHaveText('Pick a look');
  await expect(page.locator('#pane-brand [data-terrain-choice]')).toHaveCount(3);
  await page.getByRole('button', { name: 'Fine-tune →' }).click();
  await expect(page.locator('#pane-layout')).toBeVisible();
  await page.getByRole('button', { name: '← Back to Look' }).click();
  await page.locator('#pane-brand [data-goto]').click();
  await expect(page.locator('#pane-export .pub')).toHaveCount(3);
  await expect(page.locator('#pane-export .em-adv').first()).toBeHidden();
  await expect(page.locator('#sizes')).toBeVisible();
});

test('simple editor: the Publish cards download the 3D figure and the section', async ({ page }) => {
  await page.goto('/3d?simple=1');
  await page.waitForFunction(() => window.EM3D && window.EM3D.getState().files?.length > 0);
  await page.locator('#step-export').click();
  const [png] = await Promise.all([page.waitForEvent('download'), page.locator('[data-pub="png"]').click()]);
  expect(png.suggestedFilename()).toMatch(/\.png$/);
  const [sec] = await Promise.all([page.waitForEvent('download'), page.locator('[data-pub="section"]').click()]);
  expect(sec.suggestedFilename()).toMatch(/section.*\.png$/);
});

test('simple editor: All settings brings back the four steps and is remembered', async ({ page }) => {
  await page.goto('/3d?simple=1');
  await page.locator('#simple-toggle').click();
  await expect(page.locator('.step:visible')).toHaveText([/Data/, /Brand/, /Layout/, /Export/]);
  await expect(page.locator('#pane-layout [data-terrain-choice]')).toHaveCount(3);
  expect(await page.evaluate(() => localStorage.getItem('em3d.simple'))).toBe('0');
  await page.goto('/3d');
  await expect(page.locator('#step-layout')).toBeVisible();
});

test('simple editor: plain labels on the first path, technical ones back under All settings', async ({ page }) => {
  await page.goto('/3d?simple=1');
  await expect(page.locator('#need-collar span')).toHaveText('Drill holes (collars) · required');
  await expect(page.locator('#need-survey span')).toHaveText('Hole directions (surveys) · optional');
  await expect(page.locator('label.check', { has: page.locator('#shell-on') })).toHaveText('Show the higher-grade zone (exploratory grade shell)');
  await expect(page.locator('#co-cut').locator('xpath=preceding-sibling::span')).toHaveText('Lowest grade in a callout');
  await page.locator('#simple-toggle').click();
  await expect(page.locator('#need-collar span')).toHaveText('Collars · required');
  await expect(page.locator('label.check', { has: page.locator('#shell-on') })).toHaveText('Show an exploratory grade shell');
  await expect(page.locator('#co-cut').locator('xpath=preceding-sibling::span')).toHaveText('Broad cut-off');
});
