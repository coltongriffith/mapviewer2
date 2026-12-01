import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { buildTitle, buildDescription, directAnswer, buildFaq, companyFacts, wordCount } from '../scripts/pseo/companyCopy.mjs';

const ROOT = process.cwd();
const DIR = join(ROOT, 'public', 'companies');
const SITE = 'https://www.explorationmaps.com';
const companies = readdirSync(DIR).filter((d) => d !== 'bc' && existsSync(join(DIR, d, 'index.html')));
const page = (t) => readFileSync(join(DIR, t, 'index.html'), 'utf8');
const ld = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/)[1]);
const claim = (id, ha, date, province = 'BC') => ({ claim_id: id, area_ha: ha, good_to_date: date, province });
const iss = { ticker: 'DV', exchange: 'TSXV', company: 'Dolly Varden Silver Corporation' };

describe('company page copy', () => {
  const f = companyFacts([claim('1', 100, '2026-10-15'), claim('2', 50, '2036-04-21')]);
  it('keeps the title at 65 characters or fewer and keeps the ticker', () => {
    const t = buildTitle(iss, f);
    expect(t.length).toBeLessThanOrEqual(65);
    expect(t).toContain('TSXV: DV');
    const long = buildTitle({ ticker: 'XYZ', exchange: 'TSXV', company: 'A Remarkably Long Company Name For Testing Truncation Resources Corporation' }, f);
    expect(long.length).toBeLessThanOrEqual(65);
    expect(long).toContain('XYZ');
  });
  it('builds a 40-60 word direct answer from registry fields only', () => {
    const a = directAnswer(iss, f, 'BC Mineral Titles Online', '2026-09-01');
    expect(wordCount(a)).toBeGreaterThanOrEqual(40);
    expect(wordCount(a)).toBeLessThanOrEqual(60);
    expect(a).toContain('2 mineral claims');
    expect(a).toContain('2026-10-15');
  });
  it('answers four questions and says when the area is unknown', () => {
    const faq = buildFaq(iss, companyFacts([claim('1', 0, '2027-01-01', 'ON')]), 'Ontario MLAS', '2026-09-01', null);
    expect(faq).toHaveLength(4);
    expect(faq[1].a).toContain('does not publish an area');
    expect(buildDescription(iss, f, 'BC Mineral Titles Online', '2026-09-01').length).toBeLessThanOrEqual(158);
  });
});

describe('generated company pages: SEO and AEO', () => {
  it('has a short title, a direct answer, key facts, a FAQ and valid JSON-LD on every page', () => {
    for (const t of companies) {
      const html = page(t);
      const title = html.match(/<title>(.*?)<\/title>/)[1].replace(/&amp;/g, '&');
      expect(title.length, `${t} title`).toBeLessThanOrEqual(65);
      expect((html.match(/<h1[ >]/g) || []).length, `${t} h1`).toBe(1);
      const answer = html.match(/<p class="sub answer">([\s\S]*?)<\/p>/)[1].replace(/<[^>]+>/g, '');
      expect(wordCount(answer), `${t} answer words`).toBeGreaterThanOrEqual(40);
      expect(wordCount(answer), `${t} answer words`).toBeLessThanOrEqual(60);
      expect(html, t).toContain('<h2>Claims at a glance</h2>');
      expect(html, t).toContain('<th scope="row">Data date</th>');
      expect(html, t).toContain('<th scope="row">Earliest good-to date</th>');
      expect(html, t).toContain('<th scope="row">Source</th>');
      expect((html.match(/<h3>/g) || []).length, `${t} faq`).toBe(4);
      const graph = ld(html)['@graph'];
      const types = graph.map((n) => n['@type']);
      expect(types, t).toEqual(expect.arrayContaining(['Corporation', 'Dataset', 'ImageObject', 'FAQPage']));
      const ds = graph.find((n) => n['@type'] === 'Dataset');
      expect(ds.about, t).toEqual({ '@id': `${SITE}/companies/${t}/#company` });
      expect(ds.temporalCoverage).toBe(ds.dateModified);
      expect(ds.spatialCoverage.geo['@type']).toBe('GeoShape');
      const faq = graph.find((n) => n['@type'] === 'FAQPage').mainEntity.map((q) => [q.name, q.acceptedAnswer.text]);
      const visible = [...html.matchAll(/<h3>(.*?)<\/h3>\s*<p>(.*?)<\/p>/gs)]
        .map((m) => [m[1], m[2]].map((x) => x.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>')));
      expect(faq, `${t} FAQ markup matches visible copy`).toEqual(visible);
      expect(faq).toHaveLength(4);
      expect(html, t).toContain('Report an error');
      expect(html, t).toContain('Is this your company?');
    }
  });

  it('links the province hub and the registry guide, and the hub links every page', () => {
    const hub = page('');
    for (const t of companies) {
      expect(hub, `hub -> ${t}`).toContain(`href="/companies/${t}/"`);
      const html = page(t);
      expect(html, t).toMatch(/href="\/companies\/bc\/"|href="\/companies\/#ontario"/);
      expect(html, t).toMatch(/href="\/bc-mineral-claims-map\/"|href="\/blog\/how-to-search-ontario-mining-claims\/"/);
    }
  });

  it('stamps the sitemap with the data date, not the build date', () => {
    const sm = readFileSync(join(ROOT, 'public', 'sitemap-companies.xml'), 'utf8');
    for (const m of sm.matchAll(/<loc>([^<]+)<\/loc><lastmod>([^<]+)<\/lastmod>/g)) {
      const t = m[1].replace(`${SITE}/companies/`, '').replace('/', '');
      if (!companies.includes(t)) continue;
      const modified = ld(page(t))['@graph'].find((n) => n['@type'] === 'Dataset').dateModified;
      expect(m[2], t).toBe(modified);
    }
  });
});
