#!/usr/bin/env node
// Render the static map for /nuclear-fuel-cycle/ (2400x1350, the page hero and the
// share image) from the same data as the interactive map.
//
//   node scripts/viral/nuclear/build.mjs && node scripts/viral/nuclear/render.mjs
//
// Atlas grammar (refs 01-01, 01-03, 01-06, 01-08): pale base, one title card on
// negative space, small status markers, a plain legend card, plain N triangle,
// geography as light spaced caps and italic water names. Palette from the page
// brief: navy text, amber accent, pale blue ocean, white land, one colour per stage.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { geoNaturalEarth1, geoPath, geoGraticule10 } from 'd3-geo';
import { chromium } from 'playwright';
import { buildSites, stats, worldGeo } from './build.mjs';
import { STAGES, ICON_PATHS } from './icons.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = path.join(ROOT, 'public', 'nuclear-fuel-cycle');
const W = 2400, H = 1350;
const NAVY = '#0F2040', AMBER = '#D97706', OCEAN = '#DBE6EE', LAND = '#FFFFFF', BORDER = '#C3D1DC';

const fmt = (n) => n.toLocaleString('en');
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const R = 12;
const color = Object.fromEntries(STAGES.map((s) => [s.k, s.color]));
const icon = (k, x, y, r) => {
  const sc = (r * 1.62) / 24;
  return `<g transform="translate(${(x - 12 * sc).toFixed(1)} ${(y - 12 * sc).toFixed(1)}) scale(${sc.toFixed(3)})" fill="${color[k]}" color="${color[k]}">${ICON_PATHS[k]}</g>`;
};
const disc = (k, size) => `<svg width="${size}" height="${size}" viewBox="-14 -14 28 28"><circle r="${R}" fill="#fff" stroke="${color[k]}" stroke-width="2.6"/>${icon(k, 0, 0, R)}</svg>`;

// The map itself (graticule, land, geography labels, stage markers), shared by the hero
// and the download versions.
function drawMap(proj, world, b, { pacific = [165, 14], africa = [18, 14] } = {}) {
  const gp = geoPath(proj);
  const land = world.features.map((f) => `<path d="${gp(f)}"/>`).join('');
  const grat = gp(geoGraticule10());

  // Markers: reactors (most) first, then midstream, waste, mines; within each, north to south
  // so southern discs overlap the ones above them.
  const order = { r: 0, e: 1, w: 2, m: 3 };
  const pts = b.sites.map((s) => ({ s, p: proj([s.lo, s.la]) })).filter((x) => x.p)
    .sort((a, c) => order[a.s.k] - order[c.s.k] || a.p[1] - c.p[1]);
  const markers = pts.map(({ s, p: [x, y] }) => `<g><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${R}" fill="#fff" stroke="${color[s.k]}" stroke-width="2.6"/>${icon(s.k, x, y, R)}</g>`).join('');

  // Geography labels (tier 3): continents in spaced caps, oceans in italics.
  const geoLabel = (name, lon, lat, cls) => { const [x, y] = proj([lon, lat]); return `<text class="${cls}" x="${x.toFixed(0)}" y="${y.toFixed(0)}">${esc(name)}</text>`; };
  const geoLabels = [
    geoLabel('NORTH AMERICA', -96, 71, 'cont'), geoLabel('SOUTH AMERICA', -60, -8, 'cont'), geoLabel('EUROPE', 8, 66, 'cont'),
    geoLabel('AFRICA', africa[0], africa[1], 'cont'), geoLabel('ASIA', 100, 62, 'cont'), geoLabel('AUSTRALIA', 128, -20, 'cont'),
    geoLabel('Atlantic Ocean', -40, 28, 'sea'), geoLabel('Indian Ocean', 78, -26, 'sea'),
    geoLabel('Arctic Ocean', -20, 80, 'sea'), geoLabel('Pacific Ocean', pacific[0], pacific[1], 'sea'), geoLabel('Pacific Ocean', -105, -22, 'sea'),
  ].join('');
  return `<path class="grat" d="${grat}"/>
<g class="land">${land}</g>
${geoLabels}
${markers}`;
}

const CREDIT = 'Sources: IAEA PRIS, World Nuclear Association, USGS, US EIA, CNSC, national waste agencies, Wikidata, Natural Earth';

// Everything the download versions need (scripts/viral/variants.mjs).
export function mapParts() {
  const b = buildSites();
  const st = stats(b);
  const world = worldGeo();
  const proj = geoNaturalEarth1().fitWidth(2060, world);
  const [, yNorth] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx, ty - yNorth + 30]);
  const h = Math.ceil(geoPath(proj).bounds(world)[1][1]) + 16;
  return {
    slug: 'nuclear-fuel-cycle', key: 'world-nuclear-fuel-cycle-map', subject: 'nuclear fuel cycle world map', accent: AMBER,
    title: 'The Nuclear Fuel Cycle', sub: 'Every uranium mine, reactor, enrichment plant and waste site on one map',
    map: { markup: drawMap(proj, world, b, { pacific: [150, 12], africa: [20, 6] }), w: 2060, h },
    mapCss: `.land path{fill:var(--land);stroke:var(--land-line);stroke-width:1.1;stroke-linejoin:round}
.grat{fill:none;stroke:var(--grat);stroke-width:1}
.cont{font:600 22px Inter;letter-spacing:.32em;fill:var(--ink);fill-opacity:.65;text-anchor:middle}
.sea{font:italic 400 24px Inter;fill:var(--ink);fill-opacity:.75;text-anchor:middle;letter-spacing:.04em}`,
    legend: STAGES.map((s) => ({ icon: disc(s.k, 34), label: s.label })),
    credit: CREDIT,
  };
}

export function renderSvg() {
  const b = buildSites();
  const st = stats(b);
  const world = worldGeo();
  // The world without Antarctica, 2100 px wide, shifted right so the Pacific at the left
  // edge is a data-free column for the title, the headline fact and the legend (a top-left
  // card over the full-width map would hide about 80 North American sites).
  const MAP_W = 2100, OFF_X = 290, TOP = 130;
  const proj = geoNaturalEarth1().fitWidth(MAP_W, world);
  const [, yNorth] = proj([0, 84]);
  const [tx, ty] = proj.translate();
  proj.translate([tx + OFF_X, ty - yNorth + TOP]);
  const mapMarkup = drawMap(proj, world, b);

  // Scale at the equator for this projection.
  const [ex0] = proj([0, 0]); const [ex1] = proj([2000 / 111.32, 0]);
  const scalePx = ex1 - ex0;

  const legendRows = [
    ['m', 'Uranium mines', st.m], ['e', 'Enrichment, conversion and mills', st.e], ['r', 'Nuclear reactors', st.r], ['w', 'Waste sites', st.w],
  ];


  return `<!doctype html><html><head><meta charset="utf-8">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:ital,wght@0,400;0,500;0,600;0,700;0,800;1,400&display=swap" rel="stylesheet">
<style>
*{box-sizing:border-box;margin:0;padding:0}
html,body{width:${W}px;height:${H}px;overflow:hidden;background:${OCEAN};font-family:Inter,system-ui,sans-serif;color:${NAVY}}
.map{position:absolute;inset:0}
.land path{fill:${LAND};stroke:${BORDER};stroke-width:1.1;stroke-linejoin:round}
.grat{fill:none;stroke:#fff;stroke-opacity:.55;stroke-width:1}
.cont{font:600 22px Inter;letter-spacing:.32em;fill:#9AABB9;text-anchor:middle}
.sea{font:italic 400 24px Inter;fill:#7F97AA;text-anchor:middle;letter-spacing:.04em}
.card{position:absolute;background:#fff;border-radius:16px;box-shadow:0 6px 24px rgba(15,32,64,.13),0 1px 3px rgba(15,32,64,.08)}
.title{left:44px;top:44px;padding:28px 32px 26px;width:590px;border-top:7px solid ${AMBER}}
.kick{font:700 17px Inter;letter-spacing:.24em;color:${AMBER};text-transform:uppercase;margin-bottom:12px}
h1{font:800 58px/1.04 Inter;letter-spacing:-.02em;margin-bottom:16px}
.sub{font:500 25px/1.35 Inter;color:#33415C;margin-bottom:20px}
.stats{display:flex;gap:10px;flex-wrap:wrap}
.stats{gap:8px;flex-wrap:nowrap}.stats span{font:700 18px Inter;background:#F4F6FA;border-radius:999px;padding:6px 11px;white-space:nowrap}
.stats b{color:${AMBER}}
.legend{left:44px;bottom:64px;padding:22px 28px 16px;width:590px}
.lh{font:700 16px Inter;letter-spacing:.24em;color:#5B6B85;text-transform:uppercase;margin-bottom:14px}
.row{display:flex;align-items:center;gap:16px;font:600 24px Inter;padding:7px 0}
.row .n{margin-left:auto;font-weight:800;font-variant-numeric:tabular-nums}
.head{left:44px;top:470px;width:590px;padding:24px 28px 24px 30px;border-left:7px solid ${AMBER}}
.head .k{font:700 16px Inter;letter-spacing:.24em;color:${AMBER};text-transform:uppercase;margin-bottom:10px}
.head p{font:700 27px/1.3 Inter;margin-bottom:10px}
.head small{display:block;font:500 20px/1.4 Inter;color:#4A5873}
.brand{left:50%;transform:translateX(-50%);bottom:40px;background:${NAVY};color:#fff;border-radius:999px;padding:14px 30px;display:flex;align-items:center;gap:14px;font:700 21px Inter;letter-spacing:.08em}
.brand i{width:12px;height:12px;background:${AMBER};border-radius:2px;display:inline-block}
.brand span{font-weight:500;letter-spacing:.02em;opacity:.85}
.scale{right:44px;bottom:64px;padding:18px 24px 16px;display:flex;align-items:center;gap:22px}
.sb{display:flex;flex-direction:column;gap:6px}
.bar{display:flex;height:9px;width:${Math.round(scalePx)}px;border:1.5px solid ${NAVY}}
.bar i{flex:1}.bar i:nth-child(odd){background:${NAVY}}
.lbl{display:flex;justify-content:space-between;width:${Math.round(scalePx) + 40}px;margin-left:-20px;font:600 16px Inter;text-align:center}
.lbl span{width:40px;white-space:nowrap}.lbl span:last-child{width:auto;margin-right:-30px}
.datum{font:500 14px Inter;color:#5B6B85}
.north{display:flex;flex-direction:column;align-items:center;font:800 18px Inter}
.src{position:absolute;left:44px;right:44px;bottom:12px;font:500 14px Inter;color:#7D8AA0;text-align:center}
</style></head><body>
<svg class="map" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">
${mapMarkup}
</svg>
<div class="card title">
  <div class="kick">Explorationmaps · World map</div>
  <h1>The Nuclear Fuel Cycle</h1>
  <p class="sub">Every uranium mine, reactor, enrichment plant and waste site on one map</p>
  <div class="stats"><span><b>${fmt(st.total)}</b> sites</span><span><b>${st.operating}</b> operating</span><span><b>${st.opReactors}</b> reactors</span><span><b>${st.opMines}</b> mines</span></div>
</div>
<div class="card legend">
  <div class="lh">Four steps · sites</div>
  ${legendRows.map(([k, l, n]) => `<div class="row">${disc(k, 40)}<span>${esc(l)}</span><span class="n">${n}</span></div>`).join('')}
</div>
<div class="card head">
  <div class="k">Did you know?</div>
  <p>No country is burying spent nuclear fuel deep underground yet.</p>
  <small>Finland's Onkalo got the world's first operating licence on 22 Oct 2026. Disposal has not started.</small>
</div>
<div class="card brand"><i></i>EXPLORATIONMAPS<span>explorationmaps.com</span></div>
<div class="card scale">
  <div class="sb"><div class="bar"><i></i><i></i><i></i><i></i></div><div class="lbl"><span>0</span><span>1,000</span><span>2,000 km</span></div><div class="datum">At the equator · WGS 84</div></div>
  <div class="north"><svg width="30" height="40" viewBox="0 0 30 40"><path d="M15 2 27 38 15 30 3 38Z" fill="${NAVY}"/></svg>N</div>
</div>
<div class="src">${CREDIT}</div>
</body></html>`;
}

async function main() {
  const html = renderSvg();
  const tmp = path.join(OUT, '_render.html');
  fs.writeFileSync(tmp, html);
  // The project's Playwright can be newer than the browser in the image; fall back to the image's Chromium.
  const exe = [process.env.PLAYWRIGHT_CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome'].find((p) => p && fs.existsSync(p) && fs.statSync(p).isFile());
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  try {
    const page = await browser.newPage({ viewport: { width: W, height: H }, deviceScaleFactor: 1 });
    await page.goto(`file://${tmp}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    const png = path.join(OUT, 'nuclear-fuel-cycle-map.png');
    await page.screenshot({ path: png, clip: { x: 0, y: 0, width: W, height: H } });
    console.log('wrote', png);
  } finally {
    await browser.close();
    fs.rmSync(tmp, { force: true });
  }
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
