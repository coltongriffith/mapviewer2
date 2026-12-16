// Web 3D export: the terrain surface as a regular grid in the local frame, the meshes made from it (one per level
// of detail), and draping lines onto a mesh so they lie on the triangles actually drawn (not floating over a ridge
// or buried in a valley on the coarser mobile mesh). Pure: the heights come from the DEM loader (tiles.js).
import { round } from './frame.js';

// Grid sizes for a triangle budget: 2·(nx-1)·(ny-1) ≈ tris, nx:ny = width:height.
export function gridSize(width, height, tris) {
  const cells = tris / 2, a = width / height;
  const ny = Math.max(2, Math.round(Math.sqrt(cells / a)) + 1), nx = Math.max(2, Math.round((ny - 1) * a) + 1);
  return { nx, ny };
}

/**
 * box: { x0, x1, n0, n1 } (east and north metres in the frame). heightAt(e, n) → elevation above the origin (NaN
 * where unknown). Returns the surface: its heights grid and a sampler that follows the mesh's own triangles.
 */
export function makeSurface(box, nx, ny, heightAt) {
  const H = new Float32Array(nx * ny), dx = (box.x1 - box.x0) / (nx - 1), dn = (box.n1 - box.n0) / (ny - 1);
  let sum = 0, cnt = 0;
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const h = heightAt(box.x0 + i * dx, box.n1 - j * dn); // row 0 is the north edge
    H[j * nx + i] = h; if (Number.isFinite(h)) { sum += h; cnt++; }
  }
  // Holes in the DEM (a tile that did not load) take the mean, so the mesh never spikes.
  const fill = cnt ? sum / cnt : 0; let gaps = 0;
  for (let k = 0; k < H.length; k++) if (!Number.isFinite(H[k])) { H[k] = fill; gaps++; }
  for (let k = 0; k < H.length; k++) H[k] = round(H[k], 2);
  return surfaceFrom(box, nx, ny, H, gaps);
}

export function surfaceFrom(box, nx, ny, H, gaps = 0) {
  const dx = (box.x1 - box.x0) / (nx - 1), dn = (box.n1 - box.n0) / (ny - 1);
  // Each cell is split along the same diagonal as the mesh (a→d), so the sample is the triangle's plane.
  const at = (e, n) => {
    const fi = Math.max(0, Math.min(nx - 1 - 1e-9, (e - box.x0) / dx)), fj = Math.max(0, Math.min(ny - 1 - 1e-9, (box.n1 - n) / dn));
    const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, v = fj - j;
    const a = H[j * nx + i], b = H[j * nx + i + 1], c = H[(j + 1) * nx + i], d = H[(j + 1) * nx + i + 1];
    return u >= v ? a + (d - b) * v + (b - a) * u : a + (d - c) * u + (c - a) * v;
  };
  // Down-sampled copy for a coarser level of detail (same box, corners kept).
  const resample = (mx, my) => {
    const G = new Float32Array(mx * my);
    for (let j = 0; j < my; j++) for (let i = 0; i < mx; i++) G[j * mx + i] = round(at(box.x0 + (box.x1 - box.x0) * i / (mx - 1), box.n1 - (box.n1 - box.n0) * j / (my - 1)), 2);
    return surfaceFrom(box, mx, my, G);
  };
  let min = Infinity, max = -Infinity; for (const h of H) { if (h < min) min = h; if (h > max) max = h; }
  return { box, nx, ny, H, at, resample, gaps, min, max, spacing: Math.max(dx, dn) };
}

/** The surface's mesh: positions (x east, y up, z south), uvs (0,0 top-left = north-west) and indices. */
export function surfaceMesh(s) {
  const { box, nx, ny, H } = s, positions = new Float32Array(nx * ny * 3), uvs = new Float32Array(nx * ny * 2);
  const indices = new Uint32Array((nx - 1) * (ny - 1) * 6);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const k = j * nx + i, e = box.x0 + (box.x1 - box.x0) * i / (nx - 1), n = box.n1 - (box.n1 - box.n0) * j / (ny - 1);
    positions[k * 3] = e; positions[k * 3 + 1] = H[k]; positions[k * 3 + 2] = -n;
    uvs[k * 2] = i / (nx - 1); uvs[k * 2 + 1] = j / (ny - 1);
  }
  let t = 0;
  for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
    const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
    // Counter-clockwise seen from above (+Y), split along a–d as surface.at assumes.
    indices[t++] = a; indices[t++] = c; indices[t++] = d;
    indices[t++] = a; indices[t++] = d; indices[t++] = b;
  }
  let minY = Infinity, maxY = -Infinity; for (let k = 1; k < positions.length; k += 3) { minY = Math.min(minY, positions[k]); maxY = Math.max(maxY, positions[k]); }
  return { positions, uvs, indices, count: nx * ny, min: [box.x0, minY, -box.n1], max: [box.x1, maxY, -box.n0] };
}

/**
 * A line in [east, north] densified to the surface's grid spacing (so it bends with every triangle it crosses),
 * as [x, y, z] on the surface, plus the coarser surfaces' heights at the same points (y per level of detail).
 */
export function drape(points, surfaces, step) {
  const out = [], b = surfaces[0].box;
  // Only the part over the terrain is densified: a claim running kilometres past a tight view would otherwise
  // carry a point every metre where there is no ground to follow.
  const over = (e, n) => e >= b.x0 && e <= b.x1 && n >= b.n0 && n <= b.n1;
  for (let k = 0; k < points.length; k++) {
    const [e0, n0] = points[k]; out.push([e0, n0]);
    if (k === points.length - 1) break;
    const [e1, n1] = points[k + 1], len = Math.hypot(e1 - e0, n1 - n0);
    const cross = over(e0, n0) || over(e1, n1) || segmentHitsBox(e0, n0, e1, n1, b);
    const m = cross ? Math.ceil(len / step) : 1;
    for (let s = 1; s < m; s++) out.push([e0 + (e1 - e0) * s / m, n0 + (n1 - n0) * s / m]);
  }
  return {
    p: out.map(([e, n]) => [round(e), round(surfaces[0].at(e, n)), round(-n)]),
    y: surfaces.slice(1).map((s) => out.map(([e, n]) => round(s.at(e, n)))),
  };
}

// Whether a segment crosses the box (Liang–Barsky).
function segmentHitsBox(x0, y0, x1, y1, b) {
  let t0 = 0, t1 = 1; const dx = x1 - x0, dy = y1 - y0;
  for (const [p, q] of [[-dx, x0 - b.x0], [dx, b.x1 - x0], [-dy, y0 - b.n0], [dy, b.n1 - y0]]) {
    if (p === 0) { if (q < 0) return false; continue; }
    const r = q / p; if (p < 0) { if (r > t1) return false; if (r > t0) t0 = r; } else { if (r < t0) return false; if (r < t1) t1 = r; }
  }
  return true;
}

/**
 * A line in [east, north] cut to the box: the runs that lie over the terrain, each an open polyline (a ring wholly
 * inside comes back as itself). Nothing is drawn where there is no ground under it.
 */
export function clipToBox(points, b) {
  const inside = ([e, n]) => e >= b.x0 && e <= b.x1 && n >= b.n0 && n <= b.n1;
  if (points.every(inside)) return [points];
  const runs = []; let cur = null;
  for (let k = 0; k < points.length - 1; k++) {
    const [x0, y0] = points[k], [x1, y1] = points[k + 1], dx = x1 - x0, dy = y1 - y0;
    let t0 = 0, t1 = 1, out = false;
    for (const [p, q] of [[-dx, x0 - b.x0], [dx, b.x1 - x0], [-dy, y0 - b.n0], [dy, b.n1 - y0]]) {
      if (p === 0) { if (q < 0) { out = true; break; } continue; }
      const r = q / p; if (p < 0) { if (r > t1) { out = true; break; } if (r > t0) t0 = r; } else { if (r < t0) { out = true; break; } if (r < t1) t1 = r; }
    }
    if (out || t0 > t1) { if (cur) { runs.push(cur); cur = null; } continue; }
    const a = [x0 + dx * t0, y0 + dy * t0], c = [x0 + dx * t1, y0 + dy * t1];
    if (!cur) cur = [a];
    cur.push(c);
    if (t1 < 1) { runs.push(cur); cur = null; }
  }
  if (cur) runs.push(cur);
  // A ring that left and came back: join the last run to the first when they meet at the ring's start.
  if (runs.length > 1) { const f = runs[0], l = runs[runs.length - 1]; if (f[0][0] === l[l.length - 1][0] && f[0][1] === l[l.length - 1][1]) { runs[0] = [...l, ...f.slice(1)]; runs.pop(); } }
  return runs.filter((r) => r.length > 1);
}
