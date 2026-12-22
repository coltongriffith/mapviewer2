// One cloud copy per map across a sign-in. The emailed link's copy, a queued
// "Save to account", the local-to-cloud migration and a Save pressed in the tab
// left open can each create the same map, in any order and in different tabs.
// Each then used up one of a free account's two maps.
//
// This remembers which cloud map this browser's map became. A match needs the
// same local source (its local id, or 'draft') AND the same layers, whose ids
// are random: a different map started later, or a deliberate copy, is never
// taken for it.

const KEY = 'em_account_maps';
const MAX = 20;
const MISSING = ['PROJECT_NOT_FOUND', 'PGRST116'];

const layerIds = (payload) => (payload?.layers || []).map((l) => l?.id).filter(Boolean);

function read() {
  try { const all = JSON.parse(localStorage.getItem(KEY)); return Array.isArray(all) ? all : []; } catch { return []; }
}
function write(all) {
  try { localStorage.setItem(KEY, JSON.stringify(all.slice(-MAX))); } catch { /* best-effort */ }
}

/** One is an earlier state of the other: every layer of the smaller is in the larger. */
export function sameMap(a, b) {
  const [few, many] = [a, b].map((x) => (Array.isArray(x) ? x : layerIds(x))).sort((x, y) => x.length - y.length);
  return few.length > 0 && few.every((id) => many.includes(id));
}

export function findAccountMap({ userId, source, payload }) {
  return read().find((m) => m.userId === userId && m.source === (source || 'draft') && sameMap(m.layers, payload)) || null;
}

/**
 * Save a map that may already have a cloud copy. `existing({ cloudId, revision })`
 * handles the copy that is there; `create()` makes one. Both resolve to
 * { id, revision }. Serialized across tabs, so two cannot both create.
 */
export function saveAccountMap({ userId, source, payload, existing, create }) {
  const run = async () => {
    const known = findAccountMap({ userId, source, payload });
    let saved = null;
    if (known) {
      try {
        saved = await existing(known);
      } catch (e) {
        // Deleted since: make it again.
        if (!MISSING.includes(e?.code)) throw e;
      }
    }
    saved = saved || await create();
    write([
      ...read().filter((m) => m.cloudId !== known?.cloudId && m.cloudId !== saved.id),
      { userId, source: source || 'draft', layers: layerIds(payload), cloudId: saved.id, revision: saved.revision ?? null },
    ]);
    return saved;
  };
  return globalThis.navigator?.locks ? navigator.locks.request('em-account-map', run) : run();
}


export function sameAccountPayload(a, b) {
  const encode = (v) => JSON.stringify(v, (_, x) => x && typeof x === 'object' && !Array.isArray(x)
    ? Object.fromEntries(Object.keys(x).sort().map(k => [k, x[k]])) : x);
  return encode(a) === encode(b);
}

export async function saveKnownAccountMap({ cloudId, payload, baseline, load, save, stored }) {
  if (baseline?.id === cloudId && baseline.revision != null) return save(cloudId, baseline.revision);
  const row = await load(cloudId);
  if (row?.id === cloudId && (sameAccountPayload(row.payload, payload) || (stored && sameAccountPayload(stored(row.payload), payload)))) return row;
  throw Object.assign(new Error('The cloud version differs from this draft.'), { code: 'SAVE_CONFLICT' });
}
