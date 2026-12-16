// Timeline product rows arrive as "event name · k=v, k=v". Split them so the
// modal can show the name plus small key chips instead of one raw string.
// Kept apart from sessions.js so AdminPage doesn't share a chunk with SessionsTab.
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
