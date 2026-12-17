// Investor figure layout for the QGIS plugin: one SVG document, rasterised to
// PNG and converted to vector PDF by raster.js. Pure functions of the request
// plus a text measurer, so the layout is testable without fonts or binaries.
//
// The figure is drawn in Web Mercator (north up). The plugin's backdrop image
// is rendered in the same projection and placed by its own bounding box.
import regions from './regions.data.js';

export const LAYOUTS = Object.freeze({
  // unit = 1/100 in; PDF scale 0.72 gives 792 x 612 pt (US Letter).
  letter_landscape: { width: 1100, height: 850, aspect: 1.525, pdfScale: 0.72, label: 'US Letter landscape' },
  // unit = 1/96 in; PDF scale 0.75 gives 842 x 595 pt (A4).
  a4_landscape: { width: 1123, height: 794, aspect: 1.685, pdfScale: 0.75, label: 'A4 landscape' },
  slide_16_9: { width: 1280, height: 720, aspect: 2.22, pdfScale: 0.75, label: '16:9 slide' },
});

const MARGIN = 34;
const HEADER = 58;
const FOOTER_GAP = 9;
// Two lines fit the reserved footer; a third sits in the bottom margin and is
// only used when a registry's required credit, link and notice need the room.
const FOOTER_MAX_LINES = 3;

const INK = '#142126';
const MUTED = '#55626A';
const ACCENT = '#C65322';
const SUBJECT = { fill: '#C65322', line: '#5E2308' };
const EXPIRY = '#D22B2B';
const NEIGHBOUR_PALETTE = ['#4F86B5', '#6FA05B', '#A67DB8', '#CFA23C', '#4FA69D', '#C4806F'];
const OTHER_HOLDER = { fill: '#98A1A6', line: '#5F6A70' };
const R = 6378137;

// Relative luminance (WCAG) of a #rrggbb colour.
function luminance(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const v = parseInt(hex.slice(i, i + 2), 16) / 255;
    return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export const mercX = (lng) => R * lng * Math.PI / 180;
export const mercY = (lat) => R * Math.log(Math.tan(Math.PI / 4 + Math.max(-85, Math.min(85, lat)) * Math.PI / 360));
const invMercX = (x) => x / R * 180 / Math.PI;
const invMercY = (y) => (2 * Math.atan(Math.exp(y / R)) - Math.PI / 2) * 180 / Math.PI;

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const n1 = (value) => (Math.round(value * 10) / 10).toString();
const colour = (value, fallback) => (/^#[0-9a-f]{6}$/i.test(String(value || '')) ? String(value) : fallback);

function mix(hex, other, t) {
  const a = hex.match(/\w\w/g).map((h) => parseInt(h, 16));
  const b = other.match(/\w\w/g).map((h) => parseInt(h, 16));
  return `#${a.map((v, i) => Math.round(v + (b[i] - v) * t).toString(16).padStart(2, '0')).join('')}`;
}

/** Expand a WGS84 extent to the layout's frame aspect, in Web Mercator. */
export function frameExtent(extent, aspect) {
  let [x0, y0, x1, y1] = [mercX(extent[0]), mercY(extent[1]), mercX(extent[2]), mercY(extent[3])];
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let w = Math.max(x1 - x0, 1), h = Math.max(y1 - y0, 1);
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  x0 = cx - w / 2; x1 = cx + w / 2; y0 = cy - h / 2; y1 = cy + h / 2;
  return [x0, y0, x1, y1];
}

// Registry names arrive in capitals. Sentence-style capitals read better on a
// figure; short all-consonant tokens and known forms keep their case.
const SUFFIX = { LTD: 'Ltd.', LIMITED: 'Limited', INC: 'Inc.', CORP: 'Corp.', CO: 'Co.', LTEE: 'Ltée' };
const SMALL_WORDS = new Set(['AND', 'THE', 'OF', 'DE', 'DU', 'LA', 'LE', 'LES', 'DES', 'ET']);
const COMMON_SHORT = new Set(['GOLD', 'ORE', 'RED', 'BIG', 'NEW', 'OLD', 'SUN', 'SKY', 'ICE', 'BAY', 'RIO', 'MT', 'ST']);
export function prettyHolder(name) {
  const text = String(name || '').trim();
  if (!text || text !== text.toUpperCase()) return text;
  return text.split(/(\s+|-)/).map((word, index) => {
    if (!/[A-Z]/.test(word)) return word;
    const bare = word.replace(/[^A-Z0-9]/g, '');
    if (SUFFIX[bare]) return SUFFIX[bare] + (/,$/.test(word) ? ',' : '');
    if (SMALL_WORDS.has(bare)) return index === 0 ? word.charAt(0) + word.slice(1).toLowerCase() : word.toLowerCase();
    // Short tokens are usually initialisms (IDM, LCT, J2); longer ones are words.
    if (/\d/.test(word) || (bare.length <= 3 && !COMMON_SHORT.has(bare))) return word;
    return word.replace(/[A-Z]+/g, (run) => run.charAt(0) + run.slice(1).toLowerCase());
  }).join('');
}

function ringArea(ring) {
  let a = 0;
  for (let i = 0; i < ring.length - 1; i += 1) a += ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
  return a / 2;
}

function ringCentroid(ring) {
  let a = 0, cx = 0, cy = 0;
  for (let i = 0; i < ring.length - 1; i += 1) {
    const cross = ring[i][0] * ring[i + 1][1] - ring[i + 1][0] * ring[i][1];
    a += cross; cx += (ring[i][0] + ring[i + 1][0]) * cross; cy += (ring[i][1] + ring[i + 1][1]) * cross;
  }
  if (Math.abs(a) < 1e-9) return ring[0];
  return [cx / (3 * a), cy / (3 * a)];
}

function pointInRing(point, ring) {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i, i += 1) {
    const [xi, yi] = ring[i], [xj, yj] = ring[j];
    if ((yi > point[1]) !== (yj > point[1]) && point[0] < (xj - xi) * (point[1] - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

const overlap = (a, b) => Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x)) * Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));

function wrapText(text, maxWidth, measure, size, weight, maxLines) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && measure(next, size, weight) > maxWidth) { lines.push(line); line = word; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    const kept = lines.slice(0, maxLines);
    let last = kept[maxLines - 1];
    while (last.length > 1 && measure(`${last}…`, size, weight) > maxWidth) last = last.slice(0, -1);
    kept[maxLines - 1] = `${last.replace(/[\s,.;]+$/, '')}…`;
    return kept;
  }
  return lines;
}

function fitText(text, maxWidth, measure, size, weight) {
  let out = String(text);
  if (measure(out, size, weight) <= maxWidth) return out;
  while (out.length > 1 && measure(`${out}…`, size, weight) > maxWidth) out = out.slice(0, -1);
  return `${out.trimEnd()}…`;
}

function niceStep(span, target, steps) {
  const ideal = span / target;
  return steps.reduce((best, step) => (Math.abs(step - ideal) < Math.abs(best - ideal) ? step : best), steps[0]);
}

function dms(value, positive, negative) {
  const abs = Math.abs(value);
  let deg = Math.floor(abs + 1e-9);
  let min = Math.round((abs - deg) * 60);
  if (min === 60) { deg += 1; min = 0; }
  return `${deg}°${String(min).padStart(2, '0')}′${value < 0 ? negative : positive}`;
}

/** Layer features projected to frame pixels, grouped for drawing. */
function projectLayers(layers, project, frame) {
  const out = [];
  for (const layer of layers) {
    const shapes = [];
    for (const feature of layer.features?.features || []) {
      const g = feature?.geometry;
      if (!g) continue;
      const props = feature.properties || {};
      const push = (type, coords) => {
        if (type === 'Polygon') {
          const rings = coords.map((ring) => ring.map(project)).filter((ring) => ring.length >= 4);
          if (!rings.length) return;
          let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
          for (const [x, y] of rings[0]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
          if (x1 < frame.x || x0 > frame.x + frame.w || y1 < frame.y || y0 > frame.y + frame.h) return;
          shapes.push({ kind: 'polygon', rings, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, area: Math.abs(ringArea(rings[0])), props });
        } else if (type === 'LineString') {
          const line = coords.map(project);
          if (line.length >= 2) shapes.push({ kind: 'line', line, props });
        } else if (type === 'Point') {
          const [x, y] = project(coords);
          if (x >= frame.x && x <= frame.x + frame.w && y >= frame.y && y <= frame.y + frame.h) shapes.push({ kind: 'point', x, y, props });
        }
      };
      if (g.type.startsWith('Multi')) (g.coordinates || []).forEach((part) => push(g.type.slice(5), part));
      else push(g.type, g.coordinates);
    }
    out.push({ ...layer, shapes });
  }
  return out;
}

function ringPath(rings) {
  return rings.map((ring) => `M${ring.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}Z`).join('');
}

// Claims of one holder that touch (within a few pixels) form one block: it is
// outlined once and labelled once.
function clusterBlocks(shapes, gap = 5) {
  const parent = shapes.map((_, i) => i);
  const find = (i) => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
  const order = shapes.map((_, i) => i).sort((a, b) => shapes[a].box.x - shapes[b].box.x);
  for (let a = 0; a < order.length; a += 1) {
    const A = shapes[order[a]].box;
    for (let b = a + 1; b < order.length; b += 1) {
      const B = shapes[order[b]].box;
      if (B.x > A.x + A.w + gap) break;
      if (B.y <= A.y + A.h + gap && A.y <= B.y + B.h + gap) parent[find(order[a])] = find(order[b]);
    }
  }
  const blocks = new Map();
  shapes.forEach((shape, i) => {
    const root = find(i);
    if (!blocks.has(root)) blocks.set(root, []);
    blocks.get(root).push(shape);
  });
  return [...blocks.values()].map((members) => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity, area = 0, cx = 0, cy = 0;
    for (const m of members) {
      x0 = Math.min(x0, m.box.x); y0 = Math.min(y0, m.box.y); x1 = Math.max(x1, m.box.x + m.box.w); y1 = Math.max(y1, m.box.y + m.box.h);
      const c = ringCentroid(m.rings[0]);
      area += m.area; cx += c[0] * m.area; cy += c[1] * m.area;
    }
    let anchor = area > 0 ? [cx / area, cy / area] : [(x0 + x1) / 2, (y0 + y1) / 2];
    if (!members.some((m) => pointInRing(anchor, m.rings[0]))) {
      const nearest = members.reduce((best, m) => {
        const c = ringCentroid(m.rings[0]);
        const d = (c[0] - anchor[0]) ** 2 + (c[1] - anchor[1]) ** 2;
        return !best || d < best.d ? { d, c } : best;
      }, null);
      anchor = nearest.c;
    }
    return { members, box: { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }, area, anchor };
  });
}

function locatorInset(box, centreLngLat, provinceId, dot = ACCENT) {
  const [lng, lat] = centreLngLat;
  const home = regions.find((r) => r.id === provinceId)
    || regions.find((r) => lng >= r.bbox[0] && lng <= r.bbox[2] && lat >= r.bbox[1] && lat <= r.bbox[3]);
  if (!home) return '';
  const pad = 2.5;
  let [x0, y0, x1, y1] = [mercX(home.bbox[0] - pad), mercY(Math.max(home.bbox[1] - pad, 20)), mercX(home.bbox[2] + pad), mercY(Math.min(home.bbox[3] + pad, 80))];
  const inner = { x: box.x + 4, y: box.y + 4, w: box.w - 8, h: box.h - 8 };
  const aspect = inner.w / inner.h;
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  let w = x1 - x0, h = y1 - y0;
  if (w / h < aspect) w = h * aspect; else h = w / aspect;
  x0 = cx - w / 2; x1 = cx + w / 2; y0 = cy - h / 2; y1 = cy + h / 2;
  const px = ([lo, la]) => [inner.x + (mercX(lo) - x0) / w * inner.w, inner.y + (y1 - mercY(la)) / h * inner.h];
  const view = [invMercX(x0), invMercY(y0), invMercX(x1), invMercY(y1)];
  const id = `inset-${Math.round(box.x)}-${Math.round(box.y)}`;
  let paths = '';
  for (const region of regions) {
    if (region.bbox[2] < view[0] || region.bbox[0] > view[2] || region.bbox[3] < view[1] || region.bbox[1] > view[3]) continue;
    const d = region.rings.map((ring) => `M${ring.map((p) => { const [x, y] = px(p); return `${n1(x)} ${n1(y)}`; }).join('L')}Z`).join('');
    paths += `<path d="${d}" fill="${region.id === home.id ? '#DAD5C6' : '#EEEBE3'}" stroke="#A8A294" stroke-width="0.5"/>`;
  }
  const [mx, my] = px([lng, lat]);
  return `<g><rect x="${n1(box.x)}" y="${n1(box.y)}" width="${n1(box.w)}" height="${n1(box.h)}" fill="#FFFFFF" stroke="${INK}" stroke-width="0.8"/>`
    + `<clipPath id="${id}"><rect x="${n1(inner.x)}" y="${n1(inner.y)}" width="${n1(inner.w)}" height="${n1(inner.h)}"/></clipPath>`
    + `<g clip-path="url(#${id})"><rect x="${n1(inner.x)}" y="${n1(inner.y)}" width="${n1(inner.w)}" height="${n1(inner.h)}" fill="#DCE8EE"/>${paths}</g>`
    + `<circle cx="${n1(mx)}" cy="${n1(my)}" r="5.2" fill="#FFFFFF"/><circle cx="${n1(mx)}" cy="${n1(my)}" r="3.4" fill="${dot}" stroke="${INK}" stroke-width="0.8"/>`
    + `<rect x="${n1(inner.x)}" y="${n1(inner.y + inner.h - 13)}" width="${n1(inner.w)}" height="13" fill="#FFFFFF" fill-opacity="0.9"/>`
    + `<text x="${n1(inner.x + 4)}" y="${n1(inner.y + inner.h - 3.6)}" font-family="Inter" font-size="7.5" font-weight="700" fill="${INK}" letter-spacing="0.4">${esc(home.name.toUpperCase())}</text></g>`;
}

const PROVINCE_REGION = { BC: 'CA-BC', ON: 'CA-ON', QC: 'CA-QC', SK: 'CA-SK', YT: 'CA-YT' };

/**
 * @param {object} request validated export request (see export.js)
 * @param {object} options { footer: boolean, measure(text,size,weight), date: Date,
 *   brand?: { primary?, accent?, logo?: { href, w, h } } } brand is Pro-only; absent means the stock look

 * @returns {{ svg: string, width: number, height: number, layout: object, stats: object }}
 */
export function renderFigureSvg(request, { footer = true, measure, date = new Date(), brand = null } = {}) {
  // Brand colours: the header bar takes primary (else accent). Claims take
  // accent (else primary), unless it is so light they would vanish on paper
  // or imagery, in which case the stock claim colours stay.
  const usable = (c) => (c && luminance(c) <= 0.8 ? c : null);
  const barColour = usable(brand?.primary) || usable(brand?.accent) || ACCENT;
  const claimFill = usable(brand?.accent || brand?.primary);
  const subjectStyle = claimFill ? { fill: claimFill, line: mix(claimFill, '#000000', 0.55) } : SUBJECT;
  const subjectLabel = claimFill ? mix(claimFill, '#000000', 0.8) : '#1B1208';
  const logo = /^data:image\/png;base64,[A-Za-z0-9+/=]+$/.test(brand?.logo?.href || '') && brand.logo.w > 0 && brand.logo.h > 0 ? brand.logo : null;
  const layout = LAYOUTS[request.layout] || LAYOUTS.letter_landscape;
  const { width: W, height: H } = layout;
  const frameW = W - 2 * MARGIN;
  const frameH = frameW / layout.aspect;
  // Footer needs about 34 units; any slack is split above and below.
  const TOP = MARGIN + Math.max(0, (H - 2 * MARGIN - HEADER - frameH - 34) / 2);
  const frame = { x: MARGIN, y: TOP + HEADER, w: frameW, h: frameH };
  const [mx0, my0, mx1, my1] = frameExtent(request.extent, layout.aspect);
  const project = ([lng, lat]) => [frame.x + (mercX(lng) - mx0) / (mx1 - mx0) * frame.w, frame.y + (my1 - mercY(lat)) / (my1 - my0) * frame.h];
  const view = [invMercX(mx0), invMercY(my0), invMercX(mx1), invMercY(my1)];
  const centreLat = (view[1] + view[3]) / 2;
  const hasBackdrop = Boolean(request.backdrop?.image);
  const halo = hasBackdrop ? 3.2 : 2.6;

  const layers = projectLayers(request.layers || [], project, frame);
  const defs = [`<clipPath id="frame"><rect x="${n1(frame.x)}" y="${n1(frame.y)}" width="${n1(frame.w)}" height="${n1(frame.h)}"/></clipPath>`];
  const map = [];
  const legend = [];

  // ── Backdrop or paper ────────────────────────────────────────────────────
  map.push(`<rect x="${n1(frame.x)}" y="${n1(frame.y)}" width="${n1(frame.w)}" height="${n1(frame.h)}" fill="${hasBackdrop ? '#E8E8E4' : '#F5F3EC'}"/>`);
  if (hasBackdrop) {
    const [bx0, by0, bx1, by1] = request.backdrop.bbox_3857;
    const ix = frame.x + (bx0 - mx0) / (mx1 - mx0) * frame.w;
    const iy = frame.y + (my1 - by1) / (my1 - my0) * frame.h;
    const iw = (bx1 - bx0) / (mx1 - mx0) * frame.w;
    const ih = (by1 - by0) / (my1 - my0) * frame.h;
    map.push(`<image x="${n1(ix)}" y="${n1(iy)}" width="${n1(iw)}" height="${n1(ih)}" preserveAspectRatio="none" href="data:${request.backdrop.mime};base64,${request.backdrop.image}"/>`);
  }

  // ── Graticule ────────────────────────────────────────────────────────────
  const degSteps = [1 / 120, 1 / 60, 1 / 30, 1 / 12, 1 / 6, 0.25, 0.5, 1, 2, 5, 10];
  const lngStep = niceStep(view[2] - view[0], 5, degSteps);
  const latStep = niceStep(view[3] - view[1], 4, degSteps);
  const gridStroke = hasBackdrop ? 'stroke="#FFFFFF" stroke-opacity="0.35"' : 'stroke="#142126" stroke-opacity="0.09"';
  const gridLabels = [];
  for (let lng = Math.ceil(view[0] / lngStep) * lngStep; lng < view[2]; lng += lngStep) {
    const [x] = project([lng, centreLat]);
    if (x < frame.x + 30 || x > frame.x + frame.w - 30) continue;
    map.push(`<line x1="${n1(x)}" y1="${n1(frame.y)}" x2="${n1(x)}" y2="${n1(frame.y + frame.h)}" ${gridStroke} stroke-width="0.6"/>`);
    gridLabels.push({ x, y: frame.y + 10.5, anchor: 'middle', text: dms(lng, 'E', 'W') });
  }
  for (let lat = Math.ceil(view[1] / latStep) * latStep; lat < view[3]; lat += latStep) {
    const [, y] = project([view[0], lat]);
    if (y < frame.y + 22 || y > frame.y + frame.h - 14) continue;
    map.push(`<line x1="${n1(frame.x)}" y1="${n1(y)}" x2="${n1(frame.x + frame.w)}" y2="${n1(y)}" ${gridStroke} stroke-width="0.6"/>`);
    gridLabels.push({ x: frame.x + 5, y: y - 3, anchor: 'start', text: dms(lat, 'N', 'S') });
  }

  // ── Classify claim holders ───────────────────────────────────────────────
  const subjectShapes = [];
  const neighbourShapes = [];
  const others = [];
  for (const layer of layers) {
    if (layer.role === 'subject') subjectShapes.push(...layer.shapes.filter((s) => s.kind === 'polygon'));
    else if (layer.role === 'neighbour') neighbourShapes.push(...layer.shapes.filter((s) => s.kind === 'polygon'));
    else others.push(layer);
  }
  const holderOf = (shape) => String(shape.props.holder || '').trim() || 'Unnamed holder';
  const byHolder = new Map();
  for (const shape of neighbourShapes) {
    const key = holderOf(shape);
    if (!byHolder.has(key)) byHolder.set(key, { holder: key, shapes: [], area: 0 });
    const entry = byHolder.get(key);
    entry.shapes.push(shape); entry.area += shape.area;
  }
  const rankedHolders = [...byHolder.values()].sort((a, b) => b.area - a.area);
  rankedHolders.forEach((entry, index) => {
    entry.style = index < NEIGHBOUR_PALETTE.length
      ? { fill: NEIGHBOUR_PALETTE[index], line: mix(NEIGHBOUR_PALETTE[index], '#000000', 0.45), named: true }
      : { ...OTHER_HOLDER, named: false };
  });

  const blockGroup = (blocks, style, opacity) => {
    const d = blocks.map((block) => block.members.map((m) => ringPath(m.rings)).join('')).join('');
    if (!d) return '';
    // Inside the group everything is opaque: the fill hides the inner half of
    // the heavy outline, leaving one clean edge around each block and faint
    // cell lines inside it. Opacity is applied to the composite.
    return `<g opacity="${opacity}"><path d="${d}" fill="none" stroke="${style.line}" stroke-width="2.6" stroke-linejoin="round"/>`
      + `<path d="${d}" fill="${style.fill}" fill-rule="evenodd" stroke="${mix(style.fill, style.line, 0.35)}" stroke-width="0.45" stroke-linejoin="round"/></g>`;
  };

  // ── Other polygon layers sit under the claims ────────────────────────────
  for (const layer of others) {
    const polygons = layer.shapes.filter((s) => s.kind === 'polygon');
    if (!polygons.length) continue;
    const fill = colour(layer.style?.fill, '#7C8A90');
    const stroke = colour(layer.style?.stroke, mix(fill, '#000000', 0.4));
    const fillOpacity = Math.min(1, Math.max(0, Number(layer.style?.fill_opacity ?? 0.3)));
    const strokeWidth = Math.min(4, Math.max(0.3, Number(layer.style?.stroke_width ?? 0.8)));
    map.push(`<path d="${polygons.map((p) => ringPath(p.rings)).join('')}" fill="${fill}" fill-opacity="${fillOpacity}" fill-rule="evenodd" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linejoin="round"/>`);
    legend.push({ kind: 'polygon', label: layer.name, fill, fillOpacity, stroke });
  }

  // ── Neighbours, then subject ─────────────────────────────────────────────
  const labelCandidates = [];
  const neighbourOpacity = hasBackdrop ? 0.62 : 0.6;
  const unnamed = rankedHolders.filter((entry) => !entry.style.named);
  for (const entry of [...unnamed, ...rankedHolders.filter((e) => e.style.named).reverse()]) {
    const blocks = clusterBlocks(entry.shapes);
    map.push(blockGroup(blocks, entry.style, neighbourOpacity));
    blocks.sort((a, b) => b.area - a.area).slice(0, 1).forEach((block) => {
      labelCandidates.push({ block, text: prettyHolder(entry.holder), role: 'neighbour', priority: block.area });
    });
  }
  for (const entry of rankedHolders.filter((e) => e.style.named)) {
    legend.push({ kind: 'polygon', label: prettyHolder(entry.holder), fill: entry.style.fill, fillOpacity: neighbourOpacity, stroke: entry.style.line });
  }
  if (unnamed.length) legend.push({ kind: 'polygon', label: 'Other claim holders', fill: OTHER_HOLDER.fill, fillOpacity: neighbourOpacity, stroke: OTHER_HOLDER.line });

  const subjectHolders = [...new Set(subjectShapes.map(holderOf))];
  const subjectBlocks = [];
  for (const holder of subjectHolders) {
    const blocks = clusterBlocks(subjectShapes.filter((s) => holderOf(s) === holder));
    subjectBlocks.push(...blocks);
    blocks.sort((a, b) => b.area - a.area).slice(0, 3).forEach((block) => {
      labelCandidates.push({ block, text: prettyHolder(holder), role: 'subject', priority: 1e12 + block.area });
    });
  }
  if (subjectBlocks.length) {
    map.push(blockGroup(subjectBlocks, subjectStyle, hasBackdrop ? 0.74 : 0.82));
    legend.unshift({
      kind: 'polygon',
      label: subjectHolders.length === 1 ? `${prettyHolder(subjectHolders[0])} claims` : 'Subject claims',
      fill: subjectStyle.fill, fillOpacity: 0.85, stroke: subjectStyle.line,
    });
  }
  const expiring = subjectShapes.filter((s) => s.props.expiry_flag === true);
  if (expiring.length) {
    map.push(`<path d="${expiring.map((s) => ringPath(s.rings)).join('')}" fill="${EXPIRY}" fill-opacity="0.22" fill-rule="evenodd" stroke="${EXPIRY}" stroke-width="1.5" stroke-dasharray="4.5 2.5" stroke-linejoin="round"/>`);
    legend.splice(1, 0, { kind: 'expiry', label: expiring.some((s) => Number(s.props.days_to_expiry) < 0) ? 'Good-to date passed or within 12 months' : 'Good-to date within 12 months' });
  }

  // ── Lines and points from other layers ───────────────────────────────────
  for (const layer of others) {
    const lines = layer.shapes.filter((s) => s.kind === 'line');
    const points = layer.shapes.filter((s) => s.kind === 'point');
    const stroke = colour(layer.style?.stroke, colour(layer.style?.fill, '#2F3B40'));
    if (lines.length) {
      const strokeWidth = Math.min(4, Math.max(0.5, Number(layer.style?.stroke_width ?? 1.2)));
      const d = lines.map((l) => `M${l.line.map(([x, y]) => `${n1(x)} ${n1(y)}`).join('L')}`).join('');
      map.push(`<path d="${d}" fill="none" stroke="#FFFFFF" stroke-opacity="0.7" stroke-width="${strokeWidth + 1.6}" stroke-linecap="round" stroke-linejoin="round"/>`);
      map.push(`<path d="${d}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round"/>`);
      legend.push({ kind: 'line', label: layer.name, stroke });
    }
    if (points.length) {
      const fill = colour(layer.style?.fill, '#1F6FB2');
      map.push(points.map((p) => `<circle cx="${n1(p.x)}" cy="${n1(p.y)}" r="3.4" fill="${fill}" stroke="#FFFFFF" stroke-width="1.1"/>`).join(''));
      legend.push({ kind: 'point', label: layer.name, fill });
      if (layer.label_field) {
        points.slice(0, 60).forEach((p) => {
          const text = p.props[layer.label_field];
          if (text != null && String(text).trim()) labelCandidates.push({ point: p, text: String(text).trim().slice(0, 40), role: 'point', priority: 1 });
        });
      }
    }
  }

  // ── Furniture: legend, locator, scale bar + north arrow ──────────────────
  const INSET = 12;
  const legendRows = legend.slice(0, 12);
  const legendText = 9.6;
  const legendInnerW = Math.min(250, Math.max(110, ...legendRows.map((row) => measure(row.label, legendText, 400)))) ;
  legendRows.forEach((row) => { row.text = fitText(row.label, legendInnerW, measure, legendText, 400); });
  const legendBox = { w: legendInnerW + 16 + 8 + 22, h: legendRows.length * 17 + 30 };
  const insetBox = { w: 132, h: 104 };
  const mPerPx = (mx1 - mx0) / frame.w * Math.cos(centreLat * Math.PI / 180);
  const barMetres = niceStep(frame.w * 0.17 * mPerPx, 1, [50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000, 50000, 100000, 200000, 500000, 1000000]);
  const barPx = barMetres / mPerPx;
  const scaleBox = { w: Math.max(barPx + 62, 120), h: 62 };

  const cornerRect = (corner, size) => ({
    x: corner.includes('l') ? frame.x + INSET : frame.x + frame.w - INSET - size.w,
    y: corner.includes('t') ? frame.y + INSET + (corner.includes('l') ? 8 : 0) : frame.y + frame.h - INSET - size.h,
    w: size.w, h: size.h,
  });
  const cover = (rect) => subjectBlocks.reduce((sum, block) => sum + overlap(rect, block.box), 0)
    + 0.15 * neighbourShapes.reduce((sum, shape) => sum + overlap(rect, shape.box), 0);
  const taken = new Set();
  const place = (size, preference) => {
    const best = preference.filter((corner) => !taken.has(corner))
      .map((corner, index) => ({ corner, rect: cornerRect(corner, size), score: cover(cornerRect(corner, size)) + index * 40 }))
      .sort((a, b) => a.score - b.score)[0];
    taken.add(best.corner);
    return best.rect;
  };
  const legendRect = legendRows.length ? place(legendBox, ['bl', 'tl', 'br', 'tr']) : null;
  const scaleRect = place(scaleBox, ['br', 'bl', 'tr', 'tl']);
  const centre = [(view[0] + view[2]) / 2, centreLat];
  const province = [...subjectShapes, ...neighbourShapes].map((s) => s.props.province).find(Boolean);
  const insetRect = place(insetBox, ['tr', 'tl', 'br', 'bl']);
  const insetSvg = locatorInset(insetRect, centre, PROVINCE_REGION[province], claimFill || ACCENT);
  const obstacles = [scaleRect, ...(legendRect ? [legendRect] : []), ...(insetSvg ? [insetRect] : [])];

  // ── Labels: place by priority, never overlapping each other or furniture ─
  const placed = [];
  const labelSvg = [];
  const gridBoxes = gridLabels.map((g) => {
    const w = measure(g.text, 7.6, 400);
    return { x: g.anchor === 'middle' ? g.x - w / 2 : g.x, y: g.y - 8, w, h: 10 };
  });
  let neighbourLabels = 0;
  let skipped = 0;
  for (const candidate of labelCandidates.sort((a, b) => b.priority - a.priority)) {
    const subject = candidate.role === 'subject';
    const size = subject ? 11.5 : candidate.role === 'point' ? 8 : 8.4;
    const weight = subject || candidate.role === 'point' ? 700 : 400;
    const lineH = size * 1.18;
    let anchor, reach;
    if (candidate.point) {
      anchor = [candidate.point.x, candidate.point.y]; reach = { w: 0, h: 0 };
    } else {
      const { block } = candidate;
      if (!subject && (block.box.w * block.box.h < 900 || neighbourLabels >= 16)) { skipped += 1; continue; }
      anchor = block.anchor; reach = block.box;
      if (anchor[0] < frame.x + 6 || anchor[0] > frame.x + frame.w - 6 || anchor[1] < frame.y + 6 || anchor[1] > frame.y + frame.h - 6) {
        // Anchor off-frame: use the middle of the visible part of the block.
        const vx0 = Math.max(block.box.x, frame.x), vx1 = Math.min(block.box.x + block.box.w, frame.x + frame.w);
        const vy0 = Math.max(block.box.y, frame.y), vy1 = Math.min(block.box.y + block.box.h, frame.y + frame.h);
        if (vx1 - vx0 < 20 || vy1 - vy0 < 14) { skipped += 1; continue; }
        anchor = [(vx0 + vx1) / 2, (vy0 + vy1) / 2];
      }
    }
    const single = measure(candidate.text, size, weight);
    let lines = [candidate.text];
    if (single > Math.max(reach.w * 0.9, 96) && /\s/.test(candidate.text)) {
      // Widen until the name fits on two lines: a clipped name is worse than a wide one.
      for (let width = single * 0.52; ; width += single * 0.08) {
        lines = wrapText(candidate.text, width, measure, size, weight, 9);
        if (lines.length <= 2) break;
      }
    }
    const w = Math.max(...lines.map((line) => measure(line, size, weight)));
    const h = lines.length * lineH;
    // A neighbour label far wider than its block would sit over other claims.
    if (candidate.role === 'neighbour' && w > reach.w * 1.6 + 16) { skipped += 1; continue; }
    const offsets = candidate.point
      ? [[w / 2 + 7, 0], [-(w / 2 + 7), 0], [0, -(h / 2 + 7)], [0, h / 2 + 7]]
      : [[0, 0], [0, -h], [0, h], [-w * 0.3, 0], [w * 0.3, 0], [0, -2 * h], [0, 2 * h], [-w * 0.5, -h], [w * 0.5, h], [-w * 0.5, h], [w * 0.5, -h]];
    let box = null;
    for (const [dx, dy] of offsets) {
      const trial = { x: anchor[0] + dx - w / 2, y: anchor[1] + dy - h / 2, w, h };
      trial.x = Math.min(Math.max(trial.x, frame.x + 5), frame.x + frame.w - 5 - w);
      trial.y = Math.min(Math.max(trial.y, frame.y + 14), frame.y + frame.h - 5 - h);
      const padded = { x: trial.x - 3, y: trial.y - 2, w: w + 6, h: h + 4 };
      if ([...placed, ...obstacles, ...gridBoxes].some((other) => overlap(padded, other) > 0)) continue;
      box = trial; break;
    }
    if (!box) { skipped += 1; continue; }
    placed.push({ x: box.x - 2, y: box.y - 1, w: box.w + 4, h: box.h + 2 });
    if (candidate.role === 'neighbour') neighbourLabels += 1;
    const fill = subject ? subjectLabel : candidate.role === 'point' ? INK : '#2C363B';
    const tspans = lines.map((line, i) => `<tspan x="${n1(box.x + w / 2)}" y="${n1(box.y + size * 0.92 + i * lineH)}">${esc(line)}</tspan>`).join('');
    const attrs = `font-family="Inter" font-size="${size}" font-weight="${weight}" text-anchor="middle"`;
    labelSvg.push(`<text ${attrs} fill="none" stroke="#FFFFFF" stroke-opacity="0.92" stroke-width="${halo}" stroke-linejoin="round">${tspans}</text><text ${attrs} fill="${fill}">${tspans}</text>`);
  }

  const gridSvg = gridLabels.filter((g, i) => !obstacles.some((o) => overlap({ x: gridBoxes[i].x - 4, y: gridBoxes[i].y - 3, w: gridBoxes[i].w + 8, h: gridBoxes[i].h + 6 }, o) > 0)).map((g) => {
    const attrs = `x="${n1(g.x)}" y="${n1(g.y)}" font-family="Inter" font-size="7.6" text-anchor="${g.anchor}"`;
    return `<text ${attrs} fill="none" stroke="#FFFFFF" stroke-opacity="0.85" stroke-width="2.2" stroke-linejoin="round">${esc(g.text)}</text><text ${attrs} fill="#4A565C">${esc(g.text)}</text>`;
  }).join('');

  // ── Legend ───────────────────────────────────────────────────────────────
  let legendSvg = '';
  if (legendRect) {
    const rows = legendRows.map((row, i) => {
      const y = legendRect.y + 30 + i * 17;
      const x = legendRect.x + 11;
      let swatch;
      if (row.kind === 'expiry') swatch = `<rect x="${n1(x)}" y="${n1(y - 5.5)}" width="16" height="11" fill="${EXPIRY}" fill-opacity="0.22" stroke="${EXPIRY}" stroke-width="1.2" stroke-dasharray="3 1.8"/>`;
      else if (row.kind === 'line') swatch = `<line x1="${n1(x)}" y1="${n1(y)}" x2="${n1(x + 16)}" y2="${n1(y)}" stroke="${row.stroke}" stroke-width="1.8" stroke-linecap="round"/>`;
      else if (row.kind === 'point') swatch = `<circle cx="${n1(x + 8)}" cy="${n1(y)}" r="3.4" fill="${row.fill}" stroke="#FFFFFF" stroke-width="1"/>`;
      else swatch = `<rect x="${n1(x)}" y="${n1(y - 5.5)}" width="16" height="11" fill="${row.fill}" fill-opacity="${row.fillOpacity}" stroke="${row.stroke}" stroke-width="0.9"/>`;
      return `${swatch}<text x="${n1(x + 24)}" y="${n1(y + 3.4)}" font-family="Inter" font-size="${legendText}" fill="${INK}">${esc(row.text)}</text>`;
    }).join('');
    legendSvg = `<g><rect x="${n1(legendRect.x)}" y="${n1(legendRect.y)}" width="${n1(legendRect.w)}" height="${n1(legendRect.h)}" fill="#FFFFFF" fill-opacity="0.94" stroke="${INK}" stroke-width="0.8"/>`
      + `<text x="${n1(legendRect.x + 11)}" y="${n1(legendRect.y + 16.5)}" font-family="Inter" font-size="8" font-weight="700" fill="${MUTED}" letter-spacing="0.9">LEGEND</text>${rows}</g>`;
  }

  // ── Scale bar and north arrow ────────────────────────────────────────────
  const km = barMetres >= 1000;
  const unitValue = (metres) => (km ? metres / 1000 : metres);
  const barX = scaleRect.x + 12;
  const barY = scaleRect.y + scaleRect.h - 22;
  const arrowX = scaleRect.x + scaleRect.w - 22;
  const arrowY = scaleRect.y + 11;
  const tick = (x, text, anchor = 'middle') => `<text x="${n1(x)}" y="${n1(barY + 16)}" font-family="Inter" font-size="8" fill="${INK}" text-anchor="${anchor}">${esc(text)}</text>`;
  const scaleSvg = `<g><rect x="${n1(scaleRect.x)}" y="${n1(scaleRect.y)}" width="${n1(scaleRect.w)}" height="${n1(scaleRect.h)}" fill="#FFFFFF" fill-opacity="0.94" stroke="${INK}" stroke-width="0.8"/>`
    + `<rect x="${n1(barX)}" y="${n1(barY)}" width="${n1(barPx / 2)}" height="5" fill="${INK}"/><rect x="${n1(barX + barPx / 2)}" y="${n1(barY)}" width="${n1(barPx / 2)}" height="5" fill="#FFFFFF"/>`
    + `<rect x="${n1(barX)}" y="${n1(barY)}" width="${n1(barPx)}" height="5" fill="none" stroke="${INK}" stroke-width="0.8"/>`
    + tick(barX, '0') + tick(barX + barPx / 2, String(unitValue(barMetres / 2))) + tick(barX + barPx, `${unitValue(barMetres)} ${km ? 'km' : 'm'}`)
    + `<text x="${n1(barX)}" y="${n1(scaleRect.y + 17)}" font-family="Inter" font-size="7.4" fill="${MUTED}">Scale at map centre</text>`
    + `<path d="M${n1(arrowX)} ${n1(arrowY + 8)}L${n1(arrowX + 6.5)} ${n1(arrowY + 27)}L${n1(arrowX)} ${n1(arrowY + 22.5)}Z" fill="${INK}"/>`
    + `<path d="M${n1(arrowX)} ${n1(arrowY + 8)}L${n1(arrowX - 6.5)} ${n1(arrowY + 27)}L${n1(arrowX)} ${n1(arrowY + 22.5)}Z" fill="#FFFFFF" stroke="${INK}" stroke-width="0.7" stroke-linejoin="round"/>`
    + `<text x="${n1(arrowX)}" y="${n1(arrowY + 5)}" font-family="Inter" font-size="9" font-weight="700" fill="${INK}" text-anchor="middle">N</text></g>`;

  // ── Header ───────────────────────────────────────────────────────────────
  const dateText = date.toLocaleDateString('en-CA', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const dateW = measure(dateText, 9.5, 400);
  let titleSize = 21;
  // The logo sits at the right edge and the date to its left, on the title line.
  const logoGap = 16;
  const logoSpace = logo ? logo.w + logoGap : 0;
  const titleMax = frame.w - dateW - 28 - logoSpace;
  while (titleSize > 15 && measure(request.title, titleSize, 700) > titleMax) titleSize -= 1;
  const title = fitText(request.title, titleMax, measure, titleSize, 700);
  const subtitle = request.subtitle ? fitText(request.subtitle, titleMax, measure, 11.5, 400) : '';
  const header = `<rect x="${MARGIN}" y="${n1(TOP)}" width="3.5" height="${subtitle ? 40 : 24}" fill="${barColour}"/>`
    + `<text x="${MARGIN + 12}" y="${n1(TOP + 19)}" font-family="Inter" font-size="${titleSize}" font-weight="700" fill="${INK}">${esc(title)}</text>`
    + (subtitle ? `<text x="${MARGIN + 12}" y="${n1(TOP + 38)}" font-family="Inter" font-size="11.5" fill="${MUTED}">${esc(subtitle)}</text>` : '')
    + `<text x="${n1(W - MARGIN - logoSpace)}" y="${n1(TOP + 19)}" font-family="Inter" font-size="9.5" fill="${MUTED}" text-anchor="end">${esc(dateText)}</text>`
    + (logo ? `<image x="${n1(W - MARGIN - logo.w)}" y="${n1(TOP + 20 - logo.h / 2)}" width="${n1(logo.w)}" height="${n1(logo.h)}" preserveAspectRatio="xMidYMid meet" href="${logo.href}"/>` : '');

  // ── Footer: sources always; branding on the free tier ────────────────────
  const footerTop = frame.y + frame.h + FOOTER_GAP;
  const brandW = footer ? 196 : 0;
  const sources = [...new Set([...(request.sources || []), ...(request.backdrop?.attribution ? [`Backdrop: ${request.backdrop.attribution}`] : [])])];
  const sourceText = `${sources.length ? `Sources: ${sources.map((t) => (/[.!?]$/.test(t) ? t : `${t}.`)).join(' ')} ` : ''}Retrieved ${dateText}. Projection: Web Mercator (EPSG:3857), north up. Claim boundaries are public registry data, not a legal survey or title opinion.`;
  const footerLines = wrapText(sourceText, frame.w - brandW - (footer ? 18 : 0), measure, 7.9, 400, FOOTER_MAX_LINES);
  let footerSvg = footerLines.map((line, i) => `<text x="${MARGIN}" y="${n1(footerTop + 8 + i * 10.4)}" font-family="Inter" font-size="7.9" fill="${MUTED}">${esc(line)}</text>`).join('');
  if (footer) {
    const bx = W - MARGIN - brandW;
    const s = 22 / 520;
    footerSvg += `<line x1="${n1(bx - 9)}" y1="${n1(footerTop)}" x2="${n1(bx - 9)}" y2="${n1(footerTop + 24)}" stroke="#C9CED1" stroke-width="0.8"/>`
      + `<g transform="translate(${n1(bx)} ${n1(footerTop + 1)}) scale(${s.toFixed(5)})"><path fill="${INK}" d="M60 40H180V85H410V250H445V480H30V385H60Z"/><path fill="none" stroke="#FFFFFF" stroke-width="22" d="M18 180H132L205 250H240V325L320 400V490"/><path fill="none" stroke="#FFFFFF" stroke-width="22" d="M205 250L260 195"/><rect x="250" y="145" width="90" height="90" fill="#FFFFFF"/><rect x="273" y="168" width="44" height="44" fill="${ACCENT}"/></g>`
      + `<text x="${n1(bx + 27)}" y="${n1(footerTop + 10)}" font-family="Inter" font-size="10" font-weight="700" fill="${INK}">Made with ExplorationMaps</text>`
      + `<text x="${n1(bx + 27)}" y="${n1(footerTop + 21.5)}" font-family="Inter" font-size="8.4" fill="${ACCENT}">explorationmaps.com/qgis</text>`;
  }

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">`
    + `<defs>${defs.join('')}</defs><rect width="${W}" height="${H}" fill="#FFFFFF"/>${header}`
    + `<g clip-path="url(#frame)">${map.join('')}${gridSvg}${labelSvg.join('')}${legendSvg}${scaleSvg}${insetSvg}</g>`
    + `<rect x="${n1(frame.x)}" y="${n1(frame.y)}" width="${n1(frame.w)}" height="${n1(frame.h)}" fill="none" stroke="${INK}" stroke-width="1.1"/>`
    + `${footerSvg}</svg>`;

  return {
    svg,
    width: W,
    height: H,
    layout,
    stats: {
      labels_placed: placed.length,
      labels_skipped: skipped,
      legend_rows: legendRows.length,
      subject_claims: subjectShapes.length,
      neighbour_claims: neighbourShapes.length,
      expiring_claims: expiring.length,
      label_boxes: placed,
      obstacles,
      frame,
    },
  };
}
