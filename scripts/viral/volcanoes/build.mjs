#!/usr/bin/env node
// /volcanoes/: every Holocene volcano (Smithsonian Global Volcanism Program) on one map.
//
//   node scripts/viral/volcanoes/build.mjs            # data + page
//   node scripts/viral/volcanoes/build.mjs --render   # also the 2400x1350 hero image
//   node scripts/viral/volcanoes/build.mjs --variants # also the download versions (variants.mjs)
//
// Every number on the page is computed here from data/volcanoes/*.csv.

import fs from 'node:fs';
import path from 'node:path';
import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import {
  ROOT, parseCsv, esc, fmt, worldGeo, copyMapAssets, renderPng, pageShell, seriesSchema,
  faqHtml, glossaryHtml, sourcesHtml, explorerHtml, quizHtml, QUIZ_CSS,
} from '../lib.mjs';
import { renderVariants, downloadsHtml, downloadFaq, downloadSchema, DOWNLOAD_CSS } from '../variants.mjs';

const CTA = { intent: 'claims', heading: "Map the claims behind a project", text: "Exploration Maps searches public mineral claim registries by company, claim number or area, and puts the claims on a map you can export.", label: "Search claims" }
const SLUG = 'volcanoes';
const OUT = path.join(ROOT, 'public', SLUG);
const DATA = path.join(ROOT, 'data', 'volcanoes');
const PUBLISHED = '2026-12-01';
const ACCENT = '#E4572E';
const NAVY = '#0F2040';

// Colour classes = last known eruption, most recent first (drawn last, on top). "No known
// eruption date" is its own class, not lumped into old.
export const CLASSES = [
  { k: 'y2k', label: 'Erupted since 2000', short: 'Since 2000', color: '#F2711C' },
  { k: 'c20', label: 'Erupted 1900 to 1999', short: '1900 to 1999', color: '#F7B32B' },
  { k: 'old', label: 'Erupted before 1900', short: 'Before 1900', color: '#9C6B3C' },
  { k: 'unk', label: 'No known eruption date', short: 'No known eruption date', color: '#9AA6B8' },
];

// "Historically most active" is separate from the period: 30+ eruptions since 1900 (item.h),
// drawn as a red ring. Both can apply to one volcano.
export const HOT = 30;
const HOT_LABEL = `Historically most active: ${HOT}+ eruptions since 1900`;
const RING = '#C81E1E';

const tidyType = (t) => String(t || '').replace(/\((es|s)\)$/, '').replace(/\(s\)/, '').trim();
const region = (r) => r.replace(/ Volcanic Regions$/, '');

export function load() {
  const rows = parseCsv(fs.readFileSync(path.join(DATA, 'volcanoes.csv'), 'utf8')).filter((r) => r.epoch === 'Holocene');
  const items = rows.map((r) => {
    const y = r.last_eruption_year === '' ? null : Number(r.last_eruption_year);
    const k = y == null ? 'unk' : y >= 2000 ? 'y2k' : y >= 1900 ? 'c20' : 'old';
    const last = y == null ? 'Last eruption: unknown' : `Last eruption: ${y < 0 ? `${fmt(-y)} BCE` : y}`;
    const d = [last];
    if (Number(r.eruptions_since_1900) > 0) d.push(`Eruptions since 1900: ${r.eruptions_since_1900}`);
    if (r.elevation_m !== '') d.push(`Height: ${fmt(Number(r.elevation_m))} m${Number(r.elevation_m) < 0 ? ' (under the sea)' : ''}`);
    return {
      id: Number(r.gvp_number), k, n: r.name, la: Number(r.latitude), lo: Number(r.longitude),
      l0: region(r.region), l1: r.country,
      t: tidyType(r.primary_type), s: CLASSES.find((c) => c.k === k).short, d, u: r.source_url,
      v: Number(r.eruptions_since_1900) || 0, h: Number(r.eruptions_since_1900) >= HOT ? 1 : 0, last: y,
      setting: r.tectonic_setting.split(' / ')[0], elev: r.elevation_m === '' ? null : Number(r.elevation_m),
    };
  });
  return { rows, items };
}

export function stats({ rows, items }) {
  const by = (k) => items.filter((i) => i.k === k).length;
  const types = {};
  for (const i of items) types[i.t] = (types[i.t] || 0) + 1;
  const countries = {};
  for (const r of rows) countries[r.country] = (countries[r.country] || 0) + 1;
  const setting = {};
  for (const i of items) setting[i.setting || 'Unknown'] = (setting[i.setting || 'Unknown'] || 0) + 1;
  const since1900 = items.filter((i) => ['y2k', 'c20'].includes(i.k)).length;
  const since2000 = by('y2k');
  const hotItems = items.filter((i) => i.h);
  const ten = items.filter((i) => i.v >= 10).length;
  const most = [...items].sort((a, b) => b.v - a.v).slice(0, 3);
  const highest = [...items].filter((i) => i.elev != null).sort((a, b) => b.elev - a.elev)[0];
  const vei6 = rows.filter((r) => r.max_vei_since_1900 === '6').map((r) => r.name);
  return {
    total: items.length, hot: hotItems.length, ten, hotShare: Math.round((100 * hotItems.reduce((a, i) => a + i.v, 0)) / items.reduce((a, i) => a + i.v, 0)), since1900, since2000, unk: by('unk'), old: by('old'), c20: by('c20'), y2k: by('y2k'),
    types: Object.entries(types).sort((a, b) => b[1] - a[1]), countries: Object.entries(countries).sort((a, b) => b[1] - a[1]),
    countryCount: Object.keys(countries).length, setting, most, highest, vei6,
  };
}

// ---------- static hero image ----------
const W = 2400, H = 1350, BAND = 1052;
function heroProjection(world = worldGeo({ keepAntarctica: true })) {
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx + 170, ty - yTop + 44]);
  const [, yCut] = proj([0, -80]);
  proj.clipExtent([[0, 0], [W, Math.min(BAND - 8, yCut)]]);
  return proj;
}

const tri = (x, y, s, fill, stroke = '#fff', sw = 1.6) => `<path d="M${(x).toFixed(1)} ${(y - s).toFixed(1)}L${(x + s * 0.95).toFixed(1)} ${(y + s * 0.62).toFixed(1)}L${(x - s * 0.95).toFixed(1)} ${(y + s * 0.62).toFixed(1)}Z" fill="${fill}" stroke="${stroke}" stroke-width="${sw}" stroke-linejoin="round"/>`;
const legendIcon = (c, ring = false) => `<svg width="34" height="30" viewBox="-17 -15 34 30">${ring ? `<circle r="14" fill="none" stroke="${RING}" stroke-width="2" opacity=".7"/>` : ''}${tri(0, 2, 11, c.color)}</svg>`;
const RING_KEY = { color: '#8C9AB0' };
const CREDIT = 'Source: Smithsonian Institution, Global Volcanism Program, Volcanoes of the World (retrieved 1 Dec 2026). Borders: Natural Earth.';

// The map itself (graticule, land, volcano triangles, region labels), shared by the hero
// and the download versions. Volcanoes below the projection's clip edge are left out.
function drawMap(proj, world, items) {
  const gp = geoPath(proj);
  const land = world.features.map((f) => `<path d="${gp(f)}"/>`).join('');
  const yMax = proj.clipExtent()[1][1];
  const order = CLASSES.map((c) => c.k);
  const pts = items.map((i) => ({ i, p: proj([i.lo, i.la]) })).filter((x) => x.p && x.p[1] < yMax)
    .sort((a, b) => order.indexOf(b.i.k) - order.indexOf(a.i.k) || a.p[1] - b.p[1]);
  const col = Object.fromEntries(CLASSES.map((c) => [c.k, c.color]));
  const marks = pts.map(({ i, p: [x, y] }) => (i.h
    ? `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="17" fill="none" stroke="${RING}" stroke-width="2.2" opacity=".7"/>${tri(x, y, 11, col[i.k])}`
    : tri(x, y, i.k === 'unk' ? 7.5 : 9, col[i.k]))).join('');
  const label = (n, lo, la, dx = 0, dy = 0, anchor = 'start') => { const [x, y] = proj([lo, la]); return `<text class="lab" x="${(x + dx).toFixed(0)}" y="${(y + dy).toFixed(0)}" text-anchor="${anchor}">${esc(n)}</text>`; };
  const labels = [
    label('Ring of Fire', -168, 38, 0, 0, 'middle'), label('Ring of Fire', 165, -2, 0, 0, 'middle'),
    label('East African Rift', 47, 2, 0, 0, 'start'), label('Iceland', -19, 66, 26, -10),
    label('Hawaii', -155, 19.5, 26, 8), label('Andes', -76, -28, -28, 0, 'end'),
  ].join('');
  return `<path class="grat" d="${gp(geoGraticule10())}"/>
<g class="land">${land}</g>
${marks}
${labels}`;
}

// Everything the download versions need (scripts/viral/variants.mjs).
export function mapParts(items, st) {
  const world = worldGeo({ keepAntarctica: true });
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx, ty - yTop + 30]);
  const h = Math.round(proj([0, -80])[1]);
  proj.clipExtent([[0, 0], [2060, h]]);
  return {
    slug: SLUG, key: 'world-volcano-map', subject: 'world volcano map', accent: ACCENT,
    title: 'Every Volcano on Earth', sub: `${fmt(st.total)} volcanoes that have erupted in the last 12,000 years`,
    map: { markup: drawMap(proj, world, items), w: 2060, h },
    mapCss: `.land path{fill:var(--land);stroke:var(--land-line);stroke-width:1}
.grat{fill:none;stroke:var(--grat);stroke-width:1}
.lab{font:italic 500 25px Inter;fill:var(--ink);paint-order:stroke;stroke:var(--halo);stroke-width:6px;letter-spacing:.02em}`,
    legend: [...CLASSES.map((c) => ({ icon: legendIcon(c), label: c.label })), { icon: legendIcon(RING_KEY, true), label: HOT_LABEL }],
    credit: CREDIT,
  };
}

function heroHtml(items, st) {
  const world = worldGeo({ keepAntarctica: true });
  const proj = heroProjection(world);
  const legend = [...CLASSES.map((c) => `<div class="row">${legendIcon(c)}<span>${esc(c.label)}</span><b>${fmt(st[c.k])}</b></div>`), `<div class="row">${legendIcon(RING_KEY, true)}<span>${esc(HOT_LABEL)}</span><b>${fmt(st.hot)}</b></div>`].join('');

  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;0,800;1,500&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#DBE6EE;font-family:Inter,sans-serif;color:${NAVY}}
svg.map{position:absolute;inset:0}
.land path{fill:#fff;stroke:#C3D1DC;stroke-width:1}
.grat{fill:none;stroke:#fff;stroke-opacity:.5;stroke-width:1}
.lab{font:italic 500 25px Inter;fill:#4A5873;paint-order:stroke;stroke:#DBE6EE;stroke-width:6px;letter-spacing:.02em}
.band{position:absolute;left:0;right:0;top:${BAND}px;bottom:0;background:#fff;border-top:6px solid ${ACCENT};display:grid;grid-template-columns:820px 640px 1fr;gap:56px;padding:34px 56px 40px}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${ACCENT};text-transform:uppercase;margin-bottom:10px}
h1{font:800 64px/1 Inter;letter-spacing:-.025em;margin-bottom:14px}
.sub{font:500 25px/1.35 Inter;color:#33415C;margin-bottom:16px}
.pills{display:flex;gap:10px}.pills span{font:700 20px Inter;background:#F4F6FA;border-radius:999px;padding:7px 14px}.pills b{color:${ACCENT}}
.legend .row{display:flex;align-items:center;gap:14px;font:600 22px Inter;padding:3px 0}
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
${drawMap(proj, world, items)}
</svg>
<div class="band">
  <div>
    <div class="kick">Explorationmaps · World map</div>
    <h1>Every Volcano on Earth</h1>
    <p class="sub">${fmt(st.total)} volcanoes that have erupted in the last 12,000 years</p>
    <div class="pills"><span><b>${st.since1900}</b> erupted since 1900</span><span><b>${st.since2000}</b> since 2000</span><span><b>${st.hot}</b> most active</span></div>
  </div>
  <div class="legend">${legend}</div>
  <div class="fact"><div class="k">The busiest</div><p>Just ${st.hot} volcanoes made ${st.hotShare}% of all eruptions since 1900</p><small>Most volcanoes sit where one tectonic plate slides under another, like the Pacific Ring of Fire.</small></div>
</div>
<div class="brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
<div class="src">${CREDIT}</div>
</body></html>`;
}

// ---------- page ----------
// Continuing-eruption pins over the static hero. Which volcanoes they are comes from
// live.json, refreshed weekly from the Smithsonian GVP by .github/workflows/volcanoes-live.yml;
// the page ignores a file over 45 days old, so it never shows stale data. LIVE_JS is written to
// live.js next to the page: the site's CSP allows no inline scripts.
// The browser places each pin with the hero's Natural Earth projection: scale, translate and
// the cut-off line are written here; LIVE_JS holds the projection formula (same as d3-geo).
export function heroProjectionParams() {
  const proj = heroProjection();
  const [tx, ty] = proj.translate();
  return { k: proj.scale(), tx, ty, w: W, h: H, yMax: BAND - 40 };
}
const LIVE_JS = `(()=>{const L=document.querySelector('.live-layer'),p=JSON.parse(L.dataset.proj),note=document.querySelector('.live-note');
const ne=(lo,la)=>{const l=lo*Math.PI/180,f=la*Math.PI/180,f2=f*f,f4=f2*f2;return[p.tx+p.k*l*(0.8707-0.131979*f2+f4*(-0.013791+f4*(0.003971*f2-0.001529*f4))),p.ty-p.k*f*(1.007226+f2*(0.015085+f4*(-0.044475+0.028874*f2-0.005916*f4)))]};
const esc=(t)=>String(t).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const day=(d)=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
window.wmLive=fetch('live.json').then((r)=>r.ok?r.json():null).then((d)=>(d&&!d.stale&&d.volcanoes&&d.volcanoes.length&&Date.now()-Date.parse(d.fetched)<45*864e5?d:null)).catch(()=>null);
window.wmLive.then((d)=>{if(!d)return;
L.innerHTML=d.volcanoes.map((v)=>{const[x,y]=ne(v.lo,v.la);return y>p.yMax?'':'<span class="live-pin" style="left:'+(x/p.w*100).toFixed(2)+'%;top:'+(y/p.h*100).toFixed(2)+'%" title="'+esc(v.n)+': continuing eruption"><i></i><i></i><i></i></span>'}).join('');
note.innerHTML='<i></i><b>Continuing eruptions reported by Smithsonian GVP: '+d.volcanoes.length+'</b> · as of '+day(d.through)+' · can be intermittent';note.hidden=false;
const fly=document.querySelector('[data-fly]');if(fly){fly.dataset.fly='live';fly.textContent='Take me to a continuing eruption';}});})();`;

function pageHtml(st, items, parts) {
  const pct = (n) => Math.round((n / st.total) * 100);
  const sub = st.setting['Subduction zone'] || 0;
  const rift = st.setting['Rift zone'] || 0;
  const intra = st.setting.Intraplate || 0;
  const top3 = st.countries.slice(0, 3);
  const [t1, t2, t3] = st.types;
  const title = 'Every Volcano on Earth: Map of the World\'s Active Volcanoes';
  const description = `Map of all ${fmt(st.total)} volcanoes that have erupted in the last 12,000 years, ${st.since1900} of them since 1900. Where volcanoes are and why.`;
  const FAQ = [
    ['How many active volcanoes are there in the world?',
      `The Smithsonian's Global Volcanism Program lists ${fmt(st.total)} volcanoes that have erupted in the last 12,000 years or show signs they could. ${st.since1900} of them have erupted since 1900, and ${st.since2000} since 2000.`],
    ['Which country has the most volcanoes?',
      `${top3[0][0]} has the most on the list (${top3[0][1]}), followed by ${top3[1][0]} (${top3[1][1]}) and ${top3[2][0]} (${top3[2][1]}). Many of the US volcanoes are in Alaska.`],
    ['What is the Ring of Fire?',
      'The Ring of Fire is a horseshoe of volcanoes and earthquakes around the edge of the Pacific Ocean. It follows the places where the Pacific sea floor slides under the plates around it, from New Zealand up through Indonesia and Japan, across to Alaska and down the Americas to Chile.'],
    ['Why do volcanoes form?',
      `Most volcanoes (${pct(sub)}% on this map) form where one tectonic plate sinks under another. The sinking plate releases water that helps rock melt, and the melted rock (magma) rises. Others form where plates pull apart (${pct(rift)}%), like Iceland and East Africa, or above hot spots in the middle of a plate (${pct(intra)}%), like Hawaii.`],
    ['Which volcano erupts the most?',
      `In the Smithsonian records since 1900, ${st.most[0].n} has erupted the most times (${st.most[0].v}), followed by ${st.most[1].n} (${st.most[1].v}) and ${st.most[2].n} (${st.most[2].v}).`],
    ['What is the tallest volcano?',
      `The highest volcano on the list is ${st.highest.n} on the border of Chile and Argentina, at ${fmt(st.highest.elev)} metres above sea level.`],
    downloadFaq(parts),
  ];
  const GLOSSARY = [
    ['Magma', 'Melted rock under the ground. When it comes out of a volcano it is called lava.'],
    ['Lava', 'Melted rock that has reached the surface.'],
    ['Tectonic plate', 'One of the huge slabs of rock that make up the Earth\'s outer shell. They move a few centimetres a year.'],
    ['Subduction zone', 'A place where one plate slides under another. Most volcanoes and the biggest earthquakes happen here.'],
    ['Rift', 'A place where the ground is being pulled apart, like Iceland or East Africa.'],
    ['Hot spot', 'A spot where hot rock rises from deep inside the Earth, far from a plate edge, like Hawaii.'],
    ['Stratovolcano', 'A tall, cone-shaped volcano built from layers of lava and ash. Mount Fuji is one.'],
    ['Shield volcano', 'A wide, gently sloping volcano built by runny lava, like those on Hawaii.'],
    ['Caldera', 'A huge bowl left when a volcano collapses after a big eruption.'],
    ['VEI', 'The Volcanic Explosivity Index, a 0 to 8 scale for how big an eruption is.'],
  ];
  const SOURCES = [
    ['Global Volcanism Program, Smithsonian Institution: Volcanoes of the World (retrieved 1 Dec 2026)', 'https://volcano.si.edu/'],
    ['Natural Earth (country borders)', 'https://www.naturalearthdata.com/'],
  ];
  // Quiz: every answer comes from the data above. put() places the right answer at a
  // fixed slot so the order is stable between builds.
  const put = (right, wrong, slot) => { const o = [...wrong]; o.splice(slot, 0, right); return { options: o, answer: slot }; };
  const nice = (n) => (n.includes(', ') ? n.split(', ').reverse().join(' ') : n);
  const byEruptions = [...items].sort((a, b) => b.v - a.v);
  const fourth = byEruptions[3];
  const QUIZ = [
    { q: 'Which country has the most volcanoes on this map?', ...put(top3[0][0], [top3[1][0], top3[2][0], st.countries[3][0]], 1),
      why: `${top3[0][0]} has ${fmt(top3[0][1])}, then ${top3[1][0]} (${top3[1][1]}) and ${top3[2][0]} (${top3[2][1]}). Many of the US volcanoes are in Alaska.` },
    { q: 'About how many of these volcanoes have erupted since 1900?', ...put(String(st.since1900), [String(st.since2000), String(Math.round(st.since1900 / 2)), String(st.since1900 * 2)], 3),
      why: `${st.since1900} of the ${fmt(st.total)} have erupted since 1900, and ${st.since2000} of those since 2000.` },
    { q: 'Which volcano has erupted the most times since 1900?', ...put(nice(st.most[0].n), [nice(st.most[1].n), nice(st.most[2].n), nice(fourth.n)], 2),
      why: `${nice(st.most[0].n)} with ${st.most[0].v} eruptions, then ${nice(st.most[1].n)} (${st.most[1].v}) and ${nice(st.most[2].n)} (${st.most[2].v}).` },
    { q: 'Where do most of the volcanoes on this map sit?', ...put('Where one plate sinks under another', ['Where plates pull apart', 'Over hot spots in the middle of a plate', 'Along the equator'], 0),
      why: `${pct(sub)}% (${fmt(sub)}) sit at subduction zones. Only ${pct(rift)}% are at rifts and ${pct(intra)}% are over hot spots.` },
    { q: `Of the ${fmt(st.since1900)} volcanoes that have erupted since 1900, how many made ${st.hotShare}% of all the eruptions?`, ...put(String(st.hot), [String(st.hot * 3), String(Math.round(st.hot / 4)), String(st.hot * 8)], 1),
      why: `Just ${st.hot}: the ones that erupted 30 times or more, shown as red-ringed triangles. Most volcanoes erupt rarely; a few erupt again and again.` },
  ];
  const config = {
    data: 'volcanoes.json', antarctica: true, world: [[-60, -170], [72, 180]],
    levels: [{ key: 'l0', label: 'Region', all: 'World' }, { key: 'l1', label: 'Country', all: 'All countries' }],
    classes: CLASSES, toggleLabel: 'Last known eruption', unit: { one: 'volcano', many: 'volcanoes' }, listFrom: 1,
    listPrompt: 'Pick a region to list its volcanoes', listSort: 'n',
    radius: { min: 5 }, sourceLabel: 'Smithsonian volcano page',
    credit: 'Volcanoes: Smithsonian GVP · Borders: Natural Earth',
    filter: { label: 'Most active', key: 'v', options: [{ label: 'All volcanoes', min: 0 }, { label: `10+ eruptions since 1900 (${st.ten})`, min: 10 }, { label: `${HOT}+ eruptions since 1900 (${st.hot})`, min: HOT }] },
    live: { label: 'Continuing eruptions reported by Smithsonian GVP' }, liveUrl: 'live.json',
  };
  const cards = [
    { c: '#C81E1E', h: 'Where plates sink', n: sub, p: 'When one plate slides under another, rock melts and rises. This builds chains of tall, explosive volcanoes, like the Andes and Japan.' },
    { c: '#F2711C', h: 'Where plates pull apart', n: rift, p: 'Where the ground is stretched, magma rises into the gap. Iceland and the East African Rift are on land; most rifts are under the sea.' },
    { c: '#F7B32B', h: 'Over hot spots', n: intra, p: 'Some volcanoes sit far from a plate edge, above hot rock rising from deep inside the Earth. Hawaii is the best known.' },
    { c: '#9C6B3C', h: `Most are ${t1[0].toLowerCase()}es`, n: t1[1], p: `The most common shape on the map is the cone-shaped stratovolcano. Next come ${t2[0].toLowerCase()}s (${t2[1]}) and ${t3[0].toLowerCase()}s (${t3[1]}).` },
  ];
  const body = `<div class="wrap">
  <header class="hero">
    <p class="kicker">World map · Volcanoes</p>
    <h1>Every Volcano on Earth</h1>
    <p class="lede">${fmt(st.total)} volcanoes that have erupted in the last 12,000 years. ${st.since1900} have erupted since 1900, and just ${st.hot} of them made ${st.hotShare}% of those eruptions.</p>
    <figure class="map live-hero"><picture>
      <source type="image/webp" srcset="${SLUG}-map-1200.webp 1200w, ${SLUG}-map.webp 2400w" sizes="(max-width: 1240px) 100vw, 1200px">
      <img src="${SLUG}-map.png" width="2400" height="1350" fetchpriority="high" decoding="async" alt="World map of ${fmt(st.total)} volcanoes coloured by when they last erupted: ${st.y2k} erupted since 2000, ${st.c20} between 1900 and 1999, ${st.old} before 1900 and ${st.unk} have no known eruption date. The ${st.hot} historically most active are ringed in red. Most line the edge of the Pacific Ocean.">
    </picture><div class="live-layer" aria-hidden="true" data-proj='${JSON.stringify(heroProjectionParams())}'></div></figure>
    <p class="live-note" hidden></p>
    <script src="live.js" defer></script>
    <div class="fig-actions"><a class="btn btn-primary" href="#explore" data-fly="hot">Take me to a very active volcano</a><a class="btn btn-ghost" href="#explore">Explore by country</a><a class="btn btn-ghost" href="#quiz">Take the quiz</a><a class="btn btn-ghost" href="#download">Download the map</a></div>
  </header>
</div>
<section class="intro"><div class="wrap narrow">
  <p>A volcano is an opening in the ground where melted rock, gas and ash come out. This map shows every volcano known to have erupted in the last 12,000 years, coloured by when it last erupted. Most of them line the edges of the Earth's tectonic plates. The glowing pins are continuing eruptions reported by the Smithsonian, refreshed weekly.</p>
</div></section>
<section><div class="wrap">
  <h2>Why volcanoes are where they are</h2>
  <div class="cards">
    ${cards.map((c) => `<article class="card" style="--c:${c.c}"><span class="swatch"></span><h3>${esc(c.h)}</h3><p>${esc(c.p)}</p><p class="num"><b>${fmt(c.n)}</b>volcanoes on the map</p></article>`).join('\n    ')}
  </div>
</div></section>
<section><div class="wrap">
  <h2>Key numbers</h2>
  <div class="numbers">
    <div class="num-card hl"><b>${fmt(st.total)}</b><span>volcanoes on the map</span></div>
    <div class="num-card hl"><b>${st.hot}</b><span>erupted 30+ times since 1900</span></div>
    <div class="num-card"><b>${st.since2000}</b><span>erupted since 2000</span></div>
    <div class="num-card"><b>${st.since1900}</b><span>erupted since 1900</span></div>
    <div class="num-card"><b>${st.vei6.length}</b><span>VEI 6 eruptions since 1900 (${esc(st.vei6.join(', '))})</span></div>
    <div class="num-card"><b>${pct(sub)}%</b><span>where one plate sinks under another</span></div>
    <div class="num-card"><b>${fmt(st.highest.elev)} m</b><span>highest: ${esc(st.highest.n.split(',')[0])}</span></div>
    <div class="num-card"><b>${st.most[0].v}</b><span>eruptions since 1900 at ${esc(st.most[0].n)}</span></div>
  </div>
</div></section>
${explorerHtml(config, 'Pick a region, then a country, to see every volcano there. Tap a volcano for when it last erupted.')}
<section><div class="wrap">
  <aside class="fact" aria-label="Headline fact">
    <p class="k">The headline fact</p>
    <p>Just ${st.hot} volcanoes made ${st.hotShare}% of all eruptions since 1900.</p>
    <small>Some, like Kilauea in Hawaii and Yasur in Vanuatu, erupt for years at a time.</small>
  </aside>
</div></section>
${quizHtml(QUIZ, { title: 'Volcano quiz: test yourself', intro: 'Five questions, all answered by the map. Tap an answer to see if you are right.' })}
${downloadsHtml(parts, OUT)}
${faqHtml(FAQ)}
${glossaryHtml(GLOSSARY)}
${sourcesHtml(SOURCES)}`;
  const schema = seriesSchema({ slug: SLUG, title, description, faq: FAQ, about: ['Volcanoes', 'Volcanology', 'Plate tectonics', 'Ring of Fire'], published: PUBLISHED, crumb: 'Volcano map', images: downloadSchema(parts, OUT) });
  const extraCss = DOWNLOAD_CSS + QUIZ_CSS + `
.tog-h{align-self:center;font-size:13px;font-weight:700;color:var(--muted)}.tog-h.tog-live{margin-left:14px}
.live-hero{position:relative}
.live-layer{position:absolute;inset:0;pointer-events:none}
.live-note{display:flex;align-items:center;justify-content:center;gap:8px;margin:12px 0 0;font-size:15px;color:var(--ink2)}
.live-note i{width:10px;height:10px;border-radius:50%;background:#C81E1E;box-shadow:0 0 0 0 rgba(200,30,30,.5);animation:pulse 1.8s ease-out infinite}
.live-note b{color:var(--navy)}
.live-pin{position:absolute;width:0;height:0}
.live-pin i{position:absolute;left:-7px;top:-14px;width:14px;height:14px;border-radius:50%;background:radial-gradient(circle,#ffd7a8 0,#f2711c 55%,rgba(242,113,28,0) 72%);opacity:0;animation:puff 2.4s ease-out infinite}
.live-pin i:nth-child(2){animation-delay:.8s}.live-pin i:nth-child(3){animation-delay:1.6s}
.live-pin::before{content:'';position:absolute;left:-9px;top:-9px;width:18px;height:18px;border-radius:50%;border:2px solid #c81e1e;animation:pulse 1.8s ease-out infinite}
@keyframes puff{0%{transform:translate(0,4px) scale(.5);opacity:.95}70%{opacity:.35}100%{transform:translate(4px,-26px) scale(1.7);opacity:0}}
@keyframes pulse{0%{transform:scale(.6);opacity:.9}100%{transform:scale(2.4);opacity:0}}
.wm-live{position:relative;width:22px;height:22px}
.wm-live b{position:absolute;left:3px;top:5px;width:0;height:0;border-left:8px solid transparent;border-right:8px solid transparent;border-bottom:13px solid #c81e1e;filter:drop-shadow(0 0 1.5px #fff)}
.wm-live i{position:absolute;left:4px;top:-2px;width:12px;height:12px;border-radius:50%;background:radial-gradient(circle,#ffe2bf 0,#f2711c 55%,rgba(242,113,28,0) 72%);opacity:0;animation:puff 2.2s ease-out infinite}
.wm-live i:nth-child(3){animation-delay:.75s}.wm-live i:nth-child(4){animation-delay:1.5s}
.wm-live::before{content:'';position:absolute;left:1px;top:3px;width:20px;height:20px;border-radius:50%;border:2px solid #c81e1e;animation:pulse 1.8s ease-out infinite}
@media(prefers-reduced-motion:reduce){.live-pin i,.live-pin::before,.wm-live i,.wm-live::before{animation:none;opacity:.6}}
@media(max-width:700px){.live-pin i{left:-5px;top:-10px;width:10px;height:10px}.live-pin::before{left:-6px;top:-6px;width:12px;height:12px}}`;
  return { html: pageShell({ slug: SLUG, title, description, accent: ACCENT, ogAlt: 'World map of every volcano that has erupted in the last 12,000 years', schema, body, extraCss, published: 'December 2026', cta: CTA }), FAQ };
}

async function main() {
  const d = load();
  const st = stats(d);
  if (st.total !== 1209) throw new Error(`Expected 1,209 Holocene volcanoes, got ${st.total}`);
  copyMapAssets(OUT);
  const items = d.items.map(({ setting, elev, ...i }) => ({ ...i, la: Math.round(i.la * 1e4) / 1e4, lo: Math.round(i.lo * 1e4) / 1e4 }));
  fs.writeFileSync(path.join(OUT, 'volcanoes.json'), JSON.stringify({ generated: PUBLISHED, items }));
  const parts = mapParts(d.items, st);
  if (process.argv.includes('--variants')) await renderVariants(parts, OUT);
  fs.writeFileSync(path.join(OUT, 'live.js'), `// Written by scripts/viral/volcanoes/build.mjs (LIVE_JS).\n${LIVE_JS}\n`);
  fs.writeFileSync(path.join(OUT, 'index.html'), pageHtml(st, d.items, parts).html);
  if (process.argv.includes('--render')) {
    const png = path.join(OUT, `${SLUG}-map.png`);
    await renderPng(heroHtml(d.items, st), png, 2400, 1350);
    console.log('wrote', png);
  }
  console.log(`volcanoes: ${st.total}, most active ${st.hot}, since 2000 ${st.since2000}, since 1900 ${st.since1900}, unknown ${st.unk}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
export { pageHtml };
