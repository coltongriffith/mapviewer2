#!/usr/bin/env node
// Weekly saved copy of Ontario's Mining Claim layer into public.on_claims, for
// /api/claims to fall back on when MLAS is down.
//
//   node scripts/update-on-claims.mjs                          # full load
//   node scripts/update-on-claims.mjs --only-if-older-than 7   # skip a recent copy
//
// Background and how to switch it off: docs/ontario-claims-copy.md.
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, IMPORT_DB_SIZE_CEILING_MB.

import { randomUUID } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { idRanges, simplifyGeometry, mirrorAgeDays } from './update-us-claims.mjs';
import { checkImportHeadroom, describeRefusal } from './lib/importHeadroom.mjs';
import { SourceUnavailableError, isSourceUnavailable, judgeOutage, describeOutage, announceSkippedRun } from './lib/sourceOutage.mjs';

const LAYER = 'https://ws.lioservices.lrc.gov.on.ca/arcgis2/rest/services/MLAS/mlas_op/MapServer/1';
const FIELDS = 'OBJECTID,TENURE_NUMBER_ID,HOLDER,TITLE_TYPE_DESC,TENURE_STATUS_DESC,ISSUE_DATE,ANNIVERSARY_DATE,CLAIM_DUE_DATE';
const PAGE = 500;
const CONCURRENCY = 4;
const BATCH = 1000;
const MIN_ROWS = 50000;
const MAX_STALE_DAYS = 30;
const ONTARIO = { minX: -96, minY: 41, maxX: -74, maxY: 57.5 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function getMlas(params, { attempts = 4, fetchImpl = fetch, pause = sleep } = {}) {
  let last;
  for (let i = 1; i <= attempts; i += 1) {
    try {
      const r = await fetchImpl(`${LAYER}/query?${new URLSearchParams(params)}`, {
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(90000), redirect: 'error',
      });
      if (!r.ok) throw new Error(`MLAS HTTP ${r.status}`);
      const body = await r.json();
      if (body?.error) throw new Error(`MLAS: ${JSON.stringify(body.error).slice(0, 160)}`);
      return body;
    } catch (e) {
      last = e;
      if (i < attempts) await pause(1000 * 2 ** i);
    }
  }
  throw new SourceUnavailableError(String(last?.message || last), { cause: last });
}

const day = (v) => (v == null || !Number.isFinite(new Date(v).getTime()) ? null : new Date(v).toISOString().slice(0, 10));

/** One MLAS feature as an on_claims row, or null when it cannot be stored. */
export function rowFromFeature(f) {
  const p = f?.properties || {};
  const number = String(p.TENURE_NUMBER_ID ?? '').trim().toUpperCase();
  const geometry = simplifyGeometry(f?.geometry);
  if (!number || !geometry) return null;
  const [x, y] = geometry.type === 'Polygon' ? geometry.coordinates[0][0] : geometry.coordinates[0][0][0];
  if (x < ONTARIO.minX || x > ONTARIO.maxX || y < ONTARIO.minY || y > ONTARIO.maxY) return null;
  return {
    number, holder: String(p.HOLDER ?? '').trim() || null, title_type: p.TITLE_TYPE_DESC ?? null, status: p.TENURE_STATUS_DESC ?? null,
    issue_date: day(p.ISSUE_DATE), anniversary_date: day(p.ANNIVERSARY_DATE), due_date: day(p.CLAIM_DUE_DATE), geometry,
  };
}

export async function loadAll({ get = getMlas, minRows = MIN_ROWS } = {}) {
  const { objectIds } = await get({ where: '1=1', returnIdsOnly: 'true', f: 'json' });
  if (!Array.isArray(objectIds) || objectIds.length < minRows) throw new Error(`Unexpected claim count: ${objectIds?.length ?? 'none'}`);
  const ranges = idRanges(objectIds, PAGE);
  const rows = [];
  let fetched = 0;
  let next = 0;
  await Promise.all(Array.from({ length: CONCURRENCY }, async () => {
    while (next < ranges.length) {
      const [lo, hi] = ranges[next];
      next += 1;
      const body = await get({
        where: `OBJECTID >= ${lo} AND OBJECTID <= ${hi}`, outFields: FIELDS, returnGeometry: 'true', outSR: '4326', geometryPrecision: '6', f: 'geojson',
      });
      const features = body?.features || [];
      fetched += features.length;
      for (const f of features) { const row = rowFromFeature(f); if (row) rows.push(row); }
    }
  }));
  if (fetched < objectIds.length * 0.995) throw new Error(`Incomplete download: ${fetched} of ${objectIds.length}`);
  if (rows.length < fetched * 0.97) throw new Error(`${fetched - rows.length} of ${fetched} claims were unusable; the layer changed`);
  return rows;
}

export async function publish(rows, rpc, { loadId = randomUUID(), today = new Date().toISOString().slice(0, 10) } = {}) {
  const prune = async () => { while (await rpc('prune_on_claims', { p_limit: 20000 }) > 0) { /* next batch */ } };
  await prune(); // rows an interrupted run left behind
  try {
    for (let i = 0; i < rows.length; i += BATCH) await rpc('load_on_claims', { p_load_id: loadId, p_rows: rows.slice(i, i + BATCH) });
    return await rpc('publish_on_claims', { p_load_id: loadId, p_expected_rows: rows.length, p_retrieved_on: today });
  } finally {
    await prune(); // the old load on success, the new one on failure
  }
}

// Only bootstrap an empty copy. Never replace an existing snapshot with a ZIP.
const ARCHIVE = 'https://www.geologyontario.mines.gov.on.ca/mmd/mines/documents/claimaps/mlas_operational_gis_data.zip';

export async function seedFromArchive(fetchImpl = fetch, now = Date.now()) {
  const { default: JSZip } = await import('jszip');
  const { default: shp } = await import('shpjs');
  const response = await fetchImpl(ARCHIVE, { redirect: 'error', signal: AbortSignal.timeout(240000) });
  if (!response.ok) throw new Error('Ontario download HTTP ' + response.status);
  const zip = await JSZip.loadAsync(await response.arrayBuffer());
  const read = async ext => {
    const file = zip.file('MLAS_Operational_GIS_Data/Operational_Cell_Claims.' + ext);
    if (!file) throw new Error('Missing operational claims ' + ext);
    return file.async('nodebuffer');
  };
  if (!(await read('prj')).toString().startsWith('GEOGCS["GCS_North_American_1983_CSRS"') ||
      (await read('CPG')).toString().trim() !== 'UTF-8') throw new Error('Unexpected Ontario projection or encoding');
  const dbf = await read('dbf');
  const date = Date.UTC(1900 + dbf[1], dbf[2] - 1, dbf[3]);
  if (date > now || now - date > MAX_STALE_DAYS * 86400000) throw new Error('Ontario archive outside freshness window');
  const count = dbf.readUInt32LE(4), start = dbf.readUInt16LE(8), width = dbf.readUInt16LE(10);
  if (count < MIN_ROWS || start + count * width > dbf.length) throw new Error('Incomplete Ontario table');
  // Validate the exact DBF schema before interpreting truncated field names.
  const schema = [];
  for (let i = 32; i < start - 1; i += 32) {
    schema.push(dbf.toString('ascii', i, i + 11).split('\0')[0] + ':' + dbf[i + 16]);
  }
  if (width !== 425 || schema.join(',') !== 'TENURE_NUM:12,TITLE_TYPE:4,TITLE_TY_1:60,TENURE_STA:2,TENURE_S_1:60,ISSUE_DATE:8,ANNIVERSAR:8,EXTENSION_:8,CLAIM_DUE_:8,HOLDER:254')
    throw new Error('Ontario DBF schema changed');
  const shapes = shp.parseShp(await read('shp'));
  if (shapes.length !== count) throw new Error('Ontario shape and table counts differ');
  const rows = [];
  for (let i = 0; i < count; i++) {
    const pos = start + i * width;
    if (dbf[pos] !== 32) throw new Error('Unexpected Ontario DBF record marker');
    const field = (offset, len) => dbf.toString('utf8', pos + offset, pos + offset + len).trim();
    const iso = offset => field(offset, 8).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3') || null;
    const row = rowFromFeature({ geometry: shapes[i], properties: {
      TENURE_NUMBER_ID: field(1, 12), TITLE_TYPE_DESC: field(17, 60), TENURE_STATUS_DESC: field(79, 60),
      ISSUE_DATE: iso(139), ANNIVERSARY_DATE: iso(147), CLAIM_DUE_DATE: iso(163), HOLDER: field(171, 254),
    } });
    if (row) rows.push(row);
  }
  if (rows.length < Math.max(MIN_ROWS, count * 0.97) || !rows.some(r => r.holder))
    throw new Error('Ontario archive failed row validation');
  return { rows, today: new Date(date).toISOString().slice(0, 10) };
}

async function main() {
  const url = (process.env.SUPABASE_URL || '').replace(/\/$/, '');
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  const call = async (path, init) => {
    const r = await fetch(`${url}/rest/v1/${path}`, {
      headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(120000), ...init,
    });
    if (!r.ok) throw new Error(`${path.split('?')[0]}: HTTP ${r.status}: ${(await r.text()).slice(0, 250)}`);
    return r.json();
  };
  const rpc = (name, args) => call(`rpc/${name}`, { method: 'POST', body: JSON.stringify(args) });

  const lastDate = (await call('on_claims_state?select=retrieved_on'))[0]?.retrieved_on || null;
  const at = process.argv.indexOf('--only-if-older-than');
  const age = mirrorAgeDays(lastDate);
  if (at > 0 && age != null && age < Number(process.argv[at + 1])) { console.log(`Copy is ${age} day(s) old; nothing to do.`); return; }

  let rows, today;
  try {
    rows = await loadAll();
  } catch (e) {
    if (!isSourceUnavailable(e)) throw e;
    const outage = judgeOutage({ lastSuccessAt: lastDate, maxStaleDays: MAX_STALE_DAYS });
    const summary = describeOutage('Ontario MLAS', e, outage, MAX_STALE_DAYS);
    if (outage.stale && lastDate) throw new Error(summary, { cause: e });
    if (lastDate) {
      announceSkippedRun('Ontario claims copy skipped', summary);
      return;
    }
    console.log('MLAS unavailable, trying Ontario operational cell claims.');
    ({ rows, today } = await seedFromArchive());
    console.log('Ontario archive dated ' + today);
  }
  const headroom = await checkImportHeadroom(() => rpc('import_headroom', {}), { importer: 'on', phase: 'preflight', minBaseBytes: rows.length * 1024 });
  if (!headroom.ok) throw new Error(describeRefusal(headroom));
  console.log(`Published ${await publish(rows, rpc, { today })} Ontario claims.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
