// PostgreSQL JSONB can reorder object keys. Compare JSON values, not spelling
// of object keys in serialized text; keep coordinate/record array order exact.
export function sameLookupPayload(a, b) {
  if (a === b) return true;
  if (!a || !b || typeof a !== 'object' || typeof b !== 'object' || Array.isArray(a) !== Array.isArray(b)) return false;
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length
    && keys.every(k => Object.prototype.hasOwnProperty.call(b, k) && sameLookupPayload(a[k], b[k]));
}

export async function verifyLookupDraft(loadProject, id, snapshot) {
  const saved = await loadProject(id);
  return sameLookupPayload(JSON.parse(snapshot), saved?.payload);
}
