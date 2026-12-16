import { test, expect } from '@playwright/test';

// The /3d landing for first-time visitors (public/3d/mode.js decides, src/three-d/landing.js runs it). Automated
// browsers skip it unless ?landing=1, so the editor's own specs open the editor directly.

test('landing: headline and one button, then the button reveals the editor and is remembered', async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto('/3d?landing=1');
  const landing = page.locator('#em-landing');
  await expect(landing).toBeVisible();
  await expect(landing.getByRole('heading', { level: 2 })).toHaveText('Put investors inside your drill program.');
  await expect(page.locator('.app')).toBeHidden();
  await landing.locator('.eml-copy').getByRole('link', { name: /Create your 3D map/ }).click();
  await expect(page.locator('#em-landing')).toHaveCount(0);
  await expect(page.locator('.panel')).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('em3d.landing.v1'))).toBe('1');
});

test('landing: the editor opens directly for links that open something and for shared figures', async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  for (const url of ['/3d', '/3d?project=x', '/3d?landing=0']) {
    await page.goto(url);
    expect(await page.evaluate(() => document.documentElement.classList.contains('em3d-landing')), url).toBe(false);
    await expect(page.locator('#em-landing'), url).toBeHidden();
  }
});
