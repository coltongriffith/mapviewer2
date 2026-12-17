import React, { useEffect, useId, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { resolvePointSymbol, symbolSvg } from '../utils/pointSymbol.js';
// The Canvas renderer's pending-frame fix: a redraw requested before a view change ran after the map was
// removed ("reading 'clearRect'" of a deleted context). See the module.
import '../utils/leafletRenderers.js';

// Leaflet rounds a circle marker's radius to a whole pixel, so a size-13 point
// (radius 6.5) drew 14 px across on screen and 13 px in every export. Draw the
// exact radius, as the exporters do (see utils/pointSymbol.js).
L.SVG.include({
  _updateCircle(layer) {
    const p = layer._point;
    const r = Math.max(layer._radius, 0.5);
    const r2 = layer._radiusY ? Math.max(layer._radiusY, 0.5) : r;
    const arc = `a${r},${r2} 0 1,0 `;
    this._setPath(layer, layer._empty() ? 'M0 0' : `M${p.x - r},${p.y}${arc}${r * 2},0 ${arc}${-r * 2},0 `);
  },
});
L.Canvas.include({
  _updateCircle(layer) {
    if (!this._drawing || layer._empty()) return;
    const p = layer._point;
    const ctx = this._ctx;
    const r = Math.max(layer._radius, 0.5);
    const s = (layer._radiusY ? Math.max(layer._radiusY, 0.5) : r) / r;
    if (s !== 1) { ctx.save(); ctx.scale(1, s); }
    ctx.beginPath();
    ctx.arc(p.x, p.y / s, r, 0, Math.PI * 2, false);
    if (s !== 1) ctx.restore();
    this._fillStroke(ctx, layer);
  },
});
import { claimTooltipHtml, claimPopupRowsHtml } from '../utils/claimInfo';
import { POINT_ROLES } from '../projectState';
import { createLayerGeometryCache } from '../utils/layerGeometry';
import { reportError } from '../utils/errorReporter';
import { featureKey } from '../utils/featureIdentity.js';
import { REFERENCE_OVERLAY_CONFIG, overlayAttribution } from '../utils/referenceOverlayConfig.js';
import { basemapConfig } from '../utils/basemapConfig.js';
import { getTemplateStyle, getFeatureStyle, canDissolve } from '../utils/featureStyle.js';
import { fillPatternSpec, hasFillPattern, patternIdPart } from '../../shared/fillPattern.js';
import { projectShowsQuebecClaims, QC_ATTRIBUTION_HTML } from '../../shared/registryNotices.js';

// Leaflet path options for one feature: template role defaults, then the
// layer's style, then that feature's own override — the same resolution the
// exporters use, so what a shape looks like on screen is what it exports as.
function pathStyle(template, layer, feature, geomType) {
  const style = getFeatureStyle(template, layer, feature, featureKey(feature));
  const lo = style.layerOpacity ?? 1;
  // Leaflet restyles a circle marker with this too (GeoJSON.resetStyle runs
  // it on every path, points included), so a point must read its marker
  // colours here or the fill pointToLayer chose is overwritten with the
  // polygon fill — which is how a classed soil grid drew every dot white.
  if (String(feature?.geometry?.type || '').includes('Point')) {
    const sym = resolvePointSymbol(style);
    return {
      color: sym.stroke,
      weight: sym.strokeWidth,
      fillColor: sym.fill,
      fillOpacity: lo,
      opacity: lo,
      radius: sym.size / 2,
    };
  }
  return {
    color: style.stroke || '#54a6ff',
    weight: style.strokeWidth ?? 2,
    fillColor: style.fill || '#54a6ff',
    // A layer with geology styling (layer.fx) is painted by utils/fxLayers.js; its paths stay, unseen, to be clicked.
    fillOpacity: geomType === 'line' || layer.fx ? 0 : (style.fillOpacity ?? 0.22) * lo,
    dashArray: style.dashArray || '',
    opacity: layer.fx ? 0 : (style.opacity ?? 1) * lo,
  };
}

// Definitions live in utils/referenceOverlayConfig.js, shared with the
// exporter's credit block. Keeping a second copy here is what let the two
// disagree about who owns a tile: Leaflet credited CARTO, the export did not.
const REFERENCE_OVERLAYS = Object.fromEntries(
  Object.entries(REFERENCE_OVERLAY_CONFIG).map(([key, cfg]) => [
    key, { ...cfg, attribution: overlayAttribution(key) },
  ]),
);

function detectGeomType(geojson) {
  const features = geojson?.features || [];
  const type = features.find((f) => f?.geometry?.type)?.geometry?.type || 'Polygon';
  if (type.includes('Point')) return 'points';
  if (type.includes('Line')) return 'line';
  return 'polygon';
}

export default function MapCanvas({ onReady, project, template, onFeatureClick, onMapClick, annotationToolRef, trimLayerId = null, featureStyleLayerId = null, onOverlayError, zones = null, legendItems = null, registryNotice = true }) {
  const mapRef = useRef(null);
  // Pattern ids are document-wide; two maps on one page must not share them.
  const idPrefix = patternIdPart(useId());
  const geometryCache = useRef(null);
  if (!geometryCache.current) geometryCache.current = createLayerGeometryCache();
  const onMapClickRef = useRef(onMapClick);
  const onFeatureClickRef = useRef(onFeatureClick);
  const prevTrimLayerIdRef = useRef(null);
  const prevFeatureStyleLayerIdRef = useRef(null);
  const mapElRef = useRef(null);
  const baseLayerRef = useRef(null);
  const overlayGroupRef = useRef(null);
  const rasterRefs = useRef({});
  const regionHighlightGroupRef = useRef(null);
  const referenceRefs = useRef({});
  const reportedTileErrors = useRef(new Set());
  const onOverlayErrorRef = useRef(onOverlayError);
  const svgRendererRefs = useRef([]);
  const prevLayersRef = useRef([]);
  const leafletLayerRefsMap = useRef(new Map());
  const fxRef = useRef(null);

  useEffect(() => { onMapClickRef.current = onMapClick; }, [onMapClick]);
  useEffect(() => { onFeatureClickRef.current = onFeatureClick; }, [onFeatureClick]);
  useEffect(() => { onOverlayErrorRef.current = onOverlayError; }, [onOverlayError]);

  useEffect(() => {
    if (mapRef.current || !mapElRef.current) return;

    const map = L.map(mapElRef.current, {
      center: [56, -123],
      zoom: 5,
      zoomControl: false,
      preferCanvas: true,
      zoomSnap: 0.25,
      zoomDelta: 0.5,
      wheelPxPerZoomLevel: 120,
    });

    map.dragging.enable();
    map.scrollWheelZoom.enable();
    map.doubleClickZoom.enable();
    map.boxZoom.enable();
    map.keyboard.enable();

    map.on('click', (event) => onMapClickRef.current?.(event.latlng));

    const regionHighlightPane = map.createPane('regionHighlightPane');
    regionHighlightPane.style.zIndex = 355;
    // Georeferenced images: above the basemap, below the reference overlays
    // and every vector layer.
    const rasterPane = map.createPane('rasterPane');
    rasterPane.style.zIndex = 320;

    overlayGroupRef.current = L.layerGroup().addTo(map);
    regionHighlightGroupRef.current = L.layerGroup().addTo(map);
    mapRef.current = map;
    onReady?.(map);
  }, [onReady]);

  // Quebec claims on the map: the GESTIM source line, the not-official notice
  // and the data agreement link, in the map's own attribution, on every page
  // that draws a map (editor, share page). registryNotice={false}: the page
  // prints the notice itself (the embed's attribution strip covers this corner).
  const showsQuebecClaims = registryNotice && projectShowsQuebecClaims(project);
  useEffect(() => {
    const control = mapRef.current?.attributionControl;
    if (!control || !showsQuebecClaims) return undefined;
    control.addAttribution(QC_ATTRIBUTION_HTML);
    return () => { control.removeAttribution(QC_ATTRIBUTION_HTML); };
  }, [showsQuebecClaims]);

  useEffect(() => () => {
    if (mapRef.current) {
      mapRef.current.remove();
      mapRef.current = null;
      overlayGroupRef.current = null;
      rasterRefs.current = {};
      regionHighlightGroupRef.current = null;
      baseLayerRef.current = null;
      referenceRefs.current = {};
    }
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const key = project?.layout?.basemap || 'light';
    const cfg = basemapConfig(key);

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
      baseLayerRef.current = null;
    }

    const opacity = Math.max(0, Math.min(1, Number(project?.layout?.basemapOpacity ?? 1)));
    // Container background: the blank basemap's chosen colour, or white under
    // 'white' and under a faded basemap — which is what export paints there.
    map.getContainer().style.backgroundColor = key === 'blank'
      ? (project?.layout?.blankBg || '#ffffff')
      : (!cfg.url || opacity < 1 ? '#ffffff' : '');

    if (!cfg.url) return; // blank basemap — no tile layer

    const base = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      opacity,
      maxZoom: 21,
      // Every tile service stops publishing somewhere. Past that level Leaflet
      // upscales the deepest tile it can actually get instead of requesting
      // one that does not exist and leaving the basemap blank underneath the
      // claims — which is indistinguishable from the Blank basemap.
      maxNativeZoom: cfg.maxNativeZoom,
      crossOrigin: true,
      updateWhenIdle: true,
      keepBuffer: 4,
      zIndex: 200,
    });
    const layers = [base];
    if (cfg.reliefUrl) layers.push(L.tileLayer(cfg.reliefUrl, { attribution: cfg.attribution, crossOrigin: true, maxZoom: 21, maxNativeZoom: 16, opacity: opacity * cfg.reliefOpacity, zIndex: 201 }));
    baseLayerRef.current = L.layerGroup(layers).addTo(map);
  }, [project?.layout?.basemap, project?.layout?.blankBg, project?.layout?.basemapOpacity]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    const enabled = project?.layout?.referenceOverlays || {};
    const baseOpacity = Number(project?.layout?.referenceOpacity || 0.65);

    Object.entries(REFERENCE_OVERLAYS).forEach(([key, cfg]) => {
      const active = Boolean(enabled[key]);
      const existing = referenceRefs.current[key];

      if (!active && existing) {
        map.removeLayer(existing);
        delete referenceRefs.current[key];
        return;
      }

      if (active && !existing) {
        const opts = {
          attribution: cfg.attribution,
          maxZoom: cfg.maxZoom || 20,
          // Same reason as the basemap: past a service's deepest published
          // level, upscale rather than ask for tiles that do not exist.
          maxNativeZoom: cfg.maxNativeZoom,
          crossOrigin: true,
          updateWhenIdle: true,
          keepBuffer: 3,
          opacity: Math.max(0.2, Math.min(1, baseOpacity * cfg.opacityFactor)),
          zIndex: cfg.zIndex,
        };
        // WMS overlays (e.g. USGS geology) still render as <img> tiles, so
        // export capture treats them identically to XYZ layers.
        const tiles = cfg.wms
          ? L.tileLayer.wms(cfg.url, { ...opts, ...cfg.wms })
          : L.tileLayer(cfg.url, opts);

        // Say so when a tile service stops answering.
        //
        // Nothing listened for this, and the cost was concrete. The bedrock
        // geology overlay stopped rendering and the ONLY symptom was a toggle
        // that appeared to do nothing — which is indistinguishable from a
        // subtle layer that is working correctly. Users do not report that, so
        // it went unnoticed, and when it was finally investigated the absence
        // of any signal led to the wrong conclusion (that the upstream service
        // was dead) and very nearly to deleting a working feature.
        //
        // Every one of these is a third-party service outside our control.
        // Reported once per overlay per session — a broken source emits an
        // error for every tile in view, and the guard is what keeps Admin →
        // Health readable rather than flooded.
        tiles.on('tileerror', () => {
          if (reportedTileErrors.current.has(key)) return;
          reportedTileErrors.current.add(key);
          reportError(`Reference overlay "${key}" failed to load tiles`, {
            kind: 'warning',
            context: { tiles: true, overlay: key, url: cfg.url },
          });
          onOverlayErrorRef.current?.(key);
        });

        referenceRefs.current[key] = tiles;
        tiles.addTo(map);
        return;
      }

      if (active && existing) {
        existing.setOpacity(Math.max(0.2, Math.min(1, baseOpacity * cfg.opacityFactor)));
      }
    });
  }, [project?.layout?.referenceOverlays, project?.layout?.referenceOpacity]);

  // Raster images and custom tile services, keyed by layer id. Rebuilt only
  // for the layer that changed: an image overlay holds a data URL that is
  // expensive to re-decode on every unrelated edit.
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const wanted = new Map();
    (project?.layers || []).forEach((layer, index) => {
      if (layer?.type === 'raster' || layer?.type === 'tiles') wanted.set(layer.id, { layer, index });
    });
    for (const [id, existing] of Object.entries(rasterRefs.current)) {
      const w = wanted.get(id);
      if (!w || w.layer.visible === false || w.layer !== existing.layer) {
        if (existing.leaflet) map.removeLayer(existing.leaflet);
        delete rasterRefs.current[id];
      }
    }
    wanted.forEach(({ layer, index }, id) => {
      if (layer.visible === false || rasterRefs.current[id]) return;
      let leaflet;
      if (layer.type === 'raster') {
        const r = layer.raster || {};
        if (!r.dataUri || !r.bounds) return;
        if (r.corners) {
          // An imported figure, turned by its fit: a lazy overlay of its own.
          const entry = { layer, leaflet: null };
          rasterRefs.current[id] = entry;
          import('../utils/figureOverlay.js').then(({ figureOverlay }) => {
            if (rasterRefs.current[id] !== entry || mapRef.current !== map) return;
            entry.leaflet = figureOverlay(r, { pane: 'rasterPane', zIndex: index }).addTo(map);
          }).catch(() => reportError('Imported figure overlay could not load', { kind: 'asset_load' }));
          return;
        }
        leaflet = L.imageOverlay(r.dataUri, [[r.bounds.south, r.bounds.west], [r.bounds.north, r.bounds.east]], {
          opacity: r.opacity ?? 0.85, pane: 'rasterPane', zIndex: index, interactive: false,
        });
      } else {
        const t = layer.tiles || {};
        const opts = { opacity: t.opacity ?? 0.8, crossOrigin: true, updateWhenIdle: true, keepBuffer: 3, zIndex: 330 + index, maxZoom: 21, attribution: t.attribution || '' };
        leaflet = t.kind === 'wms'
          ? L.tileLayer.wms(t.url, { ...opts, ...(t.wms || {}) })
          : L.tileLayer(t.url, opts);
        leaflet.on('tileerror', () => {
          if (reportedTileErrors.current.has(id)) return;
          reportedTileErrors.current.add(id);
          onOverlayErrorRef.current?.(id);
        });
      }
      leaflet.addTo(map);
      rasterRefs.current[id] = { layer, leaflet };
    });
  }, [project?.layers]);

  useEffect(() => {
    const group = regionHighlightGroupRef.current;
    if (!group) return;
    group.clearLayers();
    const highlights = project?.layout?.regionHighlights || [];
    if (!highlights.length) return;
    let cancelled = false;
    import('../assets/regionsNA.json').then(({ default: regions }) => {
      if (cancelled) return;
      highlights.forEach(({ regionId, color, opacity }) => {
        const region = regions.find(r => r.id === regionId);
        if (!region) return;
        L.geoJSON({ type: 'Feature', geometry: { type: 'Polygon', coordinates: region.coordinates } }, {
          pane: 'regionHighlightPane', style: () => ({ fillColor: color || '#ef4444', fillOpacity: opacity ?? 0.45, stroke: false, weight: 0 }),
        }).addTo(group);
      });
    }).catch(() => { if (!cancelled) reportError('Region highlight geometry could not load', { kind: 'asset_load' }); });
    return () => { cancelled = true; };
  }, [project?.layout?.regionHighlights]);

  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    const newLayers = project?.layers || [];
    const oldLayers = prevLayersRef.current;

    // Style-only fast path: if no layer was added/removed, no GeoJSON changed, no visibility
    // changed, and no fill pattern changed, skip the full rebuild and just update styles.
    // Entering or leaving trim mode changes whether a layer is dissolved, which
    // is a geometry change, not a style one. Rebuild.
    const trimChanged = prevTrimLayerIdRef.current !== trimLayerId;
    prevTrimLayerIdRef.current = trimLayerId;
    // Same for per-shape styling: it lifts the dissolve for its layer.
    const stylingChanged = prevFeatureStyleLayerIdRef.current !== featureStyleLayerId;
    prevFeatureStyleLayerIdRef.current = featureStyleLayerId;

    const isStyleOnly =
      !trimChanged && !stylingChanged &&
      newLayers.length === oldLayers.length &&
      leafletLayerRefsMap.current.size > 0 &&
      newLayers.every((nl, i) => {
        const ol = oldLayers[i];
        return ol && nl.id === ol.id && nl.geojson === ol.geojson &&
               nl.visible === ol.visible && nl.type !== 'points' &&
               // Removing a feature changes featureOverrides, NOT geojson and
               // NOT style — so without this the fast path would swallow it and
               // the removed claim would stay on screen until some unrelated
               // edit forced a rebuild. setFeatureOverride replaces the object,
               // so reference equality is the right test.
               nl.featureOverrides === ol.featureOverrides &&
               nl.classification === ol.classification &&
               nl.style?.markerShape === ol.style?.markerShape &&
               nl.style?.markerSize === ol.style?.markerSize &&
               nl.style?.customMarkerDataUri === ol.style?.customMarkerDataUri &&
               (nl.style?.fillPattern || 'none') === (ol.style?.fillPattern || 'none') &&
               // A pattern's colour and spacing live in its <pattern> tile,
               // which only a rebuild redraws; setStyle would leave it stale.
               (!hasFillPattern(nl.style) || nl.style === ol.style) &&
               !!nl.style?.dissolve === !!ol.style?.dissolve && !nl.fx === !ol.fx;
      });

    if (isStyleOnly) {
      newLayers.forEach((layer) => {
        if (layer.visible === false || !layer.geojson) return;
        const geoLayer = leafletLayerRefsMap.current.get(layer.id);
        if (!geoLayer) return;
        const geomType = detectGeomType(layer.geojson);
        // A function, not an object: an object would restyle every shape
        // alike and wipe the outline a user gave one polygon.
        geoLayer.setStyle((feature) => pathStyle(template, layer, feature, geomType));
      });
      prevLayersRef.current = newLayers;
      return;
    }

    group.clearLayers();
    // Remove stale SVG renderers from previous render to prevent pattern ID conflicts
    svgRendererRefs.current.forEach((r) => { try { r.remove(); } catch (_) {} });
    svgRendererRefs.current = [];
    leafletLayerRefsMap.current.clear();

    newLayers.forEach((layer) => {
      if (layer.visible === false || !layer.geojson) return;

      const style = getTemplateStyle(template, layer);
      const geomType = detectGeomType(layer.geojson);
      const isDrillholes = POINT_ROLES.has(layer.role) || layer.type === 'points';

      const lo = style.layerOpacity ?? 1;
      const hasPattern = hasFillPattern(style) && geomType !== 'line' && !layer.fx;
      const svgRenderer = hasPattern ? L.svg({ padding: 0.1 }) : undefined;
      if (svgRenderer) svgRendererRefs.current.push(svgRenderer);

      // Use SVG renderer (overlayPane) for drillholes so they stack above canvas polygon fills.
      // overlayPane SVG has pointer-events:auto from Leaflet CSS; custom panes do not.
      const drillholeRenderer = isDrillholes ? L.svg({ padding: 0 }) : undefined;
      if (drillholeRenderer) svgRendererRefs.current.push(drillholeRenderer);

      // Hiding a feature invalidates the geometry cache. Styling a marker or
      // another layer does not repeat an expensive polygon dissolve.
      // Trim mode always exposes individual claim identities for hit testing.
      const trimming = trimLayerId === layer.id;
      // Styling one shape needs that shape's identity, which a dissolved
      // outline does not have — so, like trim mode, it lifts the dissolve.
      const styling = featureStyleLayerId === layer.id;
      // An embedded registry layer answers a click with each claim's record, so it keeps them too.
      const registry = layer.claimInfo === 'registry';
      const geojsonData = geometryCache.current(layer, {
        dissolve: canDissolve(layer) && !trimming && !styling && !registry && geomType !== 'line' && !isDrillholes,
      });

      const geoLayer = L.geoJSON(geojsonData, {
        renderer: svgRenderer,
        style: (feature) => pathStyle(template, layer, feature, geomType),
        pointToLayer: (feature, latlng) => {
          const fKey = featureKey(feature);
          // Template role, layer style, attribute class, then this feature's
          // own override — the exporters resolve the same way.
          const fs = getFeatureStyle(template, layer, feature, fKey);
          // The same symbol the exporters draw: size is the diameter in CSS
          // px, stroke centred, no hidden minimums (utils/pointSymbol.js).
          const sym = resolvePointSymbol(fs);

          let marker;
          const customUri = style.customMarkerDataUri;
          if (customUri) {
            const s = sym.size;
            const icon = L.icon({ iconUrl: customUri, iconSize: [s, s], iconAnchor: [s / 2, s / 2], popupAnchor: [0, -s / 2 - 2] });
            marker = L.marker(latlng, { icon, opacity: lo });
          } else if (sym.shape !== 'circle') {
            const { svg, box } = symbolSvg(sym);
            const icon = L.icon({ iconUrl: `data:image/svg+xml;base64,${btoa(svg)}`, iconSize: [box, box], iconAnchor: [box / 2, box / 2], popupAnchor: [0, -box / 2 - 2] });
            marker = L.marker(latlng, { icon, opacity: lo });
          } else {
            marker = L.circleMarker(latlng, {
              renderer: drillholeRenderer,
              radius: sym.size / 2,
              color: sym.stroke,
              fillColor: sym.fill,
              fillOpacity: lo,
              weight: sym.strokeWidth,
              opacity: lo,
            });
          }

          if (isDrillholes) {
            marker.on('click', (e) => {
              if (annotationToolRef?.current) return;
              L.DomEvent.stopPropagation(e);
              onFeatureClickRef.current?.({ layerId: layer.id, feature, latlng });
            });
            marker.bindTooltip('Click to edit callout', { direction: 'top', offset: [0, -10], opacity: 0.9, sticky: true });
          } else {
            marker.on('click', (e) => {
              if (annotationToolRef?.current) return;
              L.DomEvent.stopPropagation(e);
              onFeatureClickRef.current?.({ layerId: layer.id, feature: null, latlng: null, isLayerSelect: true });
            });
          }

          return marker;
        },
        onEachFeature: isDrillholes ? undefined : (feature, featureLayer) => {
          if (layer.claimInfo) {
            const props = feature.properties || {};
            const ownerName = layer.claimInfo === 'registry' ? null : (layer.displayName || layer.name || null);
            featureLayer.bindTooltip(claimTooltipHtml(props, ownerName), { sticky: true, className: 'area-claims-tooltip' });
            featureLayer.bindPopup(`<div class="area-claims-popup">${claimPopupRowsHtml(props, ownerName)}</div>`);
          }
          featureLayer.on('click', (e) => {
            if (annotationToolRef?.current) return;
            L.DomEvent.stopPropagation(e);
            // `isLayerSelect` still means what it always did — a polygon click
            // selects its layer, not the individual shape. But the feature and
            // the click point ride along now, so trim mode can act on the one
            // polygon that was actually clicked. Handlers that only read
            // isLayerSelect are unaffected.
            onFeatureClickRef.current?.({
              layerId: layer.id,
              feature,
              latlng: e.latlng || null,
              isLayerSelect: true,
            });
          });
        },
      });

      geoLayer.addTo(group);
      leafletLayerRefsMap.current.set(layer.id, geoLayer);

      if (hasPattern && svgRenderer) {
        const svgEl = svgRenderer._container;
        if (svgEl) {
          const NS = 'http://www.w3.org/2000/svg';
          let defs = svgEl.querySelector('defs');
          if (!defs) { defs = document.createElementNS(NS, 'defs'); svgEl.insertBefore(defs, svgEl.firstChild); }
          defs.innerHTML = '';
          // One pattern per fill colour and opacity actually used, so a shape
          // given its own fill hatches in that fill — as it does on export.
          // The tile is shared/fillPattern.js, as the legend swatch draws it.
          const patterns = new Map();
          const patternFor = (fillColor, fillOpacity) => {
            const key = `${fillColor}|${fillOpacity}`;
            if (patterns.has(key)) return patterns.get(key);
            const spec = fillPatternSpec({ ...style, fill: fillColor, fillOpacity });
            const patternId = `lf-pat-${idPrefix}-${patternIdPart(layer.id)}-${spec.kind}-${patterns.size}`;
            const patEl = document.createElementNS(NS, 'pattern');
            patEl.setAttribute('id', patternId);
            patEl.setAttribute('patternUnits', 'userSpaceOnUse');
            patEl.setAttribute('width', spec.size);
            patEl.setAttribute('height', spec.size);
            spec.shapes.forEach((sh) => {
              const el = document.createElementNS(NS, sh.type === 'dot' ? 'circle' : 'line');
              const attrs = sh.type === 'dot'
                ? { cx: sh.cx, cy: sh.cy, r: sh.r, fill: spec.color, 'fill-opacity': spec.opacity }
                : { x1: sh.x1, y1: sh.y1, x2: sh.x2, y2: sh.y2, stroke: spec.color, 'stroke-width': spec.strokeWidth, 'stroke-opacity': spec.opacity };
              Object.entries(attrs).forEach(([k, v]) => el.setAttribute(k, v));
              patEl.appendChild(el);
            });
            defs.appendChild(patEl);
            patterns.set(key, patternId);
            return patternId;
          };
          const applyPattern = (l) => {
            if (!l._path) return;
            const fs = getFeatureStyle(template, layer, l.feature, featureKey(l.feature));
            const patternId = patternFor(fs.fill, fs.fillOpacity);
            l._path.style.fill = `url(#${patternId})`;
            l._path.style.fillOpacity = '1';
            const orig = l._updateStyle?.bind(l);
            l._updateStyle = function () {
              if (orig) orig();
              if (this._path) { this._path.style.fill = `url(#${patternId})`; this._path.style.fillOpacity = '1'; }
            };
          };
          geoLayer.eachLayer(applyPattern);
        }
      }

      if (isDrillholes && typeof geoLayer.bringToFront === 'function') {
        geoLayer.bringToFront();
      }
    });
    prevLayersRef.current = newLayers;
  }, [project?.layers, template, trimLayerId, featureStyleLayerId, annotationToolRef, idPrefix]);

  // Geology and label styling (layer.fx) and the basemap wash (layout.wash), lazy: a map without them loads nothing.
  const layers = project?.layers, layout = project?.layout;
  const callouts = layout?.claimKey ? project?.callouts : undefined;
  useEffect(() => {
    const map = mapRef.current;
    if (!map || (!fxRef.current && !layout?.wash && !layout?.claimKey && layout?.propertyBoundaryOutline !== true && !layers?.some((l) => l.fx))) return undefined;
    let live = true;
    import('../utils/fxLayers.js').then(({ syncFx }) => {
      if (live && mapRef.current === map) fxRef.current = syncFx(map, fxRef.current, { project: { layers, layout, callouts }, template, zones, legendItems, geometry: geometryCache.current, trimLayerId, featureStyleLayerId });
    }).catch(() => reportError('Geology styling could not load', { kind: 'asset_load' }));
    return () => { live = false; };
  }, [layers, layout, callouts, template, zones, legendItems, trimLayerId, featureStyleLayerId]);

  return <div ref={mapElRef} className="leaflet-map-canvas" />;
}
