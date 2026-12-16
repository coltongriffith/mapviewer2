// POST /api/qgis/v1/watch — the plugin's "Watch these claims".
//
// Adds the loaded B.C. claims to the tenure monitor of the account behind the
// API key, so the account gets the monitor's expiry emails. All the monitor's
// rules (plan limits, recipients, alert days) run in the database:
// qgis_watch_claims in 20261216100000_qgis_open_and_watch.sql.
import { applyCors, handleMethods, rateLimited, rateLimitedShared } from '../guard.js';
import { authenticateAgent } from '../agent-auth.js';
import { agentError } from '../agent-response.js';
import { serverSupabase } from '../supabase-server.js';
import { siteUrl } from './key.js';
import { emailDomain, logQgisEvent, planTier } from './usage.js';

export const MAX_CLAIMS = 1000;
const CLAIM_ID = /^[A-Za-z0-9.-]{1,40}$/;

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string') { try { return JSON.parse(req.body); } catch { return null; } }
  return null;
}

export function watchSummary(result, manageUrl, upgradeUrl) {
  const added = Number(result.added) || 0;
  const already = Number(result.already_present) || 0;
  const over = Number(result.skipped_over_limit) || 0;
  const missing = Number(result.not_in_registry) || 0;
  const days = (result.alert_offsets || []).slice().sort((a, b) => b - a).join(', ');
  const parts = [];
  if (added) parts.push(`Watching ${added} more claim${added === 1 ? '' : 's'}.`);
  if (already) parts.push(`${already} ${already === 1 ? 'was' : 'were'} already on your watchlist.`);
  if (!added && !already && !over) parts.push('None of these claims could be added.');
  if (over) parts.push(`${over} not added: your plan watches ${result.max_monitored_tenures} claim${result.max_monitored_tenures === 1 ? '' : 's'}, soonest good-to dates first. Upgrade to watch more: ${upgradeUrl}`);
  if (missing) parts.push(`${missing} ${missing === 1 ? 'is' : 'are'} not in the monitor's copy of the registry yet.`);
  if (added || already) {
    if (result.alerts_paused) parts.push(`Alerts are paused on this watchlist. Turn them on at ${manageUrl}`);
    else if (!result.has_recipient) parts.push(`No email address is set to receive alerts. Add one at ${manageUrl}`);
    else if (days) parts.push(`Emails go out ${days} days before a good-to date. Manage at ${manageUrl}`);
  }
  return parts.join(' ');
}

export function createWatchHandler({ supabase = serverSupabase, authenticate = (req) => authenticateAgent(req) } = {}) {
  return async function watchHandler(req, res) {
    applyCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    if (handleMethods(req, res, ['POST'])) return;
    if (rateLimited(req, { max: 12, windowMs: 60_000, bucket: 'qgis-watch-ip' })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many requests. Wait a minute and try again.', true);
    }

    const auth = await authenticate(req);
    if (!auth.ok) {
      return agentError(res, auth.status, auth.code, auth.status === 401
        ? 'Watching claims needs your ExplorationMaps account. Sign in from the plugin settings.'
        : auth.message, Boolean(auth.retryable));
    }

    const body = parseBody(req);
    const province = String(body?.province || '').toLowerCase();
    if (province !== 'bc') {
      return agentError(res, 400, 'PROVINCE_UNSUPPORTED', 'Claim alerts cover British Columbia only for now.', false);
    }
    const ids = Array.isArray(body?.claim_ids) ? [...new Set(body.claim_ids.map((id) => String(id ?? '').trim()))] : [];
    if (!ids.length || ids.some((id) => !CLAIM_ID.test(id))) {
      return agentError(res, 400, 'INVALID_REQUEST', 'claim_ids must be a list of claim numbers.', false);
    }
    if (ids.length > MAX_CLAIMS) {
      return agentError(res, 400, 'INVALID_REQUEST', `Send ${MAX_CLAIMS} claims or fewer at a time.`, false);
    }

    const sb = supabase();
    if (await rateLimitedShared(sb, req, { max: 30, windowSeconds: 3600, bucket: 'qgis-watch', subject: auth.apiKey.userId })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many watch requests this hour. Try again later.', true);
    }

    const base = { api_key_id: auth.apiKey.id, user_id: auth.apiKey.userId, province };
    const { data, error } = await sb.rpc('qgis_watch_claims', { p_user: auth.apiKey.userId, p_numbers: ids });
    if (error || !data) {
      await logQgisEvent(sb, req, 'watch', { ...base, status: 'failed' });
      const message = String(error?.message || '');
      if (/PORTFOLIO_LIMIT/.test(message)) {
        return agentError(res, 402, 'PLAN_LIMIT', `Your plan's watchlists are in use. Manage them at ${siteUrl()}/tenure-monitor.`, false);
      }
      return agentError(res, 503, 'UNAVAILABLE', 'Claim alerts are not available right now. Try again shortly.', true);
    }

    const manageUrl = `${siteUrl()}/tenure-monitor?utm_source=qgis`;
    const over = Number(data.skipped_over_limit) || 0;
    await logQgisEvent(sb, req, 'watch', {
      ...base,
      status: over ? 'capped' : 'ok',
      tier: await planTier(sb, auth.apiKey.userId),
      email_domain: await emailDomain(sb, auth.apiKey.userId),
      detail: { added: data.added, already: data.already_present, over, missing: data.not_in_registry },
    });

    return res.status(200).json({
      added: Number(data.added) || 0,
      already_watching: Number(data.already_present) || 0,
      over_limit: over,
      not_in_registry: Number(data.not_in_registry) || 0,
      watching_total: data.current_total ?? null,
      plan_limit: data.max_monitored_tenures ?? null,
      alert_days: data.alert_offsets || [],
      manage_url: manageUrl,
      upgrade_url: `${siteUrl()}/account`,
      message: watchSummary(data, manageUrl, `${siteUrl()}/account`),
    });
  };
}

export default createWatchHandler();
