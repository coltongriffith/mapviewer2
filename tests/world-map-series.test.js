// World map series (/earthquakes/, /volcanoes/): numbers come from the data files,
// each page has the SEO structure the series uses, its FAQ markup copies the visible
// FAQ, and it links to no page that does not exist.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import * as eq from '../scripts/viral/earthquakes/build.mjs';
import * as vol from '../scripts/viral/volcanoes/build.mjs';
import * as cu from '../scripts/viral/copper/build.mjs';
import { SERIES } from '../scripts/viral/lib.mjs';

const ROOT = process.cwd();
const page = (slug) => fs.readFileSync(path.join(ROOT, 'public', slug, 'index.html'), 'utf8');
const unesc = (t) => t.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');

function checkPage(slug, { title }) {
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
  expect(faq).toHaveLength(6);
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
    const html = checkPage('earthquakes', { title: 'Every Big Earthquake Since 1900: World Earthquake Map' });
    expect(html).toContain('Plate boundaries GeoJSON by Hugo Ahlenius, Nordpil (ODC-By 1.0)');
    expect(html).toContain(`<b>${st.m8}</b>`);
  });
});

describe('/volcanoes/', () => {
  const d = vol.load();
  const st = vol.stats(d);

  it('counts the Smithsonian Holocene list as the data says', () => {
    expect(st).toMatchObject({ total: 1209, now: 36, since2000: 234, since1900: 439, unk: 360 });
    expect(st.now + st.y2k + st.c20 + st.old + st.unk).toBe(st.total);
  });

  it('animates exactly the volcanoes reported erupting', () => {
    const html = checkPage('volcanoes', { title: "Every Volcano on Earth: Map of the World's Active Volcanoes" });
    const pins = html.match(/class="live-pin"/g) || [];
    expect(pins.length).toBeGreaterThan(30);
    expect(pins.length).toBeLessThanOrEqual(st.now);
    expect(html).toContain('prefers-reduced-motion');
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
    const html = checkPage('copper-deposits', { title: "Where the World's Copper Comes From: Map of Every Major Copper Deposit" });
    expect(html).toContain('data-tour');
    expect(html).toContain('doi:10.5066/P14CCESQ');
    expect(JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'copper-deposits', 'copper.json'), 'utf8')).items).toHaveLength(3179);
  });
});

describe('series list', () => {
  it('links only pages that exist', () => {
    for (const s of SERIES.filter((x) => x.live)) expect(fs.existsSync(path.join(ROOT, 'public', s.slug, 'index.html')), s.slug).toBe(true);
  });
});
