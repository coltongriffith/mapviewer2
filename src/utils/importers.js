import * as toGeoJSON from "@tmcw/togeojson";
import { addDrillTraces } from './drillTraces.js';
import { MAX_FEATURES } from './importLimits.js';

const MAX_UPLOAD_SIZE = 50 * 1024 * 1024; // 50 MB

// Complexity ceilings applied to EVERY importer, not just the compressed
// byte count. A 3 MB zip can hold a million-vertex polygon that freezes the
// browser and bloats every later save, share, and export (audit P0-12).
export { MAX_FEATURES };
export const MAX_VERTICES = 3_000_000;
export const MAX_ZIP_ENTRIES = 500;
export const MAX_UNCOMPRESSED_BYTES = 300 * 1024 * 1024; // decompression-bomb ceiling

/** Count vertices without materialising an array — bails out at the cap. */
function countVertices(geom, budget) {
  if (!geom) return 0;
  const walk = (c, depth) => {
    if (budget.n > MAX_VERTICES) return;
    if (depth === 0) { budget.n += 1; return; }
    if (!Array.isArray(c)) return;
    for (const item of c) {
      walk(item, depth - 1);
      if (budget.n > MAX_VERTICES) return;
    }
  };
  const depthMap = { Point: 0, LineString: 1, MultiPoint: 1, Polygon: 2, MultiLineString: 2, MultiPolygon: 3 };
  const depth = depthMap[geom.type];
  if (depth == null) return 0;
  walk(geom.coordinates, depth);
  return budget.n;
}

/**
 * Reject collections that are too large to render or store, whatever their
 * compressed size. Runs on the parsed result of every import path.
 */
export function assertWithinComplexityLimits(fc) {
  const features = fc?.features || (fc?.type === 'Feature' ? [fc] : []);
  if (features.length > MAX_FEATURES) {
    throw new Error(`This file has ${features.length.toLocaleString()} features — the maximum is ${MAX_FEATURES.toLocaleString()}. Filter or simplify it before importing.`);
  }
  const budget = { n: 0 };
  for (const f of features) {
    countVertices(f?.geometry, budget);
    if (budget.n > MAX_VERTICES) {
      throw new Error(`This file has more than ${MAX_VERTICES.toLocaleString()} coordinates, which is too detailed to display. Simplify the geometry (for example in mapshaper.org) and try again.`);
    }
  }
  return fc;
}

// Column name synonyms for CSV drillhole detection
const COL_SYNONYMS = {
  x:  ['easting', 'x', 'lon', 'longitude', 'long', 'east', 'utm_e', 'utm_easting'],
  y:  ['northing', 'y', 'lat', 'latitude', 'north', 'utm_n', 'utm_northing'],
  id: ['holeid', 'hole_id', 'hole', 'drillhole', 'dhid', 'bhid', 'id', 'name', 'collar'],
  elev: ['elevation', 'elev', 'z', 'rl', 'alt', 'altitude'],
  azimuth: ['azimuth', 'azi', 'az', 'bearing'],
  dip: ['dip', 'inclination', 'incl'],
  // A hole's length is what makes a trace. "depth" here is total depth, the
  // usual collar-file column; it was listed as an elevation synonym before.
  length: ['length', 'length_m', 'depth', 'total_depth', 'totaldepth', 'eoh', 'td', 'hole_length', 'final_depth', 'depth_m'],
};

/**
 * Read a ZIP's central directory and reject decompression bombs and unsafe
 * entry names BEFORE any data is expanded.
 */
export async function assertArchiveSane(buffer, label = 'Archive') {
  const { default: JSZip } = await import('jszip');
  let zip;
  try {
    zip = await JSZip.loadAsync(buffer);
  } catch {
    throw new Error(`Could not open the ${label} — it may be corrupt.`);
  }
  const names = Object.keys(zip.files);
  if (names.length > MAX_ZIP_ENTRIES) {
    throw new Error(`${label} has too many files (${names.length}; max ${MAX_ZIP_ENTRIES}).`);
  }
  if (names.some((f) => f.includes('..') || f.startsWith('/') || /^[a-zA-Z]:/.test(f))) {
    throw new Error(`${label} contains suspicious file paths and was rejected.`);
  }
  let declaredTotal = 0;
  for (const n of names) {
    // JSZip exposes the declared uncompressed size on the internal record;
    // treat a missing value as unknown rather than zero.
    const size = zip.files[n]?._data?.uncompressedSize;
    if (typeof size === 'number') declaredTotal += size;
  }
  if (declaredTotal > MAX_UNCOMPRESSED_BYTES) {
    throw new Error(`${label} expands to ${(declaredTotal / 1024 / 1024).toFixed(0)} MB, over the ${(MAX_UNCOMPRESSED_BYTES / 1024 / 1024).toFixed(0)} MB limit.`);
  }
  return zip;
}

// opts.allowProjected: return projected GeoJSON untouched (useFileParser shows its own
// CRS picker and reprojects). Everything else gets reprojected or rejected here.
export async function loadGeoJSON(file, { allowProjected = false } = {}) {
  if (!file) throw new Error("No file provided.");
  if (file.size > MAX_UPLOAD_SIZE) {
    throw new Error(`File too large (${(file.size / 1024 / 1024).toFixed(0)} MB). Maximum is 50 MB.`);
  }

  const name = file.name.toLowerCase();

  if (name.endsWith(".zip")) {
    const buffer = await file.arrayBuffer();
    // Inspect the archive BEFORE handing it to shpjs, which decompresses
    // everything eagerly. Previously a zipped shapefile went straight in with
    // no entry-count, path, or uncompressed-size check.
    await assertArchiveSane(buffer, 'ZIP');
    const { default: shp } = await import('shpjs');
    const result = await shp(buffer);
    let fc;
    if (Array.isArray(result)) {
      fc = {
        type: "FeatureCollection",
        features: result.flatMap((item) => {
          if (item?.type === "FeatureCollection") return item.features || [];
          if (item?.type === "Feature") return [item];
          return [];
        }),
      };
    } else if (result?.type === "FeatureCollection" || result?.type === "Feature") {
      fc = result;
    } else {
      throw new Error("ZIP imported, but no valid shapefile data was found.");
    }
    return assertWithinComplexityLimits(fc);
  }

  if (name.endsWith(".kml")) {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, "text/xml");
    const parserError = doc.querySelector("parsererror");
    if (parserError) throw new Error("Invalid KML file — could not parse XML.");
    const fc = toGeoJSON.kml(doc);
    if (!fc?.features?.length) throw new Error("KML file contained no readable features.");
    return assertWithinComplexityLimits(fc);
  }

  if (name.endsWith(".kmz")) {
    const buffer = await file.arrayBuffer();
    let zip;
    try {
      const { default: JSZip } = await import('jszip');
      zip = await JSZip.loadAsync(buffer);
    } catch {
      throw new Error("Could not open KMZ file — it may be corrupt.");
    }
    // Archive sanity limits: KMZ is attacker-suppliable, so bound the entry
    // count, reject path-traversal names, and cap the uncompressed KML size
    // (decompression-bomb guard) before parsing anything.
    const entryNames = Object.keys(zip.files);
    if (entryNames.length > 500) throw new Error("KMZ archive has too many files (max 500).");
    if (entryNames.some((f) => f.includes("..") || f.startsWith("/") || /^[a-zA-Z]:/.test(f))) {
      throw new Error("KMZ archive contains suspicious file paths and was rejected.");
    }
    // KMZ is a ZIP; the main KML is conventionally doc.kml or the first .kml file
    const kmlFiles = entryNames.filter((f) => f.toLowerCase().endsWith(".kml"));
    const kmlName = kmlFiles.find((f) => f.toLowerCase() === "doc.kml") || kmlFiles[0];
    if (!kmlName) throw new Error("No .kml file found inside KMZ archive.");
    const declaredSize = zip.files[kmlName]._data?.uncompressedSize;
    if (declaredSize && declaredSize > 100 * 1024 * 1024) {
      throw new Error("KMZ contains an unreasonably large KML (over 100 MB uncompressed).");
    }
    const text = await zip.files[kmlName].async("string");
    if (text.length > 100 * 1024 * 1024) {
      throw new Error("KMZ contains an unreasonably large KML (over 100 MB uncompressed).");
    }
    const doc = new DOMParser().parseFromString(text, "text/xml");
    const parserError = doc.querySelector("parsererror");
    if (parserError) throw new Error("KMZ contained an invalid KML file.");
    const fc = toGeoJSON.kml(doc);
    if (!fc?.features?.length) throw new Error("KMZ file contained no readable features.");
    return assertWithinComplexityLimits(fc);
  }

  if (name.endsWith(".geojson") || name.endsWith(".json")) {
    const text = await file.text();
    let data;
    try {
      data = JSON.parse(text);
    } catch {
      throw new Error("Invalid JSON — the file could not be parsed.");
    }
    let fc = validateGeoJSON(data);
    if (!allowProjected) fc = await ensureLonLatGeoJSON(fc, data);
    return assertWithinComplexityLimits(fc);
  }

  if (name.endsWith(".shp")) {
    // Single .shp dropped without its companions — load geometry only
    const buffer = await file.arrayBuffer();
    const { default: shp } = await import('shpjs');
    const geoms = shp.parseShp(buffer);
    if (!geoms?.length) throw new Error("Shapefile contained no geometry.");
    const fc = {
      type: "FeatureCollection",
      features: geoms.map((g) => ({ type: "Feature", geometry: g, properties: {} })),
    };
    if (!coordsLookLikeLonLat(fc)) {
      throw new Error("This shapefile's coordinates look projected (e.g. UTM metres), and no .prj file was included. Drop the .prj alongside the .shp so the projection can be converted to lat/long.");
    }
    return assertWithinComplexityLimits(fc);
  }

  throw new Error("Unsupported file type. Use .zip (shapefile), .shp/.dbf (dropped together), .geojson, .json, .kml, or .kmz");
}

// --- Multi-file shapefile import (.shp + .dbf + optional .prj/.shx) ---

export async function loadShapefileSet(files) {
  const base = (n) => n.replace(/\.[^.]+$/, '').toLowerCase();
  const byExt = {};
  for (const f of files) {
    const ext = f.name.toLowerCase().split('.').pop();
    byExt[ext] = f;
  }
  if (!byExt.shp) throw new Error("No .shp file found. Drop all shapefile parts together (.shp, .dbf, .prj, .shx).");

  // Companion files must belong to the same shapefile: matching basenames.
  const shpBase = base(byExt.shp.name);
  for (const ext of ['dbf', 'prj', 'shx']) {
    if (byExt[ext] && base(byExt[ext].name) !== shpBase) {
      throw new Error(`Shapefile parts don't match: "${byExt[ext].name}" belongs to a different shapefile than "${byExt.shp.name}". Drop one shapefile's parts at a time.`);
    }
  }

  // Loose shapefile parts had no per-file or total-size check at all.
  let totalBytes = 0;
  for (const f of files) {
    if (f.size > MAX_UPLOAD_SIZE) {
      throw new Error(`"${f.name}" is too large (${(f.size / 1024 / 1024).toFixed(0)} MB). Maximum is 50 MB per file.`);
    }
    totalBytes += f.size;
  }
  if (totalBytes > MAX_UPLOAD_SIZE) {
    throw new Error(`These shapefile parts total ${(totalBytes / 1024 / 1024).toFixed(0)} MB, over the 50 MB limit.`);
  }

  const { default: shp } = await import('shpjs');
  const shpBuf = await byExt.shp.arrayBuffer();
  const geoms = shp.parseShp(shpBuf);

  let fc;
  if (byExt.dbf) {
    const dbfBuf = await byExt.dbf.arrayBuffer();
    const rows = shp.parseDbf(dbfBuf);
    fc = shp.combine([geoms, rows]);
    if (!fc?.features?.length) throw new Error("Shapefile contained no features.");
  } else {
    // No .dbf — geometry only, no attributes
    if (!geoms?.length) throw new Error("Shapefile contained no geometry.");
    fc = {
      type: "FeatureCollection",
      features: geoms.map((g) => ({ type: "Feature", geometry: g, properties: {} })),
    };
  }

  // Projection handling: the .prj declares the source CRS. Geographic WGS84
  // (and near-identical NAD83) pass through; projected CRSs are reprojected
  // to WGS84 with proj4. A projected file WITHOUT a .prj is rejected with a
  // useful error rather than silently plotted at metre coordinates.
  const prjText = byExt.prj ? (await byExt.prj.text()).trim() : null;
  return assertWithinComplexityLimits(await applyShapefileProjection(fc, prjText));
}

// Exported for tests. Reprojects a FeatureCollection according to .prj WKT.
export async function applyShapefileProjection(fc, prjText) {
  if (prjText) {
    if (isGeographicWgs84(prjText)) return fc;   // already lat/long
    let converter;
    try {
      const { default: proj4 } = await import('proj4');
      converter = proj4(prjText, 'EPSG:4326');
    } catch {
      throw new Error("This shapefile's .prj projection isn't supported. Re-export it in WGS84 (EPSG:4326) — most GIS tools and mapshaper.org can do this.");
    }
    return reprojectGeoJSON(fc, (xy) => converter.forward(xy));
  }
  // No .prj: accept only if the coordinates already look like lon/lat.
  if (!coordsLookLikeLonLat(fc)) {
    throw new Error("This shapefile's coordinates look projected (e.g. UTM metres), but no .prj file was included so the projection is unknown. Include the .prj, or re-export the file in WGS84 lat/long.");
  }
  return fc;
}

// GEOGCS roots (WGS84 / NAD83) are already latitude/longitude — no transform.
function isGeographicWgs84(wkt) {
  const head = wkt.slice(0, 20).toUpperCase();
  if (head.startsWith('PROJCS')) return false;
  return /^GEOGCS/i.test(wkt.trim()) && /WGS[_\s]?19?84|NAD[_\s]?19?83/i.test(wkt);
}

// Structure-preserving coordinate transform; never mutates the source.
function reprojectGeoJSON(fc, transform) {
  const mapCoords = (coords) => {
    if (typeof coords[0] === 'number') {
      const [x, y] = transform([coords[0], coords[1]]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) {
        throw new Error('Projection produced invalid coordinates — the .prj may not match this data.');
      }
      return coords.length > 2 ? [x, y, ...coords.slice(2)] : [x, y];
    }
    return coords.map(mapCoords);
  };
  return {
    ...fc,
    features: (fc.features || []).map((f) => ({
      ...f,
      geometry: f.geometry ? { ...f.geometry, coordinates: mapCoords(f.geometry.coordinates) } : f.geometry,
    })),
  };
}

// Editor path: GeoJSON must end up as WGS84 lon/lat. Uses a declared EPSG crs
// member when proj4 can handle it; otherwise rejects projected-looking data.
async function ensureLonLatGeoJSON(fc, raw) {
  const crsName = raw?.crs?.properties?.name;
  const m = typeof crsName === 'string' ? crsName.match(/EPSG:{1,2}(\d{4,6})/i) : null;
  const code = m ? Number(m[1]) : null;
  if (code === 4326 || (typeof crsName === 'string' && /CRS84/i.test(crsName))) return fc;
  if (code) {
    let def = null;
    if (code === 3005) def = '+proj=aea +lat_0=45 +lon_0=-126 +lat_1=50 +lat_2=58.5 +x_0=1000000 +y_0=0 +datum=NAD83 +units=m +no_defs';
    else if (code === 3857) def = '+proj=merc +a=6378137 +b=6378137 +lat_ts=0 +lon_0=0 +x_0=0 +y_0=0 +k=1 +units=m +nadgrids=@null +no_defs';
    else if (code >= 26901 && code <= 26923) def = `+proj=utm +zone=${code - 26900} +datum=NAD83 +units=m +no_defs`;
    else if (code >= 32601 && code <= 32660) def = `+proj=utm +zone=${code - 32600} +datum=WGS84 +units=m +no_defs`;
    if (def) {
      const { default: proj4 } = await import('proj4');
      const converter = proj4(def, 'EPSG:4326');
      const out = reprojectGeoJSON(fc, (xy) => converter.forward(xy));
      delete out.crs;
      if (!coordsLookLikeLonLat(out)) {
        throw new Error("This file's declared projection didn't convert to lat/long properly. Re-export it in WGS84 lat/long.");
      }
      return out;
    }
  }
  if (!coordsLookLikeLonLat(fc)) {
    throw new Error("This file's coordinates look projected (e.g. UTM metres), and it doesn't say which projection. Re-export it in WGS84 lat/long, or use Add claims › Upload file to pick the projection.");
  }
  return fc;
}

// Sample up to 50 coordinate pairs; true when all are plausible lon/lat.
function coordsLookLikeLonLat(fc) {
  const feats = (fc.features || []).filter((f) => f.geometry?.coordinates);
  const perFeature = Math.max(1, Math.ceil(50 / Math.max(1, feats.length)));
  const sample = [];
  for (const f of feats) {
    if (sample.length >= 50) break;
    let taken = 0;
    const visit = (coords) => {
      if (taken >= perFeature || sample.length >= 50) return;
      if (typeof coords[0] === 'number') { sample.push(coords); taken += 1; return; }
      for (const c of coords) visit(c);
    };
    visit(f.geometry.coordinates);
  }
  if (!sample.length) return true; // nothing to judge
  return sample.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90);
}

// ── GeoJSON validation ──────────────────────────────────────────────────────

const GEOMETRY_TYPES = new Set(['Point', 'MultiPoint', 'LineString', 'MultiLineString', 'Polygon', 'MultiPolygon', 'GeometryCollection']);

function validGeometry(g) {
  if (g === null) return true; // null geometry is legal GeoJSON
  if (!g || typeof g !== 'object' || !GEOMETRY_TYPES.has(g.type)) return false;
  if (g.type === 'GeometryCollection') {
    return Array.isArray(g.geometries) && g.geometries.every(validGeometry);
  }
  if (!Array.isArray(g.coordinates)) return false;
  // Spot-check the first coordinate leaf: must bottom out in numbers.
  let leaf = g.coordinates;
  let depth = 0;
  while (Array.isArray(leaf) && depth < 6) { leaf = leaf[0]; depth += 1; }
  if (g.coordinates.length === 0) return g.type !== 'Point'; // empty multi-geoms are tolerable
  return typeof leaf === 'number' && Number.isFinite(leaf);
}

// Exported for tests. Accepts FeatureCollection / Feature / bare geometry and
// always returns a FeatureCollection; throws a clear error on anything else.
export function validateGeoJSON(data) {
  if (!data || typeof data !== 'object') throw new Error('Invalid GeoJSON file.');
  if (data.type === 'FeatureCollection') {
    if (!Array.isArray(data.features)) throw new Error('Invalid GeoJSON: FeatureCollection has no features array.');
    const bad = data.features.find((f) => !f || f.type !== 'Feature' || !validGeometry(f.geometry ?? null));
    if (bad) throw new Error('Invalid GeoJSON: a feature has a malformed or unrecognized geometry.');
    return data;
  }
  if (data.type === 'Feature') {
    if (!validGeometry(data.geometry ?? null)) throw new Error('Invalid GeoJSON: malformed geometry.');
    return { type: 'FeatureCollection', features: [data] };
  }
  if (GEOMETRY_TYPES.has(data.type)) {
    if (!validGeometry(data)) throw new Error('Invalid GeoJSON: malformed geometry.');
    return { type: 'FeatureCollection', features: [{ type: 'Feature', geometry: data, properties: {} }] };
  }
  throw new Error(`Not a recognized GeoJSON file (root type "${data.type ?? 'missing'}").`);
}

// --- CSV drillhole import ---

function detectColumn(headers, role) {
  const synonyms = COL_SYNONYMS[role] || [];
  const h = headers.map((v) => v.toLowerCase().trim().replace(/[\s-]/g, '_'));
  let idx = synonyms.reduce((found, syn) => found >= 0 ? found : h.indexOf(syn), -1);
  if (idx >= 0) return idx;
  // Loose match for real-world headers ("Latitude (DD)", "lon_wgs84",
  // "utm_easting_m") — exact-only sent too many clean files to the manual
  // mapper. Substring matching only for tokens >=3 chars so 'x'/'y' can't
  // false-positive inside unrelated names.
  idx = h.findIndex((name) => synonyms.some((syn) =>
    syn.length >= 3 && (name.startsWith(syn) || name.includes(`_${syn}`) || name.includes(`${syn}_`))
  ));
  return idx;
}

// Do the values in these two columns look like WGS84 lon/lat (what the map
// expects)? Guards against silently plotting UTM metres at absurd coordinates.
function valuesLookLikeLonLat(rows, xHeader, yHeader) {
  const sample = [];
  for (const row of rows) {
    const x = parseFloat(row[xHeader]);
    const y = parseFloat(row[yHeader]);
    if (!isNaN(x) && !isNaN(y)) sample.push([x, y]);
    if (sample.length >= 50) break;
  }
  if (!sample.length) return false;
  return sample.every(([x, y]) => Math.abs(x) <= 180 && Math.abs(y) <= 90);
}

async function parseCsvText(text) {
  // RFC 4180-compliant parsing (quoted commas, escaped quotes, blank fields,
  // CRLF/LF, multiline quoted fields). Delimiter auto-detected from comma,
  // tab, and semicolon so the existing TSV/semicolon workflows keep working.
  const { default: Papa } = await import('papaparse');
  const clean = text.charCodeAt(0) === 0xFEFF ? text.slice(1) : text; // strip UTF-8 BOM
  const parsed = Papa.parse(clean, {
    header: true,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', '\t', ';'],
    transformHeader: (h) => h.trim(),
  });
  const headers = (parsed.meta?.fields || []).filter((h) => h != null);
  const rows = (parsed.data || []).map((row) => {
    const out = {};
    for (const h of headers) out[h] = typeof row[h] === 'string' ? row[h].trim() : (row[h] ?? '');
    return out;
  });
  return { headers, rows };
}

export const NOT_LONLAT_MESSAGE = "These columns don't look like longitude and latitude (values are outside ±180 / ±90). They may be UTM eastings and northings. Re-export with WGS84 lat/long, or use Add claims › Upload file to pick the projection.";

const inLonLatRange = (x, y) => Math.abs(x) <= 180 && Math.abs(y) <= 90;

export function csvToGeoJSON(rows, mapping) {
  // mapping: { x, y, id?, elev?, azimuth?, dip?, length? } — header names.
  // Orientation columns are normalised onto the collar as _azimuth/_dip/
  // _length so a trace can be built whatever the file called them.
  const features = [];
  const numberOrNaN = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? n : NaN; };
  // Refuse when most mapped values are not lon/lat (e.g. UTM metres picked as
  // Easting/Northing); stray out-of-range rows in an otherwise fine file are
  // skipped below, like unparseable rows.
  let numericRows = 0;
  let inRangeRows = 0;
  for (const row of rows) {
    const x = parseFloat(row[mapping.x]);
    const y = parseFloat(row[mapping.y]);
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    numericRows++;
    if (inLonLatRange(x, y)) inRangeRows++;
  }
  if (numericRows > 0 && inRangeRows * 2 <= numericRows) throw new Error(NOT_LONLAT_MESSAGE);
  for (const row of rows) {
    const xVal = parseFloat(row[mapping.x]);
    const yVal = parseFloat(row[mapping.y]);
    if (!Number.isFinite(xVal) || !Number.isFinite(yVal) || !inLonLatRange(xVal, yVal)) continue;
    const props = { ...row };
    if (mapping.id) props._holeid = row[mapping.id] || '';
    for (const role of ['azimuth', 'dip', 'length']) {
      if (!mapping[role]) continue;
      const n = numberOrNaN(row[mapping[role]]);
      if (Number.isFinite(n)) props[`_${role}`] = n;
    }
    props.label = mapping.id ? (row[mapping.id] || '') : '';
    features.push({
      type: 'Feature',
      geometry: { type: 'Point', coordinates: [xVal, yVal] },
      properties: props,
    });
  }
  if (!features.length) throw new Error("No valid coordinate rows found in CSV.");
  const skippedRows = rows.length - features.length;
  const fc = assertWithinComplexityLimits({ type: 'FeatureCollection', features, ...(skippedRows > 0 ? { meta: { skippedRows } } : {}) });
  return assertWithinComplexityLimits(addDrillTraces(fc, { maxFeatures: MAX_FEATURES }));
}

export async function loadCSV(file) {
  if (!file) throw new Error("No file provided.");
  if (file.size > MAX_UPLOAD_SIZE) {
    throw new Error(`File too large (${(file.size / 1024 / 1024).toFixed(0)} MB). Maximum is 50 MB.`);
  }

  const text = await file.text();
  const { headers, rows } = await parseCsvText(text);
  if (!headers.length) throw new Error("CSV file appears to be empty.");

  const xIdx = detectColumn(headers, 'x');
  const yIdx = detectColumn(headers, 'y');
  const idIdx = detectColumn(headers, 'id');
  const elevIdx = detectColumn(headers, 'elev');
  const azIdx = detectColumn(headers, 'azimuth');
  const dipIdx = detectColumn(headers, 'dip');
  const lenIdx = detectColumn(headers, 'length');
  const guesses = {
    ...(xIdx >= 0 ? { x: headers[xIdx] } : {}),
    ...(yIdx >= 0 ? { y: headers[yIdx] } : {}),
    ...(idIdx >= 0 ? { id: headers[idIdx] } : {}),
    ...(elevIdx >= 0 ? { elev: headers[elevIdx] } : {}),
    ...(azIdx >= 0 ? { azimuth: headers[azIdx] } : {}),
    ...(dipIdx >= 0 ? { dip: headers[dipIdx] } : {}),
    ...(lenIdx >= 0 ? { length: headers[lenIdx] } : {}),
  };

  // Both coordinate columns found AND the values are in lon/lat range →
  // import with zero questions asked.
  if (xIdx >= 0 && yIdx >= 0) {
    if (valuesLookLikeLonLat(rows, headers[xIdx], headers[yIdx])) {
      return csvToGeoJSON(rows, guesses);
    }
    // Headers matched but values look projected (UTM metres etc.) — importing
    // would scatter points at nonsense coordinates. Ask, with an explanation.
    return {
      needsMapping: true, headers, rows, guesses,
      hint: 'These coordinates look like projected values (e.g. UTM metres), not latitude/longitude. Exploration Maps needs WGS84 lat/long — convert the file at mapshaper.org, or pick different columns if the file has lat/long ones.',
    };
  }

  // Headers didn't identify a coordinate pair — scan values for one plausible
  // lon/lat pair to pre-select in the mapper.
  if (!guesses.x || !guesses.y) {
    const numericCols = headers.filter((hd) => {
      let seen = 0;
      for (const row of rows) {
        const v = row[hd];
        if (v === '' || v == null) continue;
        if (isNaN(parseFloat(v))) return false;
        if (++seen >= 20) break;
      }
      return seen > 0;
    });
    const latCands = numericCols.filter((hd) => rows.slice(0, 50).every((r) => r[hd] === '' || Math.abs(parseFloat(r[hd])) <= 90));
    const lonCands = numericCols.filter((hd) => !latCands.includes(hd) && rows.slice(0, 50).every((r) => r[hd] === '' || Math.abs(parseFloat(r[hd])) <= 180));
    if (!guesses.y && latCands.length === 1) guesses.y = latCands[0];
    if (!guesses.x && lonCands.length === 1) guesses.x = lonCands[0];
  }

  // Needs user confirmation — pre-populated with our best guesses.
  return { needsMapping: true, headers, rows, guesses };
}
