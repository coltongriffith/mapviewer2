// Sign-in link fallback, served by api/feedback.js at /api/auth-link (vercel.json
// rewrite): the Hobby plan allows 12 functions, so this is not its own file.
//
// The app asks Supabase Auth for a magic link straight from the browser. Some
// visitors' networks or blockers stop the browser reaching *.supabase.co while
// our own /api routes still work (session 2026-12-06: three link requests
// failed client-side and none reached Auth, while lead saves through /api went
// through). When the direct call fails without a server answer, the client
// retries here and the request reaches Auth from the server instead.

import { createClient } from '@supabase/supabase-js';
import { applyCors, handleMethods, rateLimited, rateLimitedShared } from './guard.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const ANON_KEY = process.env.SUPABASE_ANON_KEY || process.env.VITE_SUPABASE_ANON_KEY;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const EMAIL_RE = /^[^\s@]{1,64}@[^\s@]{1,190}\.[^\s@]{2,}$/;
const MAX_BODY_BYTES = 4 * 1024;

const REDIRECT_HOSTS = new Set(['explorationmaps.com', 'www.explorationmaps.com', 'localhost', '127.0.0.1']);

/** Only links back to this site; anything else falls back to the home page. */
export function safeRedirect(raw) {
  try {
    const u = new URL(String(raw || ''));
    const okHost = REDIRECT_HOSTS.has(u.hostname) || /^[a-z0-9-]+-coltongriffiths-projects\.vercel\.app$/.test(u.hostname);
    if (!okHost) return null;
    if (u.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(u.hostname)) return null;
    return u.href;
  } catch {
    return null;
  }
}

/** Keeps only the attribution object, bounded, so the endpoint can't write arbitrary user metadata. */
export function boundedAttribution(data) {
  const acq = data && typeof data === 'object' ? data.em_acquisition : null;
  if (!acq || typeof acq !== 'object') return {};
  try {
    return JSON.stringify(acq).length <= 1024 ? { em_acquisition: acq } : {};
  } catch {
    return {};
  }
}

export function validEmail(raw) {
  const email = String(raw || '').trim().toLowerCase();
  return email.length <= 254 && EMAIL_RE.test(email) ? email : null;
}

export default async function handler(req, res) {
  applyCors(req, res);
  if (handleMethods(req, res, ['POST'])) return;
  if (!SUPABASE_URL || !ANON_KEY) { res.status(503).json({ error: 'auth not configured' }); return; }

  let body = req.body;
  if (typeof body === 'string') {
    if (body.length > MAX_BODY_BYTES) { res.status(413).json({ error: 'too large' }); return; }
    try { body = JSON.parse(body); } catch { body = null; }
  }
  const email = validEmail(body?.email);
  if (!email) { res.status(400).json({ error: 'invalid email' }); return; }

  if (rateLimited(req, { max: 5, windowMs: 10 * 60_000, bucket: 'auth-link' })) {
    res.status(429).json({ error: 'too many requests' });
    return;
  }
  const sb = SERVICE_KEY ? createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } }) : null;
  if (await rateLimitedShared(sb, req, { max: 5, windowSeconds: 600, bucket: 'auth-link' })
    || await rateLimitedShared(sb, req, { max: 3, windowSeconds: 600, bucket: 'auth-link-email', subject: email })) {
    res.status(429).json({ error: 'too many requests' });
    return;
  }

  const redirectTo = safeRedirect(body?.redirectTo);
  const qs = redirectTo ? `?redirect_to=${encodeURIComponent(redirectTo)}` : '';
  try {
    const r = await fetch(`${SUPABASE_URL}/auth/v1/otp${qs}`, {
      method: 'POST',
      headers: { apikey: ANON_KEY, authorization: `Bearer ${ANON_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({ email, create_user: true, data: boundedAttribution(body?.data) }),
    });
    if (r.ok) { res.status(200).json({ ok: true }); return; }
    const detail = await r.json().catch(() => ({}));
    res.status(r.status === 429 ? 429 : 502).json({ error: 'send failed', code: detail?.error_code || detail?.code || `status_${r.status}` });
  } catch {
    res.status(502).json({ error: 'send failed', code: 'upstream_unreachable' });
  }
}
