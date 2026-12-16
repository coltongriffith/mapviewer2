// Web 3D export, browser side: the DEM and the map's basemap, fetched as tiles (terrain.js's mosaic: <img> tiles, so
// the site's CSP needs no new hosts) and resampled into the package's frame.
import { lat2t, lon2t, mosaic, zoomFor } from '../three-d/terrain.js';
import { BASEMAPS } from '../utils/basemapConfig.js';

const DEM_URL = (z, x, y) => `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`;
export const TERRAIN_CREDIT = 'Terrain: AWS Terrain Tiles (Mapzen terrarium; SRTM, GMTED, USGS 3DEP, Copernicus and others)';
const strip = (html) => String(html || '').replace(/&copy;/g, '©').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').trim();

/** bb: { w, e, s, n }. → heightAt(lng, lat), metres above sea level, NaN outside or where no tile loaded. */
export async function loadHeights(bb) {
  const M = await mosaic(DEM_URL, bb, zoomFor(bb, 1024, 15)), E = new Float32Array(M.w * M.h);
  for (let i = 0; i < E.length; i++) E[i] = M.data[i * 4 + 3] < 255 ? NaN : M.data[i * 4] * 256 + M.data[i * 4 + 1] + M.data[i * 4 + 2] / 256 - 32768;
  const heightAt = (lng, lat) => {
    const px = (lon2t(lng, M.z) - M.x0) * 256 - 0.5, py = (lat2t(lat, M.z) - M.y0) * 256 - 0.5, i = Math.floor(px), j = Math.floor(py), a = px - i, b = py - j;
    if (i < 0 || j < 0 || i + 1 >= M.w || j + 1 >= M.h) return NaN;
    const k = j * M.w + i;
    return E[k] * (1 - a) * (1 - b) + E[k + 1] * a * (1 - b) + E[k + M.w] * (1 - a) * b + E[k + M.w + 1] * a * b;
  };
  return { heightAt, z: M.z, tiles: `${M.ok}/${M.total}` };
}

// (e, n) → [lng, lat] over the box from a (n+1)² lattice of exact transforms: sub-pixel over a project, and far
// cheaper than proj4 for 16 million texels.
function lattice(box, fn, n = 32) {
  const A = new Float64Array((n + 1) * (n + 1) * 2), w = box.x1 - box.x0, h = box.n1 - box.n0;
  for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) { const [a, b] = fn(box.x0 + w * i / n, box.n0 + h * j / n), k = (j * (n + 1) + i) * 2; A[k] = a; A[k + 1] = b; }
  return (x, y) => {
    const fi = Math.max(0, Math.min(n - 1e-9, (x - box.x0) / w * n)), fj = Math.max(0, Math.min(n - 1e-9, (y - box.n0) / h * n)), i = Math.floor(fi), j = Math.floor(fj), a = fi - i, b = fj - j, r = n + 1;
    const k00 = (j * r + i) * 2, k10 = k00 + 2, k01 = k00 + r * 2, k11 = k01 + 2;
    return [A[k00] * (1 - a) * (1 - b) + A[k10] * a * (1 - b) + A[k01] * (1 - a) * b + A[k11] * a * b, A[k00 + 1] * (1 - a) * (1 - b) + A[k10 + 1] * a * (1 - b) + A[k01 + 1] * (1 - a) * b + A[k11 + 1] * a * b];
  };
}

/**
 * The map's basemap draped on the terrain box: a canvas `px` wide on the long side, row 0 at the north edge (the
 * mesh's v = 0). frame: frame.js. Returns { canvas, credit, tiles }.
 */
export async function drapeTexture(basemapKey, box, frame, px, blankColor = '#f4f1ea') {
  const w0 = box.x1 - box.x0, h0 = box.n1 - box.n0, W = w0 >= h0 ? px : Math.round(px * w0 / h0), H = w0 >= h0 ? Math.round(px * h0 / w0) : px;
  const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
  const g = canvas.getContext('2d');
  const bm = BASEMAPS[basemapKey] || BASEMAPS.light;
  if (!bm.url) { g.fillStyle = blankColor || '#f4f1ea'; g.fillRect(0, 0, W, H); return { canvas, credit: null, tiles: 'none' }; }
  const ll = lattice(box, frame.lngLat);
  const corners = [[box.x0, box.n0], [box.x1, box.n0], [box.x1, box.n1], [box.x0, box.n1]].map(([e, n]) => frame.lngLat(e, n));
  const bb = { w: Math.min(...corners.map((c) => c[0])), e: Math.max(...corners.map((c) => c[0])), s: Math.min(...corners.map((c) => c[1])), n: Math.max(...corners.map((c) => c[1])) };
  const z = Math.min(zoomFor(bb, Math.round(px * 1.15), 19), bm.maxNativeZoom || 19);
  const url = (zz, x, y) => bm.url.replace('{z}', zz).replace('{x}', x).replace('{y}', y);
  const M = await mosaic(url, bb, z), src = M.data, out = g.createImageData(W, H), o = out.data, rw = M.w * 4;
  for (let py = 0; py < H; py++) for (let qx = 0; qx < W; qx++) {
    const [lng, lat] = ll(box.x0 + (qx + 0.5) / W * w0, box.n1 - (py + 0.5) / H * h0);
    const sx = (lon2t(lng, z) - M.x0) * 256 - 0.5, sy = (lat2t(lat, z) - M.y0) * 256 - 0.5;
    const i = Math.max(0, Math.min(M.w - 2, Math.floor(sx))), j = Math.max(0, Math.min(M.h - 2, Math.floor(sy))), a = Math.max(0, Math.min(1, sx - i)), b = Math.max(0, Math.min(1, sy - j));
    const k = j * rw + i * 4, t = (py * W + qx) * 4;
    for (let c = 0; c < 3; c++) o[t + c] = src[k + c] * (1 - a) * (1 - b) + src[k + 4 + c] * a * (1 - b) + src[k + rw + c] * (1 - a) * b + src[k + rw + 4 + c] * a * b;
    o[t + 3] = 255;
  }
  g.putImageData(out, 0, 0);
  return { canvas, credit: strip(bm.attribution), tiles: `${M.ok}/${M.total}` };
}

/** A copy of a canvas at a smaller size. */
export function downscale(canvas, px) {
  const k = px / Math.max(canvas.width, canvas.height), c = document.createElement('canvas');
  c.width = Math.round(canvas.width * k); c.height = Math.round(canvas.height * k);
  const g = c.getContext('2d'); g.imageSmoothingEnabled = true; g.imageSmoothingQuality = 'high'; g.drawImage(canvas, 0, 0, c.width, c.height);
  return c;
}

export const canvasBytes = (canvas, type, quality) => new Promise((resolve, reject) => canvas.toBlob((b) => (b && b.type === type ? b.arrayBuffer().then((a) => resolve(new Uint8Array(a)), reject) : reject(new Error(`This browser cannot write ${type}.`))), type, quality));
