#!/usr/bin/env node
// /ring-of-fire/: a Pacific-centred map of the world's M7+ earthquakes (/earthquakes/ data,
// USGS ComCat), Holocene volcanoes (/volcanoes/ data, Smithsonian GVP) and plate boundaries
// (Bird 2003 PB2002 via Ahlenius/Nordpil, ODC-By; the file /earthquakes/ already uses).
//
//   node scripts/viral/ring-of-fire/build.mjs            # data + page
//   node scripts/viral/ring-of-fire/build.mjs --render   # also the 2400x1350 hero, og image, webps
//   node scripts/viral/ring-of-fire/build.mjs --variants # also the download versions (variants.mjs)
//
// Nothing is fetched: the quakes and volcanoes are read from the JSON the two sibling pages ship.
// Every figure on the page is computed here. The "rim" rule is a plain distance rule:
// an event is inside the Ring of Fire when it is within RIM_KM of a boundary of a Pacific-basin plate.

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import {
  ROOT, esc, fmt, worldGeo, copyMapAssets, renderPng, pageShell, seriesSchema,
  faqHtml, sourcesHtml,
} from '../lib.mjs';
import { renderVariants, downloadsHtml, downloadFaq, downloadSchema, DOWNLOAD_CSS } from '../variants.mjs';

const CTA = { intent: 'claims', heading: "Exploring along a plate boundary?", text: "Search a company's claims in the public registries and put them on a map. You can also search by claim number or by area.", label: "Search claims" }
const SLUG = 'ring-of-fire';
const OUT = path.join(ROOT, 'public', SLUG);
const PUBLISHED = '2026-12-03';
const ACCENT = '#C2410C';
const NAVY = '#0F2040';
const W = 2400, H = 1350;
const QUAKE_COLOR = '#E8590C', VOLCANO_COLOR = '#7B2CBF', PLATE_COLOR = '#2F5D8A';

// Pacific-centred frame: about 95E to 295E (65W) and 58S to 70N. The left edge is a little west
// of 120E on purpose, so Sumatra and Java (the 2004 M9.1 quake) stay on the map.
export const FRAME = { w: 94, e: 296, s: -58, n: 70 };
export const CENTER_LON = 195;

export const RIM_KM = 400;
// Bird (2003) plate codes counted as Pacific-basin: Pacific PA, Nazca NZ, Cocos CO, Juan de Fuca JF, Rivera RI,
// Philippine Sea PS, and the smaller plates around them (Mariana MA, Caroline CL, Conway Reef CR, North and
// South Bismarck NB SB, Solomon Sea SS, Woodlark WL, Manus MN, Niuafo'ou NI, Futuna FT, Tonga TO, Kermadec KE,
// New Hebrides NH, Balmoral Reef BR, Easter EA, Juan Fernandez JZ, Galapagos GP, Okhotsk OK, Okinawa ON, Sunda SU,
// Molucca Sea MS, Banda Sea BS, Birds Head BH, Maoke MO).
export const RIM_PLATES = ['PA', 'NZ', 'CO', 'JF', 'RI', 'PS', 'MA', 'CL', 'CR', 'NB', 'SB', 'SS', 'WL', 'MN', 'NI', 'FT', 'TO', 'KE', 'NH', 'BR', 'EA', 'JZ', 'GP', 'OK', 'ON', 'SU', 'MS', 'BS', 'BH', 'MO'];

const read = (...p) => JSON.parse(fs.readFileSync(path.join(ROOT, ...p), 'utf8'));
const pac = (lon) => (lon < 0 ? lon + 360 : lon); // Pacific-centred longitude: the Americas sit east of Asia
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- the distance rule ----------
const R_KM = 6371.0088, RAD = Math.PI / 180;
function km(la1, lo1, la2, lo2) {
  const p = (la2 - la1) * RAD, l = (lo2 - lo1) * RAD;
  const a = Math.sin(p / 2) ** 2 + Math.cos(la1 * RAD) * Math.cos(la2 * RAD) * Math.sin(l / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(a));
}
// Points every <= 10 km along every rim boundary, so the nearest point is within ~5 km of the line.
function rimPoints(plates) {
  const pts = [];
  for (const f of plates.features) {
    const { PlateA, PlateB } = f.properties;
    if (!RIM_PLATES.includes(PlateA) && !RIM_PLATES.includes(PlateB)) continue;
    const c = f.geometry.coordinates;
    for (let i = 0; i < c.length - 1; i++) {
      const [x0, y0] = c[i], [x1, y1] = c[i + 1];
      const dx = ((x1 - x0 + 540) % 360) - 180; // short way round the antimeridian
      const n = Math.max(1, Math.ceil(km(y0, x0, y1, x1) / 10));
      for (let k = 0; k <= n; k++) pts.push([y0 + ((y1 - y0) * k) / n, x0 + (dx * k) / n]);
    }
  }
  return pts;
}
const nearRim = (pts, la, lo) => {
  const band = RIM_KM / 111;
  for (const [pla, plo] of pts) {
    if (Math.abs(pla - la) > band) continue;
    if (km(la, lo, pla, plo) <= RIM_KM) return true;
  }
  return false;
};

// ---------- data ----------
export function loadPlates() {
  return read('data', 'earthquakes', 'plate-boundaries.geojson');
}

export function load() {
  const plates = loadPlates();
  const pts = rimPoints(plates);
  const quakes = read('public', 'earthquakes', 'earthquakes.json').items.filter((i) => i.v >= 7);
  const volcanoes = read('public', 'volcanoes', 'volcanoes.json').items;
  const items = [
    ...quakes.map((q) => ({
      k: 'q', n: q.n, la: r2(q.la), lo: r2(pac(q.lo)), c: q.l0, v: q.v, y: q.yr, d: q.d, u: q.u, r: nearRim(pts, q.la, q.lo) ? 1 : 0,
    })),
    ...volcanoes.map((v) => ({
      k: 'v', n: v.n, la: r2(v.la), lo: r2(pac(v.lo)), c: v.l1, t: v.t, v: v.last ?? null, y: v.last ?? null, d: v.d, u: String(v.id), r: nearRim(pts, v.la, v.lo) ? 1 : 0,
    })),
  ];
  return { items, plates };
}

export function stats({ items }) {
  const q = items.filter((i) => i.k === 'q'), v = items.filter((i) => i.k === 'v');
  const inRim = (a) => a.filter((i) => i.r).length;
  const pct = (a, b) => Math.round((a / b) * 100);
  const m9 = q.filter((i) => i.v >= 9).sort((a, b) => a.y - b.y);
  const biggest = [...q].sort((a, b) => b.v - a.v);
  return {
    quakes: q.length, quakesRim: inRim(q), quakesPct: pct(inRim(q), q.length),
    m8: q.filter((i) => i.v >= 8).length, m8Rim: inRim(q.filter((i) => i.v >= 8)),
    m9: m9.length, m9Rim: inRim(m9), m9list: m9, biggest,
    volcanoes: v.length, volcanoesRim: inRim(v), volcanoesPct: pct(inRim(v), v.length),
  };
}

// ---------- plate boundaries for the Leaflet map ----------
// Douglas-Peucker in plain lon/lat degrees (tolerance 0.05 deg, about 5 km).
function simplify(line, tol) {
  if (line.length < 3) return line;
  const keep = new Uint8Array(line.length); keep[0] = keep[line.length - 1] = 1;
  const stack = [[0, line.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = line[a], [bx, by] = line[b];
    const len = Math.hypot(bx - ax, by - ay) || 1e-9;
    let worst = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs((by - ay) * line[i][0] - (bx - ax) * line[i][1] + bx * ay - by * ax) / len;
      if (d > worst) { worst = d; at = i; }
    }
    if (worst > tol && at > 0) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return line.filter((_, i) => keep[i]);
}
// Lines made continuous across the antimeridian (179, -179 becomes 179, 181), then shifted east when they sit in the Americas.
export function plateLines(plates) {
  const out = [];
  for (const f of plates.features) {
    let prev = null;
    const line = f.geometry.coordinates.map(([x, y]) => {
      let lon = pac(x);
      if (prev != null) { while (lon - prev > 180) lon -= 360; while (prev - lon > 180) lon += 360; }
      prev = lon;
      return [lon, y];
    });
    if (line.every(([x]) => x < FRAME.w - 15 || x > FRAME.e + 25)) continue; // nowhere near the frame
    const s = simplify(line, 0.05);
    out.push(s.flatMap(([x, y]) => [r2(x), r2(y)]));
  }
  return out;
}

// ---------- static hero ----------
// d3 rotates the sphere so lon 195 is in the middle: the antimeridian is in the centre, and the
// cut that d3 makes (lon 15, in Africa) is outside the frame. Great-circle clipping means nothing is split.
function framePoints() {
  const pts = [];
  for (let x = FRAME.w; x <= FRAME.e; x += 2) pts.push([x, FRAME.s], [x, FRAME.n]);
  for (let y = FRAME.s; y <= FRAME.n; y += 2) pts.push([FRAME.w, y], [FRAME.e, y]);
  return { type: 'MultiPoint', coordinates: pts };
}
function fitProjection(box) {
  const proj = geoNaturalEarth1().rotate([-CENTER_LON, 0]);
  proj.fitExtent(box, framePoints());
  return proj;
}

const qr = (v, s) => (1.7 + (v - 6.5) * 3.1) * s; // quake radius from magnitude
const tri = (x, y, r) => `M${(x).toFixed(1)} ${(y - r * 1.15).toFixed(1)}L${(x + r).toFixed(1)} ${(y + r * 0.8).toFixed(1)}L${(x - r).toFixed(1)} ${(y + r * 0.8).toFixed(1)}Z`;

// scale s: 1 at a 2060 px wide map. The map markup is shared by the hero and the download versions.
function drawMap(proj, world, items, plates, s, st, labels) {
  const gp = geoPath(proj);
  const land = world.features.map((f) => `<path d="${gp(f)}"/>`).join('');
  const plateD = plates.features.map((f) => gp(f)).join('');
  const sorted = [...items].sort((a, b) => (a.k === 'v' ? 0 : 1) - (b.k === 'v' ? 0 : 1) || (a.v || 0) - (b.v || 0));
  const tris = [], dots = [];
  for (const i of sorted) {
    const p = proj([i.lo, i.la]); if (!p) continue;
    if (i.k === 'v') tris.push(`<path d="${tri(p[0], p[1], 5 * s)}"/>`);
    else dots.push(`<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${qr(i.v, s).toFixed(1)}" fill-opacity="${i.v >= 8 ? 0.8 : 0.62}" stroke-width="${i.v >= 8 ? 1.5 : 0.7}"/>`);
  }
  const tags = labels.map(({ it, dx, dy, a, text }) => {
    const [x, y] = proj([it.lo, it.la]);
    return `<text class="tag" x="${(x + dx * s).toFixed(0)}" y="${(y + dy * s).toFixed(0)}" text-anchor="${a}">${esc(text)}</text>`;
  }).join('');
  return `<path class="grat" d="${gp(geoGraticule10())}"/>
<g class="land">${land}</g>
<path class="plates" d="${plateD}"/>
<g class="vol">${tris.join('')}</g>
<g class="qk">${dots.join('')}</g>
${tags}`;
}

const MAP_CSS = `.land path{fill:var(--land);stroke:var(--land-line);stroke-width:1}
.grat{fill:none;stroke:var(--grat);stroke-width:1}
.plates{fill:none;stroke:var(--ink);stroke-width:2;stroke-dasharray:9 6;opacity:.55}
.vol path{fill:${VOLCANO_COLOR};stroke:#fff;stroke-width:1.1;fill-opacity:.9}
.qk circle{fill:${QUAKE_COLOR};stroke:#fff}
.tag{font:800 23px Inter;fill:var(--text);paint-order:stroke;stroke:var(--halo);stroke-width:7px}`;

const quakeIcon = '<svg width="40" height="34" viewBox="-20 -17 40 34"><circle r="9" fill="#E8590C" fill-opacity=".7" stroke="#fff" stroke-width="1.4"/></svg>';
const volcanoIcon = '<svg width="40" height="34" viewBox="-20 -17 40 34"><path d="M0 -11L9 8L-9 8Z" fill="#7B2CBF" stroke="#fff" stroke-width="1.4"/></svg>';
const plateIcon = '<svg width="40" height="34" viewBox="-20 -17 40 34"><path d="M-17 0H17" stroke="#2F5D8A" stroke-width="3" stroke-dasharray="7 5"/></svg>';
const CREDIT = 'Sources: USGS ComCat (M7+ since 1900); Smithsonian GVP, Volcanoes of the World (Holocene); plate boundaries: Bird (2003) via Ahlenius/Nordpil, ODC-By. Borders: Natural Earth.';

function labelsFor(st) {
  // Offsets are by hand, checked against the render; the quakes are the five M9s computed from the data.
  const by = (re) => st.m9list.find((i) => re.test(i.n));
  const yr = (i) => i.y;
  const spec = [
    [by(/Chilean/), -30, 8, 'end', 'M9.5 Chile'],
    [by(/Prince William/), 24, -16, 'start', 'M9.2 Alaska'],
    [by(/Tohoku/), -26, -10, 'end', 'M9.1 Japan'],
    [by(/Sumatra/), 20, 34, 'start', 'M9.1 Sumatra'],
    [by(/Petropavlovsk/), -24, -14, 'end', 'M9.0 Kamchatka'],
  ];
  return spec.filter(([it]) => it).map(([it, dx, dy, a, text]) => ({ it, dx, dy, a, text: `${text} ${yr(it)}` }));
}

// Everything the download versions need (scripts/viral/variants.mjs).
export function mapParts(d, st) {
  const world = worldGeo({ keepAntarctica: false });
  const proj = geoNaturalEarth1().rotate([-CENTER_LON, 0]).fitWidth(2060, framePoints());
  const h = Math.ceil(geoPath(proj).bounds(framePoints())[1][1]);
  proj.clipExtent([[0, 0], [2060, h]]);
  return {
    slug: SLUG, key: 'pacific-ring-of-fire-map', subject: 'Pacific Ring of Fire map', accent: ACCENT,
    title: 'The Pacific Ring of Fire', sub: `${fmt(st.quakes)} M7+ earthquakes and ${fmt(st.volcanoes)} volcanoes`,
    map: { markup: drawMap(proj, world, d.items, d.plates, 1, st, labelsFor(st)), w: 2060, h },
    mapCss: MAP_CSS,
    legend: [{ icon: quakeIcon, label: 'Earthquake, M7 and above' }, { icon: volcanoIcon, label: 'Holocene volcano' }, { icon: plateIcon, label: 'Plate boundary' }],
    credit: CREDIT,
  };
}

function heroHtml(d, st) {
  const world = worldGeo({ keepAntarctica: false });
  const MW = 1730, MH = 1210;
  const proj = fitProjection([[40, 36], [40 + MW, 36 + MH]]);
  proj.clipExtent([[0, 0], [W, H]]);
  const s = MW / 2060 * 1.12;
  const legend = [
    `<div class="row">${quakeIcon}<span>Earthquake, M7+</span><b>${fmt(st.quakes)}</b></div>`,
    `<div class="row">${volcanoIcon}<span>Holocene volcano</span><b>${fmt(st.volcanoes)}</b></div>`,
    `<div class="row">${plateIcon}<span>Plate boundary</span><b></b></div>`,
  ].join('');
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#DBE6EE;font-family:Inter,sans-serif;color:${NAVY};--land:#fff;--land-line:#C3D1DC;--grat:rgba(255,255,255,.5);--ink:#4A5873;--halo:#fff;--text:${NAVY}}
svg.map{position:absolute;inset:0}
${MAP_CSS}
.panel{position:absolute;top:0;bottom:0;right:0;width:600px;background:#fff;border-left:6px solid ${ACCENT};padding:56px 52px 44px 50px;display:flex;flex-direction:column}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${ACCENT};text-transform:uppercase;margin-bottom:14px}
h1{font:800 66px/1.03 Inter;letter-spacing:-.03em;margin-bottom:34px}
.stat{margin-bottom:26px}
.stat b{display:block;font:800 120px/1 Inter;letter-spacing:-.04em;color:${ACCENT};font-variant-numeric:tabular-nums}
.stat b.v{color:${VOLCANO_COLOR}}
.stat span{display:block;font:700 27px/1.25 Inter;margin-top:4px}
.stat small{display:block;font:500 20px/1.35 Inter;color:#4A5873;margin-top:2px}
.rule{font:500 19px/1.4 Inter;color:#4A5873;border-top:2px solid #E3E8F0;padding-top:16px;margin-top:auto}
.legend{margin:18px 0 0}.legend .row{display:flex;align-items:center;gap:12px;font:600 21px Inter;padding:1px 0}
.legend .row b{margin-left:auto;font-weight:800;font-variant-numeric:tabular-nums}
.brand{margin-top:20px;align-self:flex-start;background:${NAVY};color:#fff;border-radius:999px;padding:11px 24px;display:flex;align-items:center;gap:12px;font:700 18px Inter;letter-spacing:.08em}
.brand i{width:11px;height:11px;background:${ACCENT};border-radius:2px}
.brand span{font-weight:500;letter-spacing:.02em;opacity:.85}
.src{position:absolute;left:44px;bottom:14px;width:1700px;font:500 14px Inter;color:#6B7A90}
</style></head><body>
<svg class="map" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
${drawMap(proj, world, d.items, d.plates, s, st, labelsFor(st))}
</svg>
<div class="panel">
  <div class="kick">Explorationmaps · World map</div>
  <h1>The Pacific Ring of Fire</h1>
  <div class="stat"><b>${st.quakesPct}%</b><span>of M7+ earthquakes</span><small>${fmt(st.quakesRim)} of ${fmt(st.quakes)} since 1900</small></div>
  <div class="stat"><b class="v">${st.volcanoesPct}%</b><span>of Holocene volcanoes</span><small>${fmt(st.volcanoesRim)} of ${fmt(st.volcanoes)}</small></div>
  <p class="rule">Inside the rim: within ${RIM_KM} km of a Pacific-basin plate boundary.</p>
  <div class="legend">${legend}</div>
  <div class="brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
</div>
<div class="src">${CREDIT}</div>
</body></html>`;
}

// ---------- explorer ----------
export const PRESETS = [
  { id: 'japan', label: 'Japan', bbox: [30, 128, 46, 148] },
  { id: 'cascadia', label: 'Cascadia', bbox: [39.5, 229, 52, 241] },
  { id: 'andes', label: 'The Andes', bbox: [-56, 278, 8, 298] },
  { id: 'indonesia', label: 'Indonesia', bbox: [-11, 94, 7, 142] },
  { id: 'alaska', label: 'Alaska and the Aleutians', bbox: [50, 170, 64, 222] },
];
const CLASSES = [
  { k: 'q', label: 'Earthquakes, M7 and above', short: 'Earthquakes M7+', color: QUAKE_COLOR },
  { k: 'v', label: 'Holocene volcanoes', short: 'Volcanoes', color: VOLCANO_COLOR },
  { k: 'p', label: 'Plate boundaries', short: 'Plate boundaries', color: PLATE_COLOR },
];

function explorerBlock(config) {
  return `<section id="explore"><div class="wrap">
  <h2>Explore the map</h2>
  <div class="explore" id="wm-explore">
    <div class="ex-bar">
      <label>Show <select data-filter aria-label="Show">${config.filter.options.map((o, i) => `<option value="${i}">${esc(o.label)}</option>`).join('')}</select></label>
      <span class="ex-acts"><button type="button" class="btn btn-ghost sm" data-reset>Reset</button><button type="button" class="btn btn-ghost sm" data-copy-view>Copy this view</button></span>
    </div>
    <div class="presets" role="group" aria-label="Presets">
      ${config.presets.map((p) => `<button type="button" class="pre" data-preset="${p.id}" aria-pressed="false">${esc(p.label)}</button>`).join('\n      ')}
    </div>
    <div class="toggles" role="group" aria-label="Layers">
      ${config.classes.map((c) => `<button type="button" class="tog" data-k="${c.k}" aria-pressed="true" style="--c:${c.color}"><i class="ic-${c.k}"></i>${esc(c.short)}</button>`).join('\n      ')}
      <button type="button" class="tl-play" data-tour>▶ ${esc(config.tour.label)}</button>
    </div>
    <div class="tour-bar" role="group" aria-label="Tour controls" hidden>
      <button type="button" class="btn btn-ghost sm" data-tour-prev>Previous</button>
      <button type="button" class="btn btn-ghost sm" data-tour-pause>Pause</button>
      <button type="button" class="btn btn-ghost sm" data-tour-next>Next</button>
      <span class="tour-count" aria-live="polite"></span>
    </div>
    <div class="ex-tabs" role="group" aria-label="View">
      <button type="button" class="pre" data-pane-btn="map" aria-pressed="true">Map</button>
      <button type="button" class="pre" data-pane-btn="list" aria-pressed="false">List</button>
    </div>
    <div class="ex-body" data-pane="map">
      <div class="ex-map"><div class="loading">Loading the map…</div></div>
      <aside class="ex-side" aria-label="Results">
        <h3 class="ex-title">Biggest earthquakes</h3>
        <p class="sum" aria-live="polite"></p>
        <ol class="ex-list"></ol>
      </aside>
    </div>
  </div>
  <script type="application/json" id="wm-config">${JSON.stringify(config)}</script>
</div></section>`;
}

const DL_COPY = `  <div class="dl-copy"><button type="button" class="btn btn-ghost sm" data-copy="https://www.explorationmaps.com/${SLUG}/">Copy map link</button><button type="button" class="btn btn-ghost sm" data-copy="Map: Exploration Maps (explorationmaps.com). Data: USGS ComCat; Smithsonian GVP; Bird (2003) plate boundaries via Ahlenius/Nordpil (ODC-By). Borders: Natural Earth.">Copy attribution</button></div>`;

const RING_CSS = `header.hero{padding-top:28px}
.hero-actions{display:flex;gap:18px;align-items:center;justify-content:center;flex-wrap:wrap;margin-top:18px}
.hero-actions .btn-primary{font-size:16px;padding:12px 22px}
.quiet{font-size:15px;font-weight:600;color:var(--ink2)}
.map-key{list-style:none;display:flex;flex-wrap:wrap;justify-content:center;gap:4px 22px;margin:14px 0 0;font-size:14px;font-weight:600;color:var(--ink2)}
.map-key li{display:flex;align-items:center;gap:6px}
.map-key svg{width:26px;height:22px}
.fullsize{margin-top:10px;font-size:14px;font-weight:600}
.numbers{grid-template-columns:repeat(4,1fr)}
.num-card.vol b{color:${VOLCANO_COLOR}}
.rule-note{margin-top:14px;font-size:15px;color:var(--muted);font-weight:600}
.btn.sm{padding:6px 14px;font-size:14px}
.ex-acts{margin-left:auto;display:flex;gap:8px}
.ex-body{grid-template-columns:1fr 360px}
.presets,.tour-bar,.ex-tabs{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 16px;border-bottom:1px solid var(--line)}
.tour-bar[hidden]{display:none}
.pre{font:inherit;font-size:14px;font-weight:700;padding:6px 14px;border-radius:999px;border:1.5px solid var(--navy);background:#fff;color:var(--navy);cursor:pointer}
.pre[aria-pressed=true]{background:var(--navy);color:#fff}
.tour-bar{background:#F6F8FB}
.tour-bar .btn:disabled{opacity:.4;cursor:default}
.tour-count{font-size:14px;font-weight:700;color:var(--muted);font-variant-numeric:tabular-nums}
.ex-tabs{display:none}
.tog i.ic-v{border-radius:0;background:var(--c);clip-path:polygon(50% 0,100% 90%,0 90%)}
.tog i.ic-p{border-radius:0;background:none;height:0;border-top:3px dashed var(--c);width:18px}
.tog{white-space:nowrap}
.ex-side li i.v{border-radius:0;clip-path:polygon(50% 0,100% 90%,0 90%)}
.ex-side li.hd{padding:10px 16px 4px;font-size:12px;font-weight:800;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);background:#F6F8FB;border-bottom:1px solid #EEF1F6}
.ex-side li.empty{padding:14px 16px;color:var(--muted)}
.vol-ic{background:none;border:0}
.vol-ic i{display:block;width:9px;height:8px;margin:5px auto 0;background:${VOLCANO_COLOR};clip-path:polygon(50% 0,100% 92%,0 92%);box-shadow:0 0 0 1px #fff}
.vol-ic i::after{content:"";position:absolute}
.dl-copy{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 18px}
@media(max-width:899px){
.numbers{grid-template-columns:repeat(2,1fr)}
.ex-tabs{display:flex}
.ex-body{grid-template-columns:1fr;grid-template-rows:none;height:520px}
.ex-body[data-pane=map] .ex-side{display:none}
.ex-body[data-pane=list] .ex-map{display:none}
.ex-side{border-top:0;max-height:none;min-height:0}
.ex-acts{margin-left:0;width:100%}
}
@media(max-width:899px){main{display:flex;flex-direction:column}main>*{order:2}main>.wrap:first-child{order:0}main>#explore{order:1}}
@media(max-width:560px){.numbers{grid-template-columns:1fr}.hero-actions .btn-primary{width:100%;justify-content:center}.tl-play{margin-left:0!important;width:100%}}`;

// ---------- page ----------
export function pageHtml(st, parts) {
  const title = 'Ring of Fire Map: Earthquakes and Volcanoes';
  const description = `Pacific-centred map of ${fmt(st.quakes)} M7+ earthquakes and ${fmt(st.volcanoes)} volcanoes with plate boundaries. ${st.quakesPct}% of the quakes fall in the Ring of Fire.`;
  const rule = `within ${RIM_KM} km of a Pacific-basin plate boundary`;
  const FAQ = [
    ['What is the Ring of Fire?',
      'A horseshoe of plate boundaries around the Pacific Ocean, where plates push under their neighbours. Most of the biggest earthquakes and many of the world\'s volcanoes are found along it.'],
    ['How much of the world\'s big quakes and volcanoes are in it?',
      `${st.quakesPct}% of the ${fmt(st.quakes)} magnitude 7+ earthquakes since 1900 (${fmt(st.quakesRim)}) and ${st.volcanoesPct}% of the ${fmt(st.volcanoes)} Holocene volcanoes (${fmt(st.volcanoesRim)}) on this map are ${rule}. ${st.m9Rim === st.m9 ? `All ${st.m9}` : `${st.m9Rim} of ${st.m9}`} magnitude 9 earthquakes are inside it.`],
    ['Why is it so active?',
      'Around the Pacific, the Pacific, Nazca and Philippine Sea plates and others slide under the plates next to them. The plates stick and then slip, which makes big earthquakes. The sinking rock also melts and rises as volcanoes.'],
    ['How is "inside the Ring of Fire" measured?',
      `An event counts as inside if it is ${rule}, using Bird's (2003) plate model. That means the Pacific, Nazca, Cocos, Juan de Fuca, Rivera and Philippine Sea plates, the smaller plates of the western Pacific, and the Sunda plate (Sumatra and Java). It is a simple distance rule, not an official outline. Hawaii is in the middle of the Pacific plate, far from any edge, so it falls outside.`],
    downloadFaq(parts),
  ];
  const SOURCES = [
    ['USGS Earthquake Hazards Program: ComCat earthquake catalog (M7+, 1900 on)', 'https://earthquake.usgs.gov/earthquakes/search/'],
    ['Smithsonian Institution, Global Volcanism Program: Volcanoes of the World (Holocene volcanoes)', 'https://volcano.si.edu/'],
    ['Bird, P. (2003), An updated digital model of plate boundaries, G3 4(3)', 'https://doi.org/10.1029/2001GC000252'],
    ['Plate boundaries GeoJSON by Hugo Ahlenius, Nordpil (ODC-By 1.0), simplified here', 'https://github.com/fraxen/tectonicplates'],
    ['Natural Earth (country borders)', 'https://www.naturalearthdata.com/'],
  ];
  const config = {
    page: SLUG, data: 'ring.json', plates: 'plate-boundaries.json',
    world: [[FRAME.s, FRAME.w], [FRAME.n, FRAME.e]],
    classes: CLASSES,
    filter: { label: 'Show', options: [{ label: 'Everything', rim: -1 }, { label: 'Inside the rim', rim: 1 }, { label: 'Outside the rim', rim: 0 }] },
    presets: PRESETS,
    tour: { label: `Tour the ${st.m9} M9 earthquakes`, ms: 3800, zoom: 4 },
    rimKm: RIM_KM,
    sources: { q: { label: 'USGS event page', prefix: 'https://earthquake.usgs.gov/earthquakes/eventpage/' }, v: { label: 'Smithsonian volcano page', prefix: 'https://volcano.si.edu/volcano.cfm?vn=' } },
    credit: 'Quakes: USGS · Volcanoes: Smithsonian GVP · Plates: Bird 2003 / Nordpil (ODC-By) · Borders: Natural Earth',
  };
  const keyIcons = [[quakeIcon, 'Earthquake, M7+ (bigger = stronger)'], [volcanoIcon, 'Holocene volcano'], [plateIcon, 'Plate boundary']];
  const body = `<div class="wrap">
  <header class="hero">
    <p class="kicker">World map · Plate boundaries</p>
    <h1>The Pacific Ring of Fire</h1>
    <p class="lede">M7+ earthquakes, volcanoes and plate boundaries around the Pacific.</p>
    <div class="hero-actions"><a class="btn btn-primary" href="#explore">Explore the Ring of Fire</a><a class="quiet" href="#download">Download map</a></div>
    <figure class="map"><picture>
      <source type="image/webp" srcset="${SLUG}-map-1200.webp 1200w, ${SLUG}-map.webp 2400w" sizes="(max-width: 1240px) 100vw, 1200px">
      <img src="${SLUG}-map.png" width="2400" height="1350" fetchpriority="high" decoding="async" alt="World map of the Pacific Ring of Fire, centred on the Pacific: ${fmt(st.quakes)} magnitude 7+ earthquakes as orange circles, ${fmt(st.volcanoes)} Holocene volcanoes as purple triangles and dashed plate boundaries. ${st.quakesPct}% of the earthquakes and ${st.volcanoesPct}% of the volcanoes fall in the rim.">
    </picture></figure>
    <ul class="map-key" aria-label="Map key">
      ${keyIcons.map(([i, t]) => `<li>${i}${esc(t)}</li>`).join('\n      ')}
    </ul>
    <p class="fullsize"><a href="${SLUG}-map.png" target="_blank" rel="noopener">View full-size map</a></p>
  </header>
</div>
<section id="numbers"><div class="wrap">
  <h2>In the rim</h2>
  <div class="numbers">
    <div class="num-card hl"><b>${st.quakesPct}%</b><span>of M7+ earthquakes (${fmt(st.quakesRim)} of ${fmt(st.quakes)})</span></div>
    <div class="num-card hl vol"><b>${st.volcanoesPct}%</b><span>of Holocene volcanoes (${fmt(st.volcanoesRim)} of ${fmt(st.volcanoes)})</span></div>
    <div class="num-card"><b>${fmt(st.quakes)}</b><span>M7+ earthquakes since 1900</span></div>
    <div class="num-card"><b>${fmt(st.volcanoes)}</b><span>Holocene volcanoes</span></div>
  </div>
  <p class="rule-note">Inside the rim: ${rule}.</p>
</div></section>
${explorerBlock(config)}
${downloadsHtml(parts, OUT).replace('  <div class="dl-grid">', DL_COPY + '\n  <div class="dl-grid">')}
${faqHtml(FAQ)}
${sourcesHtml(SOURCES)}`;
  const schema = seriesSchema({ slug: SLUG, title, description, faq: FAQ, about: ['Ring of Fire', 'Earthquakes', 'Volcanoes', 'Plate tectonics'], published: PUBLISHED, crumb: 'Ring of Fire map', images: downloadSchema(parts, OUT) });
  const html = pageShell({ slug: SLUG, title, description, accent: ACCENT, ogAlt: 'Pacific-centred map of M7+ earthquakes, volcanoes and plate boundaries: the Ring of Fire', schema, body, extraCss: DOWNLOAD_CSS + RING_CSS, published: 'December 2026', cta: CTA })
    .replace('<section><div class="wrap">\n  <h2>More world maps in this series', '<section id="related"><div class="wrap">\n  <h2>More world maps in this series');
  return { html, FAQ };
}

// PNG -> webp (2400 and 1200 wide) and the 1200x675 og JPEG, as the sibling pages ship them.
function heroFiles() {
  const png = path.join(OUT, `${SLUG}-map.png`);
  execFileSync('convert', [png, '-quality', '80', '-define', 'webp:method=6', path.join(OUT, `${SLUG}-map.webp`)]);
  execFileSync('convert', [png, '-resize', '1200x675', '-quality', '80', '-define', 'webp:method=6', path.join(OUT, `${SLUG}-map-1200.webp`)]);
  execFileSync('convert', [png, '-resize', '1200x675', '-quality', '84', '-sampling-factor', '4:2:0', path.join(OUT, `${SLUG}-og.jpg`)]);
}

async function main() {
  const d = load();
  const st = stats(d);
  if (st.quakes !== 1621 || st.volcanoes !== 1209) throw new Error(`Expected 1,621 quakes and 1,209 volcanoes, got ${st.quakes} and ${st.volcanoes}`);
  const kilauea = d.items.find((i) => i.k === 'v' && i.n === 'Kilauea');
  if (!kilauea || kilauea.r) throw new Error('Kilauea should sit outside the rim (middle of the Pacific plate)');
  copyMapAssets(OUT);
  fs.rmSync(path.join(OUT, 'quiz.js'), { force: true });
  fs.copyFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'explorer.js'), path.join(OUT, 'explorer.js'));
  fs.writeFileSync(path.join(OUT, 'ring.json'), JSON.stringify({ generated: PUBLISHED, rimKm: RIM_KM, items: d.items }));
  fs.writeFileSync(path.join(OUT, 'plate-boundaries.json'), JSON.stringify({ lines: plateLines(d.plates) }));
  const parts = mapParts(d, st);
  if (process.argv.includes('--variants')) await renderVariants(parts, OUT);
  fs.writeFileSync(path.join(OUT, 'index.html'), pageHtml(st, parts).html);
  if (process.argv.includes('--render')) {
    await renderPng(heroHtml(d, st), path.join(OUT, `${SLUG}-map.png`), W, H);
    heroFiles();
    console.log('wrote hero png, webp x2, og jpg');
  }
  console.log(`ring of fire: ${st.quakesRim}/${st.quakes} quakes (${st.quakesPct}%), ${st.volcanoesRim}/${st.volcanoes} volcanoes (${st.volcanoesPct}%), M9 ${st.m9Rim}/${st.m9}, M8+ ${st.m8Rim}/${st.m8}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
