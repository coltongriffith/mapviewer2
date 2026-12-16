import { supabase } from '../lib/supabase';
import { postTrack } from './trackCore';

// Lightweight, fire-and-forget product analytics. Never throws, never blocks UI.
//
// All ingestion goes through /api/track (server-side, service-role writes) so
// the analytics tables carry no anonymous INSERT policies. The server:
//  * enforces an event-name allowlist and payload size/depth limits,
//  * resolves user identity from the Supabase access token (the userId
//    argument below is legacy and intentionally ignored),
//  * derives geo from edge headers rather than trusting the client,
//  * rate-limits by IP.
// Failures are silent in production and logged in development.

// The request itself (body, flags, error handling) is postTrack in
// ./trackCore, which the /3d page shares.
async function post(payload) {
  let token = null;
  if (supabase) {
    try {
      const { data } = await supabase.auth.getSession();
      token = data?.session?.access_token || null;
    } catch { token = null; }
  }
  return postTrack(payload, token);
}

/**
 * Track a funnel/product event — fire-and-forget, never throws.
 * Powers the activation funnel in the admin dashboard:
 *   editor_opened → first_layer_added (activation) → export_completed,
 * plus the sharing loop: share_created → share_viewed → share_forked →
 * signup_completed.
 *
 * @param {string} event   snake_case event name (must be on the server allowlist)
 * @param {object} [props] small JSON-serializable context (no PII, no raw queries)
 * @param {string} [_userId] legacy param — identity now comes from the auth token
 */
export function trackEvent(event, props = {}, _userId = null) {
  if (!event) return;
  sendGa4ForEvent(event, props);
  return post({ kind: 'event', event, props: props && Object.keys(props).length ? props : undefined });
}

// ── GA4 ─────────────────────────────────────────────────────────────────────
// Four named GA4 events for key-event reporting, sent through the gtag already
// loaded by /gtag-init.js (no new vendor). Each is built from an allowlist of
// parameters: no names, project ids, emails or search text go to Google; the
// first-party /api/track record above keeps the detail.
const GA4_FOR_EVENT = {
  signup_completed: () => ['sign_up', { method: 'email' }],
  export_completed: (p) => ['map_export', { format: p.format, source: p.source || 'editor' }],
  project_created: () => ['map_saved', { save_type: 'new' }],
  project_saved: () => ['map_saved', { save_type: 'update' }],
};

export function sendGa4(name, params = {}) {
  try {
    if (typeof window === 'undefined' || typeof window.gtag !== 'function') return;
    const clean = Object.fromEntries(Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== ''));
    window.gtag('event', name, clean);
  } catch { /* analytics never breaks the app */ }
}

function sendGa4ForEvent(event, props) {
  const build = GA4_FOR_EVENT[event];
  if (!build) return;
  const [name, params] = build(props || {});
  sendGa4(name, params);
}

// Per-tab-session dedupe: this module-scoped Set lives as long as the tab, so
// it matches the sessionStorage-based session id. Used for events that would
// otherwise fire at keystroke/autosave cadence (project_saved, element_added)
// where the metric is "this happened at least once this session", not a count.
const sentOnce = new Set();

/**
 * Fire an event at most once per (event, dedupeKey) per tab-session.
 * @param {string} event      snake_case event name (must be on the server allowlist)
 * @param {string} dedupeKey  stable key — e.g. a project id or an element type
 * @param {object} [props]    context sent only on the first fire
 */
export function trackEventOnce(event, dedupeKey, props = {}) {
  if (!event) return;
  const k = `${event}:${dedupeKey}`;
  if (sentOnce.has(k)) return;
  sentOnce.add(k);
  trackEvent(event, props);
}

/**
 * Track a claims search — the core product action. Powers the "Product" tab
 * in the admin dashboard (which provinces/registries people actually use).
 * Only the query LENGTH is stored, never the text.
 */
export function trackSearch({ kind, province, mode, query, resultCount, outcome }) {
  sendGa4('claim_search', {
    search_kind: kind || 'registry', province, mode, outcome,
    result_count: Number.isFinite(resultCount) ? resultCount : undefined,
  });
  post({
    kind: 'search',
    search_kind: kind || 'registry',
    province: province || undefined,
    mode: mode || undefined,
    query_len: query ? query.trim().length : undefined,
    // The term as typed. Sent so a zero-result search can be reproduced and
    // judged — a miss on a company that really does hold claims here is a bug,
    // a miss on one that doesn't is the registry answering correctly, and
    // query_len cannot tell them apart. Truncated and redacted server-side.
    query_text: query ? query.trim() : undefined,
    result_count: resultCount == null ? undefined : Number(resultCount),
    // 'ok' | 'empty' | 'error'. A failed request and a genuine miss both carry
    // result_count 0, so without this they are the same row and a broken
    // province is invisible next to an unpopular one.
    outcome: outcome || undefined,
  });
}

/** Once-per-session page view. Geo is attached server-side from edge headers. */
export function trackPageView({ path, referrer, utmSource, utmMedium, utmCampaign, device }) {
  return post({
    kind: 'pageview',
    path,
    referrer: referrer || undefined,
    utm_source: utmSource || undefined,
    utm_medium: utmMedium || undefined,
    utm_campaign: utmCampaign || undefined,
    device,
  });
}

/** Live-presence heartbeat. Location is derived server-side; body is just the session. */
export function trackPing() {
  post({ kind: 'ping' });
}

/** Landing-page click heatmap sample. */
export function trackLandingClick({ xPct, yPct, element, viewportW, pageH }) {
  post({
    kind: 'click',
    x_pct: xPct,
    y_pct: yPct,
    element: element || undefined,
    viewport_w: viewportW,
    page_h: pageH,
  });
}

/** Lead capture (email from the export gate). Validated + rate-limited server-side. */
export function trackLead({ email, projectTitle }) {
  return post({ kind: 'lead', email, project_title: projectTitle || undefined });
}

/** "Tell us the project" from an empty claim search. Resolves true when stored. */
export function sendClaimRequest({ email, query, province, mode, note }) {
  return post({ kind: 'claim_request', email: email || undefined, query_text: query, province, mode, note: note || undefined });
}
