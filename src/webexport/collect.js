// Web 3D export: what a saved map already holds, read into the package's terms. Nothing is made up: a layer the map
// does not have is listed as missing, a field it does not carry is left null. Pure (longitude/latitude in, plain
// objects out), so it is tested without a browser.
import { layerCollection } from '../utils/layerDataExport.js';
import { claimSummary } from '../utils/claimInfo.js';
import { isQuebecClaimsLayer, isQuebecProvince } from '../../shared/registryNotices.js';

export const CLAIM_ROLES = ['primary', 'neighbour', 'optioned'];
const NEIGHBOUR_NAME = /\b(other|others|neighbou?rs?|nearby|adjacent|surrounding|third[- ]party|not)\b/i;
const OPTION_NAME = /\boption(ed|s)?\b/i;

const polygonsOf = (g) => (!g ? [] : g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : g.type === 'GeometryCollection' ? g.geometries.flatMap(polygonsOf) : []);
const linesOf = (g) => (!g ? [] : g.type === 'LineString' ? [g.coordinates] : g.type === 'MultiLineString' ? g.coordinates : g.type === 'GeometryCollection' ? g.geometries.flatMap(linesOf) : []);
const pointsOf = (g) => (!g ? [] : g.type === 'Point' ? [g.coordinates] : g.type === 'MultiPoint' ? g.coordinates : []);
const text = (v) => (v == null || v === '' ? null : String(v).trim() || null);
const firstProp = (p, keys) => { for (const k of keys) { const v = text(p?.[k]); if (v) return v; } return null; };
const NAME_KEYS = ['label', 'name', 'title', 'NAME', 'Name', 'target_id', 'id'];

/** The default role of each claims layer: the framing layer is the property, names say neighbour or option. */
export function defaultClaimRoles(payload) {
  const layers = (payload?.layers || []).filter((l) => l.role === 'claims' && layerCollection(l));
  const nameOf = (l) => `${l.displayName || ''} ${l.name || ''}`;
  // The framing layer counts as the property only when it is a claims layer not named as someone else's ground.
  const framing = layers.find((l) => l.id === payload?.layout?.primaryLayerId && !NEIGHBOUR_NAME.test(nameOf(l)) && !OPTION_NAME.test(nameOf(l)));
  const out = {};
  for (const l of layers) {
    const name = nameOf(l);
    out[l.id] = OPTION_NAME.test(name) ? 'optioned'
      : NEIGHBOUR_NAME.test(name) ? 'neighbour'
        : framing ? (l.id === framing.id ? 'primary' : 'neighbour') : 'primary';
  }
  return out;
}

/** The map's visible extent from its saved view (Web Mercator), or null. */
export function viewExtent(view) {
  if (!view?.center || !Number.isFinite(view.zoom)) return null;
  const w = view.screenW || 1200, h = view.screenH || 800, scale = 256 * 2 ** view.zoom;
  const x = (view.center.lng + 180) / 360 * scale, s = Math.sin(view.center.lat * Math.PI / 180);
  const y = (0.5 - Math.log((1 + s) / (1 - s)) / (4 * Math.PI)) * scale;
  const lng = (px) => px / scale * 360 - 180, lat = (py) => { const n = Math.PI - 2 * Math.PI * py / scale; return 180 / Math.PI * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n))); };
  return { w: lng(x - w / 2), e: lng(x + w / 2), n: lat(y - h / 2), s: lat(y + h / 2) };
}

const grow = (bb, [lng, lat]) => { if (!Number.isFinite(lng) || !Number.isFinite(lat)) return; bb.w = Math.min(bb.w, lng); bb.e = Math.max(bb.e, lng); bb.s = Math.min(bb.s, lat); bb.n = Math.max(bb.n, lat); };
const emptyBox = () => ({ w: Infinity, e: -Infinity, s: Infinity, n: -Infinity });
const isBox = (b) => b && b.w < b.e && b.s < b.n;
const pad = (b, k) => { const dw = Math.max((b.e - b.w) * k, 0.002), dh = Math.max((b.n - b.s) * k, 0.002); return { w: b.w - dw, e: b.e + dw, s: b.s - dh, n: b.n + dh }; };
const union = (a, b) => ({ w: Math.min(a.w, b.w), e: Math.max(a.e, b.e), s: Math.min(a.s, b.s), n: Math.max(a.n, b.n) });
const area = (b) => (b.e - b.w) * (b.n - b.s);

// Downhole numbers on a drillholes layer point, under the names collar files use.
const num = (p, keys) => { for (const k of keys) { const v = Number(p?.[k]); if (p?.[k] !== '' && p?.[k] != null && Number.isFinite(v)) return v; } return null; };
const AZ = ['azimuth', 'Azimuth', 'AZIMUTH', 'az', 'Az', 'AZ', 'azi'];
const DIP = ['dip', 'Dip', 'DIP', 'inclination', 'Inclination'];
const DEPTH = ['depth', 'Depth', 'DEPTH', 'length', 'Length', 'eoh', 'EOH', 'total_depth', 'max_depth', 'depth_m', 'length_m'];
const ELEV = ['elevation', 'Elevation', 'ELEVATION', 'elev', 'Elev', 'rl', 'RL', 'z', 'Z'];

/**
 * payload: the saved map. roles: { [claimsLayerId]: 'primary'|'neighbour'|'optioned' } (defaults from the map).
 * Returns everything in longitude/latitude; build.js puts it in the frame.
 */
export function collectScene(payload, { roles = null } = {}) {
  const layout = payload?.layout || {}, layers = (payload?.layers || []).filter((l) => l.visible !== false || l.role === 'claims');
  const R = { ...defaultClaimRoles(payload), ...(roles || {}) };
  const claims = [], targets = [], zones = [], holes = [], missing = [], notes = [];
  const dataBox = emptyBox(), claimBox = { primary: emptyBox(), any: emptyBox() };

  // Claims: the map's own claims layers (registry, uploads, the tenure monitor), then the neighbours search.
  for (const l of layers.filter((x) => x.role === 'claims')) {
    const fc = layerCollection(l); if (!fc) continue;
    const role = CLAIM_ROLES.includes(R[l.id]) ? R[l.id] : 'primary', registry = isQuebecClaimsLayer(l) ? 'qc' : null;
    fc.features.forEach((f, i) => {
      const polys = polygonsOf(f?.geometry); if (!polys.length) return;
      const s = claimSummary(f.properties || {});
      claims.push({
        id: `${l.id}:${f.id ?? i}`, role, layer: l.displayName || l.name || null, source: l.dataSource || null, registry,
        claim_number: s.tenure ? String(s.tenure) : null, claim_name: s.name, owner: s.owner && s.owner !== 'Unknown' ? s.owner : null,
        good_to: s.goodTo, rings: polys.flatMap((p) => p),
      });
      polys.forEach((p) => p[0].forEach((c) => { if (role !== 'neighbour') grow(dataBox, c); grow(claimBox.any, c); if (role === 'primary') grow(claimBox.primary, c); }));
    });
  }
  const ac = payload?.areaClaims;
  if (ac && ac.visible !== false && Array.isArray(ac.features)) {
    const hidden = new Set(ac.hiddenOwners || []), labels = ac.ownerLabels || {};
    ac.features.forEach((f, i) => {
      const polys = polygonsOf(f?.geometry); if (!polys.length) return;
      const s = claimSummary(f.properties || {}), raw = ac.ownerField ? text(f.properties?.[ac.ownerField]) : s.owner;
      if (raw && hidden.has(raw)) return;
      claims.push({
        id: `nearby:${f.id ?? i}`, role: 'neighbour', layer: 'Nearby claims', source: 'registry', registry: isQuebecProvince(ac.province) ? 'qc' : null,
        claim_number: s.tenure ? String(s.tenure) : null, claim_name: s.name, owner: raw ? (labels[raw] ?? raw) : null,
        good_to: s.goodTo, rings: polys.flatMap((p) => p),
      });
      polys.forEach((p) => p[0].forEach((c) => grow(claimBox.any, c)));
    });
  }
  if (!claims.length) missing.push('claims');

  // Target areas: polygons as drawn on the map (organic outlines; a target given only as a point is left out).
  let pointTargets = 0;
  for (const l of layers.filter((x) => x.role === 'target_areas')) {
    const fc = layerCollection(l); if (!fc) continue;
    fc.features.forEach((f, i) => {
      const polys = polygonsOf(f?.geometry);
      if (!polys.length) { if (pointsOf(f?.geometry).length) pointTargets++; return; }
      targets.push({ id: `${l.id}:${f.id ?? i}`, name: firstProp(f.properties, NAME_KEYS) || l.displayName || l.name || null, layer: l.displayName || l.name || null, rings: polys.flatMap((p) => p) });
      polys.forEach((p) => p[0].forEach((c) => grow(dataBox, c)));
    });
  }
  if (pointTargets) notes.push(`${pointTargets} target${pointTargets === 1 ? ' is' : 's are'} a point on the map, not an outline, so not drawn on the surface.`);
  if (!targets.length) missing.push('targets');

  // Zones (anomalies) and structures, as outlines: labelled anchors only, kept in targets.json under "zones".
  for (const l of layers.filter((x) => x.role === 'anomalies' || x.role === 'faults_structures')) {
    const fc = layerCollection(l); if (!fc) continue;
    fc.features.forEach((f, i) => {
      const polys = polygonsOf(f?.geometry), lines = linesOf(f?.geometry);
      if (!polys.length && !lines.length) return;
      zones.push({ id: `${l.id}:${f.id ?? i}`, kind: l.role === 'anomalies' ? 'zone' : 'structure', name: firstProp(f.properties, NAME_KEYS) || l.displayName || l.name || null, layer: l.displayName || l.name || null, rings: polys.flatMap((p) => p), lines });
    });
  }

  // Drill holes: the drill plan (collars, desurveyed paths, assays, published results) first; else the points of
  // the map's drillholes layers, with a straight trace where they carry azimuth, dip and depth.
  const plan = payload?.drillPlan;
  if (plan?.holes?.length) {
    const els = plan.assays?.elements || [], rows = plan.assays?.rows || {};
    const results = (plan.results || []).filter((r) => (r.approvalStatus || 'approved').toLowerCase() === 'approved');
    for (const h of plan.holes) {
      if (!Number.isFinite(h.lng) || !Number.isFinite(h.lat)) continue;
      grow(dataBox, [h.lng, h.lat]);
      const ints = (rows[h.id] || []).map((r) => ({
        from_m: r[0], to_m: r[1],
        values: els.map((e, k) => ({ name: e.name, interval_value: r[2 + k] ?? null, unit: e.unit || null })).filter((v) => v.interval_value != null),
      })).filter((r) => r.values.length);
      holes.push({
        id: String(h.id), lng: h.lng, lat: h.lat, elevation: null, az: h.az ?? null, dip: h.dip ?? null, length_m: h.len ?? h.depth ?? null,
        desurveyed: Boolean(h.desurveyed), path: Array.isArray(h.path) ? h.path : null, source: 'drill_plan',
        intervals: ints,
        reported: results.filter((r) => String(r.holeId).toLowerCase() === String(h.id).toLowerCase()).map((r) => ({
          id: r.resultId, from_m: r.fromM, to_m: r.toM, length_text: r.publishedLengthText || null, value_text: r.gradeText || null,
          analyte: r.analyte || null, unit: r.unit || null, release_date: r.releaseDate || null, source: r.sourceRef || null,
        })),
      });
    }
  } else {
    const seen = new Set();
    for (const l of layers.filter((x) => x.role === 'drillholes')) {
      const fc = layerCollection(l); if (!fc) continue;
      fc.features.forEach((f, i) => {
        const [pt] = pointsOf(f?.geometry); if (!pt) return;
        const p = f.properties || {}, id = firstProp(p, ['hole_id', 'HOLE_ID', 'HoleID', 'Hole', 'hole', 'label', 'name', 'Name', 'id']) || `${l.name || 'hole'}-${i + 1}`;
        if (seen.has(id.toLowerCase())) return; seen.add(id.toLowerCase());
        grow(dataBox, pt);
        holes.push({
          id, lng: pt[0], lat: pt[1], elevation: num(p, ELEV), az: num(p, AZ), dip: num(p, DIP), length_m: num(p, DEPTH),
          desurveyed: false, path: null, source: 'map_layer', layer: l.displayName || l.name || null, intervals: [], reported: [],
        });
      });
    }
  }
  if (!holes.length) missing.push('drillholes');
  else if (!holes.some((h) => h.intervals.length)) notes.push('No downhole intervals on the map, so drillholes.json has collars and traces only.');

  // Extent: what the map is about (the property, targets, zones and holes; not the neighbours), with a margin,
  // together with the saved view. The saved view is the editor window's, so it is dropped when it is far wider
  // than the content (a zoomed-out editor would waste the terrain's detail on empty country).
  for (const z of zones) [...z.rings, ...z.lines].forEach((r) => r.forEach((c) => grow(dataBox, c)));
  const content = isBox(dataBox) ? pad(dataBox, 0.25) : isBox(claimBox.any) ? pad(claimBox.any, 0.1) : null;
  const view = viewExtent(payload?.mapView);
  let extent = null, extentSource = null;
  if (content && isBox(view) && area(view) <= 4 * area(content)) { extent = union(content, view); extentSource = 'map_view_and_content'; }
  else if (content) { extent = content; extentSource = 'content'; }
  else if (isBox(view)) { extent = view; extentSource = 'map_view'; }
  const focus = isBox(claimBox.primary) ? claimBox.primary : isBox(dataBox) ? dataBox : extent;
  const centroid = focus ? { lat: (focus.s + focus.n) / 2, lng: (focus.w + focus.e) / 2 } : null;

  return {
    title: text(layout.title) || null, subtitle: text(layout.subtitle) || null, company: text(layout.companyName) || null,
    basemap: layout.basemap || 'light', blankBg: layout.blankBg || null,
    brand: { logo: text(typeof layout.logo === 'string' ? layout.logo : layout.logo?.src || layout.logo?.url) || null, accent: text(layout.accentColor) || null, font: text(layout.fonts?.title) || text(layout.fonts?.body) || null },
    extent, extentSource, centroid, claimBox: isBox(claimBox.primary) ? claimBox.primary : isBox(claimBox.any) ? claimBox.any : null,
    claims, targets, zones, holes, missing, notes, crs: plan?.crs || null,
  };
}
