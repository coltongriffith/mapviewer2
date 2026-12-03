// The live continuing-eruptions layer on /volcanoes/: which eruptions count as continuing, that a
// stopped feed reports nothing as current, the weekly job that writes live.json, the page's
// freshness guard, and that the browser's projection puts pins where the hero image does.
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { geoNaturalEarth1 } from 'd3-geo';
import { parseCsv, currentEruptions, displayName } from '../shared/volcanoesLive.js';
import { fetchLive } from '../scripts/viral/volcanoes/live.mjs';

const HEAD = 'FID,Volcano_Number,Volcano_Name,Eruption_Number,Activity_Type,StartDateYear,StartDateMonth,StartDateDay,EndDateYear,EndDateMonth,EndDateDay,GeoLocation';
const HEAD_M = HEAD.replace('EndDateYear,', 'EndDateYearModifier,EndDateYear,');
// end = 'Y,M,D'; mod '>' marks an eruption GVP still reports as continuing.
const row = (id, name, end, type = 'Confirmed Eruption', start = '2025,1,1', mod = '>') => `x,${id},"${name}",1,${type},${start},${mod},${end},POINT (10.5 20.25)`;
const NOW = Date.UTC(2026, 11, 2);

describe('which volcanoes are continuing eruptions', () => {
  const csv = [HEAD_M,
    row(1, 'Latest', '2026,11,15'),
    row(2, 'Chillan, Nevados de', '2026,3,20'), // continuing, however old its last report
    row(3, 'Stopped', '2026,11,14', 'Confirmed Eruption', '2025,1,1', ''), // ended: no '>' modifier
    row(4, 'Maybe', '2026,11,10', 'Uncertain Eruption'),
    row(1, 'Latest', '2026,3,1', 'Confirmed Eruption', '2024,1,1'), // a second record of the same volcano: counted once
  ].join('\n');

  it('counts confirmed eruptions GVP marks as continuing, once per volcano number', () => {
    const out = currentEruptions(parseCsv(csv), NOW);
    expect(out.through).toBe('2026-11-15');
    expect(out.stale).toBe(false);
    expect(out.volcanoes.map((v) => v.n)).toEqual(['Latest', 'Nevados de Chillan']);
    expect(out.volcanoes[0]).toMatchObject({ id: 1, la: 10.5, lo: 20.25, since: '2025-01-01', last: '2026-11-15' });
  });

  it('reports nothing as current when the feed has stopped updating', () => {
    const out = currentEruptions(parseCsv(csv), Date.UTC(2027, 5, 1));
    expect(out).toMatchObject({ stale: true, volcanoes: [] });
  });

  it('reads quoted names and flips surname-first ones', () => {
    expect(parseCsv('a,b\n"x, y",2\n')).toEqual([{ a: 'x, y', b: '2' }]);
    expect(displayName('Fournaise, Piton de la')).toBe('Piton de la Fournaise');
    expect(displayName('Etna')).toBe('Etna');
  });
});

describe('weekly live.json refresh', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('asks GVP for recent eruptions and stamps the fetch date', async () => {
    const fetchMock = vi.fn(async () => new Response([HEAD_M, row(1, 'Etna', '2026,11,30')].join('\n')));
    vi.stubGlobal('fetch', fetchMock);
    const out = await fetchLive(new Date(NOW));
    expect(fetchMock.mock.calls[0][0]).toContain('CQL_FILTER=EndDateYear%3E%3D2025');
    expect(out).toMatchObject({ fetched: '2026-12-02', through: '2026-11-30', stale: false });
    expect(out.volcanoes.map((v) => v.n)).toEqual(['Etna']);
  });

  it('fails the job (and keeps the old file) when GVP is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    await expect(fetchLive(new Date(NOW))).rejects.toThrow(/503/);
  });

  it('runs weekly, commits only live.json, and the page ignores an old file', () => {
    const wf = fs.readFileSync(path.join(process.cwd(), '.github', 'workflows', 'volcanoes-live.yml'), 'utf8');
    expect(wf).toMatch(/cron: '\d+ \d+ \* \* \d'/);
    expect(wf).toContain('node scripts/viral/volcanoes/live.mjs');
    expect(wf).toContain('git add public/volcanoes/live.json');
    const live = JSON.parse(fs.readFileSync(path.join(process.cwd(), 'public', 'volcanoes', 'live.json'), 'utf8'));
    expect(live.volcanoes.length).toBeGreaterThan(0);
    const html = fs.readFileSync(path.join(process.cwd(), 'public', 'volcanoes', 'index.html'), 'utf8');
    const js = fs.readFileSync(path.join(process.cwd(), 'public', 'volcanoes', 'live.js'), 'utf8');
    expect(html).toContain('<script src="live.js" defer></script>');
    expect(js).toContain("fetch('live.json')");
    expect(js).toContain('Date.now()-Date.parse(d.fetched)<45*864e5');
    expect(fs.existsSync(path.join(process.cwd(), 'api', 'volcanoes-live.js'))).toBe(false); // Hobby plan: 12 functions max
  });
});

describe('live pins on the hero', () => {
  it('place each volcano where the hero image draws it (same projection as d3-geo)', async () => {
    const html = fs.readFileSync(path.join(process.cwd(), 'public', 'volcanoes', 'index.html'), 'utf8');
    const p = JSON.parse(html.match(/data-proj='([^']+)'/)[1]);
    const d3 = geoNaturalEarth1().scale(p.k).translate([p.tx, p.ty]);
    // The page's formula, copied from LIVE_JS.
    const ne = (lo, la) => {
      const l = (lo * Math.PI) / 180, f = (la * Math.PI) / 180, f2 = f * f, f4 = f2 * f2;
      return [p.tx + p.k * l * (0.8707 - 0.131979 * f2 + f4 * (-0.013791 + f4 * (0.003971 * f2 - 0.001529 * f4))),
        p.ty - p.k * f * (1.007226 + f2 * (0.015085 + f4 * (-0.044475 + 0.028874 * f2 - 0.005916 * f4)))];
    };
    expect(fs.readFileSync(path.join(process.cwd(), 'public', 'volcanoes', 'live.js'), 'utf8')).toContain('0.8707-0.131979*f2+f4*(-0.013791+f4*(0.003971*f2-0.001529*f4))');
    for (const [lo, la] of [[-155.3, 19.4], [15, 37.7], [-71.5, -36.9], [158.8, 53.3]]) {
      const [x, y] = ne(lo, la), [dx, dy] = d3([lo, la]);
      expect(Math.abs(x - dx)).toBeLessThan(0.01);
      expect(Math.abs(y - dy)).toBeLessThan(0.01);
    }
  });
});
