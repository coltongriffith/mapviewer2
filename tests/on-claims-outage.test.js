import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isRetryableError, friendlySearchError } from '../src/hooks/useClaims.js';
import { savedCopyNotice } from '../src/utils/scopingNotice.js';
import { getMlas, loadAll, publish, rowFromFeature, seedFromArchive } from '../scripts/update-on-claims.mjs';

// Ontario's MLAS outage of 2026-12-28, and the saved copy that can stand in.

const square = (x = -81, y = 48, d = 0.01) => ({ type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] });
const json = (body, status = 200) => ({ ok: status < 300, status, headers: new Map(), json: async () => body, text: async () => JSON.stringify(body) });
const OUTAGE = { error: { code: 400, extendedCode: -2147467261, message: 'Unable to complete operation.' } };
const daysAgo = (n) => new Date(Date.now() - n * 86400000).toISOString().slice(0, 10);
const layer = { name: 'Mining Claim', type: 'Feature Layer', maxRecordCount: 2000, geometryType: 'esriGeometryPolygon', fields: [
  { name: 'OBJECTID', type: 'esriFieldTypeOID' }, { name: 'TENURE_NUMBER_ID', type: 'esriFieldTypeString', length: 10 },
  { name: 'HOLDER', type: 'esriFieldTypeString', length: 4000 }, { name: 'TENURE_STATUS_DESC', type: 'esriFieldTypeString', length: 50 }] };
const copyRow = (id, over = {}) => ({ id, number: `10${id}`, holder: '(100) EXAMPLE GOLD CORP.', title_type: 'Single Cell Mining Claim', status: 'Active',
  issue_date: '2020-04-10', anniversary_date: '2027-04-10', due_date: '2027-04-10', geometry: square(), ...over });

let copyDate; let copyRows; let queries; let copyCalls;
const mlas = (u) => {
  if (!/\/query\?/.test(u)) return json(/MapServer\/\d+\?/.test(u) ? layer : { layers: [{ id: 1, name: 'Mining Claim', type: 'Feature Layer' }] });
  return json(queries(u));
};
beforeEach(() => {
  vi.resetModules();
  vi.spyOn(console, 'error').mockImplementation(() => {});
  copyDate = null; copyRows = []; copyCalls = []; queries = () => OUTAGE;
  process.env.SUPABASE_URL = 'https://db.example';
  process.env.SUPABASE_SERVICE_ROLE_KEY = 'service';
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = decodeURIComponent(String(url));
    if (!u.startsWith('https://db.example')) return mlas(u);
    if (u.includes('on_claims_state')) return json([{ retrieved_on: copyDate }]);
    copyCalls.push(u);
    return json(copyRows);
  }));
});
afterEach(() => {
  vi.unstubAllGlobals(); vi.restoreAllMocks();
  delete process.env.SUPABASE_URL; delete process.env.SUPABASE_SERVICE_ROLE_KEY;
});

let ip = 1;
async function run(query) {
  const { default: handler } = await import('../api/claims.js');
  const res = { statusCode: 200, setHeader() {}, status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
  await handler({ method: 'GET', url: '/api/claims', query: { province: 'on', ...query }, headers: { 'x-forwarded-for': `10.44.0.${ip++}` } }, res);
  return res;
}
const SEARCHES = [{ q: '101', type: 'number' }, { q: 'Example Gold', type: 'company' }, { bbox: '-81.1,47.9,-80.9,48.1' }];

describe('when MLAS fails every query', () => {
  it.each(SEARCHES)('says the registry is down: %o', async (query) => {
    const res = await run(query);
    expect(res.statusCode).toBe(502);
    expect(res.body.code).toBe('registry_down');
    expect(res.body.error).toMatch(/^Ontario's claims registry is down right now\./);
    // The search form keeps the sentence whole and offers Try again.
    const shown = friendlySearchError(new Error(res.body.error));
    expect(shown).toBe(res.body.error);
    expect(isRetryableError(shown)).toBe(true);
  });

  it.each(SEARCHES)('answers from the saved copy and dates it: %o', async (query) => {
    copyDate = daysAgo(3); copyRows = [copyRow(1)];
    const res = await run(query);
    expect(res.statusCode).toBe(200);
    expect(res.body.meta).toMatchObject({ mirrorStale: true, mirrorRetrievedAt: copyDate, mirrorAgeDays: 3 });
    expect(res.body.features).toHaveLength(1);
    expect(res.body.features[0].properties).toMatchObject({ TAG_NUMBER: '101' });
    expect(res.body.features[0].properties.OWNER_NAME).toMatch(/EXAMPLE GOLD/);
    expect(savedCopyNotice(res.body.meta)).toContain(copyDate);
  });

  it('never turns a miss in the copy into "no such claim"', async () => {
    copyDate = daysAgo(3);
    expect((await run(SEARCHES[0])).body.code).toBe('registry_down');
  });

  it('ignores a copy older than 60 days', async () => {
    copyDate = daysAgo(61); copyRows = [copyRow(1)];
    expect((await run(SEARCHES[0])).statusCode).toBe(502);
    expect(copyCalls).toHaveLength(0);
  });

  it('does not blame the province when only our search fails, or when we are refused', async () => {
    queries = (u) => (u.includes('returnCountOnly=true') && u.includes('where=1=1') ? { count: 300000 } : OUTAGE);
    expect((await run(SEARCHES[1])).body.code).toBeUndefined();
    vi.resetModules();
    queries = () => ({ error: { code: 499, message: 'Token Required' } });
    expect((await run(SEARCHES[1])).body.code).toBeUndefined();
  });
});

it('does not touch the copy while MLAS answers', async () => {
  copyDate = daysAgo(1); copyRows = [copyRow(1)];
  queries = (u) => (u.includes('returnIdsOnly=true') ? { objectIdFieldName: 'OBJECTID', objectIds: [7] }
    : u.includes('returnCountOnly=true') ? { count: 1 }
      : { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: square(), properties: { OBJECTID: 7, TENURE_NUMBER_ID: '101', HOLDER: '(100) LIVE CO.', TENURE_STATUS_DESC: 'Active' } }] });
  const res = await run(SEARCHES[0]);
  expect(res.statusCode).toBe(200);
  expect(res.body.meta.mirrorStale).toBeUndefined();
  expect(res.body.features[0].properties.OWNER_NAME).toMatch(/LIVE CO/);
  expect(copyCalls).toHaveLength(0);
});

describe('loader', () => {
  const feature = (id) => ({ type: 'Feature', geometry: square(), properties: { OBJECTID: id, TENURE_NUMBER_ID: String(id), HOLDER: 'A', ISSUE_DATE: Date.UTC(2020, 3, 10) } });

  it('maps a claim, and drops one with no number or outside Ontario', () => {
    expect(rowFromFeature(feature(5))).toMatchObject({ number: '5', holder: 'A', issue_date: '2020-04-10', due_date: null });
    expect(rowFromFeature({ ...feature(5), properties: {} })).toBeNull();
    expect(rowFromFeature({ ...feature(5), geometry: square(-120, 50) })).toBeNull();
  });

  it('refuses an incomplete download', async () => {
    const get = (keep) => async (p) => (p.returnIdsOnly ? { objectIds: Array.from({ length: 1000 }, (_, i) => i + 1) }
      : { features: keep ? Array.from({ length: 500 }, (_, i) => feature(i + 1)) : [] });
    expect(await loadAll({ get: get(true), minRows: 10 })).toHaveLength(1000);
    await expect(loadAll({ get: get(false), minRows: 10 })).rejects.toThrow(/Incomplete download/);
  });

  it('reports the December outage as the source being down, not as a bug', async () => {
    await expect(getMlas({}, { fetchImpl: async () => json(OUTAGE), pause: async () => {} })).rejects.toMatchObject({ name: 'SourceUnavailableError' });
  });

  it('clears its own rows when a load fails', async () => {
    const calls = [];
    const rpc = async (name) => { calls.push(name); if (name === 'load_on_claims') throw new Error('boom'); return 0; };
    await expect(publish([{}], rpc)).rejects.toThrow('boom');
    expect(calls).toEqual(['prune_on_claims', 'load_on_claims', 'prune_on_claims']);
  });
});

it('on_claims migration: one load is visible at a time, and only to the service role', async () => {
  const { pg_trgm } = await import('@electric-sql/pglite/contrib/pg_trgm');
  const db = new PGlite({ extensions: { pg_trgm } });
  try {
    // PostGIS is not in PGlite: geometry is jsonb and the spatial functions are stubs.
    const sql = readFileSync('supabase/migrations/20261229120000_on_claims_copy.sql', 'utf8')
      .replace(/geometry\(Geometry, 4326\)/g, 'jsonb').replace(/create index if not exists on_claims_geom_gist[^;]*;/, '');
    await db.exec(`create extension pg_trgm; create role anon; create role authenticated; create role service_role bypassrls;
      create function st_geomfromgeojson(text) returns jsonb language sql immutable as $$select $1::jsonb$$;
      create function st_setsrid(jsonb, integer) returns jsonb language sql immutable as $$select $1$$;
      create function st_asgeojson(jsonb, integer) returns text language sql immutable as $$select $1::text$$;
      create function st_makeenvelope(float8,float8,float8,float8,integer) returns jsonb language sql immutable as $$select '{}'::jsonb$$;
      create function overlaps_stub(jsonb,jsonb) returns boolean language sql immutable as $$select true$$;
      create operator && (leftarg = jsonb, rightarg = jsonb, function = overlaps_stub);`);
    await db.exec(sql);
    await db.exec('set role service_role;');
    const [a, b] = ['00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000b'];
    const rows = (n, from = 1) => JSON.stringify(Array.from({ length: n }, (_, i) => ({ number: String(from + i), holder: 'A', geometry: square() })));
    const visible = async () => (await db.query('select number from on_claims_v order by id')).rows.map((r) => r.number);

    await db.query('select load_on_claims($1, $2)', [a, rows(10)]);
    expect(await visible()).toEqual([]);
    await expect(db.query("select publish_on_claims($1, 11, '2026-12-29')", [a])).rejects.toThrow(/Incomplete load/);
    await db.query("select publish_on_claims($1, 10, '2026-12-29')", [a]);
    expect(await visible()).toHaveLength(10);

    await db.query('select load_on_claims($1, $2)', [b, rows(5, 100)]);
    expect(await visible()).toHaveLength(10);
    await expect(db.query("select publish_on_claims($1, 5, '2027-01-05')", [b])).rejects.toThrow(/20 percent/);
    await db.query('select load_on_claims($1, $2)', [b, rows(4, 105)]);
    await db.query("select publish_on_claims($1, 9, '2027-01-05')", [b]);
    expect((await visible())[0]).toBe('100');
    expect((await db.query('select prune_on_claims(100) as n')).rows[0].n).toBe(10);
    expect((await db.query('select * from on_claims_in_bbox(0,0,1,1)')).rows).toHaveLength(9);

    for (const role of ['anon', 'authenticated']) {
      await db.exec(`reset role; set role ${role};`);
      await expect(db.query('select * from on_claims_v')).rejects.toThrow(/permission denied/);
      await expect(db.query('select * from on_claims')).rejects.toThrow(/permission denied/);
      await expect(db.query('select prune_on_claims(1)')).rejects.toThrow(/permission denied/);
    }
  } finally { await db.close(); }
}, 60000);

describe('Ontario bootstrap archive safeguards', () => {
  async function archive(date, layer = 'Operational_Cell_Claims') {
    const { default: JSZip } = await import('jszip');
    const zip = new JSZip();
    const prefix = 'MLAS_Operational_GIS_Data/' + layer + '.';
    zip.file(prefix + 'prj', 'GEOGCS["GCS_North_American_1983_CSRS"]');
    zip.file(prefix + 'CPG', 'UTF-8');
    zip.file(prefix + 'dbf', Buffer.from([3, ...date, 0, 0, 0, 0, 0, 0, 0, 0]));
    const data = await zip.generateAsync({ type: 'nodebuffer' });
    return async () => new Response(data);
  }
  const now = Date.UTC(2026, 11, 31);
  it('never picks a cancelled claim layer', async () => {
    await expect(seedFromArchive(await archive([126, 12, 24], 'Cancelled_Claim_Polygons'), now)).rejects.toThrow(/Missing operational/);
  });
  it('uses the data date even when the download is fresh', async () => {
    await expect(seedFromArchive(await archive([126, 10, 31]), now)).rejects.toThrow(/freshness/);
  });
  it('refuses an empty operational table', async () => {
    await expect(seedFromArchive(await archive([126, 12, 24]), now)).rejects.toThrow(/Incomplete Ontario table/);
  });
});
