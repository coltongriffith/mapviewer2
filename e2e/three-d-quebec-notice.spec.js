import { test, expect } from '@playwright/test';
import { createServer } from 'node:http';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import proj4 from 'proj4';
import { QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, QC_AGREEMENT_URL } from '../shared/registryNotices.js';

// Quebec's licence terms for GESTIM data (docs/qgis-plugin.md, "Quebec in the web app") on the 3D surfaces: a 3D
// figure in every page mode and its PNG, the 3D tour made from it, and the Web 3D export. Each carries the exact
// source line, the not-official notice and the data agreement link, whole: nothing cut short or off the edge.
// The registry is answered here. E2E_RENDER_DIR=<dir> keeps the rendered files.
const keep = (name, data) => { const d = process.env.E2E_RENDER_DIR; if (!d) return; mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), data); };

test.use({
  launchOptions: {
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'],
    ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
  },
});
test.skip(({ isMobile }) => isMobile, 'Desktop only');
test.describe.configure({ timeout: 240_000 });

// Fictional claims round the Example Ridge sample (UTM 9N, NAD83), answered as Quebec's registry would.
const UTM9 = '+proj=utm +zone=9 +datum=NAD83 +units=m +no_defs';
const ll = (x, y) => proj4(UTM9, 'WGS84', [x, y]).map((v) => Math.round(v * 1e7) / 1e7);
const tile = (x0, y0, x1, y1) => [[[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]].map(([x, y]) => ll(x, y))];
const claim = (n, owner, box) => ({ type: 'Feature', properties: { TAG_NUMBER: String(n), OWNER_NAME: owner, STATUS: 'Active', GOOD_TO_DATE: '2028-06-17', TITLE_TYPE_DESCRIPTION: 'CDC' }, geometry: { type: 'Polygon', coordinates: tile(...box) } });
const PROJECT = [0, 1, 2].map((i) => claim(2590001 + i, 'Example Resources Ltd.', [411100 + i * 800, 6420800, 411900 + i * 800, 6422800]));
const NEIGHBOURS = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [0, 1], [1, 1]].map(([i, j], k) => {
  const x0 = 412300 + i * 2400 - 1200, y0 = 6421800 + j * 2000 - 1000;
  return claim(2580001 + k, k % 2 ? 'Ridge Metals Corp.' : 'Northern Prospectors Inc.', [x0, y0, x0 + 2400, y0 + 2000]);
});
const fc = (features) => ({ type: 'FeatureCollection', features, meta: { returned: features.length, truncated: false } });

async function open3d(page) {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.route(/^https:\/\/(?!fonts\.)/, (r) => r.abort()); // no tiles: the fitted surface, the same in every run
  await page.route('**/api/claims?**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(fc(r.request().url().includes('bbox=') ? [...PROJECT, ...NEIGHBOURS] : PROJECT)) }));
  await page.goto('/3d');
  await page.waitForFunction(() => window.EM3D?.getState().ready);
  await page.evaluate(async () => { const E = window.EM3D; await E.layersReady(); await E.setCRS('EPSG:26909'); await E.terrainReady(); await E.layersReady(); });
}

// The figure's PNG, and every string drawn on it with its extent in the units it was drawn in and the frame's width
// in the same units (the figure's context is scaled, so the canvas width is put through the transform).
const exportWithTexts = (page) => page.evaluate(async () => {
  const drawn = [], P = CanvasRenderingContext2D.prototype, f = P.fillText;
  P.fillText = function (t, x, ...a) {
    const w = this.measureText(String(t)).width, left = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' || this.textAlign === 'end' ? x - w : x;
    const k = this.getTransform().a || 1;
    drawn.push({ t: String(t), left: left * k, right: (left + w) * k, canvas: this.canvas.width });
    return f.call(this, t, x, ...a);
  };
  let url; try { url = window.EM3D.exportPNG({ view: '3d' }); } finally { P.fillText = f; }
  return { url, drawn };
});

// The three items are on the figure, whole. They may share a line or be wrapped across lines (a card breaks the
// URL), so the drawn strings are read together; no string that carries part of them is cut short or off the frame.
function expectNoticeOnFigure(drawn, mode) {
  const squash = (s) => s.replace(/\s+/g, ''), all = squash(drawn.map((d) => d.t).join(' '));
  for (const item of [QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, QC_AGREEMENT_URL]) expect(all, `${mode}: "${item}" is on the figure`).toContain(squash(item));
  const parts = drawn.filter((d) => /GESTIM, ©|Gouvernement|official map|mining titles|agreement|diffusion\.mern|cartes_|entente/.test(d.t));
  expect(parts.length).toBeGreaterThan(0);
  for (const d of parts) {
    expect(d.t, `${mode}: "${d.t}" is not cut short`).not.toContain('…');
    expect(d.left, `${mode}: "${d.t}" starts inside the figure`).toBeGreaterThanOrEqual(0);
    expect(d.right, `${mode}: "${d.t}" ends inside the figure (${Math.round(d.right)} of ${d.canvas}px)`).toBeLessThanOrEqual(d.canvas);
  }
}

test('a 3D figure with Quebec claims carries the source line, the notice and the agreement link in every page mode', async ({ page }) => {
  await open3d(page);
  const E = (fn, arg) => page.evaluate(fn, arg);
  const shot = async (mode) => {
    await E(() => window.EM3D.layersReady());
    const { url, drawn } = await exportWithTexts(page);
    keep(`3d-${mode}.png`, Buffer.from(url.split(',')[1], 'base64'));
    expectNoticeOnFigure(drawn, mode);
    return drawn;
  };

  // Another registry's claims bring no Quebec notice.
  await E(() => window.EM3D.findClaims({ around: true, province: 'on' }));
  expect((await exportWithTexts(page)).drawn.some((d) => /GESTIM|official map/.test(d.t))).toBe(false);

  const found = await E(() => window.EM3D.findClaims({ around: true, province: 'qc' }));
  expect(found).toMatchObject({ registry: 'Quebec GESTIM', project: 3, neighbours: 8 });
  expect(found.notice).toContain(QC_SOURCE_LINE);
  expect((await E(() => window.EM3D.getState())).footnoteAuto).toEqual(expect.arrayContaining([QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, `Data agreement: ${QC_AGREEMENT_URL}`]));

  // The usual figure, at every size: the footer's notes.
  for (const size of ['slide', 'release', 'square', 'portrait', 'a4']) { await E((k) => window.EM3D.setFigureSize(k), size); await shot(`standard-${size}`); }
  // A standalone map: the notes are in the legend card, where the URL is broken across lines.
  for (const size of ['portrait', 'slide']) {
    await E((k) => window.EM3D.setFigureSize(k), size);
    await E(() => window.EM3D.setMapUse({ use: 'standalone' })); await shot(`standalone-${size}`);
    await E(() => window.EM3D.setMapUse({ use: 'presentation' }));
  }
  // The section draws no claims, so it carries no notice.
  const section = await page.evaluate(() => {
    const out = [], P = CanvasRenderingContext2D.prototype, f = P.fillText;
    P.fillText = function (t, ...a) { out.push(String(t)); return f.call(this, t, ...a); };
    try { window.EM3D.exportPNG({ view: 'section' }); } finally { P.fillText = f; }
    return out;
  });
  expect(section.some((t) => /GESTIM|official map/.test(t))).toBe(false);

  // The block section's pages. "bare" has credits only: the notice sits above them.
  await E(() => window.EM3D.applyPreset('blockSection', { block: { page: 'bare' } }));
  const bare = await shot('block-bare');
  for (const line of [QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, `Data agreement: ${QC_AGREEMENT_URL}`]) expect(bare.map((d) => d.t)).toContain(line);
  await E(() => window.EM3D.setFigureSize('portrait')); await shot('block-bare-portrait'); await E(() => window.EM3D.setFigureSize('slide'));
  await E(() => window.EM3D.setMapUse({ use: 'standalone' })); await shot('block-bare-standalone'); await E(() => window.EM3D.setMapUse({ use: 'presentation' }));
  for (const pg of ['clean', 'full', 'side']) { await E((p) => window.EM3D.setBlock({ page: p }), pg); await shot(`block-${pg}`); }

  // The claims hidden: the notice goes with them. A figure saved before overlays kept their province is known by
  // its registry credit.
  const ids = (await E(() => window.EM3D.getState())).overlays.map((o) => o.id);
  for (const id of ids) await E((i) => window.EM3D.updateOverlay(i, { show: false }), id);
  expect((await exportWithTexts(page)).drawn.some((d) => /GESTIM|official map/.test(d.t))).toBe(false);
  for (const id of ids) await E((i) => window.EM3D.updateOverlay(i, { show: true, province: null }), id);
  await shot('block-side-saved-before');
});

// The notice in a page: the three items, the link's address, and the box wholly on screen with nothing clipped.
async function expectNoticeInPage(box, linkName, mode) {
  await expect(box, mode).toBeVisible();
  await expect(box).toContainText(QC_SOURCE_LINE);
  await expect(box).toContainText(QC_NOT_OFFICIAL_NOTICE);
  await expect(box.getByRole('link', { name: linkName })).toHaveAttribute('href', QC_AGREEMENT_URL);
  await expect(box).toBeInViewport({ ratio: 1 });
  const fit = await box.evaluate((el) => {
    const r = el.getBoundingClientRect(), a = el.querySelector('a').getBoundingClientRect(), vw = document.documentElement.clientWidth, vh = document.documentElement.clientHeight;
    return { clipped: el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 1, inside: r.left >= 0 && r.top >= 0 && r.right <= vw + 0.5 && r.bottom <= vh + 0.5, link: a.left >= r.left - 0.5 && a.right <= r.right + 0.5 && a.width > 0 };
  });
  expect(fit, mode).toEqual({ clipped: false, inside: true, link: true });
}

test('a 3D tour made from a figure with Quebec claims shows the three items, in the preview and the downloaded page', async ({ page, context }) => {
  await open3d(page);
  await page.evaluate(() => window.EM3D.findClaims({ around: true, province: 'qc' }));
  await page.evaluate(() => window.EM3D.openTour());
  const dialog = page.getByRole('dialog', { name: '3D Tour' }), frame = page.frameLocator('iframe[title="3D Tour preview"]');
  await expect(frame.getByRole('button', { name: 'Pause', exact: true })).toBeVisible({ timeout: 60_000 });
  await expectNoticeInPage(frame.locator('#registry'), QC_AGREEMENT_URL, 'preview');
  keep('tour-preview.png', await dialog.screenshot());

  const dl = page.waitForEvent('download');
  await dialog.getByRole('button', { name: /Download/ }).first().click();
  const html = readFileSync(await (await dl).path(), 'utf8');
  keep('tour.html', html);
  const pkg = JSON.parse(html.match(/<script id="d" type="application\/json">([\s\S]*?)<\/script>/)[1]);
  expect(pkg.config.notices).toEqual([{ text: `${QC_SOURCE_LINE}. ${QC_NOT_OFFICIAL_NOTICE} Data agreement:`, url: QC_AGREEMENT_URL }]);

  // The downloaded page on its own, wide and on a phone, in each view, with the labels off and in the night look.
  const server = createServer((req, res) => { res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.end(req.url.startsWith('/night') ? html.replace('"config":{', '"config":{"theme":"night",') : html); });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const [name, width, height, path] of [['desktop', 1280, 800, '/'], ['mobile', 390, 844, '/'], ['night', 1280, 800, '/night']]) {
      const viewer = await context.newPage();
      await viewer.setViewportSize({ width, height });
      await viewer.route(/^https:\/\//, (r) => r.abort());
      await viewer.goto(base + path);
      await viewer.waitForFunction(() => !!window.S3D, undefined, { timeout: 60_000 });
      const box = viewer.locator('#registry');
      for (const tab of [0, 1, 2]) {
        await viewer.locator(`#tabs button[data-v="${tab}"]`).click();
        await expectNoticeInPage(box, QC_AGREEMENT_URL, `${name}, view ${tab + 1}`);
        keep(`tour-${name}-view${tab + 1}.png`, await viewer.screenshot());
      }
      await viewer.keyboard.press('l'); // labels and legend off: the notice stays
      await expectNoticeInPage(box, QC_AGREEMENT_URL, `${name}, labels off`);
      // The notice is not under another control: its corners are its own.
      const covered = await box.evaluate((el) => { const r = el.getBoundingClientRect(); return [[r.left + 2, r.top + 2], [r.right - 2, r.bottom - 2], [r.left + 2, r.bottom - 2], [r.right - 2, r.top + 2]].map(([x, y]) => { const hit = document.elementFromPoint(x, y); return !hit || el.contains(hit) || hit.id === 'attr'; }); });
      expect(covered, `${name}: nothing covers the notice`).toEqual([true, true, true, true]);
      await viewer.close();
    }
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});

test('the Web 3D export of a map with Quebec claims carries the three items in its manifest, claims.json and preview page', async ({ page, context }) => {
  const TAGS = ['2351771', '2351772', '2351773'];
  const square = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]] });
  const png = readFileSync('public/apple-touch-icon.png');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.route(/s3\.amazonaws\.com\/elevation-tiles-prod|server\.arcgisonline\.com/, (r) => r.fulfill({ status: 200, contentType: 'image/png', body: png, headers: { 'Access-Control-Allow-Origin': '*' } }));
  await page.route('**/api/claims?*', (r) => r.fulfill({ json: { type: 'FeatureCollection', features: TAGS.map((t, i) => ({ type: 'Feature', properties: { TAG_NUMBER: t, OWNER_NAME: 'Example Holder inc.', STATUS: 'Active', GOOD_TO_DATE: '2028-06-17', TITLE_TYPE_DESCRIPTION: 'CDC' }, geometry: square(-74.4 + i * 0.011, 49.9) })), meta: { numberList: { requested: 3, total: 3, truncated: false, max: 100, found: TAGS, missing: [] } } } }));
  await page.goto(`/?intent=claims&region=quebec&mode=number&q=${TAGS.join('+')}`);
  await page.getByRole('button', { name: /^Add all 3 claims to map$/ }).click();
  await expect(page.locator('.leaflet-container').first()).toBeVisible({ timeout: 30_000 });

  await page.locator('[data-em="export-menu"]').first().click();
  await page.getByRole('menuitem', { name: /Web 3D \(\.zip\)/ }).click();
  const dialog = page.getByRole('dialog', { name: 'Export to Web 3D' });
  const dl = page.waitForEvent('download', { timeout: 150_000 });
  await dialog.getByRole('button', { name: 'Export Web 3D (.zip)' }).click();
  const zipBytes = readFileSync(await (await dl).path());
  keep('web3d.zip', zipBytes);
  const zip = unzipSync(new Uint8Array(zipBytes));

  const want = { registry: 'qc', source: QC_SOURCE_LINE, notice: QC_NOT_OFFICIAL_NOTICE, licence_url: QC_AGREEMENT_URL };
  const scene = JSON.parse(strFromU8(zip['scene.json'])), claims = JSON.parse(strFromU8(zip['claims.json']));
  expect(scene.attribution.claims).toMatchObject(want);
  expect(claims.attribution).toMatchObject(want);
  expect(claims.claims.map((c) => c.registry)).toEqual(['qc', 'qc', 'qc']);

  // preview.html as a site would serve it. Its libraries come from a CDN: three.js is answered from node_modules,
  // the Draco decoder is not, so the terrain does not load here. The notice does not wait for it.
  const TYPES = { html: 'text/html; charset=utf-8', json: 'application/json', glb: 'model/gltf-binary', webp: 'image/webp', jpg: 'image/jpeg' };
  const server = createServer((req, res) => {
    const name = decodeURIComponent(new URL(req.url, 'http://x').pathname.slice(1)) || 'preview.html', body = zip[name];
    if (!body) { res.statusCode = 404; res.end(); return; }
    res.setHeader('Content-Type', TYPES[name.split('.').pop()] || 'application/octet-stream'); res.end(Buffer.from(body));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    for (const [name, width, height] of [['desktop', 1280, 800], ['mobile', 390, 844]]) {
      const viewer = await context.newPage();
      await viewer.setViewportSize({ width, height });
      if (!process.env.E2E_LIVE_CDN) {
        await viewer.route(/^https:\/\/unpkg\.com\/three@[^/]+\/(.*)$/, (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync(join('node_modules/three', r.request().url().replace(/^https:\/\/unpkg\.com\/three@[^/]+\//, ''))) }));
        await viewer.route(/^https:\/\/unpkg\.com\/fflate@/, (r) => r.fulfill({ contentType: 'text/javascript', body: readFileSync('node_modules/fflate/esm/browser.js') }));
        await viewer.route(/^https:\/\/www\.gstatic\.com\//, (r) => r.abort());
      }
      await viewer.goto(`http://127.0.0.1:${server.address().port}/preview.html`);
      await expectNoticeInPage(viewer.locator('#registry'), 'GESTIM data agreement', `preview, ${name}`);
      if (process.env.E2E_LIVE_CDN) await viewer.waitForFunction(() => !!window.__web3d, undefined, { timeout: 90_000 });
      keep(`web3d-preview-${name}.png`, await viewer.screenshot());
      await viewer.close();
    }
  } finally { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); }
});
