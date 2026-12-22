// Public registry GeoJSON only: WGS84 ground distance from the selected
// search center to the returned geometry, not to the feature's centroid.
const MIN_WGS84_RADIUS_KM = 6335.439; // lower bound for meridional radius, conservative broad phase
const RAD = Math.PI / 180;
const DEG = 1 / RAD;
const A = 6378137;
const F = 1 / 298.257223563;
const B = A * (1 - F);
const unit = (lng) => ((lng + 180) % 360 + 360) % 360 - 180;
const coordinate = (p) => Array.isArray(p) && Number.isFinite(p[0]) && Math.abs(p[0]) <= 180
  && Number.isFinite(p[1]) && Math.abs(p[1]) <= 90;

function radiusInput(lat, lng, km) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lng)
    || !Number.isFinite(km) || km <= 0 || km > 100) {
    throw new Error('Invalid nearby search center or radius (maximum 100 km).');
  }
  return { lat, lng: unit(lng), angle: km / MIN_WGS84_RADIUS_KM };
}

export function nearbySearchBoxes(lat, lng, km) {
  const r = radiusInput(lat, lng, km);
  const north = r.lat + r.angle * DEG;
  const south = r.lat - r.angle * DEG;
  if (north >= 90 || south <= -90) throw new Error('This search includes a pole. Pick a different pin or use a smaller radius.');
  const span = Math.asin(Math.sin(r.angle) / Math.cos(r.lat * RAD)) * DEG;
  const west = r.lng - span;
  const east = r.lng + span;
  if (west < -180) return [[west + 360, south, 180, north], [-180, south, east, north]];
  if (east > 180) return [[west, south, 180, north], [-180, south, east - 360, north]];
  return [[west, south, east, north]];
}

export function filterNearbyRegistryClaims(collections, lat, lng, km) {
  const r = radiusInput(lat, lng, km);
  const reduced = (latitude) => Math.atan((1 - F) * Math.tan(latitude * RAD));
  const U1 = reduced(r.lat);
  const sin1 = Math.sin(U1), cos1 = Math.cos(U1);
  const threshold2 = (km * 1000) ** 2;
  // WGS84 inverse distance/bearing from the pin: local azimuthal equidistant
  // coordinates preserve true radial distance. Densify geographic edges (the
  // declared GeoJSON interpolation) before testing them in this local frame.
  function project([longitude, latitude]) {
    const L = unit(longitude - r.lng) * RAD;
    const U2 = reduced(latitude), sin2 = Math.sin(U2), cos2 = Math.cos(U2);
    let lambda = L, sinSigma, cosSigma, sigma, cosSqAlpha, cos2m, a, b;
    for (let j = 0; j < 24; j++) {
      const sinL = Math.sin(lambda), cosL = Math.cos(lambda);
      a = cos2 * sinL;
      b = cos1 * sin2 - sin1 * cos2 * cosL;
      sinSigma = Math.hypot(a, b);
      cosSigma = sin1 * sin2 + cos1 * cos2 * cosL;
      if (sinSigma < 1e-14) return cosSigma > 0 ? [0, 0] : null;
      sigma = Math.atan2(sinSigma, cosSigma);
      const sinAlpha = cos1 * cos2 * sinL / sinSigma;
      cosSqAlpha = Math.max(0, 1 - sinAlpha ** 2);
      cos2m = cosSqAlpha > 1e-15 ? cosSigma - 2 * sin1 * sin2 / cosSqAlpha : 0;
      const C = F / 16 * cosSqAlpha * (4 + F * (4 - 3 * cosSqAlpha));
      const next = L + (1 - C) * F * sinAlpha * (sigma + C * sinSigma * (cos2m + C * cosSigma * (2 * cos2m ** 2 - 1)));
      if (Math.abs(next - lambda) < 1e-12) {
        const u2 = cosSqAlpha * (A ** 2 - B ** 2) / B ** 2;
        const coefA = 1 + u2 / 16384 * (4096 + u2 * (-768 + u2 * (320 - 175 * u2)));
        const coefB = u2 / 1024 * (256 + u2 * (-128 + u2 * (74 - 47 * u2)));
        const delta = coefB * sinSigma * (cos2m + coefB / 4 * (cosSigma * (-1 + 2 * cos2m ** 2)
          - coefB / 6 * cos2m * (-3 + 4 * sinSigma ** 2) * (-3 + 4 * cos2m ** 2)));
        const distance = B * coefA * (sigma - delta);
        return [distance * a / sinSigma, distance * b / sinSigma];
      }
      lambda = next;
    }
    return null; // unsupported geometry (e.g. an antipodal record)
  }
  function chain(ring) {
    if (!Array.isArray(ring) || ring.length < 4 || !ring.every(coordinate)
      || ring[0][0] !== ring.at(-1)[0] || ring[0][1] !== ring.at(-1)[1]) return null;
    const projected = [project(ring[0])];
    if (!projected[0]) return null;
    for (let i = 1; i < ring.length; i++) {
      const [lng1, lat1] = ring[i - 1], [lng2, lat2] = ring[i];
      const dx = unit(lng2 - lng1), dy = lat2 - lat1;
      const pieces = Math.max(1, Math.ceil(Math.max(Math.abs(dx), Math.abs(dy)) / 0.005));
      // Registry claim geometries should not carry multi-degree edges. Refuse
      // these explicitly rather than freeze the renderer or misreport them.
      if (pieces > 512 || projected.length + pieces > 30000) return null;
      for (let k = 1; k <= pieces; k++) {
        const xy = project([lng1 + dx * k / pieces, lat1 + dy * k / pieces]);
        if (!xy) return null;
        projected.push(xy);
      }
    }
    let inRing = false;
    for (let i = 1; i < projected.length; i++) {
      const [x1, y1] = projected[i - 1], [x2, y2] = projected[i];
      const dx = x2 - x1, dy = y2 - y1;
      const lengthSq = dx ** 2 + dy ** 2;
      const t = lengthSq ? Math.max(0, Math.min(1, -(x1 * dx + y1 * dy) / lengthSq)) : 0;
      if ((x1 + dx * t) ** 2 + (y1 + dy * t) ** 2 <= threshold2) return { touches: true, inside: false };
      if ((y1 > 0) !== (y2 > 0) && x1 - y1 * dx / dy > 0) inRing = !inRing;
    }
    return { touches: false, inside: inRing };
  }
  function polygon(coords) {
    if (!Array.isArray(coords) || !coords.length) return null;
    const rings = coords.map(chain);
    if (rings.some((x) => !x)) return null;
    return rings.some((x) => x.touches) || (rings[0].inside && !rings.slice(1).some((x) => x.inside));
  }
  function geometry(g) {
    const c = g?.coordinates;
    if (g?.type === 'Point' && coordinate(c)) {
      const xy = project(c);
      return xy ? xy[0] ** 2 + xy[1] ** 2 <= threshold2 : null;
    }
    if (g?.type === 'Polygon') return polygon(c);
    if (g?.type === 'MultiPolygon' && Array.isArray(c) && c.length) {
      const hits = c.map(polygon);
      return hits.some((h) => h === null) ? null : hits.some(Boolean);
    }
    return null; // Claim services publish polygons; don't quietly ignore an unsupported geometry.
  }
  const features = [];
  const seen = new Set();
  let skipped = 0, truncated = false;
  for (const collection of collections) {
    if (collection?.type !== 'FeatureCollection' || !Array.isArray(collection.features)) throw new Error('The registry did not return claim geometry.');
    if (collection.crs) {
      const name = String(collection.crs?.properties?.name ?? '');
      if (!/(?:CRS84|EPSG(?::|::|\/0\/)4326)$/i.test(name)) throw new Error('The registry returned an unsupported claim coordinate system.');
    }
    truncated ||= Boolean(collection.meta?.truncated
      || (Number.isFinite(Number(collection.numberMatched)) && Number(collection.numberMatched) > collection.features.length));
    for (const f of collection.features) {
      const hit = geometry(f?.geometry);
      if (hit === null) { skipped++; continue; }
      if (!hit) continue;
      if (collections.length > 1) {
        const id = f.properties?.TENURE_NUMBER_ID ?? f.properties?.TAG_NUMBER ?? f.id ?? null;
        // A full feature may be returned by both wrapped windows. Preserve
        // genuinely different geometries even when a registry shares their ID.
        const key = JSON.stringify([id, f.geometry, id == null ? f.properties : null]);
        if (seen.has(key)) continue;
        seen.add(key);
      }
      features.push(f);
    }
  }
  return { features, truncated, skipped };
}

export function nearbyRadiusMessage(count, km, { truncated, skipped, origin }) {
  const where = origin === 'pin' ? 'the pin' : 'the visible layer’s bounds midpoint';
  const message = count ? `${count} claim${count === 1 ? '' : 's'} within ${km} km of ${where}.`
    : `No verified matches within ${km} km of ${where}.`;
  const incomplete = [truncated ? 'Registry search window was capped; try a smaller radius.' : '',
    skipped ? `${skipped} registry record${skipped === 1 ? '' : 's'} could not be checked for distance.` : ''].filter(Boolean);
  return incomplete.length ? `${message} Results are incomplete. ${incomplete.join(' ')}` : message;
}

export async function queryNearbyClaims(province, centerLat, centerLng, radiusKm, origin) {
  const boxes = nearbySearchBoxes(centerLat, centerLng, radiusKm);
  const candidates = await Promise.all(boxes.map(async (bbox) => {
    const bboxStr = bbox.join(',');
    // Production uses paginated proxies. Keep the local-dev BC fallback
    // and flag its 2,000-row safety cap as a possibly incomplete window.
    if (province === 'bc' && import.meta.env.DEV) {
      const wfsUrl = 'https://openmaps.gov.bc.ca/geo/pub/wfs'
        + '?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature&outputFormat=application/json'
        + '&typeNames=pub:WHSE_MINERAL_TENURE.MTA_ACQUIRED_TENURE_SVW&SRSNAME=EPSG:4326'
        + '&count=2000' + `&BBOX=${bboxStr},EPSG:4326`;
      try {
        const direct = await fetch(wfsUrl, { signal: AbortSignal.timeout(30000) });
        if (direct.ok) {
          const data = await direct.json();
          return { ...data, meta: { ...data.meta, truncated: data.meta?.truncated || (data.features?.length ?? 0) >= 2000 } };
        }
      } catch { /* Same paginated proxy fallback as before. */ }
    }
    const endpoint = province === 'bc' ? '/api/bc-claims' : '/api/claims';
    const params = new URLSearchParams({ bbox: bboxStr, ...(province !== 'bc' ? { province } : {}) });
    const response = await fetch(`${endpoint}?${params}`, { signal: AbortSignal.timeout(province === 'bc' ? 35000 : 45000) });
    if (!response.ok) {
      const error = await response.json().catch(() => null);
      throw new Error(error?.error || `Request failed: ${response.status}`);
    }
    return response.json();
  }));

  const { features, truncated, skipped } = filterNearbyRegistryClaims(candidates, centerLat, centerLng, radiusKm);
  return { features, candidates, countMessage: nearbyRadiusMessage(features.length, radiusKm, { truncated, skipped, origin }) };
}
