#!/usr/bin/env node
// Build the data for /nuclear-fuel-cycle/ from the four CSVs in
// data/nuclear-fuel-cycle/ (the rows are used as they are; only display names
// and country spellings are tidied).
//
//   node scripts/viral/nuclear/build.mjs
//
// Writes public/nuclear-fuel-cycle/sites.json (every site, for the interactive
// map) and world.json (country outlines without Antarctica), and checks the
// counts the page states.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topojson from 'topojson-client';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const DATA = path.join(ROOT, 'data', 'nuclear-fuel-cycle');
const OUT = path.join(ROOT, 'public', 'nuclear-fuel-cycle');

export function parseCsv(text) {
  const rows = [];
  let row = [], field = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i++; }
      else if (ch === '"') q = false;
      else field += ch;
    } else if (ch === '"') q = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(field); field = '';
      if (row.length > 1 || row[0] !== '') rows.push(row);
      row = [];
    } else field += ch;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  const [head, ...body] = rows;
  return body.map((r) => Object.fromEntries(head.map((h, i) => [h, r[i] ?? ''])));
}

const read = (f) => parseCsv(fs.readFileSync(path.join(DATA, f), 'utf8'));

export const COUNTRY_FIX = {
  USA: 'United States', 'United States of America': 'United States', 'Russian Federation': 'Russia',
  'Korea, Republic of': 'South Korea', 'Iran, Islamic Republic of': 'Iran', 'Netherlands, Kingdom of the': 'Netherlands',
};
const country = (c) => COUNTRY_FIX[c.trim()] || c.trim();

export const CONTINENT = {};
const put = (cont, list) => list.forEach((c) => { CONTINENT[c] = cont; });
put('Africa', ['Botswana', 'DR Congo', 'Egypt', 'Gabon', 'Malawi', 'Namibia', 'Niger', 'South Africa', 'Tanzania']);
put('Asia', ['Armenia', 'Bangladesh', 'China', 'India', 'Iran', 'Japan', 'Kazakhstan', 'South Korea', 'Mongolia', 'Pakistan', 'Türkiye', 'Uzbekistan', 'United Arab Emirates']);
put('Europe', ['Belarus', 'Belgium', 'Bulgaria', 'Czech Republic', 'Finland', 'France', 'Germany', 'Hungary', 'Italy', 'Lithuania', 'Netherlands', 'Portugal', 'Romania', 'Russia', 'Slovakia', 'Slovenia', 'Spain', 'Sweden', 'Switzerland', 'Ukraine', 'United Kingdom']);
put('North America', ['Canada', 'Mexico', 'United States']);
put('South America', ['Argentina', 'Brazil']);
put('Oceania', ['Australia']);

// PRIS writes names in capitals ("ZAPORIZHZHIA-1", "FLAMANVILLE-3"). Title-case
// the words, keep unit numbers and short roman numerals as they are.
const KEEP_UPPER = new Set(['II', 'III', 'IV', 'VI', 'VII', 'ABWR', 'BWR', 'PWR', 'KANUPP', 'CANDU', 'NPP', 'HTR-PM', 'HTR', 'PM', 'CAP', 'ACP', 'BN', 'MOX']);
export function tidyName(s) {
  const t = String(s || '').trim();
  if (t !== t.toUpperCase()) return t;
  return t.split(/(\s+|-|\/|\()/).map((w) => {
    if (!/[A-Z]/.test(w)) return w;
    if (KEEP_UPPER.has(w)) return w;
    return w.charAt(0) + w.slice(1).toLowerCase();
  }).join('');
}

const num = (v) => { const n = Number(String(v).replace(/,/g, '')); return Number.isFinite(n) ? n : null; };
const round = (v) => Math.round(Number(v) * 1e4) / 1e4;

// Status words a 12-year-old can read.
const STATUS_LABEL = {
  operating: 'Operating', closed: 'Closed', development: 'In development', 'care-and-maintenance': 'Paused (care and maintenance)',
  'under construction': 'Under construction', 'permanently shut down': 'Shut down', suspended: 'Suspended', licensed: 'Licensed — first disposal pending', planned: 'Planned',
  uncertain: 'Uncertain', proposed: 'Proposed', cancelled: 'Cancelled',
};
// IAEA PRIS: 'Suspended Operation' reactors are licensed but idled. The CSV folds them into
// 'operating'; the map and the counts keep them apart (419 operating + 21 suspended = 440).
export const isSuspended = (r) => r.pris_status === 'Suspended Operation';
export const isOperatingReactor = (r) => r.status === 'operating' && !isSuspended(r);
export const statusLabel = (s) => STATUS_LABEL[s] || s;

export function buildSites() {
  const mines = read('uranium-mines.csv');
  const reactors = read('reactors.csv');
  const mid = read('midstream.csv');
  const waste = read('waste.csv');
  const sites = [];
  const base = (r, k) => {
    const c = country(r.country);
    if (!CONTINENT[c]) throw new Error(`No continent for ${c}`);
    return { k, c, ct: CONTINENT[c], la: round(r.latitude), lo: round(r.longitude) };
  };

  for (const r of mines) {
    const kind = r.type === 'mine' ? 'Uranium mine' : r.type === 'mill' ? 'Uranium mine and mill' : 'Uranium mine and plant';
    sites.push({
      ...base(r, 'm'), n: r.name, s: r.status, op: r.status === 'operating', t: kind,
      d: [r.operator && `Operator: ${r.operator}`, r.production_tU_per_year && `Production: ${Number(r.production_tU_per_year).toLocaleString('en')} tonnes of uranium a year${r.notes ? ` (${r.notes})` : ''}`].filter(Boolean),
      u: r.source_url,
    });
  }

  // Reactors: one marker per site (309), listing its units.
  const bySite = new Map();
  for (const r of reactors) {
    const id = r.site_id || r.plant_name;
    if (!bySite.has(id)) bySite.set(id, []);
    bySite.get(id).push(r);
  }
  for (const units of bySite.values()) {
    const r = units[0];
    const op = units.filter(isOperatingReactor).length;
    const susp = units.filter(isSuspended).length;
    const uc = units.filter((u) => u.status === 'under construction').length;
    const sd = units.length - op - susp - uc;
    const s = op ? 'operating' : susp ? 'suspended' : uc ? 'under construction' : 'permanently shut down';
    const counts = [op && `${op} operating`, susp && `${susp} suspended`, uc && `${uc} under construction`, sd && `${sd} shut down`].filter(Boolean).join(', ');
    sites.push({
      ...base(r, 'r'), n: `${tidyName(r.plant_name)} nuclear power plant`, s, op: op > 0,
      t: `Nuclear power plant, ${units.length} reactor${units.length === 1 ? '' : 's'} (${counts})`,
      units: units.map((u) => [tidyName(u.reactor_name), isSuspended(u) ? 'suspended' : u.status, num(u.capacity_mwe), u.reactor_type, num(u.grid_year)]),
      nUnits: units.length, nOp: op, nSusp: susp,
      u: r.source_url,
    });
  }

  for (const r of mid) {
    const t = { enrichment: 'Enrichment plant', conversion: 'Conversion plant', mill: 'Uranium mill' }[r.facility_type] || r.facility_type;
    sites.push({
      ...base(r, 'e'), n: r.name, s: r.status, op: r.status === 'operating', t,
      d: [r.operator && `Operator: ${r.operator}`, r.capacity && `Capacity: ${Number(r.capacity).toLocaleString('en')} ${r.capacity_unit}`].filter(Boolean),
      u: r.source_url,
    });
  }

  for (const r of waste) {
    const lab = /research lab/i.test(r.name);
    const t = lab ? 'Underground research lab (not a repository)'
      : r.type === 'geological repository' ? 'Deep underground repository' : 'Interim storage';
    sites.push({
      ...base(r, 'w'), n: r.name, s: r.status, op: r.status === 'operating', t,
      d: [r.operator && `Operator: ${r.operator}`, r.notes].filter(Boolean),
      u: r.source_url,
    });
  }
  return { sites, rows: { m: mines.length, r: reactors.length, e: mid.length, w: waste.length }, reactors, mines, mid, waste };
}

export function stats(b) {
  const opReactors = b.reactors.filter(isOperatingReactor).length;
  const suspReactors = b.reactors.filter(isSuspended).length;
  const opMines = b.mines.filter((r) => r.status === 'operating').length;
  return {
    total: b.rows.m + b.rows.r + b.rows.e + b.rows.w,
    ...b.rows, opReactors, suspReactors, opMines,
    reactorSites: b.sites.filter((s) => s.k === 'r').length,
    countries: new Set(b.sites.map((s) => s.c)).size,
  };
}

export function worldGeo() {
  const topo = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'world-atlas', 'countries-50m.json'), 'utf8'));
  const geo = topojson.feature(topo, topo.objects.countries);
  geo.features = geo.features.filter((f) => f.properties?.name !== 'Antarctica');
  return geo;
}

function main() {
  const b = buildSites();
  const st = stats(b);
  const expect = { total: 1029, r: 739, reactorSites: 309, opReactors: 419, suspReactors: 21, m: 170, opMines: 78, e: 76, w: 44 };
  for (const [k, v] of Object.entries(expect)) if (st[k] !== v) throw new Error(`Count ${k} is ${st[k]}, the page says ${v}`);
  fs.mkdirSync(OUT, { recursive: true });
  fs.writeFileSync(path.join(OUT, 'sites.json'), JSON.stringify({ generated: '2026-12-01', sites: b.sites }));
  // Basemap: Natural Earth countries as TopoJSON (world-atlas). 110m for the world view, 50m once a
  // continent or country is picked; the page drops Antarctica.
  const nm = (...p) => path.join(ROOT, 'node_modules', ...p);
  const copies = [
    [nm('world-atlas', 'countries-110m.json'), 'countries-110m.json'],
    [nm('world-atlas', 'countries-50m.json'), 'countries-50m.json'],
    [nm('leaflet', 'dist', 'leaflet.js'), 'leaflet.js'],
    [nm('leaflet', 'dist', 'leaflet.css'), 'leaflet.css'],
    [nm('topojson-client', 'dist', 'topojson-client.min.js'), 'topojson-client.min.js'],
    [path.join(ROOT, 'scripts', 'viral', 'quiz.js'), 'quiz.js'], // the quiz (inline scripts are blocked by the CSP)
  ];
  for (const [from, to] of copies) fs.copyFileSync(from, path.join(OUT, to));
  console.log(`sites.json: ${b.sites.length} markers (${st.reactorSites} reactor sites), ${st.countries} countries`, st);
}

if (import.meta.url === `file://${process.argv[1]}`) main();
