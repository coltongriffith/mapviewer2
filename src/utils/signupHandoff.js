import { supabase } from '../lib/supabase';

// Carries an anonymous map across the sign-in email (migration
// 20261124120000_signup_map_handoff.sql). The local draft only lives in this
// browser; when the link opens in another one, the account starts empty and
// the map the visitor built is lost. The map is stashed server-side when the
// link is sent and claimed by the account the link was sent to.

const SENT_KEY = 'em_handoffs_sent';
const PENDING_KEY = 'em_signup_handoff';
const STASH_TIMEOUT_MS = 4000;
const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Entries are { token, layerIds }; older builds stored bare tokens.
function sentEntries() {
  try {
    return (JSON.parse(localStorage.getItem(SENT_KEY)) || [])
      .map((e) => (typeof e === 'string' ? { token: e, layerIds: null } : e))
      .filter((e) => e?.token);
  } catch { return []; }
}

function layerIdsOf(payload) {
  return (payload?.layers || []).map((l) => l?.id).filter(Boolean);
}

/** Stash the map; resolves to a token, or null (never throws, never waits long). */
export async function stashSignupHandoff({ email, payload, projectName, extras = null }) {
  if (!supabase || !email || !payload?.layers?.length) return null;
  const call = supabase.rpc('stash_signup_handoff', {
    p_email: email, p_payload: payload, p_project_name: projectName || null, p_extras: extras,
  }).then(({ data, error }) => (error || !TOKEN_RE.test(String(data || '')) ? null : String(data)));
  const timeout = new Promise((resolve) => { setTimeout(() => resolve(null), STASH_TIMEOUT_MS); });
  const token = await Promise.race([call.catch(() => null), timeout]);
  if (token) {
    // Remember it here: a link opened in THIS browser finds the draft already
    // in place, and must not import a second copy of the same map.
    const entry = { token, layerIds: layerIdsOf(payload) };
    try { localStorage.setItem(SENT_KEY, JSON.stringify([...sentEntries(), entry].slice(-10))); } catch { /* noop */ }
  }
  return token;
}

/** The link the sign-in email should open. */
export function handoffRedirectPath(token) {
  return token ? `/?intent=resume&handoff=${token}` : '/?intent=resume';
}

/** Read the token off the landing URL before the query string is stripped. */
export function captureHandoffToken(params) {
  const token = params.get('handoff');
  if (!token || !TOKEN_RE.test(token)) return;
  try { sessionStorage.setItem(PENDING_KEY, token); } catch { /* noop */ }
}

/**
 * The token waiting to be claimed, left in place: a claim that fails on the
 * network must be retryable after a refresh, and the URL no longer has it.
 * Remove it with clearPendingHandoff once the claim has a definite answer.
 */
export function peekPendingHandoff() {
  let token = null;
  try { token = sessionStorage.getItem(PENDING_KEY); } catch { /* noop */ }
  return token && TOKEN_RE.test(token) ? { token } : null;
}

export function clearPendingHandoff(token) {
  try { if (sessionStorage.getItem(PENDING_KEY) === token) sessionStorage.removeItem(PENDING_KEY); } catch { /* noop */ }
}

/**
 * Whether the claimed map is already kept in this browser, so importing it
 * would only duplicate it. True only when the link was sent from here AND a
 * map holding every one of its layers is still on hand: a visitor who sent
 * map A and then started map B has only B in the draft, and A must be
 * imported rather than dropped.
 */
export function heldLocally(token, payload, candidates) {
  const entry = sentEntries().find((e) => e.token === token);
  if (!entry) return false;
  const ids = layerIdsOf(payload);
  if (!ids.length) return false;
  return (candidates || []).some((c) => {
    const have = new Set(layerIdsOf(c));
    return ids.every((id) => have.has(id));
  });
}

/**
 * Claim the map for the signed-in account the link was sent to.
 *   { status: 'claimed', payload, projectName, extras }
 *   { status: 'gone' }   already claimed, expired, or not this account's
 *   { status: 'error' }  the request failed; the map is still on the server
 */
export async function claimSignupHandoff(token) {
  if (!supabase || !token) return { status: 'gone' };
  let data;
  let error;
  try {
    ({ data, error } = await supabase.rpc('claim_signup_handoff', { p_token: token }));
  } catch (err) {
    error = err;
  }
  if (error) return { status: 'error' };
  if (!data?.payload) return { status: 'gone' };
  return { status: 'claimed', payload: data.payload, projectName: data.project_name || null, extras: data.extras || null };
}
