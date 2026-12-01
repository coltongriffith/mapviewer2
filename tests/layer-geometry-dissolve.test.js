import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { createLayerGeometryCache } from '../src/utils/layerGeometry.js';

// Registry downloads mix Polygons and MultiPolygons (a claim in two parts). turf's dissolve throws on a
// MultiPolygon, which used to leave the whole layer undissolved; the cache splits them first.
describe('layer geometry dissolve', () => {
  it('dissolves a claims layer that contains MultiPolygons', () => {
    const geojson = JSON.parse(readFileSync('public/companies-assets/DV.geojson', 'utf8'));
    expect(geojson.features.some((f) => f.geometry.type === 'MultiPolygon')).toBe(true);
    const out = createLayerGeometryCache()({ geojson }, { dissolve: true });
    expect(out).not.toBe(geojson);
    expect(out.features.length).toBeLessThan(40);
    expect(out.features.length).toBeGreaterThan(0);
  });
  it('keeps a layer with no polygons as it was', () => {
    const geojson = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Point', coordinates: [0, 0] } }] };
    expect(createLayerGeometryCache()({ geojson }, { dissolve: true })).toEqual(geojson);
  });
});
