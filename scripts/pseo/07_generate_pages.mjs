#!/usr/bin/env node
// 07 — Generate the static /companies/ pages + hubs + sitemap-companies.xml.
//
//   node scripts/pseo/07_generate_pages.mjs                 # tickers in publish_batch.txt
//   node scripts/pseo/07_generate_pages.mjs --all           # every matched ticker
//   node scripts/pseo/07_generate_pages.mjs --fixture       # fixture run (noindex, no sitemap)
//   node scripts/pseo/07_generate_pages.mjs --from-assets --data-date=2026-09-01
//       # rebuild the published pages from the committed claim geometry
//       # (public/companies-assets/*.geojson) after a template change, without a
//       # registry pull. --data-date is the snapshot date those claims came from.
//
// Same static-HTML pattern as scripts/generate-blog.js — fully indexable pages
// on the main domain under /companies/, no framework. Rollout batching is the
// publish_batch.txt allowlist (never bulk-publish all 1,250 at once).

import fs from 'node:fs';
import path from 'node:path';
import { resolvePaths, SITE, SITE_NAME, PAGES } from './config.mjs';
import { readCsv, esc, fmtHa, centroidOf, haversineKm, todayIso, isExpired, geojsonBounds } from './lib.mjs';
import { loadCompanyFacts, aboutLine, projectsFor, loadSnapshots, recordSnapshot, changeLine } from './companyExtras.mjs';
import { mapAssetFiles, legacyAssetFiles, adoptRenderedAssets, loadMapNeighbours, mapWording, MAP_SIZE, OG_SIZE } from './companyImages.mjs';
import { claimsAtAGlance, checkLinks, companyStats, hubTable, REGISTRY_GUIDE, companyFacts, buildTitle, buildDescription, directAnswer, buildFaq, shortName } from './companyCopy.mjs';

const args = process.argv.slice(2);
const FIXTURE = args.includes('--fixture');
const ALL = args.includes('--all');
const FROM_ASSETS = args.includes('--from-assets');
const DATA_DATE = (args.find((a) => a.startsWith('--data-date=')) || '').slice(12);
if (FROM_ASSETS && !/^\d{4}-\d{2}-\d{2}$/.test(DATA_DATE)) {
  console.error('--from-assets needs --data-date=YYYY-MM-DD (the registry snapshot the committed geometry came from).');
  process.exit(1);
}
const PATHS = resolvePaths(FIXTURE);

const REGISTRY_BY_PROV = {
  BC: { name: 'BC Mineral Titles Online', url: 'https://www.mtonline.gov.bc.ca/mtov/home' },
  ON: { name: 'Ontario MLAS', url: 'https://www.lioapplications.lrc.gov.on.ca/MLAS/Index.html?viewer=MLAS.MLAS&locale=en-CA' },
};
const PROV_NAME = { BC: 'British Columbia', ON: 'Ontario' };

const CSS = `
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Source Sans 3','Segoe UI',system-ui,-apple-system,sans-serif;color:#18212e;background:#fafbfd;line-height:1.6}
a{color:#142126;text-decoration:underline;text-decoration-color:#c6cecf;text-underline-offset:3px}a:hover{text-decoration-color:#c65322}
.nav{display:flex;align-items:center;justify-content:space-between;padding:0 24px;height:58px;border-bottom:1px solid #dde3e3;background:#fff;position:sticky;top:0;z-index:50}
.nav-brand{display:flex;align-items:center;gap:8px;font-weight:750;font-size:15px;color:#0f1b2d}
.nav-cta{background:#142126;color:#fff;padding:8px 16px;border-radius:8px;font-size:13px;font-weight:650;white-space:nowrap}
.nav-cta:hover{background:#2c3d42;text-decoration:none}
.wrap{max-width:960px;margin:0 auto;padding:36px 22px 70px}
.crumb{font-size:12.5px;color:#5f6e72;margin-bottom:16px}
.crumb a{color:#5f6e72}
h1{font-size:clamp(22px,3.4vw,32px);line-height:1.15;letter-spacing:-.02em;margin-bottom:10px}
.sub{color:#5f6e72;font-size:15px;max-width:70ch;margin-bottom:8px}
.updated{font-size:12px;color:#5f6e72;margin-bottom:22px}
.map-card{background:#fff;border:1px solid #dde3e3;border-radius:14px;overflow:hidden;box-shadow:0 10px 32px -14px rgba(15,27,45,.15);margin-bottom:14px}
.map-card img,.map-card object{display:block;width:100%;height:auto}
figure.map-card figcaption{padding:10px 16px 12px;font-size:13px;color:#45566a;border-top:1px solid #eef2f7}
.map-actions{display:flex;gap:10px;flex-wrap:wrap;margin:0 0 30px}
.btn{display:inline-flex;align-items:center;gap:7px;border-radius:9px;font-weight:640;font-size:13.5px;padding:9px 16px;border:1px solid transparent}
.btn-primary{background:#142126;color:#fff}.btn-primary:hover{background:#2c3d42;text-decoration:none}
.btn-ghost{background:#fff;color:#18212e;border-color:#d4dce7}.btn-ghost:hover{border-color:#aebccf;text-decoration:none}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px;margin:0 0 30px}
.stat{background:#fff;border:1px solid #dde3e3;border-radius:11px;padding:14px 16px}
.stat b{display:block;font-size:21px;letter-spacing:-.01em;font-variant-numeric:tabular-nums}
.stat span{font-size:12px;color:#5f6e72}
h2{font-size:18px;letter-spacing:-.01em;margin:34px 0 12px}
table{width:100%;border-collapse:collapse;font-size:13px;background:#fff;border:1px solid #dde3e3;border-radius:10px;overflow:hidden}
th{background:#f3f6fa;text-align:left;padding:9px 12px;font-weight:650;color:#45566a;border-bottom:1px solid #dde3e3}
td{padding:8px 12px;border-bottom:1px solid #eef2f7;font-variant-numeric:tabular-nums}
tr:last-child td{border-bottom:none}
.tbl-wrap{overflow-x:auto;border-radius:10px}
.answer{color:#18212e;font-size:16px;margin-bottom:10px}
table.facts th[scope=row]{width:34%;background:#f3f6fa;border-bottom:1px solid #eef2f7}
.sr{position:absolute;width:1px;height:1px;overflow:hidden;clip:rect(0 0 0 0);white-space:nowrap}
.faq h3{font-size:15px;margin:18px 0 4px}
.faq p{color:#2c3d42;font-size:14.5px;max-width:70ch}
.claim-cta{display:flex;align-items:center;justify-content:space-between;gap:16px;flex-wrap:wrap;background:linear-gradient(135deg,#f6f8f7,#f6f8f7);border:1px solid #c7d7fe;border-radius:12px;padding:16px 20px;margin:30px 0}
.claim-cta b{font-size:15px}
.claim-cta .logo-cta{flex-basis:100%;font-size:13px;color:#5f6e72;margin-top:-4px}
.about{font-size:14.5px;color:#18212e;max-width:75ch;margin:-12px 0 22px}
.about .src{display:block;font-size:12.5px;color:#5f6e72}
.co-logo{display:block;max-height:40px;width:auto;margin-bottom:8px}
.co-update{background:#fff8eb;border:1px solid #f1d39a;border-radius:10px;padding:12px 16px;font-size:14px;margin:-8px 0 22px}
.co-update b{display:block;font-size:12px;letter-spacing:.04em;text-transform:uppercase;color:#8a5a00}
.change{font-weight:600}
.claim-cta span{display:block;font-size:13px;color:#5f6e72}
.neigh{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:12px}
.neigh a{background:#fff;border:1px solid #dde3e3;border-radius:11px;padding:13px 15px;display:block}
.neigh a:hover{border-color:#142126;text-decoration:none}
.neigh b{display:block;font-size:13.5px;color:#0f1b2d}
.neigh span{font-size:12px;color:#5f6e72}
.disclaimer{background:#faf5ea;border-left:4px solid #9a6715;border-radius:0 10px 10px 0;padding:13px 16px;font-size:13px;color:#57534e;line-height:1.65;margin:34px 0}
.footer{border-top:1px solid #dde3e3;padding:26px 22px;text-align:center;font-size:12.5px;color:#5f6e72;background:#fff}
.footer a{color:#5f6e72}
.glance{font-size:15px;max-width:72ch;margin-bottom:6px}
.check-list{list-style:none;display:flex;flex-wrap:wrap;gap:8px 18px;font-size:14px}
.hub-list{columns:3;column-gap:26px;font-size:14px}
.hub-list+.glance{margin-top:12px}
.hub-list li{margin-bottom:7px;break-inside:avoid;list-style:none}
@media(max-width:700px){.hub-list{columns:1}}
`;

// ogMeta: { width, height, alt, type } for a page-specific share image; the site default carries none.
function shell({ title, description, canonical, ogImage, ogMeta = null, schema, body, noindex }) {
  const ogExtra = ogImage && ogMeta ? `
<meta property="og:image:type" content="${esc(ogMeta.type)}">
<meta property="og:image:width" content="${ogMeta.width}">
<meta property="og:image:height" content="${ogMeta.height}">
<meta property="og:image:alt" content="${esc(ogMeta.alt)}">` : '';
  const twExtra = ogImage && ogMeta ? `
<meta name="twitter:image:alt" content="${esc(ogMeta.alt)}">` : '';
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${esc(canonical)}">
${noindex ? '<meta name="robots" content="noindex,follow">' : ''}
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${esc(canonical)}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="${esc(SITE_NAME)}">
<meta property="og:image" content="${esc(ogImage || `${SITE}/og-image.png`)}">${ogExtra}
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${esc(ogImage || `${SITE}/og-image.png`)}">${twExtra}
${schema ? `<script type="application/ld+json">${JSON.stringify(schema)}</script>` : ''}
<style>${CSS}</style>
<!-- Google tag (gtag.js) — the config lives in /gtag-init.js rather than inline
     because our CSP is script-src 'self' with no 'unsafe-inline'. -->
<script async src="https://www.googletagmanager.com/gtag/js?id=AW-18358773663"></script>
<script defer src="/gtag-init.js"></script>
<script src="https://analytics.ahrefs.com/analytics.js" data-key="Nj1JOEhHV5bRKYBBoUJVVg" async></script>
<script defer src="/acquisition.js"></script>
</head>
<body>
<nav class="nav">
  <a class="nav-brand" href="/">
    <svg width="20" height="20" viewBox="0 0 480 520" fill="none" aria-hidden="true"><path fill="#142126" d="M60 40H180V85H410V250H445V480H30V385H60Z"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M18 180H132L205 250H240V325L320 400V490"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M205 250L260 195"/><rect x="250" y="145" width="90" height="90" fill="#ffffff"/><rect x="273" y="168" width="44" height="44" fill="#c65322"/></svg>
    ${esc(SITE_NAME)}
  </a>
  <a class="nav-cta" href="/">Start Mapping</a>
</nav>
${body}
<footer class="footer">
  <p><a href="/">Home</a> · <a href="/companies/">Companies</a> · <a href="/blog/">Guides</a> · <a href="/about/">About</a> · <a href="/privacy/">Privacy</a></p>
  <p style="margin-top:6px">© ${new Date().getFullYear()} ${esc(SITE_NAME)}</p>
</footer>
</body>
</html>`;
}

function companyPage({ iss, claims, neighbours, updated, owners = [], bounds = null, facts = null, change = null, drawn = null }) {
  const provs = [...new Set(claims.map((c) => c.province))];
  const provNames = provs.map((p) => PROV_NAME[p] || p).join(' and ');
  // Some registries (Ontario MLAS) don't publish a claim area and the polygon
  // can be missing, so an area of 0 means "unknown", not a zero-hectare claim.
  // Sum only known areas, and phrase the total so unknowns aren't misrepresented.
  const hasArea = (c) => Number(c.area_ha) > 0;
  const knownArea = claims.filter(hasArea);
  const totalHa = knownArea.reduce((a, c) => a + Number(c.area_ha), 0);
  const allAreasKnown = knownArea.length === claims.length;
  const totalHaStat = knownArea.length === 0 ? '—'
    : allAreasKnown ? fmtHa(totalHa) : `${fmtHa(totalHa)}+`;
  const registries = provs.map((p) => REGISTRY_BY_PROV[p]).filter(Boolean);
  const url = `${SITE}/companies/${iss.ticker.toLowerCase()}/`;
  const mapSvg = `/companies-assets/${iss.ticker}.svg`;
  // The relief map from 06b_render_company_maps.py when it exists (1600x1000 + an 800 px srcset), else the plain SVG from 06.
  // 06b writes [TICKER]-map.webp; the published files carry descriptive names (company, ticker, province).
  const files = mapAssetFiles(iss, provs);
  adoptRenderedAssets(PATHS.assetsOut, iss.ticker, files);
  const has = (name) => fs.existsSync(path.join(PATHS.assetsOut, name));
  const hasReliefMap = has(files.map) && has(files.map800);
  const wording = mapWording({ iss, provs, drawn: hasReliefMap ? drawn : [], projects: projectsFor(facts, provs), registryNames: registries.map((r) => r.name).join(' and '), dataDate: updated });
  const mapAlt = wording.alt;
  // The page column is 960 px wide with 22 px side padding, so the map never shows wider than 916 px.
  const mapImg = hasReliefMap
    ? `<img src="/companies-assets/${files.map}" srcset="/companies-assets/${files.map800} 800w, /companies-assets/${files.map} 1600w" sizes="(max-width: 960px) calc(100vw - 44px), 916px" width="${MAP_SIZE.width}" height="${MAP_SIZE.height}" alt="${esc(mapAlt)}" loading="eager" fetchpriority="high" decoding="async">`
    : `<img src="${mapSvg}" alt="${esc(mapAlt)}" loading="eager">`;
  const captionHtml = `${esc(wording.lead)}${wording.projectLines.length ? ` ${esc(wording.projectLines.join(' '))}` : ''}${wording.shown.length ? ` Neighbouring claim holders shown: ${wording.shown.map((n) => `<a href="/companies/${n.ticker.toLowerCase()}/">${esc(shortName(n.company))} claims map</a>`).join(', ')}${wording.more ? ` and ${wording.more} other${wording.more === 1 ? '' : 's'}` : ''}.` : ''}${esc(wording.src)}`;
  // Share image: the 1200x630 version of the same map (06b). Falls back to the older 06 raster, then the
  // site default, so a page never links a missing image.
  const ogPng = has(files.og) ? `${SITE}/companies-assets/${files.og}`
    : has(`${iss.ticker}-og.png`) ? `${SITE}/companies-assets/${iss.ticker}-og.png` : null;
  const ogMeta = ogPng ? { ...OG_SIZE, alt: mapAlt, type: ogPng.endsWith('.jpg') ? 'image/jpeg' : 'image/png' } : null;
  const f = companyFacts(claims);
  const registryNames = registries.map((r) => r.name).join(' and ');
  const title = buildTitle(iss, f);
  const description = buildDescription(iss, f, registryNames, updated);
  const answerText = directAnswer(iss, f, registryNames, updated);
  // The same sentence with the registry name(s) linked.
  let answerHtml = esc(answerText);
  for (const r of registries) answerHtml = answerHtml.replace(esc(r.name), `<a href="${esc(r.url)}" rel="nofollow noopener">${esc(r.name)}</a>`);
  const faq = buildFaq(iss, f, registryNames, updated, bounds);
  const short = shortName(iss.company);
  const mapUrl = hasReliefMap ? `${SITE}/companies-assets/${files.map}` : `${SITE}${mapSvg}`;
  const provHubs = provs.map((p) => (p === 'BC' ? { href: '/companies/bc/', label: 'BC claim holders' } : p === 'ON' ? { href: '/companies/#ontario', label: 'Ontario claim holders' } : null)).filter(Boolean);
  const nearest = neighbours[0];
  const expiryLine = f.earliest
    ? `The earliest good-to date is ${f.earliest}${f.earliestCount > 1 ? ` (${f.earliestCount} claims)` : ''}${f.latest !== f.earliest ? `, and the latest is ${f.latest}` : ''}.`
    : 'The registry record shows no good-to date for these claims.';
  const sourceLinks = registries.map((r) => `<a href="${esc(r.url)}" rel="nofollow noopener">${esc(r.name)}</a>`).join(' and ');
  const keyFacts = [
    owners.length ? ['Registered owner (as in registry)', esc(owners.join('; '))] : null,
    ['Mineral claims', String(claims.length)],
    ['Total area', knownArea.length === 0 ? 'Not published by the registry' : `${totalHaStat} ha${allAreasKnown ? '' : ` (known areas only, ${knownArea.length} of ${claims.length} claims)`}`],
    ['Province', esc(provNames)],
    ['Earliest good-to date', esc(f.earliest || '—')],
    ['Latest good-to date', esc(f.latest || '—')],
    nearest ? ['Nearest other company in this directory', `<a href="/companies/${nearest.ticker.toLowerCase()}/">${esc(nearest.company)}</a> (${esc(nearest.exchange)}: ${esc(nearest.ticker)}), about ${Math.round(nearest.km)} km away`] : null,
    facts?.website ? [facts.websiteIsSuccessor ? 'Successor company website' : 'Company website', `<a href="${esc(facts.website)}" rel="noopener">${esc(facts.website.replace(/^https:\/\/(www\.)?/, '').replace(/\/$/, ''))}</a>`] : null,
    ...Object.entries(projectsFor(facts, provs)).map(([prov, p]) => [`${prov} projects (company-reported)`, `${esc(p.join(', '))} (<a href="${esc(facts.sourceUrl)}" rel="noopener">company website</a>, checked ${esc(facts.checked)})`]),
    ['Data date', esc(updated)],
    ['Source', sourceLinks],
  ].filter(Boolean);
  const keyFactsHtml = `<div class="tbl-wrap"><table class="facts"><caption class="sr">Key facts for ${esc(short)}</caption><tbody>
${keyFacts.map(([k, v]) => `      <tr><th scope="row">${esc(k)}</th><td>${v}</td></tr>`).join('\n')}
  </tbody></table></div>`;

  const about = aboutLine(short, facts, provs);
  const aboutHtml = about ? `  <p class="about">${facts.logo ? `<img class="co-logo" src="${esc(facts.logo)}" alt="${esc(short)} logo" width="120" height="40" loading="lazy">` : ''}${esc(about)} <span class="src">Source: <a href="${esc(facts.sourceUrl)}" rel="noopener">company website</a>, ${esc(facts.checked)}.</span></p>\n` : '';
  const statusHtml = facts?.statusNote ? `  <div class="co-update" role="note"><b>Company update</b> ${esc(facts.statusNote)} <a href="${esc(facts.statusSource)}" rel="noopener">Source</a>.</div>\n` : '';
  const exportCopy = PAGES.showPricing ? PAGES.pricedExportCopy : PAGES.freeExportCopy;
  // Soonest good-to date first (then claim ID), so the order is stable however the claims were loaded.
  const tableOrder = [...claims].sort((a, b) => String(a.good_to_date || '9999').localeCompare(String(b.good_to_date || '9999'))
    || String(a.claim_id).localeCompare(String(b.claim_id), 'en', { numeric: true }));
  const claimRows = tableOrder.slice(0, PAGES.claimsTableMax).map((c) => `
      <tr><td>${esc(c.claim_id)}</td><td>${esc(c.claim_name || '—')}</td><td>${hasArea(c) ? fmtHa(c.area_ha) : '—'}</td><td>${esc(c.good_to_date || '—')}</td><td>${esc(c.province)}</td></tr>`).join('');

  const neighHtml = neighbours.length ? `
  <h2>Who holds neighbouring claims?</h2>
  <div class="neigh">
    ${neighbours.map((n) => `<a href="/companies/${n.ticker.toLowerCase()}/"><b>${esc(n.company)} claims map</b><span>${esc(n.exchange)}: ${esc(n.ticker)} · ~${Math.round(n.km)} km away</span></a>`).join('\n    ')}
  </div>` : '';

  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      // tickerSymbol belongs to Corporation; on Organization it fails
      // schema.org validation.
      {
        '@type': 'Corporation', '@id': `${url}#company`, name: iss.company, tickerSymbol: `${iss.exchange}:${iss.ticker}`,
        ...(facts?.website && !facts.websiteIsSuccessor ? { url: facts.website, sameAs: [facts.website] } : {}),
        ...(facts?.logo ? { logo: `${SITE}${facts.logo}` } : {}),
      },
      {
        '@type': 'WebPage', '@id': url, url, name: title, dateModified: updated,
        about: { '@id': `${url}#company` },
        primaryImageOfPage: { '@id': `${url}#map` },
      },
      {
        '@type': 'Dataset',
        name: `${iss.company} mineral claims`,
        description,
        url,
        about: { '@id': `${url}#company` },
        creator: { '@type': 'Organization', name: SITE_NAME, url: SITE },
        dateModified: updated,
        temporalCoverage: updated,
        // The registry is the source of the records, not a licence for them.
        isBasedOn: registries.map((r) => r.url),
        spatialCoverage: {
          '@type': 'Place',
          name: provNames,
          ...(bounds ? { geo: { '@type': 'GeoShape', box: `${bounds.minLat.toFixed(4)} ${bounds.minLng.toFixed(4)} ${bounds.maxLat.toFixed(4)} ${bounds.maxLng.toFixed(4)}` } } : {}),
        },
        image: { '@id': `${url}#map` },
      },
      {
        '@type': 'ImageObject',
        '@id': `${url}#map`,
        contentUrl: mapUrl,
        url: mapUrl,
        name: wording.title,
        caption: wording.caption,
        description: mapAlt,
        representativeOfPage: true,
        ...(hasReliefMap ? { ...MAP_SIZE, encodingFormat: 'image/webp', thumbnailUrl: `${SITE}/companies-assets/${files.map800}` } : { encodingFormat: 'image/svg+xml' }),
        creditText: SITE_NAME,
        creator: { '@type': 'Organization', name: SITE_NAME, url: SITE },
        contentLocation: { '@type': 'Place', name: provNames },
      },
      {
        '@type': 'FAQPage',
        '@id': `${url}#faq`,
        mainEntity: faq.map(({ q, a }) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })),
      },
    ],
  };

  const body = `
<div class="wrap">
  <p class="crumb"><a href="/">Home</a> › <a href="/companies/">Companies</a> › ${provHubs.map((h) => `<a href="${h.href}">${esc(h.label)}</a> › `).join('')}${esc(iss.ticker)}</p>
  <h1>${esc(iss.company)} (${esc(iss.exchange)}: ${esc(iss.ticker)}) — Mineral Claims Map</h1>
  <p class="sub answer">${answerHtml}</p>
  <p class="updated">Claims updated <time datetime="${esc(updated)}">${esc(updated)}</time></p>
${statusHtml}${aboutHtml}
  <h2>Where are ${esc(short)}'s claims?</h2>
  <figure class="map-card">${mapImg}<figcaption>${captionHtml}</figcaption></figure>
  <div class="map-actions">
    <a class="btn btn-primary" href="/?claims=${encodeURIComponent(iss.ticker)}&amp;company=${encodeURIComponent(iss.company)}&amp;region=${encodeURIComponent((provs[0] || '').toLowerCase())}&amp;utm_source=companies&amp;utm_campaign=${encodeURIComponent(iss.ticker)}">Open this company's claims map →</a>
    <a class="btn btn-ghost" href="/?claims=${encodeURIComponent(iss.ticker)}&amp;company=${encodeURIComponent(iss.company)}&amp;region=${encodeURIComponent((provs[0] || '').toLowerCase())}&amp;utm_source=companies&amp;utm_campaign=${encodeURIComponent(iss.ticker)}-export">${esc(exportCopy)}</a>
  </div>

  <p class="updated">Choose the investor layout, export a PNG, or save an editable copy to your account. On mobile, preview the map first and save on this device before continuing on desktop. <a href="/about/">About Exploration Maps</a> · <a href="/privacy/">Privacy</a></p>

  <div class="stats">
    <div class="stat"><b>${claims.length}</b><span>Mineral claims</span></div>
    <div class="stat"><b>${totalHaStat}</b><span>Total hectares${allAreasKnown ? '' : ' (known)'}</span></div>
    <div class="stat"><b>${provs.join(', ')}</b><span>Province${provs.length > 1 ? 's' : ''}</span></div>
    <div class="stat"><b>${esc(nextExpiry(claims))}</b><span>Earliest good-to date</span></div>
  </div>

  <div class="claim-cta">
    <div><b>Is this your company?</b><span>Save an editable copy to your free account. Customize the map and download a PNG with credit; Pro removes the credit.</span></div>
    <a class="btn btn-primary" href="/?claims=${encodeURIComponent(iss.ticker)}&amp;company=${encodeURIComponent(iss.company)}&amp;claim=1&amp;utm_source=companies&amp;utm_medium=claim_cta&amp;utm_campaign=${encodeURIComponent(iss.ticker)}">Save an editable copy</a>
    <p class="logo-cta"><a href="mailto:${PAGES.correctionEmail}?subject=${encodeURIComponent(`Add our logo: ${iss.ticker}`)}">Add your logo and project links to this page</a></p>
  </div>

  <h2>Claims at a glance</h2>
  ${keyFactsHtml}
  <p class="glance">${esc(claimsAtAGlance(claims, updated))}</p>
  ${change ? `<p class="glance change">${esc(change)}</p>` : ''}

  <h2>When do the claims expire?</h2>
  <p class="glance">${esc(expiryLine)} Good-to dates are from ${sourceLinks} on ${esc(updated)}.</p>

  <h2>Claim list</h2>
  <p class="glance">Every claim with its area and good-to date, soonest first.</p>
  <div class="tbl-wrap">
  <table>
    <thead><tr><th>Claim ID</th><th>Name</th><th>Area (ha)</th><th>Good-to date</th><th>Province</th></tr></thead>
    <tbody>${claimRows}
    </tbody>
  </table>
  </div>
  ${claims.length > PAGES.claimsTableMax ? `<p class="updated">Showing first ${PAGES.claimsTableMax} of ${claims.length} claims — open the interactive version for the full list.</p>` : ''}

  ${neighHtml}

  <h2>Frequently asked questions</h2>
  <div class="faq">
    ${faq.map(({ q, a }) => `<h3>${esc(q)}</h3>\n    <p>${esc(a)}</p>`).join('\n    ')}
  </div>
  <p class="glance">${provHubs.map((h) => `<a href="${h.href}">All ${esc(h.label)} in this directory</a>`).join(' · ')}</p>

  <h2>Check these claims yourself</h2>
  <ul class="check-list">
    ${checkLinks(provs).map((l) => `<li><a href="${l.href}">${esc(l.label)}</a></li>`).join('\n    ')}
  </ul>

  <div class="disclaimer">
    Data: ${registries.map((r) => esc(r.name)).join(' and ')}, ${esc(updated)}.
    <a href="mailto:${PAGES.correctionEmail}?subject=${encodeURIComponent(`Data correction: ${iss.ticker}`)}">Report an error</a>.
  </div>
</div>`;

  return {
    html: shell({ title, description, canonical: url, ogImage: ogPng, ogMeta, schema, body, noindex: FIXTURE || claims.length < PAGES.minIndexableClaims }),
    image: hasReliefMap ? { loc: mapUrl, title: wording.title, caption: wording.caption, files } : null,
  };
}

// The directory hub (/companies/) and the BC hub. The exchange and Ontario lists are
// sections of /companies/ (#tsxv, #cse, #ontario): their own pages were redirected there
// in the Nov 2026 thin-pages review.
function hubPage({ slug, title, description, body: inner }) {
  const url = `${SITE}/companies/${slug ? slug + '/' : ''}`;
  const body = `
<div class="wrap">
  <p class="crumb"><a href="/">Home</a> › <a href="/companies/">Companies</a>${slug ? ` › ${esc(title)}` : ''}</p>
  <h1>${esc(title)}</h1>
  <p class="sub">${esc(description)}</p>
${inner}
</div>`;
  return shell({ title: `${title} | ${SITE_NAME}`, description, canonical: url, body, noindex: FIXTURE });
}

const hubList = (entries) => `<ul class="hub-list">
    ${entries.map((e) => `<li><a href="/companies/${e.ticker.toLowerCase()}/">${esc(e.company)}</a> <span style="color:#5f6e72;font-size:12px">(${esc(e.exchange)}: ${esc(e.ticker)})</span></li>`).join('\n    ')}
  </ul>`;

// The snapshot dates behind a list of companies: one date, or the oldest and newest. The daily job refreshes only
// the companies it adds, so a hub mixes snapshots and must not present older holdings as freshly checked.
function snapshotSpan(list, fallback) {
  const dates = [...new Set(list.map((p) => p.dataDate).filter(Boolean))].sort();
  if (!dates.length) return { one: fallback };
  return dates.length === 1 ? { one: dates[0] } : { from: dates[0], to: dates[dates.length - 1] };
}

function directoryBody(published, updated) {
  const by = (f) => published.filter(f);
  const tsxv = by((p) => p.exchange === 'TSXV'), cse = by((p) => p.exchange === 'CSE');
  const on = by((p) => p.stats.provinces.includes('ON')), bc = by((p) => p.stats.provinces.includes('BC'));
  const span = snapshotSpan(published, updated);
  const when = span.one ? `the ${esc(span.one)} registry snapshot` : `its own registry snapshot (taken between ${esc(span.from)} and ${esc(span.to)}; each page shows its date)`;
  return `  <p class="glance">Each company page maps that company's claims from ${when}, lists every claim with its area and good-to date, and links the nearest other claim holders. Registry records change daily, so check the registry before relying on a claim.</p>
  <p class="sub" style="font-size:13px">Jump to: <a href="#tsxv">TSXV</a> · <a href="#cse">CSE</a> · <a href="/companies/bc/">British Columbia</a> · <a href="#ontario">Ontario</a></p>

  <h2>All companies (${published.length})</h2>
  ${hubTable(published)}

  <h2 id="tsxv">TSXV companies (${tsxv.length})</h2>
  ${hubList(tsxv)}

  <h2 id="cse">CSE companies (${cse.length})</h2>
  ${hubList(cse)}

  <h2 id="bc">British Columbia claim holders (${bc.length})</h2>
  <p class="glance">Ranked by area held in BC on the <a href="/companies/bc/">BC claim holders page</a>.</p>

  <h2 id="ontario">Ontario claim holders (${on.length})</h2>
  ${hubList(on)}
  <p class="glance"><a href="${REGISTRY_GUIDE.ON.href}">${esc(REGISTRY_GUIDE.ON.label)}</a></p>`;
}

function bcBody(published, updated) {
  // BC figures only: a company that also holds Ontario claims is ranked by its BC ground.
  const rows = published.filter((p) => p.stats.provinces.includes('BC'))
    .map((p) => ({ ...p, stats: companyStats(p.claims.filter((c) => c.province === 'BC')) }))
    .sort((a, b) => b.stats.hectares - a.stats.hectares || a.company.localeCompare(b.company));
  const claims = rows.reduce((a, r) => a + r.stats.claims, 0);
  const ha = rows.reduce((a, r) => a + r.stats.hectares, 0);
  const span = snapshotSpan(rows, updated);
  const when = span.one ? `In the ${esc(span.one)} snapshot of BC Mineral Titles Online` : `In BC Mineral Titles Online snapshots taken between ${esc(span.from)} and ${esc(span.to)} (each company page shows its own date)`;
  return `  <p class="glance">${when}, these ${rows.length} companies hold ${claims.toLocaleString('en-CA')} mineral claims covering ${fmtHa(ha)} ha in British Columbia. The table ranks them by BC area; each name opens the company's claim map and full claim list.</p>

  ${hubTable(rows)}

  <h2>Check BC claims yourself</h2>
  <ul class="check-list">
    <li><a href="${REGISTRY_GUIDE.BC.href}">${esc(REGISTRY_GUIDE.BC.label)}</a></li>
    <li><a href="/bc-mineral-claims-map/">BC mineral claims map</a></li>
    <li><a href="/blog/how-to-map-bc-mineral-claims-live-registry/">Map BC claims from the live registry</a></li>
  </ul>`;
}

function nextExpiry(claims) {
  const dates = claims.map((c) => c.good_to_date).filter(Boolean).sort();
  return dates[0] || '—';
}

function main() {
  const issuers = readCsv(PATHS.issuers);
  const matches = FROM_ASSETS ? [] : readCsv(PATHS.matches);
  const claimsAll = FROM_ASSETS ? [] : [PATHS.claimsBc, PATHS.claimsOn].filter((f) => fs.existsSync(f)).flatMap((f) => readCsv(f));
  const issuerByTicker = new Map(issuers.map((i) => [i.ticker, i]));
  // updated: the registry snapshot the claims come from (shown on the page and in
  // the Dataset and sitemap lastmod).
  // The data date is the real registry snapshot date, never the build date: with --from-assets it is
  // the date stamped in each geometry file by 05 (data_date), else --data-date for older files.
  const updated = FROM_ASSETS ? DATA_DATE : todayIso();
  const dataDateByTicker = new Map();
  const factsByTicker = loadCompanyFacts(path.join(PATHS.root || process.cwd(), 'data', 'pseo', 'manual', 'company_facts.json'));
  const snapshotFile = path.join(PATHS.root || process.cwd(), 'data', 'pseo', 'snapshots.json');
  const snapshots = FIXTURE ? {} : loadSnapshots(snapshotFile);
  // Registered owner strings per ticker (matches.csv is tracked), shown in Key facts.
  const ownerStrings = new Map();
  if (fs.existsSync(PATHS.matches)) {
    for (const m of readCsv(PATHS.matches)) {
      if (!ownerStrings.has(m.ticker)) ownerStrings.set(m.ticker, new Set());
      ownerStrings.get(m.ticker).add(m.owner_raw);
    }
  }
  // The other directory companies 06b drew on each map, for the alt text and caption.
  const mapNeighbours = loadMapNeighbours(path.join(PATHS.root || process.cwd(), 'data', 'pseo', 'map_neighbours.json'));
  // Pages that were live before this run: their old [TICKER]-map.webp addresses get a redirect when renamed.
  const hadLegacyMap = new Set(fs.existsSync(PATHS.pagesOut) ? fs.readdirSync(PATHS.pagesOut).filter((d) => {
    const f = path.join(PATHS.pagesOut, d, 'index.html');
    return fs.existsSync(f) && fs.readFileSync(f, 'utf8').includes(`/companies-assets/${d.toUpperCase()}-map.webp`);
  }).map((d) => d.toUpperCase()) : []);
  const geoFile = (ticker) => path.join(FROM_ASSETS ? PATHS.assetsOut : PATHS.geo, `${ticker}.geojson`);

  // Publish allowlist (rollout batching). --all / --fixture bypasses.
  let allow = null;
  if (!ALL && !FIXTURE) {
    if (!fs.existsSync(PAGES.batchFile)) {
      throw new Error(`No publish batch file at ${PAGES.batchFile}.\nCreate it (one ticker per line) or run with --all / --fixture.`);
    }
    // Accept Yahoo/TMX-suffixed forms ("GOT.V", "SGD.TO") — matches.csv uses bare tickers.
    const normTicker = (t) => t.toUpperCase().replace(/\.(V|TO|CN|C|NE|VN)$/, '');
    allow = new Set(fs.readFileSync(PAGES.batchFile, 'utf8').split('\n').map((l) => normTicker(l.split('#')[0].trim())).filter(Boolean));
  }

  // Group matched owners per ticker
  const ownersByTicker = new Map();
  for (const m of matches) {
    if (allow && !allow.has(m.ticker.toUpperCase())) continue;
    if (!ownersByTicker.has(m.ticker)) ownersByTicker.set(m.ticker, new Set());
    ownersByTicker.get(m.ticker).add(m.owner_raw);
  }
  // --from-assets: the published tickers and their claims are the committed
  // geometry files themselves (the features carry claim_id, name, area, good-to
  // date and province).
  const assetClaims = new Map();
  if (FROM_ASSETS) {
    for (const f of fs.readdirSync(PATHS.assetsOut).filter((n) => n.endsWith('.geojson'))) {
      const ticker = f.replace(/\.geojson$/, '');
      if (allow && !allow.has(ticker.toUpperCase())) continue;
      const gj = JSON.parse(fs.readFileSync(path.join(PATHS.assetsOut, f), 'utf8'));
      // Pulls list BC claims before Ontario ones (claims_bc.csv, then claims_on.csv), which sets the order the
      // provinces are named in; keep it.
      const rank = (c) => (c.province === 'BC' ? 0 : 1);
      if (/^\d{4}-\d{2}-\d{2}$/.test(gj.data_date || '')) dataDateByTicker.set(ticker, gj.data_date);
      assetClaims.set(ticker, (gj.features || []).map((ft) => ({ ...ft.properties, claim_id: String(ft.properties?.claim_id ?? '') }))
        .map((c, i) => [c, i]).sort((a, b) => rank(a[0]) - rank(b[0]) || a[1] - b[1]).map(([c]) => c));
      ownersByTicker.set(ticker, new Set());
    }
  }
  // Matched tickers but ZERO claims rows loaded means the (gitignored)
  // claims_bc/claims_on CSVs are missing or empty — a fresh checkout or a
  // standalone 07 run, not a world where every claim vanished. Wiping the
  // tracked pages from that state would be destructive; refuse. (A real
  // all-expired refresh still passes: a full 02/03 pull yields thousands of
  // other owners' rows, so claimsAll is never empty when inputs are intact.)
  if (!FROM_ASSETS && ownersByTicker.size && !claimsAll.length) {
    throw new Error(`${ownersByTicker.size} matched ticker(s) but no claims data loaded — run 02/03 first (claims CSVs are gitignored); refusing to wipe existing pages.`);
  }

  // Per-ticker live (non-expired) claims — the SAME filter the publish loop
  // applies. The isExpired guard is belt-and-braces (02/03 filter at fetch),
  // and computing it up front means the geometry check below doesn't count a
  // ticker whose claims all expired (nothing for 05 to cache) as publishable.
  const liveClaimsByTicker = new Map([...ownersByTicker].map(([ticker, owners]) => [
    ticker,
    FROM_ASSETS ? assetClaims.get(ticker).filter((c) => !isExpired(c.good_to_date, dataDateByTicker.get(ticker) || updated))
      : claimsAll.filter((c) => owners.has(c.owner_raw) && !isExpired(c.good_to_date)),
  ]));
  const publishable = [...ownersByTicker.keys()]
    .filter((t) => issuerByTicker.get(t) && liveClaimsByTicker.get(t).length);

  // Zero publishable tickers is a valid outcome, not an error — the wipe and
  // asset prune below must still run so that dropping the LAST live ticker
  // (or its claims all expiring) deletes its page instead of leaving it
  // deployed indefinitely.
  if (!publishable.length) console.warn('  ! no tickers to publish — removing all company pages');

  // …but a publishable ticker without cached geometry means 05 failed for it
  // (registry outage / owner-name drift), not that it dropped out. Wiping
  // would delete its existing page and the publish loop would just skip it —
  // so require geometry for EVERY publishable ticker, not merely one. Escape
  // hatch for a genuinely dead ticker: remove it from publish_batch.txt.
  const missingGeo = publishable.filter((t) => !fs.existsSync(geoFile(t)));
  if (missingGeo.length) {
    throw new Error(`no cached geometry for publishable ticker(s): ${missingGeo.join(', ')} — run 05/06 first; refusing to wipe existing pages.`);
  }

  // All guards passed. This script fully owns pagesOut: wipe and regenerate it
  // every run so a ticker that dropped out (claims all expired, removed from
  // the batch, match lost) has its old page deleted rather than left deploying
  // stale forever.
  fs.rmSync(PATHS.pagesOut, { recursive: true, force: true });
  fs.mkdirSync(PATHS.pagesOut, { recursive: true });

  // Centroids for neighbour computation (only tickers with cached geometry)
  const centroids = new Map();
  for (const ticker of ownersByTicker.keys()) {
    const gf = geoFile(ticker);
    if (!fs.existsSync(gf)) continue;
    try { centroids.set(ticker, centroidOf(JSON.parse(fs.readFileSync(gf, 'utf8')))); } catch { /* skip */ }
  }

  const published = [];
  for (const ticker of ownersByTicker.keys()) {
    const iss = issuerByTicker.get(ticker);
    if (!iss) { console.warn(`  ! ${ticker}: not in issuers.csv — skipped`); continue; }
    const liveClaims = liveClaimsByTicker.get(ticker);
    if (!liveClaims.length) { console.warn(`  ! ${ticker}: no live claims — skipped`); continue; }
    const gf = geoFile(ticker);
    if (!fs.existsSync(gf)) { console.warn(`  ! ${ticker}: no map render — skipped (run 05+06)`); continue; }

    // Backfill missing areas (Ontario claims carry no hectares in the CSV) from
    // the geometry file, which computes area from the polygon in step 05.
    let geoAreaById = new Map();
    try {
      const gj = JSON.parse(fs.readFileSync(gf, 'utf8'));
      geoAreaById = new Map((gj.features || [])
        .map((f) => [String(f.properties?.claim_id ?? ''), Number(f.properties?.area_ha) || 0])
        .filter(([id, ha]) => id && ha > 0));
    } catch { /* fall back to CSV areas */ }
    const claims = liveClaims.map((c) => (
      Number(c.area_ha) > 0 ? c : { ...c, area_ha: geoAreaById.get(String(c.claim_id)) || c.area_ha }
    ));

    const me = centroids.get(ticker);
    const neighbours = me ? [...centroids.entries()]
      .filter(([t]) => t !== ticker)
      .map(([t, c]) => ({ ticker: t, km: haversineKm(me, c), ...issuerByTicker.get(t) }))
      .filter((n) => n.company)
      .sort((a, b) => a.km - b.km)
      .slice(0, PAGES.neighboursMax) : [];

    let bounds = null;
    try { bounds = geojsonBounds(JSON.parse(fs.readFileSync(gf, 'utf8'))); } catch { /* no geometry bounds */ }
    const tickerDate = dataDateByTicker.get(ticker) || updated;
    const snap = FIXTURE ? null : recordSnapshot(snapshots, ticker, tickerDate, claims);
    // Neighbours on the image that still have a page, in the order 06b recorded them (largest first).
    const drawnTickers = FIXTURE ? null : mapNeighbours.get(ticker.toUpperCase());
    const drawn = drawnTickers ? drawnTickers.filter((t) => publishable.includes(t) && issuerByTicker.get(t)).map((t) => ({ ticker: t, company: issuerByTicker.get(t).company })) : null;
    const { html, image } = companyPage({ iss, claims, neighbours, updated: tickerDate, owners: [...(ownerStrings.get(ticker) || [])], bounds, facts: factsByTicker.get(ticker.toUpperCase()) || null, change: changeLine(snap), drawn });
    const dir = path.join(PATHS.pagesOut, ticker.toLowerCase());
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), html);
    // Deploy the claim geometry so the page's "Open interactive version" button
    // can deep-link into the editor (/?claims=TICKER fetches this file).
    fs.mkdirSync(PATHS.assetsOut, { recursive: true });
    if (!FROM_ASSETS) fs.copyFileSync(gf, path.join(PATHS.assetsOut, `${ticker}.geojson`));
    published.push({ ...iss, claims, stats: companyStats(claims), dataDate: tickerDate, image });
    console.log(`  ✓ /companies/${ticker.toLowerCase()}/ (${claims.length} claims)`);
  }

  // Hubs
  const byName = [...published].sort((a, b) => a.company.localeCompare(b.company));
  // The newest snapshot among the listed companies: the hubs' sitemap and dateModified. Their text names the range.
  const hubDate = published.map((p) => p.dataDate).sort().pop() || updated;
  const hubs = [
    { slug: '', title: 'Mineral Claim Maps by Company', description: `Mineral claim maps for ${published.length} TSXV and CSE mining companies, built from BC and Ontario public registry data: claim lists, hectares and good-to dates.`, body: directoryBody(byName, hubDate) },
    { slug: 'bc', title: 'BC Mineral Claim Holders', description: 'TSXV and CSE companies holding mineral claims in British Columbia, each with a claim map, claim list and good-to dates from BC Mineral Titles Online data.', body: bcBody(byName, hubDate) },
  ];
  for (const hub of hubs) {
    const dir = hub.slug ? path.join(PATHS.pagesOut, hub.slug) : PATHS.pagesOut;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'index.html'), hubPage(hub));
    console.log(`  ✓ hub /companies/${hub.slug ? hub.slug + '/' : ''}`);
  }

  // Prune map assets for tickers that didn't publish this run — an orphaned
  // /companies-assets/[TICKER].svg would otherwise keep deploying with no page.
  if (fs.existsSync(PATHS.assetsOut)) {
    const keep = new Set(published.flatMap((p) => [
      `${p.ticker}.geojson`, `${p.ticker}.svg`, `${p.ticker}.png`, `${p.ticker}-og.png`,
      ...(p.image ? [p.image.files.map, p.image.files.map800, p.image.files.og] : []),
    ]));
    for (const f of fs.readdirSync(PATHS.assetsOut)) {
      if (keep.has(f) || fs.statSync(path.join(PATHS.assetsOut, f)).isDirectory()) continue;
      fs.rmSync(path.join(PATHS.assetsOut, f), { force: true });
      console.log(`  ✂ pruned orphaned asset ${f}`);
    }
  }

  // Old image addresses ([TICKER]-map.webp) that were live keep working: generate-blog.js writes these into
  // vercel.json. Destinations follow the current file names; a company that left the directory drops out.
  if (!FIXTURE) {
    const file = path.join(PATHS.root || process.cwd(), 'scripts', 'blog-data', 'company-asset-redirects.json');
    const prev = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : {};
    const tickers = new Set([...Object.keys(prev).filter((k) => !k.startsWith('_')), ...hadLegacyMap]);
    const out = { _about: 'Generated by scripts/pseo/07_generate_pages.mjs. Old company map image addresses and where they moved. Do not edit by hand.' };
    for (const t of [...tickers].sort()) {
      const p = published.find((x) => x.ticker === t);
      if (!p?.image) continue;
      const legacy = legacyAssetFiles(t);
      out[t] = { [`/companies-assets/${legacy.map}`]: `/companies-assets/${p.image.files.map}`, [`/companies-assets/${legacy.map800}`]: `/companies-assets/${p.image.files.map800}` };
    }
    fs.writeFileSync(file, `${JSON.stringify(out, null, 2)}\n`);
  }

  // Snapshot store: the claim IDs per ticker for the current and previous registry snapshot, for the change line.
  if (!FIXTURE && published.length) {
    const keep = Object.fromEntries(Object.entries(snapshots).filter(([t]) => published.some((p) => p.ticker === t)).sort(([a], [b]) => a.localeCompare(b)));
    // One line per ticker keeps the diffs readable.
    fs.writeFileSync(snapshotFile, `{\n${Object.entries(keep).map(([t, v]) => `${JSON.stringify(t)}: ${JSON.stringify(v)}`).join(',\n')}\n}\n`);
  }

  // Sitemap (skipped entirely in fixture mode — fixture pages are noindex)
  if (!FIXTURE) {
    // lastmod is the real data date of each page (hubs: the newest of their companies), not the build date.
    const urls = [
      { loc: `${SITE}/companies/`, lastmod: hubDate },
      ...hubs.filter((h) => h.slug).map((h) => ({ loc: `${SITE}/companies/${h.slug}/`, lastmod: hubDate })),
      ...published.filter((p) => p.claims.length >= PAGES.minIndexableClaims).map((p) => ({ loc: `${SITE}/companies/${p.ticker.toLowerCase()}/`, lastmod: p.dataDate })),
    ];
    // Each company URL lists its map image. Google reads <image:loc>; title and caption are there for other readers.
    const imageByLoc = new Map(published.filter((p) => p.image).map((p) => [`${SITE}/companies/${p.ticker.toLowerCase()}/`, p.image]));
    const imageXml = (u) => {
      const im = imageByLoc.get(u.loc);
      return im ? `<image:image><image:loc>${esc(im.loc)}</image:loc><image:title>${esc(im.title)}</image:title><image:caption>${esc(im.caption)}</image:caption></image:image>` : '';
    };
    const xml = `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${urls.map((u) => `  <url><loc>${u.loc}</loc><lastmod>${u.lastmod}</lastmod><changefreq>weekly</changefreq>${imageXml(u)}</url>`).join('\n')}\n</urlset>\n`;
    fs.writeFileSync(PATHS.sitemap, xml);
    console.log(`  ✓ ${PATHS.sitemap} (${urls.length} urls) — submit in Search Console alongside sitemap.xml`);
  } else {
    console.log('  fixture mode: pages are noindex, sitemap untouched');
  }

  console.log(`\n✓ ${published.length} company pages generated`);
  if (!FIXTURE && published.length) {
    console.log(`\n⚠  COMMIT THE CLAIM GEOMETRY or the "Open interactive version" button 404s and`);
    console.log(`   the app falls back to a registry search instead of loading the real map:`);
    console.log(`     git add public/companies public/companies-assets public/sitemap-companies.xml`);
    console.log(`   The .geojson files under public/companies-assets/ are what /?claims=TICKER fetches.`);
  }
}

try { main(); } catch (err) { console.error(`\n✗ 07_generate_pages failed:\n${err.message}`); process.exit(1); }
