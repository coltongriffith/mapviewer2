// /nuclear-fuel-cycle/: the numbers on the page come from the four CSVs, the page
// carries the SEO structure the brief asks for, and it links to no page that 404s.
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { buildSites, stats, tidyName, parseCsv } from '../scripts/viral/nuclear/build.mjs';

const ROOT = process.cwd();
const PAGE = path.join(ROOT, 'public', 'nuclear-fuel-cycle', 'index.html');
let html, st, b;

beforeAll(() => {
  html = fs.readFileSync(PAGE, 'utf8');
  b = buildSites();
  st = stats(b);
});

describe('nuclear fuel cycle data', () => {
  it('matches the counts the brief states', () => {
    expect(st).toMatchObject({ total: 1029, m: 170, r: 739, reactorSites: 309, e: 76, w: 44, opReactors: 419, suspReactors: 21, opMines: 78 });
  });

  it('puts every site on a continent with valid coordinates', () => {
    for (const s of b.sites) {
      expect(s.ct, s.n).toBeTruthy();
      expect(Math.abs(s.la)).toBeLessThanOrEqual(90);
      expect(Math.abs(s.lo)).toBeLessThanOrEqual(180);
    }
  });

  it('groups reactors into one marker per plant and keeps every unit', () => {
    const plants = b.sites.filter((s) => s.k === 'r');
    expect(plants.reduce((a, s) => a + s.nUnits, 0)).toBe(739);
    expect(plants.reduce((a, s) => a + s.nOp, 0)).toBe(419);
    expect(plants.reduce((a, s) => a + s.nSusp, 0)).toBe(21);
  });

  it('labels the three underground research labs as labs, not repositories', () => {
    const labs = b.sites.filter((s) => s.k === 'w' && /research lab/i.test(s.n));
    expect(labs).toHaveLength(3);
    for (const l of labs) expect(l.t).toMatch(/not a repository/);
  });

  it('tidies PRIS capitals for display', () => {
    expect(tidyName('ZAPORIZHZHIA-1')).toBe('Zaporizhzhia-1');
    expect(tidyName('CHORNOBYL')).toBe('Chornobyl');
    expect(tidyName('Atucha')).toBe('Atucha');
  });

  it('parses quoted CSV fields with commas', () => {
    expect(parseCsv('a,b\n"x, y",2\n')).toEqual([{ a: 'x, y', b: '2' }]);
  });

  it('ships the same sites the page reads', () => {
    const shipped = JSON.parse(fs.readFileSync(path.join(ROOT, 'public', 'nuclear-fuel-cycle', 'sites.json'), 'utf8'));
    expect(shipped.sites).toHaveLength(b.sites.length);
  });
});

describe('nuclear fuel cycle page', () => {
  it('has the title, a short description and one H1', () => {
    expect(html).toContain('<title>Every Uranium Mine, Nuclear Reactor and Waste Site in the World</title>');
    const desc = html.match(/<meta name="description" content="([^"]+)"/)[1];
    expect(desc.length).toBeLessThan(160);
    expect(desc).toContain('1,029');
    expect(html.match(/<h1[ >]/g)).toHaveLength(1);
  });

  it('has H2s for the four steps, the numbers, the map, the FAQ and the glossary', () => {
    const h2 = [...html.matchAll(/<h2[^>]*>([^<]+)<\/h2>/g)].map((m) => m[1]);
    expect(h2).toEqual(expect.arrayContaining(['Step 1: Mine the uranium', 'Step 2: Enrich it', 'Step 3: Use it in a reactor to make electricity', 'Step 4: Store the waste', 'Key numbers', 'Explore the map', 'Questions people ask', 'Glossary', 'Sources']));
  });

  it('states the counts from the data', () => {
    for (const n of ['1,029', '419', '21', '78', '170', '739', '76', '44']) expect(html).toContain(`<b>${n}</b>`);
  });

  it('carries Article and FAQPage schema with seven questions (the last is about downloads)', () => {
    const ld = JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
    const types = ld['@graph'].map((n) => n['@type']);
    expect(types).toEqual(expect.arrayContaining(['Article', 'FAQPage']));
    const faq = ld['@graph'].find((n) => n['@type'] === 'FAQPage').mainEntity;
    expect(faq).toHaveLength(7);
    // The markup is a copy of the visible FAQ, word for word.
    const unesc = (t) => t.replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
    const section = html.slice(html.indexOf('<section class="faq">'), html.indexOf('</section>', html.indexOf('<section class="faq">')));
    const visible = [...section.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)].map((m) => [unesc(m[1]), unesc(m[2])]);
    expect(faq.map((q) => [q.name, q.acceptedAnswer.text])).toEqual(visible);
  });

  it('describes the hero image and keeps the interactive map off the critical path', () => {
    expect(html).toMatch(/<img [^>]*fetchpriority="high"[^>]*alt="World map of the nuclear fuel cycle/);
    expect(html).toContain('<script type="module" src="map.js"></script>');
    expect(html).not.toMatch(/<script[^>]+src="[^"]*leaflet/);
  });

  it('names the future series without linking pages that do not exist yet', () => {
    for (const name of ['Volcanoes', 'Earthquakes']) expect(html).toContain(name);
    const links = [...html.matchAll(/href="(\/[^"#]*)"/g)].map((m) => m[1].split('?')[0]);
    for (const l of links.filter((x) => x !== '/')) {
      const f = path.join(ROOT, 'public', l, l.endsWith('/') ? 'index.html' : '');
      expect(fs.existsSync(f), l).toBe(true);
    }
  });

  it('is listed in the sitemap', () => {
    expect(fs.readFileSync(path.join(ROOT, 'public', 'sitemap.xml'), 'utf8')).toContain('/nuclear-fuel-cycle/');
  });
});
