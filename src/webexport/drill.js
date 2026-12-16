// Web 3D export: drill holes in the local frame. A collar sits on the terrain (the map stores no collar elevation)
// unless the layer gave one. The trace is the hole's desurveyed path:
// - a drill plan hole stores its minimum-curvature plan path ([lng, lat, depth] every 5 m, from the collar and
//   survey tables) but not its vertical; each step drops by sqrt(Δdepth² − Δhorizontal²), which is exact for a
//   hole that only goes down (every hole the plan reads: dips are positive down there);
// - a hole with azimuth and dip only is a straight line to its length (the same minimum curvature with one station).
import { desurveyPath } from '../../shared/desurvey.js';
import { round } from './frame.js';

const STEP = 5;

/** h: a hole from collect.js. frame: frame.js. groundY(x, z): terrain height in the frame at a scene point. */
export function holeTrace(h, frame, groundY) {
  const [cx, , cz] = frame.toLocal(h.lng, h.lat);
  const cy = h.elevation != null ? h.elevation - frame.origin.elevation : groundY(cx, cz);
  const collar = [round(cx), round(cy), round(cz)], notes = [];
  let trace = null, method = null;
  if (Array.isArray(h.path) && h.path.length >= 2) {
    trace = [[...collar, 0]];
    let y = cy, [pe, pn] = frame.en(h.path[0][0], h.path[0][1]), pd = h.path[0][2] || 0;
    // The collar's own position is the hole's (path[0] is the collar).
    const [ox, oz] = [cx - pe, cz + pn];
    for (let k = 1; k < h.path.length; k++) {
      const [lng, lat, d] = h.path[k], [e, n] = frame.en(lng, lat), dd = d - pd, dh = Math.hypot(e - pe, n - pn);
      y -= Math.sqrt(Math.max(0, dd * dd - dh * dh));
      trace.push([round(e + ox), round(y), round(-n + oz), round(d)]);
      pe = e; pn = n; pd = d;
    }
    method = h.desurveyed ? 'minimum_curvature' : 'straight';
  } else if (Number.isFinite(h.length_m) && h.length_m > 0 && Number.isFinite(h.dip)) {
    // Positive or negative, a collar file's dip is read as down (the drill plan's rule).
    const dip = -Math.abs(h.dip), az = Number.isFinite(h.az) ? h.az : 0;
    if (!Number.isFinite(h.az) && Math.abs(h.dip) < 89.9) notes.push('no azimuth: drawn due north');
    const offs = desurveyPath([{ d: 0, az, dip }], h.length_m, h.length_m);
    trace = offs.map((o) => [round(cx + o.x), round(cy + o.z), round(cz - o.y), round(o.d)]);
    method = 'straight';
  }
  const final = trace ? trace[trace.length - 1] : null;
  return {
    collar, collar_source: h.elevation != null ? 'map' : 'terrain', trace, trace_method: method,
    depth_m: final ? final[3] : null, notes,
  };
}

/** The point at depth d (metres down the hole) on a trace, [x, y, z]. */
export function pointAtDepth(trace, d) {
  if (!trace?.length) return null;
  if (d <= trace[0][3]) return trace[0].slice(0, 3);
  for (let k = 1; k < trace.length; k++) {
    const a = trace[k - 1], b = trace[k];
    if (d <= b[3]) { const f = (d - a[3]) / ((b[3] - a[3]) || 1); return [0, 1, 2].map((i) => round(a[i] + (b[i] - a[i]) * f)); }
  }
  return trace[trace.length - 1].slice(0, 3);
}

export { STEP as TRACE_STEP_M };
