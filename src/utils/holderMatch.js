// Is a holder search result the company that was typed, or only something like
// it? The registry match is a substring one and widens when nothing fits, so
// "Bold Ventures" in B.C. answered with a person named Rambold while Ontario
// held Bold Ventures Inc.

const SUFFIXES = new Set(['LTD', 'LIMITED', 'INC', 'INCORPORATED', 'CORP', 'CORPORATION', 'CO', 'COMPANY', 'LLC', 'LP', 'PLC', 'ULC', 'LTEE', 'INCORPOREE', 'THE']);

const words = (s) => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().split(/[^A-Z0-9]+/).filter(Boolean);

function holderCounts(data) {
  const counts = new Map();
  for (const f of data?.features || []) {
    const name = f?.properties?.OWNER_NAME;
    if (name) counts.set(name, (counts.get(name) || 0) + 1);
  }
  return counts;
}

/** The holder with the most claims in the set, without a leading "(100) " share. */
export function topHolder(data) {
  let best = null;
  for (const [name, n] of holderCounts(data)) if (!best || n > best[1]) best = [name, n];
  return best ? best[0].replace(/^\(\d+(\.\d+)?\)\s*/, '') : null;
}

/** True when some holder's name has every word typed, each at the start of a word. */
export function isExactHolderMatch(data, query) {
  if (!data?.features?.length || data.meta?.relaxedTo) return false;
  const asked = words(query).filter((w) => !SUFFIXES.has(w));
  if (!asked.length) return true;
  const holders = [...holderCounts(data).keys()];
  // Nothing published to compare against: take the registry's word for it.
  if (!holders.length) return true;
  return holders.some((h) => { const have = words(h); return asked.every((a) => have.some((w) => w.startsWith(a))); });
}
