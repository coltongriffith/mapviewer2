// Top-level project keys that only record where the map is looking.
export const VIEW_KEYS = new Set(['mapView', 'ratioMapStates']);
// JSON.stringify(project), reusing the text of top-level values that haven't
// changed (project state is replaced, never mutated, so identity means equal).
// A pan then costs the few bytes of mapView, not the whole map. The output is
// byte-identical to JSON.stringify for plain JSON data.
const serializedValues = new WeakMap();
export function serializeProject(p) {
  const parts = [];
  for (const k of Object.keys(p)) {
    const v = p[k];
    let text;
    if (v && typeof v === 'object') {
      text = serializedValues.get(v);
      if (text === undefined) { text = JSON.stringify(v); if (text !== undefined) serializedValues.set(v, text); }
    } else {
      text = JSON.stringify(v);
    }
    if (text !== undefined) parts.push(`${JSON.stringify(k)}:${text}`);
  }
  return `{${parts.join(',')}}`;
}
