// Fallback for sign-in links when this browser cannot reach Supabase Auth
// (see api/auth-link.js).

/** True when Auth never answered: a fetch failure, not a refusal from the server. */
export function isUnreachable(error) {
  if (!error) return false;
  if (error.name === 'AuthRetryableFetchError') return true;
  const status = Number(error.status);
  return !status || status >= 500;
}

/** Resolves to { ok } or { ok: false, code }; never throws. */
export async function sendLinkViaServer({ email, redirectTo, data }, fetchImpl = globalThis.fetch) {
  if (typeof fetchImpl !== 'function') return { ok: false, code: 'no_fetch' };
  try {
    const r = await fetchImpl('/api/auth-link', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, redirectTo, data }),
    });
    if (r.ok) return { ok: true };
    const body = await r.json().catch(() => ({}));
    return { ok: false, code: body?.code || `status_${r.status}` };
  } catch {
    return { ok: false, code: 'relay_unreachable' };
  }
}
