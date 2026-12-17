// Web 3D export: the package's contents from a collected map (collect.js) and a terrain surface. Pure: the browser
// side (exportWeb3d.js) fetches the DEM and basemap, encodes the meshes and zips; this decides every number in the
// JSON files, so the same map gives byte-identical files.
import { makeFrame, round } from './frame.js';
import { QC_ATTRIBUTION } from '../../shared/registryNotices.js';
import { clipToBox, drape, gridSize, makeSurface } from './surface.js';
import { holeTrace, pointAtDepth } from './drill.js';

export const SCHEMA = 'explorationmaps.web3d';
export const SCHEMA_VERSION = 1;
export const LODS = { desktop: { tris: 256000, texture: 4096 }, mobile: { tris: 64000, texture: 2048 } };
export const BUFFER = 0.12; // the terrain runs this far (share of the extent) past the map's edges

/** The terrain box in the frame: the map extent plus the buffer, in east/north metres. */
export function terrainBox(scene, frame) {
  const x = scene.extent, c = [[x.w, x.s], [x.e, x.s], [x.e, x.n], [x.w, x.n]].map(([lng, lat]) => frame.en(lng, lat));
  let x0 = Math.min(...c.map((p) => p[0])), x1 = Math.max(...c.map((p) => p[0])), n0 = Math.min(...c.map((p) => p[1])), n1 = Math.max(...c.map((p) => p[1]));
  const bx = (x1 - x0) * BUFFER, bn = (n1 - n0) * BUFFER;
  x0 -= bx; x1 += bx; n0 -= bn; n1 += bn;
  return { x0: Math.floor(x0), x1: Math.ceil(x1), n0: Math.floor(n0), n1: Math.ceil(n1) };
}

const centroid = (pts) => { let e = 0, n = 0; for (const p of pts) { e += p[0]; n += p[1]; } return [e / pts.length, n / pts.length]; };
const closeRing = (r) => (r.length > 2 && (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) ? [...r, r[0]] : r);

// A camera that frames a box (frame metres, before exaggeration) from the south-southeast.
function camera(box, { pitch = 35, yaw = 20, fov = 35, ve = 1, minRadius = 150 } = {}) {
  const cx = (box.min[0] + box.max[0]) / 2, cy = (box.min[1] + box.max[1]) / 2, cz = (box.min[2] + box.max[2]) / 2;
  const r = Math.max(minRadius, Math.hypot(box.max[0] - box.min[0], (box.max[1] - box.min[1]) * ve, box.max[2] - box.min[2]) / 2);
  const dist = r / Math.tan((fov / 2) * Math.PI / 180) * 0.92, p = pitch * Math.PI / 180, a = yaw * Math.PI / 180;
  return {
    position: [round(cx + dist * Math.cos(p) * Math.sin(a)), round(cy + dist * Math.sin(p) / ve), round(cz + dist * Math.cos(p) * Math.cos(a))],
    target: [round(cx), round(cy), round(cz)], fov,
  };
}
const boxOf = (pts) => {
  if (!pts.length) return null;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (const p of pts) for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], p[i]); max[i] = Math.max(max[i], p[i]); }
  return { min, max };
};

/**
 * scene: collectScene(). heightAt(lng, lat) → metres above sea level (NaN unknown). opts: { mapId, mapName,
 * exportDate (ISO, the map's saved time), ve, disclosure, basemapCredit, terrainCredit, files }.
 * Returns { frame, surfaces: { desktop, mobile }, json: { 'scene.json', 'claims.json', ... } }.
 */
export function buildPackage(scene, heightAt, opts = {}) {
  if (!scene.extent || !scene.centroid) throw new Error('This map has no extent: save it with a view, or add data to it.');
  const ve = Number.isFinite(opts.ve) && opts.ve > 0 ? round(opts.ve, 2) : 1.5;
  const originElev = heightAt(scene.centroid.lng, scene.centroid.lat);
  const frame = makeFrame({ ...scene.centroid, elevation: Number.isFinite(originElev) ? originElev : 0 });
  const box = terrainBox(scene, frame), w = box.x1 - box.x0, h = box.n1 - box.n0;
  const gD = gridSize(w, h, LODS.desktop.tris), gM = gridSize(w, h, LODS.mobile.tris);
  const desktop = makeSurface(box, gD.nx, gD.ny, (e, n) => { const [lng, lat] = frame.lngLat(e, n); return heightAt(lng, lat) - frame.origin.elevation; });
  const mobile = desktop.resample(gM.nx, gM.ny), surfaces = [desktop, mobile];
  const step = desktop.spacing / 2, groundY = (x, z) => desktop.at(x, -z);
  const en = (c) => frame.en(c[0], c[1]);
  const onGround = ([e, n]) => [round(e), round(desktop.at(e, n)), round(-n)];
  const clipNote = [];

  // claims.json and targets.json: every edge cut to the terrain, densified to its grid and sampled onto each
  // level's surface. A ring wholly on the terrain stays closed; one that runs off it becomes open runs.
  let cut = 0, gone = 0;
  const lineOut = (line, closed) => clipToBox(closed ? closeRing(line).map(en) : line.map(en), box).map((run) => {
    const d = drape(run, surfaces, step), c = closed && run.length === closeRing(line).length;
    if (!c && closed) cut++;
    return { closed: c, points: d.p, y_mobile: d.y[0] };
  });
  const claims = scene.claims.map((c) => {
    const rings = c.rings.flatMap((r) => lineOut(r, true));
    return { id: c.id, role: c.role, claim_number: c.claim_number, claim_name: c.claim_name, owner: c.owner, good_to: c.good_to, layer: c.layer, source: c.source, registry: c.registry || null, rings };
  }).filter((c) => c.rings.length || (gone++, false));
  if (gone) clipNote.push(`${gone} claim${gone === 1 ? ' lies' : 's lie'} wholly off the terrain and ${gone === 1 ? 'is' : 'are'} left out.`);
  const targets = scene.targets.map((t) => ({ id: t.id, name: t.name, layer: t.layer, rings: t.rings.flatMap((r) => lineOut(r, true)) })).filter((t) => t.rings.length);
  const zones = scene.zones.map((z) => ({ id: z.id, kind: z.kind, name: z.name, layer: z.layer, rings: z.rings.flatMap((r) => lineOut(r, true)), lines: z.lines.flatMap((l) => lineOut(l, false)) })).filter((z) => z.rings.length || z.lines.length);
  if (cut) clipNote.push('Outlines that run past the terrain are cut at its edge (closed: false in the JSON).');

  // drillholes.json
  const holes = scene.holes.map((hl) => {
    const t = holeTrace(hl, frame, groundY);
    return {
      id: hl.id, collar: t.collar, collar_elevation_source: t.collar_source, collar_wgs84: [round(hl.lng, 7), round(hl.lat, 7)],
      azimuth: hl.az, dip: hl.dip, depth_m: t.depth_m, trace_method: t.trace_method, trace: t.trace,
      intervals: hl.intervals.map((iv) => ({ ...iv, from_xyz: pointAtDepth(t.trace, iv.from_m), to_xyz: pointAtDepth(t.trace, iv.to_m) })),
      reported_intervals: hl.reported, source: hl.source, ...(hl.layer && { layer: hl.layer }), ...(t.notes.length && { notes: t.notes }),
    };
  });

  // Labels and anchors.
  const labels = [];
  const projectName = scene.title || opts.mapName || null;
  if (projectName) labels.push({ name: projectName, type: 'project', position: onGround(frame.en(scene.centroid.lng, scene.centroid.lat)) });
  for (const t of scene.targets) if (t.name && t.rings[0]?.length) labels.push({ name: t.name, type: 'target', position: onGround(centroid(t.rings[0].map(en))) });
  for (const z of scene.zones) if (z.name && (z.rings[0] || z.lines[0])?.length) labels.push({ name: z.name, type: 'zone', position: onGround(centroid((z.rings[0] || z.lines[0]).map(en))) });
  for (const hl of holes) labels.push({ name: hl.id, type: 'hole', position: hl.collar });

  // Camera presets.
  const terrainB = { min: [box.x0, desktop.min, -box.n1], max: [box.x1, desktop.max, -box.n0] };
  const claimPts = claims.filter((c) => c.role === 'primary').flatMap((c) => c.rings.flatMap((r) => r.points));
  const claimsB = boxOf(claimPts.length ? claimPts : claims.flatMap((c) => c.rings.flatMap((r) => r.points))) || terrainB;
  const targetB = boxOf(targets.flatMap((t) => t.rings.flatMap((r) => r.points))) || claimsB;
  const drillB = boxOf(holes.flatMap((x) => x.trace || [x.collar]).map((p) => p.slice(0, 3)));
  const cameras = {
    overview: camera(terrainB, { pitch: 38, ve }),
    claims: camera(claimsB, { pitch: 42, ve }),
    target: camera(targetB, { pitch: 40, ve }),
    drill: drillB ? camera(drillB, { pitch: 22, yaw: 30, ve, minRadius: 120 }) : camera(targetB, { pitch: 30, ve }),
  };

  const claimsAttribution = claims.some((c) => c.registry === 'qc') ? { ...QC_ATTRIBUTION } : null;
  const layer = (id, file, items, reason) => (items.length ? { id, file, status: 'included', count: items.length } : { id, file: null, status: 'missing', reason });
  const files = opts.files || {};
  const manifest = {
    schema: SCHEMA, version: SCHEMA_VERSION,
    map: { id: opts.mapId || null, name: opts.mapName || null },
    company: scene.company, project_name: projectName, subtitle: scene.subtitle, export_date: opts.exportDate || null,
    crs: {
      source_epsg: 'EPSG:4326', drill_collars_epsg: scene.crs || null,
      local_frame: { type: 'transverse_mercator', proj4: frame.def, origin: { lat: frame.origin.lat, lng: frame.origin.lng, elevation_m: frame.origin.elevation }, axes: { x: 'east', y: 'up', z: 'south' }, units: 'm', note: 'y is metres above the origin elevation, true scale. Scale y by vertical_exaggeration when drawing.' },
    },
    bounds: { extent_source: scene.extentSource || null, local: { min: terrainB.min.map((v) => round(v)), max: terrainB.max.map((v) => round(v)) }, wgs84: { w: round(scene.extent.w, 6), s: round(scene.extent.s, 6), e: round(scene.extent.e, 6), n: round(scene.extent.n, 6) }, terrain_buffer: BUFFER },
    vertical_exaggeration: ve,
    lods: {
      desktop: { terrain: 'terrain.glb', texture: { webp: 'terrain_texture.webp', jpg: 'terrain_texture.jpg' }, grid: [desktop.nx, desktop.ny], triangles: 2 * (desktop.nx - 1) * (desktop.ny - 1), texture_px: files.desktopTexturePx || null, bytes: files.desktopBytes || null, claim_y: 'points[i][1]' },
      mobile: { terrain: 'terrain_mobile.glb', texture: { webp: 'terrain_texture_mobile.webp', jpg: 'terrain_texture_mobile.jpg' }, grid: [mobile.nx, mobile.ny], triangles: 2 * (mobile.nx - 1) * (mobile.ny - 1), texture_px: files.mobileTexturePx || null, bytes: files.mobileBytes || null, claim_y: 'y_mobile[i]' },
    },
    layers: [
      { id: 'terrain', file: 'terrain.glb', status: 'included', dem: opts.terrainCredit || null, ...(desktop.gaps && { note: `${desktop.gaps} grid points had no elevation and take the mean` }) },
      { id: 'texture', file: 'terrain_texture.webp', status: 'included', basemap: scene.basemap },
      layer('claims', 'claims.json', claims, 'No claims on this map.'),
      layer('targets', 'targets.json', targets, 'No target outlines on this map.'),
      ...(zones.length ? [{ id: 'zones', file: 'targets.json', status: 'included', count: zones.length }] : []),
      layer('drillholes', 'drillholes.json', holes, 'No drill holes on this map.'),
    ],
    missing: scene.missing,
    brand: { logo: files.logo || scene.brand.logo || null, accent_color: scene.brand.accent, font_family: scene.brand.font, company: scene.company },
    cameras,
    labels,
    disclosure: { html: opts.disclosure || '', render: 'Page HTML only. Never drawn in the 3D scene.' },
    // claims: a registry's licence terms for the claims in claims.json (Quebec: the exact source line, the
    // not-official notice and the data agreement link); null when no claim drawn comes under one.
    attribution: { basemap: opts.basemapCredit || null, terrain: opts.terrainCredit || null, claims: claimsAttribution },
    notes: [...scene.notes, ...clipNote, ...(holes.some((x) => x.collar_elevation_source === 'terrain') ? ['Collar elevations come from the terrain: the map stores none.'] : []),
      ...(holes.some((x) => x.trace_method === 'minimum_curvature') ? ['Desurveyed traces follow the drill plan\'s minimum-curvature path; their vertical drop assumes the hole runs downward throughout.'] : [])],
  };
  const json = {
    'scene.json': manifest,
    ...(claims.length && { 'claims.json': { schema: `${SCHEMA}/claims`, version: SCHEMA_VERSION, roles: ['primary', 'neighbour', 'optioned'], ...(claimsAttribution && { attribution: claimsAttribution }), claims } }),
    ...((targets.length || zones.length) && { 'targets.json': { schema: `${SCHEMA}/targets`, version: SCHEMA_VERSION, targets, zones } }),
    ...(holes.length && { 'drillholes.json': { schema: `${SCHEMA}/drillholes`, version: SCHEMA_VERSION, value_field: 'interval_value', note: 'Interval values are the map\'s downhole data as loaded (assays where given); they are not a modelled grade.', holes } }),
  };
  return { frame, box, surfaces: { desktop, mobile }, json };
}

/** JSON text with the key order as built and numbers already rounded: stable across exports. */
export const stableJson = (o) => `${JSON.stringify(o, null, 1)}\n`;
