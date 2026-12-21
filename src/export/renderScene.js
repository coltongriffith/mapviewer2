import { escapeXml, downloadBlob } from '../utils/svg';
import { locatorBounds } from '../utils/locatorBounds.js';
import { autoProjectionName, formatScaleDenom, scaleDenomFromMap } from '../utils/geo';
import { resolveTemplateZones } from '../templates/technicalResultsTemplate';
import { resolveNI43101Zones, resolveTitleStripFields } from '../templates/technicalReportTemplate';
import { technicalStripPlan } from '../utils/technicalStripLayout.js';
import { resolveSidePanelZones } from '../templates/sidePanelTemplate';
import { getThemeTokens } from '../utils/themeTokens';
import { northArrowShapes, NORTH_ARROW_FONT } from '../utils/northArrowGeometry';
import { markerIconSvgFragment, drawMarkerIconCanvas } from '../utils/markerIcons.jsx';
import { safeColor } from '../utils/colorUtils.js';
import regionsNA from '../assets/regionsNA.json';
import { resolveCalloutBoxes, panelObstacles, intersects, leaderEndpoint, arrowheadPoints, calloutLogoSize } from '../utils/calloutLayout';
import { resolveScoredBoxes } from '../utils/calloutScorer.js';
import { leaderGeometry, leaderTangentFrom, leaderSvgD, anchorMark } from '../../shared/leaderGeometry.js';
import { dissolvePolygons } from '../utils/layerGeometry.js';
import { exportCreditLines } from '../utils/claimProvenance';
import { referenceOverlayCredits } from '../utils/referenceOverlayCredits.js';
import { registryFigureLines } from '../../shared/registryNotices.js';
import { featureKey, visibleGeojson } from '../utils/featureIdentity.js';
import { getFeatureStyle as resolveFeatureStyle, canDissolve } from '../utils/featureStyle.js';
import { groupLegendItems, isNearWhite, LIGHT_SWATCH_EDGE, legendNoteLines, noteInLegend } from '../utils/legendCustomization.js';
const LEGEND_NOTE = { font: 11, line: 14 }; // the standalone note's type and pitch (legendCustomization.js legendNoteLines)
import { isBracket, distanceLineLabel, bracketTicks, bracketLabelAnchor } from '../utils/distanceLine.js';
import { pickScaleBar } from '../utils/scaleBar.js';
import { resolvePointSymbol, symbolPath } from '../utils/pointSymbol.js';
import { screenScale } from '../utils/stageScale.js';
import { tileLayerCredits, figureCredits } from '../utils/rasterOverlay.js';
import { getMapFrame, scaleFrame, computeGridTicks, projectionLabel, frameFont, FRAME_FONT_PX } from '../utils/coordinateFrame.js';
import { fillPatternSpec, hasFillPattern } from '../../shared/fillPattern.js';
import { diagnostic } from '../../shared/figureDiagnostics.js';
import { CREDIT_TEXT, creditUrl } from './creditLink.js';
import { studioOn, studioScaleHome, studioCard, cardShell, titleCardPrims, scaleCardPrims, northCardPrims, insetCardPrims, insetArea, paintCanvas, paintSvg, studioMetresPerPx, labelHalo, studioFontFamilies, studioFontQuery, loadStudioFonts, STUDIO_WEIGHTS, atlasPalette, tint } from '../utils/studioCards.js';
import { tagCalloutPrims } from '../utils/tagCallout.js';

// One export's findings: the warning strings the export status line has always
// shown, and the same findings as structured diagnostics (shared/
// figureDiagnostics.js). Each render works on a shallow copy of the scene that
// carries its own context, so two exports in flight cannot mix their warnings;
// pass options.exportContext to read them back.
export function createExportContext() { return { warnings: [], diagnostics: [] }; }
let _lastExportContext = createExportContext();
// Compatibility wrapper: the warnings of the render started most recently, as
// the module-global accumulator used to return. Any render (a project
// thumbnail too) replaces it, so the editor's download passes its own context.
export function getExportWarnings() { return _lastExportContext.warnings; }
function withExportContext(scene, options) {
  const exportContext = options?.exportContext || createExportContext();
  _lastExportContext = exportContext;
  return { ...scene, exportContext };
}
// text and action are joined exactly as the warning strings always were.
function warn(scene, code, text, action = '', extra = {}) {
  const ctx = scene?.exportContext;
  if (!ctx) return;
  ctx.warnings.push(action ? `${text} — ${action}` : text);
  ctx.diagnostics.push(diagnostic({ code, severity: 'warning', message: text, action, ...extra }));
}
// A finding for the publication check only; the status line stays as it was.
function note(scene, d) { scene?.exportContext?.diagnostics.push(diagnostic(d)); }

// Kept in step with SATELLITE_INSET_CLASS in components/SatelliteInset.jsx.
// Deliberately duplicated rather than imported: that module pulls in Leaflet and
// is lazy-loaded, so importing it here would drag Leaflet into the export chunk
// for every export, satellite inset or not.
export const SATELLITE_INSET_SELECTOR = '.satellite-inset-map';

// Resolve the uniform render scale. A custom export width (in px) takes priority
// and is converted to a scale relative to the on-screen composition width, so the
// output is exactly that many pixels wide with the aspect ratio preserved. Falls
// back to the pixelRatio multiplier (1×/2×/3×). The scale is clamped so a stray
// value can't allocate an absurd canvas.
function resolveExportScale(scene, options = {}) {
  const settings = scene?.project?.layout?.exportSettings || {};
  const customWidth = Number(options.customWidth ?? settings.customWidth ?? 0);
  const sceneW = scene?.width || 0;
  if (customWidth > 0 && sceneW > 0) {
    const scale = customWidth / sceneW;
    // Cap the long edge at 12000px to stay within canvas limits.
    const maxScale = 12000 / Math.max(sceneW, scene?.height || sceneW);
    return Math.max(0.1, Math.min(scale, maxScale));
  }
  return Number(options.pixelRatio || settings.pixelRatio || 2);
}

function getPointAtFraction(pts, fraction) {
  const n = pts.length;
  const segs = [];
  let totalLen = 0;
  for (let i = 0; i < n; i++) {
    const a = pts[i], b = pts[(i + 1) % n];
    const dx = b.x - a.x, dy = b.y - a.y;
    const len = Math.sqrt(dx * dx + dy * dy);
    segs.push({ ax: a.x, ay: a.y, dx, dy, len });
    totalLen += len;
  }
  let target = (((fraction % 1) + 1) % 1) * totalLen;
  for (const seg of segs) {
    if (target <= seg.len) {
      const t = seg.len > 0 ? target / seg.len : 0;
      const x = seg.ax + t * seg.dx;
      const y = seg.ay + t * seg.dy;
      let angle = Math.atan2(seg.dy, seg.dx) * 180 / Math.PI;
      if (angle > 90) angle -= 180;
      if (angle < -90) angle += 180;
      return { x, y, angle };
    }
    target -= seg.len;
  }
  return { x: pts[0].x, y: pts[0].y, angle: 0 };
}

function clonePoint(point, scale = 1) {
  return { x: point.x * scale, y: point.y * scale };
}
function isFinitePoint(point) { return Number.isFinite(point?.x) && Number.isFinite(point?.y); }
function toLatLng(coord) { return { lat: coord[1], lng: coord[0] }; }
function featureCollectionFeatures(geojson) {
  if (!geojson) return [];
  if (geojson.type === 'FeatureCollection') return geojson.features || [];
  if (geojson.type === 'Feature') return [geojson];
  return [];
}
function getLayerGeometryType(feature) { return feature?.geometry?.type || ''; }
function getFeatureStyle(template, layer, feature) {
  return resolveFeatureStyle(template, layer, feature, featureKey(feature));
}
function projectCoordinate(map, coord, scale) { return clonePoint(map.latLngToContainerPoint(toLatLng(coord)), scale); }
function projectRing(map, ring, scale) { return ring.map((coord) => projectCoordinate(map, coord, scale)).filter(isFinitePoint); }
function projectLine(map, coords, scale) { return coords.map((coord) => projectCoordinate(map, coord, scale)).filter(isFinitePoint); }
// Exported for test: which tiles a capture claims is the part that fails
// invisibly, and only a direct call can hold it.
export function getTileImages(container) {
  const rootRect = container.getBoundingClientRect();
  const ss = screenScale(container);
  const resolveEffectiveOpacity = (node) => {
    let opacity = 1;
    let current = node;
    while (current && current !== container) {
      const value = Number.parseFloat(getComputedStyle(current).opacity || '1');
      opacity *= Number.isFinite(value) ? value : 1;
      current = current.parentElement;
    }
    return Math.max(0, Math.min(1, opacity));
  };

  return Array.from(container.querySelectorAll('.leaflet-tile-pane img.leaflet-tile'))
    // Only this map's tiles.
    //
    // The satellite locator is a SECOND Leaflet map nested inside the stage, so
    // a plain descendant query hands the main-map pass the inset's tiles as
    // well. They then get drawn at their screen positions across the page —
    // unclipped, because only the inset panel clips — putting a rectangle of
    // province-scale imagery around the inset card.
    //
    // Nothing looked wrong in the editor: the wrapper's `overflow: hidden`
    // hides the spill on screen, but the tiles still report full-size boxes to
    // getBoundingClientRect, so only the export showed it. Fractional zoom made
    // it more obvious rather than causing it — tiles are scaled to ~294px, so
    // they reach further past a 222x134 card.
    //
    // When the inset itself is the capture root this filter must not fire,
    // hence the `!== container` rather than a blanket exclusion.
    .filter((img) => {
      const nested = img.closest(SATELLITE_INSET_SELECTOR);
      return !nested || nested === container;
    })
    .map((img) => {
      const rect = img.getBoundingClientRect();
      // Screen px → the container's own (logical) px: the editor stage is
      // CSS-scaled to fit the window, and the export must not change with it.
      return {
        element: img,
        href: img.currentSrc || img.src,
        x: (rect.left - rootRect.left) / ss,
        y: (rect.top - rootRect.top) / ss,
        width: rect.width / ss,
        height: rect.height / ss,
        opacity: resolveEffectiveOpacity(img),
      };
    })
    .filter((tile) => tile.href && tile.width > 0 && tile.height > 0);
}

export function loadImage(src, crossOrigin = null, timeoutMs = 8000) {
  return new Promise((resolve, reject) => {
    const el = new Image();
    const timer = setTimeout(() => reject(new Error('timeout')), timeoutMs);
    const done = (fn) => (...args) => { clearTimeout(timer); fn(...args); };
    if (crossOrigin) el.crossOrigin = crossOrigin;
    el.onload = done(resolve.bind(null, el));
    el.onerror = done(reject);
    el.src = src;
  });
}
function pathFromPoints(points, close = false) {
  if (!points.length) return '';
  const cmds = [`M ${points[0].x.toFixed(2)} ${points[0].y.toFixed(2)}`];
  for (let i = 1; i < points.length; i += 1) cmds.push(`L ${points[i].x.toFixed(2)} ${points[i].y.toFixed(2)}`);
  if (close) cmds.push('Z');
  return cmds.join(' ');
}
function drawCanvasPath(ctx, points, close = false) {
  if (!points.length) return;
  ctx.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i += 1) ctx.lineTo(points[i].x, points[i].y);
  if (close) ctx.closePath();
}
function rgba(hex, alpha = 1) {
  if (!hex) return `rgba(0,0,0,${alpha})`;
  const value = hex.replace('#', '');
  const normalized = value.length === 3 ? value.split('').map((c) => c + c).join('') : value.padEnd(6, '0').slice(0, 6);
  const int = Number.parseInt(normalized, 16);
  return `rgba(${(int >> 16) & 255}, ${(int >> 8) & 255}, ${int & 255}, ${alpha})`;
}
// Stroke width and dash lengths are CSS px at 1x, so both scale with the
// export: a 3x PNG must look like the editor at three times the resolution.
// The canvas used to hold outlines at 1x width (and dashes at 1x length) above
// scale 1, so a 3x export drew boundaries a third as heavy as the editor and
// the SVG export — the "editor strokes look heavier than the PNG" report.
function setCanvasStroke(ctx, style, scale) {
  ctx.strokeStyle = style.stroke || style.markerColor || '#111111';
  ctx.lineWidth = (style.strokeWidth ?? 2) * scale;
  ctx.setLineDash(style.dashArray ? style.dashArray.split(/[ ,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).map((n) => n * scale) : []);
}
// The tile from shared/fillPattern.js, the one the map and every legend draw.
function buildPatternCanvas(style, scale) {
  const spec = fillPatternSpec(style, scale);
  const pc = document.createElement('canvas');
  pc.width = pc.height = spec.size;
  const px = pc.getContext('2d');
  px.strokeStyle = px.fillStyle = rgba(spec.color, spec.opacity);
  px.lineWidth = spec.strokeWidth;
  spec.shapes.forEach((sh) => {
    px.beginPath();
    if (sh.type === 'dot') { px.arc(sh.cx, sh.cy, sh.r, 0, Math.PI * 2); px.fill(); } else { px.moveTo(sh.x1, sh.y1); px.lineTo(sh.x2, sh.y2); px.stroke(); }
  });
  return pc;
}
// The PNG has always drawn the map's pattern tile at 1x whatever the export
// scale; the legend swatch uses the same tile so the two agree.
function canvasFillPattern(ctx, style) {
  return hasFillPattern(style) ? ctx.createPattern(buildPatternCanvas(style, 1), 'repeat') : null;
}
function setCanvasFill(ctx, style) {
  if (hasFillPattern(style)) {
    const pattern = canvasFillPattern(ctx, style);
    ctx.fillStyle = pattern || rgba(style.fill || '#111111', style.fillOpacity ?? 0.2);
  } else {
    ctx.fillStyle = rgba(style.fill || style.markerFill || style.markerColor || '#111111', style.fillOpacity ?? 0.2);
  }
}
function drawCanvasMarkerShape(ctx, shape, cx, cy, r) {
  ctx.beginPath();
  if (shape === 'triangle_down') {
    ctx.moveTo(cx - r, cy - r); ctx.lineTo(cx + r, cy - r); ctx.lineTo(cx, cy + r); ctx.closePath();
  } else if (shape === 'triangle') {
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy + r); ctx.lineTo(cx - r, cy + r); ctx.closePath();
  } else if (shape === 'square') {
    ctx.rect(cx - r, cy - r, r * 2, r * 2);
  } else if (shape === 'diamond') {
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy); ctx.lineTo(cx, cy + r); ctx.lineTo(cx - r, cy); ctx.closePath();
  } else if (shape === 'star') {
    const r2 = r * 0.45;
    for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 - Math.PI / 2; const ri = i % 2 === 0 ? r : r2; if (i === 0) ctx.moveTo(cx + ri * Math.cos(a), cy + ri * Math.sin(a)); else ctx.lineTo(cx + ri * Math.cos(a), cy + ri * Math.sin(a)); }
    ctx.closePath();
  } else if (shape === 'cross') {
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx, cy + r); ctx.moveTo(cx - r, cy); ctx.lineTo(cx + r, cy);
  } else if (shape === 'drillhole') {
    ctx.moveTo(cx, cy - r); ctx.lineTo(cx + r, cy + r * 0.5); ctx.lineTo(cx - r, cy + r * 0.5); ctx.closePath();
    ctx.moveTo(cx, cy + r * 0.5); ctx.lineTo(cx, cy + r);
  } else if (shape === 'hexagon') {
    for (let i = 0; i < 6; i++) { const a = (i * Math.PI) / 3 - Math.PI / 2; const x = cx + r * Math.cos(a); const y = cy + r * Math.sin(a); if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y); } ctx.closePath();
  } else if (shape === 'pin') {
    const cr = r * 0.58; const py = cy - r * 0.28; ctx.arc(cx, py, cr, 0, Math.PI * 2); ctx.closePath(); ctx.moveTo(cx - cr * 0.55, py + cr * 0.4); ctx.lineTo(cx + cr * 0.55, py + cr * 0.4); ctx.lineTo(cx, cy + r); ctx.closePath();
  } else {
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
  }
}
function svgMarkerShape(shape, cx, cy, r, fill, stroke, sw, opacity) {
  const op = ` opacity="${opacity}"`;
  const sf = ` fill="${fill}" stroke="${stroke}" stroke-width="${sw}"`;
  if (shape === 'triangle_down') return `<polygon points="${cx - r},${cy - r} ${cx + r},${cy - r} ${cx},${cy + r}"${sf}${op} />`;
  if (shape === 'triangle') return `<polygon points="${cx},${cy - r} ${cx + r},${cy + r} ${cx - r},${cy + r}"${sf}${op} />`;
  if (shape === 'square') return `<rect x="${cx - r}" y="${cy - r}" width="${r * 2}" height="${r * 2}"${sf}${op} />`;
  if (shape === 'diamond') return `<polygon points="${cx},${cy - r} ${cx + r},${cy} ${cx},${cy + r} ${cx - r},${cy}"${sf}${op} />`;
  if (shape === 'star') { const r2 = r * 0.45; const pts = Array.from({ length: 10 }, (_, i) => { const a = (i * Math.PI) / 5 - Math.PI / 2; const ri = i % 2 === 0 ? r : r2; return `${(cx + ri * Math.cos(a)).toFixed(2)},${(cy + ri * Math.sin(a)).toFixed(2)}`; }).join(' '); return `<polygon points="${pts}"${sf}${op} />`; }
  if (shape === 'cross') return `<line x1="${cx}" y1="${cy - r}" x2="${cx}" y2="${cy + r}" stroke="${stroke}" stroke-width="${sw}"${op} /><line x1="${cx - r}" y1="${cy}" x2="${cx + r}" y2="${cy}" stroke="${stroke}" stroke-width="${sw}"${op} />`;
  if (shape === 'drillhole') return `<polygon points="${cx},${cy - r} ${cx + r},${cy + r * 0.5} ${cx - r},${cy + r * 0.5}"${sf}${op} /><line x1="${cx}" y1="${cy + r * 0.5}" x2="${cx}" y2="${cy + r}" stroke="${stroke}" stroke-width="${sw}"${op} />`;
  if (shape === 'hexagon') { const pts = Array.from({ length: 6 }, (_, i) => { const a = (i * Math.PI) / 3 - Math.PI / 2; return `${(cx + r * Math.cos(a)).toFixed(2)},${(cy + r * Math.sin(a)).toFixed(2)}`; }).join(' '); return `<polygon points="${pts}"${sf}${op} />`; }
  if (shape === 'pin') { const cr = r * 0.58; const py = cy - r * 0.28; return `<circle cx="${cx}" cy="${py.toFixed(2)}" r="${cr.toFixed(2)}"${sf}${op} /><polygon points="${(cx - cr * 0.55).toFixed(2)},${(py + cr * 0.4).toFixed(2)} ${(cx + cr * 0.55).toFixed(2)},${(py + cr * 0.4).toFixed(2)} ${cx},${(cy + r).toFixed(2)}"${sf}${op} />`; }
  return `<circle cx="${cx.toFixed(2)}" cy="${cy.toFixed(2)}" r="${r.toFixed(2)}"${sf}${op} />`;
}
function drawCanvasGeometry(ctx, map, feature, style, scale) {
  const type = getLayerGeometryType(feature); const coords = feature?.geometry?.coordinates; if (!coords) return;
  // Each point of a MultiPoint applies the feature opacity itself; applying
  // it here as well would square it.
  if (type === 'MultiPoint') { coords.forEach((coord) => drawCanvasGeometry(ctx, map, { geometry: { type: 'Point', coordinates: coord } }, style, scale)); return; }
  const baseOpacity = Math.max(0, Math.min(1, style.opacity ?? 1));
  // Multiplied into whatever alpha the caller set (the layer's own opacity),
  // not written over it: a point layer at 30% used to print fully opaque.
  const outerAlpha = ctx.globalAlpha;
  ctx.save();
  ctx.globalAlpha = outerAlpha * baseOpacity;
  if (type === 'Polygon') { ctx.beginPath(); coords.forEach((ring) => drawCanvasPath(ctx, projectRing(map, ring, scale), true)); setCanvasFill(ctx, style); ctx.fill('evenodd'); setCanvasStroke(ctx, style, scale); ctx.stroke(); ctx.restore(); return; }
  if (type === 'MultiPolygon') { ctx.beginPath(); coords.forEach((polygon) => polygon.forEach((ring) => drawCanvasPath(ctx, projectRing(map, ring, scale), true))); setCanvasFill(ctx, style); ctx.fill('evenodd'); setCanvasStroke(ctx, style, scale); ctx.stroke(); ctx.restore(); return; }
  if (type === 'LineString') { ctx.beginPath(); drawCanvasPath(ctx, projectLine(map, coords, scale), false); setCanvasStroke(ctx, style, scale); ctx.stroke(); ctx.restore(); return; }
  if (type === 'MultiLineString') { ctx.beginPath(); coords.forEach((line) => drawCanvasPath(ctx, projectLine(map, line, scale), false)); setCanvasStroke(ctx, style, scale); ctx.stroke(); ctx.restore(); return; }
  if (type === 'Point') {
    // utils/pointSymbol.js: the same size convention and geometry as the editor.
    const sym = resolvePointSymbol(style);
    const pt = projectCoordinate(map, coords, scale); const radius = sym.size * scale * 0.5;
    if (style._customIconImg) { const s = radius * 2; ctx.drawImage(style._customIconImg, pt.x - s / 2, pt.y - s / 2, s, s); ctx.restore(); return; }
    if (typeof Path2D !== 'undefined') { const path = new Path2D(symbolPath(sym.shape, pt.x, pt.y, radius)); ctx.fillStyle = sym.fill; ctx.fill(path); ctx.lineWidth = sym.strokeWidth * scale; ctx.lineJoin = 'round'; ctx.strokeStyle = sym.stroke; ctx.stroke(path); ctx.restore(); return; }
    drawCanvasMarkerShape(ctx, sym.shape, pt.x, pt.y, radius); ctx.fillStyle = sym.fill; ctx.fill(); ctx.lineWidth = sym.strokeWidth * scale; ctx.strokeStyle = sym.stroke; ctx.stroke(); ctx.restore(); return;
  }
  ctx.restore();
}
// Markup for one shared/fillPattern.js tile. `origin` starts the tile at a
// legend swatch's corner, as the editor's swatch does.
function svgPatternDef(spec, patternId, origin) {
  const color = safeColor(spec.color, '#54a6ff');
  const at = origin ? ` x="${origin.x}" y="${origin.y}"` : '';
  const shapes = spec.shapes.map((sh) => (sh.type === 'dot'
    ? `<circle cx="${sh.cx}" cy="${sh.cy}" r="${sh.r}" fill="${color}" fill-opacity="${spec.opacity}" />`
    : `<line x1="${sh.x1}" y1="${sh.y1}" x2="${sh.x2}" y2="${sh.y2}" stroke="${color}" stroke-width="${spec.strokeWidth}" stroke-opacity="${spec.opacity}" />`)).join('');
  return `<pattern id="${patternId}" patternUnits="userSpaceOnUse"${at} width="${spec.size}" height="${spec.size}">${shapes}</pattern>`;
}
// One <pattern> per distinct tile in a layer, under that layer's prefix. Ids
// are document-wide, and the old id (kind, spacing, colour) let two layers
// that differed only in fill opacity claim the same one.
function svgPatternRegistry(prefix) {
  const ids = new Map();
  return (style, scale) => {
    const spec = fillPatternSpec(style, scale);
    const key = `${spec.kind}|${spec.size}|${spec.color}|${spec.opacity}`;
    if (ids.has(key)) return { id: ids.get(key), def: '' };
    const id = `${prefix}-${ids.size}`;
    ids.set(key, id);
    return { id, def: `<defs>${svgPatternDef(spec, id)}</defs>` };
  };
}
function geometryToSvg(map, feature, style, scale, patterns = null) {
  const type = getLayerGeometryType(feature); const coords = feature?.geometry?.coordinates; if (!coords) return '';
  const stroke = safeColor(style.stroke || style.markerColor, '#111111');
  const fill = safeColor(style.fill || style.markerFill || style.markerColor, '#111111');
  const fillOpacity = (style.fillOpacity ?? 0.2) * (style.opacity ?? 1);
  const strokeWidth = (style.strokeWidth ?? 2) * scale;
  const opacity = Math.max(0, Math.min(1, style.opacity ?? 1));
  const dashList = String(style.dashArray || '').split(/[ ,]+/).map(Number).filter((n) => Number.isFinite(n) && n > 0).map((n) => +(n * scale).toFixed(2));
  const dash = dashList.length ? ` stroke-dasharray="${dashList.join(' ')}"` : '';

  let fillAttr = `fill="${fill}" fill-opacity="${fillOpacity}"`;
  let patternDef = '';
  if (hasFillPattern(style) && (type === 'Polygon' || type === 'MultiPolygon')) {
    const { id, def } = (patterns || svgPatternRegistry('em-pat'))(style, scale);
    patternDef = def;
    fillAttr = `fill="url(#${id})"`;
  }

  if (type === 'Polygon') return `${patternDef}<path d="${coords.map((ring) => pathFromPoints(projectRing(map, ring, scale), true)).filter(Boolean).join(' ')}" ${fillAttr} stroke="${stroke}" stroke-width="${strokeWidth}"${dash} fill-rule="evenodd" stroke-opacity="${opacity}" />`;
  if (type === 'MultiPolygon') return `${patternDef}<path d="${coords.flatMap((polygon) => polygon.map((ring) => pathFromPoints(projectRing(map, ring, scale), true))).filter(Boolean).join(' ')}" ${fillAttr} stroke="${stroke}" stroke-width="${strokeWidth}"${dash} fill-rule="evenodd" stroke-opacity="${opacity}" />`;
  if (type === 'LineString') return `<path d="${pathFromPoints(projectLine(map, coords, scale), false)}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${opacity}" />`;
  if (type === 'MultiLineString') return `<path d="${coords.map((line) => pathFromPoints(projectLine(map, line, scale), false)).filter(Boolean).join(' ')}" fill="none" stroke="${stroke}" stroke-width="${strokeWidth}"${dash} stroke-linecap="round" stroke-linejoin="round" stroke-opacity="${opacity}" />`;
  if (type === 'Point') {
    const sym = resolvePointSymbol(style);
    const pt = projectCoordinate(map, coords, scale); const radius = sym.size * scale * 0.5;
    if (style.customMarkerDataUri) { const s = radius * 2; return `<image href="${escapeXml(style.customMarkerDataUri)}" x="${(pt.x - s / 2).toFixed(2)}" y="${(pt.y - s / 2).toFixed(2)}" width="${s.toFixed(2)}" height="${s.toFixed(2)}" opacity="${opacity}" />`; }
    // Stroke = the symbol's stroke × scale, as in the PNG (was max(scale, 0.4 × width)).
    return `<path d="${symbolPath(sym.shape, pt.x, pt.y, radius)}" fill="${safeColor(sym.fill)}" stroke="${safeColor(sym.stroke)}" stroke-width="${(sym.strokeWidth * scale).toFixed(2)}" stroke-linejoin="round" opacity="${opacity}" />`;
  }
  if (type === 'MultiPoint') return coords.map((coord) => geometryToSvg(map, { geometry: { type: 'Point', coordinates: coord } }, style, scale)).join('');
  return '';
}
export function getOverlayMetrics(scene) {
  const id = scene.template?.id || scene.project.layout?.templateId;
  if (id === 'ni_43101_technical') {
    return resolveNI43101Zones(scene.template, scene.project.layout || {}, { width: scene.width, height: scene.height });
  }
  if (id === 'side_panel') {
    return resolveSidePanelZones(scene.template, scene.project.layout || {}, { width: scene.width, height: scene.height });
  }
  return resolveTemplateZones(scene.template, scene.project.layout || {}, { width: scene.width, height: scene.height });
}

// The technical rail's white background, which the SVG never drew: its
// elements exported in the right places, sitting on the basemap.
function renderSidebarPanelSvg(scene, scale) {
  if ((scene.template?.id || scene.project.layout?.templateId) !== 'side_panel') return '';
  const sb = getOverlayMetrics(scene).sidebar;
  if (!sb?.width) return '';
  const theme = getTheme(scene);
  return `<g id="em-sidebar"><rect x="${sb.left * scale}" y="${sb.top * scale}" width="${sb.width * scale}" height="${sb.height * scale}" fill="${theme.panelFill || '#ffffff'}" /><line x1="${sb.left * scale}" y1="0" x2="${sb.left * scale}" y2="${sb.height * scale}" stroke="${theme.panelBorder || '#d4deea'}" stroke-width="${1.5 * scale}" /></g>`;
}
function drawSidebarPanelCanvas(ctx, scene, scale) {
  if ((scene.template?.id || scene.project.layout?.templateId) !== 'side_panel') return;
  const zones = getOverlayMetrics(scene);
  const sb = zones.sidebar;
  if (!sb?.width) return;
  const theme = getTheme(scene);
  // White sidebar background
  ctx.fillStyle = theme.panelFill || '#ffffff';
  ctx.fillRect(sb.left * scale, sb.top * scale, sb.width * scale, sb.height * scale);
  // Left border line
  ctx.strokeStyle = theme.panelBorder || '#d4deea';
  ctx.lineWidth = 1.5 * scale;
  ctx.beginPath();
  ctx.moveTo(sb.left * scale, 0);
  ctx.lineTo(sb.left * scale, sb.height * scale);
  ctx.stroke();
}
function drawRoundedRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }

export function getTheme(scene) {
  const layout = scene?.project?.layout || {};
  const base = getThemeTokens(layout.themeId || 'investor_clean');
  const { accentColor, titleBgColor, titleFgColor, panelBgColor, panelFgColor } = layout;
  const overrides = {};
  if (accentColor) { overrides.titleAccent = accentColor; overrides.calloutBorder = accentColor; }
  if (titleBgColor) overrides.titleFill = titleBgColor;
  if (titleFgColor) { overrides.titleText = titleFgColor; overrides.subtitleText = titleFgColor + 'bb'; }
  if (panelBgColor) {
    overrides.panelFill = panelBgColor; overrides.northArrowFill = panelBgColor;
    overrides.scaleFill = panelBgColor; overrides.insetFill = panelBgColor;
    overrides.logoFill = panelBgColor; overrides.footerFill = panelBgColor;
    overrides.calloutFill = panelBgColor;
  }
  if (panelFgColor) {
    overrides.bodyText = panelFgColor; overrides.panelTitle = panelFgColor;
    overrides.northArrowText = panelFgColor; overrides.scaleStroke = panelFgColor;
    overrides.insetTitle = panelFgColor; overrides.insetMuted = panelFgColor + 'aa';
    overrides.footerText = panelFgColor; overrides.calloutText = panelFgColor;
    overrides.mutedText = panelFgColor + 'aa';
  }
  return Object.keys(overrides).length ? { ...base, ...overrides } : base;
}

function drawPanelRect(ctx, x, y, w, h, radius, fill, border, scale) {
  drawRoundedRect(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
  ctx.strokeStyle = border;
  ctx.lineWidth = Math.max(1, scale);
  ctx.stroke();
}

function drawPanelAccentLeft(ctx, x, y, h, theme, scale) {
  if (!theme.panelAccentLeft) return;
  ctx.fillStyle = theme.panelAccentLeft;
  ctx.fillRect(x, y, 4 * scale, h);
}

function svgRect(x, y, w, h, r, fill, border, scale) {
  return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${border}" stroke-width="${Math.max(1, scale)}" />`;
}

// Converts any rgba() color string to SVG-compatible fill attribute(s).
// Returns a string like `fill="#ffffff" fill-opacity="0.97"` suitable for direct template insertion.
function toSvgFill(color, def = '#ffffff') {
  const c = color || def;
  const m = c.match(/rgba?\((\d+),\s*(\d+),\s*(\d+)(?:,\s*([\d.]+))?\)/);
  if (!m) return `fill="${c}"`;
  const hex = '#' + [m[1], m[2], m[3]].map(v => (+v).toString(16).padStart(2, '0')).join('');
  const a = m[4] != null ? +m[4] : 1;
  return a < 1 ? `fill="${hex}" fill-opacity="${a}"` : `fill="${hex}"`;
}


/** Word-wrap text to fit within maxWidth px, returns array of line strings */
export function wrapText(ctx, text, maxWidth) {
  if (!text) return [];
  // A hard line break is honoured first; each paragraph then wraps to width.
  return String(text).split('\n').flatMap((para) => {
    const words = para.split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? line + ' ' + word : word;
      if (ctx.measureText(test).width > maxWidth && line) {
        lines.push(line);
        line = word;
      } else {
        line = test;
      }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  });
}

// Title-block text laid out the way the editor's title card sets it (CSS in
// styles.css .title-card): title 22 px bold, subtitle 12 px 8 px below it,
// date/meta 10 px 6 px below that, each on a normal (~1.22) line box with the
// glyphs centred in it. The exporters used to stack lines tighter and drop
// both gaps, so the text rode high and left a band of empty panel below it.
// Shared by the canvas and SVG renderers. → [{ kind, text, font, baseline, alpha }]
const TITLE_LINE = 1.22;
function titleBlockLines(layout, availW, scale, top, wrap, titleFont) {
  const tfs = layout.titleFontScale ?? 1;
  const out = [];
  const baselineIn = (lineTop, fs) => lineTop + (fs * TITLE_LINE) / 2 + fs * 0.35;
  let cur = top;
  const add = (kind, text, fs, weight, alpha, gapBefore) => {
    const font = `${weight} ${fs}px ${titleFont}`;
    const lines = wrap(font, text, availW, fs);
    if (!lines.length) return;
    cur += gapBefore;
    for (const t of lines) { out.push({ kind, text: t, font, size: fs, weight, baseline: baselineIn(cur, fs), alpha }); cur += fs * TITLE_LINE; }
  };
  add('title', layout.title || 'Project Map', 22 * scale * tfs, 700, 1, 0);
  if (layout.subtitle) add('subtitle', layout.subtitle, 12 * scale * tfs, 400, 1, 8 * scale);
  const meta = [layout.mapDate, layout.projectNumber, layout.mapScaleNote].filter(Boolean);
  if (meta.length) add('meta', meta.join('  ·  '), 10 * scale * tfs, 400, 0.8, 6 * scale);
  return out;
}
// The title's text sizes in 1x px as the export sets them, for the preflight:
// the title block, or the technical template's title strip in its place.
export function titleTextSizes(scene) {
  const layout = scene.project.layout || {};
  if (scene.template?.id === 'ni_43101_technical') {
    const fs = Math.max(0.7, Math.min(1.4, Number(layout.stripFontScale || 1)));
    return [{ kind: 'title strip label', px: 8 * fs }, { kind: 'title strip value', px: 11 * fs }];
  }
  if (layout.showTitle === false) return [];
  const sizes = new Map(titleBlockLines(layout, Infinity, 1, 0, (font, text) => [text], '').map((l) => [l.kind, l.size]));
  return [...sizes].map(([kind, px]) => ({ kind: kind === 'meta' ? 'title meta' : kind, px }));
}
function drawTitleBlockCanvas(ctx, scene, scale) {
  if (scene.project.layout?.showTitle === false) return;
  if (studioOn(scene.project.layout)) return drawStudioCanvas(ctx, scene, scale, 'title');
  const theme = getTheme(scene);
  const layout = scene.project.layout || {};
  const { title } = getOverlayMetrics(scene);
  const x = title.left * scale, y = title.top * scale, w = title.width * scale, h = title.height * scale;
  if (!w || !h) return;
  const titleRadius = (theme.titleRadius ?? theme.panelRadius ?? 10) * scale;
  if (!layout.titleTransparent) drawPanelRect(ctx, x, y, w, h, titleRadius, theme.titleFill, theme.titleBorder, scale);
  const leftBar = theme.titleAccent && theme.titleAccentStyle === 'left';
  if (theme.titleAccent) {
    ctx.save();
    drawRoundedRect(ctx, x, y, w, h, titleRadius);
    ctx.clip();
    ctx.fillStyle = theme.titleAccent;
    if (leftBar) { ctx.fillRect(x, y, 6 * scale, h); }
    else { ctx.fillRect(x, y, w, 5 * scale); }
    ctx.restore();
  }
  const titleFont = `${layout.fonts?.title || 'Inter'}, Arial, sans-serif`;
  const padLeft = (leftBar ? 24 : 18) * scale;
  const padRight = 12 * scale;
  const textX = x + padLeft;
  const availW = w - padLeft - padRight;
  // The editor card's top padding (styles.css .title-card): 20 px unless the
  // accent is a left bar.
  const topOff = leftBar ? 16 : 20;
  // Clip to zone so long text never bleeds past the panel edge
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.textBaseline = 'alphabetic';
  for (const line of titleBlockLines(layout, availW, scale, y + topOff * scale, (font, text, maxW) => { ctx.font = font; return wrapText(ctx, text, maxW); }, titleFont)) {
    ctx.fillStyle = line.kind === 'title' ? theme.titleText : theme.subtitleText;
    ctx.font = line.font;
    ctx.globalAlpha = line.alpha;
    ctx.fillText(line.text, textX, line.baseline);
  }
  ctx.globalAlpha = 1;

  ctx.restore();
}

function pushRoundedClip(svgDefs, x, y, w, h, r) {
  const id = `em-clip-${svgDefs.length}`;
  svgDefs.push(`<clipPath id="${id}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" /></clipPath>`);
  return id;
}

// Rough word-wrap estimate for SVG text (no DOM measurement available) —
// mirrors the charsPerLine heuristic used by estimateBox() in calloutLayout.js.
// Wrap SVG text exactly as the canvas renderer does (same measuring and
// wrapText), so both formats break lines in the same places. Falls back to a
// character estimate where no canvas exists (tests, workers).
let _measureCtx = null;
function measuredWrapLines(text, maxWidth, font, fontSize) {
  if (!text) return [];
  try {
    if (!_measureCtx && typeof document !== 'undefined') _measureCtx = document.createElement('canvas').getContext('2d');
  } catch { _measureCtx = null; }
  if (!_measureCtx || typeof _measureCtx.measureText !== 'function') return estimateWrapLines(text, maxWidth, fontSize);
  _measureCtx.font = font;
  return wrapText(_measureCtx, text, maxWidth);
}
function estimateWrapLines(text, maxWidth, fontSize, charFactor = 0.56) {
  if (!text) return [];
  const charsPerLine = Math.max(4, Math.floor(maxWidth / Math.max(4, fontSize * charFactor)));
  return String(text).split('\n').flatMap((para) => {
    const words = para.split(' ');
    const lines = [];
    let line = '';
    for (const word of words) {
      const test = line ? `${line} ${word}` : word;
      if (test.length > charsPerLine && line) { lines.push(line); line = word; } else { line = test; }
    }
    if (line || !lines.length) lines.push(line);
    return lines;
  });
}

// Canvas has textBaseline 'top'; SVG's equivalent (dominant-baseline
// "text-before-edge") is unreliable outside a browser, and these files get
// opened in Illustrator. So the alphabetic baseline is computed instead — but
// from ONE constant shared by everything, because hand-written offsets are
// exactly how the two renderers drifted: the legend title was pinned at y+24
// whatever the font size, while the canvas kept its top edge at y+14, so any
// legendFontScale but 1.0 moved the title in the SVG only.
const TEXT_TOP_TO_BASELINE = 0.8;
export function baselineFromTop(topY, fontSize) { return topY + fontSize * TEXT_TOP_TO_BASELINE; }

// Row geometry, shared with drawLegendCanvas so a swatch cannot sit a pixel off
// in one renderer and not the other.
const LEGEND_ROW = {
  markerCentreY: 9, lineY: 8, swatchY: 2, swatchW: 18, swatchH: 12, labelCentreY: 9, labelX: 30,
  // Pitch of an entry row and of a group heading row, in composition px.
  pitch: 24, headingPitch: 20, headingFont: 11,
};
// A legend row of a layer with geology styling: its swatch drawn in the layer's own glow, dash, feather or plume.
function fxSwatch(scene, item, x, rowY) {
  const { mod } = scene.fx, line = item.type === 'line';
  const prims = mod.swatchPrims(item, x, rowY + (line ? LEGEND_ROW.lineY - 6 : LEGEND_ROW.swatchY), LEGEND_ROW.swatchW, line ? 12 : LEGEND_ROW.swatchH);
  return { canvas: (ctx, scale) => mod.paintFxCanvas(ctx, prims, scale), svg: (scale, svgDefs) => mod.paintFxSvg(prims, scale, svgDefs, { prefix: 'em-fx-legend', W: scene.width, H: scene.height }) };
}
function legendDash(style, scale) {
  return String(style?.dashArray || '').split(/[ ,]+/).filter(Boolean)
    .map((d) => Number(d) * scale).filter((d) => Number.isFinite(d) && d > 0);
}

export function legendSwatchSvg(item, x, rowY, scale, svgDefs = null) {
  const style = item.style || {};
  if (item.type === 'points') {
    const shape = item.markerShape || style.markerShape || 'circle';
    const cx = x + 8 * scale; const cy = rowY + LEGEND_ROW.markerCentreY * scale; const r = (item.swatchSize ? item.swatchSize / 2 : 5) * scale;
    if (style.customMarkerDataUri) {
      const s = r * 2 * 1.4;
      return `<image href="${escapeXml(style.customMarkerDataUri)}" x="${(cx - s / 2).toFixed(2)}" y="${(cy - s / 2).toFixed(2)}" width="${s.toFixed(2)}" height="${s.toFixed(2)}" preserveAspectRatio="xMidYMid meet" />`;
    }
    const fill = safeColor(style.markerFill || style.markerColor, '#ffffff');
    const stroke = safeColor(style.markerColor, '#111111');
    const sw = Math.max(1, scale).toFixed(2);
    const edge = isNearWhite(stroke) && isNearWhite(fill) ? svgMarkerShape(shape, cx, cy, r, 'none', LIGHT_SWATCH_EDGE, (Number(sw) + 1.5 * scale).toFixed(2), 1) : '';
    return edge + svgMarkerShape(shape, cx, cy, r, fill, stroke, sw, 1);
  }
  if (item.type === 'line') {
    const lineY = (rowY + LEGEND_ROW.lineY * scale).toFixed(2);
    // Both the width and the dash pattern are in export pixels, so both scale.
    // The dash array did not, so a dashed legend line came out with a much
    // finer pattern than the map's at any export scale above 1.
    const dash = String(style.dashArray || '').split(/[ ,]+/).filter(Boolean)
      .map((d) => Number(d) * scale).filter((d) => Number.isFinite(d));
    const lw = Math.max(scale, (style.strokeWidth ?? 2) * 0.6 * scale);
    const lineEdge = isNearWhite(style.stroke) ? `<line x1="${x.toFixed(2)}" y1="${lineY}" x2="${(x + LEGEND_ROW.swatchW * scale).toFixed(2)}" y2="${lineY}" stroke="${LIGHT_SWATCH_EDGE}" stroke-width="${(lw + 2 * scale).toFixed(2)}" />` : '';
    return `${lineEdge}<line x1="${x.toFixed(2)}" y1="${lineY}" x2="${(x + LEGEND_ROW.swatchW * scale).toFixed(2)}" y2="${lineY}" stroke="${safeColor(style.stroke, '#3b82f6')}" stroke-width="${Math.max(scale, (style.strokeWidth ?? 2) * 0.6 * scale).toFixed(2)}" stroke-dasharray="${dash.join(' ')}" />`;
  }
  // A dashed layer gets a dashed swatch border here as it does in the editor;
  // the exporters used to draw it solid, so the file disagreed with the preview.
  const rectDash = legendDash(style, scale * 0.5);
  const dashAttr = rectDash.length ? ` stroke-dasharray="${rectDash.join(' ')}"` : '';
  const rectEdge = isNearWhite(style.stroke) ? `<rect x="${(x - scale).toFixed(2)}" y="${(rowY + LEGEND_ROW.swatchY * scale - scale).toFixed(2)}" width="${(LEGEND_ROW.swatchW * scale + 2 * scale).toFixed(2)}" height="${(LEGEND_ROW.swatchH * scale + 2 * scale).toFixed(2)}" fill="none" stroke="${LIGHT_SWATCH_EDGE}" stroke-width="${scale.toFixed(2)}" />` : '';
  const rx = x.toFixed(2), ry = (rowY + LEGEND_ROW.swatchY * scale).toFixed(2);
  // A hatched layer's swatch is filled with the tile its polygons get on the
  // SVG map (same scale), not a flat colour. Its id counts the document's
  // defs, as the clip paths do, so no two legends can share one.
  let fillAttr = `fill="${safeColor(style.fill, '#93c5fd')}" fill-opacity="${style.fillOpacity ?? 0.22}"`;
  let inlineDefs = '';
  const spec = fillPatternSpec(style, scale);
  if (spec) {
    const id = `em-legend-pat-${svgDefs ? svgDefs.length : 0}`;
    const def = svgPatternDef(spec, id, { x: rx, y: ry });
    if (svgDefs) svgDefs.push(def); else inlineDefs = `<defs>${def}</defs>`;
    fillAttr = `fill="url(#${id})"`;
  }
  return `${inlineDefs}${rectEdge}<rect x="${rx}" y="${ry}" width="${(LEGEND_ROW.swatchW * scale).toFixed(2)}" height="${(LEGEND_ROW.swatchH * scale).toFixed(2)}" ${fillAttr} stroke="${safeColor(style.stroke, '#3b82f6')}" stroke-width="${Math.max(1, scale).toFixed(2)}"${dashAttr} />`;
}
// Where each legend row and heading sits, walked identically by the canvas
// and the SVG so the two cannot disagree about a heading's height.
function legendRowLayout(items, layout, y, scale) {
  const rows = [];
  // Opt-in dense legend for detailed demo compositions. Keep the editor,
  // shared view, PNG and vector export on the same row spacing.
  const density = layout?.legendCompact ? 0.75 : 1;
  let rowY = y + 40 * scale;
  groupLegendItems(items, layout).forEach((group) => {
    if (group.heading) {
      rows.push({ heading: group.heading, y: rowY });
      rowY += LEGEND_ROW.headingPitch * scale * density;
    }
    group.items.forEach((item) => {
      rows.push({ item, y: rowY });
      rowY += LEGEND_ROW.pitch * scale * density;
    });
  });
  return rows;
}
// Entry rows past the panel's bottom edge, which the clip hides.
function legendOverflowRows(rows, bottom, scale) {
  return rows.filter((r) => r.item && r.y + LEGEND_ROW.pitch * scale * 0.75 > bottom);
}
// The legend as the export lays it out, for the preflight: rows the panel
// clips, and the label and heading sizes (1x px, before legendFontScale).
export function legendLayoutReport(scene) {
  const layout = scene.project.layout || {};
  const { legend } = getOverlayMetrics(scene); const items = layout.legendItems || [];
  if (layout.showLegend === false || !items.length || !legend?.width || !legend?.height) return null;
  const rows = legendRowLayout(items, layout, legend.top, 1);
  return { zone: legend, rows, hidden: legendOverflowRows(rows, legend.top + legend.height, 1), labelPx: 13, headingPx: LEGEND_ROW.headingFont };
}
async function drawLegendCanvas(ctx, scene, scale) {
  if (scene.project.layout?.showLegend === false) return;
  const st = studioLegend(scene), theme = st?.theme || getTheme(scene);
  const legendFont = `${scene.project.layout?.fonts?.legend || 'Inter'}, Arial, sans-serif`;
  const lfs = scene.project.layout?.legendFontScale ?? 1;
  const { legend } = getOverlayMetrics(scene); const items = scene.project.layout?.legendItems || []; if (!items.length || !legend?.width || !legend?.height) return;
  const x = legend.left * scale, y = legend.top * scale, w = legend.width * scale, h = legend.height * scale;
  if (st) paintCanvas(ctx, st.shell(legend), scale);
  else {
    if (!scene.project.layout?.legendTransparent) drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.panelFill, theme.panelBorder, scale);
    drawPanelAccentLeft(ctx, x, y, h, theme, scale);
  }
  const leftPad = theme.panelAccentLeft ? 20 : 16;
  // Clip legend content to zone bounds — matches CSS overflow:hidden in live preview
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
  ctx.fillStyle = theme.panelTitle; ctx.font = `${st ? 650 : 700} ${15 * scale * lfs}px ${legendFont}`; ctx.textBaseline = 'top'; ctx.fillText(scene.project.layout?.legendTitle || 'Legend', x + leftPad * scale, y + 14 * scale);
  const lp = (theme.panelAccentLeft ? 20 : 16) * scale;
  // Uploaded icons are images and have to be loaded before they can be drawn;
  // the vector pass keeps its own cache, but the legend runs after it.
  const icons = new Map();
  for (const item of items) {
    const uri = item?.style?.customMarkerDataUri;
    if (uri && !icons.has(uri)) icons.set(uri, await loadImage(uri).catch(() => null));
  }
  const rowsLaidOut = legendRowLayout(items, scene.project.layout, y, scale);
  // Never clip rows silently: the panel is clipped like the editor's, but a
  // row that falls outside it is reported with the export.
  const hiddenRows = legendOverflowRows(rowsLaidOut, y + h, scale).length;
  if (hiddenRows) warn(scene, 'legend-truncated', `${hiddenRows} legend row${hiddenRows === 1 ? '' : 's'} did not fit the legend panel`, 'enlarge it or switch the legend to compact', { bounds: legend });
  rowsLaidOut.forEach(({ heading, item, y: rowY }) => {
    if (heading) {
      if (st?.strip) paintCanvas(ctx, st.strip(legend, rowY, scale), scale);
      ctx.fillStyle = theme.mutedText || theme.bodyText;
      ctx.font = `${st ? st.headingWeight : 700} ${LEGEND_ROW.headingFont * scale * lfs}px ${legendFont}`;
      ctx.textBaseline = 'middle';
      if (st && 'letterSpacing' in ctx) ctx.letterSpacing = `${st.headingLs * scale * lfs}px`;
      ctx.fillText(String(heading).toUpperCase(), x + lp, rowY + (LEGEND_ROW.headingPitch / 2) * scale);
      if (st && 'letterSpacing' in ctx) ctx.letterSpacing = '0px';
      return;
    }
    {
      if (item.fx && scene.fx) {
        fxSwatch(scene, item, (x + lp) / scale, rowY / scale).canvas(ctx, scale);
      } else if (item.type === 'points') {
        const shape = item.markerShape || item.style?.markerShape || 'circle';
        const cx = x + lp + 8 * scale; const cy = rowY + LEGEND_ROW.markerCentreY * scale; const r = (item.swatchSize ? item.swatchSize / 2 : 5) * scale;
        const icon = icons.get(item.style?.customMarkerDataUri);
        ctx.save();
        if (icon) {
          const s = r * 2 * 1.4;
          ctx.drawImage(icon, cx - s / 2, cy - s / 2, s, s);
          ctx.restore();
        } else {
        // Legend policy: a point row shows the layer's real shape, fill and
        // border; its SIZE is normalised for readability (a fixed 10 px swatch,
        // or 8–18 px for classes sized by class) rather than the map size.
        const sym = resolvePointSymbol(item.style);
        if (isNearWhite(sym.stroke) && isNearWhite(sym.fill)) {
          drawCanvasMarkerShape(ctx, shape, cx, cy, r);
          ctx.strokeStyle = LIGHT_SWATCH_EDGE; ctx.lineWidth = Math.max(1, scale) + 1.5 * scale; ctx.stroke();
        }
        drawCanvasMarkerShape(ctx, shape, cx, cy, r);
        ctx.fillStyle = sym.fill;
        ctx.fill();
        ctx.strokeStyle = sym.stroke;
        ctx.lineWidth = Math.max(1, scale);
        ctx.stroke();
        ctx.restore();
        }
      } else if (item.type === 'line') {
        ctx.save();
        if (isNearWhite(item.style.stroke)) {
          ctx.strokeStyle = LIGHT_SWATCH_EDGE;
          ctx.lineWidth = Math.max(scale, (item.style.strokeWidth ?? 2) * 0.6 * scale) + 2 * scale;
          ctx.beginPath();
          ctx.moveTo(x + lp, rowY + LEGEND_ROW.lineY * scale);
          ctx.lineTo(x + lp + LEGEND_ROW.swatchW * scale, rowY + LEGEND_ROW.lineY * scale);
          ctx.stroke();
        }
        ctx.strokeStyle = item.style.stroke || '#3b82f6';
        ctx.lineWidth = Math.max(scale, (item.style.strokeWidth ?? 2) * 0.6 * scale);
        const dash = (item.style.dashArray || '').split(/[ ,]+/).filter(Boolean).map(Number);
        ctx.setLineDash(dash.length ? dash.map((d) => d * scale) : []);
        ctx.beginPath();
        ctx.moveTo(x + lp, rowY + LEGEND_ROW.lineY * scale);
        ctx.lineTo(x + lp + LEGEND_ROW.swatchW * scale, rowY + LEGEND_ROW.lineY * scale);
        ctx.stroke();
        ctx.restore();
      } else {
        const sy = rowY + LEGEND_ROW.swatchY * scale, sw = LEGEND_ROW.swatchW * scale, sh = LEGEND_ROW.swatchH * scale;
        ctx.save();
        // The map's own pattern tile for a hatched layer, started at the
        // swatch's corner as the editor and SVG swatches start theirs.
        const pattern = canvasFillPattern(ctx, item.style);
        if (pattern) {
          ctx.translate(x + lp, sy); ctx.fillStyle = pattern; ctx.fillRect(0, 0, sw, sh); ctx.translate(-(x + lp), -sy);
        } else {
          ctx.fillStyle = rgba(item.style.fill || '#93c5fd', item.style.fillOpacity ?? 0.22); ctx.fillRect(x + lp, sy, sw, sh);
        }
        ctx.strokeStyle = item.style.stroke || '#3b82f6'; ctx.lineWidth = Math.max(1, scale);
        ctx.setLineDash(legendDash(item.style, scale * 0.5));
        ctx.strokeRect(x + lp, sy, sw, sh);
        if (isNearWhite(item.style.stroke)) { ctx.setLineDash([]); ctx.strokeStyle = LIGHT_SWATCH_EDGE; ctx.lineWidth = scale; ctx.strokeRect(x + lp - scale, sy - scale, sw + 2 * scale, sh + 2 * scale); }
        ctx.restore();
      }
      ctx.fillStyle = theme.bodyText; ctx.font = `${13 * scale * lfs}px ${legendFont}`; ctx.textBaseline = 'middle'; ctx.fillText(fitText(ctx, item.label || 'Layer', w - lp - (LEGEND_ROW.labelX + 10) * scale), x + lp + LEGEND_ROW.labelX * scale, rowY + LEGEND_ROW.labelCentreY * scale);
    }
  });
  ctx.fillStyle = theme.mutedText || theme.bodyText; ctx.font = `${LEGEND_NOTE.font * scale}px ${legendFont}`; ctx.textBaseline = 'top';
  legendNote(scene, y + h, scale).forEach(([t, ty]) => ctx.fillText(t, x + lp, ty));
  ctx.restore();
}
// A standalone map's footer note in the legend (utils/legendCustomization.js legendNoteLines), lines and their
// tops, set at the bottom of the panel: the panel's height counts them (legendContentHeight).
function legendNote(scene, bottom, scale) {
  const lines = legendNoteLines(scene.project.layout || {});
  return lines.map((t, i) => [t, bottom - (12 + (lines.length - i) * LEGEND_NOTE.line) * scale]);
}

function drawNorthArrowCanvas(ctx, scene, scale) {
  if (scene.project.layout?.showNorthArrow === false) return;
  if (studioOn(scene.project.layout)) { drawStudioCanvas(ctx, scene, scale, 'north'); return; }
  const theme = getTheme(scene);
  const { northArrow } = getOverlayMetrics(scene);
  const x = northArrow.left * scale, y = northArrow.top * scale, w = northArrow.width * scale, h = northArrow.height * scale;
  const transparent = scene.project.layout?.northArrowTransparent;
  if (!transparent) {
    drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.northArrowFill, theme.panelBorder, scale);
    drawPanelAccentLeft(ctx, x, y, h, theme, scale);
  }

  // Same primitives the editing stage draws, so the PNG cannot disagree with
  // the preview about where the rose or its cardinal letters sit.
  const paint = (token) => (token === 'bg' ? theme.northArrowFill : theme.northArrowText);
  const shapes = northArrowShapes(scene.project.layout?.northArrowStyle || 'classic', w, h);

  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale);
  ctx.clip();
  ctx.translate(x, y);

  for (const shape of shapes) {
    ctx.save();
    if (shape.kind === 'polygon') {
      ctx.beginPath();
      shape.points.forEach(([px, py], i) => (i ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
      ctx.closePath();
      if (shape.fill) { ctx.globalAlpha = shape.opacity ?? 1; ctx.fillStyle = paint(shape.fill); ctx.fill(); ctx.globalAlpha = 1; }
      if (shape.stroke) { ctx.strokeStyle = paint(shape.stroke); ctx.lineWidth = shape.strokeWidth; ctx.lineJoin = 'round'; ctx.stroke(); }
    } else if (shape.kind === 'circle') {
      ctx.beginPath();
      ctx.arc(shape.cx, shape.cy, shape.r, 0, Math.PI * 2);
      if (shape.fill) { ctx.fillStyle = paint(shape.fill); ctx.fill(); }
      if (shape.stroke) {
        ctx.globalAlpha = shape.opacity ?? 1;
        ctx.strokeStyle = paint(shape.stroke); ctx.lineWidth = shape.strokeWidth; ctx.stroke();
        ctx.globalAlpha = 1;
      }
    } else if (shape.kind === 'line') {
      ctx.globalAlpha = shape.opacity ?? 1;
      ctx.beginPath(); ctx.moveTo(shape.x1, shape.y1); ctx.lineTo(shape.x2, shape.y2);
      ctx.strokeStyle = paint(shape.stroke); ctx.lineWidth = shape.strokeWidth; ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (shape.kind === 'text') {
      ctx.fillStyle = theme.northArrowText;
      ctx.font = `${shape.weight} ${shape.size}px ${NORTH_ARROW_FONT}`;
      ctx.textAlign = shape.anchor === 'start' ? 'left' : shape.anchor === 'end' ? 'right' : 'center';
      // The geometry gives an alphabetic baseline, which is what SVG uses too.
      ctx.textBaseline = 'alphabetic';
      ctx.fillText(shape.value, shape.x, shape.y);
      ctx.textAlign = 'left';
    }
    ctx.restore();
  }
  ctx.restore();
}
function pickScaleLabel(map) {
  return pickScaleBar(map);
}
function drawScaleBarCanvas(ctx, scene, scale) {
  if (scene.project.layout?.showScaleBar === false) return;
  if (studioOn(scene.project.layout)) { drawStudioCanvas(ctx, scene, scale, 'scale'); return; }
  const theme = getTheme(scene);
  const { scaleBar } = getOverlayMetrics(scene); const x = scaleBar.left * scale, y = scaleBar.top * scale, w = scaleBar.width * scale, h = scaleBar.height * scale, scaleState = pickScaleLabel(scene.map);
  // No plate by default. A scale bar is a mark on the map, not a card floating
  // over it — but without the plate it has to carry its own legibility, so the
  // bar and the label get a halo in the panel colour (matches .panel--transparent
  // .scale-bar on screen).
  const scaleTransparent = scene.project.layout?.scaleBarTransparent;
  if (!scaleTransparent) {
    drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.scaleFill, theme.panelBorder, scale);
    drawPanelAccentLeft(ctx, x, y, h, theme, scale);
  }
  // Center bar + label inside the panel (mirrors the editor's flex layout)
  const barH = 6 * scale, gap = 4 * scale, textH = 11 * scale;
  const caption = scene.project.layout?.showProjectionLabel ? projectionLabel(scene.project.layout, scene.map) : '';
  const capH = caption ? 13 * scale : 0;
  const barWidth = Math.min(scaleState.widthPx * scale, w - 24 * scale);
  const startY = y + (h - (barH + gap + textH + capH)) / 2;
  const barX = x + (w - barWidth) / 2;
  ctx.fillStyle = theme.scaleStroke; ctx.fillRect(barX, startY, barWidth / 2, barH);
  ctx.fillStyle = '#ffffff'; ctx.fillRect(barX + barWidth / 2, startY, barWidth / 2, barH);
  ctx.strokeStyle = theme.scaleStroke; ctx.lineWidth = Math.max(1, scale); ctx.strokeRect(barX, startY, barWidth, barH);
  const footerFont = `${scene.project.layout?.fonts?.footer || 'Inter'}, Arial, sans-serif`;
  // Three labels under the bar — 0, the midpoint, the end with its unit —
  // as the editor draws them.
  ctx.font = `${11 * scale}px ${footerFont}`; ctx.textBaseline = 'top';
  const labelY = startY + barH + gap;
  const labels = [['0', barX, 'left'], [scaleState.half, barX + barWidth / 2, 'center'], [scaleState.label, barX + barWidth, 'right']];
  if (scaleTransparent) {
    ctx.strokeStyle = theme.scaleFill; ctx.lineWidth = 3 * scale; ctx.lineJoin = 'round';
    labels.forEach(([t, lx, al]) => { ctx.textAlign = al; ctx.strokeText(t, lx, labelY); });
  }
  ctx.fillStyle = theme.bodyText;
  labels.forEach(([t, lx, al]) => { ctx.textAlign = al; ctx.fillText(t, lx, labelY); });
  if (caption) {
    ctx.font = `${9.5 * scale}px ${footerFont}`;
    if (scaleTransparent) ctx.strokeText(caption, x + w / 2, startY + barH + gap + textH + 2 * scale);
    ctx.fillStyle = theme.mutedText || theme.bodyText;
    ctx.fillText(caption, x + w / 2, startY + barH + gap + textH + 2 * scale);
  }
  ctx.textAlign = 'left';
}

function resolveReferenceBounds(bounds, insetMode) {
  const expand = insetMode === 'country' ? 7.2 : insetMode === 'regional_district' ? 2.15 : insetMode === 'secondary_zoom' ? 1.45 : 3.6;
  if (!bounds) return { minLng: -130, minLat: 20, maxLng: -60, maxLat: 62, label: insetMode === 'country' ? 'Country' : insetMode === 'regional_district' ? 'Regional' : insetMode === 'secondary_zoom' ? 'Secondary Zoom' : 'Province / State' };
  const cx = (bounds.minLng + bounds.maxLng) / 2; const cy = (bounds.minLat + bounds.maxLat) / 2;
  const halfW = Math.max(0.01, ((bounds.maxLng - bounds.minLng) / 2) * expand); const halfH = Math.max(0.01, ((bounds.maxLat - bounds.minLat) / 2) * expand);
  return { minLng: cx - halfW, minLat: cy - halfH, maxLng: cx + halfW, maxLat: cy + halfH, label: insetMode === 'country' ? 'Country' : insetMode === 'regional_district' ? 'Regional' : insetMode === 'secondary_zoom' ? 'Secondary Zoom' : 'Province / State' };
}
function normalizeInset(visibleBounds, referenceBounds) {
  if (!visibleBounds || !referenceBounds) return null;
  const width = referenceBounds.maxLng - referenceBounds.minLng || 1; const height = referenceBounds.maxLat - referenceBounds.minLat || 1; const pad = 10;
  return {
    x: pad + ((visibleBounds.minLng - referenceBounds.minLng) / width) * (100 - pad * 2),
    y: pad + ((referenceBounds.maxLat - visibleBounds.maxLat) / height) * (100 - pad * 2),
    w: ((visibleBounds.maxLng - visibleBounds.minLng) / width) * (100 - pad * 2),
    h: ((visibleBounds.maxLat - visibleBounds.minLat) / height) * (100 - pad * 2),
  };
}
function mercY(lat) {
  return Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360));
}

function projectToCanvas(lng, lat, refBbox, x, y, w, h, pad) {
  const [minLng, minLat, maxLng, maxLat] = refBbox;
  const rngW = maxLng - minLng || 1;
  const minMY = mercY(minLat), maxMY = mercY(maxLat);
  const rngH = maxMY - minMY || 1;
  return [
    x + pad + ((lng - minLng) / rngW) * (w - pad * 2),
    (y + h - pad) - ((mercY(lat) - minMY) / rngH) * (h - pad * 2),
  ];
}

function getAutoInsetRefBbox(region) {
  const [minLng, minLat, maxLng, maxLat] = region.bbox;
  const padFrac = 0.06;
  const dLng = (maxLng - minLng) * padFrac, dLat = (maxLat - minLat) * padFrac;
  return [minLng - dLng, minLat - dLat, maxLng + dLng, maxLat + dLat];
}

function fitRect(srcW, srcH, dstW, dstH) {
  const s = Math.min(dstW / srcW, dstH / srcH);
  const w = srcW * s, h = srcH * s;
  return { x: (dstW - w) / 2, y: (dstH - h) / 2, w, h };
}

function drawAutoInsetCanvas(ctx, innerX, innerY, innerW, innerH, scale, region, visibleBounds, colors = {}) {
  const pad = 6 * scale;
  const refBbox = getAutoInsetRefBbox(region);
  const [minLng, minLat, maxLng, maxLat] = refBbox;
  // Convert lng to radians to match Mercator Y units, then letterbox
  const lb = fitRect((maxLng - minLng) * Math.PI / 180, mercY(maxLat) - mercY(minLat), innerW, innerH);
  const lbX = innerX + lb.x, lbY = innerY + lb.y, lbW = lb.w, lbH = lb.h;
  const cBg = colors.bgFill || '#f0f4f8';
  const cRegion = colors.regionFill || '#dce8f5';
  const cStroke = colors.regionStroke || '#8aabcf';
  const cMarker = colors.markerColor || '#2563eb';

  // Background
  ctx.fillStyle = cBg;
  ctx.fillRect(innerX, innerY, innerW, innerH);

  // Province/state silhouette
  ctx.fillStyle = cRegion;
  ctx.strokeStyle = cStroke;
  ctx.lineWidth = 0.8 * scale;
  region.coordinates.forEach(ring => {
    if (ring.length < 2) return;
    ctx.beginPath();
    ring.forEach(([lng, lat], i) => {
      const [px, py] = projectToCanvas(lng, lat, refBbox, lbX, lbY, lbW, lbH, pad);
      if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
    });
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });

  // Project location marker
  if (visibleBounds) {
    const [mx1, my1] = projectToCanvas(visibleBounds.minLng, visibleBounds.maxLat, refBbox, lbX, lbY, lbW, lbH, pad);
    const [mx2, my2] = projectToCanvas(visibleBounds.maxLng, visibleBounds.minLat, refBbox, lbX, lbY, lbW, lbH, pad);
    const rx = Math.min(mx1, mx2), ry = Math.min(my1, my2);
    const rw = Math.max(4 * scale, Math.abs(mx2 - mx1)), rh = Math.max(4 * scale, Math.abs(my2 - my1));
    ctx.fillStyle = cMarker + '40';
    ctx.strokeStyle = cMarker;
    ctx.lineWidth = 1.2 * scale;
    ctx.beginPath();
    ctx.rect(Math.max(lbX + pad, rx), Math.max(lbY + pad, ry), rw, rh);
    ctx.fill();
    ctx.stroke();
    const dotX = Math.max(lbX + pad + 3 * scale, Math.min(lbX + lbW - pad - 3 * scale, rx + rw / 2));
    const dotY = Math.max(lbY + pad + 3 * scale, Math.min(lbY + lbH - pad - 3 * scale, ry + rh / 2));
    ctx.beginPath();
    ctx.arc(dotX, dotY, 3.5 * scale, 0, Math.PI * 2);
    ctx.fillStyle = cMarker;
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.2 * scale;
    ctx.fill();
    ctx.stroke();
  }
}

function autoInsetSvg(innerX, innerY, innerW, innerH, scale, region, visibleBounds, colors = {}) {
  const pad = 6 * scale;
  const refBbox = getAutoInsetRefBbox(region);
  const [minLng, minLat, maxLng, maxLat] = refBbox;
  // Convert lng to radians to match Mercator Y units, then letterbox
  const lb = fitRect((maxLng - minLng) * Math.PI / 180, mercY(maxLat) - mercY(minLat), innerW, innerH);
  const lbX = innerX + lb.x, lbY = innerY + lb.y, lbW = lb.w, lbH = lb.h;
  const project = (lng, lat) => projectToCanvas(lng, lat, refBbox, lbX, lbY, lbW, lbH, pad);
  const cBg = colors.bgFill || '#f0f4f8';
  const cRegion = colors.regionFill || '#dce8f5';
  const cStroke = colors.regionStroke || '#8aabcf';
  const cMarker = colors.markerColor || '#2563eb';

  const paths = region.coordinates.map(ring => {
    if (ring.length < 2) return '';
    const pts = ring.map(([lng, lat]) => { const [px, py] = project(lng, lat); return `${px.toFixed(1)},${py.toFixed(1)}`; });
    return `<path d="M ${pts.join(' L ')} Z" fill="${cRegion}" stroke="${cStroke}" stroke-width="${0.8 * scale}" />`;
  }).join('');

  let markerSvg = '';
  if (visibleBounds) {
    const [mx1, my1] = project(visibleBounds.minLng, visibleBounds.maxLat);
    const [mx2, my2] = project(visibleBounds.maxLng, visibleBounds.minLat);
    const rx = Math.max(lbX + pad, Math.min(mx1, mx2));
    const ry = Math.max(lbY + pad, Math.min(my1, my2));
    const rw = Math.max(4 * scale, Math.abs(mx2 - mx1));
    const rh = Math.max(4 * scale, Math.abs(my2 - my1));
    const dotX = Math.max(lbX + pad + 3 * scale, Math.min(lbX + lbW - pad - 3 * scale, rx + rw / 2));
    const dotY = Math.max(lbY + pad + 3 * scale, Math.min(lbY + lbH - pad - 3 * scale, ry + rh / 2));
    markerSvg = `<rect x="${rx}" y="${ry}" width="${rw}" height="${rh}" fill="${cMarker}" fill-opacity="0.25" stroke="${cMarker}" stroke-width="${1.2 * scale}" /><circle cx="${dotX}" cy="${dotY}" r="${3.5 * scale}" fill="${cMarker}" stroke="#ffffff" stroke-width="${1.2 * scale}" />`;
  }

  return `<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" fill="${cBg}" />${paths}${markerSvg}`;
}

function drawInsetBackdropCanvas(ctx, x, y, w, h, scale) {
  const lg = ctx.createLinearGradient(x, y, x + w, y + h); lg.addColorStop(0, '#f8fafc'); lg.addColorStop(1, '#eef3f8');
  ctx.fillStyle = lg; drawRoundedRect(ctx, x, y, w, h, 8 * scale); ctx.fill(); ctx.strokeStyle = '#d3dce8'; ctx.stroke();
  const mapPoint = (px, py) => [x + (px / 100) * w, y + (py / 100) * h];
  const areas = [
    [[12,20],[20,12],[35,10],[45,16],[55,22],[60,30],[72,32],[82,34],[88,40],[88,52],[76,78],[62,82],[36,88],[22,82],[10,54],[8,30]],
    [[20,26],[28,20],[38,20],[45,24],[52,28],[57,32],[65,34],[70,36],[78,46],[76,58],[68,62],[46,72],[32,70],[18,64],[14,48],[14,34]],
  ];
  ['#eef3f8','#f4f7fa'].forEach((fill, idx) => {
    ctx.beginPath(); areas[idx].forEach((pt, i) => { const [px, py] = mapPoint(pt[0], pt[1]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.closePath(); ctx.fillStyle = fill; ctx.fill(); ctx.strokeStyle = '#c9d4df'; ctx.lineWidth = 0.8 * scale; ctx.stroke();
  });
  const roads = [
    [[14,62],[28,55],[45,56],[60,48],[82,36],[92,28]],
    [[22,15],[30,30],[33,48],[28,84]],
  ];
  ctx.strokeStyle = '#cfd8e3'; ctx.lineWidth = 1.4 * scale; roads.forEach((line) => { ctx.beginPath(); line.forEach((pt, i) => { const [px, py] = mapPoint(pt[0], pt[1]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.stroke(); });
  ctx.strokeStyle = '#b5d8f7'; ctx.lineWidth = 1.8 * scale; ctx.beginPath(); [[8,44],[18,36],[28,42],[38,36],[58,26],[70,36],[88,62],[95,56]].forEach((pt, i) => { const [px, py] = mapPoint(pt[0], pt[1]); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py); }); ctx.stroke();
}
/**
 * Draw the satellite locator inset by capturing the tiles already on screen.
 *
 * The same getTileImages() the main map export uses, pointed at the inset's own
 * container. Reusing it is the whole design: an inset that renders from a
 * second, independent tile pipeline is an inset that will eventually disagree
 * with what the editor showed, and the export is the artefact the client sees.
 *
 * Returns false when there is nothing to draw, so the caller can fall back to
 * the vector locator rather than leaving a blank panel in the PDF.
 */
// Turn a live Leaflet overlay <svg> into a data URI that rasterises to the same
// picture, in the same place, as the one on screen.
//
// Exported because it is the part that can be wrong invisibly. Leaflet offsets
// this element TWICE over: an inline transform that moves the element, and a
// matching viewBox origin that moves the drawing inside it. On the page those
// compose into a single offset — the transform moves the box, the viewBox moves
// the contents within it.
//
// Rasterised on its own the clone has no box to move, so a retained transform
// shifts the contents a SECOND time. The symptom is an export whose outline and
// marker sit about a tenth of a panel away from the imagery they describe,
// while the imagery itself is fine — and a locator whose marker is not on the
// ground it marks is worse than no locator. The caller positions the image from
// the measured rect, so the element-level transform has no job left here.
export function serializeOverlaySvg(svg, width, height) {
  const clone = svg.cloneNode(true);
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.style.removeProperty('transform');
  clone.style.removeProperty('-webkit-transform');
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(new XMLSerializer().serializeToString(clone))}`;
}

async function drawSatelliteInsetCanvas(ctx, x, y, w, h, scale, scene = null, radius = 8) {
  const container = document.querySelector(SATELLITE_INSET_SELECTOR);
  if (!container) return false;
  const rect = container.getBoundingClientRect();
  if (!rect.width || !rect.height) return false;

  const tiles = getTileImages(container);
  if (!tiles.length) return false;

  // Container pixels → export pixels. The inset panel keeps its aspect ratio on
  // screen, so a single factor is right for both axes. Tiles come back in the
  // container's logical px; ss converts the overlay's screen rects to match.
  const ss = screenScale(container);
  const k = w / (rect.width / ss);

  ctx.save();
  drawRoundedRect(ctx, x, y, w, h, radius * scale);
  ctx.clip();

  let drew = 0;
  for (const tile of tiles) {
    const img = await loadImage(tile.href, 'anonymous').catch(() => null);
    if (!img) continue;
    ctx.globalAlpha = tile.opacity;
    ctx.drawImage(img, x + tile.x * k, y + tile.y * k, tile.width * k, tile.height * k);
    drew += 1;
  }
  ctx.globalAlpha = 1;

  // The vector overlays — jurisdiction outline and project marker — are
  // captured WHOLE, by serialising Leaflet's overlay <svg> and drawing it as an
  // image. getTileImages only collects the tile pane, so without this the
  // export is an aerial photograph with no indication of where anything is.
  //
  // An earlier version took the FIRST path in the pane and drew a rectangle
  // around its bounding box. That worked while the only overlay was a single
  // extent rectangle, and broke silently the moment the outline and the marker
  // were added: it started drawing a box around the province's bounding box and
  // dropping both of the things worth showing. Reproducing shapes one at a time
  // is a standing invitation to that bug, so nothing here knows or cares what
  // the overlays are — whatever Leaflet drew is what gets exported.
  const svg = container.querySelector('.leaflet-overlay-pane svg');
  if (svg) {
    const sb = svg.getBoundingClientRect();
    if (sb.width > 0 && sb.height > 0) {
      const uri = serializeOverlaySvg(svg, sb.width / ss, sb.height / ss);
      const overlay = await loadImage(uri).catch(() => null);
      if (overlay) {
        ctx.drawImage(
          overlay,
          x + ((sb.left - rect.left) / ss) * k, y + ((sb.top - rect.top) / ss) * k,
          (sb.width / ss) * k, (sb.height / ss) * k,
        );
      } else {
        warn(scene, 'asset-missing', 'satellite inset outline could not be embedded', '', { elementId: 'inset' });
      }
    }
  }

  ctx.restore();
  if (!drew) {
    warn(scene, 'imagery-tile-failed', 'satellite inset tiles could not be embedded', '', { elementId: 'inset' });
    return false;
  }
  return true;
}

async function drawInsetCanvas(ctx, scene, scale) {
  const zone = getOverlayMetrics(scene).inset; if (!zone || !zone.width || !zone.height) return;
  if (studioOn(scene.project.layout)) { await drawStudioCanvas(ctx, scene, scale, 'inset'); return; }
  const x = zone.left * scale, y = zone.top * scale, w = zone.width * scale, h = zone.height * scale;
  const theme = getTheme(scene);
  drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.insetFill, theme.insetBorder, scale);
  const { insetImage, insetMode, autoInsetRegion, insetTitle, insetLabel } = scene.project.layout || {};
  ctx.fillStyle = theme.insetTitle; ctx.font = `700 ${12 * scale}px Arial`; ctx.textBaseline = 'top'; ctx.fillText(insetTitle || 'Project Locator', x + 12 * scale, y + 10 * scale);
  const innerX = x + 10 * scale, innerY = y + 30 * scale, innerW = w - 20 * scale, innerH = h - 56 * scale;
  const customInset = insetMode === 'custom_image' && insetImage;
  if (customInset) {
    const img = await new Promise((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = reject; el.src = insetImage; }).catch(() => { warn(scene, 'asset-missing', 'inset image could not be embedded', '', { elementId: 'inset', bounds: zone }); return null; });
    if (img) { ctx.save(); drawRoundedRect(ctx, innerX, innerY, innerW, innerH, 8 * scale); ctx.clip(); const lb = fitRect(img.naturalWidth || innerW, img.naturalHeight || innerH, innerW, innerH); ctx.drawImage(img, innerX + lb.x, innerY + lb.y, lb.w, lb.h); ctx.restore(); }
    return;
  }
  if (insetMode === 'satellite_locator') {
    const ok = await drawSatelliteInsetCanvas(ctx, innerX, innerY, innerW, innerH, scale, scene);
    if (ok) {
      ctx.fillStyle = theme.insetMuted; ctx.font = `${11 * scale}px Arial`; ctx.textBaseline = 'alphabetic';
      // Same fallback chain the preview uses in LocatorInset: the detected
      // region's name, then a generic label. Without this a preview reading
      // "British Columbia" exported as "Satellite locator".
      ctx.fillText(insetLabel || autoInsetRegion?.name || 'Satellite locator', x + 12 * scale, y + h - 10 * scale);
      return;
    }
    // Fall through to the vector locator rather than leaving the panel empty.
  }
  const { contextBounds: bounds, markerBounds } = locatorBounds(scene.project.layers, scene.project.layout);
  if (autoInsetRegion) {
    const insetColors = { bgFill: scene.project.layout?.insetBgFill, regionFill: scene.project.layout?.insetRegionFill, regionStroke: scene.project.layout?.insetRegionStroke, markerColor: scene.project.layout?.insetMarkerColor };
    drawAutoInsetCanvas(ctx, innerX, innerY, innerW, innerH, scale, autoInsetRegion, markerBounds, insetColors);
    ctx.fillStyle = theme.insetMuted; ctx.font = `${11 * scale}px Arial`; ctx.textBaseline = 'alphabetic'; ctx.fillText(insetLabel || autoInsetRegion.name, x + 12 * scale, y + h - 10 * scale);
    return;
  }
  const ref = resolveReferenceBounds(bounds, insetMode); const marker = normalizeInset(markerBounds, ref);
  drawInsetBackdropCanvas(ctx, innerX, innerY, innerW, innerH, scale);
  if (marker) { const mx = Math.max(innerX + 8 * scale, innerX + (marker.x / 100) * innerW), my = Math.max(innerY + 8 * scale, innerY + (marker.y / 100) * innerH), mw = Math.max(8 * scale, Math.max(10 * scale, (marker.w / 100) * innerW)), mh = Math.max(8 * scale, Math.max(10 * scale, (marker.h / 100) * innerH)); ctx.fillStyle = 'rgba(96,165,250,0.16)'; drawRoundedRect(ctx, mx, my, mw, mh, 2 * scale); ctx.fill(); ctx.strokeStyle = '#2563eb'; ctx.lineWidth = 1.5 * scale; ctx.stroke(); ctx.beginPath(); ctx.arc(Math.min(innerX + innerW - 8 * scale, Math.max(innerX + 8 * scale, mx + mw / 2)), Math.min(innerY + innerH - 8 * scale, Math.max(innerY + 8 * scale, my + mh / 2)), 3.2 * scale, 0, Math.PI * 2); ctx.fillStyle = '#0f2c56'; ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 1.2 * scale; ctx.fill(); ctx.stroke(); }
  ctx.fillStyle = theme.insetMuted; ctx.font = `${11 * scale}px Arial`; ctx.textBaseline = 'alphabetic'; ctx.fillText(insetLabel || ref.label, x + 12 * scale, y + h - 10 * scale);
}
// ── Studio (utils/studioCards.js) ──────────────────────────────────────────────
// The Studio look's title, scale, north and locator cards, laid out once as primitives and painted here as the
// editor stage (components/StudioCard.jsx) draws them.
const studioOpts = (scene) => ({ metresPerPx: studioMetresPerPx(scene.map), datum: projectionLabel(scene.project.layout || {}, scene.map) });
// The satellite locator's marker where the inset placed it (SatelliteInset stamps it on its element), in the
// card's picture area.
function satelliteMarker(area) {
  const el = typeof document !== 'undefined' ? document.querySelector(SATELLITE_INSET_SELECTOR) : null;
  const [x, y] = String(el?.dataset?.marker || '').split(',').map(Number), r = el?.getBoundingClientRect?.();
  if (!r?.width || !Number.isFinite(x) || !Number.isFinite(y)) return null;
  const k = area.w / (r.width / screenScale(el));
  return { x: x * k, y: y * k };
}
export function studioInsetOpts(layout, layers, zone) {
  const { markerBounds: bounds } = locatorBounds(layers, layout);
  const mode = layout.insetMode === 'custom_image' ? (layout.insetImage ? 'image' : null) : layout.insetMode === 'satellite_locator' ? 'satellite' : 'region';
  return { mode, image: layout.insetImage, region: layout.autoInsetRegion, bounds, marker: mode === 'satellite' ? satelliteMarker(insetArea(layout, zone)) : null };
}
export function studioPrims(scene, kind) {
  const layout = scene.project.layout || {}, z = getOverlayMetrics(scene), home = studioScaleHome(layout);
  const zone = z[{ title: 'title', scale: 'scaleBar', north: 'northArrow', inset: 'inset' }[kind]];
  if (!zone?.width || !zone.height) return [];
  const b = { x: zone.left, y: zone.top, w: zone.width, h: zone.height };
  if (kind === 'title') return titleCardPrims(layout, b, studioOpts(scene));
  if (kind === 'scale') return home === 'title' ? [] : scaleCardPrims(layout, b, studioOpts(scene));
  if (kind === 'north') return home === 'apart' ? northCardPrims(layout, b) : [];
  return insetCardPrims(layout, b, studioInsetOpts(layout, scene.project.layers, b));
}
// The label halo's SVG stroke (paint-order puts it under the fill), or nothing.
const haloSvg = (halo, scale) => (halo ? ` stroke="${escapeXml(halo.color)}" stroke-opacity="${halo.opacity}" stroke-width="${halo.width * scale}" stroke-linejoin="round" paint-order="stroke"` : '');
// Studio's legend: its card and the colours its text takes (the rows are the legend's own); null otherwise.
function studioLegend(scene) {
  const layout = scene.project.layout || {};
  if (!studioOn(layout)) return null;
  const c = studioCard(layout, 'legend'), atlas = layout.themeId === 'atlas', pal = atlas ? atlasPalette(layout) : null;
  return {
    theme: { ...getTheme(scene), panelTitle: c.head, bodyText: c.ink, mutedText: atlas ? pal.deep : c.muted, panelAccentLeft: c.accent === 'left' ? c.accentColor : null },
    headingLs: LEGEND_ROW.headingFont * (atlas ? 0.12 : 0.08),
    headingWeight: atlas ? 700 : 600,
    shell: (z) => cardShell(c, z.left, z.top, z.width, z.height),
    // Atlas: each group heading sits on a small strip in the accent's tint, as the editor's CSS draws it.
    strip: atlas ? (z, rowY, scale) => {
      const pitch = LEGEND_ROW.headingPitch * (layout.legendCompact ? 0.75 : 1);
      return [{ t: 'rect', x: z.left + 10, y: rowY / scale + 1, w: z.width - 20, h: pitch - 2, r: 3, fill: tint(pal.accent, 0.26), opacity: 1 }];
    } : null,
  };
}
// Studio's results cards (boxed and leader callouts): the card's radius, shadow and accent bar on the callout's
// own colours, or dark paper with white text when the card is set dark. b is in export px.
function studioCallout(scene) {
  const layout = scene.project.layout || {};
  if (!studioOn(layout)) return null;
  const c = studioCard(layout, 'callout'), dark = c.tone === 'dark';
  return { c, dark, shell: (b, fill, scale) => cardShell(dark ? c : { ...c, fill }, b.left / scale, b.top / scale, b.width / scale, b.height / scale) };
}
function drawStudioCanvas(ctx, scene, scale, kind) {
  return paintCanvas(ctx, studioPrims(scene, kind), scale, {
    loadImage: (src) => loadImage(src),
    onMissing: () => warn(scene, 'asset-missing', 'inset image could not be embedded', '', { elementId: 'inset' }),
    slot: (p) => drawSatelliteInsetCanvas(ctx, p.x * scale, p.y * scale, p.w * scale, p.h * scale, scale, scene, p.r),
  });
}
function renderStudioSvg(scene, scale, svgDefs, kind, satelliteImage = null) {
  const prims = studioPrims(scene, kind);
  return prims.length ? `<g id="em-studio-${kind}" class="em-panel">${paintSvg(prims, scale, svgDefs, { slot: () => satelliteImage })}</g>` : '';
}

// ── Drill plan (utils/drillPlan.js) ──────────────────────────────────────────
// A map with a drill plan (project.drillPlan) gets its traces, bars, collars and pills over the data layers and
// its tags and cards over the annotations, laid out as the editor stage lays them out. Without one, nothing is
// loaded and nothing is drawn.
async function drillPlanFor(scene) {
  const plan = scene.project?.drillPlan;
  if (!plan?.holes?.length || !scene.map) return null;
  const { planLayout, mapView } = await import('../utils/drillPlan.js');
  return planLayout(plan, mapView(scene.map, scene.width, scene.height, getOverlayMetrics(scene), scene.project.layout || {}));
}

// ── Geology and label styling (utils/geoStyle.js) ────────────────────────────────────────────────────────
// Layers with fx are drawn by the styling module, under the plain data layers (as the editor stacks them), their
// labels over every data layer, the wash over the basemap; legend rows of such layers get swatches in their real
// style. A map using none of it loads nothing and draws exactly as before.
async function fxFor(scene) {
  const layout = scene.project.layout || {};
  const layers = (scene.project.layers || []).filter((l) => l.fx && l.visible !== false && l.geojson);
  if (!layers.length && !layout.claimKey && layout.propertyBoundaryOutline !== true && !layout.wash && !(layout.legendItems || []).some((i) => i.fx)) return null;
  const mod = await import('../utils/geoStyle.js');
  const out = { mod, wash: mod.washPrims(layout.wash, scene.width, scene.height), band: [], boundary: [], labels: [], overlaps: [] };
  if ((layers.length || layout.claimKey || layout.propertyBoundaryOutline === true) && scene.map) {
    const keyMod = layout.claimKey ? await import('../utils/claimKeyComposition.js') : null;
    const panels = panelObstacles(getOverlayMetrics(scene), layout);
    const view = mod.mapView(scene.map, scene.width, scene.height, {
      obstacles: keyMod ? keyMod.claimKeyObstacles(scene.project, scene.map, panels) : panels, family: layout.fonts?.label || 'Inter',
      frame: getMapFrame(layout, { width: scene.width, height: scene.height }, { sidebarFrac: scene.template?.sidebarFrac }),
      pills: mod.pillsFor(layout),
    });
    const entries = layers.map((layer) => ({ layer, features: featureCollectionFeatures(getLayerGeojson(layer)), styleOf: (f) => getFeatureStyle(scene.template, layer, f) }));
    Object.assign(out, keyMod ? keyMod.claimKeyComposition(entries, view, scene.project) : mod.fxScene(entries, view));
    if (layout.propertyBoundaryOutline === true) {
      const { propertyBoundaryScene } = await import('../utils/propertyBoundaryScene.js');
      const boundary = propertyBoundaryScene(scene.project,view,{ template: scene.template });
      out.boundary = boundary.primitives;
      if (!boundary.ok) warn(scene, 'property-boundary', `Property boundary unavailable: ${boundary.reason}`, 'check the selected property geometry or disable its exterior emphasis');
    }
    if (out.claimKey && (!out.claimKey.ok || out.claimKey.omitted)) warn(scene, 'claim-key', out.claimKey.ok ? `${out.claimKey.omitted} claims have no located reference in this view` : `Claim key unavailable: ${out.claimKey.reason}`, 'zoom or move map furniture, or rebuild the key after changing its source');
    // Labels over a results card are reported too (the cards are placed as the export places them).
    const cards = placeCallouts({ ...scene, exportContext: null }, 1).map((c) => ({ key: 'a callout', left: c.left, top: c.top, width: c.width, height: c.height }));
    out.placed.forEach((p) => {
      const over = cards.filter((c) => mod.boxesOverlap(p.box, c));
      if (!over.length) return;
      const o = out.overlaps.find((x) => x.label === p.text && x.box === p.box);
      if (o) o.with.push('a callout'); else out.overlaps.push({ label: p.text, with: ['a callout'], box: p.box });
    });
    if (out.overlaps.length) {
      const what = [...new Set(out.overlaps.flatMap((o) => o.with))].slice(0, 3).join(', ');
      warn(scene, 'label-overlap', `${out.overlaps.length} map label${out.overlaps.length === 1 ? '' : 's'} overlap${out.overlaps.length === 1 ? 's' : ''} ${what}`, 'move the label along its line, turn it, or move the panel', out.overlaps.length === 1 ? { bounds: out.overlaps[0].box } : {});
    }
  }
  return out;
}
/** For the publication check: lays the map labels out as the export would, which reports any overlap. */
export async function mapLabelOverlaps(scene) { await fxFor(scene); }
const fxSvg = (scene, prims, id, scale, svgDefs) => (scene.fx && prims?.length ? `<g id="${id}">${scene.fx.mod.paintFxSvg(prims, scale, svgDefs, { prefix: id, W: scene.width, H: scene.height })}</g>` : '');

// The footer exactly as the editor shows it: hidden when switched off or on the
// NI 43-101 template (whose title block carries the source), and at the height
// the user dragged it to. Export used to check only that footer TEXT existed,
// so a hidden footer's stale note ("Oval is indicative only") still printed.
export function exportFooterBox(scene) {
  const layout = scene.project.layout || {};
  const templateId = scene.template?.id || layout.templateId;
  if (!layout.footerText || layout.footerEnabled === false || templateId === 'ni_43101_technical' || noteInLegend(layout)) return null; // a standalone map's note is in the legend
  const zones = getOverlayMetrics(scene), zone = zones.footer?.width && zones.footer.height ? zones.footer : templateId !== 'side_panel' && freeFooter(scene, zones);
  if (!zone) return null;
  const height = layout.footerHeightPx || zone.height, lines = footerLines(layout, zone.width, height);
  // A note longer than the strip holds goes with the source credit (creditLinesFor) instead of overflowing it.
  return lines && { left: zone.left, top: zone.top, width: zone.width, height, text: layout.footerText, lines };
}
// The standard layout collapses its footer strip where it would meet the legend, scale bar or north arrow (with the
// legend at the bottom left it always did, so the note never reached the export). The export then takes the free
// stretch of the bottom edge between the bottom corners' cards, as wide as the note needs (6 px a character), at
// least 160 px; with none, the note goes with the source credit. Export only: the editor's strip is unchanged.
function freeFooter(scene, zones) {
  const layout = scene.project.layout || {}, W = scene.width, top = zones.footer?.top, m = layout.safeMargins || {};
  if (!Number.isFinite(top) || !top) return null;
  const low = ['legend', 'scaleBar', 'northArrow', 'inset', 'logo', 'title'].map((k) => zones[k]).filter((b) => b?.width && b.height && b.top + b.height > top);
  const lo = Math.max(m.left ?? 22, ...low.filter((b) => b.left + b.width / 2 < W / 2).map((b) => b.left + b.width + 10));
  const hi = Math.min(W - (m.right ?? 22), ...low.filter((b) => b.left + b.width / 2 >= W / 2).map((b) => b.left - 10));
  return hi - lo >= 160 && { top, left: lo, width: Math.min(Math.max(440, String(layout.footerText).length * 6 + 28), hi - lo), height: 42 };
}
// The footer note wrapped to its strip (12 px text, 12 px padding each side), measured in the footer font where a
// canvas can measure, else estimated; null when it needs more lines than the strip's height holds (at least two).
const FOOTER_LINE = 14;
let measureCtx;
function footerLines(layout, width, height) {
  measureCtx ??= typeof OffscreenCanvas === 'undefined' ? null : new OffscreenCanvas(1, 1).getContext('2d');
  const font = `12px ${layout.fonts?.footer || 'Inter'}, Arial, sans-serif`, room = width - 24;
  const fits = measureCtx ? (t) => { measureCtx.font = font; return measureCtx.measureText(t).width <= room; } : (t) => t.length * 6 <= room;
  const lines = fits(layout.footerText) ? [layout.footerText] : wrapWords(layout.footerText, fits);
  return lines.length <= Math.max(2, Math.floor((height - 10) / FOOTER_LINE)) ? lines : null;
}
// Words into lines, each as long as fits(line) allows (a word too long for any line keeps a line of its own).
function wrapWords(text, fits) {
  const out = []; let line = '';
  String(text || '').split(/\s+/).filter(Boolean).forEach((w) => { const next = line ? `${line} ${w}` : w; if (line && !fits(next)) { out.push(line); line = w; } else line = next; });
  if (line) out.push(line);
  return out;
}
// Line i of n, centred on the strip's middle.
const footerLineY = (box, i, scale) => box.top * scale + box.height * scale / 2 + (i - (box.lines.length - 1) / 2) * FOOTER_LINE * scale;
function drawFooterCanvas(ctx, scene, scale) {
  const theme = getTheme(scene);
  const box = exportFooterBox(scene); if (!box) return; const x = box.left * scale, y = box.top * scale, w = box.width * scale, h = box.height * scale;
  drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.footerFill, theme.panelBorder, scale);
  ctx.fillStyle = theme.footerText; ctx.font = `${12 * scale}px ${scene.project.layout?.fonts?.footer || 'Inter'}, Arial, sans-serif`; ctx.textBaseline = 'middle';
  box.lines.forEach((t, i) => ctx.fillText(t, x + 12 * scale, footerLineY(box, i, scale)));
}

// The same placement the editor draws (utils/calloutLayout.js
// resolveCalloutBoxes), scaled. Export used to run its own copy of the stacking
// loop without the editor's edge clamping, so boxes the editor kept apart near
// the frame edge could overlap in the PNG.
// Panels (legend, inset, logo, title…) are obstacles for automatic cards, the
// same zones the editor passes, and any card still overlapping one is reported.
export function placeCallouts(scene, scale) {
  const layout = scene.project.layout || {};
  const obstacles = panelObstacles(getOverlayMetrics(scene), layout);
  // A project saved before the scored layout (no layoutAlgorithm) keeps the
  // legacy placement, and one saved with layout 2 keeps layout 2's, until the
  // user runs Auto-arrange, as in the editor.
  const resolve = layout.layoutAlgorithm >= 2 ? resolveScoredBoxes : resolveCalloutBoxes;
  const placed = resolve(scene.project.callouts || [], scene.map, { obstacles, algorithm: layout.layoutAlgorithm, font: layout.fonts?.callout });
  const colliding = placed.filter((c) => c.collidesWith?.length);
  if (colliding.length) {
    const what = [...new Set(colliding.flatMap((c) => c.collidesWith))].slice(0, 3).join(', ');
    warn(scene, 'callout-collision', `${colliding.length} callout${colliding.length === 1 ? '' : 's'} overlap${colliding.length === 1 ? 's' : ''} ${what}`, `drag ${colliding.length === 1 ? 'it' : 'them'} clear or move the panel`, colliding.length === 1 ? { elementId: colliding[0].id, bounds: colliding[0] } : {});
  }
  return placed.map((c) => ({
    ...c, left: c.left * scale, top: c.top * scale, width: c.width * scale, height: c.height * scale,
    anchorPx: { x: c.anchorPx.x * scale, y: c.anchorPx.y * scale },
  }));
}
// A placed callout back in composition px (placeCallouts scales them for the canvas and the SVG).
function unscaleBox(c, scale) {
  return { ...c, left: c.left / scale, top: c.top / scale, width: c.width / scale, height: c.height / scale, anchorPx: { x: c.anchorPx.x / scale, y: c.anchorPx.y / scale } };
}
export function fitText(ctx, text, maxWidth) {
  if (!text || ctx.measureText(text).width <= maxWidth) return text;
  let t = text;
  while (t.length > 0 && ctx.measureText(t + '…').width > maxWidth) t = t.slice(0, -1);
  return t + '…';
}

// The leader path, arrowhead and anchor mark come from shared/leaderGeometry.js,
// the same geometry the editor overlay and the SVG draw.
function drawCalloutLeaderCanvas(ctx, c, scale) {
  if (c.type === 'tag' || (c.type !== 'leader' && c.type !== 'boxed' && !c.pushLeader)) return;
  const g = leaderGeometry(c.anchorPx, c, c.style?.leaderShape, scale);
  const color = c.style?.border || '#102640';
  ctx.beginPath(); ctx.moveTo(g.start.x, g.start.y);
  if (g.bend && g.curve) ctx.quadraticCurveTo(g.bend.x, g.bend.y, g.end.x, g.end.y);
  else { if (g.bend) ctx.lineTo(g.bend.x, g.bend.y); ctx.lineTo(g.end.x, g.end.y); }
  ctx.strokeStyle = color; ctx.lineWidth = 1.4 * scale; ctx.setLineDash(c.type === 'leader' ? [5 * scale, 3 * scale] : []); ctx.stroke();
  if (c.style?.arrowhead) {
    const head = arrowheadPoints(leaderTangentFrom(g), g.start, 9 * scale);
    ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(head[0].x, head[0].y); ctx.lineTo(head[1].x, head[1].y); ctx.lineTo(head[2].x, head[2].y); ctx.closePath();
    ctx.fillStyle = color; ctx.fill();
  }
  ctx.setLineDash([]);
  const mark = anchorMark(c.style);
  if (mark) {
    ctx.beginPath(); ctx.arc(g.start.x, g.start.y, mark.r * scale, 0, Math.PI * 2);
    if (mark.filled) { ctx.fillStyle = color; ctx.fill(); } else { ctx.strokeStyle = color; ctx.stroke(); }
  }
}

// A card's text as the canvas sets it: wrapped lines, block heights and the
// height the card grows to. Shared with the preflight, which measures with the
// same ctx.measureText so its overflow findings match the PNG.
export function calloutCardMetrics(ctx, c, scale, calloutFont, hasLogo) {
  const fontSize = (c.style?.fontSize || 12) * scale;
  const subtextSize = Math.max(9, (c.style?.fontSize || 12) - 2) * scale;
  const paddingX = (c.style?.paddingX ?? Math.max(4, Math.min(10, (c.width || 160) * 0.06))) * scale;
  // A plain callout is transparent but padded like any card, as in the
  // editor (CalloutsOverlay) and estimateBox.
  const maxTextW = c.width - paddingX * 2;
  ctx.font = `700 ${fontSize}px ${calloutFont}`;
  const titleLines = wrapText(ctx, c.text || '', maxTextW);
  const titleLineH = fontSize * 1.2;
  ctx.font = `${subtextSize}px ${calloutFont}`;
  const subtextLines = c.subtext ? wrapText(ctx, c.subtext, maxTextW) : [];
  const subtextLineH = subtextSize * 1.3;
  const titleBlockH = titleLines.length * titleLineH;
  const subBlockH = subtextLines.length ? subtextLines.length * subtextLineH + 4 * scale : 0;
  const logo = hasLogo ? calloutLogoSize(c, maxTextW / scale) : null;
  const logoBlockH = logo ? (logo.h + logo.gap) * scale : 0;
  const needed = (c.style?.paddingY || 8) * scale * 2 + logoBlockH + titleBlockH + subBlockH;
  return { fontSize, subtextSize, paddingX, maxTextW, titleLines, titleLineH, subtextLines, subtextLineH, titleBlockH, subBlockH, logo, logoBlockH, needed };
}

export async function drawCalloutsCanvas(ctx, scene, scale) {
  const calloutFont = `${scene.project.layout?.fonts?.callout || 'Inter'}, Arial, sans-serif`;
  const placed = placeCallouts(scene, scale);
  // Every leader first, then every card — as the editor layers them — so a
  // leader never runs across another callout's box or text.
  placed.forEach((c) => drawCalloutLeaderCanvas(ctx, c, scale));
  // Tag callouts (utils/tagCallout.js): leaders first, then cards, painted from the editor's own primitives.
  const tags = placed.filter((c) => c.type === 'tag').map((c) => tagCalloutPrims(unscaleBox(c, scale), scene.project.layout));
  tags.forEach((t) => paintCanvas(ctx, t.leader, scale));
  // Callout logos (optional, per callout) are loaded up front so the cards
  // can then be drawn in order.
  const logoImgs = new Map();
  await Promise.all(placed.filter((c) => c.logo?.image && c.type !== 'badge').map(async (c) => {
    const img = await new Promise((resolve) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = () => resolve(null); el.src = c.logo.image; });
    if (img) logoImgs.set(c.id, img); else warn(scene, 'asset-missing', 'a callout logo could not be embedded', '', { elementId: c.id });
  }));
  tags.forEach((t) => paintCanvas(ctx, t.card, scale));
  const sc = studioCallout(scene), halo = labelHalo(scene.project.layout);
  placed.forEach((c) => {
    if (c.type === 'tag') return;
    const theme = getTheme(scene);
    const radius = sc ? sc.c.radius * scale : Math.max(0, (theme.panelRadius ?? 10) - 4) * scale;

    if (c.type === 'badge') {
      const badgeEp = leaderEndpoint(c.anchorPx, c);
      ctx.beginPath(); ctx.moveTo(c.anchorPx.x, c.anchorPx.y); ctx.lineTo(badgeEp.x, badgeEp.y);
      ctx.strokeStyle = c.style?.border || '#102640'; ctx.lineWidth = 1.4 * scale; ctx.setLineDash([]); ctx.stroke();
      const chipChars = (c.badgeValue || '').length;
      const chipW = Math.max(44 * scale, chipChars * 8 * scale + 20 * scale);
      const labelW = c.width - chipW;
      // Left chip
      drawRoundedRect(ctx, c.left, c.top, chipW, c.height, radius);
      ctx.fillStyle = c.badgeColor || '#d97706'; ctx.fill();
      // Right label
      drawRoundedRect(ctx, c.left + chipW, c.top, labelW, c.height, radius);
      ctx.fillStyle = c.style?.background || '#ffffff'; ctx.fill();
      // Anchor dot
      ctx.beginPath(); ctx.arc(c.anchorPx.x, c.anchorPx.y, 4 * scale, 0, Math.PI * 2);
      ctx.fillStyle = c.style?.border || '#102640'; ctx.fill();
      const cFontSz = (c.style?.fontSize || 12) * scale;
      // Chip text
      ctx.textBaseline = 'middle'; ctx.font = `700 ${cFontSz}px ${calloutFont}`;
      ctx.fillStyle = '#ffffff'; ctx.textAlign = 'center';
      ctx.fillText(fitText(ctx, c.badgeValue || '—', chipW - 8 * scale), c.left + chipW / 2, c.top + c.height / 2);
      // Label text
      ctx.fillStyle = c.style?.textColor || '#0f172a'; ctx.textAlign = 'left';
      ctx.fillText(fitText(ctx, c.text || '', labelW - 16 * scale), c.left + chipW + 8 * scale, c.top + c.height / 2);
      return;
    }

    ctx.setLineDash([]);
    const align = c.style?.textAlign === 'center' ? 'center' : 'left';
    ctx.save();
    const { fontSize, subtextSize, paddingX, titleLines, titleLineH, subtextLines, subtextLineH, titleBlockH, subBlockH, logo, logoBlockH, needed } = calloutCardMetrics(ctx, c, scale, calloutFont, logoImgs.has(c.id));
    const textX = align === 'center'
      ? c.left + c.width / 2
      : c.left + paddingX;
    // The editor's card grows to fit its text (min-height = the estimate); the
    // export clipped overflowing text to the estimated box instead.
    if (c.type !== 'plain') {
      if (needed > c.height) c.height = needed;
      ctx.restore(); ctx.save();
      if (sc) paintCanvas(ctx, sc.shell(c, c.style?.background || theme.calloutFill, scale), scale);
      else { drawRoundedRect(ctx, c.left, c.top, c.width, c.height, radius); ctx.fillStyle = c.style?.background || theme.calloutFill; ctx.fill(); ctx.strokeStyle = c.style?.border || theme.calloutBorder; ctx.lineWidth = 1 * scale; ctx.stroke(); }
      drawRoundedRect(ctx, c.left, c.top, c.width, c.height, radius); ctx.clip();
    }
    const contentTop = c.top + (c.type === 'plain' ? (c.style?.paddingY || 8) * scale : c.height / 2 - (logoBlockH + titleBlockH + subBlockH) / 2);
    if (logo) {
      const lw = logo.w * scale, lh = logo.h * scale;
      const lx = align === 'center' ? c.left + (c.width - lw) / 2 : textX;
      const img = logoImgs.get(c.id);
      const r = Math.min(lw / (img.naturalWidth || img.width || 1), lh / (img.naturalHeight || img.height || 1));
      const dw = (img.naturalWidth || img.width) * r, dh = (img.naturalHeight || img.height) * r;
      ctx.drawImage(img, lx + (lw - dw) / 2, contentTop + (lh - dh) / 2, dw, dh);
    }
    const blockTop = contentTop + logoBlockH;

    // A plain callout is text on the map: the label halo (layout.labelHalo) outlines it.
    const fill = (line, tx, ty) => {
      if (halo && c.type === 'plain') { ctx.save(); ctx.globalAlpha = halo.opacity; ctx.strokeStyle = halo.color; ctx.lineWidth = halo.width * scale; ctx.lineJoin = 'round'; ctx.strokeText(line, tx, ty); ctx.restore(); }
      ctx.fillText(line, tx, ty);
    };
    const dark = sc?.dark && c.type !== 'plain';
    ctx.fillStyle = dark ? '#ffffff' : c.style?.textColor || theme.calloutText; ctx.font = `700 ${fontSize}px ${calloutFont}`; ctx.textBaseline = 'top'; ctx.textAlign = align;
    titleLines.forEach((line, i) => { fill(line, textX, blockTop + i * titleLineH); });
    if (subtextLines.length) {
      ctx.fillStyle = dark ? 'rgba(255,255,255,0.78)' : c.style?.subtextColor || '#475569';
      ctx.font = `${subtextSize}px ${calloutFont}`;
      const subTop = blockTop + titleBlockH + 4 * scale;
      subtextLines.forEach((line, i) => { fill(line, textX, subTop + i * subtextLineH); });
    }
    ctx.restore();
    ctx.textAlign = 'left';
  });
}

function annotationLabelFont(scene, scale) {
  return `700 ${12 * scale}px ${scene.project.layout?.fonts?.label || 'Inter'}, Arial, sans-serif`;
}

function drawMarkerLabelCanvas(ctx, scene, marker, point, scale) {
  if (!marker.label) return;
  const labelX = point.x + (marker.size || 18) * scale * 0.5 + 8 * scale;
  const labelY = point.y;
  ctx.save();
  ctx.font = annotationLabelFont(scene, scale);
  ctx.textBaseline = 'middle';
  const metrics = ctx.measureText(marker.label);
  const labelWidth = metrics.width + 16 * scale;
  const labelHeight = 22 * scale;
  drawRoundedRect(ctx, labelX, labelY - labelHeight / 2, labelWidth, labelHeight, 11 * scale);
  ctx.fillStyle = 'rgba(255,255,255,0.96)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.12)';
  ctx.lineWidth = Math.max(1, scale * 0.8);
  ctx.stroke();
  ctx.fillStyle = '#0f172a';
  ctx.fillText(marker.label, labelX + 8 * scale, labelY);
  ctx.restore();
}

// A placed logo/image marker: `size` is its width in CSS px at 1x, centred on
// its map point; the optional white backing adds 6 px padding all round, the
// same box the editor draws (.free-marker-image.plated).
export function imageMarkerBox(marker, point, scale) {
  const w = (marker.size || 90) * scale;
  const h = w * (marker.aspect || 1);
  const pad = marker.plate ? 6 * scale : 0;
  return { x: point.x - w / 2, y: point.y - h / 2, w, h, pad };
}
async function drawImageMarkerCanvas(ctx, marker, point, scale, scene = null) {
  if (!marker.image) return;
  const img = await new Promise((resolve) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = () => resolve(null); el.src = marker.image; });
  if (!img) { warn(scene, 'asset-missing', 'a placed logo could not be embedded', '', { elementId: marker.id }); return; }
  const b = imageMarkerBox(marker, point, scale);
  ctx.save();
  ctx.globalAlpha = marker.opacity ?? 1;
  if (b.pad) {
    drawRoundedRect(ctx, b.x - b.pad, b.y - b.pad, b.w + b.pad * 2, b.h + b.pad * 2, 6 * scale);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
  }
  // object-fit: contain, as in the editor
  const r = Math.min(b.w / (img.naturalWidth || img.width || 1), b.h / (img.naturalHeight || img.height || 1));
  const dw = (img.naturalWidth || img.width) * r, dh = (img.naturalHeight || img.height) * r;
  ctx.drawImage(img, b.x + (b.w - dw) / 2, b.y + (b.h - dh) / 2, dw, dh);
  ctx.restore();
}

async function drawMarkersCanvas(ctx, scene, scale) {
  const halo = labelHalo(scene.project.layout), studio = studioOn(scene.project.layout);
  for (const marker of (scene.project.markers || [])) {
    const point = clonePoint(scene.map.latLngToContainerPoint([marker.lat, marker.lng]), scale);
    const size = (marker.size || 18) * scale;
    const color = marker.color || '#d97706';

    if (marker.type === 'maplabel') {
      const labelFont = scene.project.layout?.fonts?.label || 'Inter';
      ctx.save();
      ctx.globalAlpha = marker.opacity ?? 0.35;
      ctx.font = `${marker.bold !== false ? '700' : '400'} ${(marker.size || 28) * scale}px ${labelFont}, Arial, sans-serif`;
      ctx.fillStyle = marker.color || '#1e293b';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      // Studio spaces the letters as the SVG and the editor do; the label halo outlines them.
      if (studio && 'letterSpacing' in ctx) ctx.letterSpacing = `${(marker.tracking ?? 0.12) * (marker.size || 28) * scale}px`;
      const text = (marker.label || '').toUpperCase();
      const draw = (tx, ty) => {
        if (halo) { ctx.save(); ctx.globalAlpha = halo.opacity; ctx.strokeStyle = halo.color; ctx.lineWidth = halo.width * scale; ctx.lineJoin = 'round'; ctx.strokeText(text, tx, ty); ctx.restore(); }
        ctx.fillText(text, tx, ty);
      };
      if (marker.rotation) {
        ctx.translate(point.x, point.y);
        ctx.rotate((marker.rotation * Math.PI) / 180);
        draw(0, 0);
      } else {
        draw(point.x, point.y);
      }
      ctx.restore();
      continue;
    }

    if (marker.type === 'image') {
      await drawImageMarkerCanvas(ctx, marker, point, scale, scene);
      drawMarkerLabelCanvas(ctx, scene, marker, point, scale);
      continue;
    }

    // drawMarkerIconCanvas handles all types — path icons via SVG image, shapes via canvas API
    await drawMarkerIconCanvas(ctx, marker.type, point.x, point.y, size, color);

    drawMarkerLabelCanvas(ctx, scene, marker, point, scale);
  }
}


function ellipseLabelPlacement(center, width, height, rotationDeg, scale) {
  const rad = (rotationDeg * Math.PI) / 180;
  const localAnchor = { x: width * 0.34, y: -height * 0.2 };
  const anchorX = center.x + localAnchor.x * Math.cos(rad) - localAnchor.y * Math.sin(rad);
  const anchorY = center.y + localAnchor.x * Math.sin(rad) + localAnchor.y * Math.cos(rad);
  const labelX = anchorX + 18 * scale;
  const labelY = anchorY - 24 * scale;
  return { anchorX, anchorY, labelX, labelY };
}

function drawEllipseLabelCanvas(ctx, scene, ellipse, center, width, height, rotationDeg, scale) {
  if (!ellipse.label) return;
  const labelFont = scene.project.layout?.fonts?.label || 'Inter';
  const labelFontSize = (ellipse.labelFontSize || 11) * scale;
  const labelColor = ellipse.labelColor || ellipse.color || '#dc2626';
  const fontWeight = ellipse.labelBold !== false ? '700' : '400';

  if (ellipse.labelArc) {
    const r = width / 2;
    const angle = ((ellipse.labelAngle ?? 0) / 360) * Math.PI * 2 - Math.PI / 2;
    const textR = r + labelFontSize * 0.6 + 4 * scale;
    const tx = center.x + textR * Math.cos(angle);
    const ty = center.y + textR * Math.sin(angle);
    ctx.save();
    ctx.translate(tx, ty);
    ctx.rotate(angle + Math.PI / 2);
    ctx.fillStyle = labelColor;
    ctx.font = `${fontWeight} ${labelFontSize}px ${labelFont}, Arial, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const halo = labelHalo(scene.project.layout);
    if (halo) { ctx.save(); ctx.globalAlpha = halo.opacity; ctx.strokeStyle = halo.color; ctx.lineWidth = halo.width * scale; ctx.lineJoin = 'round'; ctx.strokeText(ellipse.label, 0, 0); ctx.restore(); }
    ctx.fillText(ellipse.label, 0, 0);
    ctx.restore();
    return;
  }

  const pos = ellipseLabelPlacement(center, width, height, rotationDeg, scale);
  const finalX = pos.labelX + (ellipse.labelOffsetX || 0) * scale;
  const finalY = pos.labelY + (ellipse.labelOffsetY || 0) * scale;
  ctx.save();
  ctx.strokeStyle = labelColor;
  ctx.lineWidth = Math.max(1, 1.4 * scale);
  ctx.setLineDash([5 * scale, 3 * scale]);
  ctx.beginPath();
  ctx.moveTo(pos.anchorX, pos.anchorY);
  ctx.lineTo(finalX, finalY + 10 * scale);
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = `${fontWeight} ${labelFontSize}px ${labelFont}, Arial, sans-serif`;
  ctx.textBaseline = 'middle';
  const textWidth = ctx.measureText(ellipse.label).width;
  const labelWidth = textWidth + 16 * scale;
  const labelHeight = 20 * scale;
  drawRoundedRect(ctx, finalX, finalY, labelWidth, labelHeight, 10 * scale);
  ctx.fillStyle = 'rgba(255,255,255,0.95)';
  ctx.fill();
  ctx.strokeStyle = 'rgba(15,23,42,0.12)';
  ctx.lineWidth = Math.max(1, scale * 0.8);
  ctx.stroke();
  ctx.fillStyle = labelColor;
  ctx.fillText(ellipse.label, finalX + 8 * scale, finalY + labelHeight / 2);
  ctx.restore();
}

function resolveEllipseDimensions(ellipse, map, scale) {
  const center = clonePoint(map.latLngToContainerPoint([ellipse.lat, ellipse.lng]), scale);
  if (ellipse.isRing && ellipse.radiusKm) {
    const northPt = clonePoint(map.latLngToContainerPoint([ellipse.lat + ellipse.radiusKm / 111.32, ellipse.lng]), scale);
    const pixelR = Math.max(4 * scale, Math.abs(center.y - northPt.y));
    return { center, width: pixelR * 2, height: pixelR * 2, rotation: 0 };
  }
  return { center, width: (ellipse.width || 90) * scale, height: (ellipse.height || 56) * scale, rotation: ellipse.rotation || 0 };
}

function chaikinExport(points, iterations = 3) {
  let pts = points;
  for (let i = 0; i < iterations; i++) {
    const next = [];
    for (let j = 0; j < pts.length; j++) {
      const a = pts[j], b = pts[(j + 1) % pts.length];
      next.push({ lat: 0.75 * a.lat + 0.25 * b.lat, lng: 0.75 * a.lng + 0.25 * b.lng });
      next.push({ lat: 0.25 * a.lat + 0.75 * b.lat, lng: 0.25 * a.lng + 0.75 * b.lng });
    }
    pts = next;
  }
  return pts;
}

function drawEllipsesCanvas(ctx, scene, scale) {
  (scene.project.ellipses || []).forEach((ellipse) => {
    const { center, width, height, rotation } = resolveEllipseDimensions(ellipse, scene.map, scale);

    // Outside shade (evenodd) — drawn before the ring stroke
    if (ellipse.isRing && ellipse.outsideShade) {
      const r = width / 2;
      ctx.save();
      ctx.globalAlpha = ellipse.outsideShadeOpacity ?? 0.35;
      ctx.fillStyle = ellipse.outsideShadeColor || '#000000';
      ctx.beginPath();
      ctx.rect(0, 0, scene.width * scale, scene.height * scale);
      ctx.arc(center.x, center.y, r, 0, Math.PI * 2, true);
      ctx.fill('evenodd');
      ctx.restore();
    }

    const rotRad = (rotation * Math.PI) / 180;
    ctx.save();
    ctx.translate(center.x, center.y);
    ctx.rotate(rotRad);
    ctx.beginPath();
    ctx.ellipse(0, 0, width / 2, height / 2, 0, 0, Math.PI * 2);
    ctx.strokeStyle = ellipse.color || '#dc2626';
    ctx.lineWidth = 2 * scale;
    ctx.setLineDash(ellipse.dashed === false ? [] : [6 * scale, 4 * scale]);
    ctx.stroke();
    ctx.restore();
    const label = ellipse.isRing && !ellipse.label ? (ellipse.units === 'mi' ? `${(ellipse.radiusKm * 0.621371).toFixed(1)} mi` : `${ellipse.radiusKm} km`) : ellipse.label;
    drawEllipseLabelCanvas(ctx, scene, { ...ellipse, label }, center, width, height, rotation, scale);
  });
}

function drawPolygonsCanvas(ctx, scene, scale) {
  (scene.project.polygons || []).forEach((poly) => {
    if (!poly.points?.length) return;
    const rawPts = poly.smoothed ? chaikinExport(poly.points) : poly.points;
    const pts = rawPts.map(({ lat, lng }) => {
      const pt = scene.map.latLngToContainerPoint([lat, lng]);
      return { x: pt.x * scale, y: pt.y * scale };
    });
    if (!pts.length) return;

    // Outside shade (evenodd)
    if (poly.outsideShade) {
      ctx.save();
      ctx.globalAlpha = poly.outsideShadeOpacity ?? 0.35;
      ctx.fillStyle = poly.outsideShadeColor || '#000000';
      ctx.beginPath();
      ctx.rect(0, 0, scene.width * scale, scene.height * scale);
      ctx.moveTo(pts[0].x, pts[0].y);
      for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
      ctx.closePath();
      ctx.fill('evenodd');
      ctx.restore();
    }

    // Dashed outline
    ctx.save();
    ctx.beginPath();
    ctx.moveTo(pts[0].x, pts[0].y);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i].x, pts[i].y);
    ctx.closePath();
    ctx.strokeStyle = poly.color || '#000000';
    ctx.lineWidth = (poly.strokeWidth ?? 2) * scale;
    ctx.setLineDash(poly.dashed === false ? [] : [10 * scale, 5 * scale]);
    ctx.stroke();
    ctx.restore();

    if (poly.label) {
      const g = polygonLabelGeometry(scene, poly, pts, scale);
      ctx.save();
      ctx.font = `${g.fontWeight} ${g.fontSize}px ${g.fontFamily}`;
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      if (g.arc) {
        ctx.translate(g.x, g.y);
        ctx.rotate(g.angle * Math.PI / 180);
        const halo = labelHalo(scene.project.layout);
        if (halo) { ctx.globalAlpha = halo.opacity; ctx.strokeStyle = halo.color; ctx.lineWidth = halo.width * scale; } else { ctx.strokeStyle = 'rgba(255,255,255,0.85)'; ctx.lineWidth = 3 * scale; }
        ctx.lineJoin = 'round';
        ctx.strokeText(poly.label, 0, 0);
        ctx.globalAlpha = 1;
        ctx.fillStyle = g.color; ctx.fillText(poly.label, 0, 0);
      } else {
        const pw = ctx.measureText(poly.label).width + g.padX * 2;
        drawRoundedRect(ctx, g.x - pw / 2, g.y - g.pillH / 2, pw, g.pillH, g.pillH / 2);
        ctx.fillStyle = 'rgba(255,255,255,0.95)'; ctx.fill();
        ctx.strokeStyle = 'rgba(20,33,38,0.12)'; ctx.lineWidth = scale; ctx.stroke();
        ctx.fillStyle = g.color; ctx.fillText(poly.label, g.x, g.y);
      }
      ctx.restore();
    }
  });
}

// Where a drawn boundary's label goes, matching the editor (AnnotationOverlay):
// an arc label follows the outline, 13 px, with a white halo; a plain label is
// a white pill centred above the outline's top, 12 px. Both use the map's label
// font. The exporters used to hard-code Inter, 12 px, draw the plain label as
// bare text 10 px higher than the editor's pill, and the SVG ignored the arc
// setting entirely.
function polygonLabelGeometry(scene, poly, pts, scale) {
  const fontFamily = `${scene.project.layout?.fonts?.label || 'Inter'}, Arial, Helvetica, sans-serif`;
  const fontWeight = poly.labelBold !== false ? '700' : '400';
  const color = poly.labelColor || poly.color || '#000000';
  if (poly.arcLabel && pts.length >= 2) {
    const fs = poly.labelFontSize || 13;
    const gap = (fs * 0.7 + 10) * scale;
    const pcx = pts.reduce((a, p) => a + p.x, 0) / pts.length;
    const pcy = pts.reduce((a, p) => a + p.y, 0) / pts.length;
    const expanded = pts.map((p) => {
      const dx = p.x - pcx, dy = p.y - pcy;
      const dist = Math.sqrt(dx * dx + dy * dy) || 1;
      return { x: pcx + dx * (dist + gap) / dist, y: pcy + dy * (dist + gap) / dist };
    });
    const pos = getPointAtFraction(expanded, (poly.labelAngle || 0) / 360);
    return { arc: true, x: pos.x, y: pos.y, angle: pos.angle, fontSize: fs * scale, fontFamily, fontWeight, color };
  }
  const fs = poly.labelFontSize || 12;
  const minY = Math.min(...pts.map((p) => p.y));
  const midX = (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2;
  // The editor pill: top edge at (top - 18 + offset), 3 px padding + 1 px
  // border round a normal (1.2) line box.
  const pillH = (fs * 1.2 + 8) * scale;
  const top = minY + (-18 + (poly.labelOffsetY || 0)) * scale;
  return { arc: false, x: midX + (poly.labelOffsetX || 0) * scale, y: top + pillH / 2, pillH, padX: 9 * scale, fontSize: fs * scale, fontFamily, fontWeight, color };
}

// ─── NI 43-101 Template helpers ────────────────────────────────────────────

// The coordinate frame in export pixels, or null when this layout has none.
// NI 43-101 always has one; any other template has one when the layout asks.
export function exportFrame(scene, scale) {
  const f = scaleFrame(getMapFrame(scene.project.layout || {}, { width: scene.width, height: scene.height }, { sidebarFrac: scene.template?.sidebarFrac }), scale);
  if (!f) return null;
  return { mapLeft: f.left, mapTop: f.top, mapRight: f.right, mapBottom: f.bottom, area: f.area, frame: f };
}

function calcMapScaleDenom(scene) {
  return scaleDenomFromMap(scene.map);
}

function reportStripPlan(scene) {
  const layout = scene.project.layout || {};
  return technicalStripPlan(layout, resolveTitleStripFields(layout, {
    scaleText: formatScaleDenom(calcMapScaleDenom(scene)),
    projectionText: autoProjectionName(scene.map),
  }), scene.width);
}

function drawReportStripCanvas(ctx, scene, scale) {
  const plan = reportStripPlan(scene);
  const top = scene.project.layout.titleStripPosition === 'top' ? 0 : scene.height - plan.height;
  ctx.save(); ctx.scale(scale, scale); ctx.translate(0, top);
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, plan.width, plan.height);
  ctx.strokeStyle = '#000'; ctx.lineWidth = 1.5; ctx.strokeRect(.75, .75, plan.width - 1.5, plan.height - 1.5);
  ctx.lineWidth = 1;
  for (const x of plan.dividers) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, plan.height); ctx.stroke(); }
  ctx.fillStyle = '#000'; ctx.textBaseline = 'alphabetic';
  for (const cell of plan.cells) for (const line of cell.lines) {
    ctx.font = `${line.italic ? 'italic ' : ''}${line.bold ? '700' : '400'} ${line.fontSize}px ${line.family}`;
    ctx.fillText(line.text, line.x, line.y);
  }
  ctx.restore();
}

function reportStripSvg(scene, scale) {
  const plan = reportStripPlan(scene);
  const top = scene.project.layout.titleStripPosition === 'top' ? 0 : scene.height - plan.height;
  return `<g transform="scale(${scale}) translate(0 ${top})"><rect x=".75" y=".75" width="${plan.width - 1.5}" height="${plan.height - 1.5}" fill="#fff" stroke="#000" stroke-width="1.5" />${plan.dividers.map((x) => `<line x1="${x}" x2="${x}" y1="0" y2="${plan.height}" stroke="#000" />`).join('')}${plan.cells.flatMap((cell) => cell.lines.map((line) => `<text x="${line.x}" y="${line.y}" font-size="${line.fontSize}" font-family="${escapeXml(line.family)}" font-weight="${line.bold ? 700 : 400}" font-style="${line.italic ? 'italic' : 'normal'}" fill="#000">${escapeXml(line.text)}</text>`)).join('')}</g>`;
}

function drawTitleStripCanvas(ctx, scene, scale) {
  if (scene.project.layout?.showTitle === false) return;
  if (scene.project.layout?.technicalReportVersion === 1) return drawReportStripCanvas(ctx, scene, scale);
  const layout = scene.project.layout || {};
  const stripPos = layout.titleStripPosition || 'bottom';
  const canvasW = Math.round(scene.width * scale);
  const canvasH = Math.round(scene.height * scale);
  const stripH = 72 * scale;
  const stripY = stripPos === 'bottom' ? canvasH - stripH : 0;

  // Background + outer border
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, stripY, canvasW, stripH);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.5 * scale;
  ctx.strokeRect(0, stripY, canvasW, stripH);

  // Cell proportions: title 45%, scale/proj 20%, qp 20%, fignum 15%
  const cell1 = Math.round(canvasW * 0.45);
  const cell2 = Math.round(canvasW * 0.65);
  const cell3 = Math.round(canvasW * 0.85);

  // Vertical dividers
  ctx.lineWidth = 1 * scale;
  [cell1, cell2, cell3].forEach((x) => {
    ctx.beginPath();
    ctx.moveTo(x, stripY);
    ctx.lineTo(x, stripY + stripH);
    ctx.stroke();
  });

  const fs = Math.max(0.7, Math.min(1.4, Number(layout.stripFontScale || 1)));
  const monoFont = `'Courier New', Courier, monospace`;
  const labelSize = 8 * scale * fs;
  const valueSize = 11 * scale * fs;
  const titleSize = 16 * scale * fs;
  const pad = 8 * scale;
  const labelY = stripY + 14 * scale;
  const valueY = stripY + 30 * scale;

  const manualDenom = layout.manualScaleDenom ? parseInt(layout.manualScaleDenom.replace(/[^0-9]/g, ''), 10) : null;
  const f = resolveTitleStripFields(layout, {
    scaleText: formatScaleDenom(manualDenom || calcMapScaleDenom(scene)),
    projectionText: autoProjectionName(scene.map),
  });
  // Placeholders are italic — monochrome, print-safe, and impossible to mistake
  // for a filled-in value. Same treatment on screen and in the SVG.
  const mono = (size, weight, missing) => `${missing ? 'italic ' : ''}${weight ? `${weight} ` : ''}${size}px ${monoFont}`;

  ctx.fillStyle = '#000000';
  ctx.textBaseline = 'middle';

  // Cell 0: Figure title — falls back to the project's own title/subtitle
  ctx.font = `700 ${labelSize}px ${monoFont}`;
  ctx.fillText('TITLE', pad, labelY);
  if (f.title) {
    ctx.font = `700 ${titleSize}px Arial, sans-serif`;
    ctx.fillText(f.title, pad, valueY + 4 * scale);
  }
  if (f.subtitle) {
    ctx.font = `${(labelSize) + 1 * scale}px Arial, sans-serif`;
    ctx.fillText(f.subtitle, pad, valueY + (f.title ? 20 : 4) * scale);
  }

  // Cell 1: Scale / Projection
  ctx.font = `700 ${labelSize}px ${monoFont}`;
  ctx.fillText('SCALE', cell1 + pad, labelY);
  ctx.font = mono(valueSize, null, f.missing.scale);
  ctx.fillText(f.scale, cell1 + pad, valueY);
  ctx.font = `700 ${labelSize}px ${monoFont}`;
  ctx.fillText('PROJECTION', cell1 + pad, valueY + 20 * scale);
  ctx.font = `${labelSize}px ${monoFont}`;
  ctx.fillText(f.projection, cell1 + pad, valueY + 34 * scale);

  // Cell 2: QP / Author
  ctx.font = `700 ${labelSize}px ${monoFont}`;
  ctx.fillText('QUALIFIED PERSON', cell2 + pad, labelY);
  ctx.font = mono(valueSize, null, f.missing.qpName);
  ctx.fillText(f.qpName, cell2 + pad, valueY);
  if (f.qpCredentials) {
    ctx.font = `${labelSize}px ${monoFont}`;
    ctx.fillText(f.qpCredentials, cell2 + pad, valueY + 18 * scale);
  }
  if (f.companyName) {
    ctx.font = `${labelSize}px ${monoFont}`;
    ctx.fillText(f.companyName, cell2 + pad, valueY + 32 * scale);
  }

  // Cell 3: Figure number / revision / date
  ctx.font = `700 ${labelSize}px ${monoFont}`;
  ctx.fillText('FIGURE', cell3 + pad, labelY);
  ctx.font = mono(valueSize + 2 * scale, 700, f.missing.figureNumber);
  ctx.fillText(f.figureNumber, cell3 + pad, valueY);
  ctx.font = mono(labelSize, null, f.missing.figureRevision);
  ctx.fillText(f.figureRevision, cell3 + pad, valueY + 18 * scale);
  ctx.font = mono(labelSize, null, f.missing.date);
  ctx.fillText(f.date, cell3 + pad, valueY + 32 * scale);
}

function renderTitleStripSvg(scene, scale) {
  if (scene.project.layout?.showTitle === false) return '';
  if (scene.project.layout?.technicalReportVersion === 1) return reportStripSvg(scene, scale);
  const layout = scene.project.layout || {};
  const stripPos = layout.titleStripPosition || 'bottom';
  const canvasW = Math.round(scene.width * scale);
  const canvasH = Math.round(scene.height * scale);
  const stripH = 72 * scale;
  const stripY = stripPos === 'bottom' ? canvasH - stripH : 0;

  const cell1 = Math.round(canvasW * 0.45);
  const cell2 = Math.round(canvasW * 0.65);
  const cell3 = Math.round(canvasW * 0.85);

  const fs = Math.max(0.7, Math.min(1.4, Number(layout.stripFontScale || 1)));
  const monoFont = `'Courier New', Courier, monospace`;
  const pad = 8 * scale;
  const labelY = stripY + 14 * scale;
  const valueY = stripY + 30 * scale;
  const ls = 8 * scale * fs;
  const vs = 11 * scale * fs;
  const ts = 16 * scale * fs;

  const dividers = [cell1, cell2, cell3].map((x) =>
    `<line x1="${x}" y1="${stripY}" x2="${x}" y2="${stripY + stripH}" stroke="#000" stroke-width="${scale}" />`
  ).join('');

  const manualDenom = layout.manualScaleDenom
    ? parseInt(String(layout.manualScaleDenom).replace(/[^0-9]/g, ''), 10) || null
    : null;
  // Same resolver as the canvas exporter and the editing stage, so the three
  // never disagree about what the title block says.
  const f = resolveTitleStripFields(layout, {
    scaleText: formatScaleDenom(manualDenom || calcMapScaleDenom(scene)),
    projectionText: autoProjectionName(scene.map),
  });
  const ital = (missing) => (missing ? ' font-style="italic"' : '');

  return `<g>
<rect x="0" y="${stripY}" width="${canvasW}" height="${stripH}" fill="#ffffff" stroke="#000000" stroke-width="${1.5 * scale}" />
${dividers}
<text x="${pad}" y="${labelY}" font-family="${monoFont}" font-size="${ls}" font-weight="700" fill="#000" dominant-baseline="middle">TITLE</text>
${f.title ? `<text x="${pad}" y="${valueY + 4 * scale}" font-family="Arial,sans-serif" font-size="${ts}" font-weight="700" fill="#000" dominant-baseline="middle">${escapeXml(f.title)}</text>` : ''}
${f.subtitle ? `<text x="${pad}" y="${valueY + 20 * scale}" font-family="Arial,sans-serif" font-size="${ls + scale}" fill="#000" dominant-baseline="middle">${escapeXml(f.subtitle)}</text>` : ''}
<text x="${cell1 + pad}" y="${labelY}" font-family="${monoFont}" font-size="${ls}" font-weight="700" fill="#000" dominant-baseline="middle">SCALE</text>
<text x="${cell1 + pad}" y="${valueY}" font-family="${monoFont}" font-size="${vs}" fill="#000" dominant-baseline="middle"${ital(f.missing.scale)}>${escapeXml(f.scale)}</text>
<text x="${cell1 + pad}" y="${valueY + 20 * scale}" font-family="${monoFont}" font-size="${ls}" font-weight="700" fill="#000" dominant-baseline="middle">PROJECTION</text>
<text x="${cell1 + pad}" y="${valueY + 34 * scale}" font-family="${monoFont}" font-size="${ls}" fill="#000" dominant-baseline="middle">${escapeXml(f.projection)}</text>
<text x="${cell2 + pad}" y="${labelY}" font-family="${monoFont}" font-size="${ls}" font-weight="700" fill="#000" dominant-baseline="middle">QUALIFIED PERSON</text>
<text x="${cell2 + pad}" y="${valueY}" font-family="${monoFont}" font-size="${vs}" fill="#000" dominant-baseline="middle"${ital(f.missing.qpName)}>${escapeXml(f.qpName)}</text>
${f.qpCredentials ? `<text x="${cell2 + pad}" y="${valueY + 18 * scale}" font-family="${monoFont}" font-size="${ls}" fill="#000" dominant-baseline="middle">${escapeXml(f.qpCredentials)}</text>` : ''}
${f.companyName ? `<text x="${cell2 + pad}" y="${valueY + 32 * scale}" font-family="${monoFont}" font-size="${ls}" fill="#000" dominant-baseline="middle">${escapeXml(f.companyName)}</text>` : ''}
<text x="${cell3 + pad}" y="${labelY}" font-family="${monoFont}" font-size="${ls}" font-weight="700" fill="#000" dominant-baseline="middle">FIGURE</text>
<text x="${cell3 + pad}" y="${valueY}" font-family="${monoFont}" font-size="${vs + 2 * fs}" font-weight="700" fill="#000" dominant-baseline="middle"${ital(f.missing.figureNumber)}>${escapeXml(f.figureNumber)}</text>
<text x="${cell3 + pad}" y="${valueY + 18 * scale}" font-family="${monoFont}" font-size="${ls}" fill="#000" dominant-baseline="middle"${ital(f.missing.figureRevision)}>${escapeXml(f.figureRevision)}</text>
<text x="${cell3 + pad}" y="${valueY + 32 * scale}" font-family="${monoFont}" font-size="${ls}" fill="#000" dominant-baseline="middle"${ital(f.missing.date)}>${escapeXml(f.date)}</text>
</g>`;
}

function drawDistanceTicksCanvas(ctx, scene, scale) {
  const frame = exportFrame(scene, scale);
  if (!scene.map || !frame) return;
  const { mapLeft, mapTop, mapRight, mapBottom, area } = frame;
  const ticks = computeGridTicks(scene.map, getMapFrame(scene.project.layout || {}, { width: scene.width, height: scene.height }, { sidebarFrac: scene.template?.sidebarFrac }), scale);
  if (!ticks) return;

  // White tick margins inside the map area (never over a panel beside it).
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(area.left, area.top, area.right - area.left, mapTop - area.top);
  ctx.fillRect(area.left, mapBottom, area.right - area.left, area.bottom - mapBottom);
  ctx.fillRect(area.left, mapTop, mapLeft - area.left, mapBottom - mapTop);
  ctx.fillRect(mapRight, mapTop, area.right - mapRight, mapBottom - mapTop);
  ctx.strokeStyle = '#000000';
  ctx.lineWidth = 1.5 * scale;
  ctx.strokeRect(mapLeft, mapTop, mapRight - mapLeft, mapBottom - mapTop);

  const tickLen = 10 * scale;
  ctx.fillStyle = '#000000';
  ctx.font = `${FRAME_FONT_PX * scale}px ${frameFont(scene.project.layout)}`;
  ctx.lineWidth = scale;
  ctx.strokeStyle = '#000000';

  // Each edge has its own crossings (computeGridTicks): grid lines converge.
  ctx.textAlign = 'center';
  for (const [list, y, dir, base] of [[ticks.top, mapTop, -1, 'bottom'], [ticks.bottom, mapBottom, 1, 'top']]) {
    for (const { px, label } of list) {
      ctx.beginPath(); ctx.moveTo(px, y); ctx.lineTo(px, y + dir * tickLen); ctx.stroke();
      ctx.textBaseline = base;
      ctx.fillText(label, px, y + dir * (tickLen + 2 * scale));
    }
  }
  for (const [list, x, dir] of [[ticks.left, mapLeft, -1], [ticks.right, mapRight, 1]]) {
    for (const { py, label } of list) {
      ctx.beginPath(); ctx.moveTo(x, py); ctx.lineTo(x + dir * tickLen, py); ctx.stroke();
      ctx.save();
      ctx.translate(x + dir * (tickLen + 2 * scale), py);
      ctx.rotate(dir * Math.PI / 2);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'bottom';
      ctx.fillText(label, 0, 0);
      ctx.restore();
    }
  }
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
}

function renderDistanceTicksSvg(scene, scale) {
  const frame = exportFrame(scene, scale);
  if (!scene.map || !frame) return '';
  const { mapLeft, mapTop, mapRight, mapBottom, area } = frame;
  const ticks = computeGridTicks(scene.map, getMapFrame(scene.project.layout || {}, { width: scene.width, height: scene.height }, { sidebarFrac: scene.template?.sidebarFrac }), scale);
  if (!ticks) return '';
  const tickLen = 10 * scale;
  const fontSize = FRAME_FONT_PX * scale, FRAME_FONT = frameFont(scene.project.layout);
  const t = (x, y, extra, label) => `<text x="${x}" y="${y}" text-anchor="middle" font-family="${FRAME_FONT}" font-size="${fontSize}" fill="#000"${extra}>${escapeXml(label)}</text>`;
  const parts = [
    `<rect x="${area.left}" y="${area.top}" width="${area.right - area.left}" height="${mapTop - area.top}" fill="#ffffff" />`,
    `<rect x="${area.left}" y="${mapBottom}" width="${area.right - area.left}" height="${area.bottom - mapBottom}" fill="#ffffff" />`,
    `<rect x="${area.left}" y="${mapTop}" width="${mapLeft - area.left}" height="${mapBottom - mapTop}" fill="#ffffff" />`,
    `<rect x="${mapRight}" y="${mapTop}" width="${area.right - mapRight}" height="${mapBottom - mapTop}" fill="#ffffff" />`,
    `<rect x="${mapLeft}" y="${mapTop}" width="${mapRight - mapLeft}" height="${mapBottom - mapTop}" fill="none" stroke="#000000" stroke-width="${1.5 * scale}" />`,
  ];
  // Each edge has its own crossings (computeGridTicks): grid lines converge.
  for (const [list, y, dir, base] of [[ticks.top, mapTop, -1, 'auto'], [ticks.bottom, mapBottom, 1, 'hanging']]) {
    for (const { px, label } of list) {
      parts.push(
        `<line x1="${px}" y1="${y}" x2="${px}" y2="${y + dir * tickLen}" stroke="#000" stroke-width="${scale}" />`,
        t(px, y + dir * (tickLen + 2 * scale), ` dominant-baseline="${base}"`, label),
      );
    }
  }
  for (const [list, x, dir] of [[ticks.left, mapLeft, -1], [ticks.right, mapRight, 1]]) {
    for (const { py, label } of list) {
      parts.push(
        `<line x1="${x}" y1="${py}" x2="${x + dir * tickLen}" y2="${py}" stroke="#000" stroke-width="${scale}" />`,
        `<text text-anchor="middle" font-family="${FRAME_FONT}" font-size="${fontSize}" fill="#000" transform="translate(${x + dir * (tickLen + 2 * scale)},${py}) rotate(${dir * 90})">${escapeXml(label)}</text>`,
      );
    }
  }
  return `<g id="em-coordinate-frame">${parts.join('')}</g>`;
}

function drawDistanceLinesCanvas(ctx, scene, scale) {
  const lines = scene.project.distanceLines || [];
  if (!lines.length || !scene.map) return;
  const map = scene.map;
  lines.forEach(line => {
    const p1 = map.latLngToContainerPoint([line.p1.lat, line.p1.lng]);
    const p2 = map.latLngToContainerPoint([line.p2.lat, line.p2.lng]);
    const x1 = p1.x * scale, y1 = p1.y * scale;
    const x2 = p2.x * scale, y2 = p2.y * scale;
    const bracket = isBracket(line);
    ctx.save();
    ctx.strokeStyle = line.color || '#e11d48';
    ctx.lineWidth = (bracket ? 2.2 : 2) * scale;
    ctx.setLineDash(bracket ? [] : [8 * scale, 4 * scale]);
    ctx.lineCap = bracket ? 'butt' : 'round';
    ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = line.color || '#e11d48';
    if (bracket) {
      bracketTicks(x1, y1, x2, y2, 12 * scale).forEach((t) => { ctx.beginPath(); ctx.moveTo(t.x1, t.y1); ctx.lineTo(t.x2, t.y2); ctx.stroke(); });
    } else {
      ctx.beginPath(); ctx.arc(x1, y1, 4 * scale, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(x2, y2, 4 * scale, 0, Math.PI * 2); ctx.fill();
    }
    const label = distanceLineLabel(line);
    if (!label) { ctx.restore(); return; }
    const anchor = bracket ? bracketLabelAnchor(x1, y1, x2, y2, 14 * scale) : { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const mx = anchor.x, my = anchor.y;
    const font = `700 ${11 * scale}px ${scene.project.layout?.fonts?.callout || 'Inter'}, Arial, sans-serif`;
    ctx.font = font;
    const tw = ctx.measureText(label).width;
    const pad = 5 * scale, lh = 17 * scale;
    ctx.fillStyle = 'rgba(255,255,255,0.93)';
    drawRoundedRect(ctx, mx - tw / 2 - pad, my - lh / 2, tw + pad * 2, lh, 3 * scale); ctx.fill();
    ctx.fillStyle = line.color || '#e11d48';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, mx, my);
    ctx.restore();
  });
}

// Every font the layout names must be loaded before text is measured or drawn.
// A canvas draws with whatever is ready at that instant, so an export fired
// while Inter was still downloading set its text in Arial — narrower glyphs,
// different wraps, callout boxes sized for the wrong font. Bounded, so a font
// that never arrives cannot hang the export.
// Resolves { timedOut, missing }: the families still not loaded are a finding
// for the publication check, not a reason to wait longer.
export async function ensureExportFonts(scene, timeoutMs = 3000) {
  const fonts = typeof document !== 'undefined' ? document.fonts : null;
  if (!fonts?.load) return { timedOut: false, missing: [] };
  // Studio sets its type in the brand family at 300 to 800 and its numerals in IBM Plex Mono: their
  // stylesheets go on the page first (the editor's own loads its usual weights only).
  const studio = studioOn(scene?.project?.layout);
  const families = new Set(studio ? studioFontFamilies(scene.project.layout) : ['Inter', ...Object.values(scene?.project?.layout?.fonts || {})].filter((f) => typeof f === 'string' && f));
  const sheets = studio && loadStudioFonts(scene.project.layout);
  const loads = studio
    ? STUDIO_WEIGHTS.flatMap((w) => [...families].map((family) => sheets.then(() => fonts.load(`${w} 12px "${family}"`)).catch(() => null)))
    : [...families].flatMap((family) => ['400', '700'].map((w) => fonts.load(`${w} 12px "${family}"`).catch(() => null)));
  let timer;
  const timedOut = await Promise.race([Promise.all(loads).then(() => fonts.ready).then(() => false), new Promise((r) => { timer = setTimeout(() => r(true), timeoutMs); })]);
  clearTimeout(timer);
  // check() is true for a family with no web font at all (a system font).
  const missing = [...families].filter((f) => { try { return fonts.check?.(`400 12px "${f}"`) === false; } catch { return false; } });
  if (timedOut || missing.length) {
    note(scene, { code: 'font-timeout', severity: 'warning', message: missing.length ? `font ${missing.join(', ')} had not loaded when the export was drawn` : 'fonts were still loading when the export was drawn', action: 'text may be set in a fallback font: check the connection and export again' });
  }
  return { timedOut, missing };
}

// An SVG names its fonts but carries none, so any viewer without Montserrat,
// Inter… installed (a browser, a phone, a client's laptop) silently swaps in a
// system font — different widths, wraps and weights from the PNG. Embed the
// Latin subset of each Google font the map uses as @font-face data URLs. If a
// font cannot be fetched, the SVG still exports and says so.
const GOOGLE_FONTS = new Set(['Inter', 'Montserrat', 'Lato', 'Open Sans', 'Roboto', 'Source Sans 3', 'IBM Plex Mono']);
async function embeddedFontCss(scene, options = {}) {
  if (typeof globalThis.fetch !== 'function') return '';
  const studio = studioOn(scene?.project?.layout);
  // exportSVG appends branding after this render. Include its fonts now, but not
  // for the clean annotations layer, even when its parent figure is branded.
  const branding = new Set();
  if (options.layer !== 'annotations') {
    if (options.watermarkBand) branding.add(String(options.watermarkBand.font || 'Source Sans 3').split(',')[0].trim().replace(/^['"]|['"]$/g, ''));
    if (options.draftOverlay) branding.add('Source Sans 3');
  }
  const families = [...new Set([...(studio ? studioFontFamilies(scene.project.layout) : ['Inter', ...Object.values(scene?.project?.layout?.fonts || {})]), ...branding])].filter((f) => GOOGLE_FONTS.has(f));
  // Bounded: a slow or blocked font host must not stall the export.
  const ctrl = typeof AbortController === 'function' ? new AbortController() : null;
  const timer = setTimeout(() => ctrl?.abort(), 5000);
  const fetch = (url) => globalThis.fetch(url, ctrl ? { signal: ctrl.signal } : undefined);
  // Variable fonts serve every weight from one file: fetch each file once.
  const cache = new Map();
  const toDataUrl = (url) => {
    if (!cache.has(url)) cache.set(url, fetchDataUrl(url));
    return cache.get(url);
  };
  const fetchDataUrl = async (url) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error(String(res.status));
    const buf = new Uint8Array(await res.arrayBuffer());
    let bin = '';
    for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    return `data:font/woff2;base64,${btoa(bin)}`;
  };
  const blocks = await Promise.all(families.map(async (family) => {
    try {
      const q = encodeURIComponent(family).replace(/%20/g, '+');
      // Branding, like Studio, needs light (300) and heavy (800) text as well.
      let res = studio || branding.has(family) ? await fetch(`https://fonts.googleapis.com/css2?${studioFontQuery(family)}&display=swap`) : { ok: false };
      if (!res.ok) res = await fetch(`https://fonts.googleapis.com/css2?family=${q}:wght@400;500;600;700&display=swap`);
      if (!res.ok) res = await fetch(`https://fonts.googleapis.com/css2?family=${q}:wght@400;700&display=swap`);
      if (!res.ok) throw new Error(String(res.status));
      const css = await res.text();
      // Latin subset only: the others are for scripts a map label rarely uses.
      const faces = css.split('/* ').filter((b) => b.startsWith('latin */')).map((b) => b.slice('latin */'.length));
      const out = await Promise.all(faces.map(async (face) => {
        const url = face.match(/url\((https:[^)]+)\)/)?.[1];
        return url ? face.replace(url, await toDataUrl(url)) : '';
      }));
      return out.join('');
    } catch {
      warn(scene, 'font-not-embedded', `font ${family} could not be embedded in the SVG`, 'viewers without it installed will substitute another font');
      return '';
    }
  }));
  clearTimeout(timer);
  return blocks.join('').trim();
}

export async function renderSceneToCanvas(sourceScene, options = {}) {
  const scene = withExportContext(sourceScene, options);
  await ensureExportFonts(scene);
  const scale = resolveExportScale(scene, options);
  const canvas = document.createElement('canvas'); canvas.width = Math.round(scene.width * scale); canvas.height = Math.round(scene.height * scale); const ctx = canvas.getContext('2d');
  // A canvas over the browser's size or memory limit has no context; say so instead of a TypeError further down.
  if (!ctx) throw new Error(`The browser couldn't make a ${canvas.width} × ${canvas.height} px image. Try a smaller export size.`);
  const mapBg = scene.project.layout?.basemap === 'blank' ? (scene.project.layout?.blankBg || '#ffffff') : '#ffffff';
  // options.background "transparent" (a PNG over a blank basemap): no page fill, so the map's own layers and
  // panels sit on transparency. Tile basemaps cover the frame anyway; the PDF always passes an opaque page.
  // options.layer (the designer layers ZIP, export/exportLayers.js): "map" draws the basemap and the data layers
  // only, "annotations" everything else (labels, annotations, cards and panels) on transparency. Unset: the figure.
  const layer = options.layer, mapOn = layer !== 'annotations', notesOn = layer !== 'map';
  if (options.background !== 'transparent' && mapOn) { ctx.fillStyle = mapBg; ctx.fillRect(0, 0, canvas.width, canvas.height); }
  const isNI = scene.template?.id === 'ni_43101_technical';
  const isSP = scene.template?.id === 'side_panel';
  const plan = await drillPlanFor(scene);
  const fx = scene.fx = await fxFor(scene);
  if (mapOn) {
    await drawTilesCanvas(ctx, scene, scale);
    if (fx) fx.mod.paintFxCanvas(ctx, fx.wash, scale);
    await drawRastersCanvas(ctx, scene, scale); drawRegionHighlightsCanvas(ctx, scene, scale);
    if (fx) fx.mod.paintFxCanvas(ctx, fx.band, scale);
    await drawVectorsCanvas(ctx, scene, scale);
    if (fx) fx.mod.paintFxCanvas(ctx, fx.boundary, scale);
  }
  if (fx && notesOn) fx.mod.paintFxCanvas(ctx, fx.labels, scale);
  if (plan && mapOn) await paintCanvas(ctx, plan.base, scale);
  if (notesOn) await drawNotesCanvas(ctx, scene, scale, plan, isNI, isSP);
  // The corner credit goes on the map layer, so the two layers stacked carry it once.
  if (mapOn) drawCornerCredit(ctx, scene, scale, options, canvas);
  return canvas;
}
async function drawNotesCanvas(ctx, scene, scale, plan, isNI, isSP) {
  drawEllipsesCanvas(ctx, scene, scale); drawPolygonsCanvas(ctx, scene, scale); await drawMarkersCanvas(ctx, scene, scale);
  if (plan) await paintCanvas(ctx, plan.over, scale);
  await drawCalloutsCanvas(ctx, scene, scale); drawDistanceLinesCanvas(ctx, scene, scale);
  if (isSP) { drawSidebarPanelCanvas(ctx, scene, scale); }
  // Awaited: Atlas's title lockup paints the logo (an image) in its badge.
  if (!isNI) { await drawTitleBlockCanvas(ctx, scene, scale); drawFooterCanvas(ctx, scene, scale); }
  drawScaleBarCanvas(ctx, scene, scale);
  await drawLegendCanvas(ctx, scene, scale); drawNorthArrowCanvas(ctx, scene, scale); await drawInsetCanvas(ctx, scene, scale); await drawLogoCanvas(ctx, scene, scale);
  drawDistanceTicksCanvas(ctx, scene, scale);
  if (isNI) drawTitleStripCanvas(ctx, scene, scale);
  drawSourceCreditCanvas(ctx, scene, scale);
}
function drawCornerCredit(ctx, scene, scale, options, canvas) {
  const niFrame = exportFrame(scene, scale);
  const wmX = niFrame ? niFrame.mapRight - 8 * scale : canvas.width - 8 * scale;
  const wmY = niFrame ? niFrame.mapBottom - 5 * scale : canvas.height - 5 * scale;
  // The opt-in credit replaces the small corner mark (or adds one on a paid export); the large pre-email
  // watermark stays as it is.
  const credit = options.creditLink && options.noWatermark;
  const watermark = credit
    ? { text: CREDIT_TEXT, font: `600 ${7 * scale}px Arial, sans-serif`, fill: 'rgba(71,85,105,0.85)', shadow: 'rgba(255,255,255,0.7)' }
    : options.noWatermark
      ? (options.paidTier ? null : { text: 'explorationmaps.com', font: `${6.5 * scale}px Arial, sans-serif`, fill: 'rgba(148,163,184,0.6)', shadow: 'rgba(255,255,255,0.5)' })
      : { text: 'explorationmaps.com', font: `bold ${9 * scale}px Arial, sans-serif`, fill: 'rgba(100,116,139,0.72)', shadow: 'rgba(255,255,255,0.6)' };
  if (watermark) {
    ctx.save(); ctx.font = watermark.font; ctx.fillStyle = watermark.fill; ctx.textAlign = 'right'; ctx.textBaseline = 'bottom'; ctx.shadowColor = watermark.shadow; ctx.shadowBlur = 3 * scale; ctx.fillText(watermark.text, wmX, wmY); ctx.shadowColor = 'transparent'; ctx.shadowBlur = 0;
    // Where the credit sits, so the PDF export can put a link over it (pdfPage).
    if (credit) { const w = ctx.measureText(watermark.text).width; canvas.emCreditBox = { x: wmX - w, y: wmY - 9 * scale, w, h: 9 * scale, url: creditUrl('figure') }; }
    ctx.restore();
  }
}

// ── Source credit (permanent, rendered INTO the export) ─────────────────────
// The export is the filing artifact: it leaves the app and gets dropped into an
// NI 43-101 report or an investor deck, where nobody can see the editor's
// banners. So the qualifications that change how the claim set should be read
// travel on the image itself — data source, retrieval/snapshot date, how the
// state was scoped, and whether the company link is an ownership record or only
// a claim-name match.
//
// Deliberately styled as a standard cartographic source credit (small, grey,
// bottom-left, no icon or alert colour), not a warning: a source note is
// expected on a technical map and survives review, whereas a red banner reads
// as a defect and gets cropped out. The wording still states a degraded scope
// or a name-only link outright — see utils/claimProvenance.js.
const CREDIT_FONT_PX = 7.5;
const CREDIT_LINE_PX = 9.5;
const CREDIT_PLATE_PAD = 3;
const CREDIT_PLATE_FILL = 'rgba(255,255,255,0.86)';
const CREDIT_PLATE_TEXT = '#1f2937';
const creditPlate = (scene) => registryFigureLines(scene.project?.layers || []).length > 0;

export function creditLinesFor(scene) {
  // Layer provenance first — it is about the map's subject. The reference
  // overlays are backdrop, and say what the extra colours under the claims are.
  // Last, the map's own footer note when the layout has no footer strip for it
  // (no room along the bottom, or a template without one): the note is always
  // exported. A standalone map has it in the legend instead.
  const layout = scene.project?.layout || {};
  const note = layout.footerText && layout.footerEnabled !== false && !noteInLegend(layout) && !exportFooterBox(scene) ? [layout.footerText] : [];
  return [
    ...exportCreditLines(scene.project?.layers || []),
    // A registry's licence terms (Quebec: source line, not-official notice and
    // the data agreement link) on every figure that shows its claims.
    ...registryFigureLines(scene.project?.layers || []),
    ...referenceOverlayCredits(layout.referenceOverlays),
    ...tileLayerCredits(scene.project?.layers || []),
    ...figureCredits(scene.project?.layers || []),
    ...note,
  ];
}

// Where the credit lines go, in 1x px. Bottom-left of the map by default, but
// never under a panel: the legend and scale bar usually sit there, and a credit
// printed through the legend reads as a rendering fault. It steps right past
// any panel it would overlap, and if the bottom edge has no room it sits just
// above the lowest panel at the left.
export function sourceCreditPlacement(scene, lines) {
  const frame = exportFrame(scene, 1);
  const W = frame ? frame.mapRight : scene.width;
  const left0 = (frame ? frame.mapLeft : 0) + 8;
  // Sit above the watermark line so the two never collide.
  const bottom0 = (frame ? frame.mapBottom : scene.height) - 14;
  const width = Math.max(...lines.map((l) => l.length)) * CREDIT_FONT_PX * 0.52 + 4;
  const height = lines.length * CREDIT_LINE_PX;
  const layout = scene.project?.layout || {};
  const obstacles = panelObstacles(getOverlayMetrics(scene), layout);
  const footer = exportFooterBox(scene);
  if (footer) obstacles.push({ key: 'footer', ...footer });
  const hit = (b) => obstacles.filter((o) => intersects(b, o, 2));
  let left = left0;
  for (let i = 0; i < 8; i += 1) {
    const hits = hit({ left, top: bottom0 - height, width, height });
    if (!hits.length) return { left, bottom: bottom0 };
    left = Math.max(...hits.map((o) => o.left + o.width)) + 8;
    if (left + width > W - 8) break;
  }
  // No room along the bottom: up the left edge, above each panel in the way
  // (the legend, then a scale bar stacked on it), until the lines sit clear.
  let bottom = bottom0;
  for (let i = 0; i < 8; i += 1) {
    const hits = hit({ left: left0, top: bottom - height, width, height });
    if (!hits.length) break;
    bottom = Math.min(...hits.map((o) => o.top)) - 4;
  }
  return { left: left0, bottom };
}

function drawSourceCreditCanvas(ctx, scene, scale) {
  const lines = creditLinesFor(scene);
  if (!lines.length) return;
  const place = sourceCreditPlacement(scene, lines);
  const left = place.left * scale;
  const bottom = place.bottom * scale;
  ctx.save();
  ctx.font = `${CREDIT_FONT_PX * scale}px Arial, sans-serif`;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'bottom';
  // A registry's licence notice has to be readable on any basemap, satellite
  // included, so those figures set the credit on a light plate in darker type.
  const plate = creditPlate(scene);
  if (plate) {
    const w = Math.max(...lines.map((l) => ctx.measureText(l).width));
    ctx.fillStyle = CREDIT_PLATE_FILL;
    ctx.fillRect(left - CREDIT_PLATE_PAD * scale, bottom - lines.length * CREDIT_LINE_PX * scale - CREDIT_PLATE_PAD * scale, w + 2 * CREDIT_PLATE_PAD * scale, lines.length * CREDIT_LINE_PX * scale + 2 * CREDIT_PLATE_PAD * scale);
  }
  ctx.fillStyle = plate ? CREDIT_PLATE_TEXT : 'rgba(71,85,105,0.82)';
  ctx.shadowColor = plate ? 'transparent' : 'rgba(255,255,255,0.75)';
  ctx.shadowBlur = plate ? 0 : 3 * scale;
  lines.forEach((line, i) => {
    const y = bottom - (lines.length - 1 - i) * CREDIT_LINE_PX * scale;
    ctx.fillText(line, left, y);
  });
  ctx.shadowColor = 'transparent';
  ctx.shadowBlur = 0;
  ctx.restore();
}

function renderSourceCreditSvg(scene, scale) {
  const lines = creditLinesFor(scene);
  if (!lines.length) return '';
  const place = sourceCreditPlacement(scene, lines);
  const left = place.left * scale;
  const bottom = place.bottom * scale;
  const plate = creditPlate(scene);
  // No text measuring in SVG: the plate is as wide as the placement's estimate, which runs a little over.
  const plateW = Math.max(...lines.map((l) => l.length)) * CREDIT_FONT_PX * 0.56 * scale;
  const plateSvg = plate ? `<rect x="${(left - CREDIT_PLATE_PAD * scale).toFixed(1)}" y="${(bottom - lines.length * CREDIT_LINE_PX * scale - CREDIT_PLATE_PAD * scale).toFixed(1)}" width="${(plateW + 2 * CREDIT_PLATE_PAD * scale).toFixed(1)}" height="${(lines.length * CREDIT_LINE_PX * scale + 2 * CREDIT_PLATE_PAD * scale).toFixed(1)}" fill="#ffffff" fill-opacity="0.86" />` : '';
  return plateSvg + lines.map((line, i) => {
    const y = bottom - (lines.length - 1 - i) * CREDIT_LINE_PX * scale;
    return `<text x="${left.toFixed(1)}" y="${y.toFixed(1)}" font-family="Arial,sans-serif" font-size="${CREDIT_FONT_PX * scale}" fill="${plate ? CREDIT_PLATE_TEXT : '#475569'}" fill-opacity="${plate ? 1 : 0.82}" text-anchor="start" paint-order="stroke" stroke="#ffffff" stroke-opacity="0.7" stroke-width="${2 * scale}" stroke-linejoin="round">${escapeXml(line)}</text>`;
  }).join('');
}

async function drawTilesCanvas(ctx, scene, scale) {
  const f = exportFrame(scene, scale);
  if (f) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(f.mapLeft, f.mapTop, f.mapRight - f.mapLeft, f.mapBottom - f.mapTop);
    ctx.clip();
  }
  const tiles = getTileImages(scene.container);
  // Fetched together and drawn in order: one slow tile host costs one timeout,
  // not one per tile, and the picture is the same as drawing them one by one.
  const images = await Promise.all(tiles.map((tile) => loadImage(tile.href, 'anonymous').catch(() => null)));
  tiles.forEach((tile, i) => {
    const img = images[i];
    if (!img) return;
    ctx.save(); ctx.globalAlpha = tile.opacity; ctx.drawImage(img, tile.x * scale, tile.y * scale, tile.width * scale, tile.height * scale); ctx.restore();
  });
  const failed = images.filter((img) => !img).length;
  if (failed) note(scene, { code: 'imagery-tile-failed', message: `${failed} of ${tiles.length} imagery tile${tiles.length === 1 ? '' : 's'} could not be drawn`, action: 'wait for the map to finish loading, or try another basemap' });
  if (f) ctx.restore();
}
// Where a georeferenced image sits in export pixels, from the same bounds
// the editor map places it by.
function rasterPlacement(scene, layer, scale) {
  const r = layer?.raster;
  if (!r?.dataUri || !r?.bounds || !scene.map) return null;
  if (r.corners) {
    // An imported figure turned by its fit: placed by its top-left, top-right
    // and bottom-left corners, as the editor's overlay places it.
    const [tl, tr, bl] = ['tl', 'tr', 'bl'].map((k) => scene.map.latLngToContainerPoint(r.corners[k]));
    const w = r.width, h = r.height;
    return { w, h, opacity: r.opacity ?? 0.85, href: r.dataUri,
      matrix: [(tr.x - tl.x) * scale / w, (tr.y - tl.y) * scale / w, (bl.x - tl.x) * scale / h, (bl.y - tl.y) * scale / h, tl.x * scale, tl.y * scale] };
  }
  const sw = scene.map.latLngToContainerPoint([r.bounds.south, r.bounds.west]);
  const ne = scene.map.latLngToContainerPoint([r.bounds.north, r.bounds.east]);
  return { x: sw.x * scale, y: ne.y * scale, w: (ne.x - sw.x) * scale, h: (sw.y - ne.y) * scale, opacity: r.opacity ?? 0.85, href: r.dataUri };
}
function visibleRasterLayers(scene) {
  return (scene.project.layers || []).filter((l) => l?.type === 'raster' && l.visible !== false);
}
async function drawRastersCanvas(ctx, scene, scale) {
  const layers = visibleRasterLayers(scene);
  if (!layers.length) return;
  const f = exportFrame(scene, scale);
  ctx.save();
  if (f) { ctx.beginPath(); ctx.rect(f.mapLeft, f.mapTop, f.mapRight - f.mapLeft, f.mapBottom - f.mapTop); ctx.clip(); }
  for (const layer of layers) {
    const pl = rasterPlacement(scene, layer, scale);
    if (!pl) continue;
    const img = await loadImage(pl.href).catch(() => null);
    if (!img) continue;
    ctx.save(); ctx.globalAlpha = pl.opacity;
    if (pl.matrix) { ctx.transform(...pl.matrix); ctx.drawImage(img, 0, 0, pl.w, pl.h); } else ctx.drawImage(img, pl.x, pl.y, pl.w, pl.h);
    ctx.restore();
  }
  ctx.restore();
}
function renderRastersSvg(scene, scale) {
  return visibleRasterLayers(scene).map((layer) => {
    const pl = rasterPlacement(scene, layer, scale);
    if (!pl) return '';
    if (pl.matrix) return `<image href="${escapeXml(pl.href)}" width="${pl.w}" height="${pl.h}" transform="matrix(${pl.matrix.map((v) => +v.toFixed(5)).join(' ')})" opacity="${pl.opacity}" preserveAspectRatio="none" />`;
    return `<image href="${escapeXml(pl.href)}" x="${pl.x.toFixed(1)}" y="${pl.y.toFixed(1)}" width="${pl.w.toFixed(1)}" height="${pl.h.toFixed(1)}" opacity="${pl.opacity}" preserveAspectRatio="none" />`;
  }).join('');
}
function drawRegionHighlightsCanvas(ctx, scene, scale) {
  const highlights = scene.project.layout?.regionHighlights || [];
  if (!highlights.length) return;
  highlights.forEach(({ regionId, color, opacity }) => {
    const region = regionsNA.find((r) => r.id === regionId);
    if (!region) return;
    const rings = region.coordinates;
    ctx.save();
    ctx.globalAlpha = opacity ?? 0.45;
    ctx.fillStyle = color || '#ef4444';
    ctx.beginPath();
    rings.forEach((ring) => {
      ring.forEach(([lng, lat], i) => {
        const pt = scene.map.latLngToContainerPoint([lat, lng]);
        if (i === 0) ctx.moveTo(pt.x * scale, pt.y * scale);
        else ctx.lineTo(pt.x * scale, pt.y * scale);
      });
      ctx.closePath();
    });
    ctx.fill();
    ctx.restore();
  });
}

async function drawVectorsCanvas(ctx, scene, scale) {
  // Pre-load custom marker icons (only for layers that have one)
  const iconCache = new Map();
  for (const layer of (scene.project.layers || [])) {
    const uri = layer.style?.customMarkerDataUri;
    if (uri && !iconCache.has(uri)) {
      iconCache.set(uri, await loadImage(uri).catch(() => null));
    }
  }
  (scene.project.layers || []).filter((layer) => layer.visible !== false && layer.geojson && !layer.fx).forEach((layer) => {
    const lo = layer.style?.layerOpacity ?? 1;
    const customImg = iconCache.get(layer.style?.customMarkerDataUri) || null;
    ctx.save(); ctx.globalAlpha = lo;
    featureCollectionFeatures(getLayerGeojson(layer)).forEach((feature) => {
      const style = getFeatureStyle(scene.template, layer, feature);
      drawCanvasGeometry(ctx, scene.map, feature, customImg ? { ...style, _customIconImg: customImg } : style, scale);
    });
    ctx.restore();
  });
}
async function drawLogoCanvas(ctx, scene, scale) {
  const logo = scene.project.layout?.logo; if (!logo) return;
  const zone = getOverlayMetrics(scene).logo; if (!zone?.width || !zone?.height) return;
  const x = zone.left * scale, y = zone.top * scale, w = zone.width * scale, h = zone.height * scale, padding = 10 * scale;
  const theme = getTheme(scene);
  // In the technical rail the logo belongs to the title block, so it gets no
  // plate and hangs off the rail's left rule — the same rule the on-screen
  // stage applies through .map-stage[data-template="side_panel"] .logo-card.
  const inRail = scene.project.layout?.templateId === 'side_panel';
  const logoPlain = inRail || scene.project.layout?.logoTransparent;
  if (!logoPlain) drawPanelRect(ctx, x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.logoFill, theme.logoBorder, scale);
  const img = await new Promise((resolve, reject) => { const el = new Image(); el.onload = () => resolve(el); el.onerror = reject; el.src = logo; }).catch(() => { warn(scene, 'asset-missing', 'logo could not be embedded', '', { elementId: 'logo', bounds: zone }); return null; });
  if (img) {
    // Aspect-fit: scale to fill available space preserving ratio, centered (mirrors SVG preserveAspectRatio="xMidYMid meet")
    const pad = logoPlain ? 0 : padding;
    const availW = w - pad * 2;
    const availH = h - pad * 2;
    const ratio = Math.min(availW / img.naturalWidth, availH / img.naturalHeight);
    const dw = img.naturalWidth * ratio;
    const dh = img.naturalHeight * ratio;
    const dx = x + pad + (inRail ? 0 : (availW - dw) / 2);
    const dy = y + pad + (availH - dh) / 2;
    ctx.save();
    ctx.globalAlpha = scene.project.layout?.logoOpacity ?? 1;
    ctx.drawImage(img, dx, dy, dw, dh);
    ctx.restore();
  }
}

async function renderBasemapImageSvg(scene, scale) {
  const width = Math.round(scene.width * scale);
  const height = Math.round(scene.height * scale);
  const tiles = getTileImages(scene.container);
  if (!tiles.length) return '';

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  // Load all tiles in parallel (much faster than sequential await)
  const images = await Promise.all(
    tiles.map((tile) => tile.href ? loadImage(tile.href, 'anonymous').catch(() => null) : Promise.resolve(null))
  );

  let anyDrawn = false;
  tiles.forEach((tile, i) => {
    const image = images[i];
    if (!image) return;
    ctx.save();
    ctx.globalAlpha = tile.opacity;
    ctx.drawImage(image, tile.x * scale, tile.y * scale, tile.width * scale, tile.height * scale);
    ctx.restore();
    anyDrawn = true;
  });

  if (!anyDrawn) return '';

  try {
    const pngDataUrl = canvas.toDataURL('image/png', 1.0);
    return `<image href="${escapeXml(pngDataUrl)}" x="0" y="0" width="${width}" height="${height}" preserveAspectRatio="none" />`;
  } catch {
    warn(scene, 'imagery-tile-failed', 'basemap omitted from SVG (CORS restriction on tile server)');
    return '';
  }
}
function renderRegionHighlightsSvg(scene, scale) {
  const highlights = scene.project.layout?.regionHighlights || [];
  if (!highlights.length) return '';
  return highlights.map(({ regionId, color, opacity }) => {
    const region = regionsNA.find((r) => r.id === regionId);
    if (!region) return '';
    const pathData = region.coordinates.map((ring) => {
      const pts = ring.map(([lng, lat]) => {
        const pt = scene.map.latLngToContainerPoint([lat, lng]);
        return `${pt.x * scale},${pt.y * scale}`;
      });
      return `M${pts.join(' L')}Z`;
    }).join(' ');
    return `<path d="${pathData}" fill="${escapeXml(color || '#ef4444')}" fill-opacity="${opacity ?? 0.45}" stroke="none" />`;
  }).join('\n');
}

export function getLayerGeojson(layer) {
  // Removed features come out FIRST, before dissolve. Dissolve merges adjacent
  // polygons into one outline, so filtering afterwards would be too late — a
  // claim the user removed would already have been absorbed into the union and
  // would print as part of the block's outer boundary.
  const source = visibleGeojson(layer);
  // Dissolve is also lifted for a layer coloured by attribute or with
  // individually styled shapes: the union has no properties to colour by.
  if (!canDissolve(layer) || layer.type === 'line' || layer.role === 'drillholes') return source;
  try {
    const fc = source.type === 'FeatureCollection' ? source : { type: 'FeatureCollection', features: [source] };
    const dissolved = dissolvePolygons(fc);
    if (dissolved) return dissolved;
  } catch (_) {}
  return source;
}

// Exported for test: the legend swatch must carry the tile this draws.
export function renderVectorsSvg(scene, scale) {
  return (scene.project.layers || []).filter((layer) => layer.visible !== false && layer.geojson && !layer.fx).map((layer, i) => {
    const lo = layer.style?.layerOpacity ?? 1;
    const patterns = svgPatternRegistry(`em-pat-${i}`);
    const paths = featureCollectionFeatures(getLayerGeojson(layer)).map((feature) => geometryToSvg(scene.map, feature, getFeatureStyle(scene.template, layer, feature), scale, patterns)).join('\n');
    return lo < 1 ? `<g opacity="${lo}">${paths}</g>` : paths;
  }).join('\n');
}
function renderMarkerLabelSvg(scene, marker, point, scale) {
  if (!marker.label) return '';
  const labelX = point.x + (marker.size || 18) * scale * 0.5 + 8 * scale;
  const fontSize = 12 * scale;
  const estimatedWidth = marker.label.length * fontSize * 0.62 + 16 * scale;
  const labelHeight = 22 * scale;
  return `<g><rect x="${labelX}" y="${point.y - labelHeight / 2}" width="${estimatedWidth}" height="${labelHeight}" rx="${11 * scale}" fill="#ffffff" fill-opacity="0.96" stroke="#0f172a" stroke-opacity="0.12" stroke-width="${Math.max(1, scale * 0.8)}" /><text x="${labelX + 8 * scale}" y="${point.y}" dominant-baseline="middle" fill="#0f172a" font-family="${escapeXml(scene.project.layout?.fonts?.label || 'Inter')}, Arial, sans-serif" font-size="${fontSize}" font-weight="700">${escapeXml(marker.label)}</text></g>`;
}
function renderMarkersSvg(scene, scale) {
  const halo = labelHalo(scene.project.layout);
  return (scene.project.markers || []).map((marker) => {
    const point = clonePoint(scene.map.latLngToContainerPoint([marker.lat, marker.lng]), scale);
    const size = (marker.size || 18) * scale;
    const color = safeColor(marker.color, '#d97706');

    if (marker.type === 'maplabel') {
      const labelFont = escapeXml(scene.project.layout?.fonts?.label || 'Inter');
      const rotate = marker.rotation ? ` transform="rotate(${marker.rotation}, ${point.x}, ${point.y})"` : '';
      return `<text x="${point.x}" y="${point.y}" text-anchor="middle" dominant-baseline="middle" fill="${safeColor(marker.color, '#1e293b')}" fill-opacity="${marker.opacity ?? 0.35}" font-size="${(marker.size || 28) * scale}" font-weight="${marker.bold !== false ? '700' : '400'}" font-family="${labelFont}, Arial, sans-serif" letter-spacing="${(marker.tracking ?? 0.12)}em"${rotate}${haloSvg(halo, scale)}>${escapeXml((marker.label || '').toUpperCase())}</text>`;
    }

    if (marker.type === 'image') {
      if (!marker.image || !/^data:image\//.test(marker.image)) return '';
      const b = imageMarkerBox(marker, point, scale);
      const plate = b.pad ? `<rect x="${b.x - b.pad}" y="${b.y - b.pad}" width="${b.w + b.pad * 2}" height="${b.h + b.pad * 2}" rx="${6 * scale}" fill="#ffffff" />` : '';
      return `<g opacity="${Number(marker.opacity ?? 1)}">${plate}<image x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" preserveAspectRatio="xMidYMid meet" href="${escapeXml(marker.image)}" /></g>${renderMarkerLabelSvg(scene, marker, point, scale)}`;
    }

    // markerIconSvgFragment handles all types — path icons and geometric shapes
    const symbol = markerIconSvgFragment(marker.type, point.x, point.y, size, color);
    return `<g>${symbol}${renderMarkerLabelSvg(scene, marker, point, scale)}</g>`;
  }).join('\n');
}
function renderPolygonsSvg(scene, scale) {
  function chaikinSvg(points, iterations = 3) {
    let pts = points;
    for (let i = 0; i < iterations; i++) {
      const next = [];
      for (let j = 0; j < pts.length; j++) {
        const a = pts[j], b = pts[(j + 1) % pts.length];
        next.push({ lat: 0.75 * a.lat + 0.25 * b.lat, lng: 0.75 * a.lng + 0.25 * b.lng });
        next.push({ lat: 0.25 * a.lat + 0.75 * b.lat, lng: 0.25 * a.lng + 0.75 * b.lng });
      }
      pts = next;
    }
    return pts;
  }
  const W = scene.width * scale, H = scene.height * scale;
  return (scene.project.polygons || []).map((poly) => {
    if (!poly.points?.length) return '';
    const rawPts = poly.smoothed ? chaikinSvg(poly.points) : poly.points;
    const pts = rawPts.map(({ lat, lng }) => {
      const pt = scene.map.latLngToContainerPoint([lat, lng]);
      return { x: pt.x * scale, y: pt.y * scale };
    });
    if (!pts.length) return '';
    const polyPath = `M ${pts.map((p) => `${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' L ')} Z`;
    const dash = poly.dashed === false ? '' : ` stroke-dasharray="${10 * scale} ${5 * scale}"`;
    const color = safeColor(poly.color, '#000000');
    let shadeSvg = '';
    if (poly.outsideShade) {
      shadeSvg = `<path d="M 0 0 L ${W} 0 L ${W} ${H} L 0 ${H} Z ${polyPath}" fill="${escapeXml(poly.outsideShadeColor || '#000000')}" fill-opacity="${poly.outsideShadeOpacity ?? 0.35}" fill-rule="evenodd" stroke="none" />`;
    }
    let labelSvg = '';
    if (poly.label) {
      const g = polygonLabelGeometry(scene, poly, pts, scale);
      const lc = escapeXml(g.color);
      const font = `fill="${lc}" font-family="${escapeXml(g.fontFamily)}" font-size="${g.fontSize}" font-weight="${g.fontWeight}"`;
      if (g.arc) {
        labelSvg = `<text x="${g.x.toFixed(1)}" y="${g.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" ${font}${haloSvg(labelHalo(scene.project.layout), scale) || ` stroke="#ffffff" stroke-opacity="0.85" stroke-width="${3 * scale}" stroke-linejoin="round" paint-order="stroke"`} transform="rotate(${g.angle.toFixed(2)} ${g.x.toFixed(1)} ${g.y.toFixed(1)})">${escapeXml(poly.label)}</text>`;
      } else {
        const pw = poly.label.length * g.fontSize * 0.6 + g.padX * 2;
        labelSvg = `<rect x="${(g.x - pw / 2).toFixed(1)}" y="${(g.y - g.pillH / 2).toFixed(1)}" width="${pw.toFixed(1)}" height="${g.pillH.toFixed(1)}" rx="${(g.pillH / 2).toFixed(1)}" fill="#ffffff" fill-opacity="0.95" stroke="#142126" stroke-opacity="0.12" stroke-width="${scale}" /><text x="${g.x.toFixed(1)}" y="${g.y.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" ${font}>${escapeXml(poly.label)}</text>`;
      }
    }
    return `<g>${shadeSvg}<path d="${polyPath}" fill="none" stroke="${color}" stroke-width="${(poly.strokeWidth ?? 2) * scale}"${dash} />${labelSvg}</g>`;
  }).join('\n');
}

function renderDistanceLinesSvg(scene, scale) {
  const lines = scene.project.distanceLines || [];
  if (!lines.length || !scene.map) return '';
  const map = scene.map;
  const calloutFont = escapeXml(scene.project.layout?.fonts?.callout || 'Inter');
  return lines.map(line => {
    const p1 = map.latLngToContainerPoint([line.p1.lat, line.p1.lng]);
    const p2 = map.latLngToContainerPoint([line.p2.lat, line.p2.lng]);
    const x1 = p1.x * scale, y1 = p1.y * scale;
    const x2 = p2.x * scale, y2 = p2.y * scale;
    const bracket = isBracket(line);
    const label = distanceLineLabel(line);
    const anchor = bracket ? bracketLabelAnchor(x1, y1, x2, y2, 14 * scale) : { x: (x1 + x2) / 2, y: (y1 + y2) / 2 };
    const mx = anchor.x, my = anchor.y;
    const color = safeColor(line.color, '#e11d48');
    const fs = 11 * scale;
    const tw = label.length * fs * 0.6;
    const pad = 5 * scale, lh = 17 * scale;
    const rx = mx - tw / 2 - pad, ry = my - lh / 2;
    const stroke = bracket
      ? `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${2.2 * scale}" />` +
        bracketTicks(x1, y1, x2, y2, 12 * scale).map((t) => `<line x1="${t.x1.toFixed(1)}" y1="${t.y1.toFixed(1)}" x2="${t.x2.toFixed(1)}" y2="${t.y2.toFixed(1)}" stroke="${color}" stroke-width="${2.2 * scale}" />`).join('')
      : `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${color}" stroke-width="${2 * scale}" stroke-dasharray="${8 * scale} ${4 * scale}" stroke-linecap="round" />` +
        `<circle cx="${x1}" cy="${y1}" r="${4 * scale}" fill="${color}" />` +
        `<circle cx="${x2}" cy="${y2}" r="${4 * scale}" fill="${color}" />`;
    const caption = label
      ? `<rect x="${rx}" y="${ry}" width="${tw + pad * 2}" height="${lh}" rx="${3 * scale}" fill="rgba(255,255,255,0.93)" />` +
        `<text x="${mx}" y="${my}" text-anchor="middle" dominant-baseline="middle" font-size="${fs}" font-weight="700" fill="${color}" font-family="${calloutFont}, Arial, sans-serif">${escapeXml(label)}</text>`
      : '';
    return `<g>${stroke}${caption}</g>`;
  }).join('\n');
}

function renderEllipsesSvg(scene, scale, svgDefs) {
  const labelFontFamily = escapeXml(scene.project.layout?.fonts?.label || 'Inter');
  return (scene.project.ellipses || []).map((ellipse) => {
    const { center, width, height, rotation } = resolveEllipseDimensions(ellipse, scene.map, scale);
    const effectiveLabel = ellipse.isRing && !ellipse.label ? (ellipse.units === 'mi' ? `${(ellipse.radiusKm * 0.621371).toFixed(1)} mi` : `${ellipse.radiusKm} km`) : ellipse.label;
    const dash = ellipse.dashed === false ? '' : ` stroke-dasharray="${6 * scale} ${4 * scale}"`;
    const color = safeColor(ellipse.color, '#dc2626');
    const labelColor = safeColor(ellipse.labelColor || ellipse.color, '#dc2626');
    const labelFontSize = (ellipse.labelFontSize || 11) * scale;
    const fontWeight = ellipse.labelBold !== false ? '700' : '400';
    const safeId = ellipse.id.replace(/[^a-zA-Z0-9]/g, '');

    let label = '';
    if (effectiveLabel) {
      if (ellipse.labelArc) {
        const r = width / 2;
        const textR = r + labelFontSize * 0.6 + 4 * scale;
        const cx = center.x, cy = center.y;
        const arcPath = `M ${cx} ${cy - textR} A ${textR} ${textR} 0 0 1 ${cx} ${cy + textR} A ${textR} ${textR} 0 0 1 ${cx} ${cy - textR}`;
        const offset = `${((ellipse.labelAngle ?? 0) / 360) * 100}%`;
        const pid = `svg-arc-${safeId}`;
        if (svgDefs) svgDefs.push(`<path id="${pid}" d="${arcPath}" />`);
        const defsInline = svgDefs ? '' : `<defs><path id="${pid}" d="${arcPath}" /></defs>`;
        label = `${defsInline}<text font-size="${labelFontSize}" font-weight="${fontWeight}" fill="${labelColor}" font-family="${labelFontFamily}, Arial, sans-serif"${haloSvg(labelHalo(scene.project.layout), scale)}><textPath href="#${pid}" startOffset="${offset}" text-anchor="middle">${escapeXml(effectiveLabel)}</textPath></text>`;
      } else {
        const pos = ellipseLabelPlacement(center, width, height, rotation, scale);
        const finalX = pos.labelX + (ellipse.labelOffsetX || 0) * scale;
        const finalY = pos.labelY + (ellipse.labelOffsetY || 0) * scale;
        const labelWidth = effectiveLabel.length * labelFontSize * 0.62 + 16 * scale;
        label = `<g><line x1="${pos.anchorX}" y1="${pos.anchorY}" x2="${finalX}" y2="${finalY + 10 * scale}" stroke="${labelColor}" stroke-width="${Math.max(1, 1.4 * scale)}" stroke-dasharray="${5 * scale} ${3 * scale}" /><rect x="${finalX}" y="${finalY}" width="${labelWidth}" height="${20 * scale}" rx="${10 * scale}" fill="#ffffff" fill-opacity="0.95" stroke="#0f172a" stroke-opacity="0.12" stroke-width="${Math.max(1, scale * 0.8)}" /><text x="${finalX + 8 * scale}" y="${finalY + 10 * scale}" dominant-baseline="middle" fill="${labelColor}" font-family="${labelFontFamily}, Arial, sans-serif" font-size="${labelFontSize}" font-weight="${fontWeight}">${escapeXml(effectiveLabel)}</text></g>`;
      }
    }
    let shadeSvg = '';
    if (ellipse.isRing && ellipse.outsideShade) {
      const W = scene.width * scale, H = scene.height * scale;
      const r = width / 2;
      const cx = center.x, cy = center.y;
      shadeSvg = `<path d="M 0 0 L ${W} 0 L ${W} ${H} L 0 ${H} Z M ${cx} ${cy} m ${-r} 0 a ${r} ${r} 0 1 0 ${r * 2} 0 a ${r} ${r} 0 1 0 ${-r * 2} 0" fill="${escapeXml(ellipse.outsideShadeColor || '#000000')}" fill-opacity="${ellipse.outsideShadeOpacity ?? 0.35}" fill-rule="evenodd" stroke="none" />`;
    }
    return `<g id="em-ring-${safeId}" class="em-ring">${shadeSvg}<g transform="rotate(${rotation} ${center.x} ${center.y})"><ellipse cx="${center.x}" cy="${center.y}" rx="${width / 2}" ry="${height / 2}" fill="none" stroke="${color}" stroke-width="${2 * scale}"${dash} /></g>${label}</g>`;
  }).join('\n');
}
function renderTitleSvg(scene, scale, svgDefs) {
  if (scene.project.layout?.showTitle === false) return '';
  if (studioOn(scene.project.layout)) return renderStudioSvg(scene, scale, svgDefs, 'title');
  const theme = getTheme(scene);
  const layout = scene.project.layout || {};
  const { title } = getOverlayMetrics(scene);
  const x = title.left * scale, y = title.top * scale, w = title.width * scale, h = title.height * scale;
  const titleFont = `${layout.fonts?.title || 'Inter'}, Arial, sans-serif`;
  const radius = (theme.titleRadius ?? theme.panelRadius ?? 10) * scale;
  const leftBar = theme.titleAccent && theme.titleAccentStyle === 'left';
  const accent = theme.titleAccent
    ? leftBar
      ? `<rect x="${x}" y="${y}" width="${6 * scale}" height="${h}" fill="${theme.titleAccent}" />`
      : `<rect x="${x}" y="${y}" width="${w}" height="${5 * scale}" fill="${theme.titleAccent}" />`
    : '';
  // Laid out by titleBlockLines, as drawTitleBlockCanvas is and as the
  // editor's title card sets it.
  const textX = x + (leftBar ? 24 : 18) * scale;
  const padRight = 12 * scale;
  const availW = w - (textX - x) - padRight;
  // The editor card's top padding (styles.css .title-card): 20 px unless the
  // accent is a left bar.
  const topOff = leftBar ? 16 : 20;
  const lines = titleBlockLines(layout, availW, scale, y + topOff * scale, (font, text, maxW, fs) => measuredWrapLines(text, maxW, font, fs), titleFont);
  const lineSvg = (kind) => lines.filter((l) => l.kind === kind).map((l) =>
    `<text x="${textX}" y="${l.baseline.toFixed(2)}" fill="${kind === 'title' ? theme.titleText : theme.subtitleText}"${l.alpha < 1 ? ` fill-opacity="${l.alpha}"` : ''} font-family="${titleFont}" font-size="${l.size}"${l.weight === 700 ? ' font-weight="700"' : ''}>${escapeXml(l.text)}</text>`).join('');
  const titleSvg = lineSvg('title');
  const subtitleSvg = lineSvg('subtitle');
  const metaSvg = lineSvg('meta');
  const clipId = pushRoundedClip(svgDefs, x, y, w, h, radius);
  return `<g id="em-title" class="em-panel" clip-path="url(#${clipId})">${svgRect(x, y, w, h, radius, theme.titleFill, theme.titleBorder, scale)}${accent}${titleSvg}${subtitleSvg}${metaSvg}</g>`;
}
function svgPanelAccentLeft(x, y, h, theme, scale) {
  if (!theme.panelAccentLeft) return '';
  return `<rect x="${x}" y="${y}" width="${4 * scale}" height="${h}" fill="${theme.panelAccentLeft}" />`;
}
export function renderLegendSvg(scene, scale, svgDefs) {
  if (scene.project.layout?.showLegend === false) return '';
  const { legend } = getOverlayMetrics(scene); const items = scene.project.layout?.legendItems || []; if (!items.length) return '';
  const x = legend.left * scale, y = legend.top * scale, w = legend.width * scale, h = legend.height * scale;
  const st = studioLegend(scene), theme = st?.theme || getTheme(scene);
  const legendFont = `${scene.project.layout?.fonts?.legend || 'Inter'}, Arial, sans-serif`;
  const lfs = scene.project.layout?.legendFontScale ?? 1;
  const lp = (theme.panelAccentLeft ? 20 : 16) * scale;
  const rows = legendRowLayout(items, scene.project.layout, y, scale).map(({ heading, item, y: rowY }, index) => {
    if (heading) {
      const strip = st?.strip ? paintSvg(st.strip(legend, rowY, scale), scale, svgDefs) : '';
      return `${strip}<text class="em-legend-heading" x="${x + lp}" y="${rowY + (LEGEND_ROW.headingPitch / 2) * scale}" dominant-baseline="middle" fill="${theme.mutedText || theme.bodyText}" font-family="${legendFont}" font-size="${LEGEND_ROW.headingFont * scale * lfs}" font-weight="${st ? `${st.headingWeight}" letter-spacing="${st.headingLs * scale * lfs}` : 700}">${escapeXml(String(heading).toUpperCase())}</text>`;
    }
    // Canvas centres the label on the row; matching that with the same y and an
    // explicit middle baseline keeps the two in step at any legendFontScale.
    const swatch = item.fx && scene.fx ? fxSwatch(scene, item, (x + lp) / scale, rowY / scale).svg(scale, svgDefs) : legendSwatchSvg(item, x + lp, rowY, scale, svgDefs);
    return `<g id="em-legend-item-${index}" class="em-legend-item">${swatch}<text x="${x + lp + LEGEND_ROW.labelX * scale}" y="${rowY + LEGEND_ROW.labelCentreY * scale}" dominant-baseline="middle" fill="${theme.bodyText}" font-family="${legendFont}" font-size="${13 * scale * lfs}">${escapeXml(item.label || 'Layer')}</text></g>`;
  }).join('\n');
  const clipId = pushRoundedClip(svgDefs, x, y, w, h, (theme.panelRadius ?? 10) * scale);
  // The canvas honours legendTransparent; the SVG drew the panel regardless, so
  // a legend set to transparent came out with a filled card behind it.
  const panel = scene.project.layout?.legendTransparent
    ? '' : svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.panelFill, theme.panelBorder, scale);
  const titleSize = 15 * scale * lfs, noteSize = LEGEND_NOTE.font * scale;
  const note = legendNote(scene, y + h, scale).map(([t, ty]) => `<text class="em-legend-note" x="${x + lp}" y="${baselineFromTop(ty, noteSize)}" fill="${theme.mutedText || theme.bodyText}" font-family="${legendFont}" font-size="${noteSize}">${escapeXml(t)}</text>`).join('');
  const content = `<text x="${x + lp}" y="${baselineFromTop(y + 14 * scale, titleSize)}" fill="${theme.panelTitle}" font-family="${legendFont}" font-size="${titleSize}" font-weight="${st ? 650 : 700}">${escapeXml(scene.project.layout?.legendTitle || 'Legend')}</text>${rows}${note}`;
  // Studio's card is drawn outside the clip, which would cut its shadow off.
  if (st) return `<g id="em-legend" class="em-panel">${paintSvg(st.shell(legend), scale, svgDefs)}<g clip-path="url(#${clipId})">${content}</g></g>`;
  return `<g id="em-legend" class="em-panel" clip-path="url(#${clipId})">${panel}${svgPanelAccentLeft(x, y, h, theme, scale)}${content}</g>`;
}
function renderNorthArrowSvg(scene, scale, svgDefs) {
  if (scene.project.layout?.showNorthArrow === false) return '';
  if (studioOn(scene.project.layout)) return renderStudioSvg(scene, scale, svgDefs, 'north');
  const theme = getTheme(scene);
  const { northArrow } = getOverlayMetrics(scene);
  const x = northArrow.left * scale, y = northArrow.top * scale, w = northArrow.width * scale, h = northArrow.height * scale;
  const transparent = scene.project.layout?.northArrowTransparent;
  const panel = transparent
    ? ''
    : `${svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.northArrowFill, theme.panelBorder, scale)}${svgPanelAccentLeft(x, y, h, theme, scale)}`;

  // Same primitives the stage and the canvas exporter use.
  const paint = (token) => (token === 'bg' ? theme.northArrowFill : theme.northArrowText);
  const shapes = northArrowShapes(scene.project.layout?.northArrowStyle || 'classic', w, h);
  const rose = shapes.map((shape) => {
    if (shape.kind === 'polygon') {
      const pts = shape.points.map(([px, py]) => `${px},${py}`).join(' ');
      const strokeAttrs = shape.stroke
        ? ` stroke="${paint(shape.stroke)}" stroke-width="${shape.strokeWidth}" stroke-linejoin="round"`
        : '';
      return `<polygon points="${pts}" fill="${paint(shape.fill)}" fill-opacity="${shape.opacity ?? 1}"${strokeAttrs} />`;
    }
    if (shape.kind === 'circle') {
      const strokeAttrs = shape.stroke
        ? ` stroke="${paint(shape.stroke)}" stroke-width="${shape.strokeWidth}" stroke-opacity="${shape.opacity ?? 1}"`
        : '';
      return `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}" fill="${shape.fill ? paint(shape.fill) : 'none'}"${strokeAttrs} />`;
    }
    if (shape.kind === 'line') {
      return `<line x1="${shape.x1}" y1="${shape.y1}" x2="${shape.x2}" y2="${shape.y2}" stroke="${paint(shape.stroke)}" stroke-width="${shape.strokeWidth}" stroke-opacity="${shape.opacity ?? 1}" />`;
    }
    if (shape.kind === 'text') {
      // Alphabetic baseline, not dominant-baseline: Illustrator does not honour
      // dominant-baseline, which is how the cardinal letters used to land in a
      // different place in the vector export than in the PNG.
      return `<text x="${shape.x}" y="${shape.y}" text-anchor="${shape.anchor}" fill="${theme.northArrowText}" font-family="${NORTH_ARROW_FONT}" font-size="${shape.size}" font-weight="${shape.weight}">${escapeXml(shape.value)}</text>`;
    }
    return '';
  }).join('');

  const clipId = pushRoundedClip(svgDefs, x, y, w, h, (theme.panelRadius ?? 10) * scale);
  return `<g id="em-north-arrow" class="em-panel" clip-path="url(#${clipId})">${panel}<g transform="translate(${x} ${y})">${rose}</g></g>`;
}
function renderScaleBarSvg(scene, scale, svgDefs) {
  if (scene.project.layout?.showScaleBar === false) return '';
  if (studioOn(scene.project.layout)) return renderStudioSvg(scene, scale, svgDefs, 'scale');
  const theme = getTheme(scene); const { scaleBar } = getOverlayMetrics(scene); const x = scaleBar.left * scale, y = scaleBar.top * scale, w = scaleBar.width * scale, h = scaleBar.height * scale, scaleState = pickScaleLabel(scene.map);
  // Center bar + label inside the panel (mirrors the editor's flex layout)
  const barH = 6 * scale, gap = 4 * scale, textH = 11 * scale;
  const caption = scene.project.layout?.showProjectionLabel ? projectionLabel(scene.project.layout, scene.map) : '';
  const capH = caption ? 13 * scale : 0;
  const barWidth = Math.min(scaleState.widthPx * scale, w - 24 * scale);
  const startY = y + (h - (barH + gap + textH + capH)) / 2;
  const barX = x + (w - barWidth) / 2;
  // The canvas sets this label in the project's footer font and tops it at
  // startY + barH + gap. Arial and a hand-picked 0.85 * textH put the SVG in a
  // different typeface at a slightly different height.
  const footerFont = `${scene.project.layout?.fonts?.footer || 'Inter'}, Arial, sans-serif`;
  const labelSize = 11 * scale;
  const scaleTransparent = scene.project.layout?.scaleBarTransparent;
  const scalePanel = scaleTransparent
    ? ''
    : `${svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.scaleFill, theme.panelBorder, scale)}${svgPanelAccentLeft(x, y, h, theme, scale)}`;
  const labelHalo = scaleTransparent
    ? ` stroke="${theme.scaleFill}" stroke-width="${3 * scale}" stroke-linejoin="round" paint-order="stroke"`
    : '';
  return `<g id="em-scale-bar" class="em-panel">${scalePanel}<rect x="${barX}" y="${startY}" width="${barWidth / 2}" height="${barH}" fill="${theme.scaleStroke}" /><rect x="${barX + barWidth / 2}" y="${startY}" width="${barWidth / 2}" height="${barH}" fill="#ffffff" stroke="${theme.scaleStroke}" stroke-width="${Math.max(1, scale)}" /><rect x="${barX}" y="${startY}" width="${barWidth}" height="${barH}" fill="none" stroke="${theme.scaleStroke}" stroke-width="${Math.max(1, scale)}" />${[['0', barX, 'start'], [scaleState.half, barX + barWidth / 2, 'middle'], [scaleState.label, barX + barWidth, 'end']].map(([t, lx, anchor]) => `<text x="${lx}" y="${baselineFromTop(startY + barH + gap, labelSize)}" text-anchor="${anchor}" fill="${theme.bodyText}" font-family="${footerFont}" font-size="${labelSize}"${labelHalo}>${escapeXml(t)}</text>`).join('')}${caption ? `<text x="${x + w / 2}" y="${baselineFromTop(startY + barH + gap + textH + 2 * scale, 9.5 * scale)}" text-anchor="middle" fill="${theme.mutedText || theme.bodyText}" font-family="${footerFont}" font-size="${9.5 * scale}"${labelHalo}>${escapeXml(caption)}</text>` : ''}</g>`;
}
function renderFooterSvg(scene, scale) {
  const theme = getTheme(scene);
  const box = exportFooterBox(scene); if (!box) return '';
  const x = box.left * scale, y = box.top * scale, w = box.width * scale, h = box.height * scale;
  // Centred in the panel and in the footer font, as the canvas does. A fixed
  // y + 25 only agreed with it at one panel height, and Arial disagreed always.
  const footerFont = `${scene.project.layout?.fonts?.footer || 'Inter'}, Arial, sans-serif`;
  return `<g id="em-footer" class="em-panel">${svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.footerFill, theme.panelBorder, scale)}${box.lines.map((t, i) => `<text x="${x + 12 * scale}" y="${footerLineY(box, i, scale)}" dominant-baseline="middle" fill="${theme.footerText}" font-family="${footerFont}" font-size="${12 * scale}">${escapeXml(t)}</text>`).join('')}</g>`;
}
function insetBackdropSvg(innerX, innerY, innerW, innerH, scale, svgDefs) {
  const px = (n) => n / 100;
  const path1 = `M ${innerX + px(12) * innerW} ${innerY + px(20) * innerH} C ${innerX + px(20) * innerW} ${innerY + px(12) * innerH}, ${innerX + px(35) * innerW} ${innerY + px(10) * innerH}, ${innerX + px(45) * innerW} ${innerY + px(16) * innerH} C ${innerX + px(55) * innerW} ${innerY + px(22) * innerH}, ${innerX + px(60) * innerW} ${innerY + px(30) * innerH}, ${innerX + px(72) * innerW} ${innerY + px(32) * innerH} C ${innerX + px(82) * innerW} ${innerY + px(34) * innerH}, ${innerX + px(88) * innerW} ${innerY + px(40) * innerH}, ${innerX + px(88) * innerW} ${innerY + px(52) * innerH} C ${innerX + px(88) * innerW} ${innerY + px(68) * innerH}, ${innerX + px(76) * innerW} ${innerY + px(78) * innerH}, ${innerX + px(62) * innerW} ${innerY + px(82) * innerH} C ${innerX + px(50) * innerW} ${innerY + px(86) * innerH}, ${innerX + px(36) * innerW} ${innerY + px(88) * innerH}, ${innerX + px(22) * innerW} ${innerY + px(82) * innerH} C ${innerX + px(12) * innerW} ${innerY + px(78) * innerH}, ${innerX + px(8) * innerW} ${innerY + px(68) * innerH}, ${innerX + px(10) * innerW} ${innerY + px(54) * innerH} C ${innerX + px(12) * innerW} ${innerY + px(42) * innerH}, ${innerX + px(8) * innerW} ${innerY + px(30) * innerH}, ${innerX + px(12) * innerW} ${innerY + px(20) * innerH} Z`;
  const path2 = `M ${innerX + px(20) * innerW} ${innerY + px(26) * innerH} C ${innerX + px(28) * innerW} ${innerY + px(20) * innerH}, ${innerX + px(38) * innerW} ${innerY + px(20) * innerH}, ${innerX + px(45) * innerW} ${innerY + px(24) * innerH} C ${innerX + px(52) * innerW} ${innerY + px(28) * innerH}, ${innerX + px(57) * innerW} ${innerY + px(32) * innerH}, ${innerX + px(65) * innerW} ${innerY + px(34) * innerH} C ${innerX + px(70) * innerW} ${innerY + px(36) * innerH}, ${innerX + px(76) * innerW} ${innerY + px(39) * innerH}, ${innerX + px(78) * innerW} ${innerY + px(46) * innerH} C ${innerX + px(80) * innerW} ${innerY + px(52) * innerH}, ${innerX + px(76) * innerW} ${innerY + px(58) * innerH}, ${innerX + px(68) * innerW} ${innerY + px(62) * innerH} C ${innerX + px(58) * innerW} ${innerY + px(68) * innerH}, ${innerX + px(46) * innerW} ${innerY + px(72) * innerH}, ${innerX + px(32) * innerW} ${innerY + px(70) * innerH} C ${innerX + px(24) * innerW} ${innerY + px(69) * innerH}, ${innerX + px(18) * innerW} ${innerY + px(64) * innerH}, ${innerX + px(16) * innerW} ${innerY + px(56) * innerH} C ${innerX + px(14) * innerW} ${innerY + px(48) * innerH}, ${innerX + px(14) * innerW} ${innerY + px(34) * innerH}, ${innerX + px(20) * innerW} ${innerY + px(26) * innerH} Z`;
  const roads = `<path d="M ${innerX + px(14) * innerW} ${innerY + px(62) * innerH} C ${innerX + px(28) * innerW} ${innerY + px(55) * innerH}, ${innerX + px(45) * innerW} ${innerY + px(56) * innerH}, ${innerX + px(60) * innerW} ${innerY + px(48) * innerH} S ${innerX + px(82) * innerW} ${innerY + px(36) * innerH}, ${innerX + px(92) * innerW} ${innerY + px(28) * innerH}" fill="none" stroke="#cfd8e3" stroke-width="${1.4 * scale}" stroke-linecap="round" /><path d="M ${innerX + px(22) * innerW} ${innerY + px(15) * innerH} C ${innerX + px(30) * innerW} ${innerY + px(30) * innerH}, ${innerX + px(33) * innerW} ${innerY + px(48) * innerH}, ${innerX + px(28) * innerW} ${innerY + px(84) * innerH}" fill="none" stroke="#d7e0ea" stroke-width="${1.4 * scale}" stroke-linecap="round" />`;
  const river = `<path d="M ${innerX + px(8) * innerW} ${innerY + px(44) * innerH} C ${innerX + px(18) * innerW} ${innerY + px(36) * innerH}, ${innerX + px(28) * innerW} ${innerY + px(42) * innerH}, ${innerX + px(38) * innerW} ${innerY + px(36) * innerH} S ${innerX + px(58) * innerW} ${innerY + px(26) * innerH}, ${innerX + px(70) * innerW} ${innerY + px(36) * innerH} S ${innerX + px(88) * innerW} ${innerY + px(62) * innerH}, ${innerX + px(95) * innerW} ${innerY + px(56) * innerH}" fill="none" stroke="#b5d8f7" stroke-width="${1.8 * scale}" stroke-linecap="round" />`;
  const gradDef = `<linearGradient id="locatorBg" x1="0" x2="1" y1="0" y2="1"><stop offset="0%" stop-color="#f8fafc" /><stop offset="100%" stop-color="#eef3f8" /></linearGradient>`;
  if (svgDefs) { svgDefs.push(gradDef); }
  const defsInline = svgDefs ? '' : `<defs>${gradDef}</defs>`;
  return `${defsInline}<rect x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" fill="url(#locatorBg)" stroke="#d3dce8" rx="${8 * scale}" /><path d="${path1}" fill="#eef3f8" stroke="#c9d4df" stroke-width="${0.8 * scale}" /><path d="${path2}" fill="#f4f7fa" stroke="#c9d4df" stroke-width="${0.8 * scale}" />${roads}${river}`;
}
// Rasterise the satellite locator once, for embedding in the SVG.
//
// The SVG exporter had no satellite branch at all, so a project using the
// locator fell through to the `autoInsetRegion` case and silently exported the
// old vector cartoon instead of the imagery on screen. Nothing errored; the
// PNG and the SVG simply disagreed about what the map contained.
//
// Tiles are raster either way, so there is nothing to gain from emitting them
// as individual <image> elements — and a good deal to lose, since each would
// need its own clip against the panel. One canvas, drawn by exactly the code
// the PNG uses, guarantees the two exports match.
async function renderSatelliteInsetImageSvg(scene, scale) {
  if ((scene.project.layout || {}).insetMode !== 'satellite_locator') return null;
  const zone = getOverlayMetrics(scene).inset;
  if (!zone || !zone.width || !zone.height) return null;
  // Studio's locator card has its own picture area (utils/studioCards.js insetArea).
  const area = studioOn(scene.project.layout) ? insetArea(scene.project.layout, { x: zone.left, y: zone.top, w: zone.width, h: zone.height }) : null;
  const innerW = Math.round((area ? area.w : zone.width - 20) * scale), innerH = Math.round((area ? area.h : zone.height - 56) * scale);
  if (innerW <= 0 || innerH <= 0) return null;

  const canvas = document.createElement('canvas');
  canvas.width = innerW; canvas.height = innerH;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;
  const ok = await drawSatelliteInsetCanvas(ctx, 0, 0, innerW, innerH, scale, scene, area ? Math.max(2, studioCard(scene.project.layout, 'inset').radius - 4) : 8);
  if (!ok) return null;
  try {
    return canvas.toDataURL('image/png');
  } catch {
    // A tainted canvas means a tile came back without CORS headers.
    warn(scene, 'asset-missing', 'satellite inset could not be embedded in the SVG', '', { elementId: 'inset' });
    return null;
  }
}

// Exported for test: the SVG and canvas insets are two renderers of one panel,
// and this one silently drew a different picture than the PNG for the whole
// life of the satellite locator.
export function renderInsetSvg(scene, scale, svgDefs, satelliteImage = null) {
  const zone = getOverlayMetrics(scene).inset; if (!zone || !zone.width || !zone.height) return '';
  if (studioOn(scene.project.layout)) return renderStudioSvg(scene, scale, svgDefs, 'inset', satelliteImage);
  const x = zone.left * scale, y = zone.top * scale, w = zone.width * scale, h = zone.height * scale, innerX = x + 10 * scale, innerY = y + 30 * scale, innerW = w - 20 * scale, innerH = h - 56 * scale;
  const { insetImage, insetMode, autoInsetRegion, insetTitle, insetLabel } = scene.project.layout || {};
  const customInset = insetMode === 'custom_image' && insetImage;
  const theme = getTheme(scene);
  const panelSvg = svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.insetFill, theme.insetBorder, scale);
  const titleSize = 12 * scale;
  const titleSvg = `<text x="${x + 12 * scale}" y="${baselineFromTop(y + 10 * scale, titleSize)}" fill="${theme.insetTitle}" font-family="Arial" font-size="${titleSize}" font-weight="700">${escapeXml(insetTitle || 'Project Locator')}</text>`;
  if (customInset) {
    return `<g id="em-inset" class="em-panel">${panelSvg}${titleSvg}<image href="${escapeXml(insetImage)}" x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" preserveAspectRatio="xMidYMid slice" /></g>`;
  }
  const { contextBounds: bounds, markerBounds } = locatorBounds(scene.project.layers, scene.project.layout);
  if (insetMode === 'satellite_locator' && satelliteImage) {
    const clipId = pushRoundedClip(svgDefs, innerX, innerY, innerW, innerH, 8 * scale);
    const labelSvg = `<text x="${x + 12 * scale}" y="${y + h - 10 * scale}" fill="${theme.insetMuted}" font-family="Arial" font-size="${11 * scale}">${escapeXml(insetLabel || autoInsetRegion?.name || 'Satellite locator')}</text>`;
    return `<g id="em-inset" class="em-panel">${panelSvg}${titleSvg}<image href="${satelliteImage}" x="${innerX}" y="${innerY}" width="${innerW}" height="${innerH}" clip-path="url(#${clipId})" />${labelSvg}</g>`;
  }
  // No image: fall through to the vector locator rather than an empty panel,
  // exactly as the canvas path does.
  if (autoInsetRegion) {
    const insetColors = { bgFill: scene.project.layout?.insetBgFill, regionFill: scene.project.layout?.insetRegionFill, regionStroke: scene.project.layout?.insetRegionStroke, markerColor: scene.project.layout?.insetMarkerColor };
    const innerSvg = autoInsetSvg(innerX, innerY, innerW, innerH, scale, autoInsetRegion, markerBounds, insetColors);
    const labelSvg = `<text x="${x + 12 * scale}" y="${y + h - 10 * scale}" fill="${theme.insetMuted}" font-family="Arial" font-size="${11 * scale}">${escapeXml(insetLabel || autoInsetRegion.name)}</text>`;
    return `<g id="em-inset" class="em-panel">${panelSvg}${titleSvg}${innerSvg}${labelSvg}</g>`;
  }
  const ref = resolveReferenceBounds(bounds, insetMode); const marker = normalizeInset(markerBounds, ref);
  const markerSvg = marker ? `<rect x="${Math.max(innerX + 8 * scale, innerX + (marker.x / 100) * innerW)}" y="${Math.max(innerY + 8 * scale, innerY + (marker.y / 100) * innerH)}" width="${Math.max(8 * scale, Math.max(10 * scale, (marker.w / 100) * innerW))}" height="${Math.max(8 * scale, Math.max(10 * scale, (marker.h / 100) * innerH))}" fill="#60a5fa" fill-opacity="0.16" stroke="#2563eb" stroke-width="${1.5 * scale}" rx="${2 * scale}" /><circle cx="${Math.min(innerX + innerW - 8 * scale, Math.max(innerX + 8 * scale, innerX + (marker.x / 100) * innerW + Math.max(10 * scale, (marker.w / 100) * innerW) / 2))}" cy="${Math.min(innerY + innerH - 8 * scale, Math.max(innerY + 8 * scale, innerY + (marker.y / 100) * innerH + Math.max(10 * scale, (marker.h / 100) * innerH) / 2))}" r="${3.2 * scale}" fill="#0f2c56" stroke="#ffffff" stroke-width="${1.2 * scale}" />` : '';
  return `<g id="em-inset" class="em-panel">${panelSvg}${titleSvg}${insetBackdropSvg(innerX, innerY, innerW, innerH, scale, svgDefs)}${markerSvg}<text x="${x + 12 * scale}" y="${y + h - 10 * scale}" fill="${theme.insetMuted}" font-family="Arial" font-size="${11 * scale}">${escapeXml(insetLabel || ref.label)}</text></g>`;
}
function renderLogoSvg(scene, scale) {
  const theme = getTheme(scene); const logo = scene.project.layout?.logo; if (!logo) return '';
  const zone = getOverlayMetrics(scene).logo; if (!zone?.width || !zone?.height) return '';
  const x = zone.left * scale, y = zone.top * scale, w = zone.width * scale, h = zone.height * scale;
  // Mirrors drawLogoCanvas: no plate in the technical rail or when the user
  // turned the logo box off, and left-aligned rather than centred in the rail.
  // The SVG used to draw the plate unconditionally, so a boxless logo looked
  // right in the PNG and wrong in the vector.
  const inRail = scene.project.layout?.templateId === 'side_panel';
  const logoPlain = inRail || scene.project.layout?.logoTransparent;
  const padding = logoPlain ? 0 : 10 * scale;
  const panel = logoPlain ? '' : svgRect(x, y, w, h, (theme.panelRadius ?? 10) * scale, theme.logoFill, theme.logoBorder, scale);
  const align = inRail ? 'xMinYMid' : 'xMidYMid';
  return `<g id="em-logo" class="em-panel">${panel}<image href="${escapeXml(logo)}" x="${x + padding}" y="${y + padding}" width="${w - padding * 2}" height="${h - padding * 2}" preserveAspectRatio="${align} meet" opacity="${Number(scene.project.layout?.logoOpacity ?? 1)}" /></g>`;
}
// Mirrors drawCalloutLeaderCanvas. A straight leader stays a <line>, exactly
// as before; a bent or curved one is a <path> of the same geometry.
export function calloutLeaderSvg(c, scale) {
  const g = leaderGeometry(c.anchorPx, c, c.style?.leaderShape, scale);
  const color = c.style?.border || '#102640';
  const stroke = `stroke="${color}" stroke-width="${1.4 * scale}" ${c.type === 'leader' ? `stroke-dasharray="${5 * scale} ${3 * scale}"` : ''}`;
  const line = g.bend
    ? `<path d="${leaderSvgD(g)}" fill="none" ${stroke} />`
    : `<line x1="${g.start.x}" y1="${g.start.y}" x2="${g.end.x}" y2="${g.end.y}" ${stroke} />`;
  const head = c.style?.arrowhead
    ? `<polygon points="${arrowheadPoints(leaderTangentFrom(g), g.start, 9 * scale).map((pt) => `${pt.x.toFixed(1)},${pt.y.toFixed(1)}`).join(' ')}" fill="${color}" />`
    : '';
  const mark = anchorMark(c.style);
  const dot = mark ? `<circle cx="${g.start.x}" cy="${g.start.y}" r="${mark.r * scale}" ${mark.filled ? `fill="${color}"` : `fill="none" stroke="${color}" stroke-width="${1.4 * scale}"`} />` : '';
  return `${line}${head}${dot}`;
}
export function renderCalloutsSvg(scene, scale, svgDefs) {
  const calloutFont = `${scene.project.layout?.fonts?.callout || 'Inter'}, Arial, sans-serif`;
  const leaders = [];
  const sc = studioCallout(scene), halo = labelHalo(scene.project.layout);
  const haloAttrs = haloSvg(halo, scale);
  const cards = placeCallouts(scene, scale).map((c) => {
    const safeId = String(c.id || '').replace(/[^a-zA-Z0-9]/g, '');
    const leaderColor = c.style?.border || '#102640';
    const dot = `<circle cx="${c.anchorPx.x}" cy="${c.anchorPx.y}" r="${4 * scale}" fill="${leaderColor}" />`;
    if (c.type === 'tag') {
      const t = tagCalloutPrims(unscaleBox(c, scale), scene.project.layout);
      leaders.push(paintSvg(t.leader, scale, svgDefs));
      return `<g id="em-callout-${safeId}" class="em-callout em-callout-tag">${paintSvg(t.card, scale, svgDefs)}</g>`;
    }

    if (c.type === 'badge') {
      const chipChars = (c.badgeValue || '').length;
      const chipW = Math.max(44 * scale, chipChars * 8 * scale + 20 * scale);
      const labelW = c.width - chipW;
      const badgeSvgEp = leaderEndpoint(c.anchorPx, c);
      const midY = c.top + c.height / 2;
      const line = `<line x1="${c.anchorPx.x}" y1="${c.anchorPx.y}" x2="${badgeSvgEp.x}" y2="${badgeSvgEp.y}" stroke="${leaderColor}" stroke-width="${1.4 * scale}" />`;
      const chipRect = `<rect x="${c.left}" y="${c.top}" width="${chipW}" height="${c.height}" rx="${6 * scale}" fill="${c.badgeColor || '#d97706'}" />`;
      const labelRect = `<rect x="${c.left + chipW}" y="${c.top}" width="${labelW}" height="${c.height}" rx="${6 * scale}" ${toSvgFill(c.style?.background, '#ffffff')} />`;
      const bFontSz = (c.style?.fontSize || 12) * scale;
      const chipText = `<text x="${c.left + chipW / 2}" y="${midY}" text-anchor="middle" dominant-baseline="middle" fill="#ffffff" font-family="${calloutFont}" font-size="${bFontSz}" font-weight="700">${escapeXml(c.badgeValue || '—')}</text>`;
      const labelText = `<text x="${c.left + chipW + 8 * scale}" y="${midY}" dominant-baseline="middle" fill="${c.style?.textColor || '#0f172a'}" font-family="${calloutFont}" font-size="${bFontSz}" font-weight="600">${escapeXml(c.text || '')}</text>`;
      return `<g id="em-callout-${safeId}" class="em-callout">${line}${dot}${chipRect}${labelRect}${chipText}${labelText}</g>`;
    }

    if (c.type === 'leader' || c.type === 'boxed' || c.pushLeader) leaders.push(calloutLeaderSvg(c, scale));
    // Mirrors drawCalloutsCanvas line for line — same theme colours, corner
    // radius, measured wrapping and text tops — so PNG and SVG cards match.
    const theme = getTheme(scene);
    const radius = sc ? sc.c.radius * scale : Math.max(0, (theme.panelRadius ?? 10) - 4) * scale;
    const rawBoxFill = c.style?.background || theme.calloutFill || 'rgba(255,255,255,0.97)';
    const boxStroke = c.style?.border || theme.calloutBorder || '#17304f';
    const dark = sc?.dark && c.type !== 'plain', plainHalo = c.type === 'plain' ? haloAttrs : '';
    const textFill = dark ? '#ffffff' : c.style?.textColor || theme.calloutText || '#102640';
    const svgPadX = (c.style?.paddingX ?? Math.max(4, Math.min(10, (c.width || 160) * 0.06))) * scale;
    const svgAlign = c.style?.textAlign === 'center' ? 'center' : 'left';
    const textX = svgAlign === 'center' ? c.left + c.width / 2 : c.left + svgPadX;
    const textAnchor = svgAlign === 'center' ? 'middle' : 'start';
    const svgFontSz = (c.style?.fontSize || 12) * scale;
    const svgSubFontSz = Math.max(9, (c.style?.fontSize || 12) - 2) * scale;
    // c.width is already in export px; scaling it again made the SVG wrap at
    // three times the box width at 3x, so it disagreed with the PNG.
    const wrapWidth = (c.width || 160 * scale) - svgPadX * 2;
    const titleLines = measuredWrapLines(c.text || '', wrapWidth, `700 ${svgFontSz}px ${calloutFont}`, svgFontSz);
    const subtextLines = c.subtext ? measuredWrapLines(c.subtext, wrapWidth, `${svgSubFontSz}px ${calloutFont}`, svgSubFontSz) : [];
    const titleLineH = svgFontSz * 1.2;
    const subLineH = svgSubFontSz * 1.3;
    const titleBlockH = titleLines.length * titleLineH;
    const subBlockH = subtextLines.length ? subtextLines.length * subLineH + 4 * scale : 0;
    const logo = c.logo?.image && /^data:image\//.test(c.logo.image) ? calloutLogoSize(c, wrapWidth / scale) : null;
    const logoBlockH = logo ? (logo.h + logo.gap) * scale : 0;
    if (c.type !== 'plain') c.height = Math.max(c.height, (c.style?.paddingY || 8) * scale * 2 + logoBlockH + titleBlockH + subBlockH);
    const box = c.type === 'plain' ? '' : sc ? paintSvg(sc.shell(c, rawBoxFill, scale), scale, svgDefs) : `<rect x="${c.left}" y="${c.top}" width="${c.width}" height="${c.height}" rx="${radius}" ${toSvgFill(rawBoxFill)} stroke="${boxStroke}" stroke-width="${scale}" />`;
    const contentTop = c.top + (c.type === 'plain' ? (c.style?.paddingY || 8) * scale : c.height / 2 - (logoBlockH + titleBlockH + subBlockH) / 2);
    const logoEl = logo
      ? `<image x="${svgAlign === 'center' ? c.left + (c.width - logo.w * scale) / 2 : textX}" y="${contentTop}" width="${logo.w * scale}" height="${logo.h * scale}" preserveAspectRatio="xMidYMid meet" href="${escapeXml(c.logo.image)}" />`
      : '';
    const blockTop = contentTop + logoBlockH;
    const mainText = titleLines.map((tl, i) =>
      `<text x="${textX}" y="${baselineFromTop(blockTop + i * titleLineH, svgFontSz)}" text-anchor="${textAnchor}" fill="${textFill}" font-family="${calloutFont}" font-size="${svgFontSz}" font-weight="700"${plainHalo}>${escapeXml(tl)}</text>`
    ).join('');
    const subTop = blockTop + titleBlockH + 4 * scale;
    const subtextEl = subtextLines.map((sl, i) =>
      `<text x="${textX}" y="${baselineFromTop(subTop + i * subLineH, svgSubFontSz)}" text-anchor="${textAnchor}" fill="${dark ? '#ffffff" fill-opacity="0.78' : c.style?.subtextColor || '#475569'}" font-family="${calloutFont}" font-size="${svgSubFontSz}"${plainHalo}>${escapeXml(sl)}</text>`
    ).join('');
    const clipId = c.type !== 'plain' ? pushRoundedClip(svgDefs, c.left, c.top, c.width, c.height, radius) : null;
    const textGroup = clipId ? `<g clip-path="url(#${clipId})">${logoEl}${mainText}${subtextEl}</g>` : `${logoEl}${mainText}${subtextEl}`;
    return `<g id="em-callout-${safeId}" class="em-callout">${box}${textGroup}</g>`;
  });
  // All leaders under all cards, as the editor draws them. An anchor mark is
  // drawn only when the callout asks for one, in all three renderers.
  return `${leaders.length ? `<g id="em-callout-leaders">${leaders.join('')}</g>` : ''}\n${cards.join('\n')}`;
}

export async function renderSceneToSvg(sourceScene, options = {}) {
  const scene = withExportContext(sourceScene, options);
  await ensureExportFonts(scene);
  const scale = resolveExportScale(scene, options); const width = Math.round(scene.width * scale), height = Math.round(scene.height * scale);
  const isNI = scene.template?.id === 'ni_43101_technical';
  // options.layer "annotations" (the layers ZIP's annotations.svg): no basemap, data layers or corner credit.
  const notesOnly = options.layer === 'annotations';
  const basemapImage = notesOnly ? '' : await renderBasemapImageSvg(scene, scale);
  // Rasterised up front: renderInsetSvg is synchronous and threaded through two
  // template branches, so the await belongs here rather than in either of them.
  const satelliteInset = await renderSatelliteInsetImageSvg(scene, scale);

  const svgDefs = [];
  const fontCss = options.embedFonts === false ? '' : await embeddedFontCss(scene, options);
  if (fontCss) svgDefs.push(`<style type="text/css"><![CDATA[${fontCss}]]></style>`);
  const frame = exportFrame(scene, scale);
  const plan = await drillPlanFor(scene);
  const planSvg = (layer) => (plan ? `<g id="em-drill-plan-${layer}">${paintSvg(plan[layer], scale, svgDefs)}</g>` : '');
  const fx = scene.fx = await fxFor(scene);
  const dataLayers = notesOnly ? '' : `${basemapImage}${fxSvg(scene, fx?.wash, 'em-fx-wash', scale, svgDefs)}${renderRastersSvg(scene, scale)}${renderRegionHighlightsSvg(scene, scale)}${fxSvg(scene, fx?.band, 'em-fx-layers', scale, svgDefs)}${renderVectorsSvg(scene, scale)}${fxSvg(scene, fx?.boundary, 'em-property-boundary', scale, svgDefs)}`;
  const mapLayers = `${dataLayers}${fxSvg(scene, fx?.labels, 'em-fx-labels', scale, svgDefs)}${notesOnly ? '' : planSvg('base')}${renderEllipsesSvg(scene, scale, svgDefs)}${renderPolygonsSvg(scene, scale)}${renderMarkersSvg(scene, scale)}${planSvg('over')}${renderCalloutsSvg(scene, scale, svgDefs)}${renderDistanceLinesSvg(scene, scale)}`;
  let mapContentGroup;
  if (frame) {
    const clipId = 'em-mapframe-clip';
    svgDefs.push(`<clipPath id="${clipId}"><rect x="${frame.mapLeft}" y="${frame.mapTop}" width="${frame.mapRight - frame.mapLeft}" height="${frame.mapBottom - frame.mapTop}" /></clipPath>`);
    mapContentGroup = `<g id="em-map-content" clip-path="url(#${clipId})">${mapLayers}</g>`;
  } else {
    mapContentGroup = `<g id="em-map-content">${mapLayers}</g>`;
  }
  // The watermark sits inside the frame when there is one, else at the corner.
  const wmX = frame ? frame.mapRight - 8 * scale : width - 8;
  const wmY = frame ? frame.mapBottom - 5 * scale : height - 5;
  const wmScale = isNI ? scale : 1;
  // Attribution: pre-email shows the removable watermark; after email
  // (noWatermark) a smaller persistent mark stays on all free exports; a
  // future paid tier (options.paidTier) is the only thing that removes it.
  const watermark = notesOnly ? '' : (options.creditLink && options.noWatermark)
    ? `<a href="${creditUrl('figure').replace(/&/g, '&amp;')}" xlink:href="${creditUrl('figure').replace(/&/g, '&amp;')}" target="_blank"><text x="${wmX}" y="${wmY}" font-family="Arial,sans-serif" font-size="${7 * wmScale}" font-weight="600" fill="#475569" fill-opacity="0.85" text-anchor="end" dominant-baseline="auto" paint-order="stroke" stroke="#ffffff" stroke-opacity="0.7" stroke-width="${2 * wmScale}" stroke-linejoin="round">${CREDIT_TEXT}</text></a>`
    : options.noWatermark
    ? (options.paidTier ? '' : `<text x="${wmX}" y="${wmY}" font-family="Arial,sans-serif" font-size="${6.5 * wmScale}" font-weight="600" fill="#94a3b8" fill-opacity="0.6" text-anchor="end" dominant-baseline="auto" paint-order="stroke" stroke="#ffffff" stroke-opacity="0.5" stroke-width="${2 * wmScale}" stroke-linejoin="round">explorationmaps.com</text>`)
    : `<text x="${wmX}" y="${wmY}" font-family="Arial,sans-serif" font-size="${9 * wmScale}" font-weight="bold" fill="#64748b" fill-opacity="0.72" text-anchor="end" dominant-baseline="auto" paint-order="stroke" stroke="#ffffff" stroke-opacity="0.55" stroke-width="2.5" stroke-linejoin="round">explorationmaps.com</text>`;
  const panels = isNI
    ? `<g id="em-overlay-panels">${renderLegendSvg(scene, scale, svgDefs)}${renderNorthArrowSvg(scene, scale, svgDefs)}${renderInsetSvg(scene, scale, svgDefs, satelliteInset)}${renderLogoSvg(scene, scale)}${renderScaleBarSvg(scene, scale, svgDefs)}${renderDistanceTicksSvg(scene, scale)}${renderTitleStripSvg(scene, scale)}</g>`
    : `<g id="em-overlay-panels">${renderSidebarPanelSvg(scene, scale)}${renderTitleSvg(scene, scale, svgDefs)}${renderLegendSvg(scene, scale, svgDefs)}${renderNorthArrowSvg(scene, scale, svgDefs)}${renderInsetSvg(scene, scale, svgDefs, satelliteInset)}${renderScaleBarSvg(scene, scale, svgDefs)}${renderFooterSvg(scene, scale)}${renderLogoSvg(scene, scale)}${renderDistanceTicksSvg(scene, scale)}</g>`;
  const mapContent = `${mapContentGroup}${panels}${renderSourceCreditSvg(scene, scale)}${watermark}`;

  const defsBlock = svgDefs.length ? `<defs>${svgDefs.join('')}</defs>` : '';
  return `<?xml version="1.0" encoding="UTF-8"?><svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">${defsBlock}${options.background === 'transparent' || notesOnly ? '' : `<rect width="100%" height="100%" fill="${scene.project.layout?.basemap === 'blank' ? (scene.project.layout?.blankBg || '#ffffff') : '#ffffff'}" />`}${mapContent}</svg>`;
}
// Resolves once the download starts; rejects when the browser can't encode the
// canvas (a very large export on a low-memory device yields a null blob). It used
// to return quietly then, so the caller reported success with no file.
export function downloadCanvas(filename, canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) {
        reject(new Error('The browser ran out of memory making this image. Try a smaller export size.'));
        return;
      }
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.download = filename;
      link.href = url;
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 100);
      resolve();
    }, 'image/png', 1.0);
  });
}
export function downloadSvg(filename, svgText) { downloadBlob(filename, new Blob([svgText], { type: 'image/svg+xml;charset=utf-8' })); }
