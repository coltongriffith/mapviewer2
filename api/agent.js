import capabilitiesHandler from './_lib/agent/capabilities.js';
import keysHandler from './_lib/agent/keys.js';
import mapsHandler from './_lib/agent/maps.js';
import previewHandler from './_lib/agent/preview.js';

// QGIS plugin API (/api/qgis/v1/*). Loaded on demand: the export renderer
// brings a rasteriser and fonts the other actions never need.
const QGIS_HANDLERS = {
  'qgis-companies': () => import('./_lib/qgis/companies.js'),
  'qgis-claims': () => import('./_lib/qgis/claims.js'),
  'qgis-key': () => import('./_lib/qgis/key.js'),
  'qgis-export': () => import('./_lib/qgis/export.js'),
  'qgis-connect': () => import('./_lib/qgis/connect.js'),
  'qgis-open': () => import('./_lib/qgis/open.js'),
  'qgis-watch': () => import('./_lib/qgis/watch.js'),
};

const HANDLERS = {
  capabilities: capabilitiesHandler,
  keys: keysHandler,
  maps: mapsHandler,
  preview: previewHandler,
};

export default async function handler(req, res) {
  // Reuse the existing function slot; Tour retains its own user-JWT/RPC
  // authorization and never inherits Agent API-key permissions.
  res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'; sandbox");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), interest-cohort=()');
  if (req.query?.action === 'tour') {
    const {default: tour} = await import('./_lib/tour.js');
    return tour(req, res);
  }
  const action = String(req.query?.action || '');
  if (QGIS_HANDLERS[action]) {
    const { default: qgis } = await QGIS_HANDLERS[action]();
    return qgis(req, res);
  }
  const selected = HANDLERS[action];
  if (!selected) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Unknown ExplorationMaps Agent API action.',
        retryable: false,
      },
    });
  }
  return selected(req, res);
}
