// /api/volcanoes-live and the live pins on /volcanoes/: which eruptions count as "now",
// that a stopped feed reports nothing as current, that the endpoint caches and fails
// quietly, and that the browser's projection formula puts pins where the hero image does.
import { describe, it, expect, vi, afterEach } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { geoNaturalEarth1 } from 'd3-geo';
import { parseCsv, currentEruptions, displayName, WINDOW_DAYS } from '../shared/volcanoesLive.js';
import handler from '../api/volcanoes-live.js';

const HEAD = 'FID,Volcano_Number,Volcano_Name,Eruption_Number,Activity_Type,StartDateYear,StartDateMonth,StartDateDay,EndDateYear,EndDateMonth,EndDateDay,GeoLocation';
const row = (id, name, end, type = 'Confirmed Eruption', start = '2025,1,1') => `x,${id},"${name}",1,${type},${start},${end},POINT (10.5 20.25)`;
const NOW = Date.UTC(2026, 11, 2);

describe('which volcanoes are erupting now', () => {
  const csv = [HEAD,
    row(1, 'Latest', '2026,11,15'),
    row(2, 'Chillan, Nevados de', '2026,10,20'), // within the window of the newest date
    row(3, 'Stopped', '2026,9,1'), // more than WINDOW_DAYS before it
    row(4, 'Maybe', '2026,11,10', 'Uncertain Eruption'),
    row(1, 'Latest', '2026,3,1', 'Confirmed Eruption', '2024,1,1'), // an older eruption of the same volcano
  ].join('\n');

  it('counts confirmed eruptions reported within the window of the newest record', () => {
    const out = currentEruptions(parseCsv(csv), NOW);
    expect(WINDOW_DAYS).toBe(31);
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

describe('GET /api/volcanoes-live', () => {
  afterEach(() => vi.unstubAllGlobals());
  const call = async () => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(s) { this.code = s; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
    await handler({ method: 'GET', headers: {} }, res);
    return res;
  };

  it('asks GVP for recent eruptions and caches the answer for 6 hours', async () => {
    const fetchMock = vi.fn(async () => new Response([HEAD, row(1, 'Etna', '2026,11,30')].join('\n')));
    vi.stubGlobal('fetch', fetchMock);
    const res = await call();
    expect(fetchMock.mock.calls[0][0]).toContain('CQL_FILTER=EndDateYear%3E%3D');
    expect(res.code).toBe(200);
    expect(res.headers['Cache-Control']).toBe('public, s-maxage=21600, stale-while-revalidate=86400');
    expect(res.body.volcanoes.map((v) => v.n)).toEqual(['Etna']);
  });

  it('fails quietly with a short cache when GVP is down', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('down', { status: 503 })));
    const res = await call();
    expect(res.code).toBe(502);
    expect(res.headers['Cache-Control']).toBe('public, s-maxage=300');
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
    expect(html).toContain('0.8707-0.131979*f2+f4*(-0.013791+f4*(0.003971*f2-0.001529*f4))');
    for (const [lo, la] of [[-155.3, 19.4], [15, 37.7], [-71.5, -36.9], [158.8, 53.3]]) {
      const [x, y] = ne(lo, la), [dx, dy] = d3([lo, la]);
      expect(Math.abs(x - dx)).toBeLessThan(0.01);
      expect(Math.abs(y - dy)).toBeLessThan(0.01);
    }
  });
});
