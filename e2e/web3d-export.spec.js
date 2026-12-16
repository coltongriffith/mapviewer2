import { test, expect } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';

// Export → Web 3D (.zip) from the editor: the menu item opens the dialog, and the export writes the package
// (manifest, terrain LODs, textures, layer JSON, preview page). The DEM and basemap tile hosts are answered with
// a local image, so the run is offline and the same every time.
test.skip(({ isMobile }) => isMobile, 'Exports are a desktop flow');
test.use({ viewport: { width: 1600, height: 1000 } });
test.describe.configure({ timeout: 180_000 });

test('editor export writes a Web 3D package', async ({ page }) => {
  const tile = readFileSync('public/apple-touch-icon.png');
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route(/s3\.amazonaws\.com\/elevation-tiles-prod|server\.arcgisonline\.com/, (route) => route.fulfill({ status: 200, contentType: 'image/png', body: tile, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.goto('/?demo=drill_plan');
  await expect(page.locator('.leaflet-container').first()).toBeVisible({ timeout: 30_000 });

  await page.locator('[data-em="export-menu"]').first().click();
  await page.getByRole('menuitem', { name: /Web 3D \(\.zip\)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export to Web 3D' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Vertical exaggeration')).toHaveValue('1.5');

  const dl = page.waitForEvent('download', { timeout: 150_000 });
  await dialog.getByRole('button', { name: 'Export Web 3D (.zip)' }).click();
  const zip = unzipSync(new Uint8Array(readFileSync(await (await dl).path())));
  for (const f of ['scene.json', 'terrain.glb', 'terrain_mobile.glb', 'terrain_texture.webp', 'terrain_texture.jpg', 'terrain_texture_mobile.webp', 'terrain_texture_mobile.jpg', 'preview.html']) expect(Object.keys(zip)).toContain(f);
  const scene = JSON.parse(strFromU8(zip['scene.json']));
  expect(scene.schema).toBe('explorationmaps.web3d');
  expect(scene.crs.local_frame.axes).toEqual({ x: 'east', y: 'up', z: 'south' });
  expect(Object.keys(scene.cameras)).toEqual(['overview', 'claims', 'target', 'drill']);
  expect(scene.lods.mobile.bytes).toBeLessThan(6 * 1024 * 1024);
  expect(String.fromCharCode(...zip['terrain.glb'].subarray(0, 4))).toBe('glTF');
  await expect(dialog.getByRole('status')).toContainText('Downloaded');
});
