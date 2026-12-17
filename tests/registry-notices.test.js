import { describe, it, expect, vi, afterEach } from 'vitest';
import {
  QC_SOURCE_LINE, QC_AGREEMENT_URL, QC_NOT_OFFICIAL_NOTICE, QC_NOTICE_TEXT, QC_FIGURE_LINES, QC_ATTRIBUTION_HTML,
  isQuebecClaimsLayer, layersShowQuebecClaims, projectShowsQuebecClaims, registryFigureLines,
  QC_NOTE_LINES, QC_ATTRIBUTION, isQuebecClaimsOverlay,
} from '../shared/registryNotices.js';
import { readFileSync } from 'node:fs';
import { layersWithNearbyClaims } from '../src/utils/nearbyClaims.js';
import { collectScene } from '../src/webexport/collect.js';
import { buildPackage } from '../src/webexport/build.js';
import { packageFromModel } from '../src/features/tour3d/packageFromModel';
import { parseTourPackage, NOTICE_URLS } from '../src/features/tour3d/package';
import { exportTourHtml } from '../src/features/tour3d/export';
import { layerDataFile } from '../src/utils/layerDataExport.js';
import { blobAs } from '../src/utils/svg';
import { AGENT_JURISDICTIONS } from '../shared/agentSchema.js';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';

// Quebec's conditions for using GESTIM data (docs/qgis-plugin.md, "Registry
// licences"): the exact source line, the data agreement link and a
// not-official notice wherever Quebec claims are shown.

const square = { type: 'Polygon', coordinates: [[[-74.4, 49.9], [-74.39, 49.9], [-74.39, 49.91], [-74.4, 49.91], [-74.4, 49.9]]] };
const claim = (tag) => ({ type: 'Feature', properties: { TAG_NUMBER: tag, OWNER_NAME: 'Example Holder inc.' }, geometry: square });
const fc = (...tags) => ({ type: 'FeatureCollection', features: tags.map(claim) });
const layer = (provenance, extra = {}) => ({ id: 'l', name: 'Claims', type: 'polygons', role: 'claims', visible: true, geojson: fc('2351771'), ...(provenance ? { provenance } : {}), ...extra });

describe('the Quebec notice text', () => {
  it('is the wording the authorisation asks for, to the character', () => {
    expect(QC_SOURCE_LINE).toBe('Source : GESTIM, © Gouvernement du Québec');
    expect(QC_AGREEMENT_URL).toBe('https://diffusion.mern.gouv.qc.ca/public/GESTIM/cartes_quebec_minier/entente.pdf');
    expect(QC_NOT_OFFICIAL_NOTICE).toMatch(/not the official map of Quebec mining titles/i);
  });

  it('carries all three items in every form it is shown in', () => {
    for (const text of [QC_NOTICE_TEXT, QC_FIGURE_LINES.join('\n'), QC_ATTRIBUTION_HTML]) {
      expect(text).toContain(QC_SOURCE_LINE);
      expect(text).toContain(QC_NOT_OFFICIAL_NOTICE);
      expect(text).toContain(QC_AGREEMENT_URL);
    }
    expect(QC_ATTRIBUTION_HTML).toContain(`href="${QC_AGREEMENT_URL}"`);
  });

  it('keeps each figure line short enough for the narrowest figure, the URL being the longest', () => {
    expect(QC_FIGURE_LINES[0]).toBe(QC_SOURCE_LINE);
    expect(Math.max(...QC_FIGURE_LINES.map((l) => l.length))).toBe(QC_AGREEMENT_URL.length);
  });
});

describe('which maps show Quebec claims', () => {
  it('knows a Quebec layer from the registry search, the agent builder and the nearby claims', () => {
    expect(isQuebecClaimsLayer(layer({ province: 'qc' }))).toBe(true);
    expect(isQuebecClaimsLayer(layer({ jurisdiction: 'qc' }))).toBe(true);
    expect(isQuebecClaimsLayer(layer(null, { sourceName: 'agent:qc' }))).toBe(true);
    expect(isQuebecClaimsLayer(layer({ province: 'QC' }))).toBe(true);
    for (const other of [layer({ province: 'bc' }), layer({ province: 'on' }), layer({ jurisdiction: 'us-nv' }), layer(null), null]) {
      expect(isQuebecClaimsLayer(other)).toBe(false);
    }
  });

  it('asks for the notice only while Quebec claims are on the map', () => {
    expect(registryFigureLines([layer({ province: 'bc' }), layer({ province: 'qc' })])).toEqual(QC_FIGURE_LINES);
    expect(registryFigureLines([layer({ province: 'bc' })])).toEqual([]);
    expect(registryFigureLines([layer({ province: 'qc' }, { visible: false })])).toEqual([]);
    expect(registryFigureLines([layer({ province: 'qc' }, { geojson: fc() })])).toEqual([]);
    expect(layersShowQuebecClaims(undefined)).toBe(false);
  });

  it('counts nearby claims, which are not a layer in the editor', () => {
    const near = { visible: true, features: fc('1', '2').features, ownerField: 'OWNER_NAME', ownerColors: {}, province: 'qc' };
    expect(projectShowsQuebecClaims({ layers: [], areaClaims: near })).toBe(true);
    expect(projectShowsQuebecClaims({ layers: [], areaClaims: { ...near, visible: false } })).toBe(false);
    expect(projectShowsQuebecClaims({ layers: [], areaClaims: { ...near, province: 'bc' } })).toBe(false);
    expect(projectShowsQuebecClaims({ layers: [layer({ province: 'qc' })] })).toBe(true);
    expect(projectShowsQuebecClaims(null)).toBe(false);
  });

  it('keeps the province on nearby claims when an export or a share turns them into layers', () => {
    const project = { layers: [], areaClaims: { visible: true, features: fc('1', '2').features, ownerField: 'OWNER_NAME', ownerColors: {}, province: 'qc' } };
    const layers = layersWithNearbyClaims(project);
    expect(layers).toHaveLength(1);
    expect(registryFigureLines(layers)).toEqual(QC_FIGURE_LINES);
    expect(registryFigureLines(layersWithNearbyClaims({ ...project, areaClaims: { ...project.areaClaims, province: 'bc' } }))).toEqual([]);
  });
});

describe('Quebec claims leaving as data', () => {
  it('puts the notice in a downloaded GeoJSON and CSV, and in neither for another province', async () => {
    const qc = layer({ province: 'qc' });
    const geojson = JSON.parse(await blobAs(layerDataFile(qc, 'geojson', 'Map').blob, 'text'));
    expect(geojson.attribution).toBe(QC_NOTICE_TEXT);
    expect(geojson.features).toEqual(qc.geojson.features);
    const csv = await blobAs(layerDataFile(qc, 'csv', 'Map').blob, 'text');
    expect(csv.trimEnd().split('\r\n').at(-1)).toBe(`"# ${QC_NOTICE_TEXT}"`);

    const bc = layer({ province: 'bc' });
    expect(JSON.parse(await blobAs(layerDataFile(bc, 'geojson', 'Map').blob, 'text'))).toEqual(bc.geojson);
    expect(await blobAs(layerDataFile(bc, 'csv', 'Map').blob, 'text')).not.toContain('GESTIM');
  });
});

describe('agent and MCP maps of Quebec claims', () => {
  it('returns the notice as the jurisdiction caveat, which every response lists in its warnings', () => {
    expect(AGENT_JURISDICTIONS.qc.caveat).toBe(QC_NOTICE_TEXT);
  });

  it('builds a project whose claims and neighbours are known as Quebec claims', () => {
    const project = createAgentMapProject({
      map_type: 'claims', title: 'Lac Example Project', subtitle: null, jurisdiction: 'qc',
      search: { type: 'company', query: 'Example Holder' }, location: { bbox: null }, include: ['claims'], style: 'atlas',
      company: { name: 'Example Holder inc.' },
    }, { featureCollection: fc('2351771'), neighbours: fc('2351790') });
    expect(project.layers).toHaveLength(2);
    expect(project.layers.every(isQuebecClaimsLayer)).toBe(true);
    expect(registryFigureLines(project.layers)).toEqual(QC_FIGURE_LINES);
  });
});

describe('/api/claims Quebec responses', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    delete process.env.SUPABASE_URL;
    delete process.env.SUPABASE_ANON_KEY;
  });

  const mockRes = () => ({
    headers: {}, statusCode: null, body: null,
    setHeader(k, v) { this.headers[k] = v; },
    status(c) { this.statusCode = c; return this; },
    json(b) { this.body = b; return this; },
    end() { return this; },
  });
  const row = { tag_number: '2351771', owner_name: 'Example Holder inc.', status: 'Actif', good_to_date: '2028-06-17', area_hectares: 52.4, title_type: 'CDC', geometry: square };

  async function ask(query, ip) {
    process.env.SUPABASE_URL = 'https://stub.supabase.co';
    process.env.SUPABASE_ANON_KEY = 'anon';
    vi.resetModules();
    vi.stubGlobal('fetch', vi.fn(async () => {
      const headers = new Map([['content-type', 'application/json'], ['content-range', '0-0/1']]);
      return { ok: true, status: 200, headers, json: async () => [row], text: async () => JSON.stringify([row]) };
    }));
    const { default: handler } = await import('../api/claims.js');
    const res = mockRes();
    await handler({ method: 'GET', query, url: '/api/claims', headers: { 'x-forwarded-for': ip } }, res);
    return res;
  }

  // Condition 1, no raw redistribution: the table is closed to the public anon key, so the proxy reads it with
  // the service-role key, and never sends that key anywhere but the Quebec table and its bbox function.
  it('read the Quebec table with the server-only key when there is one', async () => {
    process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
    try {
      for (const [query, ip] of [[{ q: '2351771', type: 'number', province: 'qc' }, '10.77.1.1'], [{ bbox: '-74.5,49.8,-74.3,50.0', province: 'qc' }, '10.77.1.2']]) {
        const res = await ask(query, ip);
        expect(res.statusCode).toBe(200);
        const calls = fetch.mock.calls;
        expect(calls.length).toBeGreaterThan(0);
        for (const [url, init] of calls) {
          expect(String(url)).toMatch(/^https:\/\/stub\.supabase\.co\/rest\/v1\/(qc_claims\?|rpc\/qc_claims_in_bbox\?)/);
          expect(init.headers).toMatchObject({ apikey: 'service', Authorization: 'Bearer service' });
        }
      }
    } finally {
      delete process.env.SUPABASE_SERVICE_ROLE_KEY;
    }
  });

  it('close the table and the bbox function to the public key in the database', async () => {
    const { readFile } = await import('node:fs/promises');
    const sql = (await readFile('supabase/migrations/20261217170000_qc_claims_server_only.sql', 'utf8')).replace(/--.*$/gm, '').replace(/\s+/g, ' ');
    expect(sql).toContain('drop policy if exists "qc_claims public read" on public.qc_claims;');
    expect(sql).toContain('revoke all on table public.qc_claims from public, anon, authenticated;');
    expect(sql).toMatch(/revoke execute on function public\.qc_claims_in_bbox\([^)]*\) from public, anon, authenticated;/);
    expect(sql).not.toMatch(/to (anon|authenticated|public)\b/);
  });

  it('carry the source line, the notice and the agreement link in meta, for a search and for a bbox', async () => {
    for (const [query, ip] of [[{ q: '2351771', type: 'number', province: 'qc' }, '10.77.0.1'], [{ bbox: '-74.5,49.8,-74.3,50.0', province: 'qc' }, '10.77.0.2']]) {
      const res = await ask(query, ip);
      expect(res.statusCode).toBe(200);
      expect(res.body.features.length).toBeGreaterThan(0);
      expect(res.body.meta).toMatchObject({ attribution: QC_SOURCE_LINE, notice: QC_NOT_OFFICIAL_NOTICE, licence_url: QC_AGREEMENT_URL });
    }
  });
});

describe('3D: studio overlays, the Web 3D export and the tour', () => {
  it('writes the three items as notes for a 3D figure, none wider than the URL line', () => {
    expect(QC_NOTE_LINES).toEqual([QC_SOURCE_LINE, QC_NOT_OFFICIAL_NOTICE, `Data agreement: ${QC_AGREEMENT_URL}`]);
    expect(QC_ATTRIBUTION).toMatchObject({ registry: 'qc', source: QC_SOURCE_LINE, notice: QC_NOT_OFFICIAL_NOTICE, licence_url: QC_AGREEMENT_URL });
  });

  it('knows a 3D overlay of Quebec claims by its province, or by its registry credit on a figure saved before', () => {
    expect(isQuebecClaimsOverlay({ role: 'claims', province: 'qc' })).toBe(true);
    expect(isQuebecClaimsOverlay({ role: 'claims', credit: 'Claims: Quebec GESTIM, retrieved 2026-11-02' })).toBe(true);
    expect(isQuebecClaimsOverlay({ role: 'claims', province: 'on', credit: 'Claims: Ontario MLAS, retrieved 2026-11-02' })).toBe(false);
    expect(isQuebecClaimsOverlay({ role: 'overlay', province: 'qc' })).toBe(false); // an uploaded outline is not registry data
    expect(isQuebecClaimsOverlay(null)).toBe(false);
  });

  const ring = [[[-74.4, 49.9], [-74.39, 49.9], [-74.39, 49.91], [-74.4, 49.91], [-74.4, 49.9]]];
  const claimsLayer = (id, provenance) => ({ id, name: id, role: 'claims', dataSource: 'registry', visible: true, provenance, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { TAG_NUMBER: '2351771' }, geometry: { type: 'Polygon', coordinates: ring } }] } });
  const heightAt = () => 300;

  it('puts the licence terms in the Web 3D manifest and claims.json, and marks each Quebec claim', () => {
    const scene = collectScene({ layers: [claimsLayer('qc', { province: 'qc' }), claimsLayer('other', { province: 'on' })], layout: {} });
    expect(scene.claims.map((c) => c.registry)).toEqual(['qc', null]);
    const { json } = buildPackage(scene, heightAt, {});
    const want = { registry: 'qc', source: QC_SOURCE_LINE, notice: QC_NOT_OFFICIAL_NOTICE, licence_url: QC_AGREEMENT_URL };
    expect(json['scene.json'].attribution.claims).toMatchObject(want);
    expect(json['claims.json'].attribution).toMatchObject(want);
    expect(json['claims.json'].claims.map((c) => c.registry)).toEqual(['qc', null]);
  });

  it('counts Quebec nearby claims, and leaves a map without Quebec claims alone', () => {
    const near = (province) => ({ visible: true, province, features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: ring } }] });
    const withNear = buildPackage(collectScene({ layers: [claimsLayer('mine', { province: 'on' })], areaClaims: near('qc'), layout: {} }), heightAt, {}).json;
    expect(withNear['scene.json'].attribution.claims).toMatchObject({ registry: 'qc' });
    const none = buildPackage(collectScene({ layers: [claimsLayer('mine', { province: 'on' })], areaClaims: near('on'), layout: {} }), heightAt, {}).json;
    expect(none['scene.json'].attribution.claims).toBeNull();
    expect(none['claims.json']).not.toHaveProperty('attribution');
  });

  it('shows the terms in the export\'s preview page from the manifest, with the link', () => {
    const html = readFileSync('src/webexport/preview.html', 'utf8');
    expect(html).toContain('id="registry"');
    expect(html).toMatch(/S\.attribution\?\.claims/);
    expect(html).toMatch(/a\.href = reg\.licence_url/);
  });

  const tourState = (overlay) => ({
    state: { title: 'Lac Example', crs: 'EPSG:4326', valueCol: 'Cu_pct', bins: [0.1, 0.2, 0.5, 1], overlays: [{ role: 'claims', crs: 'EPSG:4326', data: { features: [{ g: 'A', p: { number: '2351771' }, c: ring }] }, ...overlay }] },
    project: { posDown: false, latlon: true },
    files: [
      { role: 'collar', header: ['Hole', 'Lon', 'Lat', 'Elev', 'Az', 'Dip', 'Depth'], cols: { hole: 0, lon: 1, lat: 2, elev: 3, az: 4, dip: 5, depth: 6 }, rows: [['H1', '-74.395', '49.905', '300', '0', '-60', '100']] },
      { role: 'assay', header: ['Hole', 'From', 'To', 'Cu_pct'], cols: { hole: 0, from: 1, to: 2 }, grades: [{ name: 'Cu_pct', i: 3 }], rows: [['H1', '0', '10', '0.5']] },
    ],
  });
  const NOTICE = { text: `${QC_SOURCE_LINE}. ${QC_NOT_OFFICIAL_NOTICE} Data agreement:`, url: QC_AGREEMENT_URL };

  it('carries the notice into a tour made from Quebec project claims, and into none made from others', () => {
    for (const overlay of [{ province: 'qc' }, { credit: 'Claims: Quebec GESTIM, retrieved 2026-11-02' }]) {
      const pkg = packageFromModel(tourState(overlay));
      expect(pkg.config.notices).toEqual([NOTICE]);
      expect(parseTourPackage(JSON.stringify(pkg)).config.notices).toEqual([NOTICE]);
    }
    expect(packageFromModel(tourState({ province: 'on' })).config.notices).toBeUndefined();
    // Neighbours are not drawn in a tour, so Quebec neighbours alone bring no notice.
    const s = tourState({ province: 'on' }); s.state.overlays.push({ ...s.state.overlays[0], province: 'qc', group: 'neighbours' });
    expect(packageFromModel(s).config.notices).toBeUndefined();
  });

  it('accepts only the agreement link in a tour package, and the viewer writes the notice out with it', () => {
    expect(NOTICE_URLS).toEqual([QC_AGREEMENT_URL]);
    const pkg = packageFromModel(tourState({ province: 'qc' }));
    for (const change of [(n) => { n.url = 'https://example.test/entente.pdf'; }, (n) => { n.url = 'javascript:alert(1)'; }, (n) => { n.text = ''; }, (n) => { n.html = '<b>x</b>'; }, (n) => { n.text = 'x'.repeat(501); }]) {
      const bad = structuredClone(pkg); change(bad.config.notices[0]);
      expect(() => parseTourPackage(JSON.stringify(bad))).toThrow('Invalid tour package');
    }
    const many = structuredClone(pkg); many.config.notices = Array(5).fill(NOTICE);
    expect(() => parseTourPackage(JSON.stringify(many))).toThrow('Invalid tour package');
    const html = exportTourHtml(pkg, readFileSync('src/features/tour3d/tour-template.html', 'utf8'), '/* three */');
    expect(html).toContain('<div id="registry" hidden></div>');
    expect(html).toContain(JSON.stringify(QC_SOURCE_LINE).slice(1, -1));
    expect(html).toContain(QC_AGREEMENT_URL);
    expect(html).toMatch(/a\.href=n\.url/);
  });
});
