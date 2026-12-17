/* global EMAP */
import { test, expect } from '@playwright/test';
import { inflateSync, strFromU8 } from 'fflate';
import { createInitialProjectState } from '../shared/projectState.js';

// Production, 9 Dec 2026: a visitor built an Ontario map, opened a Quebec guide
// in a second tab, and its search was added to the first map (10 layers became
// 30, ~28k claims) until the map was too big to save or keep in memory. A deep
// link now starts a new map and keeps the unsaved one in this browser.

const read = (stored) => {
  if (!stored) return null;
  const text = stored.startsWith('gz1:') ? strFromU8(inflateSync(Buffer.from(stored.slice(4), 'base64'))) : stored;
  return JSON.parse(text);
};

test('a search link opened over an unsaved map starts a new map and keeps the old one', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  const project = createInitialProjectState();
  project.layout = { ...project.layout, basemap: 'blank', title: 'Ontario claims', insetEnabled: false };
  project.layers = [{ id: 'on-claims', name: 'Agnico Eagle', type: 'geojson', role: 'claims', visible: true,
    geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { TENURE: '1' },
      geometry: { type: 'Polygon', coordinates: [[[-80, 48], [-79.99, 48], [-79.99, 48.01], [-80, 48]]] } }] } }];
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => route.fulfill({ contentType: 'application/json', body: '[]' }));
  await page.addInitScript((payload) => {
    if (!sessionStorage.getItem('seeded')) {
      sessionStorage.setItem('seeded', '1');
      localStorage.setItem('mapviewer.draft.v1', JSON.stringify({ schemaVersion: 1, payload, projectId: null, projectName: 'Ontario claims' }));
    }
  }, project);

  await page.goto('/?intent=claims&region=quebec');
  await page.waitForFunction(() => !!window.EMAP);
  await page.evaluate(() => EMAP.ready());
  await expect(page.getByText(/Your previous map is kept in this browser: Ontario claims/)).toBeVisible();
  expect(await page.evaluate(() => EMAP.getProject().layers.length)).toBe(0);

  const kept = read(await page.evaluate(() => localStorage.getItem('mapviewer.projects.v1')));
  const items = Array.isArray(kept) ? kept : kept.items;
  expect(items.map((p) => [p.name, p.payload.layers.length])).toEqual([['Ontario claims', 1]]);
  expect(errors).toEqual([]);
});

test('a resume link still reopens the unsaved map', async ({ page }) => {
  const project = createInitialProjectState();
  project.layout = { ...project.layout, basemap: 'blank', title: 'Ontario claims', insetEnabled: false };
  project.layers = [{ id: 'on-claims', name: 'Agnico Eagle', type: 'geojson', role: 'claims', visible: true,
    geojson: { type: 'FeatureCollection', features: [] } }];
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => route.fulfill({ contentType: 'application/json', body: '[]' }));
  await page.addInitScript((payload) => {
    if (!localStorage.getItem('mapviewer.draft.v1')) localStorage.setItem('mapviewer.draft.v1', JSON.stringify({ schemaVersion: 1, payload }));
  }, project);
  await page.goto('/?intent=resume');
  await page.waitForFunction(() => !!window.EMAP);
  await page.evaluate(() => EMAP.ready());
  expect(await page.evaluate(() => EMAP.getProject().layers.length)).toBe(1);
  expect(await page.evaluate(() => localStorage.getItem('mapviewer.projects.v1'))).toBeNull();
});
