#!/usr/bin/env node
// Audits the built site (dist/) page by page: robots, canonical, title and
// description length, OG/Twitter tags, JSON-LD types, word count, outgoing
// internal links and sitemap membership. Run after `npm run build`.
//   node scripts/seo/audit-pages.mjs [--json] [--only=/path/]
import { readFileSync, readdirSync, statSync, existsSync } from 'fs';
import { join, relative } from 'path';

const DIST = join(process.cwd(), 'dist');
const SITE = 'https://www.explorationmaps.com';
const args = process.argv.slice(2);
const only = (args.find((a) => a.startsWith('--only=')) || '').slice(7);

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (name === 'assets') continue;
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.html')) out.push(p);
  }
  return out;
}

const sitemapUrls = new Set();
for (const f of ['sitemap.xml', 'sitemap-companies.xml']) {
  const p = join(DIST, f);
  if (!existsSync(p)) continue;
  for (const m of readFileSync(p, 'utf8').matchAll(/<loc>([^<]+)<\/loc>/g)) sitemapUrls.add(m[1].replace(SITE, ''));
}

const attr = (html, re) => (html.match(re) || [])[1];
const metaName = (html, n) => attr(html, new RegExp(`<meta[^>]+name=["']${n}["'][^>]+content=["']([^"']*)["']`, 'i'))
  ?? attr(html, new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+name=["']${n}["']`, 'i'));
const metaProp = (html, n) => attr(html, new RegExp(`<meta[^>]+property=["']${n}["'][^>]+content=["']([^"']*)["']`, 'i'))
  ?? attr(html, new RegExp(`<meta[^>]+content=["']([^"']*)["'][^>]+property=["']${n}["']`, 'i'));
const decode = (s) => (s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&middot;/g, '·').replace(/&mdash;/g, '—').replace(/&ndash;/g, '–');

function words(html) {
  const body = (html.match(/<body[^>]*>([\s\S]*)<\/body>/i) || [, html])[1]
    .replace(/<script[\s\S]*?<\/script>/gi, ' ').replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<(nav|header|footer)[\s\S]*?<\/\1>/gi, ' ').replace(/<[^>]+>/g, ' ');
  return decode(body).split(/\s+/).filter((w) => /[A-Za-z0-9]/.test(w)).length;
}

const rows = [];
for (const file of walk(DIST)) {
  let path = '/' + relative(DIST, file).replace(/index\.html$/, '').replace(/\\/g, '/');
  if (only && path !== only) continue;
  const html = readFileSync(file, 'utf8');
  const title = decode(attr(html, /<title>([\s\S]*?)<\/title>/i) || '').trim();
  const desc = decode(metaName(html, 'description') || '');
  const robots = metaName(html, 'robots') || '';
  const canonical = attr(html, /<link[^>]+rel=["']canonical["'][^>]+href=["']([^"']+)["']/i) || attr(html, /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']canonical["']/i) || '';
  const ld = [...html.matchAll(/<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)].map((m) => {
    try { const j = JSON.parse(m[1]); const list = Array.isArray(j) ? j : j['@graph'] || [j]; return list.map((x) => x['@type']).flat().join('+'); } catch { return 'INVALID'; }
  });
  const links = [...html.replace(/<(nav|header|footer)[\s\S]*?<\/\1>/gi, '').matchAll(/<a[^>]+href=["']([^"'#]+)/gi)].map((m) => m[1]).filter((h) => h.startsWith('/') || h.startsWith(SITE));
  rows.push({
    path, words: words(html), robots, canonical: canonical.replace(SITE, ''), title, titleLen: title.length, desc, descLen: desc.length,
    og: Boolean(metaProp(html, 'og:title')), ogImage: Boolean(metaProp(html, 'og:image')), twitter: metaName(html, 'twitter:card') || '',
    ld: ld.join(','), bodyLinks: new Set(links).size, inSitemap: sitemapUrls.has(path),
    dateModified: attr(html, /"dateModified"\s*:\s*"([^"]+)"/) || '',
  });
}
rows.sort((a, b) => a.path.localeCompare(b.path));
if (args.includes('--json')) { console.log(JSON.stringify(rows, null, 1)); process.exit(0); }
console.log(['path', 'words', 'robots', 'canon', 'tLen', 'dLen', 'og', 'tw', 'ld', 'links', 'sitemap'].join('\t'));
for (const r of rows) console.log([r.path, r.words, r.robots || '-', r.canonical === r.path ? '=' : r.canonical || 'NONE', r.titleLen, r.descLen, r.og ? 'y' : 'N', r.twitter || 'N', r.ld || '-', r.bodyLinks, r.inSitemap ? 'y' : 'N'].join('\t'));
const missing = [...sitemapUrls].filter((u) => !rows.some((r) => r.path === u));
if (missing.length) console.log('\nIn sitemap but no built page:', missing.join(' '));
