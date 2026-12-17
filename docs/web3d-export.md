# Export → Web 3D (.zip)

One click on a saved map (editor **Export** menu, or the **3D** button on a dashboard map tile) writes a web-ready
3D scene package. A Three.js site template loads it for scroll-driven 3D; `preview.html` inside the zip is a minimal
viewer for QA. 2D figures, styles and templates are untouched.

Code: `src/webexport/` (pure: `collect.js`, `build.js`, `surface.js`, `drill.js`, `glb.js`; browser: `tiles.js`,
`exportWeb3d.js`, `preview.html`), dialog `src/components/Web3DExport.jsx`, Draco encoder worker
`public/vendor/draco/`. Tests: `tests/web3d-export.test.js`, `e2e/web3d-export.spec.js`.

## Pipeline

1. **Collect** (`collect.js`) what the saved map already holds. Nothing is invented; a missing layer is listed in
   `scene.json` `missing`, an absent field is `null`.
   - Claims: every claims layer (registry, uploads such as private land or Nebraska leases, tenure monitor) and the
     Nearby Claims search, with claim number, name, owner (as renamed on the map) and good-to date. Role per layer:
     `optioned` if named as an option, `neighbour` if named as someone else's ground or from Nearby Claims, else the
     framing layer is `primary`. The dialog lets the user change roles for the export only.
   - Targets: `target_areas` polygons (points are skipped and noted). Zones: `anomalies` and `faults_structures`.
   - Drill holes: the drill plan (collars, 5 m min-curvature path, assays, approved published results); otherwise
     drillholes-layer points, with a straight trace where they carry azimuth, dip and depth.
   - Extent: the property, targets, zones and holes plus a 25 % margin, joined with the saved view unless the view is
     more than 4× larger (the saved view is the editor window's).
2. **Frame**: transverse Mercator centred on the property centroid, scale 1. X east, Y up, Z south, metres. Y is
   elevation above the origin's elevation, true scale; vertical exaggeration is applied by the viewer.
3. **Terrain**: AWS terrarium DEM tiles (as `<img>`, so the CSP is unchanged), sampled on a grid over the extent plus
   a 12 % buffer: ~256k triangles desktop, ~64k mobile (resampled from the desktop grid). Each mesh is Draco-encoded in
   a worker (Draco 1.3.6 asm.js build: no WebAssembly, so no `wasm-unsafe-eval`) and written as a `.glb` with
   `KHR_draco_mesh_compression`.
4. **Texture**: the map's own basemap tiles resampled into the frame, 4096 px desktop / 2048 px mobile, WebP plus JPEG.
   Quality steps down until each level fits its budget (15 MB desktop, 6 MB mobile).
5. **Lines on the surface**: every claim, target and zone edge is cut to the terrain, densified to half the grid
   spacing and sampled on the triangles actually drawn, with a separate `y_mobile` for the coarse mesh.
6. **Drill traces**: collar Z from the terrain (the map stores no collar elevation). Plan holes follow their stored
   min-curvature path; each 5 m step drops by √(Δdepth² − Δhorizontal²) (holes run downward). A hole with only
   azimuth/dip is a straight line.
7. **Zip**: fixed file order, the map's saved time as every entry's mtime, rounded numbers: the same map gives a
   byte-identical zip.

## Files

| File | Content |
|---|---|
| `scene.json` | Manifest (below) |
| `terrain.glb`, `terrain_mobile.glb` | Draco terrain meshes, UV (0,0) = north-west; material points at the JPEG |
| `terrain_texture[_mobile].webp/.jpg` | Basemap drape |
| `claims.json` | `claims[]`: `id, role (primary/neighbour/optioned), claim_number, claim_name, owner, good_to, layer, source, registry, rings[]`; `attribution` when a registry's terms apply (below) |
| `targets.json` | `targets[]`: `id, name, layer, rings[]`; `zones[]`: `id, kind (zone/structure), name, rings[], lines[]` |
| `drillholes.json` | `holes[]`: `id, collar [x,y,z], collar_wgs84, azimuth, dip, depth_m, trace_method, trace [[x,y,z,depth]], intervals[], reported_intervals[]` |
| `preview.html` | Three.js viewer; serve the folder, or open from disk and drop the zip |
| `logo.*` | The brand logo when the map holds it as an image |

A ring or line is `{ closed, points: [[x,y,z]], y_mobile: [y] }`. `closed: false` means it was cut at the terrain edge.

An interval is `{ from_m, to_m, from_xyz, to_xyz, values: [{ name, interval_value, unit }] }`. `interval_value` is
the map's downhole value as loaded, not a modelled grade; the site decides what to show.

### scene.json

`schema` (`explorationmaps.web3d`), `version`, `map {id, name}`, `company`, `project_name`, `export_date` (the map's
saved time), `crs {source_epsg, drill_collars_epsg, local_frame {proj4, origin {lat, lng, elevation_m}, axes, units}}`,
`bounds {extent_source, local {min, max}, wgs84, terrain_buffer}`, `vertical_exaggeration` (default 1.5),
`lods {desktop, mobile}` (files, grid, triangles, texture size, bytes), `layers[]` (`included` or `missing` with a
reason), `missing[]`, `brand {logo, accent_color, font_family, company}`,
`cameras {overview, claims, target, drill}` (`position`, `target`, `fov`; frame metres before exaggeration: multiply
y by VE), `labels[] {name, type (project/target/zone/hole), position}`, `disclosure {html}` (page HTML only, never
drawn in 3D), `attribution {basemap, terrain, claims}`, `notes[]`.

`attribution.claims` is null unless the map shows Quebec claims (a claim's `registry` is `qc`). Then it is
`{registry, source, notice, licence_url, licence_label, required}`, repeated as `attribution` in `claims.json`:
Quebec's licence for GESTIM data asks that a page drawing these claims shows `source` exactly as written
(« Source : GESTIM, © Gouvernement du Québec »), `notice` (not the official map of Quebec mining titles) and a link
to `licence_url`. `preview.html` shows all three above its status line. The text comes from
`shared/registryNotices.js`; see `docs/qgis-plugin.md`, "Quebec in the web app".
