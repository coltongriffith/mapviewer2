// POST /api/qgis/v1/open — the plugin's "Open in ExplorationMaps".
//
// The plugin sends the claims it has loaded and any of the user's own layers
// they ticked. They are saved as a map in the account behind the API key and
// the answer carries the editor link for the browser. The same builder and
// the same save (project limit included) as POST /api/agent/v1/maps; only the
// input differs, because the plugin already holds the registry features.
import { createAgentMapProject } from '../../../shared/agentMapBuilder.js';
import { validateCreateMapInput } from '../../../shared/agentSchema.js';
import { firstMap, storedRequest } from '../../../shared/mcpImprove.js';
import { accountLook, applyAccountLook } from '../account-look.js';
import { applyCors, handleMethods, rateLimited, rateLimitedShared } from '../guard.js';
import { authenticateAgent } from '../agent-auth.js';
import { agentError, requestId } from '../agent-response.js';
import { serverSupabase } from '../supabase-server.js';
import { siteUrl } from './key.js';
import { QGIS_PROVINCES, enabledProvinces } from './provinces.js';
import { emailDomain, logQgisEvent, planTier } from './usage.js';

export const MAX_BODY_BYTES = 3.5 * 1024 * 1024;
// The save rejects a map over 2 MB. Subject claims and the user's layers
// always go in; neighbours are context and are left out when they would not fit.
export const MAP_BUDGET_BYTES = 1.8 * 1024 * 1024;
export const MAX_FEATURES_PER_LAYER = 5000;
export const MAX_OTHER_LAYERS = 6;

const GEOMETRY = /^(Multi)?(Point|LineString|Polygon)$/;
const size = (value) => Buffer.byteLength(JSON.stringify(value), 'utf8');
const text = (value, max) => String(value ?? '').replace(/\s+/g, ' ').trim().slice(0, max);

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return null; } }
  return null;
}

function validCoordinates(value, depth = 0) {
  if (!Array.isArray(value) || depth > 4) return false;
  if (typeof value[0] === 'number') return value.length >= 2 && Math.abs(value[0]) <= 180 && Math.abs(value[1]) <= 90;
  return value.length > 0 && value.every((part) => validCoordinates(part, depth + 1));
}

// The plugin's claim attributes, under the names the editor reads everywhere
// else (shared/claimData.js), so labels, holders and good-to dates work as
// they do for a claim loaded in the editor.
function claimFeature(feature, registry) {
  const p = feature.properties || {};
  const properties = {
    TENURE_NUMBER_ID: p.claim_id != null ? text(p.claim_id, 40) : undefined,
    CLAIM_NAME: p.claim_name ? text(p.claim_name, 120) : undefined,
    OWNER_NAME: p.holder ? text(p.holder, 200) : undefined,
    AREA_IN_HECTARES: Number.isFinite(Number(p.hectares)) && Number(p.hectares) > 0 ? Number(p.hectares) : undefined,
    GOOD_TO_DATE: /^\d{4}-\d{2}-\d{2}$/.test(String(p.good_to_date || '')) ? p.good_to_date : undefined,
    TITLE_TYPE_DESCRIPTION: p.title_type ? text(p.title_type, 80) : undefined,
    SOURCE: registry,
  };
  return { type: 'Feature', geometry: feature.geometry, properties: JSON.parse(JSON.stringify(properties)) };
}

function otherFeature(feature) {
  const properties = {};
  for (const [key, value] of Object.entries(feature.properties || {}).slice(0, 16)) {
    if (value == null || typeof value === 'object') continue;
    properties[text(key, 40)] = typeof value === 'number' || typeof value === 'boolean' ? value : text(value, 200);
  }
  return { type: 'Feature', geometry: feature.geometry, properties };
}

export function validateOpenRequest(body) {
  const fail = (message) => ({ ok: false, message });
  if (!body || typeof body !== 'object') return fail('Request body must be JSON.');
  const province = String(body.province || '').toLowerCase();
  if (!QGIS_PROVINCES[province]) return fail('province is not one the plugin supports.');
  const title = text(body.title, 160);
  if (!title) return fail('title is required.');
  if (!Array.isArray(body.layers) || !body.layers.length) return fail('layers must list at least one layer.');
  if (body.layers.length > 24) return fail('Too many layers. Send 24 or fewer.');

  const groups = { subject: [], neighbour: [], other: [] };
  for (const layer of body.layers) {
    const role = ['subject', 'neighbour', 'other'].includes(layer?.role) ? layer.role : null;
    const features = layer?.features?.features;
    if (!role || !Array.isArray(features)) return fail('Each layer needs a role and a GeoJSON FeatureCollection.');
    if (features.length > MAX_FEATURES_PER_LAYER) return fail(`A layer has more than ${MAX_FEATURES_PER_LAYER} features. Narrow it down first.`);
    const good = features.filter((f) => f?.type === 'Feature' && GEOMETRY.test(String(f.geometry?.type || '')) && validCoordinates(f.geometry.coordinates));
    if (role !== 'other' && good.some((f) => !/Polygon$/.test(f.geometry.type))) return fail('Claim layers must be polygons.');
    if (good.length) groups[role].push({ name: text(layer.name, 80) || 'Layer', features: good });
  }
  if (groups.other.length > MAX_OTHER_LAYERS) return fail(`Send ${MAX_OTHER_LAYERS} or fewer of your own layers.`);
  if (!groups.subject.length && !groups.neighbour.length && !groups.other.length) return fail('None of the layers had usable features.');
  return { ok: true, value: { province, title, subtitle: text(body.subtitle, 200), holder: text(body.holder, 200), groups } };
}

/** The claims layer, the optional neighbours and the user's layers, cut to the save limit. */
export function planMap(request) {
  const registry = QGIS_PROVINCES[request.province].source;
  const claims = (group) => group.flatMap((layer) => layer.features.map((f) => claimFeature(f, registry)));
  const collection = (features) => ({ type: 'FeatureCollection', features });
  // An extent search has no subject: every claim in view is the map.
  const hasSubject = request.groups.subject.length > 0;
  const primary = collection(claims(hasSubject ? request.groups.subject : request.groups.neighbour));
  const extraLayers = request.groups.other.map((layer) => ({ name: layer.name, source: 'QGIS layer', geojson: collection(layer.features.map(otherFeature)) }));
  const warnings = [];
  let neighbours = hasSubject && request.groups.neighbour.length ? collection(claims(request.groups.neighbour)) : null;
  const fixed = size(primary) + size(extraLayers);
  if (neighbours && fixed + size(neighbours) > MAP_BUDGET_BYTES) {
    neighbours = null;
    warnings.push('Neighbouring claims were left out to keep the map within the size limit. Add them in the editor with Nearby Claims.');
  }
  return { primary, neighbours, extraLayers, warnings, tooLarge: fixed > MAP_BUDGET_BYTES, registry };
}

export function createOpenHandler({ supabase = serverSupabase, authenticate = (req) => authenticateAgent(req, 'maps:create') } = {}) {
  return async function openHandler(req, res) {
    applyCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    if (handleMethods(req, res, ['POST'])) return;
    const rid = requestId(req);
    res.setHeader('X-Request-Id', rid);
    if (rateLimited(req, { max: 12, windowMs: 60_000, bucket: 'qgis-open-ip' })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many maps sent. Wait a minute and try again.', true);
    }

    const auth = await authenticate(req);
    if (!auth.ok) {
      return agentError(res, auth.status, auth.code, auth.status === 401
        ? 'Opening a map in ExplorationMaps needs your account. Sign in from the plugin settings.'
        : auth.message, Boolean(auth.retryable));
    }

    const body = parseBody(req);
    if (body && size(body) > MAX_BODY_BYTES) {
      return agentError(res, 413, 'PAYLOAD_TOO_LARGE', 'That is too much data to send. Untick some layers and try again.', false);
    }
    const checked = validateOpenRequest(body);
    if (!checked.ok) return agentError(res, 400, 'INVALID_REQUEST', checked.message, false);
    const request = checked.value;
    if (![...enabledProvinces()].includes(request.province)) {
      return agentError(res, 400, 'PROVINCE_DISABLED', `${QGIS_PROVINCES[request.province].label} is not available yet.`, false);
    }

    const sb = supabase();
    if (await rateLimitedShared(sb, req, { max: 30, windowSeconds: 3600, bucket: 'qgis-open', subject: auth.apiKey.userId })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many maps sent this hour. Try again later.', true);
    }

    const plan = planMap(request);
    if (plan.tooLarge) {
      return agentError(res, 413, 'MAP_TOO_COMPLEX', 'These layers are too large for one map. Untick some layers, or send a smaller set of claims.', false);
    }

    const holders = [...new Set(plan.primary.features.map((f) => f.properties.OWNER_NAME).filter(Boolean))];
    const company = request.holder || (holders.length === 1 ? holders[0] : '');
    // The same house rules as a map made by an assistant (shared/mcpImprove.js).
    const args = firstMap({
      map_type: 'claims',
      // The plugin names every map "<holder> – Mineral Claims"; the subtitle says that already.
      title: request.title.replace(/\s*[–—-]\s*Mineral Claims$/i, '') || request.title,
      ...(request.subtitle ? { subtitle: request.subtitle } : {}),
      jurisdiction: request.province,
      ...(company ? { company: { name: company } } : {}),
      // Only satisfies the schema's "what to map" rule; the features are supplied below.
      search: { type: 'company', query: company || request.title },
    });
    // The account's default brand kit, when there is one. A map without it still opens.
    const look = await accountLook(sb, auth.apiKey.userId).catch(() => null);
    const accent = look?.config?.accentColor;
    const input = validateCreateMapInput({ ...args, ...(/^#[0-9a-f]{6}$/i.test(accent || '') ? { branding: { primary_color: accent } } : {}) });
    if (!input.ok) return agentError(res, 400, 'INVALID_REQUEST', 'The map request is invalid.', false, input.errors);

    const base = { api_key_id: auth.apiKey.id, user_id: auth.apiKey.userId, province: request.province };
    let created;
    try {
      const project = createAgentMapProject(input.value, {
        featureCollection: plan.primary,
        neighbours: plan.neighbours,
        source: plan.registry,
        extraLayers: plan.extraLayers,
        // A holder search can return claims far apart; open on the largest group.
        focusMainArea: Boolean(request.holder),
      });
      if (look?.config) project.layout = applyAccountLook(project.layout, look);
      // Lets "Improve this map" rebuild it. Without a holder, only the exact claims can.
      const kept = storedRequest(args, plan.primary);
      if (!company) delete kept.search;
      project.agent = { v: 1, request: kept, claims: plan.primary.features.length, ...(request.holder ? { main_area: true } : {}) };
      const { data, error } = await sb.rpc('create_agent_project_and_share', {
        p_user_id: auth.apiKey.userId,
        p_name: request.title,
        p_payload: project,
        p_api_key_id: auth.apiKey.id,
      });
      if (error) throw error;
      created = data;
    } catch (error) {
      const message = String(error?.message || '');
      await logQgisEvent(sb, req, 'open_map', { ...base, status: /PROJECT_LIMIT/.test(message) ? 'project_limit' : 'failed' });
      if (/PROJECT_LIMIT/.test(message)) {
        return agentError(res, 402, 'PROJECT_LIMIT', `Your plan's saved maps are all in use. Delete one at ${siteUrl()}/dashboard, or upgrade for unlimited maps: ${siteUrl()}/account.`, false);
      }
      if (/MAP_TOO_COMPLEX/.test(message)) {
        return agentError(res, 413, 'MAP_TOO_COMPLEX', 'These layers are too large for one map. Untick some layers and try again.', false);
      }
      if (/SHARE_RATE_LIMIT/.test(message)) return agentError(res, 429, 'RATE_LIMITED', 'Too many maps sent this hour. Try again later.', true);
      return agentError(res, 500, 'INTERNAL_ERROR', 'The map could not be saved. Try again.', true);
    }

    await logQgisEvent(sb, req, 'open_map', {
      ...base,
      status: 'ok',
      tier: await planTier(sb, auth.apiKey.userId),
      email_domain: await emailDomain(sb, auth.apiKey.userId),
      detail: { claims: plan.primary.features.length, layers: plan.extraLayers.length, neighbours: plan.neighbours?.features.length || 0 },
    });

    return res.status(201).json({
      id: created.project_id,
      title: request.title,
      // Signed in as the account owner this opens the saved map for editing.
      editor_url: `${siteUrl()}/?project=${created.project_id}&utm_source=qgis`,
      share_url: `${siteUrl()}/map/${created.share_id}`,
      claims: plan.primary.features.length,
      layers: plan.extraLayers.length,
      neighbours: plan.neighbours?.features.length || 0,
      warnings: plan.warnings,
      request_id: rid,
    });
  };
}

export default createOpenHandler();
