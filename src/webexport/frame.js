// Web 3D export: the package's local metric frame. A transverse Mercator centred on the project centroid (scale 1),
// so within a project's few kilometres a metre on the ground is a metre in the scene to well under a millimetre.
// Axes are three.js's: X east, Y up, Z south (Z = -northing). Y is elevation above the origin's elevation, in true
// metres: vertical exaggeration is applied by the viewer (scene.json), never baked into the files.
import proj4 from 'proj4';

export const round = (v, dp = 2) => { const k = 10 ** dp; return Math.round(v * k) / k || 0; };

export function tmercDef(lat, lng) {
  return `+proj=tmerc +lat_0=${lat} +lon_0=${lng} +k=1 +x_0=0 +y_0=0 +ellps=WGS84 +units=m +no_defs`;
}

/** origin: { lat, lng, elevation } → the frame's transforms. */
export function makeFrame(origin) {
  const lat = round(origin.lat, 7), lng = round(origin.lng, 7), elevation = round(origin.elevation || 0, 1);
  const def = tmercDef(lat, lng), p = proj4('WGS84', def);
  // [lng, lat] → [east, north] metres from the origin.
  const en = (lon, la) => p.forward([lon, la]);
  const lngLat = (e, n) => p.inverse([e, n]);
  return {
    origin: { lat, lng, elevation },
    def,
    en,
    lngLat,
    /** [lng, lat, elev?] → [x, y, z] in the scene (y = elev - origin elevation; 0 when elev is unknown). */
    toLocal(lon, la, elev = null) { const [e, n] = en(lon, la); return [e, elev == null ? 0 : elev - elevation, -n]; },
  };
}
