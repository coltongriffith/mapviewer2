import dissolveGeo from '@turf/dissolve';
import { visibleGeojson } from './featureIdentity';

const NO_OVERRIDES = Object.freeze({});

// Geometry and overrides are immutable in project state. Weak keys allow old
// projects/undo snapshots to be collected without an unbounded global cache.
// turf's dissolve takes Polygons only and throws on a MultiPolygon. Registry downloads mix the two (a claim in two
// parts), and one such claim used to leave the whole layer undissolved, on the map and in exports. Split them first.
// Returns the merged FeatureCollection, or null when there is nothing to merge or the merge fails.
export function dissolvePolygons(fc) {
  const features = (fc?.features || []).flatMap((f) => (f?.geometry?.type === 'MultiPolygon'
    ? f.geometry.coordinates.map((coordinates) => ({ type: 'Feature', properties: f.properties || {}, geometry: { type: 'Polygon', coordinates } }))
    : f?.geometry?.type === 'Polygon' ? [f] : []));
  if (!features.length) return null;
  try {
    const result = dissolveGeo({ type: 'FeatureCollection', features });
    return result?.features?.length ? result : null;
  } catch { return null; }
}

export function createLayerGeometryCache() {
  const cache = new WeakMap();
  return (layer, { dissolve = false } = {}) => {
    if (!layer.geojson) return null;
    let byOverrides = cache.get(layer.geojson);
    if (!byOverrides) { byOverrides = new WeakMap(); cache.set(layer.geojson, byOverrides); }
    const overrides = layer.featureOverrides || NO_OVERRIDES;
    let entry = byOverrides.get(overrides);
    if (!entry) { entry = { visible: visibleGeojson(layer) }; byOverrides.set(overrides, entry); }
    if (!dissolve) return entry.visible;
    if (entry.dissolved) return entry.dissolved;
    const data = entry.visible;
    const fc = data.type === 'FeatureCollection' ? data : {
      type: 'FeatureCollection', features: data.type === 'Feature' ? [data] : [{ type: 'Feature', geometry: data, properties: {} }],
    };
    entry.dissolved = dissolvePolygons(fc) || data;
    return entry.dissolved;
  };
}
