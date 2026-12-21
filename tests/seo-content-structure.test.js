import { describe, it, expect, beforeAll } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { globSync } from 'node:fs';
import { join } from 'node:path';
import { redirectMatcher } from '../scripts/lib/vercel-redirects.mjs';

// The content library's shape, enforced.
//
// This suite exists because the previous structure decayed silently. 56 of the
// 86 blog URLs were geographic permutations of two templates, the index
// advertised "86 guides published" by counting hub pages and itself alongside
// real articles, and sitemap-companies.xml held 35 URLs that robots.txt never
// referenced. None of that was visible from the code — you had to go and count.
//
// Everything here reads the GENERATED output, because generated output is what
// a crawler sees. It runs the generator first so the assertions can never pass
// against a stale public/ directory.

const SITE = 'https://www.explorationmaps.com';
const ROOT = process.cwd();

let pages;        // url -> html
let sitemapUrls;  // Set of paths
let redirects;    // vercel.json redirect list
let retired;      // the retirement rules only (the canonical trailing-slash rules are tested on their own)

function pagePaths() {
  return globSync('public/**/index.html', { cwd: ROOT })
    .map(f => '/' + f.replaceAll('\\', '/').slice('public/'.length, -'index.html'.length));
}

beforeAll(() => {
  execFileSync(process.execPath, ['scripts/generate-blog.js'], { cwd: ROOT, stdio: 'pipe' });
  pages = new Map(pagePaths().map(p => [p, readFileSync(join(ROOT, 'public', p, 'index.html'), 'utf8')]));
  const sitemap = readFileSync(join(ROOT, 'public', 'sitemap.xml'), 'utf8');
  sitemapUrls = new Set([...sitemap.matchAll(/<loc>([^<]+)<\/loc>/g)]
    .map(m => m[1].replace(SITE, '')));
  redirects = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')).redirects || [];
  // Retirement rules all end in `{/}?`; the canonical-URL rules never do.
  retired = redirects.filter(r => r.source.endsWith('{/}?'));
}, 120_000);

const blogPages = () => [...pages.keys()].filter(p => p.startsWith('/blog/') && p !== '/blog/');

describe('registry article journeys', () => {
  it('keeps the tenure-monitor limit consistent across its page', () => {
    const html = pages.get('/mineral-tenure-monitoring/');
    expect(html).toContain('<td>Monitored BC claims</td><td>3</td><td>50</td>');
    expect(html).toContain('Three, in one group');
    expect(html).not.toContain('<td>Monitored BC claims</td><td>10</td>');
    expect(html).not.toContain('Ten, in one group');
  });

  it('keeps Ontario search context on section CTAs and offers an explicit upload path', () => {
    const html=pages.get('/blog/how-to-search-ontario-mining-claims/');
    const actions=[...html.matchAll(/class="inline-cta-btn" href="([^"]+)"/g)].map(m=>new URL(m[1].replaceAll('&amp;','&'),'https://www.explorationmaps.com'));
    expect(actions.length).toBeGreaterThanOrEqual(4);
    expect(actions.every(u=>u.searchParams.get('region')==='ontario')).toBe(true);
    expect(actions.every(u=>u.searchParams.get('utm_campaign')==='how-to-search-ontario-mining-claims')).toBe(true);
    expect(actions.some(u=>u.searchParams.get('intent')==='claims-upload')).toBe(true);
    expect(actions.some(u=>u.searchParams.get('intent')==='claims' && u.searchParams.get('utm_content').startsWith('section-'))).toBe(true);
  });
  // The guides that lead with a search box, and the modes each box may offer:
  // only the ones the region's registry search really has (Manitoba publishes
  // no holder, so RegistrySearch gives it number search only, and the editor
  // ignores a deep-link mode the region does not offer).
  const SEARCH_GUIDES = [
    ['quebec', 'how-to-search-quebec-mining-claims', 'GESTIM', ['company', 'number', 'area']],
    ['ontario', 'how-to-search-ontario-mining-claims', 'MLAS', ['company', 'number', 'area']],
    ['manitoba', 'how-to-search-manitoba-mining-claims', 'iMaQs', ['number', 'area']],
    ['british-columbia', 'how-to-map-bc-mineral-claims-live-registry', 'MTO', ['company', 'number', 'area']],
    ['british-columbia', 'bc-mineral-titles-online-guide', 'MTO', ['company', 'number', 'area']],
    // Every provincial guide leads with the live tool, not just a button (SEO task 5).
    ['saskatchewan', 'how-to-search-saskatchewan-mineral-claims', 'MARS', ['company', 'number', 'area']],
    ['newfoundland-labrador', 'how-to-search-newfoundland-mineral-claims', 'the NL GeoAtlas', ['company', 'number', 'area']],
    ['yukon', 'how-to-search-yukon-quartz-claims', 'the Yukon Mining Recorder', ['company', 'number', 'area']],
  ];
  const SEARCH_GUIDE_PATHS = new Set([...SEARCH_GUIDES.map(([, slug]) => `/blog/${slug}/`), '/bc-mineral-claims-map/', '/bc-placer-claims-map/']);

  it.each(SEARCH_GUIDES)('leads the %s guide %s with a plain search form onto the editor deep link', (region, slug, registry, modes) => {
    const html = pages.get(`/blog/${slug}/`);
    const form = /<form class="claim-search" action="\/" method="get"[^>]*>([\s\S]*?)<\/form>/.exec(html);
    expect(form, 'no search form').toBeTruthy();
    // Before every section heading: the first thing a searcher can act on.
    expect(html.indexOf('<form class="claim-search"')).toBeLessThan(html.indexOf('<h2>'));
    const hidden = Object.fromEntries([...form[1].matchAll(/<input type="hidden" name="([^"]+)" value="([^"]*)">/g)].map(m => [m[1], m[2]]));
    expect(hidden).toEqual({ intent: 'claims', region, utm_source: 'blog', utm_medium: 'cta', utm_campaign: slug, utm_content: 'search-box' });
    expect([...form[1].matchAll(/<option value="([^"]+)"/g)].map(m => m[1])).toEqual(modes);
    expect(form[1]).toMatch(/<input id="claim-search-q" name="q" type="search"/);
    expect(form[1]).toMatch(/<label class="claim-search-label" for="claim-search-q">/);
    expect(form[1]).toContain(`Free · no login · public registry data (`);
    expect(form[1]).toContain(`verify in ${registry}`);
    // No script: the CSP forbids inline script and the page stays as light as it was.
    expect(form[1]).not.toMatch(/<script|onsubmit|onclick/i);
    // The nav action names what the reader came for.
    expect(html).toMatch(/class="nav-cta" href="[^"]*intent=claims[^"]*">Search claims →<\/a>/);
    // Only these pages carry the form's styles.
    expect(html).toContain('.claim-search{');
  });

  it('keeps the search-box styles off every other page', () => {
    for (const [path, html] of pages) {
      if (SEARCH_GUIDE_PATHS.has(path)) continue;
      expect(html.includes('.claim-search{'), path).toBe(false);
    }
  });

  it('keeps registry-guide images lazy, sized and described', () => {
    for (const slug of ['how-to-search-quebec-mining-claims', 'how-to-search-ontario-mining-claims', 'how-to-map-bc-mineral-claims-live-registry']) {
      const imgs = [...pages.get(`/blog/${slug}/`).matchAll(/<img [^>]+>/g)].map(m => m[0]);
      expect(imgs.length).toBeGreaterThan(0);
      for (const tag of imgs) {
        expect(tag).toContain('loading="lazy"');
        expect(tag).toMatch(/alt="[^"]{10,}"/);
        expect(tag).toMatch(/width="\d+" height="\d+"/);
      }
    }
  });

  it('opens all seven jurisdictions directly from the registry hub', () => {
    const html=pages.get('/blog/canadian-mineral-claim-registries/');
    for(const region of ['british-columbia','ontario','quebec','saskatchewan','manitoba','newfoundland-labrador','yukon']) expect(html).toContain(`intent=claims&amp;region=${region}&amp;`);
    expect(html).not.toContain('owner, tenure number and map-sheet search');
  });
  it('removes the BC map-sheet promise while keeping the monitoring action distinct', () => {
    const html=pages.get('/blog/bc-mineral-titles-online-guide/');
    expect(html).not.toContain('Three search modes');
    expect(html).not.toContain('<td>Map sheet</td>');
    expect(html).toContain('Map-sheet lookup is not available');
    expect(html).toContain('href="/tenure-monitor?utm_source=blog');
  });
  it('says plainly that Manitoba has no holder search, and links the registry of record', () => {
    const html = pages.get('/blog/how-to-search-manitoba-mining-claims/');
    expect(html).not.toMatch(/<option value="company"/);
    expect(html).toContain('no company search');
    expect(html).toContain('href="https://web33.gov.mb.ca/imaqs/"');
  });
  it('keeps the MTO guide pointing at the BC search guide rather than repeating it', () => {
    const mto = pages.get('/blog/bc-mineral-titles-online-guide/');
    const guide = pages.get('/blog/how-to-map-bc-mineral-claims-live-registry/');
    expect(mto).toContain('<a href="/blog/how-to-map-bc-mineral-claims-live-registry/">BC mineral claims search guide</a>');
    expect(guide).toContain('<a href="/blog/bc-mineral-titles-online-guide/">');
    const h2s = (html) => new Set([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map(m => m[1]).filter(h => h !== 'Related guides' && h !== 'Frequently Asked Questions'));
    const shared = [...h2s(mto)].filter(h => h2s(guide).has(h));
    expect(shared).toEqual([]);
  });
});

describe('the mass-generated region families are gone', () => {
  it('generates no [map type] — [region] pages', () => {
    const region = blogPages().filter(p =>
      /^\/blog\/(drill-results-map|mining-claims-map|location-map|target-generation-map|infrastructure-map)-/.test(p));
    expect(region).toEqual([]);
  });

  it('keeps them out of the sitemap', () => {
    const leaked = [...sitemapUrls].filter(u => /-(british-columbia|nevada|ontario|ghana|chile|peru)\/$/.test(u));
    expect(leaked).toEqual([]);
  });

  it('has no locations hub or its source data', () => {
    expect(pages.has('/blog/locations/')).toBe(false);
    expect(existsSync(join(ROOT, 'scripts/blog-data/locations.json'))).toBe(false);
  });
});

describe('retired URLs redirect somewhere specific', () => {
  const RETIRED_FAMILIES = [
    '/blog/drill-results-map-nevada',
    '/blog/drill-results-map-british-columbia',
    '/blog/mining-claims-map-ghana',
    '/blog/mining-claims-map-british-columbia',
    '/blog/mining-claims-map-ontario',
    '/blog/how-to-export-mining-map-pdf',
    '/blog/how-to-add-scale-bar-north-arrow',
    '/blog/what-to-include-on-a-mining-claim-map',
    '/blog/map-drill-results-for-junior-mining-news-release',
    '/blog/locations',
    '/mining-exploration-map-software',
  ];

  // Mirrors Vercel's first-match-wins ordering, so the assertions below reflect
  // what a request would actually receive rather than what any rule could match.
  const resolve = (path) => {
    for (const r of retired) {
      const pattern = '^' + r.source
        .replace(/\{\/\}\?$/, '/?')
        .replace(/:[A-Za-z]+/g, '[^/]+') + '$';
      if (new RegExp(pattern).test(path)) return r;
    }
    return null;
  };

  it.each(RETIRED_FAMILIES)('%s has a permanent redirect', (path) => {
    const hit = resolve(path);
    expect(hit, `no redirect matches ${path}`).toBeTruthy();
    expect(hit.permanent).toBe(true);
  });

  it('never dumps a retired page on the blog index', () => {
    // A blanket redirect to /blog/ is a 404 with a nicer status code. The one
    // exception is the locations hub, whose replacement genuinely is the index.
    for (const path of RETIRED_FAMILIES) {
      const hit = resolve(path);
      if (path === '/blog/locations') continue;
      expect(hit.destination, `${path} was swept to the blog index`).not.toBe('/blog/');
    }
  });

  it('sends the supported jurisdictions to their own guide, not the generic one', () => {
    // The seven jurisdictions with real claim-search support each have a better
    // destination than "how to make a mining claims map". Getting this wrong is
    // invisible — the redirect still works, it just wastes the intent.
    expect(resolve('/blog/mining-claims-map-british-columbia').destination).toBe('/bc-mineral-claims-map/');
    expect(resolve('/blog/mining-claims-map-ontario').destination).toBe('/blog/how-to-search-ontario-mining-claims/');
    expect(resolve('/blog/mining-claims-map-quebec').destination).toBe('/blog/how-to-search-quebec-mining-claims/');
    // ...and an unsupported one falls through to the generic guide.
    expect(resolve('/blog/mining-claims-map-ghana').destination).toBe('/blog/how-to-make-a-mining-claims-map/');
  });

  it('points every redirect at a page that exists — no chains, no dead ends', () => {
    for (const r of retired) {
      const dest = r.destination.split('#')[0]; // the merged company hubs land on a /companies/ section
      expect(pages.has(dest), `${r.source} -> ${dest}, which is not a generated page`).toBe(true);
      const onward = resolve(dest.replace(/\/$/, ''));
      expect(onward, `${r.source} -> ${dest} -> ${onward?.destination}: redirect chain`).toBeNull();
    }
  });
});

describe('nothing links to a page that no longer exists', () => {
  it('has no internal link into a retired URL', () => {
    const offenders = [];
    for (const [path, html] of pages) {
      for (const m of html.matchAll(/href="(\/[^"#?]*)"/g)) {
        const href = m[1].endsWith('/') ? m[1] : `${m[1]}/`;
        for (const r of retired) {
          const pattern = '^' + r.source.replace(/\{\/\}\?$/, '/?').replace(/:[A-Za-z]+/g, '[^/]+') + '$';
          if (new RegExp(pattern).test(href.replace(/\/$/, ''))) {
            offenders.push(`${path} -> ${m[1]}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});

describe('every page has one URL', () => {
  // Vercel serves a directory page at /page, /page/ and /page/index.html. The
  // canonical rules send the other two to the trailing-slash URL that the
  // canonical tag and the sitemap use. Matched the way Vercel compiles them
  // (strict trailing slash), so a loop would show here before production.
  const firstHit = (path) => {
    for (const r of redirects) { const to = redirectMatcher(r.source)(path, r.destination); if (to) return to; }
    return null;
  };
  it('sends the no-slash and /index.html forms of each page to its canonical URL in one hop', () => {
    const paths = [...pages.keys()];
    expect(paths.length).toBeGreaterThan(30);
    for (const p of paths) {
      const canonical = /<link rel="canonical" href="([^"]+)"/.exec(pages.get(p))?.[1]?.replace(SITE, '');
      expect(canonical, `${p} canonical`).toBe(p);
      expect(firstHit(p), `${p} is canonical and must be served`).toBeNull();
      if (p !== '/') expect(firstHit(p.replace(/\/$/, '')), `${p} without its slash`).toBe(p);
      expect(firstHit(`${p}index.html`), `${p}index.html`).toBe(p);
    }
  });
  it('leaves the app, API and asset routes alone', () => {
    for (const p of ['/api/claims', '/api/stripe-webhook', '/map/abc', '/dashboard', '/workspace/x', '/3d', '/3d/', '/3d/share/abc', '/mcp/server', '/tour/abc', '/blog-img/a.png', '/sitemap.xml', '/companies-assets/BBB.svg']) {
      expect(firstHit(p), p).toBeNull();
    }
  });
});

describe('sitemap and canonicals agree with what exists', () => {
  it('contains only sitemap elements and whitespace at the document root', () => {
    const sitemap = readFileSync(join(ROOT, 'public', 'sitemap.xml'), 'utf8');
    const betweenEntries = sitemap
      .replace(/^<\?xml[^>]*>\s*/, '')
      .replace(/^<urlset[^>]*>\s*/, '')
      .replace(/\s*<\/urlset>\s*$/, '')
      .replace(/<url>.*?<\/url>/gs, '');
    expect(betweenEntries.trim()).toBe('');
  });

  it('preserves reviewed revision dates for hand-authored agent pages', () => {
    const sitemap = readFileSync(join(ROOT, 'public', 'sitemap.xml'), 'utf8');
    expect(sitemap).toContain(`<loc>${SITE}/agent/</loc><lastmod>2026-11-30</lastmod>`);
    expect(sitemap).toContain(`<loc>${SITE}/muse/</loc><lastmod>2026-11-30</lastmod>`);
    expect(sitemap).toContain(`<loc>${SITE}/mcp/</loc><lastmod>2026-11-30</lastmod>`);
  });

  it("gives every post a lastmod equal to the page's dateModified and visible Updated date", () => {
    const sitemap = readFileSync(join(ROOT, 'public', 'sitemap.xml'), 'utf8');
    const lastmod = new Map([...sitemap.matchAll(/<loc>([^<]+)<\/loc>(?:<lastmod>([^<]+)<\/lastmod>)?/g)].map(m => [m[1].replace(SITE, ''), m[2]]));
    for (const path of blogPages()) {
      const html = pages.get(path);
      const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1])['@graph'] || [];
      const article = graph.find(x => x['@type'] === 'Article');
      if (!article) continue; // hubs
      expect(lastmod.get(path), `${path} lastmod`).toBe(article.dateModified);
      expect(html).toContain(`Updated <time datetime="${article.dateModified}">`);
    }
  });

  it('lists every generated page and nothing else', () => {
    // Only content pages. The SPA routes are rewrites, not files, and the
    // companies family has its own sitemap.
    const content = [...pages.keys()].filter(p => !p.startsWith('/companies'));
    for (const p of content) {
      if (['/privacy/', '/terms/', '/refunds/', '/about/', '/contact/'].includes(p)) continue;
      expect(sitemapUrls.has(p), `${p} exists but is not in the sitemap`).toBe(true);
    }
    for (const u of sitemapUrls) {
      // /teams/ and /3d are Vite pages (teams/index.html, 3d/index.html), built
      // rather than copied from public/. They are checked separately below.
      if (['/', '/about/', '/contact/', '/teams/', '/3d'].includes(u)) continue;
      expect(pages.has(u), `${u} is in the sitemap but generates no page`).toBe(true);
    }
  });

  it('gives every page a self-referential canonical', () => {
    for (const [path, html] of pages) {
      const c = /<link rel="canonical" href="([^"]+)"/.exec(html);
      expect(c, `${path} has no canonical`).toBeTruthy();
      expect(c[1]).toBe(`${SITE}${path}`);
    }
  });

  it('declares both sitemaps in robots.txt', () => {
    // sitemap-companies.xml held 35 real per-issuer claim maps that robots.txt
    // never mentioned, and nothing links to them except the landing page.
    const robots = readFileSync(join(ROOT, 'public', 'robots.txt'), 'utf8');
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap.xml`);
    expect(robots).toContain(`Sitemap: ${SITE}/sitemap-companies.xml`);
  });

  it('has not noindexed anything that should rank', () => {
    for (const [path, html] of pages) {
      if (['/privacy/', '/terms/', '/refunds/'].includes(path)) continue;
      // A company holding fewer than three claims is noindex,follow by design (tests/pseo-company-pages.test.js).
      if (path.startsWith('/companies/') && (html.match(/<tr><td>/g) || []).length < 3 && html.includes('<h2>Claim list</h2>')) continue;
      expect(html.includes('noindex'), `${path} carries noindex`).toBe(false);
    }
  });

  it('explicitly noindexes the live trailing-slash admin route', () => {
    // Vercel serves /admin/ through the SPA rewrite, but its /admin/:path*
    // header rule does not cover that exact trailing-slash URL in production.
    const config = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8'));
    const rule = config.headers.find(h => h.source === '/admin/');
    expect(rule?.headers).toContainEqual({ key: 'X-Robots-Tag', value: 'noindex, follow' });
  });
});

describe('titles and headings are distinct', () => {
  it('gives no two pages the same title', () => {
    const byTitle = new Map();
    for (const [path, html] of pages) {
      const t = /<title>(.*?)<\/title>/s.exec(html)?.[1].trim();
      expect(t, `${path} has no title`).toBeTruthy();
      byTitle.set(t, [...(byTitle.get(t) || []), path]);
    }
    const dupes = [...byTitle.entries()].filter(([, v]) => v.length > 1);
    expect(dupes).toEqual([]);
  });

  it('gives every page exactly one h1', () => {
    for (const [path, html] of pages) {
      const count = (html.match(/<h1[\s>]/g) || []).length;
      expect(count, `${path} has ${count} h1 elements`).toBe(1);
    }
  });

  it('gives every page a meta description', () => {
    for (const [path, html] of pages) {
      const d = /<meta name="description" content="([^"]*)"/.exec(html);
      expect(d?.[1], `${path} has no meta description`).toBeTruthy();
    }
  });
});

describe('the blog index tells the truth about itself', () => {
  it('counts articles, not hub pages', () => {
    const html = pages.get('/blog/');
    const claimed = Number(/(\d+) guides/.exec(html)?.[1]);
    const actual = blogPages().filter(p => !['/blog/how-to/', '/blog/comparisons/'].includes(p)).length;
    expect(claimed).toBe(actual);
  });

  it('links to every article it counts', () => {
    const html = pages.get('/blog/');
    for (const p of blogPages()) {
      if (['/blog/how-to/', '/blog/comparisons/'].includes(p)) continue;
      expect(html.includes(`href="${p}"`), `${p} is not linked from the blog index`).toBe(true);
    }
  });
});

describe('structured data', () => {
  it('does not invent article revisions or sitemap dates on a later build', () => {
    const sitemapBefore = readFileSync(join(ROOT, 'public/sitemap.xml'), 'utf8');
    const articlePath = join(ROOT, 'public/blog/exploration-maps-vs-qgis/index.html');
    const dates = html => [...html.matchAll(/"date(?:Published|Modified)":"[^"]+"/g)].map(m => m[0]);
    const before = dates(readFileSync(articlePath, 'utf8'));
    try {
      execFileSync(process.execPath, ['--input-type=module', '-e', `
        const RealDate = Date;
        globalThis.Date = class extends RealDate {
          constructor(...args) { super(...(args.length ? args : ['2040-10-12T12:00:00Z'])); }
          static now() { return new RealDate('2040-10-12T12:00:00Z').getTime(); }
        };
        await import('./scripts/generate-blog.js');
      `], { cwd: ROOT, stdio: 'pipe' });
      expect(readFileSync(join(ROOT, 'public/sitemap.xml'), 'utf8')).toBe(sitemapBefore);
      expect(dates(readFileSync(articlePath, 'utf8'))).toEqual(before);
    } finally {
      execFileSync(process.execPath, ['scripts/generate-blog.js'], { cwd: ROOT, stdio: 'pipe' });
    }
  });

  it('only publishes known revision dates, matching the visible article date', () => {
    const posts = ['how-to-posts', 'comparison-posts'].flatMap(f => JSON.parse(readFileSync(join(ROOT, `scripts/blog-data/${f}.json`), 'utf8')));
    for (const post of posts) {
      const html = pages.get(`/blog/${post.slug}/`);
      const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1])['@graph'];
      const article = graph.find(x => x['@type'] === 'Article');
      expect(article.datePublished).toBe(post.publishedDate);
      // Never-revised posts carry their publication date as dateModified, and
      // every post shows that same date as "Updated" under the title.
      const modified = post.updatedDate || post.publishedDate;
      expect(article.dateModified).toBe(modified);
      expect(html).toContain(`Updated <time datetime="${modified}">`);
    }
  });

  it('delivers existing gallery images responsively and reserves screenshot dimensions', () => {
    for (const [path, html] of pages) {
      if (!path.startsWith('/blog/')) continue;
      for (const [, tag] of html.matchAll(/(<img[^>]+src="\/(?:gallery|blog-img)\/[^>]+>)/g)) {
        expect(tag, path).toMatch(/width="\d+"/);
        expect(tag, path).toMatch(/height="\d+"/);
        if (tag.includes('/gallery/')) {
          expect(tag, path).toContain('.webp');
          expect(tag, path).toContain('srcset=');
        }
      }
    }
  });

  it('does not promise credit-free exports for an email or vector PDF output', () => {
    for (const [path, html] of pages) {
      expect(html, path).not.toMatch(/email to unlock watermark-free|Watermark-free exports unlock with your email|PDFs are vector-quality/i);
    }
  });

  it('emits FAQPage markup only where a post opts in, and only as a copy of its visible FAQ', () => {
    // Removed site-wide deliberately: Google restricted FAQ rich results to
    // authoritative government and health sites in August 2023, so on a
    // commercial site the markup earns no rich result. The registry-search
    // guides (QC, ON, MB, BC and the MTO guide) opt back in (post.faqSchema) at the owner's request; the risk the
    // removal named — a second copy drifting from the visible content — is
    // what the comparison below pins.
    const posts = JSON.parse(readFileSync(join(ROOT, 'scripts/blog-data/how-to-posts.json'), 'utf8'));
    // Landing pages opt in the same way (page.faqSchema): /drill-results-map/
    // and /mining-map-software/ at the owner's request (SEO task 6).
    const landing = JSON.parse(readFileSync(join(ROOT, 'scripts/blog-data/seo-pages.json'), 'utf8'));
    const optedIn = new Set([
      ...posts.filter(p => p.faqSchema).map(p => `/blog/${p.slug}/`),
      ...landing.filter(p => p.faqSchema).map(p => `/${p.slug}/`),
    ]);
    expect([...optedIn].sort()).toEqual([
      '/blog/bc-mineral-titles-online-guide/',
      '/blog/how-to-map-bc-mineral-claims-live-registry/',
      '/blog/how-to-search-manitoba-mining-claims/',
      '/blog/how-to-search-ontario-mining-claims/',
      '/blog/how-to-search-quebec-mining-claims/',
      '/drill-results-map/',
      '/mining-map-software/',
    ]);
    for (const [path, html] of pages) {
      // /companies/<ticker>/ pages carry a four-question FAQ generated from registry fields; their
      // markup-vs-visible copy is pinned in tests/pseo-company-seo.test.js.
      const companyFaq = /^\/companies\/[^/]+\/$/.test(path) && html.includes('<div class="faq">');
      // The world map series opts in at the owner's request (page brief); the copies are pinned in
      // tests/nuclear-fuel-cycle.test.js and tests/world-map-series.test.js.
      const worldMapFaq = ['/nuclear-fuel-cycle/', '/earthquakes/', '/volcanoes/', '/copper-deposits/', '/ring-of-fire/'].includes(path);
      expect(html.includes('"FAQPage"'), `${path} FAQPage markup`).toBe(optedIn.has(path) || companyFaq || worldMapFaq);
      if (!optedIn.has(path)) continue;
      const graph = JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)[1])['@graph'];
      const faq = graph.find(x => x['@type'] === 'FAQPage');
      const visible = [...html.matchAll(/<div class="faq-q">(.*?)<\/div>\s*<div class="faq-a">(.*?)<\/div>/gs)]
        .map(m => [m[1], m[2]].map(t => t.replaceAll('&amp;', '&').replaceAll('&quot;', '"').replaceAll('&lt;', '<').replaceAll('&gt;', '>')));
      expect(faq.mainEntity.map(q => [q.name, q.acceptedAnswer.text])).toEqual(visible);
    }
  });

  it('gives every article a BreadcrumbList and an Article type', () => {
    for (const p of blogPages()) {
      if (['/blog/how-to/', '/blog/comparisons/'].includes(p)) continue;
      const html = pages.get(p);
      expect(html.includes('"BreadcrumbList"'), `${p} has no breadcrumb markup`).toBe(true);
      expect(/"@type":\s*"(Article|BlogPosting|TechArticle)"/.test(html), `${p} has no Article markup`).toBe(true);
    }
  });

  it('parses as valid JSON-LD everywhere', () => {
    for (const [path, html] of pages) {
      for (const m of html.matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)) {
        expect(() => JSON.parse(m[1]), `${path} has unparseable JSON-LD`).not.toThrow();
      }
    }
  });
});

describe('the redirect table is fully generated', () => {
  // vercel.json's redirects used to be MERGED with whatever the file already
  // held, using a source comparison to guess which rules were hand-written.
  // A rule whose entry had been deleted from redirects.json was no longer in
  // the generated set, so it looked hand-written and survived forever —
  // meaning a restored page would be added to the sitemap while Vercel kept
  // redirecting visitors away from it. assertNoRetiredCollisions could not
  // catch it either, because it reads redirects.json rather than the config.
  it('contains exactly what redirects.json and company-asset-redirects.json describe, and nothing else', () => {
    const map = JSON.parse(readFileSync(join(ROOT, 'scripts/blog-data/redirects.json'), 'utf8'));
    const expected = new Set([
      ...Object.entries(map.exact)
        .filter(([k, v]) => !k.startsWith('_') && v)
        .map(([from]) => `${from}{/}?`),
      ...map.patterns.map(p => `${p.source}{/}?`),
      ...(map.canonical || []).map(c => c.source),
      // Renamed company map images, generated by scripts/pseo/07_generate_pages.mjs.
      ...Object.entries(JSON.parse(readFileSync(join(ROOT, 'scripts/blog-data/company-asset-redirects.json'), 'utf8')))
        .filter(([k]) => !k.startsWith('_')).flatMap(([, moves]) => Object.keys(moves)),
    ]);
    const actual = new Set(redirects.map(r => r.source));
    expect([...actual].filter(s => !expected.has(s)),
      'vercel.json carries a redirect that redirects.json does not describe').toEqual([]);
    expect([...expected].filter(s => !actual.has(s)),
      'redirects.json describes a redirect that vercel.json does not carry').toEqual([]);
  });

  it('drops a rule when its entry is deleted from redirects.json', () => {
    // THE REGRESSION, exercised rather than asserted. The previous merge kept
    // any rule whose source was absent from the newly-generated set, which is
    // exactly what a deleted entry looks like — so removing an entry here left
    // the rule in vercel.json forever and a restored page would be live in the
    // sitemap while Vercel redirected visitors away from it.
    //
    // Comparing the two files after a normal run cannot catch this: the
    // generator rewrites vercel.json first, so they always agree. The only
    // honest test is to delete an entry, regenerate, and look.
    const mapPath = join(ROOT, 'scripts/blog-data/redirects.json');
    const cfgPath = join(ROOT, 'vercel.json');
    const mapBefore = readFileSync(mapPath, 'utf8');
    const cfgBefore = readFileSync(cfgPath, 'utf8');
    const VICTIM = '/blog/what-to-include-on-a-mining-claim-map';

    try {
      const map = JSON.parse(mapBefore);
      expect(map.exact[VICTIM], `${VICTIM} is not in redirects.json to begin with`).toBeTruthy();
      delete map.exact[VICTIM];
      writeFileSync(mapPath, `${JSON.stringify(map, null, 2)}\n`);
      execFileSync(process.execPath, ['scripts/generate-blog.js'], { cwd: ROOT, stdio: 'pipe' });

      const after = JSON.parse(readFileSync(cfgPath, 'utf8')).redirects;
      expect(after.some(r => r.source.startsWith(VICTIM)),
        'the rule survived its entry being deleted').toBe(false);
    } finally {
      writeFileSync(mapPath, mapBefore);
      writeFileSync(cfgPath, cfgBefore);
      execFileSync(process.execPath, ['scripts/generate-blog.js'], { cwd: ROOT, stdio: 'pipe' });
    }
  }, 60_000);

  it('keeps every rule in the source of truth, including the legacy ones', () => {
    // The five pre-existing rules were moved into redirects.json so there is
    // one place that decides what redirects exist. If they drift back out,
    // deleting them becomes impossible again.
    const map = JSON.parse(readFileSync(join(ROOT, 'scripts/blog-data/redirects.json'), 'utf8'));
    const all = JSON.stringify(map);
    for (const legacy of ['mineral-exploration-map-for-investor-deck',
      'turn-public-mineral-claim-data-into-project-map',
      'location-map-', 'target-generation-map-', 'infrastructure-map-']) {
      expect(all.includes(legacy), `${legacy} is not in redirects.json`).toBe(true);
    }
  });
});

describe('claims about jurisdiction support match the product', () => {
  // Read the product, not the copy. PROVINCES in RegistrySearch.jsx is what a
  // user actually gets, and any page promising more than it offers is sending
  // somebody to a workflow that does not exist.
  const provinces = () => {
    const src = readFileSync(join(ROOT, 'src/components/RegistrySearch.jsx'), 'utf8');
    const block = src.slice(src.indexOf('const PROVINCES = ['), src.indexOf('// U.S. federal (BLM MLRS)'));
    return [...block.matchAll(/value: '(\w+)', label: '([^']+)'[\s\S]*?modes: \[([^\]]*)\]/g)]
      .map(m => ({ value: m[1], label: m[2], modes: m[3] }));
  };

  it('does not advertise company search where the product offers none', () => {
    // Manitoba's public layer publishes no holder name, so RegistrySearch
    // gives it modes: ['number']. The company-search landing page advertised
    // "seven Canadian jurisdictions" in its meta description, which is the
    // snippet a Manitoba searcher would click.
    const withCompany = provinces().filter(p => p.modes.includes("'company'"));
    const withoutCompany = provinces().filter(p => !p.modes.includes("'company'"));
    expect(withCompany.length).toBe(6);
    expect(withoutCompany.map(p => p.label)).toEqual(['Manitoba']);

    const html = pages.get('/mining-claim-search-by-company-name/');
    const meta = /<meta name="description" content="([^"]*)"/.exec(html)[1];
    expect(/seven|all 7/i.test(meta),
      'the company-search snippet promises more jurisdictions than support company search').toBe(false);
    expect(meta).toMatch(/six/i);
    // And the page must name the exception where a reader will see it.
    expect(html).toMatch(/Manitoba/);
  });

  it('does not imply Yukon placer claims are searchable', () => {
    // The same overclaim class as Manitoba, and it survived the same way: the
    // honesty tests read the registry hub's prose, so a wrong value sitting in
    // the hub's TABLE went unnoticed. api/claims.js scopes Yukon to
    // `layerMatch: /quartz\s*claims/i` — the placer register is a separate
    // dataset this product never queries, so an empty result for a Klondike
    // placer operator means the data was not searched, not that the ground is
    // open. That is the worst possible thing to be vague about.
    const api = readFileSync(join(ROOT, 'api/claims.js'), 'utf8');
    const ytBlock = api.slice(api.indexOf('  yt: {'), api.indexOf('  yt: {') + 400);
    expect(ytBlock, 'Yukon is no longer quartz-scoped — revisit the guide and the hub table')
      .toMatch(/layerMatch:\s*\/quartz/);

    const guide = pages.get('/blog/how-to-search-yukon-quartz-claims/');
    expect(guide, 'the Yukon guide is missing').toBeTruthy();
    expect(guide).toMatch(/placer/i);
    expect(guide).toMatch(/not included|separate/i);

    // And the hub's table must not name placer as something we cover.
    const hub = pages.get('/blog/canadian-mineral-claim-registries/');
    expect(/Yukon quartz and placer claims/.test(hub),
      'the registry table still advertises placer coverage that does not exist').toBe(false);
  });

  it('never promises tenure monitoring outside British Columbia', () => {
    // Tenure Monitor is BC-only. A table row or sentence promising it for
    // Ontario would be a support claim the application cannot honour.
    const hub = pages.get('/blog/canadian-mineral-claim-registries/');
    expect(hub).toBeTruthy();
    const rows = [...hub.matchAll(/<tr>(.*?)<\/tr>/gs)].map(m => m[1]);
    for (const row of rows) {
      if (/British Columbia/.test(row)) continue;
      if (!/Ontario|Quebec|Saskatchewan|Manitoba|Newfoundland|Yukon/.test(row)) continue;
      expect(/Not yet/.test(row), `a non-BC row claims monitoring support: ${row}`).toBe(true);
    }
  });
});

describe('Exploration Maps 3D (/3d) is indexable and described', () => {
  // /3d was noindex while in private beta. It is now a search entry point, so
  // the page itself has to carry its title, canonical, cards and structured
  // data, and enough real text for a crawler that does not run WebGL.
  const html = () => readFileSync(join(ROOT, '3d', 'index.html'), 'utf8');
  const ld = () => [...html().matchAll(/<script type="application\/ld\+json">(.*?)<\/script>/gs)].map(m => JSON.parse(m[1]));

  it('carries no noindex and a self-referential canonical', () => {
    expect(html()).not.toMatch(/noindex/i);
    expect(/<link rel="canonical" href="([^"]+)"/.exec(html())?.[1]).toBe(`${SITE}/3d`);
    expect(sitemapUrls.has('/3d'), '/3d is not in the sitemap').toBe(true);
  });

  it('has a descriptive title, description and social cards with a real OG image', () => {
    const page = html();
    expect(/<title>(.*?)<\/title>/.exec(page)[1]).toMatch(/3D drill hole figure/i);
    const desc = /<meta name="description" content="([^"]+)"/.exec(page)[1];
    expect(desc).toMatch(/news releases/);
    expect(desc).toMatch(/investor presentations/);
    expect(desc.length).toBeLessThanOrEqual(160);
    for (const prop of ['og:title', 'og:description', 'og:url', 'og:image']) expect(page).toContain(`property="${prop}"`);
    for (const name of ['twitter:card', 'twitter:title', 'twitter:image']) expect(page).toContain(`name="${name}"`);
    const og = /<meta property="og:image" content="([^"]+)"/.exec(page)[1];
    const png = readFileSync(join(ROOT, 'public', og.replace(SITE, '')));
    expect(png.subarray(1, 4).toString()).toBe('PNG');
    expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([1200, 630]);
  });

  it('no page calls a product beta any more', () => {
    for (const [path, html] of pages) {
      const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ');
      expect(/\bbeta\b/i.test(text), `${path} still says beta`).toBe(false);
    }
  });

  it('describes itself as a free service (no longer beta), without an invalid SoftwareApplication', () => {
    const nodes = ld().flatMap(b => b['@graph'] || [b]);
    // Google's Software App rich result requires ratings or reviews the site
    // does not have, so a SoftwareApplication node is a rich-result error.
    expect(nodes.find(n => n['@type'] === 'SoftwareApplication')).toBeUndefined();
    const app = nodes.find(n => n['@type'] === 'Service');
    expect(app).toBeTruthy();
    expect(app.url).toBe(`${SITE}/3d`);
    expect(app.offers).toMatchObject({ '@type': 'Offer', price: '0', priceCurrency: 'USD' });
    expect(app.description).not.toMatch(/beta/i);
    expect(app.serviceType.length).toBeGreaterThan(5);
  });

  it('has one h1 and a crawlable About section that links to the guides', () => {
    const page = html();
    expect((page.match(/<h1[\s>]/g) || []).length).toBe(1);
    const about = /<section class="about"[\s\S]*?<\/section>/.exec(page)?.[0];
    expect(about, 'the About section is missing').toBeTruthy();
    // Visible content, not a cloaked block.
    expect(about).not.toMatch(/hidden|display:\s*none|sr-only/);
    expect(about).toMatch(/fictional/);
    expect(about).toMatch(/not a geological model or a mineral resource/);
    for (const [, href] of about.matchAll(/href="(\/blog\/[^"]+)"/g)) {
      expect(pages.has(href), `${href} linked from /3d does not exist`).toBe(true);
    }
  });
});

describe('the 3D and Teams launch guides', () => {
  const NEW = [
    'how-to-make-a-3d-drill-hole-figure',
    'copper-equivalent-cueq-formula-calculator',
    'grade-shells-from-drill-assays',
    'drill-hole-cross-sections-vs-3d-block-figures',
    'how-to-show-assays-pending-drill-holes',
    'investor-map-figure-design-junior-mining',
    'exploration-maps-3d-vs-leapfrog-viewer-geoscience-analyst',
  ];
  const words = (html) => {
    const article = /<article>([\s\S]*?)<\/article>/.exec(html)[1]
      .replace(/<p class="breadcrumb">[\s\S]*?<\/p>/, '')
      .replace(/<div class="inline-cta">[\s\S]*?<\/a>\s*<\/div>/g, '');
    return article.replace(/<[^>]+>/g, ' ').split(/\s+/).filter(w => /[A-Za-z0-9]/.test(w)).length;
  };

  it.each(NEW)('%s is a substantial, listed article', (slug) => {
    const html = pages.get(`/blog/${slug}/`);
    expect(html, `${slug} was not generated`).toBeTruthy();
    expect(sitemapUrls.has(`/blog/${slug}/`)).toBe(true);
    const n = words(html);
    expect(n, `${slug} has ${n} words`).toBeGreaterThanOrEqual(900);
    expect(n, `${slug} has ${n} words`).toBeLessThanOrEqual(1800);
    expect(/<meta name="description" content="([^"]+)"/.exec(html)[1].length).toBeLessThanOrEqual(160);
    expect(html).toContain('class="faq-section"');
  });

  it('links the new guides to each other and to the products', () => {
    for (const slug of NEW) {
      const html = pages.get(`/blog/${slug}/`);
      const siblings = NEW.filter(s => s !== slug && html.includes(`href="/blog/${s}/"`));
      expect(siblings.length, `${slug} links to only ${siblings.length} sibling guides`).toBeGreaterThanOrEqual(2);
    }
    expect(pages.get('/blog/investor-map-figure-design-junior-mining/')).toContain('href="/teams/');
    expect(pages.get('/blog/copper-equivalent-cueq-formula-calculator/')).toContain('href="/3d');
  });

  it('is linked from the related existing guides', () => {
    expect(pages.get('/blog/how-to-make-a-drill-results-map/')).toContain('href="/blog/how-to-make-a-3d-drill-hole-figure/"');
    expect(pages.get('/blog/how-to-create-exploration-map-investor-presentation/')).toContain('href="/blog/investor-map-figure-design-junior-mining/"');
    expect(pages.get('/blog/how-to-create-ni-43-101-compliant-map/')).toContain('href="/blog/how-to-show-assays-pending-drill-holes/"');
  });

  it('uses renders of the fictional sample, never a real company', () => {
    for (const slug of NEW) {
      const html = pages.get(`/blog/${slug}/`);
      for (const [, src] of html.matchAll(/<img[^>]+src="([^"]+)"/g)) {
        expect(src, `${slug} uses an image outside the sample renders and gallery`).toMatch(/^\/(blog-img\/3d|gallery|landing\/tiles|3d)\//); // fictional sample renders and demo screenshots
        expect(existsSync(join(ROOT, 'public', src)), `${src} is missing`).toBe(true);
      }
    }
  });

  it('keeps the regulatory caveats on the pages that need them', () => {
    expect(pages.get('/blog/how-to-show-assays-pending-drill-holes/')).toMatch(/not legal or regulatory advice/);
    expect(pages.get('/blog/how-to-show-assays-pending-drill-holes/')).toMatch(/Qualified Person/);
    expect(pages.get('/blog/grade-shells-from-drill-assays/')).toMatch(/not a geological model or mineral resource/);
    expect(pages.get('/blog/copper-equivalent-cueq-formula-calculator/')).toMatch(/Qualified Person/);
  });

  it('agrees with the calculator: CuEq factor 0.864 at the stated assumptions', async () => {
    const { eqFactors } = await import('../src/three-d/metal-eq.js');
    const [au] = eqFactors({ metal: 'Cu', unit: '%', price: 4.5, recovery: 90 }, [{ metal: 'Au', unit: 'g/t', price: 3000, recovery: 80 }]);
    expect(au.factor.toFixed(3)).toBe('0.864');
    expect(pages.get('/blog/copper-equivalent-cueq-formula-calculator/')).toContain('0.864');
  });
});

describe('crawl and discovery files', () => {
  it('lets crawlers reach /3d, /teams/ and the guides', () => {
    const robots = readFileSync(join(ROOT, 'public', 'robots.txt'), 'utf8');
    expect(robots).toContain('Allow: /');
    expect(robots).not.toMatch(/^Disallow:\s*\/(3d|teams|blog)?\s*$/m);
  });

  it('describes /3d, /teams/ and the new guides in llms.txt', () => {
    const llms = readFileSync(join(ROOT, 'public', 'llms.txt'), 'utf8');
    expect(llms).toContain(`${SITE}/3d`);
    expect(llms).toContain(`${SITE}/teams/`);
    for (const [, path] of llms.matchAll(/https:\/\/www\.explorationmaps\.com(\/blog\/[^)\s]+\/)/g)) {
      expect(pages.has(path), `llms.txt links to ${path}, which does not exist`).toBe(true);
    }
  });

  it('serves the IndexNow key file that the submit script uses', () => {
    const script = readFileSync(join(ROOT, 'scripts', 'indexnow-submit.mjs'), 'utf8');
    const key = /const KEY = '([0-9a-f]+)'/.exec(script)?.[1];
    expect(key).toMatch(/^[0-9a-f]{32}$/);
    expect(readFileSync(join(ROOT, 'public', `${key}.txt`), 'utf8').trim()).toBe(key);
    expect(script).toContain("const HOST = 'www.explorationmaps.com'");
  });
});
