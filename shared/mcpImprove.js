// "Improve this map" for the MCP connector: the stored request behind a preview,
// a review of it against the ExplorationMaps house rules (the same rules the
// pipeline, package and review skills apply), and the fixes the server can make
// without new facts. Facts, logos and names come from the host assistant, which
// researches them; the server never invents them.
import { claimIdentifiers, claimHolder } from './claimData.js';

export const IMPROVE_PROMPT_NAME = 'improve_exploration_map';
const SHARE_ID = /(?:^|\/map\/)([0-9a-f]{32})(?:[/?#]|$)/i;

export function shareIdFrom(value) {
  const text = String(value || '').trim();
  const m = SHARE_ID.exec(text);
  return m ? m[1].toLowerCase() : null;
}

// The arguments a preview was made from, saved with the map so it can be rebuilt.
const KEPT = ['map_type', 'title', 'subtitle', 'jurisdiction', 'search', 'location', 'claim_numbers', 'include', 'style', 'company',
  'branding', 'facts_panel', 'claims_callout', 'annotations', 'neighbours', 'inset', 'basemap', 'basemap_opacity', 'brand_kit', 'style_from_map', 'use_brand_kit'];

export function storedRequest(args, claims) {
  const out = {};
  for (const k of KEPT) if (args?.[k] !== undefined && args[k] !== null) out[k] = args[k];
  // Keep the exact claims a search found, so a rebuild maps the same land.
  if (!out.claim_numbers?.length) {
    const ids = [...new Set((claims?.features || []).map((f) => claimIdentifiers(f)[0]).filter(Boolean))];
    if (ids.length && ids.length <= 40) out.claim_numbers = ids;
  }
  return out;
}

// Maps made before the request was saved: rebuild it from the map itself.
export function recoverRequest(state) {
  const layout = state?.layout || {};
  const primary = (state?.layers || []).find((l) => l.id === layout.primaryLayerId) || (state?.layers || []).find((l) => l.focus !== false);
  const ids = [...new Set((primary?.geojson?.features || []).map((f) => claimIdentifiers(f)[0]).filter(Boolean))];
  const jurisdiction = primary?.provenance?.jurisdiction || String(primary?.sourceName || '').replace(/^agent:/, '') || undefined;
  const out = {
    title: layout.title || undefined,
    subtitle: layout.subtitle || undefined,
    style: layout.themeId || undefined,
    jurisdiction,
    basemap: layout.basemap || undefined,
    inset: { show: layout.insetEnabled !== false },
    neighbours: { show: (state?.layers || []).some((l) => l.focus === false) },
  };
  if (layout.companyName) out.company = { name: layout.companyName };
  if (ids.length && ids.length <= 40) out.claim_numbers = ids;
  else if (ids.length) {
    const holder = claimHolder(primary.geojson.features[0]);
    if (holder) out.search = { type: 'company', query: String(holder).slice(0, 120) };
  }
  return Object.fromEntries(Object.entries(out).filter(([, v]) => v !== undefined));
}

const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
export function mergeRequest(base, over) {
  const out = { ...base };
  for (const [k, v] of Object.entries(over || {})) {
    if (v === undefined) continue;
    out[k] = isObj(v) && isObj(base?.[k]) ? mergeRequest(base[k], v) : v;
  }
  return out;
}

const DEFAULT_TITLE = /(?:^Exploration Project Map$| Project Map$)/;
const DEFAULT_SUBTITLE = /^(?:Mineral claims · .+|Mineral exploration project)$/;
const BANNED = /\b(?:per company|approx\.?|approximate|schematic|disclaimer|for illustration|world[- ]class|tier[- ]one|game[- ]changing)\b|\(approx/i;
const UNVERIFIED = /\b(?:\d+(?:\.\d+)?\s*(?:g\/t|%|ppm|oz|moz|mt|lb)|resource|reserve|inferred|indicated|measured)\b/i;

// The first map from an assistant or from QGIS follows the same house rules as
// an improved one: whatever the caller left open is filled in, and nothing they
// chose is changed.
const FIRST_BASEMAP = { claims: 'light_grey', investor: 'terrain', infrastructure: 'terrain' };
export function firstMap(args) {
  if (!isObj(args)) return args;
  const r = { ...args };
  r.map_type ||= 'claims';
  // Imagery hides claim lines and labels, so it is only used when asked for.
  if (!r.basemap && FIRST_BASEMAP[r.map_type]) r.basemap = FIRST_BASEMAP[r.map_type];
  const basemap = String(r.basemap || 'white');
  if (basemap.startsWith('satellite')) r.basemap_opacity ??= 0.8;
  // Roads and towns on a flat base; place names elsewhere. No unlabelled extras.
  if (r.include == null || r.include === 'all') r.include = ['white', 'light_grey'].includes(basemap) ? ['claims', 'roads', 'settlements'] : ['claims', 'labels'];
  r.inset = { basemap: 'white', ...r.inset };
  r.neighbours = { max_holders: 4, ...r.neighbours };
  return r;
}

// Fixes that need no new facts. Returns the request and what changed.
export function finish(request, { claimsCount = null } = {}) {
  const r = firstMap(mergeRequest({}, request));
  const applied = [];
  const type = r.map_type;
  const basemap = r.basemap || 'white';
  if (!request?.basemap) applied.push(`Quiet ${basemap} basemap.`);
  if (type === 'claims' && !['white', 'light_grey'].includes(basemap)) { r.basemap = 'light_grey'; applied.push('Claims map on a quiet light_grey basemap.'); }
  else if (['dark', 'geology'].includes(basemap) && type !== 'claims') { r.basemap = 'terrain'; applied.push('Dark or geology basemap swapped for terrain so the claims lead.'); }
  else if (basemap.startsWith('satellite') && !(request.basemap_opacity < 1)) { r.basemap_opacity = 0.8; applied.push('Satellite softened to 80% so the claims stay dominant.'); }
  if (r.inset?.show === false) { r.inset = { ...r.inset, show: true }; applied.push('Locator inset turned on.'); }
  if (r.neighbours?.show === false) { r.neighbours = { ...r.neighbours, show: true }; applied.push('Neighbouring claims shown as subdued context.'); }
  if (!(r.neighbours?.max_holders <= 5)) { r.neighbours = { ...r.neighbours, max_holders: 4 }; applied.push('Neighbour holder labels kept to four.'); }
  if (r.claims_callout?.show === false) { r.claims_callout = { ...r.claims_callout, show: true }; applied.push('Project callout turned on.'); }
  if (Array.isArray(r.include) && (type === 'claims' || basemap.startsWith('satellite')) && r.include.includes('geology')) {
    r.include = r.include.filter((x) => x !== 'geology'); applied.push('Geology overlay removed: it competes with the claims.');
  }
  if (Number.isInteger(r.facts_panel?.claims) && Number.isInteger(claimsCount) && r.facts_panel.claims !== claimsCount) {
    r.facts_panel = { ...r.facts_panel, claims: claimsCount }; applied.push(`Facts claim count set to the ${claimsCount} mapped claims.`);
  }
  return { request: r, applied };
}

// The review: each check is the house rule, its weight, and what the assistant should supply to fix it.
export function review(request, { claimsCount = null, logo = false } = {}) {
  const r = request || {};
  const type = r.map_type || 'claims';
  const basemap = r.basemap || FIRST_BASEMAP[type] || 'white';
  const facts = r.facts_panel || {};
  const fields = r.claims_callout?.fields || {};
  const title = String(r.title || '').trim();
  const words = title.split(/\s+/).filter(Boolean).length;
  const checks = [
    ['title_set', 3, title && !DEFAULT_TITLE.test(title), 'Pass title: the project name as the company writes it.'],
    ['title_short', 2, title && words >= 2 && words <= 6 && title.length <= 48, 'Shorten title to the project name: 2-5 words, about 40 characters.'],
    ['subtitle_set', 2, r.subtitle && !DEFAULT_SUBTITLE.test(r.subtitle) && r.subtitle !== title && r.subtitle.length <= 70, 'Pass subtitle: one line on what the map shows and where, e.g. "Mineral claims, Golden Triangle, British Columbia".'],
    ['plain_wording', 2, ![r.title, r.subtitle, r.claims_callout?.source_note].some((t) => BANNED.test(String(t || ''))), 'Remove disclaimers and marketing words from title, subtitle and source_note.'],
    ['company_named', 2, Boolean(r.company?.name), 'Pass company.name: the company\'s legal or trading name.'],
    ['website', 2, /^https:\/\//i.test(r.branding?.website || '') || Boolean(r.brand_kit || r.style_from_map), 'Pass branding.website: the company\'s own HTTPS site (its logo and colours are read from it).'],
    ['logo', 2, logo || Boolean(r.branding?.logo_url || r.branding?.logo_url_dark || r.brand_kit || r.style_from_map), 'Pass branding.logo_url: a direct public logo image from the company site, if the website alone did not supply one.'],
    ['quiet_basemap', 3, type === 'claims' ? ['white', 'light_grey'].includes(basemap) : !['dark', 'geology'].includes(basemap) && (!basemap.startsWith('satellite') || r.basemap_opacity < 1), 'Use a quiet basemap: white or light_grey for claims maps; terrain, hillshade or softened satellite otherwise.'],
    ['inset', 2, r.inset?.show !== false, 'Keep inset.show true.'],
    ['neighbours_subdued', 2, r.neighbours?.show !== false && (r.neighbours?.max_holders ?? 8) <= 5, 'Keep neighbours.show true with max_holders 3-5.'],
    ['callout', 2, r.claims_callout?.show !== false && Boolean(fields.project || facts.project), 'Pass facts_panel.project (or claims_callout.fields.project) so the callout names the project.'],
    ['facts', 2, Boolean(facts.project) && Boolean(facts.commodity || facts.ownership || facts.hectares || facts.tickers?.length), 'Pass facts_panel with verified facts from the company\'s site or latest release: commodity, ownership, hectares, tickers.'],
    ['facts_count', 3, !Number.isInteger(facts.claims) || !Number.isInteger(claimsCount) || facts.claims === claimsCount, 'facts_panel.claims must equal the mapped claim count.'],
    ['no_unverified_numbers', 3, !Object.values(fields).some((v) => UNVERIFIED.test(String(v))) && !(r.annotations?.length), 'Keep grades, resources and targets off the map unless the user supplied them with a source.'],
  ];
  const total = checks.reduce((s, c) => s + c[1], 0);
  const got = checks.reduce((s, c) => s + (c[2] ? c[1] : 0), 0);
  return {
    score: Math.round((got / total) * 100) / 10,
    passed: checks.filter((c) => c[2]).map((c) => c[0]),
    to_fix: checks.filter((c) => !c[2]).map(([id, weight, , hint]) => ({ id, weight, hint })),
  };
}

export const IMPROVE_PROMPT = `Improve an ExplorationMaps map so it reads like a finished investor or technical figure. Never invent facts.

1. Read the map. Call improve_exploration_map with { map, review_only: true }. It returns the map's current settings and a review: a score out of 10 and a to_fix list. The to_fix list is your to-do list. Keep everything else, including the same claims.

2. Research verifiable facts from the company's own website and its latest news release about this project, and nothing else besides the registry data. Note the source of each: project name as the company writes it, commodity, number of claims and hectares, ownership or option terms exactly as stated, access (only if stated), tickers, and the company's HTTPS website. If a fact cannot be verified, leave it out. Do not infer ownership from the registry holder.

3. Choose settings. map_type: claims for tenure and land, investor for a property story, infrastructure for access. Basemap: white or light_grey for claims maps; terrain or hillshade for the others; satellite only if asked, at basemap_opacity 0.6-0.8. Leave style out unless the brand needs a different one. Keep inset.show and neighbours.show true, with neighbours.max_holders 3-5.

4. Title and subtitle. company.name: the company's real name (atlas shows it above the title, so do not repeat it in the title). title: the project name only, 2-5 words, about 40 characters, with no disclaimers or marketing words. subtitle: one line on what the map shows and where, e.g. "Mineral claims, Golden Triangle, British Columbia".

5. Facts. facts_panel: verified items only; facts_panel.claims must equal the mapped claim count. claims_callout.fields: at most three short fields. No grades, resources, targets, drill results or coordinates unless the user supplied them.

6. Branding. branding.website: the company's HTTPS site. logo_url only if you found a direct public image URL there; primary_color and accent_color only if taken from the logo or site. If the user is signed in with a brand kit, do not override it.

7. Call improve_exploration_map once with { map, ...the arguments you decided }. It applies the house finishing rules, saves a new map and returns its share_url and a fresh review.

8. Check the new review. If to_fix still lists something you can fix from verified facts, make at most one more call. Then stop.

9. Report: the new share_url and png_download_url, the score before and after, what changed, and what you left out because it could not be verified (and what would fill it, e.g. a release link or logo file). Registry data is informational, not a title opinion or survey.`;

export const IMPROVE_PROMPTS = [{
  name: IMPROVE_PROMPT_NAME,
  title: 'Improve this map',
  description: 'Research the company and rebuild an ExplorationMaps map to the house standard: verified facts, brand, clean title, quiet basemap and callout.',
  arguments: [{ name: 'map', description: 'The map\'s share_url (or its 32-character id).', required: true }],
}];

export function improvePromptMessages(args) {
  const map = String(args?.map || '').trim();
  return {
    description: IMPROVE_PROMPTS[0].description,
    messages: [{ role: 'user', content: { type: 'text', text: `${IMPROVE_PROMPT}\n\nMap to improve: ${map || '(ask the user for the share link)'}` } }],
  };
}
