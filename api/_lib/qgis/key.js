// GET /api/qgis/v1/key — the plugin's "Validate & Save". Keys are the
// existing account API keys (agent_api_keys: stored as SHA-256, revocable from
// the account page); this only reports what a valid one is entitled to.
import { applyCors, handleMethods, rateLimited } from '../guard.js';
import { authenticateAgent } from '../agent-auth.js';
import { agentError } from '../agent-response.js';
import { serverSupabase } from '../supabase-server.js';
import { EXPORT_LIMITS, EXPORT_WINDOW_HOURS, emailDomain, exportsUsed, logQgisEvent, planTier } from './usage.js';

export function siteUrl() {
  return String(process.env.SITE_URL || 'https://www.explorationmaps.com').replace(/\/$/, '');
}

export async function keyEntitlement(sb, apiKey) {
  const tier = await planTier(sb, apiKey.userId);
  const limit = EXPORT_LIMITS[tier];
  const used = await exportsUsed(sb, apiKey.userId);
  return {
    tier,
    footer: tier === 'free',
    limit,
    used,
    remaining: used == null ? null : Math.max(0, limit - used),
  };
}

export default async function keyHandler(req, res) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleMethods(req, res, ['GET'])) return;
  if (rateLimited(req, { max: 30, windowMs: 60_000, bucket: 'qgis-key' })) {
    return agentError(res, 429, 'RATE_LIMITED', 'Too many key checks. Wait a minute and try again.', true);
  }

  const auth = await authenticateAgent(req);
  if (!auth.ok) {
    return agentError(res, auth.status, auth.code, auth.status === 401
      ? 'This API key is not valid. Copy a new key from your ExplorationMaps account.'
      : auth.message, Boolean(auth.retryable));
  }

  const sb = serverSupabase();
  const entitlement = await keyEntitlement(sb, auth.apiKey);
  await logQgisEvent(sb, req, 'key_check', {
    api_key_id: auth.apiKey.id,
    user_id: auth.apiKey.userId,
    email_domain: await emailDomain(sb, auth.apiKey.userId),
    tier: entitlement.tier,
    status: 'ok',
  });

  return res.status(200).json({
    valid: true,
    tier: entitlement.tier,
    key_name: auth.apiKey.name,
    footer: entitlement.footer,
    exports: { limit: entitlement.limit, window_hours: EXPORT_WINDOW_HOURS, remaining: entitlement.remaining },
    upgrade_url: `${siteUrl()}/account`,
  });
}
