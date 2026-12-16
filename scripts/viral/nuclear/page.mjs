#!/usr/bin/env node
// Write public/nuclear-fuel-cycle/index.html. Every number on the page comes from
// the CSVs via build.mjs, so the page and the data cannot drift apart.
//
//   node scripts/viral/nuclear/build.mjs && node scripts/viral/nuclear/render.mjs && node scripts/viral/nuclear/page.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildSites, stats, isOperatingReactor } from './build.mjs';
import { STAGES, iconSvg } from './icons.mjs';
import { seriesHtml, quizHtml, QUIZ_CSS, ctaHtml, navCtaHtml, CTA_CSS } from '../lib.mjs';

const CTA = { intent: 'claims', heading: 'Look up the claims behind a project', text: 'Exploration Maps searches public mineral claim registries by company, claim number or area, and puts the claims on a map you can export.', label: 'Search claims' };
import { renderVariants, downloadsHtml, downloadFaq, downloadSchema, DOWNLOAD_CSS } from '../variants.mjs';
import { mapParts } from './render.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const OUT = path.join(ROOT, 'public', 'nuclear-fuel-cycle');
const SITE = 'https://www.explorationmaps.com';
const URL = `${SITE}/nuclear-fuel-cycle/`;
const PUBLISHED = '2026-12-01';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => n.toLocaleString('en');

const b = buildSites();
const st = stats(b);
const opReactorsBy = {};
for (const r of b.reactors.filter(isOperatingReactor)) {
  const c = { 'United States of America': 'United States', 'Russian Federation': 'Russia', 'Korea, Republic of': 'South Korea' }[r.country] || r.country;
  opReactorsBy[c] = (opReactorsBy[c] || 0) + 1;
}
const topReactors = Object.entries(opReactorsBy).sort((a, c) => c[1] - a[1]).slice(0, 3);
const reactorCountries = Object.keys(opReactorsBy).length;
const ucReactors = b.reactors.filter((r) => r.status === 'under construction').length;
const shutReactors = b.reactors.filter((r) => r.status === 'permanently shut down').length;
const mineCountries = new Set(b.sites.filter((s) => s.k === 'm').map((s) => s.c)).size;
const countries = st.countries;
const enrich = b.mid.filter((r) => r.facility_type === 'enrichment').length;
const conv = b.mid.filter((r) => r.facility_type === 'conversion').length;
const mills = b.mid.filter((r) => r.facility_type === 'mill').length;
const repos = b.waste.filter((r) => r.type === 'geological repository' && !/research lab/i.test(r.name)).length;
const interim = b.waste.filter((r) => r.type === 'interim storage').length;

const TITLE = 'Every Uranium Mine, Nuclear Reactor and Waste Site in the World';
const DESC = `Map of ${fmt(st.total)} nuclear fuel cycle records: uranium mines, enrichment plants and mills, reactors (${fmt(st.r)} units at ${st.reactorSites} plants) and waste sites.`;

const parts = mapParts();
if (process.argv.includes('--variants')) await renderVariants(parts, OUT);

const FAQ = [
  ['Where does uranium come from?',
    `Uranium is a metal found in rocks all over the world. Miners dig it out of the ground or dissolve it out of underground rock with liquid and pump it up. This map shows ${st.m} uranium mines in ${mineCountries} countries, and ${st.opMines} of them are producing. Many are in Kazakhstan and Uzbekistan, the western United States, Saskatchewan in Canada, Namibia and Australia.`],
  ['How does a nuclear reactor make electricity?',
    'Inside a reactor, uranium atoms split apart. This is called fission, and it makes a lot of heat. The heat boils water into steam, the steam spins a turbine, and the turbine turns a generator that makes electricity. The big cooling towers you see at some power plants are only letting out steam from the cooling water.'],
  ['How many nuclear reactors are there in the world?',
    `${st.opReactors} nuclear power reactors are operating in ${reactorCountries} countries (IAEA PRIS). ${st.suspReactors} more are in suspended operation, ${ucReactors} are being built and ${shutReactors} have shut down for good. The countries with the most operating reactors are ${topReactors.map(([c, n]) => `${c} (${n})`).join(', ').replace(/, ([^,]*)$/, ' and $1')}.`],
  ['What is uranium enrichment?',
    'Natural uranium is mostly one type (an isotope) that does not split easily. Power reactors need more of the type that does split, called uranium-235. Enrichment plants spin uranium gas in fast centrifuges to separate the two types and raise the share of uranium-235 from under 1% to about 3 to 5%.'],
  ['What happens to nuclear waste?',
    `Used fuel from reactors is very hot and radioactive. It first cools in water pools for several years, then is often moved into thick steel and concrete casks. The long-term plan in many countries is to bury it hundreds of metres underground in solid rock. This map shows ${repos} deep repositories and ${interim} interim storage sites.`],
  ['Is anyone burying spent nuclear fuel yet?',
    'Not yet. Onkalo in Finland received the world\'s first operating licence for a spent-fuel repository on 22 October 2026, but Finland\'s regulator STUK must still verify operational readiness before spent fuel handling starts.'],
  downloadFaq(parts),
];

const GLOSSARY = [
  ['Uranium', 'A heavy, slightly radioactive metal found in rock. It is the fuel for nuclear power.'],
  ['Isotope', 'A version of an element with a different number of neutrons. Uranium-235 and uranium-238 are two isotopes of uranium.'],
  ['Mill', 'A plant near a mine that crushes the rock and pulls out the uranium as a yellow powder called yellowcake.'],
  ['Conversion', 'Turning yellowcake into a gas (uranium hexafluoride) so it can be enriched.'],
  ['Enrichment', 'Raising the share of uranium-235 so the fuel can keep a reactor running.'],
  ['Reactor', 'The machine inside a nuclear power plant where uranium atoms split and make heat.'],
  ['Spent fuel', 'Fuel that has been used in a reactor. It is very radioactive and stays hot for years.'],
  ['Interim storage', 'A place that keeps waste safely for years or decades until a permanent site is ready.'],
  ['Repository', 'A permanent site deep underground, built to hold waste for thousands of years.'],
];

const SOURCES = [
  ['IAEA Power Reactor Information System (PRIS)', 'https://pris.iaea.org/PRIS/'],
  ['World Nuclear Association: world uranium mining', 'https://world-nuclear.org/information-library/nuclear-fuel-cycle/mining-of-uranium/world-uranium-mining-production'],
  ['World Nuclear Association: country profiles', 'https://world-nuclear.org/information-library/country-profiles'],
  ['World Nuclear Association: information library (enrichment, conversion)', 'https://world-nuclear.org/information-library/'],
  ['US Geological Survey', 'https://www.usgs.gov/'],
  ['US Energy Information Administration: uranium', 'https://www.eia.gov/uranium/'],
  ['Canadian Nuclear Safety Commission', 'https://www.cnsc-ccsn.gc.ca/'],
  ['Mindat mineral database', 'https://www.mindat.org/'],
  ['Wikidata and Wikipedia (reactor site locations)', 'https://www.wikidata.org/'],
  ['Posiva (Finland): Onkalo FAQ', 'https://www.posiva.fi/en/index/responsibility/faq.html'],
  ['SKB (Sweden)', 'https://www.skb.com/'],
  ['Andra (France)', 'https://www.andra.fr/'],
  ['NWMO (Canada)', 'https://www.nwmo.ca/'],
  ['Nagra (Switzerland)', 'https://www.nagra.ch/en'],
  ['US Department of Energy', 'https://www.energy.gov/'],
  ['Nuclear Decommissioning Authority (UK)', 'https://www.gov.uk/government/organisations/nuclear-decommissioning-authority'],
  ['COVRA (Netherlands)', 'https://www.covra.nl/en'],
  ['Enresa (Spain)', 'https://www.enresa.es/eng/'],
  ['Natural Earth (country borders)', 'https://www.naturalearthdata.com/'],
];

const color = Object.fromEntries(STAGES.map((s) => [s.k, s.color]));
const badge = (k, size = 56) => `<span class="badge" style="--c:${color[k]};width:${size}px;height:${size}px">${iconSvg(k, { size: Math.round(size * 0.62) })}</span>`;

const STEPS = [
  { k: 'm', h: 'Step 1: Mine the uranium', n: st.m, unit: 'uranium mines', p: [
    `Uranium is dug out of open pits and underground mines, or dissolved out of rock deep underground and pumped to the surface. The map shows ${st.m} mines in ${mineCountries} countries. ${st.opMines} are producing; the rest are closed, paused or still being developed.`,
  ] },
  { k: 'e', h: 'Step 2: Enrich it', n: st.e, unit: 'mills, conversion and enrichment plants', p: [
    `Mills crush the rock and make yellowcake. Conversion plants turn it into a gas, and enrichment plants raise the share of the uranium that splits easily. Very few countries do this step: the map has ${enrich} enrichment plants, ${conv} conversion plants and ${mills} mills.`,
  ] },
  { k: 'r', h: 'Step 3: Use it in a reactor to make electricity', n: st.r, unit: 'reactor units', p: [
    `In a reactor, uranium atoms split and release heat. The heat makes steam, and the steam spins a turbine to make electricity. ${st.opReactors} reactors are operating in ${reactorCountries} countries, ${st.suspReactors} are suspended, ${ucReactors} are being built and ${shutReactors} have shut down.`,
  ] },
  { k: 'w', h: 'Step 4: Store the waste', n: st.w, unit: 'waste sites', p: [
    `Used fuel is kept in cooling pools, then in thick steel and concrete casks. The plan in many countries is a repository deep in solid rock. The map shows ${interim} interim storage sites and ${repos} deep repositories, some working, some still planned.`,
  ] },
];

// Quiz: every answer is computed from the CSVs. put() places the right answer at a fixed slot.
const put = (right, wrong, slot) => { const o = [...wrong]; o.splice(slot, 0, right); return { options: o, answer: slot }; };
const nice = (c) => ({ 'United States of America': 'United States', USA: 'United States', 'Russian Federation': 'Russia', 'Korea, Republic of': 'South Korea' }[c] || c);
const tally = (rows, f) => Object.entries(rows.reduce((m, r) => { const k = nice(f(r)); m[k] = (m[k] || 0) + 1; return m; }, {})).sort((a, c) => c[1] - a[1]);
const mineTally = tally(b.mines, (r) => r.country);
const enrichTally = tally(b.mid.filter((r) => r.facility_type === 'enrichment'), (r) => r.country);
const topMines = b.mines.filter((r) => r.production_tU_per_year).sort((a, c) => c.production_tU_per_year - a.production_tU_per_year);
const QUIZ = [
  { q: 'Which country has the most operating nuclear reactors?', ...put(topReactors[0][0], [topReactors[1][0], topReactors[2][0], 'Russia'], 2),
    why: `${topReactors[0][0]} has ${topReactors[0][1]} operating reactors, then ${topReactors[1][0]} (${topReactors[1][1]}) and ${topReactors[2][0]} (${topReactors[2][1]}).` },
  { q: 'About how many nuclear reactors are operating in the world?', ...put(String(st.opReactors), [String(Math.round(st.opReactors / 2 / 10) * 10), String(Math.round(st.opReactors * 2 / 10) * 10), fmt(st.total)], 1),
    why: `${st.opReactors} reactors are operating in ${reactorCountries} countries. The map lists ${fmt(st.r)} reactor units in all, including ${st.suspReactors} suspended, ${ucReactors} under construction and ${shutReactors} shut down.` },
  { q: 'Which country has the most uranium mines on the map?', ...put(mineTally[0][0], [mineTally[1][0], mineTally[2][0], mineTally[3][0]], 3),
    why: `${mineTally[0][0]} has ${mineTally[0][1]} mines, then ${mineTally[1][0]} (${mineTally[1][1]}), ${mineTally[2][0]} (${mineTally[2][1]}) and ${mineTally[3][0]} (${mineTally[3][1]}). Many are closed; ${st.opMines} of the ${st.m} mines are operating.` },
  { q: 'Which country has the most uranium enrichment plants?', ...put(enrichTally[0][0], [enrichTally[1][0], enrichTally[2][0], enrichTally[3][0]], 0),
    why: `${enrichTally[0][0]} has ${enrichTally[0][1]}, then ${enrichTally[1][0]} (${enrichTally[1][1]}), ${enrichTally[2][0]} (${enrichTally[2][1]}) and ${enrichTally[3][0]} (${enrichTally[3][1]}). The map shows ${enrich} enrichment plants in all.` },
  { q: 'Which mine produces the most uranium in a year?', ...put(`${topMines[0].name}, ${nice(topMines[0].country)}`, topMines.slice(1, 4).map((r) => `${r.name}, ${nice(r.country)}`), 2),
    why: `${topMines[0].name} in ${nice(topMines[0].country)} makes about ${fmt(Number(topMines[0].production_tU_per_year))} tonnes of uranium a year, ahead of ${topMines[1].name} (${fmt(Number(topMines[1].production_tU_per_year))}), ${topMines[2].name} (${fmt(Number(topMines[2].production_tU_per_year))}) and ${topMines[3].name} (${fmt(Number(topMines[3].production_tU_per_year))}).` },
];

const schema = {
  '@context': 'https://schema.org',
  '@graph': [
    {
      '@type': 'Article', '@id': `${URL}#article`, headline: TITLE, description: DESC, url: URL,
      image: { '@type': 'ImageObject', url: `${URL}nuclear-fuel-cycle-map.webp`, width: 2400, height: 1350 },
      datePublished: PUBLISHED, dateModified: PUBLISHED, inLanguage: 'en',
      author: { '@type': 'Organization', name: 'Exploration Maps', url: SITE },
      publisher: { '@type': 'Organization', name: 'Exploration Maps', url: SITE, logo: { '@type': 'ImageObject', url: `${SITE}/apple-touch-icon.png` } },
      about: ['Nuclear fuel cycle', 'Uranium mining', 'Nuclear power', 'Radioactive waste'],
    },
    { '@type': 'FAQPage', '@id': `${URL}#faq`, mainEntity: FAQ.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) },
    { '@type': 'BreadcrumbList', itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: SITE },
      { '@type': 'ListItem', position: 2, name: 'Nuclear fuel cycle map', item: URL },
    ] },
    ...downloadSchema(parts, OUT),
  ],
};

const logo = '<svg width="20" height="20" viewBox="0 0 480 520" fill="none" aria-hidden="true"><path fill="#0F2040" d="M60 40H180V85H410V250H445V480H30V385H60Z"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M18 180H132L205 250H240V325L320 400V490"/><path fill="none" stroke="#ffffff" stroke-width="22" d="M205 250L260 195"/><rect x="250" y="145" width="90" height="90" fill="#ffffff"/><rect x="273" y="168" width="44" height="44" fill="#D97706"/></svg>';

const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(TITLE)}</title>
<meta name="description" content="${esc(DESC)}">
<link rel="canonical" href="${URL}">
<meta property="og:title" content="${esc(TITLE)}">
<meta property="og:description" content="${esc(DESC)}">
<meta property="og:url" content="${URL}">
<meta property="og:type" content="article">
<meta property="og:site_name" content="Exploration Maps">
<meta property="og:image" content="${URL}nuclear-fuel-cycle-og.jpg">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="675">
<meta property="og:image:alt" content="World map of uranium mines, nuclear reactors, enrichment plants and waste sites">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:title" content="${esc(TITLE)}">
<meta name="twitter:description" content="${esc(DESC)}">
<meta name="twitter:image" content="${URL}nuclear-fuel-cycle-og.jpg">
<link rel="preload" as="image" href="nuclear-fuel-cycle-map-1200.webp" imagesrcset="nuclear-fuel-cycle-map-1200.webp 1200w, nuclear-fuel-cycle-map.webp 2400w" imagesizes="(max-width: 1240px) 100vw, 1200px" fetchpriority="high">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap" rel="stylesheet">
<script type="application/ld+json">${JSON.stringify(schema)}</script>
<style>
:root{--navy:#0F2040;--amber:#D97706;--ocean:#DBE6EE;--ink2:#3B4A66;--muted:#5B6B85;--line:#E3E8F0;--bg:#F6F8FB;--accent:#D97706}
*,*::before,*::after{box-sizing:border-box;margin:0;padding:0}
html{-webkit-text-size-adjust:100%}
body{font-family:Inter,system-ui,-apple-system,'Segoe UI',sans-serif;color:var(--navy);background:var(--bg);line-height:1.6;font-size:17px}
a{color:var(--navy);text-decoration:underline;text-decoration-color:#B9C3D3;text-underline-offset:3px}a:hover{text-decoration-color:var(--amber)}
img{max-width:100%;height:auto;display:block}
.nav{display:flex;align-items:center;justify-content:space-between;padding:0 20px;height:56px;background:#fff;border-bottom:1px solid var(--line)}
.nav-brand{display:flex;align-items:center;gap:8px;font-weight:700;font-size:15px;text-decoration:none}
.nav-link{font-size:14px;font-weight:600}
.wrap{max-width:1240px;margin:0 auto;padding:0 20px}
.narrow{max-width:760px;margin:0 auto}
header.hero{padding:44px 0 18px;text-align:center}
.kicker{font-size:13px;font-weight:700;letter-spacing:.2em;text-transform:uppercase;color:var(--amber);margin-bottom:12px}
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
.intro p+p{margin-top:12px}
.chain{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:22px;counter-reset:s}
.step{background:#fff;border:1px solid var(--line);border-radius:16px;padding:22px 20px;position:relative}
.step h2{font-size:21px;margin:14px 0 8px}
.step p{font-size:16px;color:var(--ink2)}
.step .num{font-size:13px;font-weight:700;color:var(--muted);margin-top:12px}
.step .num b{font-size:22px;color:var(--c);margin-right:4px}
.badge{display:inline-flex;align-items:center;justify-content:center;border-radius:50%;background:#fff;border:3px solid var(--c);flex:none}
.arrow{display:none}
@media(min-width:900px){.step:not(:last-child)::after{content:'';position:absolute;right:-13px;top:44px;width:10px;height:10px;border-top:2.5px solid #B9C3D3;border-right:2.5px solid #B9C3D3;transform:rotate(45deg)}}
.numbers{display:grid;grid-template-columns:repeat(4,1fr);gap:14px}
.num-card{background:#fff;border:1px solid var(--line);border-radius:16px;padding:20px}
.num-card b{display:block;font-size:clamp(30px,4vw,42px);line-height:1;font-weight:800;letter-spacing:-.02em;font-variant-numeric:tabular-nums}
.num-card span{display:block;margin-top:8px;font-size:15px;color:var(--muted);font-weight:600}
.num-card.hl b{color:var(--amber)}
.fact{background:var(--navy);color:#fff;border-radius:20px;padding:34px 36px;display:grid;grid-template-columns:auto 1fr;gap:22px;align-items:center}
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
.tog{display:inline-flex;align-items:center;gap:8px;font:inherit;font-size:14px;font-weight:700;padding:6px 12px 6px 6px;border-radius:999px;border:1.5px solid var(--c);background:#fff;color:var(--navy);cursor:pointer}
.tog[aria-pressed=false]{opacity:.45;border-style:dashed}
.tog .badge{width:28px;height:28px;border-width:2px}
.tog .badge svg{width:17px;height:17px}
.ex-body{display:grid;grid-template-columns:1fr 330px;height:600px}
#nfc-map{height:100%;background:var(--ocean)}
.ex-side{border-left:1px solid var(--line);display:flex;flex-direction:column;min-height:0}
.ex-side h3{font-size:16px;padding:14px 16px 6px}
.ex-side .sum{font-size:14px;color:var(--muted);padding:0 16px 10px}
.ex-side ol{list-style:none;overflow:auto;flex:1;min-height:0;border-top:1px solid var(--line)}
.ex-side li button{display:flex;gap:10px;align-items:center;width:100%;text-align:left;font:inherit;font-size:14px;padding:9px 16px;border:0;border-bottom:1px solid #EEF1F6;background:#fff;color:var(--navy);cursor:pointer}
.ex-side li button:hover{background:#F6F8FB}
.ex-side li .badge{width:26px;height:26px;border-width:2px}
.ex-side li .badge svg{width:15px;height:15px}
.ex-side li .off{border-style:dashed;border-color:#9AA6B8}
.ex-side li .sus{border-style:dashed;border-color:#B45309}
.ex-side li .lic{border-style:dotted}
.ex-side li small{display:block;color:var(--muted);font-size:12.5px}
.ex-key{display:flex;gap:16px;flex-wrap:wrap;padding:10px 16px;font-size:13px;color:var(--muted);border-top:1px solid var(--line)}
.ex-key span{display:inline-flex;align-items:center;gap:6px}
.dot{width:14px;height:14px;border-radius:50%;border:2.5px solid var(--navy);display:inline-block}
.dot.off{border:2px dashed #9AA6B8}
.dot.sus{border:2.5px dashed #B45309}
.dot.lic{border:2.5px dotted var(--navy)}
.loading{display:flex;align-items:center;justify-content:center;height:100%;color:var(--muted);font-weight:600}
.leaflet-container{font-family:Inter,system-ui,sans-serif;background:var(--ocean)}
.nfc-pin{display:flex;align-items:center;justify-content:center;border-radius:50%;background:#fff;border:2.5px solid var(--c);box-shadow:0 1px 3px rgba(15,32,64,.25)}
.nfc-pin.off{border:2px dashed #9AA6B8;background:rgba(255,255,255,.85)}
.nfc-pin.off svg{opacity:.45;filter:grayscale(1)}
.nfc-pin.sus{border:2.5px dashed #B45309}
.nfc-pin.lic{border:3px dotted var(--c)}
.leaflet-popup-content{margin:14px 16px;font-size:14px;line-height:1.45;color:var(--navy)}
.pop-t{font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase;color:var(--c)}
.pop-n{font-size:16px;font-weight:800;margin:2px 0 4px}
.pop-s{display:inline-block;font-size:12px;font-weight:700;padding:2px 8px;border-radius:999px;background:#F1F4F9;margin-bottom:6px}
.pop-u{width:100%;border-collapse:collapse;font-size:12.5px;margin-top:6px}
.pop-u td{padding:2px 6px 2px 0;border-top:1px solid #EEF1F6}
.faq h3{font-size:19px;margin:22px 0 6px}
.faq p{color:var(--ink2)}
dl.gloss{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:12px}
dl.gloss div{background:#fff;border:1px solid var(--line);border-radius:14px;padding:16px 18px}
dl.gloss dt{font-weight:800;margin-bottom:4px}
dl.gloss dd{font-size:15.5px;color:var(--ink2)}
.sources{columns:2 320px;column-gap:28px;font-size:15px;padding-left:20px}
.sources li{margin-bottom:6px;break-inside:avoid}
.series{display:grid;grid-template-columns:repeat(4,1fr);gap:12px}
.series div{background:#fff;border:1.5px dashed #CBD4E1;border-radius:14px;padding:16px 18px;font-weight:700}
.series small{display:block;font-weight:600;color:var(--muted);font-size:13px;margin-top:2px}
footer{border-top:1px solid var(--line);background:#fff;padding:26px 20px;text-align:center;font-size:14px;color:var(--muted)}
@media(max-width:899px){.chain,.numbers,.series{grid-template-columns:repeat(2,1fr)}.ex-body{grid-template-columns:1fr;grid-template-rows:440px auto;height:auto}.ex-side{border-left:0;border-top:1px solid var(--line);max-height:420px}}
@media(max-width:560px){.chain,.numbers,.series{grid-template-columns:1fr}.fact{grid-template-columns:1fr;padding:26px 22px}section{padding:34px 0}.ex-bar select{min-width:0;flex:1}.ex-bar label{flex:1 1 100%}}
${DOWNLOAD_CSS}
${QUIZ_CSS}
${CTA_CSS}
@media(prefers-reduced-motion:reduce){*{scroll-behavior:auto!important}}
</style>
<script async src="https://www.googletagmanager.com/gtag/js?id=AW-18358773663"></script>
<script defer src="/gtag-init.js"></script>
<script src="https://analytics.ahrefs.com/analytics.js" data-key="Nj1JOEhHV5bRKYBBoUJVVg" async></script>
<script defer src="/acquisition.js"></script>
</head>
<body>
<nav class="nav">
  <a class="nav-brand" href="/">${logo} Exploration Maps</a>
  <a class="nav-link" href="#explore">Explore the map</a>
  ${navCtaHtml('nuclear-fuel-cycle', CTA)}
</nav>

<main>
<div class="wrap">
  <header class="hero">
    <p class="kicker">The nuclear fuel cycle</p>
    <h1>${esc(TITLE)}</h1>
    <p class="lede">From the mines that dig up uranium to the places that store the waste: ${fmt(st.total)} mapped records in ${countries} countries on one map.</p>
    <figure class="map">
      <picture>
        <source type="image/webp" srcset="nuclear-fuel-cycle-map-1200.webp 1200w, nuclear-fuel-cycle-map.webp 2400w" sizes="(max-width: 1240px) 100vw, 1200px">
        <img src="nuclear-fuel-cycle-map.png" width="2400" height="1350" fetchpriority="high" decoding="async" alt="World map of the nuclear fuel cycle: ${st.m} uranium mines in amber, ${st.e} enrichment, conversion and mill sites in blue, ${st.r} reactor units in red at ${st.reactorSites} power plants, and ${st.w} waste sites in purple.">
      </picture>
    </figure>
    <div class="fig-actions">
      <a class="btn btn-primary" href="#explore">Explore it by country</a>
      <a class="btn btn-ghost" href="#quiz">Take the quiz</a>
      <a class="btn btn-ghost" href="#download">Download the map</a>
    </div>
  </header>
</div>

<section class="intro"><div class="wrap narrow">
  <p>Nuclear power plants run on uranium, a metal dug out of the ground. Before it goes into a reactor, it is cleaned up and made stronger in special plants. The journey from the mine to the reactor and on to the waste store is called the nuclear fuel cycle.</p>
</div></section>

<section aria-label="The four steps"><div class="wrap">
  <div class="chain">
    ${STEPS.map((s) => `<article class="step" style="--c:${color[s.k]}">
      ${badge(s.k)}
      <h2>${esc(s.h)}</h2>
      ${s.p.map((t) => `<p>${esc(t)}</p>`).join('')}
      <p class="num"><b>${fmt(s.n)}</b>${esc(s.unit)} on the map</p>
    </article>`).join('\n    ')}
  </div>
</div></section>

<section><div class="wrap">
  <h2>Key numbers</h2>
  <div class="numbers">
    <div class="num-card hl"><b>${fmt(st.total)}</b><span>mapped records, incl. ${fmt(st.r)} reactor units at ${st.reactorSites} plants</span></div>
    <div class="num-card hl"><b>${st.opReactors}</b><span>reactors operating (IAEA PRIS)</span></div>
    <div class="num-card"><b>${st.suspReactors}</b><span>reactors suspended (IAEA PRIS)</span></div>
    <div class="num-card"><b>${st.opMines}</b><span>mines operating</span></div>
    <div class="num-card"><b>${st.m}</b><span>uranium mines</span></div>
    <div class="num-card"><b>${st.r}</b><span>reactor units</span></div>
    <div class="num-card"><b>${st.e}</b><span>enrichment, conversion and mills</span></div>
    <div class="num-card"><b>${st.w}</b><span>waste sites</span></div>
  </div>
</div></section>

<section id="explore"><div class="wrap">
  <h2>Explore the map</h2>
  <p style="color:var(--ink2);margin-bottom:16px">Pick a continent, then a country, to see every site there. Tap a site for its name, status and details.</p>
  <div class="explore" id="nfc-explore">
    <div class="ex-bar">
      <label>Continent <select id="nfc-continent" aria-label="Continent"><option value="">World</option></select></label>
      <label>Country <select id="nfc-country" aria-label="Country" disabled><option value="">All countries</option></select></label>
      <div class="crumb" id="nfc-crumb" aria-live="polite"></div>
    </div>
    <div class="toggles" role="group" aria-label="Show or hide each step">
      ${STAGES.map((s) => `<button type="button" class="tog" data-k="${s.k}" aria-pressed="true" style="--c:${s.color}">${badge(s.k, 28)}${esc(s.short)}</button>`).join('\n      ')}
    </div>
    <div class="ex-body">
      <div id="nfc-map"><div class="loading">Loading the map…</div></div>
      <aside class="ex-side" aria-label="Sites">
        <h3 id="nfc-list-title">Pick a country to list its sites</h3>
        <p class="sum" id="nfc-sum"></p>
        <ol id="nfc-list"></ol>
      </aside>
    </div>
    <div class="ex-key"><span><i class="dot"></i>Solid: operating</span><span><i class="dot sus"></i>Dashed amber: suspended</span><span><i class="dot lic"></i>Dotted: licensed, disposal pending</span><span><i class="dot off"></i>Dashed grey: closed, planned, being built</span></div>
  </div>
</div></section>

<section><div class="wrap">
  <aside class="fact" aria-label="Headline fact">
    ${badge('w', 64)}
    <div>
      <p class="k">The headline fact</p>
      <p>No commercial spent-fuel repository in the world is burying waste yet.</p>
      <small>Onkalo, Finland: licensed 22 Oct 2026. STUK must still verify readiness before disposal starts.</small>
    </div>
  </aside>
</div></section>

${quizHtml(QUIZ, { title: 'Nuclear fuel cycle quiz: test yourself', intro: 'Five questions, all answered by the map. Tap an answer to see if you are right.' })}
${downloadsHtml(parts, OUT)}

<section class="faq"><div class="wrap narrow">
  <h2>Questions people ask</h2>
  ${FAQ.map(([q, a]) => `<h3>${esc(q)}</h3>\n  <p>${esc(a)}</p>`).join('\n  ')}
</div></section>

<section><div class="wrap">
  <h2>Glossary</h2>
  <dl class="gloss">
    ${GLOSSARY.map(([t, d]) => `<div><dt>${esc(t)}</dt><dd>${esc(d)}</dd></div>`).join('\n    ')}
  </dl>
</div></section>

<section><div class="wrap">
  <h2>Sources</h2>
  <ul class="sources">
    ${SOURCES.map(([n, u]) => `<li><a href="${u}" rel="noopener">${esc(n)}</a></li>`).join('\n    ')}
  </ul>
</div></section>

${ctaHtml('nuclear-fuel-cycle', CTA)}

${seriesHtml('nuclear-fuel-cycle')}
</main>

<footer>Compiled from public sources, December 2026. Made with <a href="/?utm_source=nuclear-fuel-cycle&amp;utm_medium=footer">Exploration Maps</a>.</footer>

<script type="module" src="map.js"></script>
</body>
</html>
`;

fs.writeFileSync(path.join(OUT, 'index.html'), html);
console.log(`wrote ${path.join(OUT, 'index.html')} (${html.length} bytes)`);
