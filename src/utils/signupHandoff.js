import { supabase } from '../lib/supabase';

// Carries an anonymous map across the sign-in email (migration
// 20261124120000_signup_map_handoff.sql). The local draft only lives in this
// browser; when the link opens in another one, the account starts empty and
// the map the visitor built is lost. The map is stashed server-side when the
// link is sent and claimed by the account the link was sent to.

const PENDING_KEY = 'em_signup_handoff';
const STASH_TIMEOUT_MS = 4000;
const TOKEN_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function layerIdsOf(payload) {
  return (payload?.layers || []).map((l) => l?.id).filter(Boolean);
}

// The server refuses a map over 2,000,000 bytes (stash_signup_handoff), which
// a registry map of ~2k claims reaches. Check here: sending it anyway only waited
// out the timeout and silently fell back to a plain link. The server measures
// jsonb text, which adds a space after every ',' and ':' (most of a GeoJSON map
// is coordinates), so the client limit leaves room for that.
export const HANDOFF_MAX_BYTES = 1_700_000;

/** UTF-8 size of the map as the server measures it, or Infinity if it can't be serialized. */
export function handoffBytes(payload) {
  try { return new TextEncoder().encode(JSON.stringify(payload)).length; } catch { return Infinity; }
}

/**
 * Stash the map; resolves to a token, or null (never throws, never waits long).
 * onFail(reason, bytes) says why there is no token: 'too_large', 'error' or 'timeout'.
 */
export async function stashSignupHandoff({ email, payload, projectName, extras = null, onFail = null }) {
  if (!supabase || !email || !payload?.layers?.length) return null;
  let reported = false; // one reason per stash, even if the call fails after the timeout
  const fail = (reason, bytes = null) => {
    if (!reported) { reported = true; try { onFail?.(reason, bytes); } catch { /* caller's problem */ } }
    return null;
  };
  const bytes = handoffBytes(payload);
  if (bytes > HANDOFF_MAX_BYTES) return fail('too_large', bytes);
  let timedOut = false;
  const call = supabase.rpc('stash_signup_handoff', {
    p_email: email, p_payload: payload, p_project_name: projectName || null, p_extras: extras,
  }).then(({ data, error }) => (error || !TOKEN_RE.test(String(data || '')) ? fail('error', bytes) : String(data)));
  const timeout = new Promise((resolve) => { setTimeout(() => { timedOut = true; resolve(null); }, STASH_TIMEOUT_MS); });
  const token = await Promise.race([call.catch(() => fail('error', bytes)), timeout]);
  if (!token && timedOut) fail('timeout', bytes);
  else if (token) reported = true; // a late failure after success is not a failure
  return token;
}

/** The link the sign-in email should open. */
export function handoffRedirectPath(token) {
  return token ? `/?intent=resume&handoff=${token}` : '/?intent=resume';
}

/**
 * Read the token off the landing URL before the query string is stripped.
 * Kept in localStorage, not the tab: until the map is safely in the account,
 * a later visit in this browser has to be able to retry.
 */
export function captureHandoffToken(params) {
  const token = params.get('handoff');
  if (!token || !TOKEN_RE.test(token)) return;
  try { localStorage.setItem(PENDING_KEY, token); } catch { /* noop */ }
}

/** The token waiting to be claimed, left in place until clearPendingHandoff. */
export function peekPendingHandoff() {
  let token = null;
  try { token = localStorage.getItem(PENDING_KEY) || sessionStorage.getItem(PENDING_KEY); } catch { /* noop */ }
  return token && TOKEN_RE.test(token) ? { token } : null;
}

export function clearPendingHandoff(token) {
  for (const store of [() => localStorage, () => sessionStorage]) {
    try { if (store().getItem(PENDING_KEY) === token) store().removeItem(PENDING_KEY); } catch { /* noop */ }
  }
}

/**
 * Whether this browser already holds the map: a map with every one of its
 * layers is open, in the draft, or saved here. Then importing it would only
 * duplicate it (the local-to-cloud migration saves it). A visitor who sent
 * map A and then started map B holds only B, so A is imported.
 */
export function heldLocally(payload, candidates) {
  const ids = layerIdsOf(payload);
  if (!ids.length) return false;
  return (candidates || []).some((c) => {
    const have = new Set(layerIdsOf(c));
    return ids.every((id) => have.has(id));
  });
}

async function rpc(fn, args) {
  try {
    const { data, error } = await supabase.rpc(fn, args);
    return error ? { error } : { data };
  } catch (error) {
    return { error };
  }
}

/**
 * Read the map for the signed-in account the link was sent to. The server
 * keeps it until ackSignupHandoff, so a failed save can be retried.
 *   { status: 'claimed', payload, projectName, extras }
 *   { status: 'gone' }   acknowledged, expired, or not this account's
 *   { status: 'error' }  the request failed; the map is still on the server
 */
export async function claimSignupHandoff(token) {
  if (!supabase || !token) return { status: 'gone' };
  const { data, error } = await rpc('peek_signup_handoff', { p_token: token });
  if (error) return { status: 'error' };
  if (!data?.payload) return { status: 'gone' };
  return { status: 'claimed', payload: data.payload, projectName: data.project_name || null, extras: data.extras || null };
}

/** The map is kept elsewhere now: delete the server copy. Best-effort; it expires anyway. */
export async function ackSignupHandoff(token) {
  if (!supabase || !token) return;
  await rpc('ack_signup_handoff', { p_token: token });
}

/**
 * Run the handoff once across this browser's tabs: two tabs signing in at
 * once must not both save the map to the account.
 */
let chain = Promise.resolve();
export function withHandoffLock(fn) {
  // In-tab queue first (React may run the effect twice), then the cross-tab lock.
  const run = chain.then(() => (globalThis.navigator?.locks
    ? navigator.locks.request('exploration-maps-signup-handoff', fn) : fn()));
  chain = run.catch(() => {});
  return run;
}
