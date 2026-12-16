// POST /api/qgis/v1/connect — "Sign in with browser" for the QGIS plugin.
//
// A desktop app cannot keep a secret, so this is the loopback flow with PKCE
// (RFC 8252 / RFC 7636), carried by the account API keys that already exist:
//
//   1. The plugin makes a random verifier, listens on 127.0.0.1:<port> and
//      opens /connect/qgis?port=…&state=…&challenge=sha256(verifier).
//   2. Signed in on that page, the person clicks Allow. The page calls this
//      endpoint with their session (Authorization: Bearer) and the challenge;
//      the answer is a short-lived signed code and the loopback URL to send
//      the browser to. Nothing is created yet.
//   3. The plugin posts { code, verifier } here, with no Authorization. The
//      signature, the expiry and sha256(verifier) === challenge are checked,
//      and only then is an API key made and returned, once.
//
// The code is stateless (HMAC over user id, challenge and expiry), so there
// is no table to keep. It is useless without the verifier, which never
// leaves the plugin, and the browser is only ever sent to 127.0.0.1.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { applyCors, handleMethods, rateLimited } from '../guard.js';
import { DEFAULT_AGENT_SCOPES, hashAgentToken } from '../agent-auth.js';
import { agentError } from '../agent-response.js';
import { authenticateUserBearer } from '../user-auth.js';
import { serverSupabase } from '../supabase-server.js';
import { isOAuthClientToken } from '../agent/keys.js';
import { keyEntitlement } from './key.js';
import { EXPORT_WINDOW_HOURS, emailDomain, logQgisEvent, pluginContext } from './usage.js';

export const CODE_TTL_SECONDS = 300;
export const MAX_ACTIVE_KEYS = 10;
const CHALLENGE_RE = /^[A-Za-z0-9_-]{43}$/; // base64url SHA-256, no padding
const VERIFIER_RE = /^[A-Za-z0-9._~-]{43,128}$/;
const STATE_RE = /^[A-Za-z0-9._~-]{8,128}$/;
const INSTALL_RE = /^[0-9a-f-]{32,36}$/i;

function signingSecret() {
  const explicit = process.env.QGIS_CONNECT_SECRET;
  if (explicit) return explicit;
  // No dedicated secret configured: derive one, so the service-role key is
  // never itself used as the MAC key.
  const base = process.env.SUPABASE_SERVICE_ROLE_KEY;
  return base ? createHmac('sha256', base).update('qgis-connect-v1').digest('hex') : null;
}

const b64url = (value) => Buffer.from(value).toString('base64url');

function sign(payload, secret) {
  return createHmac('sha256', secret).update(payload).digest('base64url');
}

export function issueCode({ userId, challenge, install = null, now = Date.now() }, secret = signingSecret()) {
  const payload = b64url(JSON.stringify({ u: userId, c: challenge, i: install, e: Math.floor(now / 1000) + CODE_TTL_SECONDS }));
  return `${payload}.${sign(payload, secret)}`;
}

/** { ok, userId, install } or { ok: false, code, message }. */
export function redeemCode(code, verifier, { now = Date.now() } = {}, secret = signingSecret()) {
  const invalid = { ok: false, code: 'INVALID_REQUEST', message: 'That sign-in code is not valid. Start again from the plugin.' };
  const [payload, mac, extra] = String(code || '').split('.');
  if (!payload || !mac || extra !== undefined || !VERIFIER_RE.test(String(verifier || ''))) return invalid;
  const expected = Buffer.from(sign(payload, secret));
  const given = Buffer.from(mac);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return invalid;
  let claims;
  try { claims = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')); } catch { return invalid; }
  if (!claims?.u || !claims?.c || !Number.isFinite(claims.e)) return invalid;
  if (claims.e * 1000 < now) return { ok: false, code: 'CODE_EXPIRED', message: 'That sign-in took too long. Start again from the plugin.' };
  const challenge = createHash('sha256').update(String(verifier), 'ascii').digest('base64url');
  if (challenge !== claims.c) return invalid;
  return { ok: true, userId: claims.u, install: claims.i || null };
}

function parseBody(req) {
  if (req.body && typeof req.body === 'object' && !Array.isArray(req.body)) return req.body;
  if (typeof req.body === 'string') {
    try { return JSON.parse(req.body); } catch { return {}; }
  }
  return {};
}

/** One key per install: signing in again replaces that install's key. */
export function keyNameFor(install) {
  return install ? `QGIS plugin ${install.replace(/-/g, '').slice(0, 8)}` : 'QGIS plugin';
}

async function mintKey(sb, userId, install) {
  const name = keyNameFor(install);
  const stamp = new Date().toISOString();
  const revoked = await sb.from('agent_api_keys').update({ revoked_at: stamp })
    .eq('user_id', userId).eq('name', name).is('revoked_at', null);
  if (revoked.error) return { error: 'unavailable' };

  const { count, error: countError } = await sb.from('agent_api_keys')
    .select('id', { count: 'exact', head: true }).eq('user_id', userId).is('revoked_at', null);
  if (countError) return { error: 'unavailable' };
  if ((count || 0) >= MAX_ACTIVE_KEYS) return { error: 'limit' };

  const token = `em_live_${randomBytes(32).toString('base64url')}`;
  const { data, error } = await sb.from('agent_api_keys').insert({
    user_id: userId,
    name,
    token_prefix: token.slice(0, 16),
    token_hash: hashAgentToken(token),
    scopes: DEFAULT_AGENT_SCOPES,
  }).select('id,name').single();
  if (error || !data) return { error: 'unavailable' };
  return { token, id: data.id, name: data.name };
}

export function createConnectHandler({ supabase = serverSupabase, authenticateUser = authenticateUserBearer, now = () => Date.now() } = {}) {
  return async function connectHandler(req, res) {
    applyCors(req, res);
    res.setHeader('Cache-Control', 'no-store');
    if (handleMethods(req, res, ['POST'])) return undefined;
    if (rateLimited(req, { max: 20, windowMs: 60_000, bucket: 'qgis-connect' })) {
      return agentError(res, 429, 'RATE_LIMITED', 'Too many sign-in attempts. Wait a minute and try again.', true);
    }
    const secret = signingSecret();
    if (!secret) return agentError(res, 503, 'INTERNAL_ERROR', 'Sign-in is temporarily unavailable.', true);
    const body = parseBody(req);

    // Step 2: the signed-in browser approves.
    if (req.headers?.authorization) {
      const auth = await authenticateUser(req);
      if (!auth.ok) return agentError(res, auth.status, 'UNAUTHORIZED', auth.message, auth.status === 503);
      if (isOAuthClientToken(req)) {
        return agentError(res, 403, 'FORBIDDEN', 'Connect the plugin from your Exploration Maps account, not from a connected app.', false);
      }
      const port = Number(body.port);
      const challenge = String(body.challenge || '');
      const state = String(body.state || '');
      const install = INSTALL_RE.test(String(body.install || '')) ? String(body.install).toLowerCase() : null;
      if (!Number.isInteger(port) || port < 1024 || port > 65535 || !CHALLENGE_RE.test(challenge) || !STATE_RE.test(state)) {
        return agentError(res, 400, 'INVALID_REQUEST', 'This sign-in link is incomplete. Start again from the plugin.', false);
      }
      const code = issueCode({ userId: auth.user.id, challenge, install, now: now() }, secret);
      // Always the loopback address: the code can only reach this computer.
      const redirect = `http://127.0.0.1:${port}/callback?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
      return res.status(200).json({ redirect_url: redirect, expires_in: CODE_TTL_SECONDS });
    }

    // Step 3: the plugin redeems the code.
    const redeemed = redeemCode(body.code, body.verifier, { now: now() }, secret);
    if (!redeemed.ok) return agentError(res, 400, redeemed.code, redeemed.message, false);

    const sb = supabase();
    const install = redeemed.install || pluginContext(req).install_id;
    const minted = await mintKey(sb, redeemed.userId, install);
    if (minted.error === 'limit') {
      return agentError(res, 409, 'KEY_LIMIT', 'Your account has the maximum number of API keys. Revoke an unused one under Account, Agent Connections, then sign in again.', false);
    }
    if (minted.error) return agentError(res, 503, 'INTERNAL_ERROR', 'Could not finish signing in. Try again.', true);

    const entitlement = await keyEntitlement(sb, { userId: redeemed.userId });
    await logQgisEvent(sb, req, 'key_check', {
      api_key_id: minted.id,
      user_id: redeemed.userId,
      email_domain: await emailDomain(sb, redeemed.userId),
      tier: entitlement.tier,
      status: 'connected',
    });
    return res.status(200).json({
      api_key: minted.token,
      key_name: minted.name,
      tier: entitlement.tier,
      footer: entitlement.footer,
      exports: { limit: entitlement.limit, window_hours: EXPORT_WINDOW_HOURS, remaining: entitlement.remaining },
    });
  };
}

export default createConnectHandler();
