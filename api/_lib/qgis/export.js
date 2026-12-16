// POST /api/qgis/v1/export — render an investor figure from the layers the
// plugin sends. The tier is read from the account behind the API key on every
// request, so the footer cannot be removed from the client.
import { applyCors, handleMethods, rateLimited, rateLimitedShared } from '../guard.js';
import { authenticateAgent } from '../agent-auth.js';
import { agentError, requestId } from '../agent-response.js';
import { serverSupabase } from '../supabase-server.js';
import { LAYOUTS, renderFigureSvg } from './render.js';
import { loadBrand } from './brand.js';
import { measureText, svgToPdf, svgToPng } from './raster.js';
import { keyEntitlement, siteUrl } from './key.js';
import { EXPORT_WINDOW_HOURS, emailDomain, logQgisEvent } from './usage.js';

export const MAX_BODY_BYTES = 3_600_000;
const MAX_LAYERS = 12;
const MAX_FEATURES = 12_000;
const MAX_VERTICES = 600_000;
const MAX_BACKDROP_CHARS = 2_600_000;
// Vercel refuses a response over 4.5 MB. A PNG over this is re-rendered smaller.
const MAX_PNG_BYTES = 4_200_000;
const PNG_SCALES = [2.4, 1.9, 1.5, 1.2];
const ROLES = new Set(['subject', 'neighbour', 'other']);
const GEOMETRY = /^(Multi)?(Polygon|LineString|Point)$/;

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return null; } }
  return null;
}

const stripControl = (value) => Array.from(value, (ch) => (ch.charCodeAt(0) < 32 || ch.charCodeAt(0) === 127 ? ' ' : ch)).join('');
const text = (value, max) => (typeof value === 'string' ? stripControl(value).trim().slice(0, max) : '');

function validCoordinates(coordinates, counter) {
  if (!Array.isArray(coordinates)) return false;
  if (typeof coordinates[0] === 'number') {
    counter.vertices += 1;
    return coordinates.length >= 2 && Number.isFinite(coordinates[0]) && Number.isFinite(coordinates[1])
      && Math.abs(coordinates[0]) <= 180 && Math.abs(coordinates[1]) <= 90;
  }
  return coordinates.every((part) => validCoordinates(part, counter));
}

/** @returns {{ ok: true, value: object } | { ok: false, status: number, code: string, message: string }} */
export function validateExportRequest(body) {
  const fail = (message, status = 400, code = 'INVALID_REQUEST') => ({ ok: false, status, code, message });
  if (!body) return fail('Request body must be valid JSON.');

  const format = String(body.format || '').toLowerCase();
  if (format !== 'png' && format !== 'pdf') return fail('format must be png or pdf.');
  const layout = String(body.layout || 'letter_landscape');
  if (!LAYOUTS[layout]) return fail(`layout must be one of ${Object.keys(LAYOUTS).join(', ')}.`);

  const title = text(body.title, 120);
  if (!title) return fail('A title is required.');

  const extent = Array.isArray(body.extent) ? body.extent.map(Number) : [];
  if (extent.length !== 4 || !extent.every(Number.isFinite)) return fail('extent must be [west, south, east, north] in WGS84.');
  const [w, s, e, n] = extent;
  if (w >= e || s >= n || w < -180 || e > 180 || s < -85 || n > 85) return fail('extent is not a valid WGS84 bounding box.');
  if (e - w > 60 || n - s > 40) return fail('The map extent is too large for a property figure. Zoom in.');

  if (!Array.isArray(body.layers) || !body.layers.length) return fail('Choose at least one layer to export.');
  if (body.layers.length > MAX_LAYERS) return fail(`A figure can carry at most ${MAX_LAYERS} layers.`);
  const counter = { vertices: 0 };
  let featureCount = 0;
  const layers = [];
  for (const raw of body.layers) {
    const features = raw?.features?.features;
    if (!Array.isArray(features)) return fail('Each layer needs a GeoJSON FeatureCollection in features.');
    const kept = [];
    for (const feature of features) {
      const geometry = feature?.geometry;
      if (!geometry) continue;
      if (!GEOMETRY.test(String(geometry.type)) || !validCoordinates(geometry.coordinates, counter)) {
        return fail('A layer contains geometry that is not valid WGS84 GeoJSON.');
      }
      const props = feature.properties && typeof feature.properties === 'object' ? feature.properties : {};
      const clean = {};
      for (const [key, value] of Object.entries(props).slice(0, 12)) {
        if (typeof value === 'string') clean[key.slice(0, 40)] = text(value, 160);
        else if (typeof value === 'number' || typeof value === 'boolean') clean[key.slice(0, 40)] = value;
      }
      kept.push({ type: 'Feature', geometry: { type: geometry.type, coordinates: geometry.coordinates }, properties: clean });
    }
    featureCount += kept.length;
    const style = raw.style && typeof raw.style === 'object' ? raw.style : {};
    layers.push({
      name: text(raw.name, 80) || 'Layer',
      role: ROLES.has(raw.role) ? raw.role : 'other',
      style: { fill: style.fill, stroke: style.stroke, fill_opacity: Number(style.fill_opacity), stroke_width: Number(style.stroke_width) },
      label_field: text(raw.label_field, 40) || null,
      features: { type: 'FeatureCollection', features: kept },
    });
  }
  if (!featureCount) return fail('None of the chosen layers has features in the current map extent.');
  if (featureCount > MAX_FEATURES || counter.vertices > MAX_VERTICES) {
    return fail('The figure has too much detail to render. Zoom in or export fewer layers.', 413, 'PAYLOAD_TOO_LARGE');
  }
  for (const layer of layers) {
    if (!Number.isFinite(layer.style.fill_opacity)) delete layer.style.fill_opacity;
    if (!Number.isFinite(layer.style.stroke_width)) delete layer.style.stroke_width;
  }

  let backdrop = null;
  if (body.backdrop) {
    const image = typeof body.backdrop.image === 'string' ? body.backdrop.image : '';
    const mime = String(body.backdrop.mime || '');
    const bbox = Array.isArray(body.backdrop.bbox_3857) ? body.backdrop.bbox_3857.map(Number) : [];
    if (!/^image\/(jpeg|png)$/.test(mime)) return fail('backdrop.mime must be image/jpeg or image/png.');
    if (!image || image.length > MAX_BACKDROP_CHARS || !/^[A-Za-z0-9+/]+={0,2}$/.test(image)) {
      return fail('The backdrop image is missing, not base64, or too large.', image.length > MAX_BACKDROP_CHARS ? 413 : 400, image.length > MAX_BACKDROP_CHARS ? 'PAYLOAD_TOO_LARGE' : 'INVALID_REQUEST');
    }
    // The declared type must be what the bytes are: only JPEG and PNG reach the renderer.
    const head = Buffer.from(image.slice(0, 16), 'base64');
    const isJpeg = head[0] === 0xff && head[1] === 0xd8;
    const isPng = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    if ((mime === 'image/jpeg' && !isJpeg) || (mime === 'image/png' && !isPng)) return fail('The backdrop is not a JPEG or PNG image.');
    if (bbox.length !== 4 || !bbox.every(Number.isFinite) || bbox[0] >= bbox[2] || bbox[1] >= bbox[3]) return fail('backdrop.bbox_3857 is not valid.');
    backdrop = { image, mime, bbox_3857: bbox, attribution: text(body.backdrop.attribution, 200) || null };
  }

  const sources = Array.isArray(body.sources) ? body.sources.map((line) => text(line, 220)).filter(Boolean).slice(0, 5) : [];
  return { ok: true, value: { format, layout, title, subtitle: text(body.subtitle, 160) || null, extent, layers, backdrop, sources } };
}

export async function renderExport(request, { footer, date = new Date(), brand = null }) {
  const figure = renderFigureSvg(request, { footer, measure: measureText, date, brand });
  if (request.format === 'pdf') {
    return { buffer: await svgToPdf(figure.svg, { ...figure.layout, title: request.title }), type: 'application/pdf', stats: figure.stats };
  }
  let png = null;
  for (const scale of PNG_SCALES) {
    png = svgToPng(figure.svg, Math.round(figure.width * scale));
    if (png.length <= MAX_PNG_BYTES) break;
  }
  if (png.length > MAX_PNG_BYTES) {
    const error = new Error('The rendered image is too large to return. Export without the backdrop or use PDF.');
    error.status = 413;
    throw error;
  }
  return { buffer: png, type: 'image/png', stats: figure.stats };
}

export function createExportHandler({ supabase = serverSupabase, authenticate = authenticateAgent, now = () => new Date() } = {}) {
  return async function exportHandler(req, res) {
    applyCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    if (handleMethods(req, res, ['POST'])) return;
    const rid = requestId(req);
    res.setHeader('X-Request-Id', rid);

    if (rateLimited(req, { max: 20, windowMs: 60_000, bucket: 'qgis-export-ip' })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many export requests. Wait a minute and try again.', true);
    }

    const auth = await authenticate(req);
    if (!auth.ok) {
      const message = auth.status === 401
        ? 'Exporting needs a free ExplorationMaps API key. Add one in the plugin settings.'
        : auth.message;
      return agentError(res, auth.status, auth.code, message, Boolean(auth.retryable));
    }

    const body = parseBody(req);
    if (body && Buffer.byteLength(JSON.stringify(body), 'utf8') > MAX_BODY_BYTES) {
      return agentError(res, 413, 'PAYLOAD_TOO_LARGE', 'The export request is too large. Zoom in or export fewer layers.', false);
    }
    const checked = validateExportRequest(body);
    if (!checked.ok) return agentError(res, checked.status, checked.code, checked.message, false);
    const request = checked.value;

    const sb = supabase();
    const entitlement = await keyEntitlement(sb, auth.apiKey);
    const base = { api_key_id: auth.apiKey.id, user_id: auth.apiKey.userId, tier: entitlement.tier, format: request.format };

    let over = entitlement.used != null && entitlement.used >= entitlement.limit;
    if (entitlement.used == null) {
      // Usage table unavailable: the shared limiter still bounds the day.
      over = await rateLimitedShared(sb, req, {
        max: entitlement.limit, windowSeconds: EXPORT_WINDOW_HOURS * 3600, bucket: 'qgis-export', subject: auth.apiKey.userId,
      });
    }
    if (over) {
      await logQgisEvent(sb, req, 'export', { ...base, status: 'rate_limited' });
      const upgrade = entitlement.tier === 'free' ? ` Pro raises the limit and removes the footer: ${siteUrl()}/account.` : '';
      return agentError(res, 429, 'RATE_LIMITED', `Export limit reached: ${entitlement.limit} renders per ${EXPORT_WINDOW_HOURS} hours on the ${entitlement.tier === 'free' ? 'Free' : 'paid'} plan.${upgrade}`, true);
    }

    // Brand kits are a paid feature, read from the account here and never from the request.
    // Only an explicit brand: false opts out.
    const brand = entitlement.tier !== 'free' && body?.brand !== false ? await loadBrand(sb, auth.apiKey.userId) : null;

    let rendered;
    try {
      rendered = await renderExport(request, { footer: entitlement.footer, date: now(), brand });
    } catch (error) {
      await logQgisEvent(sb, req, 'export', { ...base, status: 'failed' });
      if (error?.status === 413) return agentError(res, 413, 'PAYLOAD_TOO_LARGE', String(error.message), false);
      if (process.env.NODE_ENV !== 'production') console.warn('[qgis-export]', error);
      return agentError(res, 500, 'RENDER_FAILED', 'The figure could not be rendered. Try again, or export without the backdrop.', true);
    }

    await logQgisEvent(sb, req, 'export', {
      ...base,
      status: 'ok',
      email_domain: await emailDomain(sb, auth.apiKey.userId),
      detail: { layout: request.layout, layers: request.layers.length, backdrop: Boolean(request.backdrop), bytes: rendered.buffer.length, labels: rendered.stats.labels_placed, ...(brand ? { brand_kit: brand.name } : {}) },
    });

    const remaining = entitlement.remaining == null ? '' : String(Math.max(0, entitlement.remaining - 1));
    res.setHeader('Content-Type', rendered.type);
    res.setHeader('Content-Length', String(rendered.buffer.length));
    res.setHeader('Content-Disposition', `attachment; filename="explorationmaps-figure.${request.format}"`);
    res.setHeader('X-EM-Tier', entitlement.tier);
    res.setHeader('X-EM-Footer', entitlement.footer ? '1' : '0');
    if (brand) res.setHeader('X-EM-Brand-Kit', encodeURIComponent(brand.name));
    if (remaining) res.setHeader('X-EM-Exports-Remaining', remaining);
    res.setHeader('Access-Control-Expose-Headers', 'X-EM-Tier, X-EM-Footer, X-EM-Brand-Kit, X-EM-Exports-Remaining, X-Request-Id');
    return res.status(200).end(rendered.buffer);
  };
}

export default createExportHandler();
