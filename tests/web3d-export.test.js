// Web 3D export (src/webexport/): what goes into the package from a saved map, the local frame, draping, drill
// traces, determinism and the Draco-compressed GLB (encoded with the shipped asm.js encoder, decoded with Draco's
// own decoder).
import { describe, it, expect, beforeAll } from 'vitest';
import fs from 'node:fs';
import vm from 'node:vm';
import { createRequire } from 'node:module';
import { collectScene, defaultClaimRoles, viewExtent } from '../src/webexport/collect.js';
import { buildPackage, stableJson } from '../src/webexport/build.js';
import { surfaceMesh, gridSize } from '../src/webexport/surface.js';
import { writeGlb, readGlbJson, readGlbBin } from '../src/webexport/glb.js';
import { desurveyPath } from '../shared/desurvey.js';

const require = createRequire(import.meta.url);
const LNG = -97.9, LAT = 40.4; // a gentle-relief area: the fixture's coordinates only, no real claims
const sq = (lng, lat, d) => [[[lng - d, lat - d], [lng + d, lat - d], [lng + d, lat + d], [lng - d, lat + d], [lng - d, lat - d]]];
const M_PER_DEG_LAT = 111_000, M_PER_DEG_LNG = 111_000 * Math.cos(LAT * Math.PI / 180);

// A hill: 400 m plain rising to 520 m at the centre.
const heightAt = (lng, lat) => 400 + 120 * Math.exp(-(((lng - LNG) * M_PER_DEG_LNG) ** 2 + ((lat - LAT) * M_PER_DEG_LAT) ** 2) / (2 * 900 ** 2));

// Drill plan paths the way buildPlan stores them: [lng, lat, depth] every 5 m from the min-curvature offsets.
const planPath = (lng, lat, stations, len) => desurveyPath(stations, len, 5).map((o) => [lng + o.x / M_PER_DEG_LNG, lat + o.y / M_PER_DEG_LAT, o.d]);
const H1 = planPath(LNG + 0.002, LAT, [{ d: 0, az: 90, dip: -60 }, { d: 150, az: 100, dip: -55 }, { d: 300, az: 110, dip: -50 }], 300);
const H2 = planPath(LNG - 0.003, LAT + 0.001, [{ d: 0, az: 0, dip: -90 }], 180);

const payload = () => ({
  layers: [
    { id: 'nio', name: 'Other mineral leases (neighbour)', role: 'claims', dataSource: 'upload', visible: true, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Lease' }, geometry: { type: 'Polygon', coordinates: sq(LNG + 0.02, LAT, 0.004) } }] } },
    { id: 'apex', name: 'Project ground', role: 'claims', dataSource: 'upload', visible: true, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { name: 'Block A' }, geometry: { type: 'Polygon', coordinates: sq(LNG, LAT, 0.01) } }] } },
    { id: 'reg', name: 'Registry claims', role: 'claims', dataSource: 'registry', visible: true, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { TENURE_NUMBER_ID: 1234567, OWNER_NAME: 'Example Resources Ltd.', CLAIM_NAME: 'EX 1', GOOD_TO_DATE: '2027-05-01' }, geometry: { type: 'Polygon', coordinates: sq(LNG - 0.015, LAT, 0.003) } }] } },
    { id: 'tg', name: 'Targets', role: 'target_areas', dataSource: 'upload', visible: true, geojson: { type: 'FeatureCollection', features: [
      { type: 'Feature', properties: { label: 'North target' }, geometry: { type: 'Polygon', coordinates: [[[LNG - 0.004, LAT + 0.002], [LNG + 0.003, LAT + 0.003], [LNG + 0.004, LAT + 0.006], [LNG - 0.002, LAT + 0.007], [LNG - 0.004, LAT + 0.002]]] } },
      { type: 'Feature', properties: { label: 'Point only' }, geometry: { type: 'Point', coordinates: [LNG, LAT] } },
    ] } },
  ],
  layout: { title: 'Test Project', companyName: 'Test Co', accentColor: '#0055aa', fonts: { title: 'Inter' }, basemap: 'satellite', primaryLayerId: 'apex' },
  mapView: { center: { lat: LAT, lng: LNG }, zoom: 13, screenW: 1400, screenH: 900 },
  drillPlan: {
    crs: 'EPSG:26914',
    holes: [
      { id: 'TH-01', lng: H1[0][0], lat: H1[0][1], az: 90, dip: -60, len: 300, desurveyed: true, path: H1 },
      { id: 'TH-02', lng: H2[0][0], lat: H2[0][1], az: 0, dip: -90, len: 180, desurveyed: false, path: [H2[0], H2[H2.length - 1]] },
    ],
    assays: { elements: [{ name: 'Au', unit: 'g/t' }, { name: 'Cu', unit: '%' }], rows: { 'TH-01': [[10, 12, 1.5, null], [100, 104, 0.2, 0.31]] } },
    results: [{ resultId: 'R1', holeId: 'TH-01', fromM: 100, toM: 104, publishedLengthText: '4.0 m', gradeText: '0.31% Cu', analyte: 'Cu', unit: '%', approvalStatus: 'approved' }],
  },
});

describe('collectScene', () => {
  it('reads claims with roles, numbers and owners, and lists what the map lacks', () => {
    const s = collectScene(payload());
    expect(defaultClaimRoles(payload())).toEqual({ nio: 'neighbour', apex: 'primary', reg: 'neighbour' });
    const reg = s.claims.find((c) => c.id.startsWith('reg:'));
    expect(reg).toMatchObject({ role: 'neighbour', claim_number: '1234567', owner: 'Example Resources Ltd.', claim_name: 'EX 1', good_to: '2027-05-01' });
    expect(s.claims.find((c) => c.id.startsWith('apex:')).owner).toBeNull(); // an uploaded layer has no owner field: left null
    expect(s.targets).toHaveLength(1);
    expect(s.notes.join(' ')).toMatch(/1 target is a point/);
    expect(s.missing).toEqual([]);
    expect(s.holes.map((h) => h.id)).toEqual(['TH-01', 'TH-02']);
    expect(s.holes[0].intervals[0].values).toEqual([{ name: 'Au', interval_value: 1.5, unit: 'g/t' }]);
  });
  it('without a framing layer, names decide; an option layer is optioned; a role can be overridden', () => {
    const p = payload(); delete p.layout.primaryLayerId; p.layers[2].name = 'Optioned ground';
    expect(defaultClaimRoles(p)).toEqual({ nio: 'neighbour', apex: 'primary', reg: 'optioned' });
    expect(collectScene(p, { roles: { nio: 'primary' } }).claims.find((c) => c.id.startsWith('nio:')).role).toBe('primary');
  });
  it('says what is missing and keeps nearby-claims owners as the map renames them', () => {
    const p = { layout: {}, layers: [], mapView: payload().mapView, areaClaims: { visible: true, ownerField: 'OWNER_NAME', ownerLabels: { 'A CORP': 'A Corp.' }, hiddenOwners: ['B CORP'], features: [
      { type: 'Feature', properties: { OWNER_NAME: 'A CORP', TENURE_NUMBER_ID: 1 }, geometry: { type: 'Polygon', coordinates: sq(LNG, LAT, 0.002) } },
      { type: 'Feature', properties: { OWNER_NAME: 'B CORP', TENURE_NUMBER_ID: 2 }, geometry: { type: 'Polygon', coordinates: sq(LNG, LAT, 0.001) } },
    ] } };
    const s = collectScene(p);
    expect(s.claims).toHaveLength(1);
    expect(s.claims[0]).toMatchObject({ role: 'neighbour', owner: 'A Corp.', claim_number: '1' });
    expect(s.missing).toEqual(['targets', 'drillholes']);
  });
  it('turns the saved view into an extent', () => {
    const x = viewExtent({ center: { lat: 0, lng: 0 }, zoom: 1, screenW: 512, screenH: 256 });
    expect(x.w).toBeCloseTo(-180, 6); expect(x.e).toBeCloseTo(180, 6); expect(x.n).toBeCloseTo(66.513, 2);
  });
});

describe('buildPackage', () => {
  const build = () => buildPackage(collectScene(payload()), heightAt, { mapId: 'm1', mapName: 'Test map', exportDate: '2026-12-16T00:00:00.000Z', ve: 1.5, disclosure: '<p>QP</p>' });
  const pkg = build();
  const S = pkg.json['scene.json'];

  it('writes the manifest: frame, bounds, LODs, layers, brand, cameras, labels, disclosure', () => {
    expect(S).toMatchObject({ schema: 'explorationmaps.web3d', version: 1, map: { id: 'm1' }, company: 'Test Co', project_name: 'Test Project', export_date: '2026-12-16T00:00:00.000Z', vertical_exaggeration: 1.5 });
    expect(S.crs.local_frame).toMatchObject({ type: 'transverse_mercator', axes: { x: 'east', y: 'up', z: 'south' } });
    expect(S.crs.local_frame.origin.elevation_m).toBeGreaterThan(500); // the centroid sits near the hilltop
    expect(Object.keys(S.cameras)).toEqual(['overview', 'claims', 'target', 'drill']);
    expect(S.labels.map((l) => l.type)).toEqual(['project', 'target', 'hole', 'hole']);
    expect(S.brand).toMatchObject({ accent_color: '#0055aa', font_family: 'Inter' });
    expect(S.disclosure.html).toBe('<p>QP</p>');
    expect(S.layers.map((l) => [l.id, l.status])).toEqual([['terrain', 'included'], ['texture', 'included'], ['claims', 'included'], ['targets', 'included'], ['drillholes', 'included']]);
    const d = S.lods.desktop.triangles, m = S.lods.mobile.triangles;
    expect(d).toBeGreaterThan(240000); expect(d).toBeLessThan(270000);
    expect(m).toBeGreaterThan(58000); expect(m).toBeLessThan(70000);
  });

  it('puts claim edges on each level\'s surface, densified to its grid', () => {
    const { desktop, mobile } = pkg.surfaces;
    const ring = pkg.json['claims.json'].claims.find((c) => c.role === 'primary').rings[0];
    expect(ring.points.length).toBeGreaterThan(50);
    ring.points.forEach((p, i) => {
      expect(Math.abs(p[1] - desktop.at(p[0], -p[2]))).toBeLessThan(0.011);
      expect(Math.abs(ring.y_mobile[i] - mobile.at(p[0], -p[2]))).toBeLessThan(0.011);
    });
    // A mesh vertex and the sampler agree (the sampler follows the drawn triangles).
    const mesh = surfaceMesh(desktop), k = 1234;
    expect(desktop.at(mesh.positions[k * 3], -mesh.positions[k * 3 + 2])).toBeCloseTo(mesh.positions[k * 3 + 1], 2);
  });

  it('places collars within 1 m of the map and ends each trace at the hole length', () => {
    const holes = pkg.json['drillholes.json'].holes;
    for (const h of holes) {
      const [lng, lat] = pkg.frame.lngLat(h.collar[0], -h.collar[2]);
      const err = Math.hypot((lng - h.collar_wgs84[0]) * M_PER_DEG_LNG, (lat - h.collar_wgs84[1]) * M_PER_DEG_LAT);
      expect(err).toBeLessThan(1);
      expect(h.collar_elevation_source).toBe('terrain');
      expect(Math.abs(h.collar[1] - pkg.surfaces.desktop.at(h.collar[0], -h.collar[2]))).toBeLessThan(0.02);
    }
    const [t1, t2] = holes;
    expect(t1.depth_m).toBe(300); expect(t1.trace_method).toBe('minimum_curvature');
    expect(t2.depth_m).toBe(180); expect(t2.trace_method).toBe('straight');
    // The vertical hole drops its full length; the angled one matches the min-curvature drop within a metre.
    expect(t2.collar[1] - t2.trace.at(-1)[1]).toBeCloseTo(180, 1);
    const offs = desurveyPath([{ d: 0, az: 90, dip: -60 }, { d: 150, az: 100, dip: -55 }, { d: 300, az: 110, dip: -50 }], 300, 5);
    expect(Math.abs((t1.collar[1] - t1.trace.at(-1)[1]) + offs.at(-1).z)).toBeLessThan(1);
    expect(t1.intervals[1]).toMatchObject({ from_m: 100, to_m: 104 });
    expect(t1.intervals[1].values).toEqual([{ name: 'Au', interval_value: 0.2, unit: 'g/t' }, { name: 'Cu', interval_value: 0.31, unit: '%' }]);
    expect(t1.reported_intervals[0]).toMatchObject({ id: 'R1', value_text: '0.31% Cu' });
  });

  it('is deterministic: the same map gives byte-identical files', () => {
    const again = build();
    for (const k of Object.keys(pkg.json)) expect(stableJson(again.json[k])).toBe(stableJson(pkg.json[k]));
  });

  it('a straight hole from a layer with azimuth and dip only', () => {
    const p = payload(); delete p.drillPlan;
    p.layers.push({ id: 'dh', name: 'Collars', role: 'drillholes', visible: true, geojson: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { hole_id: 'L-1', azimuth: 45, dip: 60, depth: 100 }, geometry: { type: 'Point', coordinates: [LNG, LAT] } }] } });
    const h = buildPackage(collectScene(p), heightAt, {}).json['drillholes.json'].holes[0];
    const end = h.trace.at(-1), dx = end[0] - h.collar[0], dz = end[2] - h.collar[2], dy = end[1] - h.collar[1];
    expect(Math.hypot(dx, dy, dz)).toBeCloseTo(100, 1);
    expect(dy).toBeCloseTo(-100 * Math.sin(Math.PI / 3), 1);
    expect(dx).toBeCloseTo(-dz, 1); // north-east: east = north = -z
  });
});

describe('terrain GLB (Draco)', () => {
  let M, core, decoder;
  beforeAll(async () => {
    const ctx = { self: {}, console }; vm.createContext(ctx);
    for (const f of ['draco_encoder_1.3.6.js', 'encode-core.js']) vm.runInContext(fs.readFileSync(`public/vendor/draco/${f}`, 'utf8'), ctx);
    core = ctx.self.EMDraco; M = (await core.loadEncoder(vm.runInContext('DracoEncoderModule', ctx))).M;
    decoder = await require('draco3d').createDecoderModule({});
  }, 60000);

  it('encodes the mobile mesh, and Draco decodes the same vertices', () => {
    const pkg = buildPackage(collectScene(payload()), heightAt, {});
    const mesh = surfaceMesh(pkg.surfaces.mobile);
    const enc = core.encodeMesh(M, { positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices });
    const again = core.encodeMesh(M, { positions: mesh.positions, uvs: mesh.uvs, indices: mesh.indices });
    expect(Buffer.compare(Buffer.from(enc.bytes), Buffer.from(again.bytes))).toBe(0);
    const glb = writeGlb({ draco: enc, mesh, texture: 'terrain_texture_mobile.jpg', name: 'terrain_mobile' });
    const g = readGlbJson(glb);
    expect(g.extensionsRequired).toEqual(['KHR_draco_mesh_compression']);
    expect(g.images[0].uri).toBe('terrain_texture_mobile.jpg');
    expect(glb.length).toBeLessThan(400 * 1024);

    const D = decoder, buf = new D.DecoderBuffer(), bin = readGlbBin(glb);
    buf.Init(new Int8Array(bin.buffer, bin.byteOffset, bin.byteLength), bin.byteLength);
    const dec = new D.Decoder(), out = new D.Mesh();
    expect(dec.DecodeBufferToMesh(buf, out).ok()).toBe(true);
    expect(out.num_points()).toBe(mesh.count);
    expect(out.num_faces() * 3).toBe(mesh.indices.length);
    const att = dec.GetAttributeByUniqueId(out, g.meshes[0].primitives[0].extensions.KHR_draco_mesh_compression.attributes.POSITION);
    const arr = new D.DracoFloat32Array(); dec.GetAttributeFloatForAllPoints(out, att, arr);
    let lo = Infinity, hi = -Infinity; for (let i = 1; i < arr.size(); i += 3) { lo = Math.min(lo, arr.GetValue(i)); hi = Math.max(hi, arr.GetValue(i)); }
    expect(lo).toBeCloseTo(mesh.min[1], 0); expect(hi).toBeCloseTo(mesh.max[1], 0);
    [arr, out, dec, buf].forEach((o) => D.destroy(o));
  }, 60000);

  it('sizes grids to the triangle budget', () => {
    const { nx, ny } = gridSize(8000, 5000, 256000);
    expect(2 * (nx - 1) * (ny - 1)).toBeGreaterThan(250000);
    expect(nx / ny).toBeCloseTo(1.6, 1);
  });
});
