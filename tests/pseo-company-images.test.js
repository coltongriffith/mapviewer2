import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { mapAssetBase, mapAssetFiles, mapWording, slugify } from '../scripts/pseo/companyImages.mjs';

const ROOT = process.cwd();
const DIR = join(ROOT, 'public', 'companies');
const ASSETS = join(ROOT, 'public', 'companies-assets');
const SITE = 'https://www.explorationmaps.com';
const companies = readdirSync(DIR).filter((d) => d !== 'bc' && existsSync(join(DIR, d, 'index.html')));
const page = (t) => readFileSync(join(DIR, t, 'index.html'), 'utf8');
const meta = (html, key) => (html.match(new RegExp(`<meta (?:property|name)="${key}" content="([^"]*)"`)) || [])[1];
const ld = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const unesc = (s) => s.replace(/&quot;/g, '"').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const local = (url) => join(ROOT, 'public', url.replace(SITE, ''));
const dv = { ticker: 'DV', exchange: 'TSXV', company: 'Dolly Varden Silver Corporation' };

// Width and height from a JPEG's start-of-frame marker.
function jpegSize(file) {
  const b = readFileSync(file);
  for (let i = 2; i < b.length;) {
    const marker = b[i + 1];
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { height: b.readUInt16BE(i + 5), width: b.readUInt16BE(i + 7) };
    i += 2 + b.readUInt16BE(i + 2);
  }
  return null;
}

describe('company map image names and wording', () => {
  it('names the file after the company, ticker and province', () => {
    expect(mapAssetBase(dv, ['BC'])).toBe('dolly-varden-silver-dv-claims-map-bc');
    expect(mapAssetFiles(dv, ['BC', 'ON'])).toEqual({
      base: 'dolly-varden-silver-dv-claims-map-bc-on',
      map: 'dolly-varden-silver-dv-claims-map-bc-on.webp',
      map800: 'dolly-varden-silver-dv-claims-map-bc-on-800.webp',
      og: 'dolly-varden-silver-dv-claims-map-bc-on-og.jpg',
    });
    expect(slugify('Québec & Co. Mines Ltd.')).toBe('quebec-and-co-mines-ltd');
  });
  it('writes the alt text and caption from the company, ticker, projects, province and drawn neighbours', () => {
    const drawn = ['A Corp.', 'B Ltd.', 'C Inc.', 'D Corp.'].map((company, i) => ({ ticker: `T${i}`, company }));
    const w = mapWording({ iss: dv, provs: ['BC'], drawn, projects: { BC: ['Kitsault Valley'] }, registryNames: 'BC Mineral Titles Online', dataDate: '2026-12-02' });
    expect(w.alt).toBe('Dolly Varden Silver Corporation (TSXV: DV) mineral claims map, British Columbia. Company-reported BC project: Kitsault Valley. Neighbouring claim holders shown: A, B, C and 1 other.');
    expect(w.caption).toBe('Map of Dolly Varden Silver (TSXV: DV) mineral claims in British Columbia. Company-reported BC project: Kitsault Valley. Neighbouring claim holders shown: A, B, C and D. Claims from BC Mineral Titles Online, 2026-12-02.');
  });
  it('names no neighbours when the map shows none, and no projects when none are recorded', () => {
    const w = mapWording({ iss: dv, provs: ['BC'], drawn: [] });
    expect(w.alt).toBe('Dolly Varden Silver Corporation (TSXV: DV) mineral claims map, British Columbia.');
    expect(mapWording({ iss: dv, provs: ['BC'], drawn: null }).alt).toContain('Neighbouring claim holders are shown in grey.');
  });
});

describe('generated company pages: map image, share image and image sitemap', () => {
  const sitemap = readFileSync(join(ROOT, 'public', 'sitemap-companies.xml'), 'utf8');
  it('covers every company page', () => expect(companies.length).toBeGreaterThanOrEqual(44));

  it('shares the company map, not the site default, with its size and alt text', () => {
    for (const t of companies) {
      const html = page(t);
      const og = meta(html, 'og:image');
      expect(og, t).toMatch(new RegExp(`^${SITE}/companies-assets/[a-z0-9-]+-${t}-claims-map-[a-z-]+-og\\.jpg$`));
      expect(meta(html, 'twitter:image'), t).toBe(og);
      expect(html, t).not.toContain('/og-image.png');
      expect(meta(html, 'og:image:width'), t).toBe('1200');
      expect(meta(html, 'og:image:height'), t).toBe('630');
      expect(meta(html, 'og:image:alt'), t).toContain(`: ${t.toUpperCase()})`);
      expect(jpegSize(local(og)), t).toEqual({ width: 1200, height: 630 });
      expect(statSync(local(og)).size, t).toBeLessThan(300_000);
    }
  });

  it('serves the map under a descriptive name in two widths, with dimensions and one high-priority image', () => {
    for (const t of companies) {
      const html = page(t);
      const img = html.match(/<figure class="map-card"><img ([^>]*)>/)[1];
      const src = img.match(/ ?src="([^"]+)"/)[1];
      expect(src, t).toMatch(new RegExp(`^/companies-assets/[a-z0-9-]+-${t}-claims-map-[a-z-]+\\.webp$`));
      expect(img, t).toContain(`srcset="${src.replace('.webp', '-800.webp')} 800w, ${src} 1600w"`);
      expect(img, t).toContain('sizes="(max-width: 960px) calc(100vw - 44px), 916px"');
      expect(img, t).toContain('width="1600" height="1000"');
      for (const f of [src, src.replace('.webp', '-800.webp')]) expect(existsSync(join(ROOT, 'public', f)), `${t} ${f}`).toBe(true);
      expect((html.match(/fetchpriority="high"/g) || []).length, t).toBe(1);
      expect(html, t).not.toMatch(new RegExp(`/companies-assets/${t.toUpperCase()}-map`));
      const alt = unesc(img.match(/alt="([^"]+)"/)[1]);
      expect(alt, t).toContain(`: ${t.toUpperCase()}) mineral claims map, `);
      expect(alt, t).toMatch(/British Columbia|Ontario/);
      // The caption is on the page, under the map.
      const caption = html.match(/<figcaption>([\s\S]*?)<\/figcaption>/)[1];
      expect(caption, t).toContain(`: ${t.toUpperCase()}) mineral claims in `);
      for (const [, href] of caption.matchAll(/href="(\/companies\/[a-z0-9]+\/)"/g)) expect(existsSync(join(ROOT, 'public', href, 'index.html')), `${t} -> ${href}`).toBe(true);
    }
  });

  it('describes the image in the structured data and lists it in the sitemap', () => {
    for (const t of companies) {
      const html = page(t);
      const im = ld(html)['@graph'].find((n) => n['@type'] === 'ImageObject');
      const src = html.match(/<figure class="map-card"><img src="([^"]+)"/)[1];
      expect(im.contentUrl, t).toBe(`${SITE}${src}`);
      expect(im, t).toMatchObject({ width: 1600, height: 1000, encodingFormat: 'image/webp', representativeOfPage: true });
      expect(im.caption.length, t).toBeGreaterThan(40);
      if (html.includes('noindex')) continue;
      const entry = sitemap.match(new RegExp(`<url><loc>${SITE}/companies/${t}/</loc>.*?</url>`))[0];
      expect(entry, t).toContain(`<image:loc>${im.contentUrl}</image:loc>`);
      expect(unesc(entry.match(/<image:title>(.*?)<\/image:title>/)[1]), t).toBe(im.name);
      expect(unesc(entry.match(/<image:caption>(.*?)<\/image:caption>/)[1]), t).toBe(im.caption);
    }
    expect(sitemap).toContain('xmlns:image="http://www.google.com/schemas/sitemap-image/1.1"');
  });

  it('links each page to its nearest neighbours and its province list by name', () => {
    for (const t of companies) {
      const html = page(t);
      expect(html, t).toMatch(/<a href="\/companies\/[a-z0-9]+\/"><b>[^<]+ claims map<\/b>/);
      expect(html, t).toMatch(/All (BC|Ontario) claim holders in this directory/);
      expect(html, t).not.toMatch(/>\s*(click here|here|read more)\s*</i);
    }
  });

  it('keeps no orphaned or unnamed image in the assets folder, and redirects the old addresses', () => {
    const files = readdirSync(ASSETS);
    expect(files.filter((f) => /-map(-800)?\.webp$/.test(f) && /^[A-Z0-9]+-map/.test(f))).toEqual([]);
    const redirects = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).redirects;
    const moved = redirects.filter((r) => r.source.startsWith('/companies-assets/'));
    expect(moved.length).toBeGreaterThanOrEqual(88);
    for (const r of moved) expect(existsSync(join(ROOT, 'public', r.destination)), r.source).toBe(true);
  });

  it('lets crawlers reach the pages and their images', () => {
    const robots = readFileSync(join(ROOT, 'public', 'robots.txt'), 'utf8');
    expect(robots).toMatch(/User-agent: \*\nAllow: \//);
    expect(robots).not.toMatch(/Disallow: \/companies/);
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap-companies.xml`);
  });
});
