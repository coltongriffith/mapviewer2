// Copy for the /companies/ pages that is computed from the claim list alone, so
// it adds no fact the page does not already hold (thin-pages review, Nov 2026:
// docs/seo/thin-pages.md section C).
import { esc, fmtHa } from './lib.mjs';

const hasArea = (c) => Number(c.area_ha) > 0;
const year = (c) => String(c.good_to_date || '').slice(0, 4);
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// The guides that explain each registry, and the tools for checking the claims.
export const REGISTRY_GUIDE = {
  BC: { href: '/blog/bc-mineral-titles-online-guide/', label: 'How to search BC Mineral Titles Online' },
  ON: { href: '/blog/how-to-search-ontario-mining-claims/', label: 'How to search Ontario mining claims (MLAS)' },
};

// "Claims at a glance": two or three sentences from the claim list.
//   dataDate: the registry snapshot date (YYYY-MM-DD) the claims come from.
export function claimsAtAGlance(claims, dataDate) {
  const out = [];
  const byYear = new Map();
  for (const c of claims) { const y = year(c); if (/^\d{4}$/.test(y)) byYear.set(y, (byYear.get(y) || 0) + 1); }
  const years = [...byYear.entries()].sort(([a], [b]) => a.localeCompare(b));
  if (years.length === 1) {
    out.push(`${claims.length === 1 ? 'The claim is' : claims.length === 2 ? 'Both claims are' : `All ${claims.length} claims are`} in good standing to ${years[0][0]}.`);
  } else if (years.length > 1) {
    const shown = years.slice(0, 4).map(([y, n], i) => `${i === 0 ? plural(n, 'claim') : n} to ${y}`);
    const later = years.slice(4).reduce((a, [, n]) => a + n, 0);
    const list = later ? [...shown, `${later} later`] : shown;
    out.push(`By good-to year: ${list.slice(0, -1).join(', ')} and ${list[list.length - 1]}.`);
  }
  if (/^\d{4}-\d{2}-\d{2}$/.test(dataDate || '')) {
    const cutoff = `${Number(dataDate.slice(0, 4)) + 1}${dataDate.slice(4)}`;
    const due = claims.filter((c) => c.good_to_date && c.good_to_date <= cutoff).length;
    if (due) out.push(`${plural(due, 'claim')} ${due === 1 ? 'falls' : 'fall'} due within a year of the ${dataDate} snapshot.`);
  }
  const known = claims.filter(hasArea);
  if (known.length > 1) {
    const total = known.reduce((a, c) => a + Number(c.area_ha), 0);
    const big = known.reduce((a, c) => (Number(c.area_ha) > Number(a.area_ha) ? c : a));
    const name = big.claim_name ? ` (${big.claim_name})` : '';
    out.push(`The largest is claim ${big.claim_id}${name} at ${fmtHa(big.area_ha)} ha, ${Math.round((Number(big.area_ha) / total) * 100)}% of the known area.`);
  }
  return out.join(' ');
}

// "Check these claims yourself": the registry guide for each province, then the tools.
export function checkLinks(provinces) {
  const links = provinces.map((p) => REGISTRY_GUIDE[p]).filter(Boolean);
  if (provinces.includes('BC')) links.push({ href: '/bc-mineral-claims-map/', label: 'BC mineral claims map' });
  links.push(
    { href: '/mining-claim-search-by-company-name/', label: 'Search claims by company or holder name' },
    { href: '/mineral-tenure-monitoring/', label: 'Watch good-to dates and tenure changes' },
  );
  return links;
}

// Per-company figures for the hub tables.
export function companyStats(claims) {
  const known = claims.filter(hasArea);
  const dates = claims.map((c) => c.good_to_date).filter(Boolean).sort();
  return {
    claims: claims.length,
    hectares: known.reduce((a, c) => a + Number(c.area_ha), 0),
    allAreasKnown: known.length === claims.length,
    earliest: dates[0] || '',
    provinces: [...new Set(claims.map((c) => c.province))],
  };
}

// One table row per company: name, ticker, exchange, provinces, claims, hectares, earliest good-to date.
export function hubTable(entries) {
  const rows = entries.map((e) => `
      <tr><td><a href="/companies/${esc(e.ticker.toLowerCase())}/">${esc(e.company)}</a></td><td>${esc(e.exchange)}: ${esc(e.ticker)}</td><td>${esc(e.stats.provinces.join(', '))}</td><td>${e.stats.claims}</td><td>${e.stats.hectares > 0 ? `${fmtHa(e.stats.hectares)}${e.stats.allAreasKnown ? '' : '+'}` : '—'}</td><td>${esc(e.stats.earliest || '—')}</td></tr>`).join('');
  return `<div class="tbl-wrap">
  <table>
    <thead><tr><th>Company</th><th>Ticker</th><th>Province</th><th>Claims</th><th>Hectares</th><th>Earliest good-to</th></tr></thead>
    <tbody>${rows}
    </tbody>
  </table>
  </div>`;
}

// ── SEO / AEO copy (title, meta description, direct answer, key facts, FAQ) ──
// Everything here is computed from registry fields (claims, hectares, province,
// good-to dates, data date) and the claim geometry bounds. Nothing about
// minerals, grades, projects or what the company does.

export const PROV_NAME = { BC: 'British Columbia', ON: 'Ontario' };

// "Dolly Varden Silver Corporation" -> "Dolly Varden Silver" (legal suffix only).
export function shortName(company) {
  const s = String(company).replace(/[\s,]+(corporation|corp\.?|incorporated|inc\.?|limited|ltd\.?)$/i, '').trim();
  return s || String(company);
}

const WORDS = (s) => String(s).trim().split(/\s+/).filter(Boolean).length;
export const wordCount = WORDS;

// Figures every piece of copy shares.
export function companyFacts(claims) {
  const known = claims.filter(hasArea);
  const dates = claims.map((c) => c.good_to_date).filter(Boolean).sort();
  const earliest = dates[0] || '';
  const latest = dates[dates.length - 1] || '';
  return {
    n: claims.length,
    ha: known.reduce((a, c) => a + Number(c.area_ha), 0),
    knownCount: known.length,
    allAreasKnown: known.length === claims.length,
    earliest, latest,
    earliestCount: earliest ? claims.filter((c) => c.good_to_date === earliest).length : 0,
    provinces: [...new Set(claims.map((c) => c.province))],
  };
}

// "N ha" / "over N ha" / '' as a prose fragment.
function haText(f) {
  if (!f.knownCount) return '';
  return f.allAreasKnown ? `${fmtHa(f.ha)} ha` : `over ${fmtHa(f.ha)} ha`;
}

// Title tag, at most 65 characters:
//   [Company] ([EXCH: TICKER]) mineral claims: [N] claims, [ha] ha in [Province]
// Falls back to shorter forms (province code, legal suffix dropped, then the
// name truncated) and never drops the ticker.
export function buildTitle(iss, f, max = 65) {
  const prov = f.provinces.map((p) => PROV_NAME[p] || p);
  const code = f.provinces.join('/');
  const ha = f.knownCount ? `, ${fmtHa(f.ha)}${f.allAreasKnown ? '' : '+'} ha` : '';
  const claimsTxt = `${f.n} claim${f.n === 1 ? '' : 's'}`;
  const tail = (p) => `mineral claims: ${claimsTxt}${ha} in ${p}`;
  const short = shortName(iss.company);
  const ex = `${iss.exchange}: ${iss.ticker}`;
  const candidates = [];
  for (const nm of [iss.company, short]) {
    candidates.push(`${nm} (${ex}) ${tail(prov.join(' and '))}`);
    candidates.push(`${nm} (${ex}) ${tail(code)}`);
  }
  candidates.push(`${short} (${ex}) claims: ${claimsTxt}${ha}, ${code}`);
  candidates.push(`${short} (${iss.ticker}) claims: ${claimsTxt}${ha}, ${code}`);
  const hit = candidates.find((t) => t.length <= max);
  if (hit) return hit;
  const suffix = ` (${ex}) mineral claims: ${claimsTxt}, ${code}`;
  const room = max - suffix.length - 1;
  return `${short.slice(0, Math.max(room, 8)).trim()}…${suffix}`.slice(0, max);
}

// Meta description, at most ~155 characters:
//   "[Company] holds N mineral claims, X ha, in BC. Earliest good-to date D. Source: Registry, updated DATE."
export function buildDescription(iss, f, registryNames, dataDate, max = 158) {
  const code = f.provinces.join('/');
  const ha = f.knownCount ? ` covering ${fmtHa(f.ha)}${f.allAreasKnown ? '' : '+'} ha` : '';
  const exp = f.earliest ? ` Earliest good-to date ${f.earliest}.` : '';
  const src = ` Source: ${registryNames}, updated ${dataDate}.`;
  const short = shortName(iss.company);
  const sets = [
    [`${iss.company} holds ${f.n} mineral claims${ha} in ${code}.`, exp, src],
    [`${short} holds ${f.n} mineral claims${ha} in ${code}.`, exp, src],
    [`${short}: ${f.n} claims${ha} in ${code}.`, exp, src],
    [`${short}: ${f.n} claims in ${code}.`, exp, ` Source: ${registryNames}, ${dataDate}.`],
  ];
  for (const parts of sets) {
    const d = parts.join('');
    if (d.length <= max) return d;
  }
  return sets[sets.length - 1].join('').slice(0, max);
}

// Direct-answer paragraph, 40-60 words, plain text. `registryNames` is the
// registry name(s) as a string. Sentences are added until the paragraph is at
// least 40 words and never past 60.
export function directAnswer(iss, f, registryNames, dataDate) {
  const provs = f.provinces.map((p) => PROV_NAME[p] || p).join(' and ');
  const ha = haText(f);
  const first = `${iss.company} holds ${f.n} mineral claim${f.n === 1 ? '' : 's'}${ha ? ` covering ${ha}` : ''} in ${provs}, per ${registryNames} on ${dataDate}.`;
  const sentences = [first];
  if (f.earliest) sentences.push(`The earliest good-to date is ${f.earliest}${f.latest && f.latest !== f.earliest ? ` and the latest is ${f.latest}` : ''}.`);
  const extras = [
    'The claim list below shows every claim with its area and good-to date.',
    'Claim status changes daily, so confirm it in the registry before relying on it.',
    'This page maps the public registry record, not the company\'s own disclosure.',
  ];
  let text = sentences.join(' ');
  for (const e of extras) {
    if (WORDS(text) >= 40) break;
    if (WORDS(`${text} ${e}`) <= 60) text = `${text} ${e}`;
  }
  return text;
}

// The four questions, answered from the same facts. bounds = {minLng,minLat,maxLng,maxLat} or null.
export function buildFaq(iss, f, registryNames, dataDate, bounds) {
  const short = shortName(iss.company);
  const provs = f.provinces.map((p) => PROV_NAME[p] || p).join(' and ');
  const asOf = `per ${registryNames} on ${dataDate}`;
  const a1 = `${iss.company} holds ${f.n} mineral claim${f.n === 1 ? '' : 's'} in ${provs}, ${asOf}.`;
  const a2 = !f.knownCount
    ? `The registry does not publish an area for these claims, so no total is shown. ${a1}`
    : f.allAreasKnown
      ? `The ${f.n} claim${f.n === 1 ? '' : 's'} cover${f.n === 1 ? 's' : ''} ${fmtHa(f.ha)} hectares, ${asOf}.`
      : `The registry gives an area for ${f.knownCount} of the ${f.n} claims, together ${fmtHa(f.ha)} hectares, ${asOf}. The total is higher than shown.`;
  const a3 = !f.earliest
    ? `The registry record does not show a good-to date for these claims, ${asOf}.`
    : `The earliest good-to date is ${f.earliest}${f.earliestCount > 1 ? ` (${f.earliestCount} claims)` : ''}${f.latest && f.latest !== f.earliest ? ` and the latest is ${f.latest}` : ''}, ${asOf}. A good-to date is the date to which a claim is recorded as in good standing.`;
  const fmtLat = (v) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? 'N' : 'S'}`;
  const fmtLng = (v) => `${Math.abs(v).toFixed(2)}°${v >= 0 ? 'E' : 'W'}`;
  const a4 = bounds
    ? `The claims are in ${provs}, between ${fmtLat(bounds.minLat)} and ${fmtLat(bounds.maxLat)} and ${fmtLng(bounds.minLng)} and ${fmtLng(bounds.maxLng)}, ${asOf}. The map above shows their outlines.`
    : `The claims are in ${provs}, ${asOf}. The map above shows their outlines.`;
  return [
    { q: `How many mineral claims does ${short} hold?`, a: a1 },
    { q: `How much area do ${short}'s claims cover?`, a: a2 },
    { q: `When do ${short}'s claims expire?`, a: a3 },
    { q: `Where are ${short}'s claims?`, a: a4 },
  ];
}
