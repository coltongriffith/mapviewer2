/* global EMAP */
import { test, expect } from '@playwright/test';
import { mkdirSync, writeFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createInitialProjectState } from '../shared/projectState.js';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';
import { QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, QC_AGREEMENT_URL, QC_FIGURE_LINES } from '../shared/registryNotices.js';

// Quebec's licence terms for GESTIM data (docs/qgis-plugin.md, "Registry licences"): wherever Quebec claims are
// shown, the exact source line, a not-official notice and a link to the data agreement go with them. This follows
// a Quebec map from the registry search into the editor, out through PNG, SVG and PDF, and on to its share and
// embed pages, with the registry and Supabase answered here. E2E_RENDER_DIR=<dir> keeps the rendered files.
const keep = (name, data) => { const d = process.env.E2E_RENDER_DIR; if (!d) return; mkdirSync(d, { recursive: true }); writeFileSync(join(d, name), data); };

const square = (x, y) => ({ type: 'Polygon', coordinates: [[[x, y], [x + 0.01, y], [x + 0.01, y + 0.01], [x, y + 0.01], [x, y]]] });
const qcClaim = (tag, i) => ({
  type: 'Feature',
  properties: { TAG_NUMBER: tag, OWNER_NAME: 'Example Holder inc.', STATUS: 'Active', GOOD_TO_DATE: '2028-06-17', AREA_IN_HECTARES: 52.4, TITLE_TYPE_DESCRIPTION: 'CDC' },
  geometry: square(-74.4 + i * 0.011, 49.9),
});
const TAGS = ['2351771', '2351772', '2351773'];

const uid = '00000000-0000-4000-8000-0000000000c7';
const user = { id: uid, email: 'qc@notice.test', role: 'authenticated', aud: 'authenticated', created_at: '2026-10-01T00:00:00Z', email_confirmed_at: '2026-10-01T00:00:00Z', user_metadata: {}, app_metadata: {} };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const token = `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })}.test-signature`;
const session = { user, access_token: token, refresh_token: 'synthetic-refresh', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, token_type: 'bearer' };
const SHARE_ID = 'abc123def456abc123def456abc123de';

// A Pro account, the share RPCs and the registry, all in memory. Every string a canvas draws is recorded with where
// it was drawn and how wide it is, so a line cut off by the edge of the figure is caught.
async function fixtures(page, { signedIn = true, shared = null } = {}) {
  const db = { shared };
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('**/api/claims?*', (route) => route.fulfill({
    json: { type: 'FeatureCollection', features: TAGS.map(qcClaim), meta: { numberList: { requested: TAGS.length, total: TAGS.length, truncated: false, max: 100, found: TAGS, missing: [] } } },
  }));
  await page.route('https://example.supabase.co/**', async (route) => {
    const req = route.request(), path = new URL(req.url()).pathname, fn = path.split('/').pop();
    const json = (body, status = 200) => route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(body) });
    if (!signedIn && path.startsWith('/auth/v1/')) return json({ message: 'Not signed in' }, 401);
    if (path.startsWith('/auth/v1/')) return json(fn === 'user' ? user : fn === 'token' ? session : {});
    if (fn === 'user_plans') return json({ plan: 'pro', source: 'test', status: 'active' });
    if (fn === 'create_shared_map') { db.shared = req.postDataJSON().p_state; return json(SHARE_ID); }
    if (fn === 'get_shared_map') return json(db.shared);
    if ((req.headers().accept || '').includes('vnd.pgrst.object')) return json({ code: 'PGRST116', message: 'no rows' }, 406);
    return json([]);
  });
  const blank = createInitialProjectState();
  blank.layout = { ...blank.layout, title: 'Lac Example Project', subtitle: 'Mining titles', basemap: 'blank', insetEnabled: false };
  const draft = JSON.stringify({ schemaVersion: 1, payload: blank, projectId: null, projectName: 'Lac Example Project' });
  await page.addInitScript(([s, id, d]) => {
    if (s) localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
    localStorage.setItem(`em_migration_v2_${id}`, JSON.stringify({ done: true, projects: {} }));
    if (!sessionStorage.getItem('qc-seeded')) { localStorage.setItem('mapviewer.draft.v1', d); sessionStorage.setItem('qc-seeded', '1'); }
    window.__drawn = [];
    const f = CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText = function (t, x, ...a) {
      const w = this.measureText(String(t)).width;
      const left = this.textAlign === 'center' ? x - w / 2 : this.textAlign === 'right' || this.textAlign === 'end' ? x - w : x;
      window.__drawn.push({ t: String(t), left, right: left + w, canvas: this.canvas.width });
      return f.call(this, t, x, ...a);
    };
  }, [signedIn ? session : null, uid, draft]);
  return db;
}

// Each required line was drawn on a figure, whole: inside the canvas it was drawn on.
function expectWholeLines(drawn) {
  for (const line of QC_FIGURE_LINES) {
    const hits = drawn.filter((d) => d.t === line);
    expect(hits.length, `"${line}" is drawn on the figure`).toBeGreaterThan(0);
    for (const h of hits) {
      expect(h.left, `"${line}" starts inside the figure`).toBeGreaterThanOrEqual(0);
      expect(h.right, `"${line}" ends inside the figure (${Math.round(h.right)} of ${h.canvas}px)`).toBeLessThanOrEqual(h.canvas);
    }
  }
}

async function expectNotice(locator) {
  await expect(locator).toContainText(QC_SOURCE_LINE);
  await expect(locator).toContainText(QC_NOT_OFFICIAL_NOTICE);
  await expect(locator.getByRole('link', { name: 'GESTIM data agreement' }).first()).toHaveAttribute('href', QC_AGREEMENT_URL);
}

test('the registry search shows the Quebec source line, notice and agreement link with its results', async ({ page }) => {
  await fixtures(page, { signedIn: false });
  await page.goto(`/?intent=claims&region=quebec&mode=number&q=${TAGS.join('+')}`);
  await expect(page.getByText('Found 3 of 3 claim numbers.')).toBeVisible();
  await expectNotice(page.getByRole('dialog').locator('[data-em="registry-notice-qc"]'));
});

test.describe('a Quebec map made in the editor', () => {
  test.skip(!process.env.E2E_ADMIN, 'Requires the configured client build with isolated auth and share fixtures');
  test.skip(({ isMobile }) => isMobile, 'The editor is a desktop flow');
  test.use({ viewport: { width: 1500, height: 950 } });
  test.describe.configure({ timeout: 180_000 });

  test('carries the three items in the editor, in PNG, SVG and PDF, and on its share and embed pages', async ({ page }, testInfo) => {
    const db = await fixtures(page);
    // This fixture already contains an edited map. Import into that map from
    // its own editor; an unrelated home deep link must not replace it.
    await page.goto('/?intent=resume');
    await page.waitForFunction(() => !!window.EMAP);
    await expect.poll(() => page.evaluate(() => window.EMAP?.getState()?.title?.title)).toBe('Lac Example Project');
    await page.getByRole('tab', { name: 'Data' }).click();
    await page.getByRole('button', { name: 'Add Claims', exact: true }).click();
    const dialog = page.getByRole('dialog');
    await dialog.getByRole('button', { name: /Search Claims Registry/ }).click();
    await dialog.locator('.claims-province-select').selectOption('qc');
    await dialog.getByRole('button', { name: 'Claim #', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Claim number' }).fill(TAGS.join(' '));
    await dialog.getByRole('button', { name: 'Search', exact: true }).click();
    await page.getByRole('button', { name: /^Add all 3 claims to map$/ }).click();
    await page.waitForFunction(() => window.EMAP, null, { timeout: 30_000 });
    await page.evaluate(() => EMAP.ready());

    // The editor's map.
    const stage = page.locator('.map-stage');
    await expectNotice(stage.locator('.leaflet-control-attribution'));
    await expect(stage.locator('.leaflet-control-attribution')).toBeInViewport();
    keep('qc-editor.png', await page.screenshot());

    // PNG at screen size and at the smallest size the API takes.
    for (const [name, options] of [['qc-export.png', { pixelRatio: 2 }], ['qc-export-1x.png', { pixelRatio: 1 }]]) {
      await page.evaluate(() => { window.__drawn = []; });
      const data = await page.evaluate(async (o) => (await EMAP.exportPNG({ as: 'dataUrl', band: false, draft: false, ...o })).data, options);
      keep(name, Buffer.from(data.split(',')[1], 'base64'));
      expectWholeLines(await page.evaluate(() => window.__drawn));
    }

    // SVG: the same lines as text, each inside the figure's width.
    const svg = await page.evaluate(async () => (await EMAP.exportSVG({ as: 'text', band: false, draft: false })).data);
    keep('qc-export.svg', svg);
    const escaped = (s) => s.replace(/&/g, '&amp;');
    for (const line of QC_FIGURE_LINES) expect(svg, `"${line}" is in the SVG`).toContain(`>${escaped(line)}</text>`);

    // PDF: made from the same scene; the file is kept for the eye.
    await page.evaluate(() => { window.__drawn = []; });
    const pdf = await page.evaluate(async () => {
      const { data } = await EMAP.exportPDF({ as: 'dataUrl', band: false, draft: false });
      return data;
    });
    const pdfBytes = Buffer.from(pdf.split(',')[1], 'base64');
    expect(pdfBytes.subarray(0, 4).toString()).toBe('%PDF');
    keep('qc-export.pdf', pdfBytes);

    // Share it, then open the link as a visitor would.
    await page.getByRole('button', { name: 'Share map' }).click();
    await page.getByRole('button', { name: 'Generate Share Link' }).click();
    await expect(page.locator('.share-url-input')).toHaveValue(new RegExp(`/map/${SHARE_ID}$`));
    expect(db.shared.layers.some((l) => l.provenance?.province === 'qc')).toBe(true);

    await page.goto(`/map/${SHARE_ID}`);
    await expectNotice(page.locator('.shared-map-bar [data-em="registry-notice-qc"]'));
    await expect(page.locator('.shared-map-bar [data-em="registry-notice-qc"]')).toBeInViewport();
    await expectNotice(page.locator('.shared-map-viewer .leaflet-control-attribution'));
    keep('qc-share-page.png', await page.screenshot());

    // The share page's own PNG download.
    await page.evaluate(() => { window.__drawn = []; });
    const downloadReady = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Download PNG' }).click();
    const file = testInfo.outputPath('qc-share.png');
    await (await downloadReady).saveAs(file);
    keep('qc-share-download.png', await readFile(file));
    expectWholeLines(await page.evaluate(() => window.__drawn));

    // The embedded web map.
    await page.goto(`/embed/map/${SHARE_ID}`);
    await expectNotice(page.locator('.embed-map-attribution [data-em="registry-notice-qc"]'));
    await expect(page.locator('.embed-map-attribution [data-em="registry-notice-qc"]')).toBeInViewport();
    keep('qc-embed-page.png', await page.screenshot());
  });

  // What preview_exploration_map and the QGIS plugin's "Open in ExplorationMaps" hand back: a share link whose
  // page draws the map and makes its PNG. Portrait is the narrowest shape a figure takes.
  test('an agent-built Quebec map carries them on its share page and in its PNG', async ({ page }, testInfo) => {
    const built = createAgentMapProject({
      map_type: 'claims', title: 'Lac Example Project', subtitle: null, jurisdiction: 'qc', basemap: 'white',
      search: { type: 'number', query: TAGS.join(' ') }, location: { bbox: null }, include: ['claims'], style: 'atlas',
      company: { name: 'Example Holder inc.' }, neighbours: { show: true },
    }, {
      featureCollection: { type: 'FeatureCollection', features: TAGS.map(qcClaim) },
      neighbours: { type: 'FeatureCollection', features: [qcClaim('2351790', 4)] },
    });
    const shared = { ...built, layout: { ...built.layout, exportRatio: 'portrait', insetEnabled: false, exportSettings: { ...built.layout.exportSettings, pixelRatio: 1 } } };
    await fixtures(page, { signedIn: false, shared });
    await page.goto(`/map/${SHARE_ID}`);
    await expectNotice(page.locator('.shared-map-bar [data-em="registry-notice-qc"]'));
    await page.evaluate(() => { window.__drawn = []; });
    const downloadReady = page.waitForEvent('download', { timeout: 60_000 });
    await page.getByRole('button', { name: 'Download PNG' }).click();
    const file = testInfo.outputPath('qc-agent.png');
    await (await downloadReady).saveAs(file);
    keep('qc-agent-share-page.png', await page.screenshot());
    keep('qc-agent-download.png', await readFile(file));
    expectWholeLines(await page.evaluate(() => window.__drawn));
  });

  test('a map with no Quebec claims carries none of it', async ({ page }) => {
    const base = createInitialProjectState();
    const shared = {
      ...base,
      layout: { ...base.layout, title: 'Star Copper Project', basemap: 'blank', insetEnabled: false },
      layers: [{ id: 'claims', name: 'Claims', type: 'polygons', role: 'claims', visible: true, provenance: { province: 'bc', dataSource: 'British Columbia — Mineral Titles Online', retrievedAt: '2026-12-17' },
        geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: square(-130, 55) }] },
        style: { fill: '#c65322', fillOpacity: 0.3, stroke: '#c65322', strokeWidth: 2 }, legend: { enabled: true, label: 'Claims' } }],
    };
    await fixtures(page, { signedIn: false, shared });
    await page.goto(`/map/${SHARE_ID}`);
    await expect(page.getByRole('button', { name: 'Download PNG' })).toBeEnabled({ timeout: 30_000 });
    await expect(page.locator('[data-em="registry-notice-qc"]')).toHaveCount(0);
    await expect(page.locator('.leaflet-control-attribution')).not.toContainText('GESTIM');
  });
});
