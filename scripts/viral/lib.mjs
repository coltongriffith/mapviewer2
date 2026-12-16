// Shared pieces for the world map series (scripts/viral/<topic>/): CSV parsing,
// Natural Earth outlines, headless rendering, the page shell and the series list.
//
// Pages are rebuilt only when their data is refreshed, so never state a "right now" fact
// (what is erupting this month, reactors operating today): use a lasting record, a rounded
// figure or a data cut-off. tests/no-dated-snapshots.test.js enforces this.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as topojson from 'topojson-client';
import { chromium } from 'playwright';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const SITE = 'https://www.explorationmaps.com';
export { parseCsv } from './nuclear/build.mjs';

export const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const fmt = (n) => Number(n).toLocaleString('en');

// Pages in the series. `live: false` pages are named without a link until they ship.
export const SERIES = [
  { slug: 'nuclear-fuel-cycle', name: 'Nuclear fuel cycle', live: true },
  { slug: 'earthquakes', name: 'Earthquakes', live: true },
  { slug: 'volcanoes', name: 'Volcanoes', live: true },
  { slug: 'copper-deposits', name: 'Copper deposits', live: true },
  { slug: 'ring-of-fire', name: 'Ring of Fire', live: true },
];

export function seriesHtml(current) {
  const items = SERIES.filter((s) => s.slug !== current);
  return `<section><div class="wrap">
  <h2>More world maps in this series</h2>
  <div class="series">
    ${items.map((s) => (s.live && fs.existsSync(path.join(ROOT, 'public', s.slug, 'index.html'))
    ? `<a href="/${s.slug}/">${esc(s.name)}<small>See the map →</small></a>`
    : `<div>${esc(s.name)}<small>Coming soon</small></div>`)).join('\n    ')}
  </div>
</div></section>`;
}

// Natural Earth countries (world-atlas). keepAntarctica for maps with data down there.
export function worldGeo({ keepAntarctica = false, res = '50m' } = {}) {
  const topo = JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', 'world-atlas', `countries-${res}.json`), 'utf8'));
  const geo = topojson.feature(topo, topo.objects.countries);
  if (!keepAntarctica) geo.features = geo.features.filter((f) => f.properties?.name !== 'Antarctica');
  return geo;
}

// Copy the shared browser assets (Leaflet, topojson, basemaps, explorer) into a page folder.
export function copyMapAssets(outDir) {
  const nm = (...p) => path.join(ROOT, 'node_modules', ...p);
  const copies = [
    [nm('world-atlas', 'countries-110m.json'), 'countries-110m.json'],
    [nm('world-atlas', 'countries-50m.json'), 'countries-50m.json'],
    [nm('leaflet', 'dist', 'leaflet.js'), 'leaflet.js'],
    [nm('leaflet', 'dist', 'leaflet.css'), 'leaflet.css'],
    [nm('topojson-client', 'dist', 'topojson-client.min.js'), 'topojson-client.min.js'],
    [path.join(ROOT, 'scripts', 'viral', 'explorer.js'), 'explorer.js'],
    [path.join(ROOT, 'scripts', 'viral', 'quiz.js'), 'quiz.js'],
  ];
  fs.mkdirSync(outDir, { recursive: true });
  for (const [from, to] of copies) fs.copyFileSync(from, path.join(outDir, to));
}

function browserPath() {
  return [process.env.PLAYWRIGHT_CHROMIUM_PATH, '/opt/pw-browsers/chromium', '/opt/pw-browsers/chromium-1243/chrome-linux64/chrome']
    .find((p) => p && fs.existsSync(p) && fs.statSync(p).isFile());
}

// Render an HTML string to a PNG of exactly w x h.
export async function renderPng(html, out, w, h) {
  const tmp = `${out}.render.html`;
  fs.writeFileSync(tmp, html);
  const exe = browserPath();
  const browser = await chromium.launch(exe ? { executablePath: exe } : {});
  try {
    const page = await browser.newPage({ viewport: { width: w, height: h }, deviceScaleFactor: 1 });
    await page.goto(`file://${tmp}`);
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    await page.screenshot({ path: out, clip: { x: 0, y: 0, width: w, height: h } });
  } finally {
    await browser.close();
    fs.rmSync(tmp, { force: true });
  }
}

const LOGO = (accent) => `<svg width="20" height="20" viewBox="0 0 480 520" fill="none" aria-hidden="true"><path fill="#0F2040" d="M60 40H180V85H410V250H445V480H30V385H60Z"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M18 180H132L205 250H240V325L320 400V490"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M205 250L260 195"/><rect x="250" y="145" width="90" height="90" fill="#ffffff"/><rect x="273" y="168" width="44" height="44" fill="${accent}"/></svg>`;

// Call to action into the product. Same tracked link convention as the blog posts:
// acquisition.js reports a content_cta_clicked event for utm_source=blog links.
// cta: { heading, text, label, intent }. Copy lives with each page.
export function ctaHref(slug, cta, position) {
  return `/?intent=${cta.intent || 'claims'}&amp;utm_source=blog&amp;utm_medium=cta&amp;utm_campaign=${slug}&amp;utm_content=${position}`;
}
export function navCtaHtml(slug, cta) {
  return `<a class="nav-cta" href="${ctaHref(slug, cta, 'nav')}">${esc(cta.navLabel || cta.label)} →</a>`;
}
export function ctaHtml(slug, cta) {
  return `<section class="cta-band"><div class="wrap narrow">
  <div class="cta-box">
    <div class="cta-copy"><h2>${esc(cta.heading)}</h2><p>${esc(cta.text)}</p></div>
    <a class="btn btn-primary" href="${ctaHref(slug, cta, 'bottom')}">${esc(cta.label)} →</a>
  </div>
</div></section>`;
}
export const CTA_CSS = `.nav-cta{margin-left:14px;font-size:14px;font-weight:700;text-decoration:none;color:#fff;background:var(--navy);border-radius:999px;padding:7px 14px;white-space:nowrap}.nav-cta:hover{background:#1d3360}
.nav{gap:10px}.nav-link{margin-left:auto}
.cta-box{display:flex;align-items:center;gap:22px;justify-content:space-between;background:#fff;border:1px solid var(--line);border-left:5px solid var(--accent);border-radius:16px;padding:24px 28px}
.cta-box h2{font-size:clamp(20px,2.6vw,26px);margin-bottom:6px}
.cta-box p{color:var(--ink2);font-size:16px}
.cta-box .btn{flex:none;white-space:nowrap}
@media(max-width:560px){.cta-box{flex-direction:column;align-items:flex-start;padding:20px}.nav-brand{white-space:nowrap}.nav-link{display:none}.nav-cta{margin-left:auto}}`;

// Base CSS shared by the series pages (same look as /nuclear-fuel-cycle/), themed by one accent.
export function baseCss(accent) {
  return `:root{--navy:#0F2040;--accent:${accent};--ocean:#DBE6EE;--ink2:#3B4A66;--muted:#5B6B85;--line:#E3E8F0;--bg:#F6F8FB}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--navy);background:var(--bg);line-height:1.6;font-size:17px}
a{color:var(--navy);text-decoration:underline;text-decoration-color:#B9C3D3;text-underline-offset:3px}a:hover{text-decoration-color:var(--accent)}
img{max-width:100%;height:auto;display:block}
.nav{display:flex;align-items:center;justify-content:space-between;padding:0 20px;height:56px;background:#fff;border-bottom:1px solid var(--line)}
.nav-brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px;text-decoration:none}
.nav-link{font-size:14px;font-weight:600}
.wrap{max-width:1240px;margin:0 auto;padding:0 20px}
.narrow{max-width:760px;margin:0 auto}
header.hero{padding:44px 0 18px;text-align:center}
.kicker{font-size:13px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--accent);margin-bottom:12px}
h1{font-size:clamp(30px,5vw,52px);line-height:1.08;letter-spacing:-.025em;font-weight:800;max-width:20ch;margin:0 auto 14px}
.lede{font-size:clamp(17px,2.2vw,20px);color:var(--ink2);max-width:60ch;margin:0 auto}
figure.map{margin:26px auto 0;background:#fff;border-radius:18px;overflow:hidden;box-shadow:0 18px 50px -24px rgba(15,32,64,.35);border:1px solid var(--line)}
figure.map img{width:100%;aspect-ratio:16/9;background:var(--ocean)}
.fig-actions{display:flex;gap:10px;justify-content:center;flex-wrap:wrap;margin:16px 0 0}
.btn{display:inline-flex;align-items:center;gap:8px;border-radius:999px;padding:10px 18px;font-weight:700;font-size:15px;text-decoration:none;border:1.5px solid var(--navy)}
.btn-primary{background:var(--navy);color:#fff}.btn-primary:hover{background:#1d3360}
.btn-ghost{background:#fff}
section{padding:46px 0}
h2{font-size:clamp(24px,3.4vw,34px);line-height:1.15;letter-spacing:-.02em;font-weight:800;margin-bottom:14px}
.intro p{font-size:19px;color:var(--ink2)}
.cards{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:22px}
.card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:22px 20px}
.card h3{font-size:20px;margin:12px 0 8px;line-height:1.2}
.card p{font-size:16px;color:var(--ink2)}
.card .num{font-size:13px;font-weight:700;color:var(--muted);margin-top:12px}
.card .num b{font-size:22px;color:var(--c,var(--accent));margin-right:4px}
.swatch{display:inline-block;width:40px;height:40px;border-radius:50%;background:var(--c);border:3px solid #fff;box-shadow:0 0 0 2px var(--c)}
.numbers{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.num-card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:20px}
.num-card b{display:block;font-size:clamp(30px,4vw,42px);line-height:1;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.num-card span{display:block;margin-top:8px;font-size:15px;color:var(--muted);font-weight:600}
.num-card.hl b{color:var(--accent)}
.fact{background:var(--navy);color:#fff;border-radius:20px;padding:34px 36px}
.fact .k{font-size:13px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:#FBBF24;margin-bottom:8px}
.fact p{font-size:clamp(20px,2.6vw,27px);font-weight:700;line-height:1.3}
.fact small{display:block;margin-top:10px;font-size:16px;color:#C9D3E5;font-weight:500}
.explore{background:#fff;border:1px solid var(--line);border-radius:20px;overflow:hidden}
.ex-bar{display:flex;flex-wrap:wrap;gap:10px 14px;align-items:center;padding:14px 16px;border-bottom:1px solid var(--line)}
.ex-bar label{font-size:13px;font-weight:700;color:var(--muted);display:flex;align-items:center;gap:8px}
.ex-bar select{font:inherit;font-size:15px;font-weight:600;color:var(--navy);padding:7px 10px;border:1.5px solid #CBD4E1;border-radius:10px;background:#fff;min-width:150px}
.crumb{font-size:14px;color:var(--muted);flex:1 1 220px}
.crumb button{font:inherit;color:var(--navy);background:none;border:0;text-decoration:underline;text-decoration-color:#B9C3D3;text-underline-offset:3px;cursor:pointer;padding:0}
.toggles{display:flex;flex-wrap:wrap;gap:8px;padding:12px 16px;border-bottom:1px solid var(--line)}
.tog{display:inline-flex;align-items:center;gap:8px;font:inherit;font-size:14px;font-weight:700;padding:6px 12px 6px 8px;border-radius:999px;border:1.5px solid var(--c);background:#fff;color:var(--navy);cursor:pointer}
.tog i{width:14px;height:14px;border-radius:50%;background:var(--c);display:inline-block}
.tog[aria-pressed=false]{opacity:.45;border-style:dashed}
.tl{display:flex;align-items:center;gap:14px;padding:12px 16px;border-bottom:1px solid var(--line);flex-wrap:wrap}
.tl-play{font:inherit;font-size:14px;font-weight:800;color:#fff;background:var(--navy);border:0;border-radius:999px;padding:8px 16px;cursor:pointer;min-width:170px}
.tl input{flex:1 1 220px;accent-color:var(--accent)}
.tl-year{font-size:24px;font-weight:800;font-variant-numeric:tabular-nums;min-width:62px}
.tl-count{font-size:14px;color:var(--muted);font-weight:600}
.ex-body{display:grid;grid-template-columns:1fr 330px;height:600px}
.ex-map{height:100%;background:var(--ocean)}
.ex-side{border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0}
.ex-side h3{font-size:16px;padding:14px 16px 6px}
.ex-side .sum{font-size:14px;color:var(--muted);padding:0 16px 10px}
.ex-side ol{list-style:none;overflow:auto;flex:1;min-height:0;border-top:1px solid var(--line)}
.ex-side li button{display:flex;gap:10px;align-items:center;width:100%;text-align:left;font:inherit;font-size:14px;padding:9px 16px;border:0;border-bottom:1px solid #EEF1F6;background:#fff;color:var(--navy);cursor:pointer}
.ex-side li button:hover{background:#F6F8FB}
.ex-side li i{width:12px;height:12px;border-radius:50%;background:var(--c);flex:none}
.ex-side li.more{padding:10px 16px;font-size:13px;font-weight:600;color:var(--muted)}
.ex-side li small{display:block;color:var(--muted);font-size:12.5px}
.loading{display:flex;align-items:center;justify-content:center;height:100%;color:var(--muted);font-weight:600}
.ex-map.leaflet-container,.leaflet-container{font-family:Inter,system-ui,sans-serif;background:var(--ocean)}
.leaflet-popup-content{margin:14px 16px;font-size:14px;line-height:1.45;color:var(--navy)}
.pop-t{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--c)}
.pop-n{font-size:16px;font-weight:800;margin:2px 0 4px}
.pop-s{display:inline-block;font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;background:#F1F4F9;margin-bottom:6px}
.faq h3{font-size:19px;margin:22px 0 6px}
.faq p{color:var(--ink2)}
dl.gloss{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
dl.gloss div{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px 18px}
dl.gloss dt{font-weight:800;margin-bottom:4px}
dl.gloss dd{font-size:15.5px;color:var(--ink2)}
.sources{columns:2 320px;column-gap:28px;font-size:15px;padding-left:20px}
.sources li{margin-bottom:6px;break-inside:avoid}
.series{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.series div,.series a{background:#fff;border:1.5px dashed #CBD4E1;border-radius:14px;padding:16px 18px;font-weight:700;text-decoration:none;display:block}
.series a{border-style:solid;border-color:var(--line)}
.series a:hover{border-color:var(--accent)}
.series small{display:block;font-weight:600;color:var(--muted);font-size:13px;margin-top:2px}
footer{border-top:1px solid var(--line);background:#fff;padding:26px 20px;text-align:center;font-size:14px;color:var(--muted)}
@media(max-width:899px){.cards,.numbers,.series{grid-template-columns:repeat(2,1fr)}.ex-body{grid-template-columns:1fr;grid-template-rows:440px auto;height:auto}.ex-side{border-left:0;border-top:1px solid var(--line);max-height:420px}}
@media(max-width:560px){.cards,.numbers,.series{grid-template-columns:1fr}.fact{padding:26px 22px}section{padding:34px 0}.ex-bar select{min-width:0;flex:1}.ex-bar label{flex:1 1 100%}}`;
}

// The whole page document. `body` is the <main> content.
export function pageShell({ slug, title, description, accent, ogAlt, schema, body, extraCss = '', published, cta }) {
  const url = `${SITE}/${slug}/`;
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="${url}">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(description)}">
<meta property="og:url" content="${url}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Exploration Maps">
<meta property="og:image" content="${url}${slug}-og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="675">
<meta property="og:image:alt" content="${esc(ogAlt)}">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(title)}">
<meta name="twitter:description" content="${esc(description)}">
<meta name="twitter:image" content="${url}${slug}-og.jpg">
<link rel="preload" as="image" href="${slug}-map-1200.webp" imagesrcset="${slug}-map-1200.webp 1200w, ${slug}-map.webp 2400w" imagesizes="(max-width: 1240px) 100vw, 1200px" fetchpriority="high">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify(schema)}</script>
<style>
${baseCss(accent)}
${CTA_CSS}
${extraCss}
</style>
<script async src="https://www.googletagmanager.com/gtag/js?id=AW-18358773663"></script>
<script defer src="/gtag-init.js"></script>
<script src="https://analytics.ahrefs.com/analytics.js" data-key="Nj1JOEhHV5bRKYBBoUJVVg" async></script>
<script defer src="/acquisition.js"></script>
</head>
<body>
<nav class="nav">
  <a class="nav-brand" href="/">${LOGO(accent)} Exploration Maps</a>
  <a class="nav-link" href="#explore">Explore the map</a>
  ${cta ? navCtaHtml(slug, cta) : ''}
</nav>
<main>
${body}
${cta ? ctaHtml(slug, cta) : ''}
${seriesHtml(slug)}
</main>
<footer>Compiled from public sources, ${esc(published)}. Made with <a href="/?utm_source=${slug}&amp;utm_medium=footer">Exploration Maps</a>.</footer>
<script type="module" src="explorer.js"></script>
</body>
</html>
`;
}

// Article + FAQPage + BreadcrumbList for a series page.
export function seriesSchema({ slug, title, description, faq, about, published, crumb, images = [] }) {
  const url = `${SITE}/${slug}/`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Article', '@id': `${url}#article`, headline: title, description, url,
        image: { '@type': 'ImageObject', url: `${url}${slug}-map.webp`, width: 2400, height: 1350 },
        datePublished: published, dateModified: published, inLanguage: 'en',
        author: { '@type': 'Organization', name: 'Exploration Maps', url: SITE },
        publisher: { '@type': 'Organization', name: 'Exploration Maps', url: SITE, logo: { '@type': 'ImageObject', url: `${SITE}/apple-touch-icon.png` } },
        about,
      },
      { '@type': 'FAQPage', '@id': `${url}#faq`, mainEntity: faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
      { '@type': 'BreadcrumbList', itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
        { '@type': 'ListItem', position: 2, name: crumb, item: url },
      ] },
      ...images,
    ],
  };
}

// Shared lower sections.
export const faqHtml = (faq) => `<section class="faq"><div class="wrap narrow">
  <h2>Questions people ask</h2>
  ${faq.map(([q, a]) => `<h3>${esc(q)}</h3>\n  <p>${esc(a)}</p>`).join('\n  ')}
</div></section>`;
export const glossaryHtml = (g) => `<section><div class="wrap">
  <h2>Glossary</h2>
  <dl class="gloss">
    ${g.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('\n    ')}
  </dl>
</div></section>`;
export const sourcesHtml = (s) => `<section><div class="wrap">
  <h2>Sources</h2>
  <ul class="sources">
    ${s.map(([n, u]) => `<li><a href="${u}" rel="noopener">${esc(n)}</a></li>`).join('\n    ')}
  </ul>
</div></section>`;

// Explorer block; the config tells explorer.js what to draw.
export function explorerHtml(config, intro) {
  return `<section id="explore"><div class="wrap">
  <h2>Explore the map</h2>
  <p style="color:var(--ink2);margin-bottom:16px">${esc(intro)}</p>
  <div class="explore" id="wm-explore">
    <div class="ex-bar">
      ${config.levels.map((l, i) => `<label>${esc(l.label)} <select data-level="${i}" aria-label="${esc(l.label)}"${i ? ' disabled' : ''}><option value="">${esc(l.all)}</option></select></label>`).join('\n      ')}
      ${config.filter ? `<label>${esc(config.filter.label)} <select data-filter aria-label="${esc(config.filter.label)}">${config.filter.options.map((o, i) => `<option value="${i}">${esc(o.label)}</option>`).join('')}</select></label>` : ''}
      <div class="crumb" aria-live="polite"></div>
    </div>
    <div class="toggles" role="group" aria-label="Show or hide each group">
      ${config.classes.map((c) => `<button type="button" class="tog" data-k="${c.k}" aria-pressed="true" style="--c:${c.color}"><i></i>${esc(c.short || c.label)}</button>`).join('\n      ')}
      ${config.tour ? `<button type="button" class="tl-play" data-tour style="margin-left:auto">▶ ${esc(config.tour.label)}</button>` : ''}
    </div>
    <div class="ex-body">
      <div class="ex-map"><div class="loading">Loading the map…</div></div>
      <aside class="ex-side" aria-label="List">
        <h3 class="ex-title"></h3>
        <p class="sum"></p>
        <ol class="ex-list"></ol>
      </aside>
    </div>
  </div>
  <script type="application/json" id="wm-config">${JSON.stringify(config)}</script>
</div></section>`;
}

// "Test yourself" quiz. questions: [{ q, options: [..], answer: index, why }], every answer
// computed from the page's data. The question text is in the HTML (readable without JS);
// quiz.js (copied next to the page; the CSP allows no inline scripts) scores the clicks.
export function quizHtml(questions, { title = 'Test yourself', intro = '' } = {}) {
  const cards = questions.map((x, n) => `<div class="qz-q" data-answer="${x.answer}">
      <p class="qz-n">Question ${n + 1} of ${questions.length}</p>
      <h3>${esc(x.q)}</h3>
      <div class="qz-opts">${x.options.map((o, i) => `<button type="button" data-i="${i}">${esc(o)}</button>`).join('')}</div>
      <p class="qz-why" hidden>${esc(x.why)}</p>
    </div>`).join('\n    ');
  return `<section id="quiz"><div class="wrap narrow">
  <h2>${esc(title)}</h2>
  ${intro ? `<p class="qz-intro">${esc(intro)}</p>` : ''}
  <div class="qz" data-quiz>
    ${cards}
    <div class="qz-score" aria-live="polite" hidden><b></b><span></span><button type="button" class="btn btn-primary" data-again>Play again</button></div>
  </div>
  <script src="quiz.js" defer></script>
</div></section>`;
}

export const QUIZ_CSS = `.qz-intro{color:var(--ink2);margin-bottom:18px}
.qz{display:grid;gap:14px}
.qz-q{background:#fff;border:1px solid var(--line);border-radius:14px;padding:18px 20px}
.qz-n{font-size:12px;font-weight:700;letter-spacing:.14em;text-transform:uppercase;color:var(--accent);margin-bottom:4px}
.qz-q h3{font-size:19px;line-height:1.35;margin-bottom:12px}
.qz-opts{display:grid;grid-template-columns:repeat(2,1fr);gap:8px}
.qz-opts button{font:600 15px Inter,system-ui,sans-serif;text-align:left;padding:11px 14px;border-radius:10px;border:1.5px solid var(--line);background:var(--bg);color:var(--navy);cursor:pointer;transition:border-color .15s,background .15s}
.qz-opts button:hover{border-color:var(--navy)}
.qz-q.done button{cursor:default}
.qz-opts button.ok{background:#E6F6EC;border-color:#2F9E44}
.qz-opts button.no{background:#FDECEC;border-color:#E03131}
.qz-why{margin-top:12px;color:var(--ink2);font-size:15px}
.qz-score{display:flex;align-items:center;gap:16px;flex-wrap:wrap;background:var(--navy);color:#fff;border-radius:14px;padding:18px 22px}
.qz-score b{font-size:30px}.qz-score span{flex:1}
.qz-score .btn{background:#fff;color:var(--navy);border-color:#fff}
@media(max-width:560px){.qz-opts{grid-template-columns:1fr}}`;
