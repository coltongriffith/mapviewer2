import { matchTokens } from './holderSuggest.js';

// Companies that no longer hold claims under their own name because another
// company bought them. An empty company search for one of these offers the
// current owner instead (session review, 16 Dec 2026: a Quebec visitor searched
// "marban" and "03 mining" and got nothing, with no hint the ground is now
// Agnico Eagle's). Only completed acquisitions whose buyer is searchable by the
// `search` name in the registries; a company still registered under its own
// name (Great Bear, Yamana Gold Ontario) needs no entry.
export const ACQUIRED = [
  { names: ['O3 MINING', 'O3', '03 MINING', '03'], former: 'O3 Mining', owner: 'Agnico Eagle', search: 'Agnico Eagle', note: 'acquired in 2025' },
  { names: ['MARBAN', 'MARBAN ENGINEERING', 'MARBAN MINING'], former: 'Marban', owner: 'Agnico Eagle', search: 'Agnico Eagle', note: 'bought by O3 Mining in 2020, which Agnico Eagle acquired in 2025' },
  { names: ['KIRKLAND LAKE GOLD', 'KIRKLAND LAKE'], former: 'Kirkland Lake Gold', owner: 'Agnico Eagle', search: 'Agnico Eagle', note: 'merged into Agnico Eagle in 2022' },
  { names: ['DETOUR GOLD', 'DETOUR'], former: 'Detour Gold', owner: 'Agnico Eagle', search: 'Agnico Eagle', note: 'bought by Kirkland Lake Gold in 2020, which merged into Agnico Eagle in 2022' },
  { names: ['TMAC', 'TMAC RESOURCES'], former: 'TMAC Resources', owner: 'Agnico Eagle', search: 'Agnico Eagle', note: 'acquired in 2021' },
];

const INDEX = new Map(ACQUIRED.flatMap((a) => a.names.map((n) => [matchTokens(n).join(' '), a])));

/** The acquisition an empty company search most likely meant, or null. */
export function acquiredFor(query) {
  const q = matchTokens(query).join(' ');
  return q ? INDEX.get(q) || null : null;
}
