// Holder-name suggestions for the claim search ("Company" mode).
//
// public/holders/index.json (built by scripts/holders/build_holder_index.mjs)
// lists real registry holder names with live claim counts. The matcher scores a
// typed query against it with token-prefix matches plus character-trigram Dice
// similarity, so typos and near-names ("juggernaut explortion", "tripoint")
// still land on the real holder. Pure functions are exported for tests; the
// index is fetched lazily, once.

const SUFFIXES = new Set([
  'CORP', 'CORPORATION', 'INC', 'INCORPORATED', 'LTD', 'LIMITED', 'LTEE', 'ULC', 'CO', 'COMPANY', 'LLC',
]);

// Words that appear in thousands of holder names: they must not carry a match
// on their own ("Allegiance Resources" is not "ALX Resources").
const GENERIC = new Set([
  'RESOURCES', 'RESOURCE', 'MINING', 'MINES', 'MINERALS', 'MINERAL', 'EXPLORATION', 'EXPLORATIONS',
  'METALS', 'GOLD', 'SILVER', 'COPPER', 'VENTURES', 'HOLDINGS', 'GROUP', 'CANADA', 'CANADIAN', 'THE', 'AND', 'OF',
]);

export const HOLDER_INDEX_URL = '/holders/index.json';

/** Upper-case, strip accents/punctuation, collapse spaces. */
export function normalizeName(s) {
  return String(s ?? '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toUpperCase()
    .replace(/&/g, ' AND ')
    .replace(/[^A-Z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

/** Normalised tokens with corporate suffixes dropped (matching only). */
export function matchTokens(s) {
  let toks = normalizeName(s).split(' ').filter(Boolean);
  const kept = toks.filter((t) => !SUFFIXES.has(t));
  // "Co" / "Corp" alone must not erase the whole name.
  return kept.length ? kept : toks;
}

export function trigrams(s) {
  const p = `  ${s} `;
  const out = new Map();
  for (let i = 0; i < p.length - 2; i++) {
    const g = p.slice(i, i + 3);
    out.set(g, (out.get(g) || 0) + 1);
  }
  return out;
}

/** Sørensen–Dice coefficient over character trigrams, 0..1. */
export function dice(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const A = trigrams(a), B = trigrams(b);
  let inter = 0, sa = 0, sb = 0;
  for (const [g, n] of A) { sa += n; const m = B.get(g); if (m) inter += Math.min(n, m); }
  for (const n of B.values()) sb += n;
  return sa + sb ? (2 * inter) / (sa + sb) : 0;
}

/** Score one holder against a prepared query; 0 means no match. */
export function scoreHolder(q, holder) {
  const ht = holder.tokens;
  if (!ht.length) return 0;
  const qj = q.tokens.join(' ');
  const hj = ht.join(' ');
  if (hj === qj) return 1.5;

  // Token coverage: each query token against the best holder token. The last
  // query token may still be mid-typing, so a prefix of a holder token counts.
  let cover = 0, weight = 0, distinctive = 0;
  q.tokens.forEach((t, i) => {
    const last = i === q.tokens.length - 1;
    let best = 0;
    for (const h of ht) {
      let s;
      if (h === t) s = 1;
      else if (h.startsWith(t) && (last || t.length >= 3)) s = 0.9 + 0.1 * (t.length / h.length);
      else if (t.length >= 4 && h.length >= 4) s = dice(t, h) >= 0.55 ? dice(t, h) * 0.9 : 0;
      else s = 0;
      if (s > best) best = s;
    }
    const w = GENERIC.has(t) ? 0.35 : 1;
    cover += best * w;
    weight += w;
    if (w === 1 && best >= 0.5) distinctive++;
  });
  cover /= weight;

  // Whole-string similarity catches run-together / split names ("tri point"
  // vs "TRIPOINT", "bakertalc" vs "BAKER TALC").
  const core = (toks) => { const c = toks.filter((t) => !GENERIC.has(t)); return (c.length ? c : toks).join(''); };
  const whole = Math.max(
    dice(qj.replace(/ /g, ''), hj.replace(/ /g, '')),
    dice(core(q.tokens), core(ht)),
  );
  // Only generic words (or none of the distinctive ones) matched: not a hit —
  // unless the strings as a whole are close ("tri point" vs "TRI-POINT MINERALS").
  if (q.tokens.some((t) => !GENERIC.has(t)) && !distinctive && whole < 0.6) return 0;
  const prefix = hj.replace(/ /g, '').startsWith(qj.replace(/ /g, '')) ? 0.25 : 0;
  const starts = ht[0] && q.tokens[0] && ht[0].startsWith(q.tokens[0]) ? 0.05 : 0;
  // A short, specific holder beats a long one that merely contains the words.
  const extra = Math.max(0, ht.length - q.tokens.length);
  const lenPenalty = Math.min(0.1, extra * 0.02);

  return Math.max(cover * 0.6 + whole * 0.45 + prefix + starts - lenPenalty, 0);
}

const MIN_SCORE = 0.55;

export function prepareIndex(index) {
  const rows = Array.isArray(index?.holders) ? index.holders : [];
  return rows
    .filter((r) => Array.isArray(r) && r[0])
    .map(([name, province, claims]) => ({ name, province, claims: Number(claims) || 0, tokens: matchTokens(name) }));
}

/**
 * Top suggestions for `query`.
 * @param {string} query
 * @param {object|Array} index raw index ({holders:[...]}) or prepareIndex() output
 * @param {{province?:string, limit?:number, minScore?:number}} [opts] province is a
 *   registry code ('BC'/'ON', any case); jurisdictions with no index return [].
 * @returns {{name:string, province:string, claims:number}[]}
 */
export function suggestHolders(query, index, { province = null, limit = 8, minScore = MIN_SCORE } = {}) {
  const tokens = matchTokens(query);
  if (!tokens.length || tokens.join('').length < 2) return [];
  const q = { tokens };
  const prov = province ? String(province).toUpperCase() : null;
  const list = Array.isArray(index) ? index : prepareIndex(index);
  const scored = [];
  for (const h of list) {
    if (prov && h.province !== prov) continue;
    const s = scoreHolder(q, h);
    if (s >= minScore) scored.push({ h, s });
  }
  // Near-equal scores are a tie: the holder with more claims is likelier meant.
  const bucket = (x) => Math.round(x * 10);
  scored.sort((a, b) => bucket(b.s) - bucket(a.s) || b.h.claims - a.h.claims || a.h.name.localeCompare(b.h.name));
  return scored.slice(0, limit).map(({ h }) => ({ name: h.name, province: h.province, claims: h.claims }));
}

// ── Lazy loader (one fetch per page load) ─────────────────────────────────
let indexPromise = null;

export function loadHolderIndex(fetchImpl = (typeof fetch === 'function' ? fetch : null)) {
  if (!indexPromise) {
    indexPromise = (async () => {
      if (!fetchImpl) return [];
      const res = await fetchImpl(HOLDER_INDEX_URL);
      if (!res.ok) throw new Error(`holders index HTTP ${res.status}`);
      return prepareIndex(await res.json());
    })().catch(() => { indexPromise = null; return []; });
  }
  return indexPromise;
}

export function _resetHolderIndexForTests() { indexPromise = null; }

/** Convenience: load the index (once) and suggest. */
export async function findHolders(query, opts) {
  return suggestHolders(query, await loadHolderIndex(), opts);
}
