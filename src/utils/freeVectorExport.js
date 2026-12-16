import { supabase } from '../lib/supabase';

// One free SVG or PDF per account. Offered when a free or anonymous exporter
// picks a vector format: an anonymous exporter creates an account with an
// email (the sign-in link brings them back to the map), a signed-in free
// account just uses it. After that, vector formats are Pro.
//
// Same shape as fullResExport.js: the request survives the email round trip in
// localStorage, and whether the account has spent it lives in the user's
// metadata, so it is once per account, not once per browser.

const PENDING_KEY = 'mapviewer.pendingFreeVectorExport.v1';
const PENDING_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
export const FREE_VECTOR_USED_KEY = 'em_free_vector_export_at';
export const FREE_VECTOR_FORMATS = ['svg', 'svg_ai', 'pdf'];

export function isFreeVectorFormat(format) {
  return FREE_VECTOR_FORMATS.includes(format);
}

export function formatLabel(format) {
  return { svg: 'SVG', svg_ai: 'Illustrator SVG', pdf: 'PDF' }[format] || String(format || '').toUpperCase();
}

export function queueFreeVectorExport({ format }, now = Date.now()) {
  if (!isFreeVectorFormat(format)) return false;
  try {
    localStorage.setItem(PENDING_KEY, JSON.stringify({ format, at: now }));
    return true;
  } catch {
    return false;
  }
}

export function loadFreeVectorExport(now = Date.now()) {
  try {
    const pending = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null');
    if (!Number.isFinite(pending?.at) || now - pending.at > PENDING_MAX_AGE_MS) return null;
    if (!isFreeVectorFormat(pending.format)) return null;
    return pending;
  } catch {
    return null;
  }
}

export function clearFreeVectorExport() {
  try { localStorage.removeItem(PENDING_KEY); } catch { /* noop */ }
}

export function freeVectorUsed(user) {
  return Boolean(user?.user_metadata?.[FREE_VECTOR_USED_KEY]);
}

export async function markFreeVectorUsed(now = new Date()) {
  if (!supabase) return;
  await supabase.auth.updateUser({ data: { [FREE_VECTOR_USED_KEY]: now.toISOString() } });
}

// Which screen a blocked vector export gets: the free one, or the Pro prompt.
export function vectorGateMode({ format, user, cleanExport }) {
  if (!isFreeVectorFormat(format) || cleanExport) return 'pro';
  if (!user) return 'email';
  return freeVectorUsed(user) ? 'pro' : 'credit';
}
