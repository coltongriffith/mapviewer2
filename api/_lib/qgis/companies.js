// GET /api/qgis/v1/companies — company / ticker / holder lookup for the plugin.
import { applyCors, handleMethods, queryTooLong, rateLimited } from '../guard.js';
import { agentError } from '../agent-response.js';
import { searchDirectory, directoryGenerated } from './directory.js';
import { QGIS_PROVINCES, enabledProvinces, provinceList } from './provinces.js';

export default async function companiesHandler(req, res) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleMethods(req, res, ['GET'])) return;
  if (queryTooLong(req)) return agentError(res, 414, 'INVALID_REQUEST', 'Query string too long.', false);
  if (rateLimited(req, { max: 120, windowMs: 60_000, bucket: 'qgis-companies' })) {
    return agentError(res, 429, 'RATE_LIMITED', 'Too many searches. Wait a minute and try again.', true);
  }

  const q = String(req.query?.q || '').trim().slice(0, 120);
  const province = String(req.query?.province || '').toLowerCase();
  if (province && !QGIS_PROVINCES[province]) return agentError(res, 400, 'INVALID_REQUEST', `province must be one of ${Object.keys(QGIS_PROVINCES).join(', ')}.`, false);

  const enabled = enabledProvinces();
  const results = searchDirectory(q, { province: province || null, limit: 25 })
    .filter((row) => enabled.has(row.province))
    .slice(0, 12);

  res.setHeader('Cache-Control', 'public, s-maxage=3600, stale-while-revalidate=86400');
  return res.status(200).json({ results, provinces: provinceList(), directory_date: directoryGenerated });
}
