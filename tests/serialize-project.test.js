import { describe, it, expect } from 'vitest';
import { serializeProject } from '../src/utils/serializeProject.js';

// Production, 9 Dec 2026: a 30-layer map froze on every pan, because each
// moveend re-serialized the whole project. The cached serializer must give
// exactly what JSON.stringify gives, or dirty checks and save guards drift.
describe('serializeProject', () => {
  const project = {
    layers: [{ id: 'a', geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { n: 'é"\\' }, geometry: null }] } }],
    layout: { title: 'T', skip: undefined, fn: () => 1, list: [1, undefined, 'x'] },
    mapView: { center: [1, 2], zoom: 7 },
    gone: undefined,
    when: new Date(0),
    n: 0,
    s: 'x',
    nil: null,
  };

  it('matches JSON.stringify', () => {
    expect(serializeProject(project)).toBe(JSON.stringify(project));
  });

  it('reuses unchanged values and picks up replaced ones', () => {
    const first = serializeProject(project);
    const panned = { ...project, mapView: { center: [3, 4], zoom: 8 } };
    expect(serializeProject(panned)).toBe(JSON.stringify(panned));
    expect(serializeProject(panned)).not.toBe(first);
    const edited = { ...panned, layers: [...panned.layers, { id: 'b' }] };
    expect(serializeProject(edited)).toBe(JSON.stringify(edited));
  });
});
