// Pure helpers for the Sessions tab and the session timeline modal.

export const SESSION_DAY_OPTIONS = [1, 7, 30];

export function hasProblems(row) {
  return Array.isArray(row?.problems) && row.problems.length > 0;
}

export function filterSessions(rows, onlyProblems) {
  const list = Array.isArray(rows) ? rows : [];
  return onlyProblems ? list.filter(hasProblems) : list;
}

export function sessionPlace(row) {
  const place = [row?.city, row?.country].filter(Boolean).join(', ') || 'Unknown';
  return { place, device: row?.device || '' };
}

// "/" + "spring-sale" -> "/ · spring-sale"; falls back to the source when no campaign.
export function sessionEntry(row) {
  const path = row?.entry_path || '/';
  const tag = row?.utm_campaign || row?.utm_source || '';
  return { path, tag };
}

function plural(n, one, many = `${one}s`) {
  return `${n} ${n === 1 ? one : many}`;
}

// Short "what they did" parts: pages, searches, exports (+ gates, leads).
export function sessionActions(row) {
  const parts = [plural(Number(row?.page_count) || 0, 'page')];
  const searches = Array.isArray(row?.searches) ? row.searches.length : 0;
  if (searches) parts.push(plural(searches, 'search', 'searches'));
  const exports = Number(row?.exports_completed) || 0;
  if (exports) parts.push(plural(exports, 'export'));
  const gates = Number(row?.export_gates) || 0;
  if (gates) parts.push(plural(gates, 'gate'));
  if (Number(row?.leads) > 0) parts.push(plural(Number(row.leads), 'lead'));
  return parts;
}

export function formatDuration(seconds) {
  const s = Number(seconds);
  if (!Number.isFinite(s) || s < 1) return '<1s';
  if (s < 60) return `${Math.round(s)}s`;
  const m = Math.floor(s / 60);
  if (m < 60) return `${m}m`;
  return `${Math.floor(m / 60)}h ${m % 60}m`;
}

// Timeline product rows arrive as "event name · k=v, k=v". Split them so the
// modal can show the name plus small key chips instead of one raw string.
export function parseTimelineDetail(ev) {
  const detail = String(ev?.detail ?? '');
  if (ev?.kind !== 'product') return { text: detail, props: [] };
  const i = detail.indexOf(' · ');
  if (i === -1) return { text: detail, props: [] };
  const props = detail.slice(i + 3).split(', ')
    .map((p) => {
      const eq = p.indexOf('=');
      return eq > 0 ? [p.slice(0, eq), p.slice(eq + 1)] : null;
    })
    .filter(Boolean);
  if (!props.length) return { text: detail, props: [] };
  return { text: detail.slice(0, i), props };
}
