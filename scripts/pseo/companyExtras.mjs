// Small per-company extras for the /companies/ pages:
//   - company facts checked by hand on the company's own website (website, BC
//     project names, commodities), from data/pseo/manual/company_facts.json;
//   - a "since the last snapshot" change line, from data/pseo/snapshots.json,
//     which keeps the claim IDs of the current and the previous registry
//     snapshot per ticker.
// Nothing here is generated prose: every sentence is built from those two files.

import fs from 'node:fs';

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const HTTPS = /^https:\/\/[^\s"'<>]+$/;

// Only entries a person checked: an https website or at least one project, a
// source URL and a checked date. Anything else is ignored, so a half-filled
// research file never reaches a page.
// Which facts key holds the company-reported projects for each province.
export const PROJECT_KEYS = { BC: 'bc_projects', ON: 'on_projects' };
const PROVINCE_NAME = { BC: 'British Columbia', ON: 'Ontario' };

export function loadCompanyFacts(file) {
  if (!fs.existsSync(file)) return new Map();
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  const out = new Map();
  for (const [ticker, f] of Object.entries(raw)) {
    if (!f || ticker.startsWith('_')) continue;
    const website = HTTPS.test(f.website || '') ? f.website : null;
    // Company-reported projects by province: bc_projects, on_projects (up to 3 each).
    const names = (xs) => (Array.isArray(xs) ? xs : []).map((p) => String(p).trim()).filter(Boolean).slice(0, 3);
    const byProvince = Object.fromEntries(Object.entries(PROJECT_KEYS).map(([prov, key]) => [prov, names(f[key])]).filter(([, v]) => v.length));
    const projects = Object.values(byProvince).flat();
    const commodities = (Array.isArray(f.commodities) ? f.commodities : []).map((c) => String(c).trim().toLowerCase()).filter(Boolean).slice(0, 4);
    const sourceUrl = HTTPS.test(f.source_url || '') ? f.source_url : null;
    const statusNote = typeof f.status_note === 'string' && f.status_note.trim() ? f.status_note.trim() : null;
    const statusSource = HTTPS.test(f.status_source || '') ? f.status_source : null;
    // A logo is shown only with a recorded permission (who granted it, when) and only from our own assets folder.
    const logo = typeof f.logo === 'string' && /^\/companies-assets\/logos\/[\w.-]+\.(svg|png|webp)$/.test(f.logo)
      && typeof f.logo_permission === 'string' && f.logo_permission.trim() ? f.logo : null;
    if (!DATE.test(f.checked || '') || (!website && !projects.length && !statusNote)) continue;
    if (projects.length && !sourceUrl) continue;
    if (statusNote && !statusSource) continue;
    out.set(ticker.toUpperCase(), {
      website, projects, byProvince, commodities, sourceUrl, checked: f.checked,
      // The website belongs to a successor company (after a merger), so it is not the same entity for sameAs.
      websiteIsSuccessor: f.website_is_successor === true,
      statusNote, statusSource, logo,
    });
  }
  return out;
}

const list = (xs) => (xs.length <= 1 ? xs.join('') : `${xs.slice(0, -1).join(', ')} and ${xs[xs.length - 1]}`);

// Projects listed for the provinces a page shows claims in, e.g. { BC: ['Hank'], ON: ['Reid'] }.
// A company's projects elsewhere are left out: the page is about its claims in these provinces.
export function projectsFor(facts, provinces = Object.keys(PROJECT_KEYS)) {
  if (!facts?.byProvince) return {};
  return Object.fromEntries(provinces.filter((p) => facts.byProvince[p]?.length).map((p) => [p, facts.byProvince[p]]));
}

// "On its website, Golden Sky Minerals lists the Hank and Rayfield projects in British Columbia,
// exploring for gold and copper." Returns null when there is nothing checked to say. The claims
// on the page are not attributed to any project: the registry does not record project names.
export function aboutLine(short, facts, provinces) {
  const by = projectsFor(facts, provinces);
  const parts = Object.entries(by).map(([prov, p]) => `${p.length === 1 ? `the ${p[0]} project` : `the ${list(p)} projects`} in ${PROVINCE_NAME[prov]}`);
  if (!parts.length) return null;
  const commod = facts.commodities.length ? `, exploring for ${list(facts.commodities)}` : '';
  return `On its website, ${short} lists ${parts.join(' and ')}${commod}.`;
}

export function loadSnapshots(file) {
  if (!fs.existsSync(file)) return {};
  return JSON.parse(fs.readFileSync(file, 'utf8'));
}

// Record this run's claims for a ticker. A newer data date moves the stored
// snapshot to `previous`; the same date (a template rebuild) changes nothing.
export function recordSnapshot(store, ticker, date, claims) {
  const ids = [...new Set(claims.map((c) => String(c.claim_id)))].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const ha = Math.round(claims.reduce((a, c) => a + (Number(c.area_ha) > 0 ? Number(c.area_ha) : 0), 0) * 10) / 10;
  const cur = { date, ids, ha };
  const prior = store[ticker];
  if (!prior) store[ticker] = { current: cur };
  else if (date > prior.current.date) store[ticker] = { current: cur, previous: prior.current };
  else if (date === prior.current.date) store[ticker] = { ...prior, current: cur };
  return store[ticker];
}

// "Since the 2026-09-01 snapshot: 4 claims added and 2 dropped (net +310 ha)."
// Null without a previous snapshot. "No change" is still a fact worth stating.
export function changeLine(entry) {
  if (!entry?.previous) return null;
  const before = new Set(entry.previous.ids);
  const now = new Set(entry.current.ids);
  const added = [...now].filter((id) => !before.has(id)).length;
  const dropped = [...before].filter((id) => !now.has(id)).length;
  const since = `Since the ${entry.previous.date} registry snapshot`;
  if (!added && !dropped) return `${since}, the claim list has not changed.`;
  const n = (k, w) => `${k} claim${k === 1 ? '' : 's'} ${w}`;
  const parts = [added ? n(added, 'added') : null, dropped ? n(dropped, 'dropped') : null].filter(Boolean);
  const dHa = Math.round(entry.current.ha - entry.previous.ha);
  const net = dHa ? ` (net ${dHa > 0 ? '+' : '−'}${Math.abs(dHa).toLocaleString('en-CA')} ha)` : '';
  return `${since}: ${parts.join(' and ')}${net}.`;
}
