import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { claimsAtAGlance, checkLinks, companyStats } from '../scripts/pseo/companyCopy.mjs';
import { redirectMatcher } from '../scripts/lib/vercel-redirects.mjs';

// Thin-pages review (docs/seo/thin-pages.md): merged hubs, the computed claim summary, and the
// noindex rule for companies holding fewer than three claims.
const ROOT = process.cwd();
const SITE = 'https://www.explorationmaps.com';
const DIR = join(ROOT, 'public', 'companies');
const page = (slug) => readFileSync(join(DIR, slug, 'index.html'), 'utf8');
const sitemap = readFileSync(join(ROOT, 'public', 'sitemap-companies.xml'), 'utf8');
const inSitemap = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => m[1].replace(SITE, '')));

describe('claims at a glance', () => {
  const c = (id, ha, date, name = '') => ({ claim_id: id, area_ha: ha, good_to_date: date, claim_name: name, province: 'BC' });
  it('says only what the claim list holds', () => {
    expect(claimsAtAGlance([c('1040805', 724.1123, '2033-11-15'), c('1042740', 271.4, '2033-11-15', 'WILL NE')], '2026-09-01'))
      .toBe('Both claims are in good standing to 2033. The largest is claim 1040805 at 724.1 ha, 73% of the known area.');
    expect(claimsAtAGlance([c('1', 10, '2027-03-01'), c('2', 30, '2027-06-01', 'NORTH'), c('3', 5, '2028-01-01'), c('4', 5, '2029-01-01'), c('5', 5, '2030-01-01'), c('6', 5, '2031-01-01')], '2026-09-01'))
      .toBe('By good-to year: 2 claims to 2027, 1 to 2028, 1 to 2029, 1 to 2030 and 1 later. 2 claims fall due within a year of the 2026-09-01 snapshot. The largest is claim 2 (NORTH) at 30 ha, 50% of the known area.');
  });
  it('links the registry guide for each province and the checking tools', () => {
    expect(checkLinks(['ON']).map((l) => l.href)).toEqual(['/blog/how-to-search-ontario-mining-claims/', '/mining-claim-search-by-company-name/', '/mineral-tenure-monitoring/']);
    expect(checkLinks(['BC']).map((l) => l.href)).toContain('/bc-mineral-claims-map/');
    expect(companyStats([c('1', 10, '2028-01-01'), { ...c('2', 0, '2027-01-01'), province: 'ON' }])).toEqual({ claims: 2, hectares: 10, allAreasKnown: false, earliest: '2027-01-01', provinces: ['BC', 'ON'] });
  });
});

describe('the published company pages', () => {
  const companies = readdirSync(DIR).filter((d) => d !== 'bc' && existsSync(join(DIR, d, 'index.html')));

  it('merged the exchange and Ontario hubs into /companies/ sections', () => {
    const vercel = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).redirects;
    const go = (p) => vercel.map((r) => redirectMatcher(r.source)(p, r.destination)).find(Boolean) || null;
    const hub = page('');
    for (const s of ['tsxv', 'cse', 'ontario']) {
      expect(existsSync(join(DIR, s)), `/companies/${s}/ still generated`).toBe(false);
      expect(go(`/companies/${s}`)).toBe(`/companies/#${s}`);
      expect(go(`/companies/${s}/`)).toBe(`/companies/#${s}`);
      expect(hub).toContain(`id="${s}"`);
      expect(inSitemap.has(`/companies/${s}/`)).toBe(false);
    }
    expect(go('/companies/bc/')).toBe(null);
    expect(inSitemap.has('/companies/bc/')).toBe(true);
  });

  it('puts the computed summary and the checking links on every company page', () => {
    for (const t of companies) {
      const html = page(t);
      expect(html, t).toContain('<h2>Claims at a glance</h2>');
      expect(html, t).toContain('<a href="/mineral-tenure-monitoring/">');
    }
  });

  it('noindexes a company with fewer than three claims and keeps it out of the sitemap', () => {
    for (const t of companies) {
      const n = (page(t).match(/<tr><td>/g) || []).length;
      const noindex = page(t).includes('content="noindex,follow"');
      expect(noindex, `${t}: ${n} claims`).toBe(n < 3);
      expect(inSitemap.has(`/companies/${t}/`), t).toBe(!noindex);
    }
    expect(page('skp')).toContain('content="noindex,follow"');
  });
});
