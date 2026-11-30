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
