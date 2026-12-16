import { clientIp } from '../guard.js';

// Renders per 24 hours. One figure in both formats is two renders.
export const EXPORT_LIMITS = Object.freeze({ free: 20, pro: 400, company: 400 });
export const EXPORT_WINDOW_HOURS = 24;

const clip = (value, max) => {
  const text = typeof value === 'string' ? value.trim() : '';
  return text ? text.slice(0, max) : null;
};

/** What the plugin says about itself. Never trusted for anything but counting. */
export function pluginContext(req) {
  const install = clip(req.headers?.['x-em-install'], 64);
  return {
    install_id: install && /^[0-9a-f-]{32,36}$/i.test(install) ? install.toLowerCase() : null,
    plugin_version: clip(req.headers?.['x-em-plugin'], 24),
    qgis_version: clip(req.headers?.['x-em-qgis'], 40),
  };
}

export async function planTier(sb, userId) {
  try {
    const { data, error } = await sb.from('user_plans').select('plan').eq('user_id', userId).maybeSingle();
    if (!error && (data?.plan === 'pro' || data?.plan === 'company')) return data.plan;
  } catch { /* a plan lookup failure must not grant a paid export */ }
  return 'free';
}

export async function emailDomain(sb, userId) {
  try {
    const { data } = await sb.auth.admin.getUserById(userId);
    const email = String(data?.user?.email || '');
    const at = email.lastIndexOf('@');
    return at > 0 ? email.slice(at + 1).toLowerCase().slice(0, 120) : null;
  } catch { return null; }
}

/**
 * Best-effort usage row. Usage logging must never fail a request, and it must
 * keep working before the migration is applied, so every error is swallowed.
 */
export async function logQgisEvent(sb, req, event, fields = {}) {
  if (!sb) return;
  try {
    await sb.from('qgis_plugin_events').insert({
      event,
      ...pluginContext(req),
      ...fields,
    });
  } catch { /* best effort */ }
}

/**
 * Successful renders by this user inside the window. null when the count is
 * unavailable (table missing, database down): the caller falls back to the
 * shared limiter rather than rendering without a limit.
 */
export async function exportsUsed(sb, userId) {
  try {
    const since = new Date(Date.now() - EXPORT_WINDOW_HOURS * 3600_000).toISOString();
    const { count, error } = await sb
      .from('qgis_plugin_events')
      .select('id', { count: 'exact', head: true })
      .eq('user_id', userId)
      .eq('event', 'export')
      .eq('status', 'ok')
      .gte('created_at', since);
    if (error) return null;
    return count || 0;
  } catch { return null; }
}

export function anonymousSubject(req) {
  return clientIp(req);
}
