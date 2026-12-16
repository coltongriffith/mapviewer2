// GET /api/qgis/v1/claims — claim polygons for the QGIS plugin.
//
// Reads through the existing registry search (api/claims.js, api/bc-claims.js)
// and reshapes each record to the plugin's fixed attribute set. Nothing here
// talks to a registry directly, so every paging, retry and scoping rule in
// those handlers still applies.
import { applyCors, clientIp, handleMethods, queryTooLong, rateLimited, rateLimitedShared, validateBbox, validateTerm } from '../guard.js';
import { runClaimsSearch } from '../claims-internal.js';
import { claimProperty } from '../../../shared/claimData.js';
import { agentError } from '../agent-response.js';
import { serverSupabase } from '../supabase-server.js';
import { companiesForTicker, foldName } from './directory.js';
import { QGIS_PROVINCES, QGIS_DISCLAIMER, enabledProvinces } from './provinces.js';
import { logQgisEvent } from './usage.js';

const DEFAULT_PAGE_SIZE = 500;
const MAX_PAGE_SIZE = 1000;
// Vercel refuses a response over 4.5 MB; a page stops well short of it.
const MAX_PAGE_BYTES = 3_000_000;
const MAX_NEIGHBOURS = 3000;
const MAX_NEIGHBOUR_WINDOWS = 4;
const CACHE_TTL_MS = 15 * 60_000;
const CACHE_MAX = 24;

const cache = new Map();

export function clearClaimsCache() { cache.clear(); }

function round6(value) {
  if (!Array.isArray(value)) return value;
  return typeof value[0] === 'number' ? [Math.round(value[0] * 1e6) / 1e6, Math.round(value[1] * 1e6) / 1e6] : value.map(round6);
}

function eachPoint(coordinates, visit) {
  if (!Array.isArray(coordinates)) return;
  if (typeof coordinates[0] === 'number') { visit(coordinates); return; }
  coordinates.forEach((part) => eachPoint(part, visit));
}

export function featureBounds(feature) {
  let w = Infinity, s = Infinity, e = -Infinity, n = -Infinity;
  eachPoint(feature?.geometry?.coordinates, ([x, y]) => {
    if (x < w) w = x; if (x > e) e = x; if (y < s) s = y; if (y > n) n = y;
  });
  return Number.isFinite(w) ? [w, s, e, n] : null;
}

// Spherical ring area in hectares; registries that publish no area column
// (Ontario) still get a usable figure.
function ringAreaHa(ring) {
  const R = 6371008.8;
  let total = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const [x1, y1] = ring[i], [x2, y2] = ring[i + 1];
    total += ((x2 - x1) * Math.PI / 180) * (2 + Math.sin(y1 * Math.PI / 180) + Math.sin(y2 * Math.PI / 180));
  }
  return Math.abs(total * R * R / 2) / 10000;
}

export function geometryAreaHa(geometry) {
  const polygons = geometry?.type === 'Polygon' ? [geometry.coordinates] : geometry?.type === 'MultiPolygon' ? geometry.coordinates : [];
  let total = 0;
  for (const rings of polygons) {
    rings.forEach((ring, index) => { total += (index === 0 ? 1 : -1) * ringAreaHa(ring); });
  }
  return total > 0 ? Math.round(total * 100) / 100 : null;
}

function isoDate(value) {
  if (value == null || value === '') return null;
  if (typeof value === 'number') return new Date(value).toISOString().slice(0, 10);
  const match = String(value).match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : null;
}

/** Good-to date inside the next 12 calendar months (or already past). */
export function expiryStatus(goodTo, today = new Date()) {
  if (!goodTo) return { expiry_flag: false, days_to_expiry: null };
  const due = Date.parse(`${goodTo}T00:00:00Z`);
  if (!Number.isFinite(due)) return { expiry_flag: false, days_to_expiry: null };
  const start = Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), today.getUTCDate());
  const horizon = Date.UTC(today.getUTCFullYear() + 1, today.getUTCMonth(), today.getUTCDate());
  return { expiry_flag: due < horizon, days_to_expiry: Math.round((due - start) / 86_400_000) };
}

// Ontario prefixes each holder with its percentage: "(100) Dryden Gold Corp.".
// A sole holder is shown by name alone; shared titles keep the registry's text.
function cleanHolder(value) {
  const text = String(value ?? '').trim();
  if (!text) return null;
  const sole = text.match(/^\(100(?:\.0+)?\)\s*(.+)$/);
  if (sole && !/\(\d/.test(sole[1])) return sole[1].trim();
  // Saskatchewan appends the share ("CAMECO CORPORATION: 100.000%"), Yukon too ("Banyan Gold Corporation - 100%").
  const whole = text.match(/^([^:;]+?)(?::| -)\s*100(?:\.0+)?%$/);
  return whole ? whole[1].trim() : text;
}

export function toPluginFeature(feature, role, province, today) {
  if (!feature?.geometry || !/Polygon$/.test(feature.geometry.type)) return null;
  const config = QGIS_PROVINCES[province];
  const goodTo = isoDate(claimProperty(feature, 'GOOD_TO_DATE'));
  const area = Number(claimProperty(feature, 'AREA_IN_HECTARES', 'AREA_HA'));
  const tenure = claimProperty(feature, 'TENURE_TYPE_DESCRIPTION');
  const subType = claimProperty(feature, 'TENURE_SUB_TYPE_DESCRIPTION');
  const titleType = tenure && subType
    ? `${tenure} ${String(subType).toLowerCase()}`
    : claimProperty(feature, 'TITLE_TYPE_DESCRIPTION', 'TITLE_TYPE_DESC');
  const id = claimProperty(feature, 'TENURE_NUMBER_ID', 'TAG_NUMBER', 'CLAIM_NUMBER');
  return {
    type: 'Feature',
    geometry: { type: feature.geometry.type, coordinates: round6(feature.geometry.coordinates) },
    properties: {
      role,
      holder: cleanHolder(claimProperty(feature, 'OWNER_NAME', 'HOLDER')),
      claim_id: id == null ? null : String(id),
      claim_name: claimProperty(feature, 'CLAIM_NAME') ?? null,
      hectares: Number.isFinite(area) && area > 0 ? Math.round(area * 100) / 100 : geometryAreaHa(feature.geometry),
      good_to_date: goodTo,
      ...expiryStatus(goodTo, today),
      province: config.abbrev,
      title_type: titleType ? String(titleType) : null,
      tenure_type: tenure ? String(tenure) : null,
      // BC keeps a claim alive past its good-to date while it is protected.
      protected: String(claimProperty(feature, 'PROTECTED_IND') || '').toUpperCase() === 'Y',
      source: config.source,
    },
  };
}

function dedupe(features) {
  const seen = new Set();
  return features.filter((feature) => {
    const key = feature.properties.claim_id;
    if (!key) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function centre(bounds) { return [(bounds[0] + bounds[2]) / 2, (bounds[1] + bounds[3]) / 2]; }

/**
 * Windows to search for neighbours. A company's claims can sit in several
 * districts hundreds of kilometres apart; one box around all of them would
 * pull in half a province. Claims are grouped by proximity and the largest
 * groups each get their own padded window.
 */
export function neighbourWindows(features, maxWindows = MAX_NEIGHBOUR_WINDOWS) {
  const groups = [];
  for (const feature of features) {
    const bounds = featureBounds(feature);
    if (!bounds) continue;
    const [x, y] = centre(bounds);
    const group = groups.find((g) => x > g.bounds[0] - 0.35 && x < g.bounds[2] + 0.35 && y > g.bounds[1] - 0.22 && y < g.bounds[3] + 0.22);
    if (group) {
      group.bounds = [Math.min(group.bounds[0], bounds[0]), Math.min(group.bounds[1], bounds[1]), Math.max(group.bounds[2], bounds[2]), Math.max(group.bounds[3], bounds[3])];
      group.count += 1;
    } else groups.push({ bounds, count: 1 });
  }
  return groups
    .sort((a, b) => b.count - a.count)
    .slice(0, maxWindows)
    .map(({ bounds: [w, s, e, n] }) => {
      const padX = Math.min(Math.max((e - w) * 0.35, 0.06), 0.5);
      const padY = Math.min(Math.max((n - s) * 0.35, 0.04), 0.35);
      return [w - padX, s - padY, e + padX, n + padY].map((v) => Math.round(v * 1e5) / 1e5);
    });
}

function paginate(features, pageSize) {
  const pages = [];
  let current = [], bytes = 0;
  for (const feature of features) {
    const size = Buffer.byteLength(JSON.stringify(feature), 'utf8') + 1;
    if (current.length && (current.length >= pageSize || bytes + size > MAX_PAGE_BYTES)) {
      pages.push(current); current = []; bytes = 0;
    }
    current.push(feature); bytes += size;
  }
  if (current.length || !pages.length) pages.push(current);
  return pages;
}

function cacheGet(key) {
  const hit = cache.get(key);
  if (!hit) return null;
  if (Date.now() - hit.at > CACHE_TTL_MS) { cache.delete(key); return null; }
  return hit.value;
}

function cacheSet(key, value) {
  if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
  cache.set(key, { at: Date.now(), value });
}

async function resolveClaims({ province, holders, exactHolders, bbox, neighbours, ip, search, today }) {
  const warnings = [];
  let subject = [];
  let truncated = false;

  if (holders.length) {
    const wanted = new Set(exactHolders.map(foldName));
    for (const holder of holders) {
      const found = await search({ jurisdiction: province, query: holder, type: 'company', clientIp: ip });
      if (found?.meta?.truncated) truncated = true;
      if (found?.meta?.relaxed) warnings.push(`The registry search for "${holder}" was relaxed; check the holders returned.`);
      for (const raw of found?.features || []) {
        const feature = toPluginFeature(raw, 'subject', province, today);
        if (!feature) continue;
        // A directory match names the registered owner exactly, so a
        // contains-search must not drag in a similarly named company.
        if (wanted.size && !wanted.has(foldName(feature.properties.holder))) continue;
        subject.push(feature);
      }
    }
    subject = dedupe(subject);
    if (bbox) {
      subject = subject.filter((feature) => {
        const b = featureBounds(feature);
        return b && b[2] >= bbox[0] && b[0] <= bbox[2] && b[3] >= bbox[1] && b[1] <= bbox[3];
      });
    }
    const distinct = [...new Set(subject.map((f) => f.properties.holder).filter(Boolean))];
    if (!wanted.size && distinct.length > 1) {
      warnings.push(`The search matched ${distinct.length} registered holders: ${distinct.slice(0, 6).join('; ')}${distinct.length > 6 ? '; …' : ''}.`);
    }
  }

  let others = [];
  const wantNeighbours = holders.length ? neighbours && subject.length > 0 : true;
  if (wantNeighbours) {
    const windows = holders.length ? neighbourWindows(subject) : [bbox];
    const subjectIds = new Set(subject.map((f) => f.properties.claim_id));
    const tenureTypes = new Set(subject.map((f) => f.properties.tenure_type).filter(Boolean));
    let failed = 0;
    for (const window of windows) {
      try {
        const found = await search({ jurisdiction: province, bbox: window, clientIp: ip });
        if (found?.meta?.truncated) truncated = true;
        for (const raw of found?.features || []) {
          const feature = toPluginFeature(raw, holders.length ? 'neighbour' : 'extent', province, today);
          if (!feature || subjectIds.has(feature.properties.claim_id)) continue;
          // Placer and coal tenures overlie mineral claims; beside a mineral
          // property they are clutter, not neighbours.
          if (tenureTypes.size && feature.properties.tenure_type && !tenureTypes.has(feature.properties.tenure_type)) continue;
          others.push(feature);
        }
      } catch (error) {
        if (!holders.length) throw error;
        failed += 1;
      }
    }
    if (failed) warnings.push('Some neighbouring claims could not be loaded from the registry; the subject claims are complete.');
    others = dedupe(others);
    if (holders.length && subject.length) {
      const anchors = neighbourWindows(subject).map(centre);
      const distance = (feature) => {
        const b = featureBounds(feature);
        const [x, y] = centre(b);
        return Math.min(...anchors.map(([ax, ay]) => (x - ax) ** 2 + (y - ay) ** 2));
      };
      others = others.map((f) => [distance(f), f]).sort((a, b) => a[0] - b[0]).map(([, f]) => f);
    }
    if (others.length > MAX_NEIGHBOURS) {
      warnings.push(`Showing the ${MAX_NEIGHBOURS} nearest of ${others.length} ${holders.length ? 'neighbouring claims' : 'claims in this extent'}. Zoom in for the rest.`);
      others = others.slice(0, MAX_NEIGHBOURS);
      truncated = true;
    }
  }

  if (truncated && !warnings.some((w) => /nearest/.test(w))) warnings.push('The registry returned a partial result for this search.');
  return { subject, others, warnings, truncated };
}

export function createClaimsHandler({ search = runClaimsSearch, now = () => new Date(), supabase = serverSupabase } = {}) {
  return async function claimsHandler(req, res) {
    applyCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    if (handleMethods(req, res, ['GET'])) return;
    if (queryTooLong(req)) return agentError(res, 414, 'INVALID_REQUEST', 'Query string too long.', false);
    if (rateLimited(req, { max: 40, windowMs: 60_000, bucket: 'qgis-claims' })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many claim searches. Wait a minute and try again.', true);
    }

    const province = String(req.query?.province || '').toLowerCase();
    if (!QGIS_PROVINCES[province]) return agentError(res, 400, 'INVALID_REQUEST', `province must be one of ${Object.keys(QGIS_PROVINCES).join(', ')}.`, false);
    if (!enabledProvinces().has(province)) {
      return agentError(res, 403, 'PROVINCE_DISABLED', `${QGIS_PROVINCES[province].label} claims are not available in the plugin yet.`, false);
    }

    let bbox = null;
    if (req.query?.bbox) {
      const checked = validateBbox(req.query.bbox);
      if (!checked.ok) return agentError(res, 400, 'INVALID_REQUEST', checked.error, false);
      bbox = checked.bbox;
    }

    let holders = [];
    let exactHolders = [];
    let label = null;
    const ticker = String(req.query?.ticker || '').trim();
    const holder = String(req.query?.holder || '').trim();
    if (ticker) {
      if (!/^[A-Za-z0-9.:\s-]{1,16}$/.test(ticker)) return agentError(res, 400, 'INVALID_REQUEST', 'ticker is not valid.', false);
      const rows = companiesForTicker(ticker, province);
      if (!rows.length) {
        return agentError(res, 404, 'NOT_FOUND', `No ${QGIS_PROVINCES[province].label} claim holder is on file for ticker ${ticker.toUpperCase()}. Search by the registered holder name instead.`, false);
      }
      holders = [...new Set(rows.map((row) => row.holder))];
      exactHolders = holders;
      label = rows[0].name;
    } else if (holder) {
      const checked = validateTerm(holder);
      if (!checked.ok) return agentError(res, 400, 'INVALID_REQUEST', checked.error, false);
      holders = [checked.term];
      if (req.query?.exact === '1') exactHolders = holders;
      label = checked.term;
    } else if (!bbox) {
      return agentError(res, 400, 'INVALID_REQUEST', 'Give a holder, a ticker or a bbox.', false);
    }

    const neighbours = req.query?.neighbours !== '0';
    const pageSize = Math.min(Math.max(parseInt(req.query?.page_size, 10) || DEFAULT_PAGE_SIZE, 1), MAX_PAGE_SIZE);
    const page = Math.max(parseInt(req.query?.page, 10) || 1, 1);
    const key = JSON.stringify([province, holders, exactHolders.length > 0, bbox, neighbours, pageSize]);

    let entry = cacheGet(key);
    if (!entry) {
      // The shared limit counts registry work, so a cached page is free.
      let sb = null;
      try { sb = supabase(); } catch { sb = null; }
      if (await rateLimitedShared(sb, req, { max: 120, windowSeconds: 3600, bucket: 'qgis-claims' })) {
        return agentError(res, 429, 'RATE_LIMITED', 'Hourly claim search limit reached. Try again later.', true);
      }
      try {
        const today = now();
        const resolved = await resolveClaims({ province, holders, exactHolders, bbox, neighbours, ip: clientIp(req), search, today });
        entry = {
          pages: paginate([...resolved.subject, ...resolved.others], pageSize),
          subjectTotal: resolved.subject.length,
          otherTotal: resolved.others.length,
          warnings: resolved.warnings,
          truncated: resolved.truncated,
          retrievedAt: today.toISOString(),
        };
        cacheSet(key, entry);
        await logQgisEvent(sb, req, 'claims_search', {
          province, status: 'ok', detail: { mode: ticker ? 'ticker' : holder ? 'holder' : 'extent', features: resolved.subject.length + resolved.others.length },
        });
      } catch (error) {
        const status = error?.status === 400 ? 400 : error?.status === 429 ? 429 : 503;
        if (status === 400) return agentError(res, 400, 'INVALID_REQUEST', String(error.message || 'The claim search is not valid.'), false);
        if (status === 429) return agentError(res, 429, 'RATE_LIMITED', 'The registry is busy. Try again in a minute.', true);
        return agentError(res, 503, 'CLAIM_PROVIDER_UNAVAILABLE', `${QGIS_PROVINCES[province].source} is temporarily unavailable. Try again shortly.`, true);
      }
    }

    const total = entry.subjectTotal + entry.otherTotal;
    if (!total) {
      return agentError(res, 404, 'NOT_FOUND', holders.length
        ? `No ${QGIS_PROVINCES[province].label} claims are registered to "${label}".`
        : 'No claims were found in this extent.', false);
    }
    if (page > entry.pages.length) return agentError(res, 400, 'INVALID_REQUEST', `page must be between 1 and ${entry.pages.length}.`, false);

    const config = QGIS_PROVINCES[province];
    res.setHeader('Cache-Control', 'public, s-maxage=900, stale-while-revalidate=3600');
    return res.status(200).json({
      type: 'FeatureCollection',
      features: entry.pages[page - 1],
      meta: {
        province,
        query: { holder: holder || null, ticker: ticker ? ticker.toUpperCase() : null, bbox, neighbours },
        label,
        page,
        page_size: pageSize,
        pages: entry.pages.length,
        total,
        subject_total: entry.subjectTotal,
        neighbour_total: entry.otherTotal,
        truncated: entry.truncated,
        retrieved_at: entry.retrievedAt,
        source: config.source,
        attribution: config.attribution,
        licence_url: config.licence_url,
        disclaimer: QGIS_DISCLAIMER,
        warnings: entry.warnings,
      },
    });
  };
}

export default createClaimsHandler();
