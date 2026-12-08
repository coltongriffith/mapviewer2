// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildTourPackage } from '../src/features/tour3d/build';
import { parseTourPackage } from '../src/features/tour3d/package';

const t = readFileSync('src/features/tour3d/tour-template.html', 'utf8');
// Two drill clusters ~2 km apart: each gets its own outline.
const input = (areasEnabled) => ({
  title: 'Areas', crs: 'EPSG:26914', areasEnabled,
  claims: { type: 'FeatureCollection', features: [] },
  collars: [
    ...[0, 1, 2, 3].map(i => ({ holeId: 'A' + i, x: 742000 + i * 60, y: 4460600 + (i % 2) * 70, z: 330, azimuth: 80, dip: -60, depth: 300 })),
    ...[0, 1, 2].map(i => ({ holeId: 'B' + i, x: 739800 + i * 70, y: 4461300 - i * 50, z: 340, azimuth: 0, dip: -70, depth: 300 })),
  ],
  assays: [{ holeId: 'A0', from: 10, to: 40, values: { REO: 1.5 } }],
  grade: { field: 'REO', unit: '%', bins: [0.5, 1, 2, 3] },
});

describe('drilled-area outlines', () => {
  it('outlines each cluster of drill traces when asked, and only then', () => {
    expect(buildTourPackage(input(false)).areas).toBeUndefined();
    const p = buildTourPackage(input(true));
    expect(p.areas.length).toBe(2);
    expect(p.meta.warnings.join(' ')).toMatch(/not geological boundaries/);
    // every collar sits inside one outline
    const inside = (x, z, r) => { let c = false; for (let i = 0, j = r.length - 2; i < r.length; j = i, i += 2) if ((r[i + 1] > z) !== (r[j + 1] > z) && x < (r[j] - r[i]) * (z - r[i + 1]) / (r[j + 1] - r[i + 1]) + r[i]) c = !c; return c; };
    for (const c of p.collars) expect(p.areas.some(r => inside(c[0], c[2], r))).toBe(true);
    expect(parseTourPackage(JSON.stringify(p))).toEqual(p);
  });
  it('draws the outlines dotted and shows them in the legend', () => {
    expect(t).toContain('D.areas||[]');
    expect(t).toContain('setLineDash([1,17])');
    expect(t).toContain("r.dataset.k='areas'");
  });
});

describe('focus on a model', () => {
  it('zooms to a clicked envelope, a named button, or a double-clicked spot', () => {
    expect(t).toContain("canvas.addEventListener('click'");
    expect(t).toContain("canvas.addEventListener('dblclick'");
    expect(t).toContain('id="focus-btns"');
    expect(t).toContain('focusBody(');
    expect(t).toContain("add('All models'");
  });
  it('leaves focus on Play, a tab or a presenter step, and scroll zooms within focus', () => {
    expect(t).toContain("$('tour').onclick=()=>{FOCUS=null;");
    expect(t).toContain('FOCUS=null;tourT=[0,9,18][i]');
    expect(t).toContain('FOCUS=null;tourT=STOPS[stop]');
    expect(t).toContain('if(FOCUS){FOCUS.d=');
    expect(t).toContain('const p=FOCUS||pose(tourT)');
  });
});
