import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { buildTourPackage } from '../src/features/tour3d/build';
import { parseTourPackage } from '../src/features/tour3d/package';

// The legend swatches must show the colours actually drawn: claim outlines use
// config.claimColors, drill traces use config.traceColor. This runs the
// template's own legend markup and applyConfig() against a package config.
const template = readFileSync('src/features/tour3d/tour-template.html', 'utf8');
const legendHtml = template.match(/<div class="legend glass" id="legend">[\s\S]*?\n  <\/div>/)[0];
const applyConfigSrc = template.match(/function applyConfig\(\)\{[\s\S]*?\n(?=applyConfig\(\);)/)[0];

function renderLegend(C) {
  document.body.innerHTML = `<div id="root"><div class="kicker"></div>${legendHtml}</div>`;
  const $ = (id) => document.getElementById(id), root = $('root');
  // eslint-disable-next-line no-new-func
  new Function('C', 'D', 'BINS', '$', 'root', 'tabs', applyConfigSrc + '\napplyConfig();')(C, { claims: [] }, [], $, root, []);
  return [...document.querySelectorAll('#legend > div[data-k]')].map((d) => ({
    k: d.dataset.k, color: d.querySelector('i').style.borderColor, label: d.lastChild.textContent,
  }));
}
const rgb = (hex) => { const n = parseInt(hex.slice(1), 16); return `rgb(${n >> 16}, ${(n >> 8) & 255}, ${n & 255})`; };

describe('3D tour legend swatches', () => {
  it('keeps the CSS-variable swatches when the config carries no colours', () => {
    const rows = renderLegend({ legend: { claims: 'Claims', holes: 'Drill traces' } });
    expect(rows.find((r) => r.k === 'claims').color).toBe('var(--copper)');
    expect(rows.find((r) => r.k === 'holes').color).toBe('var(--teal)');
  });

  it('uses the drawn claim and trace colours', () => {
    const rows = renderLegend({ legend: { claims: 'Star claims', holes: 'Drill traces' }, claimColors: ['#e0a020', '#E0A020'], traceColor: '#59646a' });
    expect(rows).toEqual([
      { k: 'claims', color: rgb('#e0a020'), label: 'Star claims' },
      { k: 'holes', color: rgb('#59646a'), label: 'Drill traces' },
    ]);
  });

  it('adds one claims row per distinct colour with its label, falling back to the claims label', () => {
    const rows = renderLegend({
      legend: { claims: 'Claims', holes: 'Drill traces' },
      claimColors: ['#e0a020', '#3070c0', '#e0a020', '#20a060'],
      claimLegend: [{ color: '#E0A020', label: 'Star' }, { color: '#3070c0', label: 'Option ground' }],
    });
    expect(rows.map((r) => [r.k, r.color, r.label])).toEqual([
      ['claims', rgb('#e0a020'), 'Star'],
      ['claims', rgb('#3070c0'), 'Option ground'],
      ['claims', rgb('#20a060'), 'Claims'],
      ['holes', 'var(--teal)', 'Drill traces'],
    ]);
  });

  it('builds claimLegend from claim styles and the package validator accepts it', () => {
    const ring = (x) => [[[x, 55], [x + 0.01, 55], [x + 0.01, 55.01], [x, 55.01], [x, 55]]];
    const claims = { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: {}, style: { color: '#e0a020', label: 'Star' }, geometry: { type: 'Polygon', coordinates: ring(-129.01) } },
      { type: 'Feature', properties: {}, style: { color: '#3070c0' }, geometry: { type: 'Polygon', coordinates: ring(-129.03) } },
    ] };
    const p = buildTourPackage({ title: 'T', crs: 'EPSG:4326', claims, claimsLegend: 'Project claims',
      collars: [{ holeId: 'H1', x: -129.005, y: 55.005, z: 1000, azimuth: 0, dip: -90, depth: 100 }],
      assays: [{ holeId: 'H1', from: 0, to: 10, values: { Cu_pct: 0.5 } }],
      grade: { field: 'Cu_pct', unit: '%', bins: [0.1, 0.2, 0.5, 1] }, appearance: { traceColor: '#808080' } });
    expect(p.config.claimLegend).toEqual([{ color: '#e0a020', label: 'Star' }, { color: '#3070c0', label: 'Project claims' }]);
    expect(() => parseTourPackage(JSON.stringify(p))).not.toThrow();
    const rows = renderLegend(p.config);
    expect(rows.map((r) => r.color)).toEqual([rgb('#e0a020'), rgb('#3070c0'), rgb('#808080')]);
  });
});
