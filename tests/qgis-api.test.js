// QGIS plugin API: /api/qgis/v1/{companies,claims,key,export}.
// The registry and Supabase are faked; rendering is real.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';

const state = vi.hoisted(() => ({ sb: null }));
vi.mock('../api/_lib/supabase-server.js', () => ({ serverSupabase: () => state.sb }));

const companiesHandler = (await import('../api/_lib/qgis/companies.js')).default;
const keyHandler = (await import('../api/_lib/qgis/key.js')).default;
const { createClaimsHandler, clearClaimsCache, expiryStatus, neighbourWindows, toPluginFeature } = await import('../api/_lib/qgis/claims.js');
const { createExportHandler, validateExportRequest, MAX_BODY_BYTES } = await import('../api/_lib/qgis/export.js');
const { renderFigureSvg, prettyHolder, frameExtent, LAYOUTS } = await import('../api/_lib/qgis/render.js');
const { measureText } = await import('../api/_lib/qgis/raster.js');
const { searchDirectory, companiesForTicker } = await import('../api/_lib/qgis/directory.js');
const { directorySource } = await import('../scripts/qgis/build-directory.mjs');
const agent = (await import('../api/agent.js')).default;

const FREE_KEY = 'em_live_free_0123456789abcdefghijklmnop';
const PRO_KEY = 'em_live_pro_0123456789abcdefghijklmnopq';
const REVOKED_KEY = 'em_live_revoked_0123456789abcdefghijkl';
const hash = (token) => createHash('sha256').update(token, 'utf8').digest('hex');

/** Minimal PostgREST-shaped fake: enough of the builder for these handlers. */
function fakeSupabase({ exportsUsed = {}, eventsTable = true } = {}) {
  const keys = [
    { id: 'k-free', user_id: 'u-free', name: 'QGIS', scopes: ['claims:search'], token_hash: hash(FREE_KEY), revoked_at: null, expires_at: null },
    { id: 'k-pro', user_id: 'u-pro', name: 'QGIS', scopes: ['claims:search'], token_hash: hash(PRO_KEY), revoked_at: null, expires_at: null },
    { id: 'k-rev', user_id: 'u-free', name: 'old', scopes: [], token_hash: hash(REVOKED_KEY), revoked_at: '2026-01-01T00:00:00Z', expires_at: null },
  ];
  const plans = { 'u-pro': 'pro' };
  const events = [];
  const builder = (table) => {
    const filters = {};
    let mode = 'select';
    let head = false;
    const result = () => {
      if (table === 'agent_api_keys') {
        if (mode === 'update') return { data: null, error: null };
        return { data: keys.find((k) => k.token_hash === filters.token_hash) || null, error: null };
      }
      if (table === 'user_plans') return { data: plans[filters.user_id] ? { plan: plans[filters.user_id] } : null, error: null };
      if (table === 'qgis_plugin_events') {
        if (!eventsTable) return { data: null, count: null, error: { message: 'relation does not exist' } };
        if (head) {
          const logged = events.filter((e) => e.user_id === filters.user_id && e.event === 'export' && e.status === 'ok').length;
          return { data: null, count: (exportsUsed[filters.user_id] || 0) + logged, error: null };
        }
        return { data: null, error: null };
      }
      return { data: null, error: null };
    };
    const api = {
      select(_cols, options) { head = Boolean(options?.head); return api; },
      insert(row) { mode = 'insert'; if (table === 'qgis_plugin_events' && eventsTable) events.push(row); return api; },
      update() { mode = 'update'; return api; },
      eq(column, value) { filters[column] = value; return api; },
      gte() { return api; },
      is() { return api; },
      maybeSingle() { return Promise.resolve(result()); },
      then(resolve, reject) { return Promise.resolve(result()).then(resolve, reject); },
    };
    return api;
  };
  return {
    events,
    rpcCalls: [],
    rpcOver: false,
    from: builder,
    rpc(name, args) { this.rpcCalls.push([name, args]); return Promise.resolve({ data: this.rpcOver, error: null }); },
    auth: { admin: { getUserById: (id) => Promise.resolve({ data: { user: { email: `geo@${id === 'u-pro' ? 'majorminer.com' : 'junior.ca'}` } } }) } },
  };
}

let ipCounter = 0;
function call(handler, { method = 'GET', query = {}, headers = {}, body } = {}) {
  ipCounter += 1;
  const out = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(name, value) { out.headers[name.toLowerCase()] = value; return res; },
    status(code) { out.status = code; return res; },
    json(value) { out.body = value; return value; },
    end(value) { out.body = value ?? out.body; return value; },
  };
  const req = { method, query, body, url: '/api/qgis/v1/x', headers: { 'x-real-ip': `198.51.100.${ipCounter % 250}`, 'x-em-install': '0b0e7c2e-6f6f-4d53-9f43-0d5b0d4f1a11', 'x-em-plugin': '0.1.0', 'x-em-qgis': '3.34.4', ...headers } };
  return Promise.resolve(handler(req, res)).then(() => out);
}

const square = (x, y, size = 0.02) => ({ type: 'Polygon', coordinates: [[[x, y], [x + size, y], [x + size, y + size], [x, y + size], [x, y]]] });
const bcRecord = (id, owner, x, y, goodTo, extra = {}) => ({
  type: 'Feature',
  geometry: square(x, y),
  properties: { TENURE_NUMBER_ID: id, OWNER_NAME: owner, CLAIM_NAME: `C${id}`, AREA_IN_HECTARES: 418.123456, GOOD_TO_DATE: `${goodTo}Z`, TENURE_TYPE_DESCRIPTION: 'Mineral', TENURE_SUB_TYPE_DESCRIPTION: 'CLAIM', TITLE_TYPE_DESCRIPTION: 'Mineral Cell Title Submission', PROTECTED_IND: 'N', ...extra },
});

const NOW = new Date('2026-12-15T12:00:00Z');
const SUBJECT = [
  bcRecord(1001, 'GOLIATH RESOURCES LTD', -129.80, 55.80, '2035-06-12'),
  bcRecord(1002, 'GOLIATH RESOURCES LTD', -129.78, 55.80, '2027-12-14'), // one day inside 12 months
  bcRecord(1003, 'GOLIATH RESOURCES LTD', -129.76, 55.80, '2027-12-15'), // exactly 12 months: not flagged
  bcRecord(1004, 'GOLIATH RESOURCES LTD', -129.74, 55.80, '2025-09-01', { PROTECTED_IND: 'Y' }),
  bcRecord(1999, 'GOLIATH GOLD CORP', -129.70, 55.80, '2030-01-01'),
];
const NEARBY = [
  ...SUBJECT,
  bcRecord(2001, 'DOLLY VARDEN SILVER CORPORATION', -129.80, 55.83, '2031-01-01'),
  bcRecord(2002, 'TEUTON RESOURCES CORP.', -129.76, 55.83, '2027-03-01'),
  bcRecord(2003, 'PLACER PETE', -129.79, 55.81, '2027-03-01', { TENURE_TYPE_DESCRIPTION: 'Placer' }),
];

function fakeSearch() {
  const calls = [];
  const search = async (args) => {
    calls.push(args);
    if (args.bbox) return { type: 'FeatureCollection', features: NEARBY, meta: { truncated: false } };
    const q = String(args.query).toUpperCase();
    return { type: 'FeatureCollection', features: SUBJECT.filter((f) => f.properties.OWNER_NAME.includes(q)), meta: { truncated: false } };
  };
  return { search, calls };
}

beforeEach(() => {
  state.sb = fakeSupabase();
  clearClaimsCache();
  delete process.env.QGIS_ENABLED_PROVINCES;
});

describe('company directory', () => {
  it('is generated from the published company matches and is not stale', () => {
    const onDisk = fs.readFileSync(path.join(process.cwd(), 'api/_lib/qgis/directory.data.js'), 'utf8');
    expect(onDisk).toBe(directorySource());
  });

  it('finds Goliath by ticker, by name and by registered holder', () => {
    for (const q of ['GOT', 'TSXV: GOT', 'goliath resources', 'Goliath Resources Ltd.']) {
      const [first] = searchDirectory(q, { province: 'bc' });
      expect(first, q).toMatchObject({ ticker: 'GOT', holder: 'GOLIATH RESOURCES LTD', province: 'bc', kind: 'company' });
    }
    expect(companiesForTicker('got', 'bc')).toHaveLength(1);
    expect(searchDirectory('g')).toEqual([]);
  });

  it('serves results only for enabled provinces and lists every province', async () => {
    const out = await call(companiesHandler, { query: { q: 'gold' } });
    expect(out.status).toBe(200);
    expect(out.body.results.length).toBeGreaterThan(0);
    expect(out.body.results.every((row) => row.province === 'bc')).toBe(true);
    expect(out.body.provinces.map((p) => [p.code, p.enabled])).toEqual([['bc', true], ['on', false], ['qc', false], ['sk', false], ['yt', false]]);
    process.env.QGIS_ENABLED_PROVINCES = 'bc,on';
    const both = await call(companiesHandler, { query: { q: 'gold' } });
    expect(both.body.provinces.find((p) => p.code === 'on').enabled).toBe(true);
    expect(both.body.results.some((row) => row.province === 'on')).toBe(true);
  });
});

describe('claims endpoint', () => {
  it('shows a sole holder by name in every registry\'s format', () => {
    const holder = (value, province) => toPluginFeature({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, 0], [1, 0], [1, 1], [0, 0]]] }, properties: { OWNER_NAME: value } }, 'subject', province, new Date()).properties.holder;
    expect(holder('(100) Dryden Gold Corp.', 'on')).toBe('Dryden Gold Corp.');
    expect(holder('CAMECO CORPORATION: 100.000%', 'sk')).toBe('CAMECO CORPORATION');
    expect(holder('Banyan Gold Corporation - 100%', 'yt')).toBe('Banyan Gold Corporation');
    expect(holder('A CORP: 50.000%; B CORP: 50.000%', 'sk')).toBe('A CORP: 50.000%; B CORP: 50.000%');
    expect(holder('Goliath Resources Ltd.', 'bc')).toBe('Goliath Resources Ltd.');
  });

  it('flags good-to dates inside 12 months, to the day', () => {
    expect(expiryStatus('2027-12-14', NOW)).toEqual({ expiry_flag: true, days_to_expiry: 364 });
    expect(expiryStatus('2027-12-15', NOW)).toEqual({ expiry_flag: false, days_to_expiry: 365 });
    expect(expiryStatus('2025-09-01', NOW).expiry_flag).toBe(true);
    expect(expiryStatus(null, NOW)).toEqual({ expiry_flag: false, days_to_expiry: null });
  });

  it('returns subject claims for a ticker with neighbours, excluding a similarly named holder', async () => {
    const { search, calls } = fakeSearch();
    const handler = createClaimsHandler({ search, now: () => NOW, supabase: () => state.sb });
    const out = await call(handler, { query: { province: 'bc', ticker: 'GOT' } });
    expect(out.status).toBe(200);
    const subject = out.body.features.filter((f) => f.properties.role === 'subject');
    const neighbours = out.body.features.filter((f) => f.properties.role === 'neighbour');
    expect(subject.map((f) => f.properties.claim_id)).toEqual(['1001', '1002', '1003', '1004']);
    expect(subject.map((f) => f.properties.expiry_flag)).toEqual([false, true, false, true]);
    expect(subject[3].properties).toMatchObject({ protected: true, days_to_expiry: -470 });
    expect(subject[0].properties).toEqual({
      role: 'subject', holder: 'GOLIATH RESOURCES LTD', claim_id: '1001', claim_name: 'C1001', hectares: 418.12,
      good_to_date: '2035-06-12', expiry_flag: false, days_to_expiry: 3101, province: 'BC', title_type: 'Mineral claim',
      tenure_type: 'Mineral', protected: false, source: 'BC Mineral Titles Online',
    });
    // The other Goliath is a neighbour, the placer tenure is dropped.
    expect(neighbours.map((f) => f.properties.claim_id).sort()).toEqual(['1999', '2001', '2002']);
    expect(out.body.meta).toMatchObject({ subject_total: 4, neighbour_total: 3, pages: 1, total: 7, province: 'bc', truncated: false });
    expect(out.body.meta.attribution).toMatch(/Open Government Licence/);
    expect(out.headers['cache-control']).toMatch(/s-maxage/);
    expect(calls.filter((c) => c.bbox)).toHaveLength(1);
    expect(state.sb.events.map((e) => e.event)).toEqual(['claims_search']);
    expect(state.sb.events[0]).toMatchObject({ install_id: '0b0e7c2e-6f6f-4d53-9f43-0d5b0d4f1a11', plugin_version: '0.1.0', province: 'bc' });
  });

  it('pages a result and reuses the cached registry answer', async () => {
    const { search, calls } = fakeSearch();
    const handler = createClaimsHandler({ search, now: () => NOW, supabase: () => state.sb });
    const first = await call(handler, { query: { province: 'bc', ticker: 'GOT', page_size: '3' } });
    expect(first.body.meta).toMatchObject({ page: 1, pages: 3, total: 7 });
    const registryCalls = calls.length;
    const ids = [...first.body.features];
    for (const page of ['2', '3']) ids.push(...(await call(handler, { query: { province: 'bc', ticker: 'GOT', page_size: '3', page } })).body.features);
    expect(new Set(ids.map((f) => f.properties.claim_id)).size).toBe(7);
    expect(calls.length).toBe(registryCalls);
    expect((await call(handler, { query: { province: 'bc', ticker: 'GOT', page_size: '3', page: '4' } })).status).toBe(400);
  });

  it('searches an extent, a free-text holder, and can skip neighbours', async () => {
    const { search } = fakeSearch();
    const handler = createClaimsHandler({ search, now: () => NOW, supabase: () => state.sb });
    const extent = await call(handler, { query: { province: 'bc', bbox: '-129.9,55.7,-129.6,55.9' } });
    expect(extent.body.features.every((f) => f.properties.role === 'extent')).toBe(true);
    expect(extent.body.meta.total).toBe(8);
    const holder = await call(handler, { query: { province: 'bc', holder: 'Goliath', neighbours: '0' } });
    expect(holder.body.meta).toMatchObject({ subject_total: 5, neighbour_total: 0 });
    expect(holder.body.meta.warnings.join(' ')).toMatch(/matched 2 registered holders/);
  });

  it('refuses disabled provinces, unknown tickers, empty searches and floods', async () => {
    const { search } = fakeSearch();
    const handler = createClaimsHandler({ search, now: () => NOW, supabase: () => state.sb });
    expect((await call(handler, { query: { province: 'on', holder: 'Dryden' } })).body.error.code).toBe('PROVINCE_DISABLED');
    expect((await call(handler, { query: { province: 'ab', holder: 'x' } })).status).toBe(400);
    expect((await call(handler, { query: { province: 'bc' } })).status).toBe(400);
    expect((await call(handler, { query: { province: 'bc', ticker: 'ZZZZ' } })).body.error.code).toBe('NOT_FOUND');
    expect((await call(handler, { query: { province: 'bc', holder: 'Nobody Mining' } })).body.error.code).toBe('NOT_FOUND');
    let last;
    for (let i = 0; i < 41; i += 1) last = await call(handler, { query: { province: 'bc', ticker: 'GOT' }, headers: { 'x-real-ip': '203.0.113.77' } });
    expect(last.status).toBe(429);
    expect(last.body.error).toMatchObject({ code: 'RATE_LIMITED', retryable: true });
  });

  it('reports a registry outage without leaking it', async () => {
    const handler = createClaimsHandler({ search: async () => { throw Object.assign(new Error('upstream WAF page <html>'), { status: 502 }); }, now: () => NOW, supabase: () => state.sb });
    const out = await call(handler, { query: { province: 'bc', ticker: 'GOT' } });
    expect(out.status).toBe(503);
    expect(out.body.error.message).not.toMatch(/WAF|html/);
  });

  it('gives distant claim groups their own neighbour window', () => {
    const far = [{ geometry: square(-129.8, 55.8) }, { geometry: square(-129.79, 55.8) }, { geometry: square(-122.0, 50.0) }];
    const windows = neighbourWindows(far);
    expect(windows).toHaveLength(2);
    expect(windows[0][2] - windows[0][0]).toBeLessThan(1);
  });
});

describe('API key endpoint', () => {
  it('reports tier, footer and remaining exports for a valid key', async () => {
    state.sb = fakeSupabase({ exportsUsed: { 'u-free': 3 } });
    const free = await call(keyHandler, { headers: { authorization: `Bearer ${FREE_KEY}` } });
    expect(free.status).toBe(200);
    expect(free.body).toMatchObject({ valid: true, tier: 'free', footer: true, key_name: 'QGIS', exports: { limit: 20, window_hours: 24, remaining: 17 } });
    const pro = await call(keyHandler, { headers: { authorization: `Bearer ${PRO_KEY}` } });
    expect(pro.body).toMatchObject({ tier: 'pro', footer: false, exports: { limit: 400 } });
    expect(state.sb.events.map((e) => [e.event, e.email_domain, e.tier])).toEqual([['key_check', 'junior.ca', 'free'], ['key_check', 'majorminer.com', 'pro']]);
    expect(JSON.stringify(state.sb.events)).not.toMatch(/geo@/);
  });

  it('rejects missing, unknown and revoked keys', async () => {
    for (const authorization of [undefined, 'Bearer nope', `Bearer em_live_${'x'.repeat(40)}`, `Bearer ${REVOKED_KEY}`]) {
      const out = await call(keyHandler, { headers: authorization ? { authorization } : {} });
      expect(out.status).toBe(401);
      expect(out.body.error.code).toBe('UNAUTHORIZED');
    }
  });

  it('never stores or compares a plaintext key', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/20260918223000_agent_api_foundation.sql'), 'utf8');
    expect(sql).toMatch(/token_hash text not null unique/);
    const auth = fs.readFileSync(path.join(process.cwd(), 'api/_lib/agent-auth.js'), 'utf8');
    expect(auth).toMatch(/\.eq\('token_hash', hash\)/);
  });
});

function exportBody(overrides = {}) {
  const feature = (role, holder, x, y, extra = {}) => ({ type: 'Feature', geometry: square(x, y), properties: { role, holder, claim_id: `${x}`, ...extra } });
  return {
    format: 'png', layout: 'letter_landscape', title: 'Goliath Resources – Mineral Claims', subtitle: 'British Columbia',
    extent: [-129.9, 55.74, -129.6, 55.9],
    layers: [
      { name: 'Subject claims', role: 'subject', features: { type: 'FeatureCollection', features: [feature('subject', 'GOLIATH RESOURCES LTD', -129.8, 55.8), feature('subject', 'GOLIATH RESOURCES LTD', -129.78, 55.8, { expiry_flag: true, days_to_expiry: 30 })] } },
      { name: 'Neighbours', role: 'neighbour', features: { type: 'FeatureCollection', features: [feature('neighbour', 'DOLLY VARDEN SILVER CORPORATION', -129.8, 55.83), feature('neighbour', 'TEUTON RESOURCES CORP.', -129.72, 55.83)] } },
      { name: 'Drill collars', role: 'other', geometry_type: 'point', style: { fill: '#1f6fb2' }, label_field: 'hole', features: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-129.75, 55.79] }, properties: { hole: 'GD-24-001' } }] } },
    ],
    sources: ['BC Mineral Titles Online. Contains information licensed under the Open Government Licence – British Columbia.'],
    ...overrides,
  };
}

describe('export endpoint', () => {
  const handler = createExportHandler({ supabase: () => state.sb, now: () => NOW });
  const post = (body, key) => call(handler, { method: 'POST', body, headers: key ? { authorization: `Bearer ${key}` } : {} });

  it('requires a key and handles a bad one', async () => {
    const none = await post(exportBody());
    expect(none.status).toBe(401);
    expect(none.body.error.message).toMatch(/free ExplorationMaps API key/);
    expect((await post(exportBody(), `em_live_${'z'.repeat(40)}`)).status).toBe(401);
    expect((await post(exportBody(), REVOKED_KEY)).status).toBe(401);
  });

  it('renders a PNG with the footer on the free tier and logs the export', async () => {
    const out = await post(exportBody(), FREE_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['content-type']).toBe('image/png');
    expect(out.headers['x-em-footer']).toBe('1');
    expect(out.headers['x-em-tier']).toBe('free');
    expect(out.headers['x-em-exports-remaining']).toBe('19');
    expect(out.body.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
    expect(out.body.readUInt32BE(16)).toBe(2640);
    expect(state.sb.events.at(-1)).toMatchObject({ event: 'export', status: 'ok', tier: 'free', format: 'png', user_id: 'u-free', email_domain: 'junior.ca' });
  });

  it('renders a clean vector PDF for a paid account', async () => {
    const out = await post(exportBody({ format: 'pdf' }), PRO_KEY);
    expect(out.status).toBe(200);
    expect(out.headers['content-type']).toBe('application/pdf');
    expect(out.headers['x-em-footer']).toBe('0');
    expect(out.body.subarray(0, 5).toString()).toBe('%PDF-');
    // The bundled typeface is embedded; a fallback to Helvetica means the fonts did not load.
    const text = out.body.toString('latin1');
    expect(text).toMatch(/\/FontName \/[A-Z]{6}\+Inter/);
    expect(text).not.toContain('Helvetica');
  });

  it('decides the footer from the account, not from the request', () => {
    const request = validateExportRequest({ ...exportBody(), footer: false, tier: 'pro' }).value;
    expect(request).not.toHaveProperty('footer');
    const free = renderFigureSvg(request, { footer: true, measure: measureText, date: NOW }).svg;
    const paid = renderFigureSvg(request, { footer: false, measure: measureText, date: NOW }).svg;
    expect(free).toContain('Made with ExplorationMaps');
    expect(paid).not.toContain('ExplorationMaps');
    for (const svg of [free, paid]) {
      expect(svg).toContain('Open Government Licence');
      expect(svg).toContain('not a legal survey');
    }
  });

  it('enforces the daily limit per tier and falls back to the shared limiter', async () => {
    state.sb = fakeSupabase({ exportsUsed: { 'u-free': 20, 'u-pro': 20 } });
    const limited = await post(exportBody(), FREE_KEY);
    expect(limited.status).toBe(429);
    expect(limited.body.error.message).toMatch(/20 renders per 24 hours/);
    expect((await post(exportBody(), PRO_KEY)).status).toBe(200);

    state.sb = fakeSupabase({ eventsTable: false });
    expect((await post(exportBody(), FREE_KEY)).status).toBe(200);
    expect(state.sb.rpcCalls[0]).toEqual(['check_rate_limit', { p_bucket: 'qgis-export', p_subject: 'u-free', p_max: 20, p_window_seconds: 86400 }]);
    state.sb.rpcOver = true;
    expect((await post(exportBody(), FREE_KEY)).status).toBe(429);
  });

  it('rejects malformed and oversized requests', async () => {
    const bad = [
      [{ format: 'svg' }, 400], [{ title: '' }, 400], [{ extent: [0, 0, 0, 0] }, 400], [{ extent: [-140, 40, -60, 60] }, 400],
      [{ layers: [] }, 400], [{ layout: 'poster' }, 400],
      [{ layers: [{ name: 'x', features: { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[999, 0], [1, 1], [0, 1], [999, 0]]] } }] } }] }, 400],
      [{ backdrop: { image: 'PHN2Zz48L3N2Zz4=', mime: 'image/svg+xml', bbox_3857: [0, 0, 1, 1] } }, 400],
      [{ backdrop: { image: 'PHN2Zz48L3N2Zz4=', mime: 'image/png', bbox_3857: [0, 0, 1, 1] } }, 400],
    ];
    for (const [override, status] of bad) {
      const out = await post(exportBody(override), FREE_KEY);
      expect(out.status, JSON.stringify(override).slice(0, 60)).toBe(status);
      expect(out.body.error.code).toBe('INVALID_REQUEST');
    }
    const huge = await post(exportBody({ sources: ['x'.repeat(MAX_BODY_BYTES)] }), FREE_KEY);
    expect(huge.status).toBe(413);
    expect(state.sb.events.filter((e) => e.status === 'ok')).toHaveLength(0);
  });

  it('escapes text and ignores unsafe style values', () => {
    const request = validateExportRequest(exportBody({ title: '<script>alert(1)</script> & "Co"', layers: [{ name: '</text><image href="http://evil"/>', role: 'other', style: { fill: 'url(#x)" onload="x' }, features: exportBody().layers[0].features }] })).value;
    const { svg } = renderFigureSvg(request, { footer: true, measure: measureText, date: NOW });
    expect(svg).not.toMatch(/<script|onload=|href="http/);
    expect(svg).toContain('&lt;script&gt;');
  });
});

describe('figure layout', () => {
  const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

  it('places every label clear of other labels, the legend, scale bar and inset', () => {
    // A dense district: 40 holders in a grid around the subject.
    const features = [];
    for (let i = 0; i < 40; i += 1) {
      const x = -129.9 + (i % 8) * 0.035, y = 55.74 + Math.floor(i / 8) * 0.03;
      features.push({ type: 'Feature', geometry: square(x, y, 0.03), properties: { role: 'neighbour', holder: `HOLDER NUMBER ${i} EXPLORATION LTD`, province: 'BC' } });
    }
    const request = validateExportRequest(exportBody({ layers: [exportBody().layers[0], { name: 'N', role: 'neighbour', features: { type: 'FeatureCollection', features } }] })).value;
    for (const layout of Object.keys(LAYOUTS)) {
      const { stats } = renderFigureSvg({ ...request, layout }, { footer: true, measure: measureText, date: NOW });
      expect(stats.labels_placed).toBeGreaterThan(3);
      const boxes = stats.label_boxes;
      for (let a = 0; a < boxes.length; a += 1) {
        for (let b = a + 1; b < boxes.length; b += 1) expect(overlap(boxes[a], boxes[b]), `${layout} labels ${a}/${b}`).toBe(0);
        for (const obstacle of stats.obstacles) expect(overlap(boxes[a], obstacle), `${layout} label ${a} vs furniture`).toBe(0);
        expect(boxes[a].x).toBeGreaterThanOrEqual(stats.frame.x);
        expect(boxes[a].x + boxes[a].w).toBeLessThanOrEqual(stats.frame.x + stats.frame.w);
      }
      const [legendBox, scale] = [stats.obstacles[1], stats.obstacles[0]];
      expect(overlap(legendBox, scale)).toBe(0);
    }
  });

  it('keeps each layout on its page and matches the frame aspect the plugin uses', () => {
    expect(Object.fromEntries(Object.entries(LAYOUTS).map(([k, v]) => [k, v.aspect]))).toEqual({ letter_landscape: 1.525, a4_landscape: 1.685, slide_16_9: 2.22 });
    const request = validateExportRequest(exportBody()).value;
    for (const [name, layout] of Object.entries(LAYOUTS)) {
      const { stats, svg } = renderFigureSvg({ ...request, layout: name }, { footer: true, measure: measureText, date: NOW });
      expect(stats.frame.w / stats.frame.h).toBeCloseTo(layout.aspect, 3);
      expect(stats.frame.y + stats.frame.h + 34).toBeLessThanOrEqual(layout.height - 20);
      expect(svg).toContain('LEGEND');
      expect(svg).toContain('Good-to date within 12 months');
    }
    const [x0, y0, x1, y1] = frameExtent([-129.9, 55.74, -129.6, 55.9], 1.525);
    expect((x1 - x0) / (y1 - y0)).toBeCloseTo(1.525, 6);
  });

  it('writes registry names in readable case', () => {
    expect(prettyHolder('GOLIATH RESOURCES LTD')).toBe('Goliath Resources Ltd.');
    expect(prettyHolder('IDM MINING LTD.')).toBe('IDM Mining Ltd.');
    expect(prettyHolder('DOLLY VARDEN SILVER CORPORATION')).toBe('Dolly Varden Silver Corporation');
    expect(prettyHolder('Dryden Gold Corp.')).toBe('Dryden Gold Corp.');
  });
});

describe('deployment wiring', () => {
  const vercel = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8'));

  it('routes the plugin API through the existing agent function', async () => {
    for (const name of ['companies', 'claims', 'key', 'export']) {
      expect(vercel.rewrites).toContainEqual({ source: `/api/qgis/v1/${name}`, destination: `/api/agent?action=qgis-${name}` });
    }
    expect(vercel.functions['api/agent.js'].includeFiles).toContain('api/_lib/qgis/fonts/*.ttf');
    const out = await call(agent, { query: { action: 'qgis-companies', q: 'GOT' } });
    expect(out.status).toBe(200);
    expect(out.body.results[0].ticker).toBe('GOT');
    // The Hobby plan allows 12 functions; the plugin API must not add one.
    const functions = fs.readdirSync(path.join(process.cwd(), 'api')).filter((f) => /\.(js|ts)$/.test(f));
    expect(functions.length).toBeLessThanOrEqual(12);
  });

  it('keeps the usage log private', () => {
    const sql = fs.readFileSync(path.join(process.cwd(), 'supabase/migrations/20261215180500_qgis_plugin_events.sql'), 'utf8');
    expect(sql).toMatch(/alter table public\.qgis_plugin_events enable row level security/);
    expect(sql).toMatch(/revoke all on table public\.qgis_plugin_events from anon, authenticated/);
    expect(sql).not.toMatch(/\bemail text\b/);
  });
});
