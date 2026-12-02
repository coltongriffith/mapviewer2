#!/usr/bin/env node
// Writes public/volcanoes/live.json: the volcanoes erupting in the latest Smithsonian GVP
// reports (rule in shared/volcanoesLive.js). Run weekly by .github/workflows/volcanoes-live.yml,
// which commits the file when it changes. The page hides the "erupting now" layer when the
// file is older than LIVE_MAX_AGE_DAYS, so a stopped job never shows a stale "now".
//
//   node scripts/viral/volcanoes/live.mjs

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GVP_ERUPTIONS_URL, parseCsv, currentEruptions } from '../../../shared/volcanoesLive.js';

const OUT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../public/volcanoes/live.json');

export async function fetchLive(now = new Date()) {
  const url = `${GVP_ERUPTIONS_URL}&CQL_FILTER=${encodeURIComponent(`EndDateYear>=${now.getUTCFullYear() - 1}`)}`;
  const r = await fetch(url, { signal: AbortSignal.timeout(60000) });
  if (!r.ok) throw new Error(`GVP answered ${r.status}`);
  const out = currentEruptions(parseCsv(await r.text()), now.getTime());
  if (!out.through) throw new Error('GVP returned no eruption records');
  return { source: 'Smithsonian Global Volcanism Program', fetched: now.toISOString().slice(0, 10), ...out };
}

async function main() {
  const live = await fetchLive();
  // Only the date changes when nothing else does; keep the file stable so the job commits
  // only real changes (fetched is still refreshed at least monthly, see below).
  const prev = fs.existsSync(OUT) ? JSON.parse(fs.readFileSync(OUT, 'utf8')) : null;
  const same = prev && JSON.stringify({ ...prev, fetched: null }) === JSON.stringify({ ...live, fetched: null });
  const recent = prev && Date.parse(live.fetched) - Date.parse(prev.fetched) < 21 * 864e5;
  if (same && recent) { console.log(`unchanged: ${live.volcanoes.length} erupting, through ${live.through}`); return; }
  fs.writeFileSync(OUT, `${JSON.stringify(live, null, 1)}\n`);
  console.log(`wrote ${path.relative(process.cwd(), OUT)}: ${live.volcanoes.length} erupting, through ${live.through}${live.stale ? ' (feed stale)' : ''}`);
}

if (import.meta.url === `file://${process.argv[1]}`) main().catch((e) => { console.error(e); process.exit(1); });
