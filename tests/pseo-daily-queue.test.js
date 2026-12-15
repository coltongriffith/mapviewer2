import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickQueued, markPublished, runGates, prBody } from '../scripts/pseo/09_daily_queue.mjs';
import { readCsv } from '../scripts/pseo/lib.mjs';

const ROOT = process.cwd();

describe('daily queue', () => {
  const q = [
    { ticker: 'AAA', status: 'published' }, { ticker: 'BBB', status: 'queued' }, { ticker: 'CCC', status: 'hold' },
    { ticker: 'DDD', status: 'queued' }, { ticker: 'EEE', status: 'queued' },
  ];
  it('picks the next queued tickers in file order, at most two', () => {
    expect(pickQueued(q, 1)).toEqual(['BBB']);
    expect(pickQueued(q, 2)).toEqual(['BBB', 'DDD']);
    expect(pickQueued(q, 9)).toEqual(['BBB', 'DDD']);
    expect(pickQueued(q, 'x')).toEqual(['BBB']);
  });
  it('marks published without touching other rows', () => {
    expect(markPublished(q, ['BBB']).map((r) => r.status)).toEqual(['published', 'published', 'hold', 'queued', 'queued']);
  });
  it('ships a queue file with valid statuses, holds for LBC/AMK and Ontario later', () => {
    const rows = readCsv(path.join(ROOT, 'data/pseo/queue.csv'));
    const by = Object.fromEntries(rows.map((r) => [r.ticker, r]));
    expect(rows.every((r) => ['queued', 'published', 'hold', 'later', 'skip'].includes(r.status))).toBe(true);
    expect(by.LBC.status).toBe('hold');
    expect(by.AMK.status).toBe('hold');
    expect(rows.filter((r) => r.province === 'ON').every((r) => r.status === 'later')).toBe(true);
    expect(new Set(rows.map((r) => r.ticker)).size).toBe(rows.length);
    const pages = new Set(fs.readdirSync(path.join(ROOT, 'public/companies')).map((d) => d.toUpperCase()));
    for (const r of rows) if (r.status === 'queued') expect(pages.has(r.ticker), r.ticker).toBe(false);
  });
});

describe('daily quality gates', () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'pseo-gate-'));
  const geoDir = path.join(tmp, 'geo'); const assetsDir = path.join(tmp, 'assets'); const pagesDir = path.join(tmp, 'pages');
  for (const d of [geoDir, assetsDir, pagesDir]) fs.mkdirSync(d);
  const poly = (i, ha) => ({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[0, i], [0.01, i], [0.01, i + 0.01], [0, i]]] }, properties: { claim_id: String(i), area_ha: ha, good_to_date: '2099-01-01', province: 'BC' } });
  const geo = (t, n, ha) => fs.writeFileSync(path.join(geoDir, `${t}.geojson`), JSON.stringify({ type: 'FeatureCollection', data_date: '2026-12-01', features: Array.from({ length: n }, (_, i) => poly(i, ha)) }));
  const webp = (t) => { for (const f of [`${t}-map.webp`, `${t}-map-800.webp`, `${t}-og.jpg`]) fs.writeFileSync(path.join(assetsDir, f), Buffer.alloc(2000)); };
  const m = (ticker, owner, score = 100) => ({ ticker, owner_raw: owner, province: 'BC', claims: '6', score });
  const ctx = (matches, tickers = ['GOOD']) => ({ matches, issuers: tickers.map((t) => ({ ticker: t, company: `${t} Corp.` })), geoDir, assetsDir, pagesDir });

  it('passes a complete, unique, large-enough ticker', () => {
    geo('GOOD', 6, 100); webp('GOOD');
    const r = runGates(['GOOD'], ctx([m('GOOD', 'GOOD CORP.')]));
    expect(r.failures).toEqual([]);
    expect(prBody(r.rows)).toContain('| GOOD | GOOD Corp. | BC | 6 | 600 |');
  });
  it('fails thin, unmapped, low-score, duplicate-owner and already-published tickers', () => {
    geo('THIN', 4, 50); webp('THIN');
    expect(runGates(['THIN'], ctx([m('THIN', 'THIN CORP.')], ['THIN'])).failures.join()).toMatch(/below 5 claims or 1000 ha/);
    expect(runGates(['NOGEO'], ctx([m('NOGEO', 'NOGEO CORP.')], ['NOGEO'])).failures.join()).toMatch(/missing claim geometry/);
    geo('NOWEBP', 6, 100);
    expect(runGates(['NOWEBP'], ctx([m('NOWEBP', 'NOWEBP CORP.')], ['NOWEBP'])).failures.join()).toMatch(/NOWEBP-map\.webp/);
    geo('LOW', 6, 100); webp('LOW');
    expect(runGates(['LOW'], ctx([m('LOW', 'LOW CORP.', 85)], ['LOW'])).failures.join()).toMatch(/score 85/);
    geo('DUP', 6, 100); webp('DUP');
    expect(runGates(['DUP'], ctx([m('DUP', 'SAME CORP.'), m('OTHER', 'Same Corp')], ['DUP'])).failures.join()).toMatch(/duplicate owner string/);
    fs.mkdirSync(path.join(pagesDir, 'dup'));
    fs.writeFileSync(path.join(pagesDir, 'dup', 'index.html'), '');
    expect(runGates(['DUP'], ctx([m('DUP', 'DUP CORP.')], ['DUP'])).failures.join()).toMatch(/already exists/);
  });
});
