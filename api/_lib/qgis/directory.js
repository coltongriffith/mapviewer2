import directory from './directory.data.js';

// Fold a name the way people type it: case, accents, punctuation and the
// corporate suffixes nobody remembers exactly.
export function foldName(value) {
  return String(value || '')
    .normalize('NFD').replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\b(limited|ltd|inc|incorporated|corp|corporation|co|company|ulc|llc|plc|ltee)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const COMPANIES = directory.companies.map((c) => ({ ...c, folded: foldName(c.name), holderFolded: foldName(c.holder) }));
const HOLDERS = directory.holders.map(([holder, province, claims]) => ({ holder, province, claims, folded: foldName(holder) }));

export const directoryGenerated = directory.generated;

/** Directory rows for a ticker, optionally in one province. */
export function companiesForTicker(ticker, province = null) {
  const wanted = String(ticker || '').trim().toUpperCase().replace(/^(TSXV?|CSE|NEO)\s*[:.]\s*/, '');
  if (!wanted) return [];
  return COMPANIES.filter((c) => c.ticker === wanted && (!province || c.province === province));
}

export function searchDirectory(query, { province = null, limit = 12 } = {}) {
  const raw = String(query || '').trim();
  if (raw.length < 2) return [];
  const folded = foldName(raw);
  const ticker = raw.toUpperCase().replace(/^(TSXV?|CSE|NEO)\s*[:.]\s*/, '');
  const inProvince = (row) => !province || row.province === province;
  const scored = [];
  const seenHolders = new Set();

  for (const c of COMPANIES) {
    if (!inProvince(c)) continue;
    let score = 0;
    if (c.ticker === ticker) score = 100;
    else if (folded && (c.folded === folded || c.holderFolded === folded)) score = 95;
    else if (folded && (c.folded.startsWith(folded) || c.holderFolded.startsWith(folded))) score = 80;
    else if (folded.length >= 3 && (c.folded.includes(folded) || c.holderFolded.includes(folded))) score = 60;
    else if (ticker.length >= 2 && /^[A-Z.]+$/.test(ticker) && c.ticker.startsWith(ticker)) score = 50;
    if (!score) continue;
    seenHolders.add(`${c.province}:${c.holderFolded}`);
    scored.push({
      score,
      row: { name: c.name, ticker: c.ticker, exchange: c.exchange, holder: c.holder, province: c.province, claims: c.claims, hectares: c.hectares, kind: 'company' },
    });
  }

  if (folded.length >= 3) {
    for (const h of HOLDERS) {
      if (!inProvince(h) || seenHolders.has(`${h.province}:${h.folded}`)) continue;
      let score = 0;
      if (h.folded === folded) score = 90;
      else if (h.folded.startsWith(folded)) score = 70;
      else if (h.folded.includes(folded)) score = 40;
      if (!score) continue;
      scored.push({
        score,
        row: { name: h.holder, ticker: null, exchange: null, holder: h.holder, province: h.province, claims: h.claims, hectares: null, kind: 'holder' },
      });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || (b.row.claims || 0) - (a.row.claims || 0) || a.row.name.localeCompare(b.row.name))
    .slice(0, limit)
    .map((entry) => entry.row);
}
