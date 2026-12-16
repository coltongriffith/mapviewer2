#!/usr/bin/env node
// /earthquakes/: every magnitude 6+ earthquake since 1900 (USGS ComCat) on one map,
// with plate boundaries (Bird 2003, ODC-By) and a year-by-year timelapse.
//
//   node scripts/viral/earthquakes/build.mjs            # data + page
//   node scripts/viral/earthquakes/build.mjs --render   # also the 2400x1350 hero image
//   node scripts/viral/earthquakes/build.mjs --variants # also the download versions (variants.mjs)
//
// Every number on the page is computed here from data/earthquakes/*.

import fs from 'node:fs';
import path from 'node:path';
import { geoNaturalEarth1, geoPath, geoGraticule10, geoContains, geoBounds } from 'd3-geo';
import {
  ROOT, parseCsv, esc, fmt, worldGeo, copyMapAssets, renderPng, pageShell, seriesSchema,
  faqHtml, glossaryHtml, sourcesHtml, explorerHtml, quizHtml, QUIZ_CSS,
} from '../lib.mjs';
import { renderVariants, downloadsHtml, downloadFaq, downloadSchema, DOWNLOAD_CSS } from '../variants.mjs';

const CTA = { intent: 'claims', heading: "Map the claims behind a project", text: "Exploration Maps searches public mineral claim registries by company, claim number or area, and puts the claims on a map you can export.", label: "Search claims" }
const SLUG = 'earthquakes';
const OUT = path.join(ROOT, 'public', SLUG);
const DATA = path.join(ROOT, 'data', 'earthquakes');
const PUBLISHED = '2026-12-01';
const ACCENT = '#D6336C';
const NAVY = '#0F2040';
const W = 2400, H = 1350, BAND = 1052;

export const CLASSES = [
  { k: 'm8', label: 'Magnitude 8 and above', short: 'M8+', color: '#9F1239' },
  { k: 'm7', label: 'Magnitude 7 to 7.9', short: 'M7 to 7.9', color: '#E8590C' },
  { k: 'm6', label: 'Magnitude 6 to 6.9', short: 'M6 to 6.9', color: '#F5B700' },
];
const klass = (m) => (m >= 8 ? 'm8' : m >= 7 ? 'm7' : 'm6');

// Country for each quake from Natural Earth: inside a country, else the first country
// found on rings of 1-3 degrees around it (offshore quakes), else open ocean.
function locator() {
  const feats = worldGeo({ keepAntarctica: true, res: '50m' }).features.map((f) => ({ f, b: geoBounds(f), name: f.properties.name }));
  const inside = (lon, lat) => {
    for (const { f, b, name } of feats) {
      const [[x0, y0], [x1, y1]] = b;
      const inLon = x0 <= x1 ? lon >= x0 && lon <= x1 : lon >= x0 || lon <= x1;
      if (lat >= y0 && lat <= y1 && inLon && geoContains(f, [lon, lat])) return name;
    }
    return null;
  };
  const NAME_FIX = { 'United States of America': 'United States', 'Dem. Rep. Congo': 'DR Congo', 'Solomon Is.': 'Solomon Islands', 'S. Geo. and the Is.': 'South Georgia and the South Sandwich Islands', 'Fr. S. Antarctic Lands': 'French Southern Lands', 'N. Mariana Is.': 'Northern Mariana Islands', 'Wallis and Futuna Is.': 'Wallis and Futuna', 'Heard I. and McDonald Is.': 'Heard and McDonald Islands', 'Dominican Rep.': 'Dominican Republic', 'Bosnia and Herz.': 'Bosnia and Herzegovina', 'Cayman Is.': 'Cayman Islands' };
  return (lon, lat) => {
    let n = inside(lon, lat);
    let off = false;
    for (const r of [0.75, 1.5, 3]) {
      if (n) break;
      for (let a = 0; a < 360 && !n; a += 30) n = inside(lon + (r * Math.cos((a * Math.PI) / 180)) / Math.max(0.2, Math.cos((lat * Math.PI) / 180)), lat + r * Math.sin((a * Math.PI) / 180));
      off = true;
    }
    return { area: n ? NAME_FIX[n] || n : 'Open ocean', off: Boolean(n) && off };
  };
}

export function load() {
  const rows = parseCsv(fs.readFileSync(path.join(DATA, 'earthquakes.csv'), 'utf8'));
  const loc = locator();
  const items = rows.map((r) => {
    const m = Number(r.magnitude);
    const la = Number(r.latitude), lo = Number(r.longitude);
    const { area, off } = loc(lo, la);
    const yr = Number(r.time.slice(0, 4));
    const d = [`Date: ${r.time.slice(0, 10)}`];
    if (r.depth_km !== '') d.push(`Depth: ${fmt(Math.round(Number(r.depth_km)))} km`);
    if (r.deaths) d.push(`Deaths: about ${fmt(Number(r.deaths))} (NOAA)`);
    return {
      k: klass(m), n: `M${m.toFixed(1)} · ${r.place.replace(/\?/g, '')}`, la, lo, l0: area, ap: off || area === 'Open ocean' ? 1 : undefined,
      t: `Magnitude ${m.toFixed(1)} earthquake`, s: String(yr), d, u: r.source_url, v: m, yr,
      deaths: r.deaths ? Number(r.deaths) : null, place: r.place, time: r.time,
      depth: r.depth_km === '' ? null : Number(r.depth_km), usgs: r.usgs_id && r.source_url ? r.source_url : null,
    };
  });
  return { rows, items };
}

export function stats({ items }) {
  const n = (f) => items.filter(f).length;
  const recent = items.filter((i) => i.yr >= 1990 && i.yr <= 2025);
  const areas = {};
  for (const i of items) if (i.l0 !== 'Open ocean') areas[i.l0] = (areas[i.l0] || 0) + 1;
  const biggest = [...items].sort((a, b) => b.v - a.v);
  const deadliest = items.filter((i) => i.deaths).sort((a, b) => b.deaths - a.deaths);
  return {
    total: items.length, m7: n((i) => i.v >= 7), m8: n((i) => i.v >= 8), m9: n((i) => i.v >= 9),
    m6only: n((i) => i.k === 'm6'), m7only: n((i) => i.k === 'm7'),
    perYear: Math.round(recent.length / 36), perYearM7: Math.round(recent.filter((i) => i.v >= 7).length / 36),
    areas: Object.entries(areas).sort((a, b) => b[1] - a[1]), biggest, deadliest,
    m9list: biggest.filter((i) => i.v >= 9),
    // Largest 20 (ties broken by date, oldest first), and the span the catalogue covers, read from the rows.
    largest: [...items].sort((a, b) => b.v - a.v || a.time.localeCompare(b.time)).slice(0, 20),
    first: items.reduce((a, i) => (i.time < a ? i.time : a), items[0].time).slice(0, 10),
    last: items.reduce((a, i) => (i.time > a ? i.time : a), items[0].time).slice(0, 10),
    approx: n((i) => i.ap),
  };
}

// ---------- static hero ----------
function heroProjection(world) {
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx + 170, ty - yTop + 44]);
  const [, yCut] = proj([0, -72]);
  proj.clipExtent([[0, 0], [W, Math.min(BAND - 8, yCut)]]);
  return proj;
}

// The map itself (graticule, land, plate edges, quakes, labels for the four biggest),
// shared by the hero and the download versions.
function drawMap(proj, world, items, st, plates) {
  const gp = geoPath(proj);
  const land = world.features.map((f) => `<path d="${gp(f)}"/>`).join('');
  const plateD = plates.features.map((f) => gp(f)).join('');
  const col = Object.fromEntries(CLASSES.map((c) => [c.k, c.color]));
  const r = (m) => (m >= 8 ? 15 + (m - 8) * 12 : m >= 7 ? 7.5 + (m - 7) * 5 : 3 + (m - 6) * 2.5);
  const dots = [...items].sort((a, b) => a.v - b.v).map((i) => {
    const p = proj([i.lo, i.la]); if (!p) return '';
    return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${r(i.v).toFixed(1)}" fill="${col[i.k]}" fill-opacity="${i.k === 'm6' ? 0.55 : 0.85}" stroke="#fff" stroke-width="${i.k === 'm6' ? 0.6 : 1.4}"/>`;
  }).join('');
  const tag = (i, dx, dy, anchor = 'start') => {
    const [x, y] = proj([i.lo, i.la]);
    const yr = i.time.slice(0, 4);
    return `<text class="tag" x="${(x + dx).toFixed(0)}" y="${(y + dy).toFixed(0)}" text-anchor="${anchor}">M${i.v.toFixed(1)} · ${yr}</text>`;
  };
  const [chile, alaska, sumatra, tohoku] = [st.biggest[0], st.biggest[1], st.biggest[2], st.biggest[3]];
  const tags = [tag(chile, -30, 8, 'end'), tag(alaska, -30, -18, 'end'), tag(sumatra, -30, 34, 'end'), tag(tohoku, 30, 10)].join('');
  return `<path class="grat" d="${gp(geoGraticule10())}"/>
<g class="land">${land}</g>
<path class="plates" d="${plateD}"/>
${dots}
${tags}`;
}

const legendIcon = (c) => `<svg width="40" height="34" viewBox="-20 -17 40 34"><circle r="${c.k === 'm8' ? 15 : c.k === 'm7' ? 9 : 5}" fill="${c.color}" fill-opacity="${c.k === 'm6' ? 0.6 : 0.85}" stroke="#fff" stroke-width="1.4"/></svg>`;
const PLATE_ICON = '<svg width="40" height="34" viewBox="0 0 40 34"><path d="M2 17H38" stroke="#7A4E9E" stroke-width="3" stroke-dasharray="7 5"/></svg>';
const CREDIT = 'Sources: USGS ComCat earthquake catalog (to 30 Nov 2026). Plate boundaries: Bird (2003), via Ahlenius/Nordpil, ODC-By. Borders: Natural Earth.';

// Everything the download versions need (scripts/viral/variants.mjs).
export function mapParts(items, st, plates) {
  const world = worldGeo({ keepAntarctica: true });
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx, ty - yTop + 30]);
  const h = Math.round(proj([0, -72])[1]);
  proj.clipExtent([[0, 0], [2060, h]]);
  return {
    slug: SLUG, key: 'world-earthquake-map', subject: 'world earthquake map', accent: ACCENT,
    title: 'Every Big Earthquake Since 1900', sub: `${fmt(st.total)} earthquakes of magnitude 6 or more, 1900 to 2026`,
    map: { markup: drawMap(proj, world, items, st, plates), w: 2060, h },
    mapCss: `.land path{fill:var(--land);stroke:var(--land-line);stroke-width:1}
.grat{fill:none;stroke:var(--grat);stroke-width:1}
.plates{fill:none;stroke:#7A4E9E;stroke-width:2.2;stroke-dasharray:9 6;opacity:.6}
.tag{font:800 24px Inter;fill:var(--text);paint-order:stroke;stroke:var(--halo);stroke-width:7px}`,
    legend: [...CLASSES.map((c) => ({ icon: legendIcon(c), label: c.label })), { icon: PLATE_ICON, label: 'Edge of a tectonic plate' }],
    credit: CREDIT,
  };
}

function heroHtml(items, st, plates) {
  const world = worldGeo({ keepAntarctica: true });
  const proj = heroProjection(world);
  const [chile] = st.biggest;
  const legend = CLASSES.map((c) => `<div class="row">${legendIcon(c)}<span>${esc(c.label)}</span><b>${fmt(c.k === 'm8' ? st.m8 : c.k === 'm7' ? st.m7only : st.m6only)}</b></div>`).join('')
    + '<div class="row"><svg width="40" height="34" viewBox="0 0 40 34"><path d="M2 17H38" stroke="#7A4E9E" stroke-width="3" stroke-dasharray="7 5"/></svg><span>Edge of a tectonic plate</span><b></b></div>';
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#DBE6EE;font-family:Inter,sans-serif;color:${NAVY}}
svg.map{position:absolute;inset:0}
.land path{fill:#fff;stroke:#C3D1DC;stroke-width:1}
.grat{fill:none;stroke:#fff;stroke-opacity:.5;stroke-width:1}
.plates{fill:none;stroke:#7A4E9E;stroke-width:2.2;stroke-dasharray:9 6;opacity:.55}
.tag{font:800 24px Inter;fill:${NAVY};paint-order:stroke;stroke:#fff;stroke-width:7px}
.band{position:absolute;left:0;right:0;top:${BAND}px;bottom:0;background:#fff;border-top:6px solid ${ACCENT};display:grid;grid-template-columns:900px 600px 1fr;gap:52px;padding:34px 56px 40px}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${ACCENT};text-transform:uppercase;margin-bottom:10px}
h1{font:800 54px/1.02 Inter;white-space:nowrap;letter-spacing:-.025em;margin-bottom:14px}
.sub{font:500 25px/1.35 Inter;color:#33415C;margin-bottom:16px}
.pills{display:flex;gap:10px}.pills span{font:700 20px Inter;background:#F4F6FA;border-radius:999px;padding:7px 14px}.pills b{color:${ACCENT}}
.legend .row{display:flex;align-items:center;gap:14px;font:600 22px Inter;padding:2px 0}
.legend .row b{margin-left:auto;font-weight:800;font-variant-numeric:tabular-nums}
.fact{border-left:6px solid ${ACCENT};padding:4px 0 0 24px}
.fact .k{font:700 16px Inter;letter-spacing:.24em;color:${ACCENT};text-transform:uppercase;margin-bottom:8px}
.fact p{font:700 27px/1.3 Inter;margin-bottom:12px}
.fact small{display:block;font:500 19px/1.4 Inter;color:#4A5873}
.brand{position:absolute;right:56px;bottom:34px;background:${NAVY};color:#fff;border-radius:999px;padding:12px 26px;display:flex;align-items:center;gap:12px;font:700 19px Inter;letter-spacing:.08em}
.brand i{width:11px;height:11px;background:${ACCENT};border-radius:2px}
.brand span{font-weight:500;letter-spacing:.02em;opacity:.85}
.src{position:absolute;left:56px;bottom:12px;font:500 14px Inter;color:#7D8AA0}
</style></head><body>
<svg class="map" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${drawMap(proj, world, items, st, plates)}
</svg>
<div class="band">
  <div>
    <div class="kick">Explorationmaps · World map</div>
    <h1>Every Big Earthquake Since 1900</h1>
    <p class="sub">${fmt(st.total)} earthquakes of magnitude 6 or more, 1900 to 2026</p>
    <div class="pills"><span><b>${fmt(st.m7)}</b> magnitude 7+</span><span><b>${st.m8}</b> magnitude 8+</span><span><b>~${st.perYear}</b> M6+ a year</span></div>
  </div>
  <div class="legend">${legend}</div>
  <div class="fact"><div class="k">The biggest</div><p>Chile, 1960: magnitude ${chile.v.toFixed(1)}, the largest earthquake ever recorded</p><small>Almost every big earthquake happens along the edge of a tectonic plate.</small></div>
</div>
<div class="brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
<div class="src">${CREDIT}</div>
</body></html>`;
}

// ---------- page ----------
const dayFmt = (iso) => new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const TABLE_CSS = `.note{font-size:14px;font-weight:600;color:var(--muted);margin-top:10px}
.tbl-wrap{overflow-x:auto;background:#fff;border:1px solid var(--line);border-radius:14px}
.tbl{border-collapse:collapse;width:100%;min-width:640px;font-size:15px}
.tbl caption{caption-side:top;text-align:left;padding:12px 14px;font-size:14px;color:var(--muted)}
.tbl th,.tbl td{padding:9px 12px;text-align:left;border-top:1px solid var(--line);vertical-align:top}
.tbl thead th{font-size:13px;color:var(--muted);background:#F6F8FB}
.tbl tbody th{font-weight:700}
.tbl .r{text-align:right;font-variant-numeric:tabular-nums}
.tbl .nw{white-space:nowrap}
@media(max-width:560px){.tbl{min-width:0;font-size:14px}.tbl th,.tbl td{padding:8px}.tbl .dep{display:none}}`;

function tableHtml(st) {
  const rows = st.largest.map((i, n) => {
    const place = esc(i.place.replace(/\?/g, ''));
    return `<tr><td>${n + 1}</td><td class="r"><b>${i.v.toFixed(1)}</b></td><th scope="row">${i.usgs ? `<a href="${esc(i.usgs)}" rel="noopener">${place}</a>` : place}</th><td class="nw">${i.time.slice(0, 10)}</td><td class="r dep">${i.depth == null ? '–' : `${fmt(Math.round(i.depth))} km`}</td></tr>`;
  }).join('\n      ');
  return `<section id="largest"><div class="wrap">
  <h2>Largest earthquakes since 1900</h2>
  <div class="tbl-wrap" tabindex="0" role="region" aria-label="Largest earthquakes table">
    <table class="tbl">
      <caption>Top ${st.largest.length} by magnitude.</caption>
      <thead><tr><th>#</th><th class="r">Mag.</th><th>Place (USGS)</th><th>Date</th><th class="r dep">Depth</th></tr></thead>
      <tbody>
      ${rows}
      </tbody>
    </table>
  </div>
</div></section>`;
}

function pageHtml(st, parts) {
  const [a1, a2, a3] = st.areas;
  const top = st.biggest[0];
  const dl = st.deadliest[0];
  const year = (i) => i.time.slice(0, 4);
  const title = 'Every Big Earthquake Since 1900: World Earthquake Map';
  const description = `Map of all ${fmt(st.total)} earthquakes of magnitude 6 or more since 1900, with plate boundaries and a year-by-year replay.`;
  const FAQ = [
    ['How many earthquakes happen each year?',
      `Millions of small earthquakes happen every year, but most are too weak to feel. Big ones are rarer: since 1990 there have been about ${st.perYear} earthquakes of magnitude 6 or more each year, and about ${st.perYearM7} of magnitude 7 or more.`],
    ['What was the biggest earthquake ever recorded?',
      `The biggest was the ${year(top)} earthquake in Chile, near Valdivia, at magnitude ${top.v.toFixed(1)}. The next largest were Alaska in ${year(st.biggest[1])} (${st.biggest[1].v.toFixed(1)}), Sumatra in ${year(st.biggest[2])} (${st.biggest[2].v.toFixed(1)}) and Japan in ${year(st.biggest[3])} (${st.biggest[3].v.toFixed(1)}).`],
    ['Where do most earthquakes happen?',
      `Almost all of them happen along the edges of tectonic plates, and most around the Pacific Ocean in the Ring of Fire. On this map, the areas with the most magnitude 6+ earthquakes are ${a1[0]} (${fmt(a1[1])}), ${a2[0]} (${fmt(a2[1])}) and ${a3[0]} (${fmt(a3[1])}).`],
    ['What does earthquake magnitude mean?',
      'Magnitude measures how much energy an earthquake releases. Each step up the scale is about 32 times more energy, so a magnitude 7 releases about 32 times the energy of a magnitude 6, and about 1,000 times that of a magnitude 5.'],
    ['What was the deadliest earthquake since 1900?',
      `In NOAA's records of the earthquakes on this map, the deadliest was in ${dl.place.replace(/^\d{4}\s+/, '').replace(/ Earthquake.*$/, '')} in ${year(dl)}, with about ${fmt(dl.deaths)} deaths.`],
    ['Can scientists predict earthquakes?',
      'No. Scientists can say which places are likely to have big earthquakes over many years, but nobody can predict the exact day, place and size of one. That is why buildings in earthquake zones are made to bend and not break.'],
    downloadFaq(parts),
  ];
  const GLOSSARY = [
    ['Earthquake', 'Shaking of the ground when rocks under the surface suddenly slip past each other.'],
    ['Magnitude', 'A number for how much energy an earthquake releases. Each whole step is about 32 times more energy.'],
    ['Epicentre', 'The place on the surface right above where the earthquake started.'],
    ['Depth', 'How far underground the earthquake started. Most big ones start less than 70 km down.'],
    ['Fault', 'A crack in the Earth\'s crust where rocks move past each other.'],
    ['Tectonic plate', 'One of the giant slabs of rock that make up the Earth\'s outer shell.'],
    ['Subduction zone', 'Where one plate slides under another. The biggest earthquakes happen here.'],
    ['Aftershock', 'A smaller earthquake that follows a big one in the same area.'],
    ['Tsunami', 'A series of huge sea waves, often caused by an earthquake under the sea.'],
  ];
  const SOURCES = [
    ['USGS Earthquake Hazards Program: ComCat earthquake catalog', 'https://earthquake.usgs.gov/earthquakes/search/'],
    ['NOAA NCEI Global Significant Earthquake Database (deaths)', 'https://www.ngdc.noaa.gov/hazel/view/hazards/earthquake/search'],
    ['Bird, P. (2003), An updated digital model of plate boundaries, G3 4(3)', 'https://doi.org/10.1029/2001GC000252'],
    ['Plate boundaries GeoJSON by Hugo Ahlenius, Nordpil (ODC-By 1.0)', 'https://github.com/fraxen/tectonicplates'],
    ['Natural Earth (country borders)', 'https://www.naturalearthdata.com/'],
  ];
  // Quiz: every answer comes from the data above (or the energy rule in the glossary).
  // put() places the right answer at a fixed slot so the order is stable between builds.
  const put = (right, wrong, slot) => { const o = [...wrong]; o.splice(slot, 0, right); return { options: o, answer: slot }; };
  const place = (i) => i.place.replace(/^(The )?\d{4}\s+/, '').replace(/ Earthquake.*$/, '').replace(/^\d+ km \w+ of /, '');
  const QUIZ = [
    { q: 'Which was the biggest earthquake ever recorded?', ...put(`Chile, ${year(top)}`, [`Japan, ${year(st.biggest[3])}`, `Alaska, ${year(st.biggest[1])}`, `Sumatra, ${year(st.biggest[2])}`], 2),
      why: `Chile, ${year(top)}, at magnitude ${top.v.toFixed(1)}. Alaska ${year(st.biggest[1])} was ${st.biggest[1].v.toFixed(1)}, Sumatra ${year(st.biggest[2])} ${st.biggest[2].v.toFixed(1)} and Japan ${year(st.biggest[3])} ${st.biggest[3].v.toFixed(1)}.` },
    { q: 'About how many magnitude 6+ earthquakes happen in a year?', ...put(`About ${st.perYear}`, ['About 15', `About ${fmt(st.perYear * 10)}`, `About ${fmt(st.perYear * 4)}`], 1),
      why: `About ${st.perYear} a year since 1990, and about ${st.perYearM7} of them are magnitude 7 or more.` },
    { q: 'Which country has had the most magnitude 6+ earthquakes since 1900?', ...put(a1[0], [a3[0], st.areas[3][0], a2[0]], 0),
      why: `${a1[0]} with ${fmt(a1[1])}, then ${a2[0]} (${fmt(a2[1])}) and ${a3[0]} (${fmt(a3[1])}). Offshore quakes count for the nearest country.` },
    { q: 'How much more energy does a magnitude 7 release than a magnitude 6?', ...put('About 32 times', ['Twice as much', 'About 10 times', 'About 100 times'], 3),
      why: 'Each whole step up the scale is about 32 times more energy, so two steps is about 1,000 times.' },
    { q: 'How many earthquakes of magnitude 9 or more have there been since 1900?', ...put(String(st.m9), [String(st.m9 + 12), String(st.m9 * 6), '1'], 0),
      why: `${st.m9}: ${st.m9list.map((i) => `${place(i)} ${year(i)}`).join(', ')}. All happened where one plate slides under another.` },
  ];
  const config = {
    data: 'earthquakes.json', antarctica: true, world: [[-60, -170], [72, 180]],
    levels: [{ key: 'l0', label: 'Country or area', all: 'World' }],
    classes: CLASSES, unit: { one: 'earthquake', many: 'earthquakes' }, listFrom: 1,
    listPrompt: 'Pick a country or area to list its earthquakes', listSort: 'v',
    filter: { label: 'Show', key: 'v', options: [{ label: 'Magnitude 6+', min: 6 }, { label: 'Magnitude 7+', min: 7 }, { label: 'Magnitude 8+', min: 8 }] },
    radius: { key: 'v', from: 6, per: 3.2, min: 2.5 },
    timeline: { key: 'yr', from: 1900, to: 2026, ms: 130 },
    overlay: { file: 'plate-boundaries.geojson', style: { color: '#7A4E9E', weight: 1.5, dashArray: '6 5', opacity: 0.6 } },
    sourceLabel: 'USGS event page', urlPrefix: 'https://earthquake.usgs.gov/earthquakes/eventpage/',
    credit: 'Quakes: USGS · Plates: Bird 2003 / Nordpil (ODC-By) · Borders: Natural Earth',
  };
  const cards = [
    { c: '#9F1239', h: 'Plates slide under each other', p: 'Where one plate dives under another, it can stick and then slip all at once. This makes the biggest earthquakes, like Chile in 1960 and Japan in 2011.' },
    { c: '#E8590C', h: 'Plates grind past each other', p: 'Some plates slide sideways past each other, like the San Andreas Fault in California and the North Anatolian Fault in Türkiye.' },
    { c: '#F5B700', h: 'Plates pull apart', p: 'Along the middle of the oceans the sea floor is pulled apart. The quakes here are usually smaller and far from people.' },
    { c: '#7A4E9E', h: 'Plates push together', p: 'Where continents crash into each other, they push up mountains and cause earthquakes, like in the Himalayas.' },
  ];
  const body = `<div class="wrap">
  <header class="hero">
    <p class="kicker">World map · Earthquakes</p>
    <h1>Every Big Earthquake Since 1900</h1>
    <p class="lede">${fmt(st.total)} earthquakes of magnitude 6 or more, from 1900 to November 2026. ${fmt(st.m7)} were magnitude 7 or more, and ${st.m8} were magnitude 8 or more.</p>
    <p class="note">${esc(`USGS ComCat catalogue, M6+, ${st.first.slice(0, 4)} to ${dayFmt(st.last)}.`)}</p>
    <figure class="map"><picture>
      <source type="image/webp" srcset="${SLUG}-map-1200.webp 1200w, ${SLUG}-map.webp 2400w" sizes="(max-width: 1240px) 100vw, 1200px">
      <img src="${SLUG}-map.png" width="2400" height="1350" fetchpriority="high" decoding="async" alt="World map of ${fmt(st.total)} earthquakes of magnitude 6 or more since 1900, sized by magnitude, with tectonic plate edges. They line the plate edges, especially around the Pacific.">
    </picture></figure>
    <div class="fig-actions"><a class="btn btn-primary" href="#explore" data-play>▶ Watch 1900 to 2026</a><a class="btn btn-ghost" href="#explore">Explore by country</a><a class="btn btn-ghost" href="#quiz">Take the quiz</a><a class="btn btn-ghost" href="#download">Download the map</a></div>
  </header>
</div>
<section class="intro"><div class="wrap narrow">
  <p>An earthquake happens when rocks deep underground suddenly slip and send shaking through the ground. This map shows every big earthquake since 1900, sized by how strong it was. Nearly all of them line up along the edges of the Earth's tectonic plates.</p>
</div></section>
<section><div class="wrap">
  <h2>Why earthquakes happen where they do</h2>
  <div class="cards">
    ${cards.map((c) => `<article class="card" style="--c:${c.c}"><span class="swatch"></span><h3>${esc(c.h)}</h3><p>${esc(c.p)}</p></article>`).join('\n    ')}
  </div>
</div></section>
<section><div class="wrap">
  <h2>Key numbers</h2>
  <div class="numbers">
    <div class="num-card hl"><b>${fmt(st.total)}</b><span>magnitude 6+ since 1900</span></div>
    <div class="num-card hl"><b>~${st.perYear}</b><span>magnitude 6+ a year (since 1990)</span></div>
    <div class="num-card"><b>${fmt(st.m7)}</b><span>magnitude 7 or more</span></div>
    <div class="num-card"><b>${st.m8}</b><span>magnitude 8 or more</span></div>
    <div class="num-card"><b>${st.m9}</b><span>magnitude 9 or more</span></div>
    <div class="num-card"><b>${top.v.toFixed(1)}</b><span>biggest: Chile, ${year(top)}</span></div>
    <div class="num-card"><b>${fmt(a1[1])}</b><span>near ${esc(a1[0])}, the most of any country</span></div>
    <div class="num-card"><b>~${st.perYearM7}</b><span>magnitude 7+ a year (since 1990)</span></div>
  </div>
</div></section>
${explorerHtml(config, 'Press play to watch a century of big earthquakes appear, or pick a country to list its biggest. Offshore locations are approximate.')}
${tableHtml(st)}
<section><div class="wrap">
  <aside class="fact" aria-label="Headline fact">
    <p class="k">The headline fact</p>
    <p>The ${st.m9} biggest earthquakes since 1900 were all magnitude 9 or more, and all happened where one plate slides under another.</p>
    <small>${esc(st.m9list.map((i) => `${i.place.replace(/^(The )?\d{4}\s+/, '').replace(/ Earthquake.*$/, '').replace(/^\d+ km \w+ of /, '')} ${year(i)}`).join(' · '))}</small>
  </aside>
</div></section>
${quizHtml(QUIZ, { title: 'Earthquake quiz: test yourself', intro: 'Five questions, all answered by the map. Tap an answer to see if you are right.' })}
${downloadsHtml(parts, OUT)}
${faqHtml(FAQ)}
${glossaryHtml(GLOSSARY)}
${sourcesHtml(SOURCES)}`;
  const extraCss = DOWNLOAD_CSS + QUIZ_CSS + TABLE_CSS;
  const schema = seriesSchema({ slug: SLUG, title, description, faq: FAQ, about: ['Earthquakes', 'Seismology', 'Plate tectonics', 'Ring of Fire'], published: PUBLISHED, crumb: 'Earthquake map', images: downloadSchema(parts, OUT) });
  return { html: pageShell({ slug: SLUG, title, description, accent: ACCENT, ogAlt: 'World map of every magnitude 6+ earthquake since 1900', schema, body, extraCss, published: 'December 2026', cta: CTA }), FAQ };
}

async function main() {
  const d = load();
  const st = stats(d);
  if (st.total !== 14494) throw new Error(`Expected 14,494 earthquakes, got ${st.total}`);
  copyMapAssets(OUT);
  fs.copyFileSync(path.join(DATA, 'plate-boundaries.geojson'), path.join(OUT, 'plate-boundaries.geojson'));
  // Compact for the browser: the event URL is rebuilt from cfg.urlPrefix, the type from the class.
  const items = d.items.map(({ deaths, place, time, t, s: _s, u, depth: _d, usgs: _g, ...i }) => ({ ...i, u: u.replace('https://earthquake.usgs.gov/earthquakes/eventpage/', ''), la: Math.round(i.la * 100) / 100, lo: Math.round(i.lo * 100) / 100 }));
  fs.writeFileSync(path.join(OUT, 'earthquakes.json'), JSON.stringify({ generated: PUBLISHED, items }));
  const plates = JSON.parse(fs.readFileSync(path.join(DATA, 'plate-boundaries.geojson'), 'utf8'));
  const parts = mapParts(d.items, st, plates);
  if (process.argv.includes('--variants')) await renderVariants(parts, OUT);
  fs.writeFileSync(path.join(OUT, 'index.html'), pageHtml(st, parts).html);
  if (process.argv.includes('--render')) {
    const png = path.join(OUT, `${SLUG}-map.png`);
    await renderPng(heroHtml(d.items, st, plates), png, W, H);
    console.log('wrote', png);
  }
  console.log(`earthquakes: ${st.total}, M7+ ${st.m7}, M8+ ${st.m8}, M9+ ${st.m9}, per year ${st.perYear}; top areas`, st.areas.slice(0, 5));
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
export { pageHtml };
