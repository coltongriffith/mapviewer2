#!/usr/bin/env node
// 09 — Daily growth queue for the /companies/ pages (used by .github/workflows/pseo-daily.yml).
//
//   node scripts/pseo/09_daily_queue.mjs pick [--count 1]          # next status=queued tickers → stdout (and $GITHUB_OUTPUT tickers=)
//   node scripts/pseo/09_daily_queue.mjs gate --tickers A,B [--body-out file.md]   # quality gates; exit 1 if any fails
//   node scripts/pseo/09_daily_queue.mjs batch-add --tickers A,B   # append to data/pseo/publish_batch.txt
//   node scripts/pseo/09_daily_queue.mjs mark --tickers A,B        # queue.csv status → published
//   node scripts/pseo/09_daily_queue.mjs batch-tickers             # publish_batch tickers that have claim geometry (for the monthly 06b step)
//
// queue.csv columns: ticker,province,reason,status. Status: queued (the job takes these, in file
// order), published, hold (needs a human: JV / alias review), later, skip.

import fs from 'node:fs';
import path from 'node:path';
import { PATHS, PAGES } from './config.mjs';
import { readCsv, writeCsv, normalizeName, isExpired, polygonHectares, todayIso } from './lib.mjs';

export const QUEUE_FILE = path.join(PATHS.data, 'queue.csv');
export const QUEUE_COLUMNS = ['ticker', 'province', 'reason', 'status'];
export const GATES = { minClaimsIndex: PAGES.minIndexableClaims, minClaims: 5, minHa: 1000, matchScore: 100, maxPerDay: 2 };

const normTicker = (t) => String(t).toUpperCase().replace(/\.(V|TO|CN|C|NE|VN)$/, '');

export function pickQueued(queue, count) {
  const n = Math.min(Math.max(Number(count) || 1, 1), GATES.maxPerDay);
  return queue.filter((r) => r.status === 'queued').slice(0, n).map((r) => r.ticker);
}

export function markPublished(queue, tickers) {
  const set = new Set(tickers);
  return queue.map((r) => (set.has(r.ticker) ? { ...r, status: 'published' } : r));
}

export function readBatch(file = PAGES.batchFile) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').map((l) => normTicker(l.split('#')[0].trim())).filter(Boolean);
}

// Totals from a geometry file's live (non-expired) claims.
export function geoStats(file) {
  const gj = JSON.parse(fs.readFileSync(file, 'utf8'));
  const feats = (gj.features || []).filter((f) => !isExpired(f.properties?.good_to_date));
  const ha = feats.reduce((a, f) => a + (Number(f.properties?.area_ha) > 0 ? Number(f.properties.area_ha) : polygonHectares(f.geometry)), 0);
  return { claims: feats.length, ha, dataDate: gj.data_date || '' };
}

// The gates from docs/company-pages-plan.md. Returns { ok, failures[], rows[] }.
export function runGates(tickers, { matches, issuers, geoDir, assetsDir, pagesDir }) {
  const failures = [];
  const rows = [];
  for (const t of tickers) {
    const fail = (msg) => failures.push(`${t}: ${msg}`);
    const mine = matches.filter((m) => m.ticker === t);
    const iss = issuers.find((i) => i.ticker === t);
    if (!iss) fail('not in issuers.csv');
    if (!mine.length) { fail('no row in matches.csv (owner not matched; add an alias)'); continue; }
    const minScore = Math.min(...mine.map((m) => Number(m.score)));
    if (minScore < GATES.matchScore) fail(`owner match score ${minScore} < ${GATES.matchScore} and no alias recorded`);
    // Another ticker holding the same owner string would put one holder on two pages.
    for (const m of mine) {
      const clash = matches.filter((o) => o.ticker !== t && normalizeName(o.owner_raw) === normalizeName(m.owner_raw));
      if (clash.length) fail(`duplicate owner string "${m.owner_raw}" also matched to ${[...new Set(clash.map((c) => c.ticker))].join(', ')}`);
    }
    if (fs.existsSync(path.join(pagesDir, t.toLowerCase(), 'index.html'))) fail('a page for this ticker already exists');
    const geo = path.join(geoDir, `${t}.geojson`);
    let stats = { claims: 0, ha: 0, dataDate: '' };
    if (!fs.existsSync(geo)) fail('missing claim geometry (05 produced nothing)');
    else {
      stats = geoStats(geo);
      if (!stats.claims) fail('geometry holds no live claims');
      if (stats.claims < GATES.minClaimsIndex) fail(`only ${stats.claims} claim(s): below the ${GATES.minClaimsIndex}-claim indexing rule`);
      if (stats.claims < GATES.minClaims && stats.ha < GATES.minHa) fail(`${stats.claims} claims and ${Math.round(stats.ha)} ha: below ${GATES.minClaims} claims or ${GATES.minHa} ha`);
    }
    for (const f of [`${t}-map.webp`, `${t}-map-800.webp`, `${t}-og.jpg`]) {
      if (!fs.existsSync(path.join(assetsDir, f)) || fs.statSync(path.join(assetsDir, f)).size < 1000) fail(`missing or empty ${f} (06b)`);
    }
    rows.push({ ticker: t, company: iss?.company || '', province: [...new Set(mine.map((m) => m.province))].join('/'), owners: [...new Set(mine.map((m) => m.owner_raw))], score: minScore, ...stats, registryClaims: mine.reduce((a, m) => a + Number(m.claims), 0) });
  }
  return { ok: failures.length === 0, failures, rows };
}

export function prBody(rows, date = todayIso()) {
  const line = (r) => `| ${r.ticker} | ${r.company} | ${r.province} | ${r.claims} | ${Math.round(r.ha).toLocaleString('en-CA')} | ${r.owners.join('; ').replace(/\|/g, '/')} | ${r.score} | ${r.dataDate || date} |`;
  return `Daily company page from the pSEO queue (\`data/pseo/queue.csv\`). Registry data read on ${date}.

| Ticker | Company | Province | Claims | Hectares | Registered owner string | Owner match score | Data date |
|---|---|---|---:|---:|---|---:|---|
${rows.map(line).join('\n')}

Quality gates passed: owner score 100 (or alias), no other ticker shares the owner string, at least 3 claims and at least 5 claims or 1,000 ha, geometry present, both map webp files and the share image rendered.

**Before merging (nothing here is auto-merged):**
- [ ] Open the Vercel preview of each new page and confirm the map and claim list look right.
- [ ] Confirm the company is still a live issuer (company site or SEDAR+), and that the owner string is really that company (JV or numbered-company holdings).
- [ ] Add a \`data/pseo/manual/company_facts.json\` entry from the company's own site (website, BC project names, commodities, source_url, checked date), then rebuild with 07 \`--from-assets\`.
- [ ] Optional: set \`verified=yes\` for the ticker in \`data/pseo/matches.csv\`.

Merging publishes the page(s) and marks the ticker(s) \`published\` in the queue.
`;
}

function main() {
  const [cmd, ...rest] = process.argv.slice(2);
  const opt = (name) => { const i = rest.indexOf(name); return i >= 0 ? rest[i + 1] : null; };
  const tickers = () => (opt('--tickers') || '').split(',').map((t) => t.trim().toUpperCase()).filter(Boolean);
  const out = (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); };

  if (cmd === 'pick') {
    const picked = pickQueued(readCsv(QUEUE_FILE), opt('--count'));
    if (!picked.length) { console.error('No status=queued rows left in queue.csv.'); out('tickers', ''); process.exit(2); }
    console.log(picked.join(','));
    out('tickers', picked.join(','));
  } else if (cmd === 'gate') {
    const ts = tickers();
    if (!ts.length) throw new Error('gate needs --tickers');
    const res = runGates(ts, { matches: readCsv(PATHS.matches), issuers: readCsv(PATHS.issuers), geoDir: PATHS.geo, assetsDir: PATHS.assetsOut, pagesDir: PATHS.pagesOut });
    if (opt('--body-out')) fs.writeFileSync(opt('--body-out'), prBody(res.rows));
    for (const r of res.rows) console.log(`  ${r.ticker}: ${r.claims} claims, ${Math.round(r.ha)} ha, score ${r.score}`);
    if (!res.ok) { console.error(`\nGATES FAILED (no PR will be opened):\n${res.failures.map((f) => `  - ${f}`).join('\n')}\nSet the ticker to status=hold in data/pseo/queue.csv once you have looked at it.`); process.exit(1); }
    console.log('  all gates passed');
  } else if (cmd === 'batch-add') {
    const have = new Set(readBatch());
    const add = tickers().filter((t) => !have.has(t));
    if (add.length) fs.appendFileSync(PAGES.batchFile, `${fs.readFileSync(PAGES.batchFile, 'utf8').endsWith('\n') ? '' : '\n'}${add.join('\n')}\n`);
    console.log(add.length ? `  added to publish_batch.txt: ${add.join(', ')}` : '  already in publish_batch.txt');
  } else if (cmd === 'mark') {
    writeCsv(QUEUE_FILE, markPublished(readCsv(QUEUE_FILE), tickers()), QUEUE_COLUMNS);
  } else if (cmd === 'batch-tickers') {
    const t = readBatch().filter((x) => fs.existsSync(path.join(PATHS.geo, `${x}.geojson`)));
    console.log(t.join(' '));
  } else {
    console.error('usage: 09_daily_queue.mjs pick|gate|batch-add|mark|batch-tickers');
    process.exit(1);
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  try { main(); } catch (err) { console.error(`\n✗ 09_daily_queue failed:\n${err.message}`); process.exit(1); }
}
