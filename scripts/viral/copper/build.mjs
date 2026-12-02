#!/usr/bin/env node
// /copper-deposits/: every porphyry and sediment-hosted copper deposit in the USGS
// global databases (Magnin et al. 2025, CC0; USGS OFR 03-107, public domain) on one map.
//
//   node scripts/viral/copper/build.mjs            # data + page
//   node scripts/viral/copper/build.mjs --render   # also the 2400x1350 hero image
//   node scripts/viral/copper/build.mjs --variants # also the download versions (variants.mjs)
//
// "Copper in the deposit" is ore tonnage x copper grade from the same database; the
// basis (resource or reserve, year) varies by deposit, so it is shown per deposit and
// never summed on the page.

import fs from 'node:fs';
import path from 'node:path';
import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import {
  ROOT, parseCsv, esc, fmt, worldGeo, copyMapAssets, renderPng, pageShell, seriesSchema,
  faqHtml, glossaryHtml, sourcesHtml, explorerHtml, quizHtml, QUIZ_CSS,
} from '../lib.mjs';
import { renderVariants, downloadsHtml, downloadFaq, downloadSchema, DOWNLOAD_CSS } from '../variants.mjs';

const SLUG = 'copper-deposits';
const OUT = path.join(ROOT, 'public', SLUG);
const DATA = path.join(ROOT, 'data', 'copper-deposits');
const PUBLISHED = '2026-12-02';
const ACCENT = '#B4531F';
const NAVY = '#0F2040';
const W = 2400, H = 1350, BAND = 1052;

export const CLASSES = [
  { k: 'por', label: 'Porphyry copper deposit', short: 'Porphyry', color: '#C2581C' },
  { k: 'sed', label: 'Sediment-hosted copper deposit', short: 'Sediment-hosted', color: '#0E7C74' },
];
const COUNTRY_FIX = { Kazakstan: 'Kazakhstan', 'Democratic Republic of Congo': 'DR Congo' };
const num = (x) => { const n = Number(String(x).trim()); return String(x).trim() !== '' && Number.isFinite(n) ? n : null; };
// Marker size from copper in the deposit (Mt): about 3 px for unknown/small up to ~13 px for the giants.
const size = (cu) => (cu == null ? 3 : Math.min(13, 3.5 + 2.6 * Math.log10(1 + cu * 4)));

export function load() {
  const rows = parseCsv(fs.readFileSync(path.join(DATA, 'copper-deposits.csv'), 'utf8'));
  const items = rows.map((r) => {
    const t = num(r.ore_tonnage_mt), g = num(r.cu_grade_pct), age = num(r.age_ma);
    const cu = t != null && g != null ? (t * g) / 100 : null;
    const k = r.deposit_class === 'porphyry' ? 'por' : 'sed';
    const d = [];
    if (cu != null) d.push(`Copper in the deposit: about ${cu >= 10 ? fmt(Math.round(cu)) : cu.toFixed(cu >= 1 ? 1 : 2)} million tonnes (${fmt(t)} Mt of rock at ${g}% copper)`);
    if (num(r.au_gpt)) d.push(`Gold: ${r.au_gpt} g/t`);
    if (num(r.mo_grade_pct)) d.push(`Molybdenum: ${r.mo_grade_pct}%`);
    if (age != null) d.push(`Age: about ${age >= 10 ? fmt(Math.round(age)) : age} million years`);
    return {
      k, n: r.name.trim(), la: Number(r.latitude), lo: Number(r.longitude), l0: COUNTRY_FIX[r.country] || r.country,
      t: r.deposit_subtype && r.deposit_subtype !== 'Uncl.' ? r.deposit_subtype : CLASSES.find((c) => c.k === k).label,
      d, u: r.source_url, v: cu ?? 0, cu, sz: size(cu), age, setting: r.tectonic_setting,
    };
  });
  const ranked = items.filter((i) => i.cu != null).sort((a, b) => b.cu - a.cu);
  ranked.slice(0, 10).forEach((it, i) => { it.rank = i + 1; });
  return { rows, items, ranked };
}

export function stats({ items, ranked }) {
  const countries = {};
  for (const i of items) countries[i.l0] = (countries[i.l0] || 0) + 1;
  const ages = items.map((i) => i.age).filter((a) => a != null && a > 0);
  const known = ranked.length;
  return {
    total: items.length, por: items.filter((i) => i.k === 'por').length, sed: items.filter((i) => i.k === 'sed').length,
    known, giants: ranked.filter((i) => i.cu >= 10).length, big: ranked.filter((i) => i.cu >= 1).length,
    countries: Object.entries(countries).sort((a, b) => b[1] - a[1]), countryCount: Object.keys(countries).length,
    top: ranked.slice(0, 10), chileTop5: ranked.slice(0, 5).every((i) => i.l0 === 'Chile'),
    oldest: Math.max(...ages), youngest: Math.min(...ages),
    arc: items.filter((i) => /arc/.test(i.setting || '')).length,
  };
}

const cuLabel = (cu) => `${fmt(Math.round(cu))} Mt`;

// ---------- static hero ----------
// The map itself (graticule, land, deposit markers, labels for the biggest deposits),
// shared by the hero and the download versions.
function drawMap(proj, world, items, st) {
  const gp = geoPath(proj);
  const land = world.features.map((f) => `<path d="${gp(f)}"/>`).join('');
  const col = Object.fromEntries(CLASSES.map((c) => [c.k, c.color]));
  const dots = [...items].sort((a, b) => (a.cu ?? 0) - (b.cu ?? 0)).map((i) => {
    const p = proj([i.lo, i.la]); if (!p) return '';
    const r = i.sz * 1.45;
    return `<circle cx="${p[0].toFixed(1)}" cy="${p[1].toFixed(1)}" r="${r.toFixed(1)}" fill="${col[i.k]}" fill-opacity="${i.cu == null ? 0.5 : 0.85}" stroke="#fff" stroke-width="${i.cu != null && i.cu >= 10 ? 1.6 : 0.7}"/>`;
  }).join('');
  const tag = (i, dx, dy, anchor) => {
    const [x, y] = proj([i.lo, i.la]);
    return `<text class="tag" x="${(x + dx).toFixed(0)}" y="${(y + dy).toFixed(0)}" text-anchor="${anchor}">${esc(i.n.split(/[(-]/)[0].trim())} · ${cuLabel(i.cu)}</text>`;
  };
  const t = st.top;
  const byName = (n) => t.find((i) => i.n.startsWith(n));
  const tags = [
    tag(byName('Los Bronces'), -30, 12, 'end'), tag(byName('Escondida'), -30, -6, 'end'),
    tag(byName('Lubin'), 26, -14, 'start'), tag(byName('Oyu Tolgoi'), 26, 8, 'start'),
    tag(byName('Pebble'), -26, -6, 'end'), tag(byName('Fungurume'), 26, 10, 'start'),
  ].join('');
  return `<path class="grat" d="${gp(geoGraticule10())}"/>
<g class="land">${land}</g>
${dots}
${tags}`;
}

const legendIcon = (c) => `<svg width="40" height="34" viewBox="-20 -17 40 34"><circle r="10" fill="${c.color}" fill-opacity=".85" stroke="#fff" stroke-width="1.4"/></svg>`;
const SIZE_ICON = '<svg width="40" height="34" viewBox="-20 -17 40 34"><circle r="4" fill="#9AA6B8"/><circle cx="12" r="9" fill="none" stroke="#9AA6B8" stroke-width="2"/></svg>';
const CREDIT = 'Sources: USGS global porphyry copper database (Magnin et al. 2025, CC0); USGS sediment-hosted copper deposits (OFR 03-107). Borders: Natural Earth.';

// Everything the download versions need (scripts/viral/variants.mjs).
export function mapParts(items, st) {
  const world = worldGeo({ keepAntarctica: false });
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx, ty - yTop + 30]);
  const h = Math.round(proj([0, -58])[1]);
  proj.clipExtent([[0, 0], [2060, h]]);
  return {
    slug: SLUG, key: 'world-copper-deposits-map', subject: 'world copper deposits map', accent: ACCENT,
    title: "Where the World's Copper Comes From", sub: `${fmt(st.total)} copper deposits in ${st.countryCount} countries`,
    map: { markup: drawMap(proj, world, items, st), w: 2060, h },
    mapCss: `.land path{fill:var(--land);stroke:var(--land-line);stroke-width:1}
.grat{fill:none;stroke:var(--grat);stroke-width:1}
.tag{font:800 23px Inter;fill:var(--text);paint-order:stroke;stroke:var(--halo);stroke-width:7px}`,
    legend: [...CLASSES.map((c) => ({ icon: legendIcon(c), label: c.label })), { icon: SIZE_ICON, label: 'Bigger circle = more copper' }],
    credit: CREDIT,
  };
}

function heroHtml(items, st) {
  const world = worldGeo({ keepAntarctica: false });
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yTop] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx + 170, ty - yTop + 44]);
  proj.clipExtent([[0, 0], [W, BAND - 8]]);
  const t = st.top;
  const legend = CLASSES.map((c) => `<div class="row">${legendIcon(c)}<span>${esc(c.label)}s</span><b>${fmt(c.k === 'por' ? st.por : st.sed)}</b></div>`).join('')
    + `<div class="row">${SIZE_ICON}<span>Bigger circle = more copper</span><b></b></div>`;
  return `<!doctype html><html><head><meta charset="utf-8">
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700;800&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:#DBE6EE;font-family:Inter,sans-serif;color:${NAVY}}
svg.map{position:absolute;inset:0}
.land path{fill:#fff;stroke:#C3D1DC;stroke-width:1}
.grat{fill:none;stroke:#fff;stroke-opacity:.5;stroke-width:1}
.tag{font:800 23px Inter;fill:${NAVY};paint-order:stroke;stroke:#fff;stroke-width:7px}
.band{position:absolute;left:0;right:0;top:${BAND}px;bottom:0;background:#fff;border-top:6px solid ${ACCENT};display:grid;grid-template-columns:900px 600px 1fr;gap:52px;padding:34px 56px 40px}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${ACCENT};text-transform:uppercase;margin-bottom:10px}
h1{font:800 47px/1.05 Inter;letter-spacing:-.025em;margin-bottom:14px;white-space:nowrap}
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
${drawMap(proj, world, items, st)}
</svg>
<div class="band">
  <div>
    <div class="kick">Explorationmaps · World map</div>
    <h1>Where the World's Copper Comes From</h1>
    <p class="sub">${fmt(st.total)} copper deposits in ${st.countryCount} countries</p>
    <div class="pills"><span><b>${fmt(st.por)}</b> porphyry</span><span><b>${fmt(st.sed)}</b> sediment-hosted</span><span><b>${st.giants}</b> giants of 10 Mt+</span></div>
  </div>
  <div class="legend">${legend}</div>
  <div class="fact"><div class="k">The biggest</div><p>${st.chileTop5 ? 'The five biggest deposits are all in Chile' : esc(t[0].n)}</p><small>Most copper comes from porphyry deposits, formed above magma under volcanoes millions of years ago.</small></div>
</div>
<div class="brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
<div class="src">${CREDIT}</div>
</body></html>`;
}

// ---------- page ----------
function pageHtml(st, parts) {
  const [c1, c2, c3] = st.countries;
  const t = st.top;
  const title = 'Where the World\'s Copper Comes From: Map of Every Major Copper Deposit';
  const description = `Map of ${fmt(st.total)} copper deposits in ${st.countryCount} countries, from Chile's giant porphyries to Africa's Copperbelt, explained simply.`;
  const FAQ = [
    ['Where does copper come from?',
      `Copper comes from rocks called ore, dug from big open pits and underground mines. Most of it comes from two kinds of deposit: porphyry deposits, formed above magma under ancient volcanoes, and sediment-hosted deposits, formed in layers of old sea and lake beds. This map shows ${fmt(st.por)} porphyry and ${fmt(st.sed)} sediment-hosted deposits.`],
    ['Which country has the most copper?',
      `Chile holds the biggest deposits by far: the five largest on this map are all in Chile, led by ${t[0].n} with about ${cuLabel(t[0].cu)} of copper. By number of deposits, ${c1[0]} (${c1[1]}), ${c2[0]} (${c2[1]}) and ${c3[0]} (${c3[1]}) have the most on the map.`],
    ['What is the biggest copper deposit in the world?',
      `On this map it is ${t[0].n} in ${t[0].l0}, with about ${cuLabel(t[0].cu)} of copper in the rock. Next come ${t[1].n} (${cuLabel(t[1].cu)}), ${t[2].n} (${cuLabel(t[2].cu)}), ${t[3].n} (${cuLabel(t[3].cu)}) and ${t[4].n} (${cuLabel(t[4].cu)}).`],
    ['What is a porphyry copper deposit?',
      'A porphyry deposit forms when hot, metal-rich fluids rise from magma a few kilometres under a volcano and leave copper minerals spread through a huge volume of rock. The copper is low grade, often under 1%, but there is so much rock that these are the world\'s biggest copper sources.'],
    ['Why do porphyry deposits form in lines?',
      `They form above subduction zones, where one tectonic plate sinks under another and melts. That is why they line the Andes, the western United States and Canada, and the islands of Southeast Asia. ${fmt(st.arc)} of the porphyry deposits on this map formed in volcanic arcs like these.`],
    ['What is copper used for?',
      'Copper carries electricity better than any other affordable metal, so it is used in wires, motors, power lines, phones and computers. Electric cars, wind turbines and solar farms need even more of it, which is why companies keep looking for new deposits.'],
    downloadFaq(parts),
  ];
  const GLOSSARY = [
    ['Copper', 'A reddish metal that carries electricity and heat very well.'],
    ['Ore', 'Rock with enough metal in it to be worth mining.'],
    ['Deposit', 'A large body of ore in one place. Some are mined; many are still being explored.'],
    ['Grade', 'How much metal is in the rock, for example 0.5% copper.'],
    ['Porphyry deposit', 'A huge, low-grade copper deposit formed above magma under an ancient volcano.'],
    ['Sediment-hosted deposit', 'Copper laid down in layers of old sea or lake sediments, like Africa\'s Copperbelt.'],
    ['Magma', 'Melted rock under the ground.'],
    ['Subduction zone', 'Where one tectonic plate slides under another, making volcanoes and porphyry deposits.'],
    ['Molybdenum', 'A metal often found with copper in porphyry deposits, used to make strong steel.'],
  ];
  const SOURCES = [
    ['Magnin, Graham, Huston and Eglington (2025), Global database of porphyry copper deposits and prospects, USGS data release, doi:10.5066/P14CCESQ (CC0)', 'https://www.sciencebase.gov/catalog/item/67210ae5d34ed0f827eaa791'],
    ['USGS Sediment-hosted copper deposits of the world (Open-File Report 03-107)', 'https://mrdata.usgs.gov/sedcu/'],
    ['Natural Earth (country borders)', 'https://www.naturalearthdata.com/'],
  ];
  // Quiz: every answer is computed from the deposits above. put() places the right answer
  // at a fixed slot so the order is stable between builds.
  const put = (right, wrong, slot) => { const o = [...wrong]; o.splice(slot, 0, right); return { options: o, answer: slot }; };
  const topSed = t.find((i) => i.k === 'sed');
  const chileIn5 = t.slice(0, 5).filter((i) => i.l0 === 'Chile').length;
  const porPct = Math.round((st.por / st.total) * 100);
  const QUIZ = [
    { q: 'Which is the biggest copper deposit on the map?', ...put(t[0].n, [t[1 + 4].n.split('(')[0].trim(), t[7].n, t[1].n], 2),
      why: `${t[0].n} in ${t[0].l0}, with about ${cuLabel(t[0].cu)} of copper in the rock. Next are ${t[1].n} (${cuLabel(t[1].cu)}) and ${t[2].n} (${cuLabel(t[2].cu)}).` },
    { q: 'Which country has the most copper deposits on the map?', ...put(c1[0], [c2[0], c3[0], t[0].l0], 3),
      why: `${c1[0]} has ${fmt(c1[1])}, then ${c2[0]} (${fmt(c2[1])}) and ${c3[0]} (${fmt(c3[1])}). Chile has the biggest deposits, not the most.` },
    { q: 'About what share of the deposits are porphyry deposits?', ...put(`About ${porPct}%`, ['About 10%', 'About 25%', 'About 50%'], 1),
      why: `${fmt(st.por)} of ${fmt(st.total)} are porphyry (about ${porPct}%). The other ${fmt(st.sed)} are sediment-hosted. The biggest sediment-hosted one is ${topSed.n} in ${topSed.l0} (${cuLabel(topSed.cu)}).` },
    { q: 'How many deposits hold 10 million tonnes of copper or more?', ...put(String(st.giants), [String(Math.round(st.giants / 5)), String(st.giants * 10), String(st.giants * 4)], 0),
      why: `${st.giants} of ${fmt(st.known)} deposits with a known size are giants. ${fmt(st.big)} hold at least 1 million tonnes.` },
    { q: 'How many of the five biggest copper deposits are in Chile?', ...put(String(chileIn5), ['1', '2', '3'].filter((x) => x !== String(chileIn5)).concat(chileIn5 === 4 ? [] : ['4']).slice(0, 3), 3),
      why: `${chileIn5 === 5 ? 'All five' : chileIn5}: ${t.slice(0, 5).map((i) => `${i.n.split('-')[0]} (${i.l0})`).join(', ')}.` },
  ];
  const config = {
    data: 'copper.json', world: [[-50, -165], [75, 175]],
    levels: [{ key: 'l0', label: 'Country', all: 'World' }],
    classes: CLASSES, unit: { one: 'deposit', many: 'deposits' }, listFrom: 1,
    listPrompt: 'Pick a country to list its deposits, biggest first', listSort: 'v',
    filter: { label: 'Show', key: 'v', options: [{ label: 'All deposits', min: 0 }, { label: '1 Mt of copper or more', min: 1 }, { label: 'Giants: 10 Mt or more', min: 10 }] },
    radius: { key: 'sz', from: 0, per: 0.8, min: 2.5 },
    tour: { label: 'Tour the 10 biggest', ms: 3800, zoom: 5 },
    sourceLabel: 'USGS dataset', credit: 'Deposits: USGS (Magnin et al. 2025; OFR 03-107) · Borders: Natural Earth',
  };
  const cards = [
    { c: '#C2581C', h: 'Under ancient volcanoes', n: st.por, p: 'Porphyry deposits formed above magma chambers under volcanoes. They are low grade but enormous, and they supply most of the world\'s copper.' },
    { c: '#0E7C74', h: 'In old sea beds', n: st.sed, p: 'Sediment-hosted deposits formed in layers of ancient sea and lake sediments. Africa\'s Copperbelt and Poland\'s Lubin are the famous ones.' },
    { c: '#9C6B3C', h: 'Lined up along plate edges', n: st.arc, p: 'Most porphyries formed where one plate sinks under another, so they line up in long belts like the Andes.' },
    { c: '#E8590C', h: 'Giants are rare', n: st.giants, p: `Only ${st.giants} deposits on the map hold 10 million tonnes of copper or more. The five biggest are all in Chile.` },
  ];
  const body = `<div class="wrap">
  <header class="hero">
    <p class="kicker">World map · Copper</p>
    <h1>Where the World's Copper Comes From</h1>
    <p class="lede">${fmt(st.total)} copper deposits in ${st.countryCount} countries, from Chile's giant open pits to Africa's Copperbelt. Bigger circles hold more copper.</p>
    <figure class="map"><picture>
      <source type="image/webp" srcset="${SLUG}-map-1200.webp 1200w, ${SLUG}-map.webp 2400w" sizes="(max-width: 1240px) 100vw, 1200px">
      <img src="${SLUG}-map.png" width="2400" height="1350" fetchpriority="high" decoding="async" alt="World map of ${fmt(st.total)} copper deposits: ${fmt(st.por)} porphyry deposits in orange and ${fmt(st.sed)} sediment-hosted deposits in teal, sized by the copper they hold. The biggest cluster along the Andes in Chile.">
    </picture></figure>
    <div class="fig-actions"><a class="btn btn-primary" href="#explore" data-tour>▶ Tour the 10 biggest deposits</a><a class="btn btn-ghost" href="#explore">Explore by country</a><a class="btn btn-ghost" href="#quiz">Take the quiz</a><a class="btn btn-ghost" href="#download">Download the map</a></div>
  </header>
</div>
<section class="intro"><div class="wrap narrow">
  <p>Copper is in almost everything that uses electricity. It comes from rock dug out of the ground, and the best rock is found in a few kinds of places. This map shows every copper deposit in two big USGS databases, sized by how much copper each one holds.</p>
</div></section>
<section><div class="wrap">
  <h2>How copper deposits form</h2>
  <div class="cards">
    ${cards.map((c) => `<article class="card" style="--c:${c.c}"><span class="swatch"></span><h3>${esc(c.h)}</h3><p>${esc(c.p)}</p><p class="num"><b>${fmt(c.n)}</b>deposits on the map</p></article>`).join('\n    ')}
  </div>
</div></section>
<section><div class="wrap">
  <h2>Key numbers</h2>
  <div class="numbers">
    <div class="num-card hl"><b>${fmt(st.total)}</b><span>copper deposits on the map</span></div>
    <div class="num-card hl"><b>${st.countryCount}</b><span>countries</span></div>
    <div class="num-card"><b>${fmt(st.por)}</b><span>porphyry deposits</span></div>
    <div class="num-card"><b>${fmt(st.sed)}</b><span>sediment-hosted deposits</span></div>
    <div class="num-card"><b>${st.giants}</b><span>giants with 10 Mt of copper or more</span></div>
    <div class="num-card"><b>${cuLabel(t[0].cu)}</b><span>biggest: ${esc(t[0].n.split('-')[0])}, ${esc(t[0].l0)}</span></div>
    <div class="num-card"><b>${fmt(st.countries[0][1])}</b><span>deposits in ${esc(st.countries[0][0])}, the most of any country</span></div>
    <div class="num-card"><b>${fmt(Math.round(st.oldest))}</b><span>million years old: the oldest on the map</span></div>
  </div>
</div></section>
${explorerHtml(config, 'Take the tour of the 10 biggest deposits, or pick a country to list its deposits, biggest first. Tap a circle for its size, grade and age.')}
<section><div class="wrap">
  <aside class="fact" aria-label="Headline fact">
    <p class="k">The headline fact</p>
    <p>${st.chileTop5 ? 'The five biggest copper deposits on Earth are all in one country: Chile.' : `The biggest copper deposit is ${esc(t[0].n)}.`}</p>
    <small>${esc(t.slice(0, 5).map((i) => `${i.n} (${cuLabel(i.cu)})`).join(' · '))}</small>
  </aside>
</div></section>
${quizHtml(QUIZ, { title: 'Copper quiz: test yourself', intro: 'Five questions, all answered by the map. Tap an answer to see if you are right.' })}
${downloadsHtml(parts, OUT)}
${faqHtml(FAQ)}
${glossaryHtml(GLOSSARY)}
${sourcesHtml(SOURCES)}`;
  const schema = seriesSchema({ slug: SLUG, title, description, faq: FAQ, about: ['Copper', 'Copper deposits', 'Porphyry copper', 'Mining geology'], published: PUBLISHED, crumb: 'Copper deposit map', images: downloadSchema(parts, OUT) });
  const extraCss = DOWNLOAD_CSS + QUIZ_CSS;
  return { html: pageShell({ slug: SLUG, title, description, accent: ACCENT, ogAlt: 'World map of every major copper deposit, sized by copper content', schema, body, extraCss, published: 'December 2026' }), FAQ };
}

async function main() {
  const d = load();
  const st = stats(d);
  if (st.total !== 3179) throw new Error(`Expected 3,179 deposits, got ${st.total}`);
  copyMapAssets(OUT);
  const items = d.items.map(({ setting, age, cu, ...i }) => ({ ...i, v: Math.round(i.v * 100) / 100, sz: Math.round(i.sz * 10) / 10, la: Math.round(i.la * 1e3) / 1e3, lo: Math.round(i.lo * 1e3) / 1e3 }));
  fs.writeFileSync(path.join(OUT, 'copper.json'), JSON.stringify({ generated: PUBLISHED, items }));
  const parts = mapParts(d.items, st);
  if (process.argv.includes('--variants')) await renderVariants(parts, OUT);
  fs.writeFileSync(path.join(OUT, 'index.html'), pageHtml(st, parts).html);
  if (process.argv.includes('--render')) {
    const png = path.join(OUT, `${SLUG}-map.png`);
    await renderPng(heroHtml(d.items, st), png, W, H);
    console.log('wrote', png);
  }
  console.log(`copper: ${st.total} (${st.por} porphyry, ${st.sed} sediment), ${st.giants} giants, top ${st.top[0].n} ${st.top[0].cu.toFixed(1)} Mt, chileTop5 ${st.chileTop5}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
export { pageHtml };
