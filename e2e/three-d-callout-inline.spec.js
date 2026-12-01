import { test, expect } from '@playwright/test';

// Editor simplification, step 5: click a callout on the preview to reword it in place. A press without
// movement opens the editor; a drag still moves the box; "Automatic" returns to the calculated wording.

async function boot(page) {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto('/3d');
  await page.waitForFunction(() => window.EM3D?.getState().ready);
  await page.evaluate(() => window.EM3D.layersReady());
  await page.waitForFunction(() => (window.EM3D.getState().layout.calloutBoxes || []).length > 0);
}
const firstBox = (page) => page.evaluate(() => window.EM3D.getState().layout.calloutBoxes[0]);
async function clickBox(page, box, dx = 0) {
  const f = await page.locator('#frame').boundingBox();
  const x = f.x + (box[0] + box[2]) / 2, y = f.y + (box[1] + box[3]) / 2;
  await page.mouse.move(x, y); await page.mouse.down(); if (dx) await page.mouse.move(x + dx, y + dx / 2, { steps: 6 }); await page.mouse.up();
}

test('new figures show the top three callouts', async ({ page }) => {
  await boot(page);
  const s = await page.evaluate(() => window.EM3D.getState());
  expect(s.callouts.coCount).toBe(3);
  expect(s.layout.calloutBoxes.length).toBeLessThanOrEqual(3);
});

test('clicking a callout rewords it in place; Automatic restores the calculated text', async ({ page }) => {
  await boot(page);
  const { key, box } = await firstBox(page);
  const cam = await page.evaluate(() => JSON.stringify(window.EM3D.getState().camera));
  await clickBox(page, box);
  const form = page.getByRole('form', { name: /Edit the callout for/ });
  await expect(form).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify(window.EM3D.getState().camera))).toBe(cam); // the click did not orbit
  await form.getByRole('textbox', { name: 'First line' }).fill('12.0 m of 2.1% Cu');
  await form.getByRole('textbox', { name: 'First line' }).press('Enter');
  await expect(form).toHaveCount(0);
  expect((await page.evaluate(() => window.EM3D.getProject().settings.coOverrides))[key].line1).toBe('12.0 m of 2.1% Cu');

  const again = (await page.evaluate((k) => window.EM3D.getState().layout.calloutBoxes.find((b) => b.key === k), key)).box;
  await clickBox(page, again);
  await expect(form.getByRole('textbox', { name: 'First line' })).toHaveValue('12.0 m of 2.1% Cu');
  await form.getByRole('button', { name: 'Automatic' }).click();
  expect((await page.evaluate(() => window.EM3D.getProject().settings.coOverrides))[key]?.line1).toBeUndefined();

  // Escape cancels without a change.
  await clickBox(page, (await firstBox(page)).box);
  await form.getByRole('textbox', { name: 'First line' }).fill('not kept');
  await page.keyboard.press('Escape');
  await expect(form).toHaveCount(0);
  expect((await page.evaluate(() => window.EM3D.getProject().settings.coOverrides))[key]?.line1).toBeUndefined();
});

test('dragging a callout still moves it and opens no editor', async ({ page }) => {
  await boot(page);
  const { key, box } = await firstBox(page);
  await clickBox(page, box, 40);
  await expect(page.locator('#co-inline')).toHaveCount(0);
  const o = (await page.evaluate(() => window.EM3D.getProject().settings.coOverrides))[key];
  expect(o.x).toBeGreaterThan(0); expect(o.y).toBeGreaterThan(0);
});
