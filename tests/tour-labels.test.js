// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildTourPackage } from '../src/features/tour3d/build';
import { parseTourPackage } from '../src/features/tour3d/package';

const t = readFileSync('src/features/tour3d/tour-template.html', 'utf8');
const s = readFileSync('src/features/tour3d/studio.js', 'utf8');
// A small box envelope below the drilling, in UTM.
const box = (x, y, z) => [[0,0,0],[100,0,0],[100,100,0],[0,100,0],[0,0,80],[100,0,80],[100,100,80],[0,100,80]].flatMap(([a,b,c]) => [x + a, y + b, z + c]);
const input = (extra = {}) => ({
  title: 'Labels', crs: 'EPSG:26914', includeEnvelopes: true,
  claims: { type: 'FeatureCollection', features: [] },
  collars: [0, 1, 2].map(i => ({ holeId: 'A' + i, x: 742000 + i * 60, y: 4460600, z: 330, azimuth: 80, dip: -60, depth: 300 })),
  assays: [{ holeId: 'A0', from: 10, to: 40, values: { REO: 1.5 } }],
  grade: { field: 'REO', unit: '%', bins: [0.5, 1, 2, 3] },
  envelopes: [{ name: 'Apex_REO_envelope.obj', vertices: box(742000, 4460550, 100), indices: [0,1,2, 0,2,3, 4,5,6, 4,6,7], color: '#2b8fd6', opacity: 0.4, kind: 'supplied' }],
  ...extra,
});

describe('tour labels', () => {
  it('names each envelope in the legend and labels it below the surface', () => {
    const p = buildTourPackage(input());
    expect(p.config.envLegend).toEqual([{ color: '#2b8fd6', label: 'Apex REO envelope' }]);
    const deep = p.config.labels.find(l => l.deep);
    expect(deep).toMatchObject({ t: 'Apex REO envelope', views: [2] });
    expect(parseTourPackage(JSON.stringify(p))).toEqual(JSON.parse(JSON.stringify(p)));
  });
  it('uses edited text, and an empty box hides the label', () => {
    const p = buildTourPackage(input({ envelopeLabels: { 'Apex_REO_envelope.obj': 'Apex ≥1% REO' }, mainLabel: 'Apex 2026 drilling', legendNames: { holes: 'Apex holes', grade: 'TREO %' } }));
    expect(p.config.labels.filter(l => !l.res).map(l => l.t)).toEqual(['Apex 2026 drilling', 'Apex ≥1% REO']);
    expect(p.config.envLegend[0].label).toBe('Apex ≥1% REO');
    expect(p.config.legend).toMatchObject({ holes: 'Apex holes', grade: 'TREO %' });
    const q = buildTourPackage(input({ envelopeLabels: { 'Apex_REO_envelope.obj': '' }, mainLabel: '', resultTags: 0 }));
    expect(q.config.labels).toEqual([]);
    expect(q.config.envLegend[0].label).toBe('Apex REO envelope');
  });
  it('tags the best intercept on each top hole below the surface', () => {
    const p = buildTourPackage(input());
    const r = p.config.labels.filter(l => l.res);
    expect(r.map(l => l.t)).toEqual(['A0 · 30 m @ 1.50% REO']);
    expect(r[0]).toMatchObject({ deep: true, views: [2] });
    expect(Number.isFinite(r[0].y)).toBe(true);
    expect(parseTourPackage(JSON.stringify(p)).config.labels.some(l => l.res)).toBe(true);
    expect(buildTourPackage(input({ resultTags: 0 })).config.labels.some(l => l.res)).toBe(false);
    expect(t).toContain(".tag.res span");
    expect(t).toContain('<svg id="leaders"');
    expect(s).toContain('Tag the best results below the surface');
    expect(s).toContain('name="drillReveal"');
  });
  it('lets viewers hide labels and the legend with a button or L', () => {
    expect(t).toContain('id="labels-toggle"');
    expect(t).toContain(".s3d.no-labels #tags,.s3d.no-labels .legend{display:none}");
    expect(t).toContain("(L.deep?1:1-rv)");
    expect(t).toContain("r.dataset.k='env'");
  });
  it('puts labels in a visible section and previews as you edit', () => {
    expect(s).toContain('<legend>Labels</legend>');
    expect(s).toContain('+ Label a hole');
    expect(s).toContain('name="areas" type="checkbox" checked');
    expect(s).toContain("form.addEventListener('input', schedule)");
    expect(s).not.toContain('HoleID: Label');
  });
});
