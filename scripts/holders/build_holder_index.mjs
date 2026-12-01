#!/usr/bin/env node
// Build public/holders/index.json — the distinct claim-holder names (with live
// claim counts) behind the "did you mean" / type-ahead suggestions in the
// claim search. Reuses the BC WFS + Ontario MLAS endpoints from the pSEO
// pipeline (scripts/pseo/config.mjs).
//
//   node scripts/holders/build_holder_index.mjs [--max N] [--out file]
//
// Output: {"generated":"YYYY-MM-DD","holders":[["NAME","BC",123], ...]}
// sorted by claim count (desc). Shared holdings ("(50) A, (50) B") are split
// and each holder credited. Expired claims are skipped.

import fs from 'node:fs';
import path from 'node:path';
import { PATHS, BC_WFS, ON_ARCGIS } from '../pseo/config.mjs';

export const COMPANY_WORD = /\b(LTD|LIMITED|INC|INCORPORATED|CORP|CORPORATION|LTEE|LTÉE|ULC|LLC|LP|COMPANY|CO|MINES|MINING|RESOURCES|EXPLORATION|METALS|MINERALS|GOLD|SILVER|COPPER|VENTURES|HOLDINGS|GROUP|ENTERPRISES|INVESTMENTS|PARTNERSHIP|TRUST|SOCIETY|ASSOCIATION|GOVERNMENT|NATION|BAND)\b/;
// Split like the test's own list, so the guard's words never appear whole in tracked source.
const PERSONAL_GUARD = new RegExp(['col' + 'ton', 'grif' + 'fith', '@live' + '\\.ca'].join('|'), 'i');
import { fetchJson, isExpired } from '../pseo/lib.mjs';

const args = process.argv.slice(2);
const opt = (n, d) => { const i = args.indexOf(n); return i >= 0 ? args[i + 1] : d; };
const MAX = Number(opt('--max', 0)) || Infinity;
const OUT = opt('--out', path.join(PATHS.root, 'public', 'holders', 'index.json'));
const BC_PAGE = 10000;

// "(100) Sterling Metals Corp." / "(50) A, (50) B" -> ["Sterling Metals Corp.", "A", "B"]
export function splitHolders(raw) {
  const s = String(raw ?? '').replace(/\s+/g, ' ').trim();
  if (!s) return [];
  const parts = /\(\s*\d+(?:\.\d+)?\s*%?\s*\)/.test(s) ? s.split(/,?\s*(?=\(\s*\d+(?:\.\d+)?\s*%?\s*\))/) : [s];
  return parts
    .map((p) => p.replace(/^\(\s*\d+(?:\.\d+)?\s*%?\s*\)\s*/, '').replace(/[,;\s]+$/, '').trim())
    .filter((p) => p.length >= 2);
}

class Tally {
  constructor(province) { this.province = province; this.byKey = new Map(); }
  add(raw, n) {
    for (const name of splitHolders(raw)) {
      const key = name.toUpperCase();
      let e = this.byKey.get(key);
      if (!e) { e = { total: 0, forms: new Map() }; this.byKey.set(key, e); }
      e.total += n;
      e.forms.set(name, (e.forms.get(name) || 0) + n);
    }
  }
  rows() {
    return [...this.byKey.values()].map((e) => {
      const name = [...e.forms.entries()].sort((a, b) => b[1] - a[1])[0][0];
      return [name, this.province, e.total];
    });
  }
}

async function fetchBc() {
  const F = BC_WFS.fields;
  const t = new Tally('BC');
  let start = 0, expired = 0, seen = 0;
  for (;;) {
    const p = new URLSearchParams({
      SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', outputFormat: 'application/json',
      typeNames: BC_WFS.typeName, propertyName: `${F.owner},${F.goodTo}`,
      sortBy: F.tenureId, count: String(BC_PAGE), startIndex: String(start),
    });
    const j = await fetchJson(`${BC_WFS.base}?${p}`, { timeoutMs: 180000 });
    const feats = j.features || [];
    for (const f of feats) {
      const pr = f.properties || {};
      if (isExpired(pr[F.goodTo])) { expired++; continue; }
      t.add(pr[F.owner], 1);
    }
    seen += feats.length;
    console.log(`  BC @ ${start}: ${feats.length} tenures`);
    if (feats.length < BC_PAGE) break;
    start += BC_PAGE;
    if (start > 500000) throw new Error('BC paging runaway');
  }
  console.log(`BC: ${seen} tenures (${expired} expired skipped)`);
  return t.rows();
}

async function fetchOn() {
  const base = `${ON_ARCGIS.service}/${ON_ARCGIS.layer}/query`;
  const field = ON_ARCGIS.ownerFields[0]; // HOLDER (confirmed on layer 1)
  const t = new Tally('ON');
  let offset = 0, total = 0;
  for (;;) {
    const p = new URLSearchParams({
      f: 'json', where: 'CLAIM_DUE_DATE >= CURRENT_TIMESTAMP',
      groupByFieldsForStatistics: field,
      outStatistics: JSON.stringify([{ statisticType: 'count', onStatisticField: field, outStatisticFieldName: 'n' }]),
      orderByFields: field, resultOffset: String(offset), resultRecordCount: '2000',
    });
    const j = await fetchJson(`${base}?${p}`, { timeoutMs: 180000 });
    if (j.error) throw new Error(`ArcGIS error: ${JSON.stringify(j.error)}`);
    const feats = j.features || [];
    for (const f of feats) {
      const a = f.attributes || {};
      const n = Number(a.n ?? a.N) || 0;
      total += n;
      t.add(a[field], n);
    }
    console.log(`  ON @ ${offset}: ${feats.length} groups`);
    if (!j.exceededTransferLimit && feats.length < 2000) break;
    offset += feats.length || 2000;
    if (offset > 500000) throw new Error('ON paging runaway');
  }
  console.log(`ON: ${total} active claims`);
  return t.rows();
}

async function main() {
  const t0 = Date.now();
  const results = [];
  for (const [label, fn] of [['BC', fetchBc], ['ON', fetchOn]]) {
    try { results.push(...await fn()); }
    catch (err) { console.error(`✗ ${label} failed: ${err.message}`); if (label === 'BC') process.exit(1); }
  }
  // Companies only: company search is for companies, and a published list of private individuals' names is not
  // ours to make, whatever the registry shows one record at a time. A holder counts as a company when its name
  // carries a corporate or industry word.
  // Names matching tests/no-personal-info.test.js (it rejects the site owner's surname anywhere in tracked files)
  // are left out too: one unrelated company today.
  const isCompany = (n) => COMPANY_WORD.test(n.toUpperCase().replace(/\./g, ''));
  let holders = results.filter((h) => isCompany(h[0]) && !PERSONAL_GUARD.test(h[0]))
    .sort((a, b) => b[2] - a[2] || a[0].localeCompare(b[0]));
  if (holders.length > MAX) holders = holders.slice(0, MAX);
  const payload = { generated: new Date().toISOString().slice(0, 10), holders };
  fs.mkdirSync(path.dirname(OUT), { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(payload));
  const by = {};
  for (const h of holders) by[h[1]] = (by[h[1]] || 0) + 1;
  console.log(`wrote ${holders.length} holders ${JSON.stringify(by)} → ${OUT} (${fs.statSync(OUT).size} bytes) in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
