// World map series (/earthquakes/, /volcanoes/, /copper-deposits/): numbers come from the
// data files, each page has the SEO structure the series uses, its FAQ markup copies the
// visible FAQ, its download versions and quiz are there, and it links to no missing page.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as eq from '../scripts/viral/earthquakes/build.mjs';
import * as vol from '../scripts/viral/volcanoes/build.mjs';
import * as cu from '../scripts/viral/copper/build.mjs';
import * as rf from '../scripts/viral/ring-of-fire/build.mjs';
import { SERIES } from '../scripts/viral/lib.mjs';
import { downloads } from '../scripts/viral/variants.mjs';

const ROOT = process.cwd();
const page = (slug) => fs.readFileSync(path.join(ROOT, 'public', slug, 'index.html'), 'utf8');
const unesc = (t) => t.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

function checkPage(slug, { title, key, faqLen = 7, quiz = true }) {
  const html = page(slug);
  expect(html).toContain(`<title>${title}</title>`);
  expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  const desc = html.match(/<meta name="description" content="([^"]+)"/)[1];
  expect(desc.length).toBeLessThan(160);
  expect(html).toContain(`<link rel="canonical" href="https://www.explorationmaps.com/${slug}/">`);
  // FAQ markup is a word-for-word copy of the visible FAQ.
  const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
  expect(ld['@graph'].map((n) => n['@type'])).toEqual(expect.arrayContaining(['Article', 'FAQPage', 'BreadcrumbList']));
  const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity;
  const sec = html.slice(html.indexOf('<section class="faq">'), html.indexOf('</section>', html.indexOf('<section class="faq">')));
  const visible = [...sec.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)].map((m) => [unesc(m[1]), unesc(m[2])]);
  expect(faq).toHaveLength(faqLen);
  expect(faq.at(-1).name).toMatch(/^Can I download or print this/);
  expect(faq.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(visible);
  // Hero image first, the interactive map lazy.
  expect(html).toMatch(/<img [^>]*fetchpriority="high"[^>]*alt="World map of/);
  expect(html).toContain('<script type="module" src="explorer.js"></script>');
  expect(html).not.toMatch(/<script[^>]+src="[^"]*leaflet/);
  for (const f of ['explorer.js', 'leaflet.js', 'countries-110m.json', `${slug}-map.webp`, `${slug}-map-1200.webp`, `${slug}-og.jpg`, `${slug}-map.png`]) {
    expect(fs.existsSync(path.join(ROOT, 'public', slug, f)), f).toBe(true);
  }
  const links = [...html.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1].split('?')[0]).filter((l) => l !== '/');
  for (const l of links) expect(fs.existsSync(path.join(ROOT, 'public', l, l.endsWith('/') ? 'index.html' : '')), l).toBe(true);
  expect(fs.readFileSync(path.join(ROOT, 'public', 'sitemap.xml'), 'utf8')).toContain(`/${slug}/`);
  // Download versions: every file is there, small enough to serve, linked and marked up.
  for (const d of downloads({ slug, key })) {
    for (const f of [d.thumb, ...d.files.map((x) => x.href)]) {
      const p = path.join(ROOT, 'public', slug, f);
      expect(fs.existsSync(p), f).toBe(true);
      expect(fs.statSync(p).size, f).toBeLessThan(2900 * 1024);
      expect(html).toContain(`"${f}"`);
    }
  }
  const imgs = ld['@graph'].filter((n) => n['@type'] === 'ImageObject');
  expect(imgs.length).toBe(4); // the PDF is the printable PNG on A4
  for (const i of imgs) expect(i).toMatchObject({ creditText: 'Exploration Maps', license: `https://www.explorationmaps.com/${slug}/#download` });
  // Quiz: five questions, four options, the marked answer is one of them, readable without JS.
  if (!quiz) return html;
  const qs = [...html.matchAll(/<div class="qz-q" data-answer="(\d)">([\s\S]*?)<\/div>\s*<p class="qz-why" hidden>/g)];
  expect(qs).toHaveLength(5);
  for (const [, a, body] of qs) {
    const opts = body.match(/<button type="button" data-i="\d">/g) || [];
    expect(opts).toHaveLength(4);
    expect(Number(a)).toBeLessThan(4);
  }
  return html;
}

describe('/earthquakes/', () => {
  const d = eq.load();
  const st = eq.stats(d);

  it('counts the USGS catalogue as the data says', () => {
    expect(st).toMatchObject({ total: 14494, m7: 1621, m8: 100, m9: 5 });
    expect(st.biggest[0].v).toBe(9.5);
    expect(st.biggest[0].time.slice(0, 4)).toBe('1960');
  });

  it('places every quake in a country or the open ocean', () => {
    for (const i of d.items) expect(i.l0, i.n).toBeTruthy();
    expect(d.items.filter((i) => i.l0 === 'Chile').length).toBeGreaterThan(400);
  });

  it('ships every quake and the plate boundaries it credits', () => {
    const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'earthquakes', 'earthquakes.json'), 'utf8')).items;
    expect(shipped).toHaveLength(14494);
    const html = checkPage('earthquakes', { title: 'Every Big Earthquake Since 1900: World Earthquake Map', key: 'world-earthquake-map' });
    expect(html).toContain('Plate boundaries GeoJSON by Hugo Ahlenius, Nordpil (ODC-By 1.0)');
    expect(html).toContain(`<b>${st.m8}</b>`);
  });
});

describe('/earthquakes/ data notes and table', () => {
  const d = eq.load();
  const st = eq.stats(d);
  const html = page('earthquakes');
  const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'earthquakes', 'earthquakes.json'), 'utf8')).items;

  it('states the catalogue, threshold and range, with the cutoff read from the data', () => {
    expect(st.first).toBe('1900-01-05');
    expect(st.last).toBe('2026-11-30');
    expect(html).toContain('<p class="note">USGS ComCat catalogue, M6+, 1900 to 30 Nov 2026.</p>');
  });

  it('marks offshore and open-ocean epicentres approximate, and says so once', () => {
    expect(st.approx).toBe(shipped.filter((i) => i.ap).length);
    expect(shipped.some((i) => i.l0 === 'Open ocean' && i.ap)).toBe(true);
    expect(shipped.filter((i) => i.l0 === 'Open ocean').every((i) => i.ap)).toBe(true);
    expect(html.match(/Offshore locations are approximate/g)).toHaveLength(1);
    expect(fs.readFileSync(path.join(ROOT, 'public', 'earthquakes', 'explorer.js'), 'utf8')).toContain('approx.');
  });

  it('shows the true total when the list stops at 400', () => {
    const js = fs.readFileSync(path.join(ROOT, 'public', 'earthquakes', 'explorer.js'), 'utf8');
    expect(js).toContain('Showing ${rows.length.toLocaleString');
    expect(shipped.filter((i) => i.l0 === 'Chile').length).toBeGreaterThan(400);
  });

  it('lists the 20 largest earthquakes from the data, with a USGS link for each', () => {
    const tbl = html.slice(html.indexOf('<section id="largest">'));
    const rows = tbl.slice(0, tbl.indexOf('</tbody>')).match(/<tr><td>\d+<\/td>.*?<\/tr>/g);
    expect(rows).toHaveLength(20);
    expect(st.largest.map((i) => i.v)).toEqual([...st.largest.map((i) => i.v)].sort((a, b) => b - a));
    expect(st.largest[0].v).toBe(9.5);
    expect(st.largest[19].v).toBeGreaterThanOrEqual(d.items.filter((i) => !st.largest.includes(i)).reduce((m, i) => Math.max(m, i.v), 0));
    for (const [i, r] of rows.entries()) {
      expect(r).toContain(st.largest[i].time.slice(0, 10));
      expect(r).toContain(`<b>${st.largest[i].v.toFixed(1)}</b>`);
      expect(r).toContain(`href="${st.largest[i].usgs}"`);
    }
    expect(html).toContain('<th class="r dep">Depth</th>');
  });

  it('keeps the jump-link ids', () => {
    for (const id of ['explore', 'download', 'quiz', 'largest']) expect(html).toContain(`id="${id}"`);
  });
});

describe('/volcanoes/', () => {
  const d = vol.load();
  const st = vol.stats(d);

  it('counts the Smithsonian Holocene list as the data says', () => {
    expect(st).toMatchObject({ total: 1209, hot: 33, hotShare: 37, since2000: 234, since1900: 439, unk: 360 });
    // Periods are exclusive and complete (no known date is its own class); most active overlaps them.
    expect(st.y2k + st.c20 + st.old + st.unk).toBe(st.total);
    expect(st.since1900).toBe(st.y2k + st.c20);
  });

  it('loads continuing-eruption pins live, and makes no dated or "erupting now" claim', () => {
    const html = checkPage('volcanoes', { title: "Every Volcano on Earth: Map of the World's Active Volcanoes", key: 'world-volcano-map' });
    // Erupting-now pins come from live.json (refreshed weekly) at view time, never baked into the HTML.
    expect(html.replace(/<script[\s\S]*?<\/script>/g, '')).not.toMatch(/class="live-pin"/);
    expect(html).toContain('<script src="live.js" defer></script>');
    expect(fs.readFileSync(path.join(ROOT, 'public', 'volcanoes', 'live.js'), 'utf8')).toContain("fetch('live.json')");
    expect(html).toMatch(/class="live-layer" aria-hidden="true" data-proj='\{"k":/);
    // Static text only: the live line is written by the script from the API's own dates.
    expect(html.replace(/<script[\s\S]*?<\/script>/g, '')).not.toMatch(/erupting now|right now|November 2026/i);
    expect(html).toContain('prefers-reduced-motion');
    expect(html).toContain('Continuing eruptions reported by Smithsonian GVP');
    expect(html).toContain('No known eruption date');
    expect(html).toContain('data-filter');
  });

  it('matches every continuing eruption to the catalog by Smithsonian number', () => {
    const live = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'volcanoes', 'live.json'), 'utf8'));
    const ids = new Set(d.items.map((i) => i.id));
    expect(live.volcanoes.filter((v) => !ids.has(v.id))).toEqual([]);
  });
});

describe('/copper-deposits/', () => {
  const d = cu.load();
  const st = cu.stats(d);

  it('counts the USGS deposit databases as the data says', () => {
    expect(st).toMatchObject({ total: 3179, por: 2394, sed: 785, giants: 54, chileTop5: true });
    expect(st.top[0].n).toBe('Los Bronces-Rio Blanco');
    expect(d.items.filter((i) => i.rank).map((i) => i.rank).sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
  });

  it('builds the page with its tour and sources', () => {
    const html = checkPage('copper-deposits', { title: "Where the World's Copper Comes From: Map of Every Major Copper Deposit", key: 'world-copper-deposits-map' });
    expect(html).toContain('data-tour');
    expect(html).toContain('doi:10.5066/P14CCESQ');
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'copper-deposits', 'copper.json'), 'utf8')).items).toHaveLength(3179);
  });
});

describe('/copper-deposits/ layout', () => {
  const html = fs.readFileSync(path.join(ROOT, 'public', 'copper-deposits', 'index.html'), 'utf8');
  const items = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'copper-deposits', 'copper.json'), 'utf8')).items;

  it('marks the records without a size estimate', () => {
    expect(items.filter((i) => i.cu != null)).toHaveLength(993);
    expect(items.filter((i) => i.cu == null)).toHaveLength(3179 - 993);
    expect(html).toContain('Size not reported');
    expect(html).toContain('with published estimates');
  });

  it('puts the tour above the image and the jump row below it, keeping the jump-link ids', () => {
    const at = (s) => html.indexOf(s);
    expect(at('Tour the largest mapped deposits')).toBeLessThan(at('<figure class="map">'));
    expect(at('<figure class="map">')).toBeLessThan(at('class="map-key"'));
    expect(at('class="map-key"')).toBeLessThan(at('View full-size map'));
    expect(at('View full-size map')).toBeLessThan(at('class="jump"'));
    for (const id of ['explore', 'download', 'quiz', 'related', 'largest']) expect(html).toContain(`id="${id}"`);
  });

  it('has a crawlable table of the largest deposits with grade, tonnage and contained copper', () => {
    const rows = html.match(/<tbody>[\s\S]*?<\/tbody>/)[0].match(/<tr>/g);
    expect(rows).toHaveLength(25);
    expect(html).toContain('Contained Cu, Mt');
    expect(html).toContain('Los Bronces-Rio Blanco');
  });

  it('has presets, tour controls, copy buttons and a BC claims link to a page that exists', () => {
    for (const id of ['chile', 'copperbelt', 'bc']) expect(html).toContain(`data-preset="${id}"`);
    for (const a of ['data-tour-prev', 'data-tour-pause', 'data-tour-next', 'data-reset', 'data-copy-view', 'Copy map link', 'Copy attribution']) expect(html).toContain(a);
    expect(html).toContain('href="/bc-mineral-claims-map/"');
    expect(fs.existsSync(path.join(ROOT, 'public', 'bc-mineral-claims-map', 'index.html'))).toBe(true);
  });

  it('sends the explorer events the tracking endpoint allows', () => {
    const track = fs.readFileSync(path.join(ROOT, 'api', 'track.js'), 'utf8');
    const js = fs.readFileSync(path.join(ROOT, 'public', 'copper-deposits', 'explorer.js'), 'utf8');
    for (const e of ['explorer_open', 'first_map_interaction', 'map_download', 'related_map_click', 'bc_claims_cta_click']) {
      expect(track).toContain(`'${e}'`);
      expect(js).toContain(e);
    }
  });
});

describe('/ring-of-fire/', () => {
  const d = rf.load();
  const st = rf.stats(d);
  const html = checkPage('ring-of-fire', { title: 'Ring of Fire Map: Earthquakes and Volcanoes', key: 'pacific-ring-of-fire-map', faqLen: 5, quiz: false });
  const dir = path.join(ROOT, 'public', 'ring-of-fire');

  it('reuses the earthquake and volcano data and computes the rim shares from it', () => {
    expect(st).toMatchObject({ quakes: 1621, volcanoes: 1209, m9: 5, m9Rim: 5 });
    expect(st.quakesPct).toBe(Math.round((st.quakesRim / 1621) * 100));
    expect(st.volcanoesPct).toBe(Math.round((st.volcanoesRim / 1209) * 100));
    expect(st.quakesPct).toBeGreaterThan(50);
    expect(d.items.find((i) => i.n === 'Kilauea').r).toBe(0); // middle of the Pacific plate
    expect(d.items.find((i) => /Tohoku/.test(i.n)).r).toBe(1);
    for (const x of [`${st.quakesPct}%`, `${st.volcanoesPct}%`, `within ${rf.RIM_KM} km`]) expect(html).toContain(x);
    const shipped = JSON.parse(fs.readFileSync(path.join(dir, 'ring.json'), 'utf8')).items;
    expect(shipped).toHaveLength(1621 + 1209);
  });

  it('is Pacific-centred: longitudes run on one side of the antimeridian', () => {
    const shipped = JSON.parse(fs.readFileSync(path.join(dir, 'ring.json'), 'utf8')).items;
    expect(shipped.every((i) => i.lo >= 0 && i.lo <= 360)).toBe(true);
    // Chile (west hemisphere) is east of Japan; Kamchatka and Alaska are either side of 180 yet both sit near it.
    const lo = (re) => shipped.find((i) => re.test(i.n)).lo;
    expect(lo(/Tohoku/)).toBeLessThan(lo(/Chilean/));
    expect(Math.abs(lo(/Prince William/) - lo(/Petropavlovsk/))).toBeLessThan(100);
    const plates = JSON.parse(fs.readFileSync(path.join(dir, 'plate-boundaries.json'), 'utf8')).lines;
    for (const l of plates) for (let i = 2; i < l.length; i += 2) expect(Math.abs(l[i] - l[i - 2])).toBeLessThan(60); // no line jumps across the map
    expect(fs.statSync(path.join(dir, 'plate-boundaries.json')).size).toBeLessThan(60 * 1024);
  });

  it('puts the primary action and download link above the hero, with presets, toggles and copy view', () => {
    const at = (s) => html.indexOf(s);
    expect(at('Explore the Ring of Fire')).toBeLessThan(at('<figure class="map">'));
    expect(at('Download map')).toBeLessThan(at('<figure class="map">'));
    for (const id of ['japan', 'cascadia', 'andes', 'indonesia', 'alaska']) expect(html).toContain(`data-preset="${id}"`);
    for (const k of ['q', 'v', 'p']) expect(html).toContain(`class="tog" data-k="${k}"`);
    for (const a of ['data-tour-prev', 'data-tour-pause', 'data-tour-next', 'data-reset', 'data-copy-view', 'data-pane-btn="list"', 'Copy map link']) expect(html).toContain(a);
    expect(html).toContain('doi.org/10.1029/2001GC000252');
    expect(html).toContain('ODC-By');
    for (const id of ['explore', 'download', 'related']) expect(html).toContain(`id="${id}"`);
    expect(html).toContain('href="/earthquakes/"');
  });

  it('sends the explorer events the tracking endpoint allows', () => {
    const track = fs.readFileSync(path.join(ROOT, 'api', 'track.js'), 'utf8');
    const js = fs.readFileSync(path.join(dir, 'explorer.js'), 'utf8');
    for (const e of ['explorer_open', 'first_map_interaction', 'map_download', 'related_map_click']) {
      expect(track).toContain(`'${e}'`);
      expect(js).toContain(e);
    }
  });

  it('is linked from the earthquake and volcano pages', () => {
    for (const s of ['earthquakes', 'volcanoes']) expect(page(s)).toContain('<a href="/ring-of-fire/">');
  });
});

describe('series list', () => {
  it('links only pages that exist', () => {
    for (const s of SERIES.filter((x) => x.live)) expect(fs.existsSync(path.join(ROOT, 'public', s.slug, 'index.html')), s.slug).toBe(true);
  });
});
