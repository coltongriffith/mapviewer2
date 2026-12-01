import { test, expect } from '@playwright/test';

// The homepage map-type tiles open real maps: "Property & neighbours" is the Stewart District demo built from the
// company pages' public claim files, and the 3D tile opens the /3d landing tour the clip comes from.
test('Property & neighbours opens the Stewart District claim-holder map', async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  const fetched = [];
  page.on('response', (r) => { if (/\/companies-assets\/\w+\.geojson$/.test(r.url())) fetched.push([r.url().split('/').pop(), r.status()]); });
  await page.goto('/');
  await page.locator('#map-types').getByRole('button', { name: /Property & neighbours/ }).click();
  await expect(page.locator('.map-stage')).toContainText('Stewart District');
  await expect(page.locator('.map-stage')).toContainText('Who holds the ground');
  for (const name of ['Dolly Varden Silver', 'Goliath Resources', 'Scottie Resources', 'Eskay Mining', 'Tudor Gold', 'StrikePoint Gold']) {
    await expect(page.locator('.map-stage')).toContainText(name);
  }
  expect(fetched.map(([f]) => f).sort()).toEqual(['DV.geojson', 'ESK.geojson', 'GOT.geojson', 'SCOT.geojson', 'SKP.geojson', 'TUD.geojson']);
  for (const [f, s] of fetched) expect(s, f).toBe(200);
});

test('the 3D drill tour tile opens the /3d landing tour', async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto('/');
  await expect(page.locator('#map-types .lm2-tile-big')).toHaveAttribute('href', '/3d?landing=1');
});
