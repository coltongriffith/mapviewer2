import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { lazyGuarded, recoverFromStaleChunk } from './utils/preloadGuard';
import { serializeProject, VIEW_KEYS } from './utils/serializeProject';
import { isChunkLoadError, retryImport } from '../shared/chunkErrors.js';
import { LegendPointSwatch, LegendLineSwatch, LegendAreaSwatch } from './components/LegendSwatches.jsx';
import { hasFillPattern, DEFAULT_PATTERN_SPACING } from '../shared/fillPattern.js';
import RatioSwitcher from './components/RatioSwitcher';
import Sidebar from './components/Sidebar';
import InspectorGroup from './components/InspectorGroup';
import LayerList from './components/LayerList';
import LocatorInset from './components/LocatorInset';
import CalloutsOverlay from './components/CalloutsOverlay';
import { panelObstacles } from './utils/calloutLayout';
import LandingPage from './components/LandingPage';

import SharedMapViewer from './components/SharedMapViewer';
import UploadPanel, { groupUploadFiles } from './components/UploadPanel';
import AnnotationOverlay from './components/AnnotationOverlay';
import ShadeOverlay from './components/ShadeOverlay';
import { getSessionId } from './utils/session';
import NorthArrow, { NORTH_ARROW_STYLES } from './components/NorthArrow';
import Menu, { MenuItem, MenuSeparator, MenuLabel } from './components/Menu';
import BrandMarkInline from './components/BrandMark';

const MapCanvas = lazyGuarded(() => import('./components/MapCanvas'));
const SigninLinkStatus = lazyGuarded(() => import('./components/SigninLinkStatus'));
const LocalRecoveryNotice = lazyGuarded(() => import('./components/LocalRecoveryNotice'));
const MobileEditorBanner = lazyGuarded(() => import('./components/MobileEditorBanner'));
const MobileClaimsViewer = lazyGuarded(() => import('./components/MobileClaimsViewer'));
// The legend editor loads when the Legend group opens.
const LegendEditor = lazyGuarded(() => import('./components/LegendEditor'));
// The Style step's pickers load with the step, not with the editor.
const MapStyleGallery = lazyGuarded(() => import('./components/MapStyleGallery'));
const ThemePicker = lazyGuarded(() => import('./components/MapStyleGallery').then((m) => ({ default: m.ThemePicker })));
const DashboardPage = lazyGuarded(() => import('./components/DashboardPage'));
const AdminPage = lazyGuarded(() => import('./components/AdminPage'));
const AccountPage = lazyGuarded(() => import('./components/AccountPage'));
const TenureMonitorPage = lazyGuarded(() => import('./components/tenure/TenureMonitorPage'));
const WorkspaceScreens = lazyGuarded(() => import('./components/workspace/WorkspaceScreens'));
const ExportHDModal = lazyGuarded(() => import('./components/ExportHDModal'));
const HowToUseModal = lazyGuarded(() => import('./components/HowToUseModal'));
const ColumnMapperModal = lazyGuarded(() => import('./components/ColumnMapperModal'));
const RasterPlacementModal = lazyGuarded(() => import('./components/RasterPlacementModal'));
const FigureImport = lazyGuarded(() => import('./components/FigureImport'));
const FigureLayerControls = lazyGuarded(() => import('./components/FigureLayerControls'));
const ClassificationPanel = lazyGuarded(() => import('./components/ClassificationPanel'));
const NumericColumnInspector = lazyGuarded(() => import('./components/NumericColumnInspector'));
const AddClaimsModal = lazyGuarded(() => import('./components/AddClaimsModal'));
const ClaimLookupCard = lazyGuarded(() => import('./components/ClaimLookupCard'));
const MapTypeNudge = lazyGuarded(() => import('./components/MapTypeNudge'));
const ExportSizesLine = lazyGuarded(() => import('./components/MapTypeNudge').then((m) => ({ default: m.ExportSizesLine })));
const UpgradeModal = lazyGuarded(() => import('./components/UpgradeModal'));
const EmbedCodeDialog = lazyGuarded(() => import('./components/EmbedCodeDialog'));
const FullResOfferModal = lazyGuarded(() => import('./components/FullResOfferModal'));
const FreeVectorOfferModal = lazyGuarded(() => import('./components/FreeVectorOfferModal'));
const PublicationCheck = lazyGuarded(() => import('./components/PublicationCheck'));
const ExportBackground = lazyGuarded(() => import('./components/ExportBackground'));
// The watermark band toggle and the designer layers ZIP, in the Export step.
const ExportExtras = lazyGuarded(() => import('./components/ExportExtras'));
const Web3DExport = lazyGuarded(() => import('./components/Web3DExport'));
const DisclosureControls = lazyGuarded(() => import('./components/DisclosureControls'));
const StudioCard = lazyGuarded(() => import('./components/StudioCard'));
const StudioControls = lazyGuarded(() => import('./components/StudioControls'));
const GeoStyleControls = lazyGuarded(() => import('./components/GeoStyleControls'));
const WashControls = lazyGuarded(() => import('./components/WashControls'));
const DrillPlanOverlay = lazyGuarded(() => import('./components/DrillPlanOverlay'));
const DrillPlanControls = lazyGuarded(() => import('./components/DrillPlanControls'));
import { useLazyDrillLegend } from './utils/useDrillLegend.js';
const NameDialog = lazyGuarded(() => import('./components/NameDialog'));
import { mapName, copyName } from './utils/mapName.js';
import { loadGeoJSON, loadCSV, loadShapefileSet, MAX_FEATURES } from './utils/importers';
import {
  CALLOUT_TYPES,
  createInitialProjectState,
  FONT_OPTIONS,
  MAP_TYPES,
  mapTypeOf,
  ROLE_LABELS,
  POINT_ROLES,
  TEMPLATE_MODES,
} from './projectState';
import { EXPORT_RATIOS } from './constants';
import { applyRoleToLayer, inferRoleFromLayer, NEUTRAL_ROLES } from './mapPresets';
import { zoomForSize } from './utils/savedView';
import { logicalStageSize, screenScale } from './utils/stageScale.js';
import { getTemplate } from './templates';
import { buildLegendItems, resolveTemplateZones } from './templates/technicalResultsTemplate';
import { resolveNI43101Zones, resolveTitleStripFields } from './templates/technicalReportTemplate';
import { DEFAULT_SIDE_PANEL_GRID, resolveSidePanelZones, mapSlotPositions } from './templates/sidePanelTemplate';
import { geojsonBounds, geojsonCenter, unionBounds } from './utils/geometry';
import { autoProjectionName, formatScaleDenom, scaleDenomFromMap } from './utils/geo';
import { markerSvgUrl } from './utils/leaflet';
import { claimSummary, claimTooltipHtml, claimPopupRowsHtml, esc } from './utils/claimInfo';
import L from 'leaflet';
import { detectRegion } from './utils/detectRegion';
import { cleanLayerName } from './utils/cleanLayerName';
import regionsNA from './assets/regionsIndex.json';
import { fitProjectToTemplate } from './utils/frameMapForTemplate';
import { getThemeTokens } from './utils/themeTokens';
import { studioOn, atlasLockupLogo } from './utils/studioLayout.js';
import { saveLead, getLastLeadEmail } from './utils/leadCapture';
import { trackSearch, trackEvent, trackEventOnce } from './utils/track';
import { isPhoneDevice } from './utils/device';
import { readNudgeState, writeNudgeState, shouldShowMapTypeNudge } from './utils/mapTypeNudge';
import { createSaveCoordinator, runGuardedSave, isMissingProjectError } from './utils/saveCoordinator';
import { US_CLAIMS_ENABLED, US_STATES, US_GROUP_LABEL, US_GEOMETRY_DISCLAIMER, isUsJurisdiction } from './utils/jurisdictions';
import { parseWorkspacePath, propertyPath } from './utils/workspaceRoutes';
import { clampExportSize, canExportFormat, maxPixelRatioFor, PRO_MAX_EXPORT_PIXELS } from './utils/entitlements';
import { verifyCheckoutSession } from './utils/billing';
import { trackVerifiedPurchase } from './utils/purchaseTracking';
import { queueAccountSave, loadAccountSave, clearAccountSave } from './utils/projectStorage';
import { queueFullResExport, loadFullResExport, clearFullResExport, fullResCreditUsed, markFullResCreditUsed } from './utils/fullResExport';
import { queueFreeVectorExport, loadFreeVectorExport, clearFreeVectorExport, freeVectorUsed, markFreeVectorUsed, isFreeVectorFormat, vectorGateMode, formatLabel as vectorFormatLabel } from './utils/freeVectorExport';
import { scopingWarning } from './utils/scopingNotice';
import { CLAIM_NAME_CAVEAT } from './utils/claimProvenance';
import { OVERLAY_DESCRIPTIONS } from './utils/referenceOverlayCredits.js';
import { BASEMAPS, BASEMAP_KEYS, basemapThumb, basemapConfig } from './utils/basemapConfig.js';
import { insetStyle, insetStylePatch } from './utils/insetStyle';
import { applyLegendCustomization, groupLegendItems, renameLegendHeading, noteInLegend } from './utils/legendCustomization.js';
import { getMapFrame, projectionLabel, scaleBarHeight } from './utils/coordinateFrame.js';
import { pickScaleBar } from './utils/scaleBar.js';
import CoordinateFrameOverlay from './components/CoordinateFrameOverlay.jsx';
import { featureKey, layerFeatures, isFeatureHidden, featuresInBounds, visibleGeojson, featureLabel } from './utils/featureIdentity.js';
import { stripFeatureStyle, styledFeatureCount, sizedFeatureCount, scalePointSizes, withoutFeatureSizes } from './utils/featureStyle.js';
import { DEFAULT_POINT_SIZE, clampPointSize } from './utils/pointSymbol.js';
import { hasClassSizes, withoutClassSizes, classStyle } from './utils/classification.js';
import { addDrillTraces, isTrace } from './utils/drillTraces.js';
import {
  isRasterName, isWorldFileName, worldFileFor, parseWorldFile, boundsFromWorldFile, looksLikeLatLng,
  loadRasterImage, rasterLayer, tileLayer, validateTileSource,
} from './utils/rasterOverlay.js';
import { layerAnchorGroups, defaultAnchorForLayer, reanchorCalloutsForLayer } from './utils/featureClusters.js';
import FeatureTrimList from './components/FeatureTrimList.jsx';
import { dissolveOwnerFeatures, layersWithNearbyClaims, nearbyClaimsLegendItems } from './utils/nearbyClaims.js';
import {
  clearActiveProjectContext,
  deleteProjectRecord,
  duplicateProjectRecord,
  listProjects,
  loadDraft,
  rememberCloudRevision,
  rememberedCloudRevision,
  renameProjectRecord,
  resolveInitialWorkspace,
  saveDraft as saveDraftRecord,
  saveDraftPointer,
  DRAFT_OWNER_KEY,
  updateDraftBaseRevision,
  saveProjectRecord,
  touchLastOpenedProject,
  updateProjectThumbnailRecord,
  getAccountSettingsLocal,
  saveAccountSettingsLocal,
  getRecoveryInfo,
  exportRecoveryRecord,
  discardRecoveryRecord,
} from './utils/projectStorage';
import {
  deleteCloudProject,
  getDefaultBrandKit,
  listCloudProjects,
  listBrandKits,
  loadCloudProject,
  renameCloudProject,
  saveCloudProject,
  updateProjectThumbnail,
  applyBrandKitConfig,
  getAccountSettings,
  saveAccountSettings,
  ACCOUNT_SETTINGS_KEYS,
  shareMap,
  cloneSharedMapToCloud,
  loadSharedMap,
} from './utils/cloudStorage';
import { applyBrandKitStyle, applyBrandKitTemplate } from './brandKit';
import { applyPropertyNeighbours, propertySubject } from './utils/propertyNeighbours.js';
import { applyImportedLocatorRegion } from './utils/locatorBounds.js';
import { applyTechnicalReport } from './utils/technicalReport.js';
import TechnicalReportStrip from './components/TechnicalReportStrip.jsx';
import { technicalStripHeight } from './utils/technicalStripLayout.js';
import { applyExplorationDrill } from './utils/explorationDrill.js';
import { applyLocationAccess } from './utils/locationAccess.js';
import { useAuth } from './hooks/useAuth';
import { useStorageUsage } from './hooks/useStorageUsage';
import { supabase } from './lib/supabase';
import { renderBrandKitSwatch } from './utils/brandKitSwatch';
import { captureProjectThumbnail } from './utils/thumbnailCapture';
import UserMenu from './components/UserMenu';
import AuthModal from './components/AuthModal';
import ColorField from './components/ColorField';
import BrandKitStudio from './components/BrandKitStudio';
import { CORNER_KEY, getCornerLayout, moveToCorner, moveToCornerFirst, moveToCornerBeside, findElement } from './utils/cornerLayout';

const SAMPLE_LOGO_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 220 56" width="220" height="56">',
  '<path d="M24 4L40 4L48 18L40 32L24 32L16 18Z" fill="#b87333"/>',
  '<polygon points="32,11 22,29 42,29" fill="white"/>',
  '<polygon points="28,29 32,21 36,29" fill="#e8a06a"/>',
  '<text x="58" y="18" font-family="Arial,sans-serif" font-size="13" font-weight="700" fill="#1a2635" letter-spacing="0.8">BUCKHORN CREEK</text>',
  '<text x="58" y="31" font-family="Arial,sans-serif" font-size="9" font-weight="400" fill="#b87333" letter-spacing="2">MINING CORP.</text>',
  '<text x="58" y="45" font-family="Arial,sans-serif" font-size="8" fill="#94a3b8">Cariboo Region, British Columbia</text>',
  '</svg>',
].join('');
const SAMPLE_LOGO_URL = `data:image/svg+xml,${encodeURIComponent(SAMPLE_LOGO_SVG)}`;
const SAMPLE_ACCENT = '#b87333';

// Aurora Ridge Minerals demo logo — dark teal bg, mountain range, gold star, white text
const AURORA_LOGO_SVG = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 60" width="240" height="60">',
  '<rect width="240" height="60" rx="4" fill="#0b3533"/>',
  // mountain silhouettes
  '<polygon points="4,52 18,28 32,42 42,22 56,52" fill="#1a5c58"/>',
  '<polygon points="20,52 36,30 52,52" fill="#1e6b66"/>',
  '<polygon points="34,52 42,22 56,38 66,18 80,52" fill="#145450"/>',
  // gold star above peak
  '<polygon points="66,13 67.8,18.5 73.5,18.5 69,21.8 70.8,27.3 66,24 61.2,27.3 63,21.8 58.5,18.5 64.2,18.5" fill="#c8a84b"/>',
  // company name
  '<text x="90" y="23" font-family="Arial,sans-serif" font-size="12" font-weight="700" fill="#ffffff" letter-spacing="1.2">AURORA RIDGE</text>',
  '<text x="90" y="37" font-family="Arial,sans-serif" font-size="8.5" font-weight="400" fill="#c8a84b" letter-spacing="2.5">MINERALS</text>',
  '<text x="90" y="51" font-family="Arial,sans-serif" font-size="7.5" fill="#7ab8b4" letter-spacing="0.3">Northwestern British Columbia</text>',
  '</svg>',
].join('');
const AURORA_LOGO_URL = `data:image/svg+xml,${encodeURIComponent(AURORA_LOGO_SVG)}`;
const AURORA_ACCENT = '#c8a84b';


// Built from the same definitions the map draws with, so a preview cannot show
// one basemap while the canvas shows another — a thumbnail left pointing at a
// retired tile service still looks like a thumbnail, so nobody reports it.
const BASEMAP_OPTIONS = BASEMAP_KEYS.map((key) => ({
  key,
  label: BASEMAPS[key].label,
  thumb: basemapThumb(key),
}));

// The inspector's "Next" button for each step. Export is the last step.
const NEXT_STEP = {
  data: { step: 'style', label: 'Next: Pick a style' },
  style: { step: 'customize', label: 'Next: Customize' },
  customize: { step: 'annotate', label: 'Next: Annotate' },
  annotate: { step: 'export', label: 'Next: Export' },
};

const MARKER_TYPES = {
  circle: 'Circle',
  square: 'Square',
  triangle: 'Triangle',
  triangle_down: 'Tri ▼',
  diamond: 'Diamond',
  cross: 'Cross',
  star: 'Star',
  hexagon: 'Hexagon',
  pin: 'Pin',
  drillhole: 'DH Pin',
};

function detectLayerKind(geojson) {
  if (!geojson) return 'geojson';
  const features = geojson.type === 'FeatureCollection' ? geojson.features || [] : geojson.type === 'Feature' ? [geojson] : [];
  const first = features.find((f) => f?.geometry?.type);
  const type = first?.geometry?.type;
  if (type === 'Point' || type === 'MultiPoint') return 'points';
  return 'geojson';
}

function mergeDeep(base, patch) {
  if (!patch) return base;
  return {
    ...base,
    ...patch,
    style: patch.style ? { ...(base.style || {}), ...patch.style } : base.style,
    legend: patch.legend ? { ...(base.legend || {}), ...patch.legend } : base.legend,
  };
}

function readFileAsDataURL(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read image file.'));
    reader.readAsDataURL(file);
  });
}

// Uploaded SVG is embedded into saved projects, public share snapshots, and
// exported files, so it must not be able to execute script or pull in an
// external resource. The earlier version handled <script>, inline event
// handlers, and external <use> only — it still allowed <style> blocks, CSS
// url() references, external <image>/filter/mask references, javascript: URLs,
// and SMIL animation that can set attributes after load (audit P1-24).
const SVG_MAX_BYTES = 2 * 1024 * 1024;
const EXTERNAL_URL_RE = /^\s*(?:https?:)?\/\//i;
const DANGEROUS_URL_RE = /^\s*(?:javascript|data:text\/html|vbscript)/i;
// Attributes that can reference another resource.
const URL_ATTRS = ['href', 'xlink:href', 'src', 'filter', 'mask', 'clip-path',
  'fill', 'stroke', 'style', 'marker-start', 'marker-mid', 'marker-end'];

export function sanitizeSvgDataUrl(dataUrl) {
  const prefix = 'data:image/svg+xml';
  if (typeof dataUrl !== 'string' || !dataUrl.startsWith(prefix)) return dataUrl;

  let svgText;
  try {
    if (dataUrl.startsWith('data:image/svg+xml;base64,')) {
      svgText = atob(dataUrl.slice('data:image/svg+xml;base64,'.length));
    } else {
      svgText = decodeURIComponent(dataUrl.slice(dataUrl.indexOf(',') + 1));
    }
  } catch {
    return null; // undecodable — reject rather than pass through
  }
  if (svgText.length > SVG_MAX_BYTES) return null;

  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  if (doc.querySelector('parsererror') || !doc.documentElement
      || doc.documentElement.nodeName.toLowerCase() !== 'svg') {
    return null;
  }

  // Elements that execute, embed foreign content, load resources, or mutate
  // the document after load.
  doc.querySelectorAll(
    'script, foreignObject, style, iframe, object, embed, audio, video, '
    + 'animate, animateTransform, animateMotion, set, handler',
  ).forEach((el) => el.remove());

  doc.querySelectorAll('*').forEach((el) => {
    [...el.attributes].forEach((attr) => {
      const name = attr.name.toLowerCase();
      const value = attr.value || '';

      // Inline event handlers.
      if (name.startsWith('on')) { el.removeAttribute(attr.name); return; }

      // Any CSS that can fetch a resource, including via style="".
      if (name === 'style') {
        if (/url\s*\(/i.test(value) || /@import/i.test(value) || /expression\s*\(/i.test(value)) {
          el.removeAttribute(attr.name);
        }
        return;
      }

      if (URL_ATTRS.includes(name) || name.endsWith(':href')) {
        if (DANGEROUS_URL_RE.test(value) || EXTERNAL_URL_RE.test(value)) {
          el.removeAttribute(attr.name);
          return;
        }
        // Paint/filter servers referencing anything outside this document.
        if (/url\s*\(\s*['"]?\s*(?:https?:)?\/\//i.test(value)) {
          el.removeAttribute(attr.name);
        }
      }
    });
  });

  // An <image> with no usable href left is dead weight that may still hold a
  // stale reference in a serializer; drop it.
  doc.querySelectorAll('image').forEach((el) => {
    const href = el.getAttribute('href') || el.getAttributeNS('http://www.w3.org/1999/xlink', 'href');
    if (!href || EXTERNAL_URL_RE.test(href)) el.remove();
  });

  const clean = new XMLSerializer().serializeToString(doc.documentElement);
  if (clean.length > SVG_MAX_BYTES) return null;
  return `data:image/svg+xml,${encodeURIComponent(clean)}`;
}

/** True when the file is an SVG by MIME type or extension. */
function isSvgFile(file) {
  return file?.type === 'image/svg+xml' || (file?.name || '').toLowerCase().endsWith('.svg');
}

// An uploaded image for the map (a placed logo, a callout logo): size-checked,
// SVG sanitised, raster downscaled to 600 px wide so a project doesn't carry a
// print-size file. → { dataUrl, aspect } (height / width).
async function readImageForMap(file) {
  if (file.size > 3 * 1024 * 1024) throw new Error('Image must be under 3 MB.');
  let dataUrl = await readFileAsDataURL(file);
  if (isSvgFile(file)) {
    dataUrl = sanitizeSvgDataUrl(dataUrl);
    if (!dataUrl) throw new Error('That SVG could not be used safely — try a PNG.');
  }
  const img = new Image();
  await new Promise((resolve, reject) => { img.onload = resolve; img.onerror = () => reject(new Error('That image could not be read.')); img.src = dataUrl; });
  const w = img.naturalWidth || 1, h = img.naturalHeight || 1;
  if (!isSvgFile(file) && w > 600) {
    const canvas = document.createElement('canvas');
    canvas.width = 600; canvas.height = Math.round((600 * h) / w);
    canvas.getContext('2d').drawImage(img, 0, 0, canvas.width, canvas.height);
    dataUrl = canvas.toDataURL('image/png');
  }
  return { dataUrl, aspect: Math.max(0.05, Math.min(20, h / w)) };
}

function zoneStyle(zone) {
  if (!zone || !zone.width || !zone.height) return { display: 'none' };
  return {
    position: 'absolute',
    top: zone.top,
    left: zone.left,
    width: zone.width,
    height: zone.height,
    zIndex: 400,
  };
}

function ScaleBar({ map, projection = false, projectionName = '' }) {
  const [state, setState] = useState({ label: '1 km', width: 130 });

  useEffect(() => {
    if (!map) return;
    const update = () => {
      try {
        const bar = pickScaleBar(map);
        setState({
          label: bar.label,
          half: bar.half,
          width: bar.widthPx,
          // The zone can change as the map pans, so the datum line is refreshed
          // with the bar rather than once at mount.
          caption: projectionLabel({ projectionName }, map),
        });
      } catch {
        // noop
      }
    };
    update();
    map.on('moveend zoomend resize', update);
    return () => map.off('moveend zoomend resize', update);
  }, [map, projectionName]);

  return (
    <div className="template-card scale-card">
      <div className="scale-bar-track" style={{ width: state.width }}>
        <div className="scale-bar-fill" />
        <div className="scale-bar-fill light" />
      </div>
      <div className="scale-bar-label scale-bar-labels" style={{ width: state.width }}>
        <span>0</span><span>{state.half}</span><span>{state.label}</span>
      </div>
      {projection && <div className="scale-bar-caption">{state.caption || projectionLabel({ projectionName }, map)}</div>}
    </div>
  );
}

function applyModeToProject(project, template, mode) {
  const preset = template.modePresets?.[mode];
  if (!preset) return project;
  return {
    ...project,
    layers: project.layers.map((layer) => ({
      ...layer,
      visible: (layer.userStyled || NEUTRAL_ROLES.has(layer.role)) ? layer.visible : (preset.visibleRoles ? (preset.visibleRoles.includes(layer.role) || POINT_ROLES.has(layer.role)) : layer.visible),
    })),
    layout: {
      ...project.layout,
      mode,
      basemap: preset.basemap || project.layout.basemap,
      insetMode: project.layout.insetMode === 'custom_image' ? project.layout.insetMode : preset.insetMode || project.layout.insetMode,
      compositionPreset: preset.framing || project.layout.compositionPreset,
      referenceOverlays: {
        ...project.layout.referenceOverlays,
        ...(preset.referenceOverlays || {}),
      },
      frameVersion: (project.layout.frameVersion || 0) + 1,
    },
  };
}



function LegendLabelEditable({ label, onSave }) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const commit = () => { setEditing(false); if (draft !== label) onSave(draft); };
  if (editing) {
    return (
      <input
        autoFocus
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => { if (e.key === 'Enter') e.target.blur(); if (e.key === 'Escape') { setDraft(label); setEditing(false); } }}
        onClick={(e) => e.stopPropagation()}
        style={{ font: 'inherit', fontSize: 'inherit', border: 'none', background: 'transparent', outline: '1px solid var(--ui-focus)', borderRadius: 2, padding: '0 2px', width: '100%', minWidth: 40 }}
      />
    );
  }
  return (
    <span
      title="Click to rename"
      style={{ cursor: 'text' }}
      onClick={(e) => { e.stopPropagation(); setDraft(label); setEditing(true); }}
    >
      {label}
    </span>
  );
}


function ProjectNameInput({ initialValue, onSave, onCancel }) {
  const [value, setValue] = useState(initialValue);
  return (
    <input
      autoFocus
      className="project-name-input"
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={() => value.trim() ? onSave(value.trim()) : onCancel()}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.target.blur();
        if (e.key === 'Escape') onCancel();
      }}
      onClick={(e) => e.stopPropagation()}
    />
  );
}

function RecentProjectsModal({ entries, currentProjectId, onOpen, onRename, onDelete, onClose }) {
  const [editingId, setEditingId] = useState(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);

  return (
    <div className="recent-projects-modal" role="dialog" aria-modal="true">
      <div className="recent-projects-card">
        <div className="recent-projects-header">
          <h3>Saved Projects</h3>
          <button className="secondary-btn" type="button" onClick={onClose}>Close</button>
        </div>
        <div className="recent-projects-list">
          {entries.length ? entries.map((entry) => (
            <div
              key={entry.id}
              className={`recent-project-row${entry.id === currentProjectId ? ' current' : ''}`}
            >
              <div className="recent-project-main" onClick={() => editingId !== entry.id && onOpen(entry)}>
                {editingId === entry.id ? (
                  <ProjectNameInput
                    initialValue={entry.name}
                    onSave={(name) => { onRename(entry.id, name); setEditingId(null); }}
                    onCancel={() => setEditingId(null)}
                  />
                ) : (
                  <strong className="recent-project-name">{entry.name}</strong>
                )}
                <span className="recent-project-date">{new Date(entry.updatedAt).toLocaleString()}</span>
              </div>
              <div className="recent-project-actions" onClick={(e) => e.stopPropagation()}>
                {confirmDeleteId === entry.id ? (
                  <>
                    <span className="recent-project-confirm-label">Delete?</span>
                    <button className="proj-action-btn danger" type="button" onClick={() => { onDelete(entry.id); setConfirmDeleteId(null); }}>Yes</button>
                    <button className="proj-action-btn" type="button" onClick={() => setConfirmDeleteId(null)}>No</button>
                  </>
                ) : (
                  <>
                    <button className="proj-action-btn" type="button" aria-label="Rename" title="Rename" onClick={() => { setEditingId(entry.id); setConfirmDeleteId(null); }}>✎</button>
                    <button className="proj-action-btn danger" type="button" aria-label="Delete" title="Delete" onClick={() => { setConfirmDeleteId(entry.id); setEditingId(null); }}>✕</button>
                  </>
                )}
              </div>
            </div>
          )) : <div className="small-note">No saved projects yet.</div>}
        </div>
      </div>
    </div>
  );
}

// Human names for the reference overlays, used when one fails to load. The
// toggles read from JSX literals; this is the only place that needs to name an
// overlay outside of its own control.
const OVERLAY_LABELS = {
  context: 'Roads + Settlements',
  labels: 'Reference Labels',
  rail: 'Railways',
  geology: 'Bedrock Geology',
};

function getFeatureLabel(feature, layer) {
  const props = feature?.properties || {};
  return props.label || props.name || props.hole || props.hole_id || props.holeid || props.id || layer?.displayName || layer?.legend?.label || layer?.name || 'Drillhole';
}

function isPointStyledLayer(layer) {
  return layer?.type === 'points' || POINT_ROLES.has(layer?.role);
}

function selectValue(options, value, fallback = 'Inter') {
  return options[value] ? value : fallback;
}

// Font dropdown that surfaces the default brand kit's fonts in a "Brand kit"
// optgroup at the top, so applying a brand font is one click. Falls back to the
// plain FONT_OPTIONS list when no brand fonts are available.
function FontSelect({ value, brandFonts = [], onChange, id }) {
  return (
    <select id={id} value={selectValue(FONT_OPTIONS, value)} onChange={onChange}>
      {brandFonts.length > 0 && (
        <optgroup label="Brand kit">
          {brandFonts.map((f) => <option key={`brand-${f}`} value={f}>{f} (brand)</option>)}
        </optgroup>
      )}
      {Object.entries(FONT_OPTIONS).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

// Frame the map to the nearby-claims overlay. Used when reopening a project
// whose only geographic content is nearby claims (no uploaded layers), so the
// claims aren't left rendered off-screen.
function fitMapToAreaClaims(map, areaClaims) {
  if (!areaClaims?.features?.length) return false;
  try {
    const bounds = L.geoJSON({ type: 'FeatureCollection', features: areaClaims.features }).getBounds();
    if (bounds.isValid()) {
      map.fitBounds(bounds, { padding: [40, 40], animate: false });
      return true;
    }
  } catch { /* malformed geometry — leave the view as-is */ }
  return false;
}

// Frame the map to one layer — the explicit "Zoom to layer" action. Importing
// a layer no longer reframes a map that already has content.
function fitMapToLayer(map, layer) {
  if (!map || !layer?.geojson?.features?.length) return false;
  return fitMapToAreaClaims(map, layer.geojson);
}

function initialWorkspaceState() {
  const base = createInitialProjectState();
  const fallback = {
    ...base,
    layout: {
      ...base.layout,
      title: 'Project Map',
      subtitle: 'Claims, drillholes, and targets',
    },
  };
  return resolveInitialWorkspace(fallback);
}

// ─── NI 43-101 live tick overlay ────────────────────────────────────────────

// Maps a location/region slug (from SEO deep links and company-page CTAs) to
// the province code the claims registry uses. Only the 7 registry-backed
// provinces resolve; anything else returns undefined so callers fall back to
// the upload path rather than defaulting to BC.
const US_REGION_SLUGS = {
  nevada: 'us-nv', arizona: 'us-az', utah: 'us-ut', idaho: 'us-id',
  montana: 'us-mt', wyoming: 'us-wy', colorado: 'us-co', 'new-mexico': 'us-nm',
  california: 'us-ca', oregon: 'us-or', washington: 'us-wa',
};

const REGION_TO_PROVINCE = {
  'british-columbia': 'bc', ontario: 'on', quebec: 'qc', saskatchewan: 'sk',
  manitoba: 'mb', 'newfoundland-labrador': 'nl', newfoundland: 'nl', yukon: 'yt',
  bc: 'bc', on: 'on', qc: 'qc', sk: 'sk', mb: 'mb', nl: 'nl', yt: 'yt',
  // US federal (BLM) states — only routable when the feature is enabled;
  // with the flag off these slugs fall through to the upload path.
  ...(US_CLAIMS_ENABLED ? US_REGION_SLUGS : {}),
};

// Where an area deep link with no point opens the map, so the visitor can pick one.
const PROVINCE_VIEWS = {
  bc: [[54.5, -125], 5], on: [[49.5, -85], 5], qc: [[50.5, -73], 5], sk: [[55, -106], 5],
  mb: [[55, -97.5], 5], nl: [[53.5, -60], 5], yt: [[63.5, -135.5], 5],
};

export default function App({ initialAction = null }) {
  const mapContainerRef = useRef(null);
  const mapViewportRef = useRef(null);
  const leafletMapRef = useRef(null);
  const skipAutoFitRef = useRef(false);
  // Set by an import into a map that already has layers: the next auto-fit is
  // skipped so the user's viewport and framing layer stay where they were.
  const preserveViewRef = useRef(false);
  // Whether this map instance has had its first fit (reset when the editor map unmounts).
  const initialFitDoneRef = useRef(false);
  const dragHoverRef = useRef({});        // tracks last hover state so setDragging only fires on zone changes
  const mapSizeRef = useRef({ width: 1600, height: 1000 });
  const draggingActiveRef = useRef(false); // true while a template-zone drag is in progress; freezes ResizeObserver updates
  const logoInputRef = useRef(null);
  const imageMarkerInputRef = useRef(null);
  const imageMarkerReplaceIdRef = useRef(null);
  const calloutLogoInputRef = useRef(null);
  const calloutLogoTargetRef = useRef(null);
  const insetInputRef = useRef(null);
  const uploadInputRef = useRef(null);

  const { user, loading: authLoading, signInWithMagicLink, entitlements, tier, refreshPlan, planReady } = useAuth();
  const [storageWarningDismissed, setStorageWarningDismissed] = useState(false);
  const [showBrandKitManager, setShowBrandKitManager] = useState(false);
  const [showAuthFromGate, setShowAuthFromGate] = useState(false);
  const accountSaveTicketRef = useRef(null);
  const signupHandoffModuleRef = useRef(null);
  // Fixed for this mount: URL cleanup happens before entitlement resolution,
  // but bulk migration must keep yielding to the handoff for the whole visit.
  const signupHandoffActiveRef = useRef(new URLSearchParams(window.location.search).has('handoff'));
  // Set when a visitor arrives from a company page's "Claim this page" CTA
  // (/?claims=TICKER&claim=1). After their claims load we prompt account
  // creation — claiming a company map is the natural moment to ask for an account.
  const [claimPrompt, setClaimPrompt] = useState(null); // { company }
  // One-time, per-session nudge shown to anonymous users right after they export.
  const [showPostExportSignup, setShowPostExportSignup] = useState(false);
  const [exportLinkStatus, setExportLinkStatus] = useState(null);
  const [investorFrameRequest, setInvestorFrameRequest] = useState(0);
  const [cloudTemplates, setCloudTemplates] = useState([]);
  const [accountSettings, setAccountSettings] = useState({});

  const [screen, setScreen] = useState(() => {
    if (window.location.pathname === '/admin') return 'admin';
    if (window.location.pathname === '/dashboard') return 'dashboard';
    if (window.location.pathname === '/account') return 'account';
    if (window.location.pathname === '/tenure-monitor') return 'tenure';
    const workspaceRoute = parseWorkspacePath(window.location.pathname);
    if (workspaceRoute) return workspaceRoute.screen;
    if (window.location.pathname.startsWith('/map/')) return 'shared_view';
    return 'landing';
  });
  // Which property the property screen shows: { orgSlug, slug }; orgSlug is
  // null for an older /workspace/p/<slug> link (see utils/workspaceRoutes.js).
  const [propertyRef, setPropertyRef] = useState(() => {
    const r = parseWorkspacePath(window.location.pathname);
    return r?.screen === 'property' ? { orgSlug: r.orgSlug, slug: r.slug } : null;
  });
  // { replace: true } rewrites an older link to the canonical one in place, so
  // Back does not return to the old form and redirect forward again.
  const replaceUrlRef = useRef(false);
  const openProperty = (orgSlug, slug, { replace = false } = {}) => {
    replaceUrlRef.current = replace;
    setPropertyRef({ orgSlug: orgSlug || null, slug });
    setScreen('property');
  };
  // Where the open cloud map lives: null for a personal map, otherwise
  // { orgId, orgName, orgSlug, role, readOnly, propertyId, propertyName, propertySlug }.
  const [projectHome, setProjectHome] = useState(null);
  // A filter the dashboard's attention rows asked the monitor to open on.
  // Cleared on every other route into the monitor so it cannot linger and
  // silently filter a later visit the user did not ask to be filtered.
  const [tenureInitialFilter, setTenureInitialFilter] = useState(null);
  const [sharedMapId, setSharedMapId] = useState(() => {
    const m = window.location.pathname.match(/^\/map\/([^/]+)/);
    return m ? m[1] : null;
  });
  const initialWorkspace = useMemo(() => initialWorkspaceState(), []);
  const [project, setProject] = useState(initialWorkspace.project);
  const [projectId, setProjectId] = useState(initialWorkspace.projectId);
  // The open map's id for async completions that outlive the render.
  const projectIdRef = useRef(initialWorkspace.projectId);
  projectIdRef.current = projectId;
  const [projectName, setProjectName] = useState(initialWorkspace.projectName);
  const [web3dOpen, setWeb3dOpen] = useState(false);
  // The one name the header, saves and copies use (utils/mapName.js).
  const currentMapName = mapName(projectName, project.layout.title);
  // Save As… asks in a dialog (window.prompt blocked the page): the default name while open.
  const [saveAsName, setSaveAsName] = useState(null);
  const [recentProjects, setRecentProjects] = useState(() => listProjects());
  const [showRecentProjects, setShowRecentProjects] = useState(false);
  const [showExportModal, setShowExportModal] = useState(false);
  // Pro upsell: null | 'export' | 'projects' | 'watermark' | 'general'
  const [upgradeReason, setUpgradeReason] = useState(null);
  // A free PNG cut to the pixel cap: { mode: 'email' | 'credit', requestedPx,
  // allowedPx, returning } for the one free full-resolution export.
  const [fullResOffer, setFullResOffer] = useState(null);
  const [fullResLink, setFullResLink] = useState(null);
  const [freeVectorOffer, setFreeVectorOffer] = useState(null);
  const [freeVectorLink, setFreeVectorLink] = useState(null);
  // Opt-in publication check (export/preflight.js): off unless ticked, per session; on by default for a figure
  // with a disclosure standard (shared/disclosure.js).
  const [pubCheck, setPubCheck] = useState(null);
  const pubCheckOn = pubCheck ?? Boolean(project.layout.disclosureStandard);
  // The watermark band (item 38) and the draft mark over the map are on unless switched off for the free plan and
  // sample maps, off otherwise.
  const bandDefault = !entitlements.clean_export || project.layers.some((l) => l.dataSource === 'demo');
  const [preflight, setPreflight] = useState(null);
  const [showHelpModal, setShowHelpModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);
  const [showEmbedDialog, setShowEmbedDialog] = useState(false);
  const [showAddClaimsModal, setShowAddClaimsModal] = useState(false);
  const [addClaimsModalPath, setAddClaimsModalPath] = useState(null);
  const [addClaimsProvince, setAddClaimsProvince] = useState(null);
  const [addClaimsQuery, setAddClaimsQuery] = useState('');
  const [addClaimsAutoSearch, setAddClaimsAutoSearch] = useState(false);
  // ?mode=company|number from a deep link: which registry tab the search runs in.
  const [addClaimsMode, setAddClaimsMode] = useState(null);
  // ?mode=area: the point (or just the province) to open the Nearby Claims search at.
  const [areaDeepLink, setAreaDeepLink] = useState(null);
  // A visitor who came from an article or company page to look a claim up
  // (?intent=claims&utm_source=blog|companies): where they came from, and the
  // result card that answers the lookup on desktop. See ClaimLookupCard.
  const contentEntryRef = useRef(null);
  const [lookupCard, setLookupCard] = useState(null); // { layerIds: [] }
  // The last registry search that found nothing, for the card's request form.
  const [lastEmptySearch, setLastEmptySearch] = useState(null);
  const [hasExported, setHasExported] = useState(false);
  // ── Inspector ─────────────────────────────────────────────────────────────
  // Every editing control lives in one of five groups. The tab is only a view
  // over the same controls that were always here — nothing was removed, and
  // selecting something on the map reveals its group (see revealSection).
  const [inspectorTab, setInspectorTab] = useState('data');
  // Which group of the Customize step is open: one at a time, so the step
  // fits on one screen and a click on the map can open exactly its group.
  const [customizeGroup, setCustomizeGroup] = useState('title');
  const toggleCustomizeGroup = (id) => setCustomizeGroup((prev) => (prev === id ? null : id));
  const titleGroupRef = useRef(null);
  const legendGroupRef = useRef(null);
  const elementsGroupRef = useRef(null);
  // Under 900px the inspector is a bottom sheet over a full-height map, so it
  // starts closed: the map is the point, the controls are on demand.
  const [inspectorOpen, setInspectorOpen] = useState(false);
  // Preview hides editor-only chrome (inspector, handles, drop targets) so the
  // stage reads as the exported figure. It changes nothing about the export.
  const [previewMode, setPreviewMode] = useState(false);
  const [shareUrl, setShareUrl] = useState(null);
  const [shareLoading, setShareLoading] = useState(false);
  const [shareElapsed, setShareElapsed] = useState(0);
  const [linkCopied, setLinkCopied] = useState(false);
  const shareElapsedRef = useRef(null);
  const [pendingExportFormat, setPendingExportFormat] = useState(null);
  // Format the user was trying to export when the Pro paywall blocked them —
  // stashed across the Stripe Checkout redirect (sessionStorage survives full
  // navigation; component state does not) so the export can resume once
  // they're back and confirmed Pro, instead of silently dropping the intent.
  const [pendingProGateExport, setPendingProGateExport] = useState(null);
  const [isDirty, setIsDirty] = useState(false);
  const [selectedLayerId, setSelectedLayerId] = useState(null);
  // Id of the layer currently being trimmed, or null. Scoped to one layer so a
  // drag can never remove features from a layer the user is not working on.
  const [trimLayerId, setTrimLayerId] = useState(null);
  // Whether the shape list is open, and for which layer. Independent of
  // trimLayerId: the list is usable without arming the map, and arming the map
  // does not force a 200-row list open.
  const [trimListLayerId, setTrimListLayerId] = useState(null);
  // Per-shape styling: which layer is armed for "click a shape to style it",
  // and which shape (by stable feature key) the panel is editing.
  const [featureStyleLayerId, setFeatureStyleLayerId] = useState(null);
  const [styledFeatureKey, setStyledFeatureKey] = useState(null);
  // Reference overlays whose tiles failed this session. These are third-party
  // services, and when one stops answering the toggle simply does nothing —
  // which reads as "the app is broken" rather than "the source is down". Saying
  // which is the difference between a bug report and an informed shrug.
  const [overlayErrors, setOverlayErrors] = useState({});
  const [selectedCalloutId, setSelectedCalloutId] = useState(null);
  const [calloutConflicts, setCalloutConflicts] = useState([]);
  const [selectedFeature, setSelectedFeature] = useState(null);
  const [selectedMarkerId, setSelectedMarkerId] = useState(null);
  const [selectedEllipseId, setSelectedEllipseId] = useState(null);
  const [selectedPolygonId, setSelectedPolygonId] = useState(null);
  const [pendingPolygonPoints, setPendingPolygonPoints] = useState([]);
  const [pendingDistanceP1, setPendingDistanceP1] = useState(null);
  const [selectedDistanceLineId, setSelectedDistanceLineId] = useState(null);
  const [annotationTool, setAnnotationTool] = useState(null);
  // Billing outcome for the Tenure Monitor screen, which does not show the editor's status line.
  const [billingNotice, setBillingNotice] = useState(null);
  const [uploadStatus, setUploadStatus] = useState({ type: 'info', message: 'Drop a shapefile, GeoJSON, KML, CSV or a georeferenced image here to put your data on the map.' });
  const [exporting, setExporting] = useState(false);
  // The API can retry within the same tick that a prior export settles.
  const exportingRef = useRef(false);
  const [dragging, setDragging] = useState(null); // { id, hoverZone, ghostX, ghostY, ghostW, ghostH }
  const [resizeGuides, setResizeGuides] = useState([]);
  const [exportError, setExportError] = useState('');
  const [mapSize, setMapSize] = useState({ width: 1600, height: 1000 });
  const [saveFlash, setSaveFlash] = useState(false);
  const saveFlashTimerRef = useRef(null);
  const [activeRatio, setActiveRatio] = useState(null);
  const activeRatioRef = useRef(null);
  const [viewportSize, setViewportSize] = useState({ width: 1600, height: 1000 });
  const [featureEditorTick, setFeatureEditorTick] = useState(0);
  const [mapReady, setMapReady] = useState(false);
  // Nearby-claims overlay is backed by the project object so it persists with
  // saves/drafts (callouts, markers, etc. already do). The shim keeps the
  // existing areaClaims/setAreaClaims call sites working unchanged: reads come
  // from project.areaClaims, writes go through setProject. Other areaClaims*
  // states below (province/pickCenter/picking) stay ephemeral UI-only.
  const areaClaims = project.areaClaims ?? null;
  const setAreaClaims = useCallback((updater) => {
    setProject((p) => {
      const current = p.areaClaims ?? null;
      const nextVal = typeof updater === 'function' ? updater(current) : updater;
      if (nextVal === current) return p;
      return { ...p, areaClaims: nextVal };
    });
  }, []);
  const [areaClaimsProvince, setAreaClaimsProvince] = useState('bc');
  const [areaClaimsPickCenter, setAreaClaimsPickCenter] = useState(null); // {lat,lng} custom search origin
  const [areaClaimsPicking, setAreaClaimsPicking] = useState(false);
  const areaClaimsLayerRef = useRef(null);
  const areaClaimsPinRef = useRef(null);
  // Generation counter for nearby-claims searches: a stale response (older
  // search or one from before a reset) may not overwrite newer results.
  const areaClaimsReqRef = useRef(0);
  const bootstrappedRef = useRef(false);
  const draftWriteFailedRef = useRef(false);
  const lastSavedSnapshotRef = useRef(JSON.stringify(project));
  // Revision of the cloud row this tab last read/wrote. Sent with every
  // update so the server can refuse a save that would clobber another
  // tab's work (P1-01). null = no expectation (deliberate overwrite). Seeded
  // from the revision this browser last saved/opened the restored project at.
  // A draft records the revision it was edited from; only drafts written
  // before that existed fall back to the browser-wide remembered revision,
  // which another tab may have moved past this draft's content (ED-5).
  const initialRevision = useMemo(() => (initialWorkspace.baseRevision !== undefined
    ? initialWorkspace.baseRevision
    : rememberedCloudRevision(initialWorkspace.projectId)), [initialWorkspace]);
  const projectRevisionRef = useRef(initialRevision);
  // Every draft write records the revision its payload is based on.
  // This tab's id, stored with each draft write so another tab writing the
  // same single draft slot can be noticed (see the 'storage' listener).
  const tabIdRef = useRef(null);
  if (!tabIdRef.current) tabIdRef.current = crypto.randomUUID();
  const saveDraft = (draft) => saveDraftRecord({ ...draft, baseRevision: projectRevisionRef.current, tabId: tabIdRef.current });
  // The project as of the latest render, for writes that finish after an
  // await (the user may have kept editing meanwhile).
  const latestProjectRef = useRef(project);
  latestProjectRef.current = project;
  // A draft write still waiting on its debounce; flushed when the page hides.
  const pendingDraftRef = useRef(null);
  // Set after a local save: the draft points at the saved record, so the
  // browser doesn't keep the same map twice until the next edit.
  const draftPointerRef = useRef(null);
  const pointDraftAtSaved = (saved, savedProject) => {
    draftPointerRef.current = savedProject;
    pendingDraftRef.current = null;
    saveDraftPointer({ localProjectId: saved.id, projectName: saved.name, tabId: tabIdRef.current });
  };
  // Bumped to re-run cloud autosave after a transient failure (backoff).
  const [autosaveRetry, setAutosaveRetry] = useState(0);
  const autosaveFailuresRef = useRef(0);
  // Set when a save is refused because the row changed elsewhere.
  const [saveConflict, setSaveConflict] = useState(null);
  // Always-fresh serialization of the current project, updated by the local
  // autosave effect. Save completions compare against this to decide whether
  // dirty state may be cleared (see utils/saveCoordinator.js).
  const lastSerializedRef = useRef(lastSavedSnapshotRef.current);
  // Guards async save completions against workspace switches: every project
  // open/new/fork bumps the epoch, detaching in-flight saves from the UI.
  const saveCoordRef = useRef(createSaveCoordinator());
  const uploadQueueRef = useRef(null);
  // An import can outlive the Data tab, but must never cross workspaces.
  useEffect(() => {
    const queue = uploadQueueRef.current;
    if (queue && !queue.ticket.stillCurrent()) {
      queue.pending?.(false);
      uploadQueueRef.current = null;
      setCsvMappingData((value) => value?.uploadQueue === queue ? null : value);
      setRasterPlacement((value) => value?.uploadQueue === queue ? null : value);
      setFigureImport((value) => value?.uploadQueue === queue ? null : value);
    }
  }, [project, projectId, screen]);
  // Local state for title/subtitle so every keystroke doesn't write to project (stops flicker)
  const [localTitle, setLocalTitle] = useState(project.layout.title || '');
  const [localSubtitle, setLocalSubtitle] = useState(project.layout.subtitle || '');
  const [localLegendTitle, setLocalLegendTitle] = useState(project.layout.legendTitle ?? 'Legend');
  const [localFooterText, setLocalFooterText] = useState(project.layout.footerText || '');
  const [localMapDate, setLocalMapDate] = useState(project.layout.mapDate || '');
  const [localProjectNumber, setLocalProjectNumber] = useState(project.layout.projectNumber || '');
  const [localMapScaleNote, setLocalMapScaleNote] = useState(project.layout.mapScaleNote || '');
  const titleDebounceRef = useRef(null);
  const subtitleDebounceRef = useRef(null);
  const legendTitleDebounceRef = useRef(null);
  const footerTextDebounceRef = useRef(null);
  const mapDateDebounceRef = useRef(null);
  const projectNumberDebounceRef = useRef(null);
  const mapScaleNoteDebounceRef = useRef(null);
  const layerStyleDebounceRef = useRef(null);
  // Tracks which metadata fields have unsaved user input (debounce pending)
  // Field name → true while that field's debounced write is pending.
  const metaDirtyRef = useRef({});
  const annotationToolRef = useRef(null);
  const [editingTitleField, setEditingTitleField] = useState(null);
  const [csvMappingData, setCsvMappingData] = useState(null); // { headers, rows, filename } for ColumnMapperModal
  // { image, initialBounds, initialCrs, layerId? } for RasterPlacementModal
  const [rasterPlacement, setRasterPlacement] = useState(null);
  // { source } (a file or placed image) or { layerId } (a figure to re-fit) for the company figure dialog
  const [figureImport, setFigureImport] = useState(null);
  const [customTile, setCustomTile] = useState({ kind: 'xyz', url: '', layers: '', name: '', attribution: '', error: '' });
  const layersSectionRef = useRef(null);
  const markersSectionRef = useRef(null);
  const calloutsSectionRef = useRef(null);
  const drillholeSectionRef = useRef(null);

  const template = useMemo(() => getTemplate(project.layout?.templateId || 'technical_results_v2'), [project.layout?.templateId]);
  const selectedLayer = useMemo(() => project.layers.find((layer) => layer.id === selectedLayerId) || null, [project.layers, selectedLayerId]);
  // Disclosure state for the inspector's collapsible sections. Context data
  // (nearby claims, overlays, regions) and the Advanced style options start
  // closed; drillhole labels start open because they are the main job of the
  // Annotate step.
  const [collapsedSections, setCollapsedSections] = useState({ drillhole: false, areaClaims: true, refoverlays: true, regions: true, advancedStyle: true });
  const toggleSection = (key) => setCollapsedSections((prev) => ({ ...prev, [key]: !prev[key] }));
  const drillPlanOpen = collapsedSections.drillPlan === undefined ? !!project.drillPlan : !collapsedSections.drillPlan;

  const selectedMarker = useMemo(() => project.markers?.find((marker) => marker.id === selectedMarkerId) || null, [project.markers, selectedMarkerId]);
  const selectedEllipse = useMemo(() => project.ellipses?.find((ellipse) => ellipse.id === selectedEllipseId) || null, [project.ellipses, selectedEllipseId]);
  const selectedPolygon = useMemo(() => project.polygons?.find((poly) => poly.id === selectedPolygonId) || null, [project.polygons, selectedPolygonId]);
  const legendItems = useMemo(() => buildLegendItems(template, project.layers, project.layout), [template, project.layers, project.layout]);

  const areaClaimsLegendItems = useMemo(() => nearbyClaimsLegendItems(areaClaims), [areaClaims]);

  // Before customization — the editor needs this to offer a removed entry back,
  // which it could not do from a list the removal has already been applied to.
  // The drill plan's rows (utils/drillPlanLegend.js), loaded with the first plan; none without one.
  const drillPlanLegend = useLazyDrillLegend(project.drillPlan);
  const derivedLegendItems = useMemo(
    () => [...legendItems, ...areaClaimsLegendItems, ...drillPlanLegend],
    [legendItems, areaClaimsLegendItems, drillPlanLegend],
  );
  const allLegendItems = useMemo(
    () => applyLegendCustomization(derivedLegendItems, project.layout),
    [derivedLegendItems, project.layout],
  );
  const legendGroups = useMemo(() => groupLegendItems(allLegendItems, project.layout), [allLegendItems, project.layout]);
  const resolvedZones = useMemo(() => {
    if (project.layout?.templateId === 'ni_43101_technical') {
      return resolveNI43101Zones(template, project.layout, mapSize, allLegendItems);
    }
    if (project.layout?.templateId === 'side_panel') {
      return resolveSidePanelZones(template, project.layout, mapSize, allLegendItems);
    }
    return resolveTemplateZones(template, project.layout, mapSize, allLegendItems);
  }, [template, project.layout, mapSize, allLegendItems]);
  const mapFrame = useMemo(
    () => getMapFrame(project.layout, mapSize, { sidebarFrac: template?.sidebarFrac }),
    [project.layout, mapSize, template],
  );
  // Keep a ref so the framing effect can read the current zones without them being a reactive trigger
  const resolvedZonesRef = useRef(resolvedZones);
  useEffect(() => { resolvedZonesRef.current = resolvedZones; }, [resolvedZones]);
  const themeTokens = useMemo(() => {
    const layout = project.layout || {};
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
  }, [project.layout?.themeId, project.layout?.accentColor, project.layout?.titleBgColor, project.layout?.titleFgColor, project.layout?.panelBgColor, project.layout?.panelFgColor]);
  // The Studio theme's cards, drawn on the stage by the lazy StudioCard (the exporters paint the same).
  const studio = studioOn(project.layout);
  const sc = (kind) => <React.Suspense fallback={null}><StudioCard kind={kind} layout={project.layout} zones={resolvedZones} map={leafletMapRef.current} layers={project.layers} /></React.Suspense>;

  // Brand palette shown as one-click swatches on every color picker: the
  // current project's 5 theme colors + the default brand kit's 5 colors,
  // deduped by hex. Only valid #hex values are kept (skips rgba theme tokens).
  const brandColors = useMemo(() => {
    const HEX = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
    const layout = project.layout || {};
    const defaultKit = cloudTemplates.find((t) => t.is_default)?.config || {};
    const fields = [
      ['accentColor', 'Accent'],
      ['titleBgColor', 'Title bg'],
      ['titleFgColor', 'Title text'],
      ['panelBgColor', 'Panel bg'],
      ['panelFgColor', 'Panel text'],
    ];
    const out = [];
    const seen = new Set();
    const add = (hex, label) => {
      if (!hex || !HEX.test(hex)) return;
      const key = hex.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push({ hex, label });
    };
    // Project theme colors first (what the user is actively working with)
    for (const [key, label] of fields) add(layout[key], label);
    // Then the default brand kit's colors
    for (const [key, label] of fields) add(defaultKit[key], `Kit ${label.toLowerCase()}`);
    return out;
  }, [project.layout?.accentColor, project.layout?.titleBgColor, project.layout?.titleFgColor, project.layout?.panelBgColor, project.layout?.panelFgColor, cloudTemplates]);

  // Distinct fonts from the default brand kit, surfaced in the font pickers.
  const brandFonts = useMemo(() => {
    const kitFonts = cloudTemplates.find((t) => t.is_default)?.config?.fonts || {};
    return [...new Set(Object.values(kitFonts).filter((f) => f && FONT_OPTIONS[f]))];
  }, [cloudTemplates]);

  // Step progress for the inspector's numbered tabs, derived from project
  // state so the ticks cannot disagree with the map: data on the map, a style
  // picked, an export made. Customize and Annotate are optional, so they tick
  // once visited.
  const onbStep1 = project.layers.length > 0 || (project.areaClaims?.features?.length > 0);
  const [visitedSteps, setVisitedSteps] = useState({});
  const stepsDone = {
    data: onbStep1,
    style: onbStep1 && Boolean(project.layout?.onboardingLayoutSelected),
    customize: Boolean(visitedSteps.customize),
    annotate: Boolean(visitedSteps.annotate),
    export: hasExported,
  };

  // A pan or zoom only replaces project.mapView (and ratioMapStates); every
  // other key keeps its identity. On a map of tens of thousands of claims,
  // re-serializing the whole project after each pan froze the tab, and
  // marking it unsaved uploaded the full payload to the cloud.
  const prevProjectRef = useRef(null);
  useEffect(() => {
    const prev = prevProjectRef.current;
    prevProjectRef.current = project;
    if (!bootstrappedRef.current) {
      bootstrappedRef.current = true;
      return;
    }
    const viewOnly = Boolean(prev) && prev !== project
      && Object.keys({ ...prev, ...project }).every((k) => VIEW_KEYS.has(k) || prev[k] === project[k]);
    const serialized = serializeProject(project);
    lastSerializedRef.current = serialized;
    // Looking around is not an edit: it doesn't make the map unsaved (the view
    // is still kept in this browser's draft, and saves with the next change).
    if (!viewOnly) setIsDirty(serialized !== lastSavedSnapshotRef.current);
    // Just saved to this browser: the draft already points at that record.
    if (draftPointerRef.current === project) return undefined;
    draftPointerRef.current = null;
    const pending = { payload: project, projectId, projectName };
    pendingDraftRef.current = pending;
    const timer = window.setTimeout(() => {
      if (pendingDraftRef.current === pending) pendingDraftRef.current = null;
      const wrote = saveDraft(pending);
      if (!wrote.ok) {
        // Don't flash "Saved" on a failed write. Warn once per failure streak
        // (quota failures also raise the storage banner via its event).
        if (!draftWriteFailedRef.current) {
          draftWriteFailedRef.current = true;
          setUploadStatus({ type: 'error', message: `Couldn't auto-save to this browser (${wrote.message}). Your map is still open — export it or free up space.` });
        }
        return;
      }
      draftWriteFailedRef.current = false;
      setSaveFlash(true);
      clearTimeout(saveFlashTimerRef.current);
      saveFlashTimerRef.current = setTimeout(() => setSaveFlash(false), 2000);
    }, 250);
    return () => window.clearTimeout(timer);
  }, [project, projectId, projectName]);

  // Edits made in the last 250 ms before the tab closes or is backgrounded
  // (mobile browsers may kill it without unload) used to be lost.
  useEffect(() => {
    const flush = () => {
      const pending = pendingDraftRef.current;
      if (!pending) return;
      pendingDraftRef.current = null;
      saveDraft(pending);
    };
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // saveDraft only reads refs.
  }, []);

  // The browser keeps one unsaved draft. When another tab writes it, a reload
  // here would open that tab's map, so say so once (this tab's next edit
  // takes the slot back).
  const foreignDraftWarnedRef = useRef(false);
  useEffect(() => {
    const onStorage = (e) => {
      if (e.key !== DRAFT_OWNER_KEY || !e.newValue || e.newValue === tabIdRef.current) return;
      if (foreignDraftWarnedRef.current) return;
      foreignDraftWarnedRef.current = true;
      setUploadStatus({
        type: 'info',
        message: user
          ? 'This browser is editing a map in another tab too. Save this map to your account so neither tab\'s work depends on the other.'
          : 'This browser is editing a map in another tab too. The browser keeps unsaved work from only one tab at a time, so save this map (or export it) to keep it.',
      });
    };
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, [user]);

  // A draft restored after this browser ran out of storage is older than the
  // map the user last saw. Say so instead of restoring it silently.
  useEffect(() => {
    if (!initialWorkspace.staleSince) return;
    const when = initialWorkspace.draftUpdatedAt ? new Date(initialWorkspace.draftUpdatedAt) : null;
    const at = when && !Number.isNaN(when.getTime()) ? ` (from ${when.toLocaleString()})` : '';
    trackEvent('stale_draft_restored', {}, null);
    setUploadStatus({
      type: 'error',
      message: `This browser ran out of storage while you were editing, so this is the last version of your map that fit${at}. Later changes weren't kept. Save the map to your account or export it to keep it safe.`,
    });
    // Once, for the workspace this tab opened with.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Maps built outside the editor (the MCP connector, the agent API) arrive
  // without the province/state a file import detects, so the Standard locator
  // and its export drew the generic placeholder. Detect it once from what is on
  // the map, as an import would.
  const regionAttemptRef = useRef('');
  useEffect(() => {
    if (project.layout.autoInsetRegion) return;
    const bounds = unionBounds(project.layers
      .filter((layer) => layer.visible !== false && layer.geojson)
      .map((layer) => geojsonBounds(visibleGeojson(layer)))
      .filter(Boolean));
    if (!bounds) return;
    const key = `${projectId || ''}:${[bounds.minLng, bounds.minLat, bounds.maxLng, bounds.maxLat].map((v) => v.toFixed(3)).join(',')}`;
    if (regionAttemptRef.current === key) return;
    regionAttemptRef.current = key;
    detectRegion(bounds).then((region) => {
      // A newer project or extent has started its own attempt since.
      if (!region || regionAttemptRef.current !== key) return;
      // A detected fact, not an edit: the history effect writes it into the
      // undo steps instead of adding one (see derivedRegion there).
      historyRef.current.derivedRegion = region;
      setProject((prev) => (prev.layout.autoInsetRegion ? prev : { ...prev, layout: { ...prev.layout, autoInsetRegion: region } }));
    }).catch(() => {});
  }, [project.layers, project.layout.autoInsetRegion, projectId]);

  // Which company property (if any) the open cloud map belongs to, and the
  // user's role there: the toolbar shows it, and a viewer's edits are never
  // sent to the server. Loaded lazily, and only asks about the map when the
  // user is in a workspace at all.
  useEffect(() => {
    setProjectHome(null);
    if (!user || !projectId || !supabase) return undefined;
    let cancelled = false;
    import('./utils/workspace')
      .then(({ getProjectHome }) => getProjectHome(projectId))
      .then((home) => { if (!cancelled) setProjectHome(home); })
      .catch(() => { /* treated as a personal map; the server still decides */ });
    return () => { cancelled = true; };
  }, [user, projectId]);

  // Auto cloud-save for signed-in users editing a saved (cloud) project. The
  // local draft above already persists every 250ms; this mirrors it to the
  // cloud after ~10s of quiet so an hour of edits isn't stranded in one browser
  // until the user remembers to click Save. Manual Save/Save As still work.
  useEffect(() => {
    if (!user || !projectId || !isDirty || !supabase || projectHome?.readOnly) return;
    const t = window.setTimeout(async () => {
      const snapshot = JSON.stringify(project);
      // Ticket + snapshot captured at fire time. After the await, the
      // completion may only touch state if the workspace hasn't switched;
      // dirty may only clear if the project still matches what was saved.
      // Edits made during the save keep isDirty true, which re-arms this
      // effect for another pass — nothing newer is ever masked or cancelled.
      const ticket = saveCoordRef.current.begin();
      const flashSaved = () => {
        setSaveFlash(true);
        clearTimeout(saveFlashTimerRef.current);
        saveFlashTimerRef.current = setTimeout(() => setSaveFlash(false), 2000);
      };
      // Serialized: expectedRevision is read when THIS save starts, after any
      // save already in flight has recorded the revision it produced.
      const outcome = await saveCoordRef.current.serialize(() => runGuardedSave({
        ticket,
        snapshot,
        doSave: () => saveCloudProject({ id: projectId, name: currentMapName, payload: project, expectedRevision: projectRevisionRef.current }),
        getCurrentSerialized: () => lastSerializedRef.current,
        onSaved: (r) => { autosaveFailuresRef.current = 0; projectRevisionRef.current = r?.revision ?? null; updateDraftBaseRevision(projectId, r?.revision); lastSavedSnapshotRef.current = snapshot; setIsDirty(false); flashSaved(); },
        // Saved, but the user kept editing: advance the baseline to what the
        // cloud now holds and stay dirty so the newer edits save next pass.
        onMismatch: (r) => { projectRevisionRef.current = r?.revision ?? null; updateDraftBaseRevision(projectId, r?.revision); lastSavedSnapshotRef.current = snapshot; },
        onError: () => {},
      }));
      if (outcome.status === 'error') {
        const err = outcome.err;
        if (err?.code === 'ORG_READ_ONLY') {
          setProjectHome((h) => (h ? { ...h, readOnly: true } : h));
          setUploadStatus({ type: 'error', message: err.message });
        } else if (err?.code === 'SAVE_CONFLICT') {
          // Another tab/device saved since we loaded. Never silently clobber:
          // stop autosaving and let the user choose (P1-01).
          setSaveConflict({ name: currentMapName });
          setUploadStatus({
            type: 'error',
            message: 'This project was changed in another tab or device. Your edits here are unsaved — reload it, or choose Overwrite to keep this version.',
          });
        } else if (isMissingProjectError(err)) {
          // The map was deleted, trashed, or this account can no longer save
          // it (signed in as someone else, company access removed). Creating
          // a new row here used to resurrect deleted maps and copy one
          // account's or company's map into another account without asking.
          // Detach instead: the edits stay open and in this browser, and Save
          // creates a new map only when the user chooses to.
          if (ticket.stillCurrent()) {
            setProjectId(null);
            projectRevisionRef.current = null;
            setUploadStatus({ type: 'error', message: 'This map is no longer in your account (it was deleted, or you no longer have access). Your edits are still open in this browser — click Save to keep them as a new map.' });
          }
        } else {
          // Usually a dropped connection. Retry on its own (30 s, 1, 2, 4,
          // then every 5 min) instead of waiting for the next edit.
          const n = autosaveFailuresRef.current++;
          const delay = Math.min(30000 * 2 ** n, 300000);
          window.setTimeout(() => setAutosaveRetry((v) => v + 1), delay);
          const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
          setUploadStatus({
            type: 'error',
            message: offline
              ? 'You\'re offline, so this map couldn\'t auto-save to the cloud. Your work is safe in this browser and saves when you\'re back online.'
              : `Couldn't auto-save to the cloud (${err.message}). Your work is safe in this browser. Retrying automatically, or click Save to retry now.`,
          });
        }
      } else if (outcome.status === 'saved' || outcome.status === 'saved-but-dirty') {
        autosaveFailuresRef.current = 0;
      }
    }, 10000);
    return () => window.clearTimeout(t);
  }, [project, user, projectId, currentMapName, isDirty, projectHome?.readOnly, autosaveRetry]);

  // Back online: retry a pending cloud autosave now rather than at the next
  // backoff step.
  useEffect(() => {
    const onOnline = () => { if (autosaveFailuresRef.current > 0) setAutosaveRetry((v) => v + 1); };
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, []);

  // Warn before leaving with unsaved cloud changes. Only for signed-in users:
  // anonymous work is continuously persisted to the local draft, so a prompt
  // there would be noise. Gives auto cloud-save (or a manual Save) a chance.
  useEffect(() => {
    if (!user || !isDirty) return;
    const handler = (e) => { e.preventDefault(); e.returnValue = ''; };
    window.addEventListener('beforeunload', handler);
    return () => window.removeEventListener('beforeunload', handler);
  }, [user, isDirty]);

  useEffect(() => {
    if (user) {
      listCloudProjects().then(setRecentProjects).catch(() => setRecentProjects(listProjects()));
      listBrandKits().then(setCloudTemplates).catch(() => {});
    } else {
      setRecentProjects(listProjects());
    }
  }, [user, projectId, isDirty]);

  // Small-viewport notice: the editor renders on phones but is built for
  // desktop. Shown once per session; impressions tracked to size mobile demand
  // before investing in full touch support.
  const [showMobileBanner, setShowMobileBanner] = useState(false);
  // On a phone, claims from a registry search or a company page open in the
  // claims viewer instead of the editor: { source, layerIds, title?, initialSheet? }.
  // Choosing "Edit on this phone" turns it off for the rest of the visit.
  const [mobileViewer, setMobileViewer] = useState(null);
  const mobileViewerOffRef = useRef(false);
  // Leaving the editor (browser Back, the logo) closes it: coming back later
  // is a new visit to the editor, not to the last search.
  useEffect(() => { if (screen !== 'editor') setMobileViewer(null); }, [screen]);
  useEffect(() => {
    if (screen !== 'editor') return;
    let dismissed = false;
    try { dismissed = !!sessionStorage.getItem('em_mobile_banner_dismissed'); } catch { /* noop */ }
    if (dismissed || !isPhoneDevice()) return;
    setShowMobileBanner(true);
    trackEvent('mobile_editor_banner_shown', { screenW: window.screen?.width, screenH: window.screen?.height });
  }, [screen]);

  // ── Undo/redo ──────────────────────────────────────────────────────────────
  // History of settled project states (object refs — every update is immutable,
  // so storing references is free). 400ms debounce coalesces drags/typing into
  // one step; ring buffer caps memory at 30 snapshots.
  const historyRef = useRef({ stack: [], index: -1, restoring: false, pending: null });
  // Wipe undo history when a different map is loaded (open / new / demo / fork /
  // deep-link). Without this, Ctrl+Z could restore project A's payload into
  // project B's still-active id and the next Save would overwrite B with A.
  // NOT called on Save — saving a draft keeps the same map, so undo survives it.
  const resetHistory = () => { historyRef.current = { stack: [], index: -1, restoring: false, pending: null }; };
  useEffect(() => {
    const h = historyRef.current;
    if (h.restoring) { h.restoring = false; h.pending = null; return undefined; }
    // The locator region is detected in the background, often after the user's
    // next edit. As its own step, Undo would take back the detection rather
    // than the edit (CI caught this on a slow runner), and undoing past it
    // would bring the placeholder back. Write it into every step instead.
    const derived = h.derivedRegion;
    h.derivedRegion = null;
    if (derived) {
      h.stack = h.stack.map((s) => (s.layout?.autoInsetRegion ? s : { ...s, layout: { ...s.layout, autoInsetRegion: derived } }));
      if (!h.pending && h.stack[h.index]) { h.stack[h.index] = project; return undefined; }
    }
    // A pan or zoom only rewrites mapView: fold it into the current step rather
    // than adding one, so Ctrl+Z undoes edits instead of camera moves and a
    // session of panning cannot push real edits out of the 30-step buffer.
    const top = h.stack[h.index];
    // The first state after a load is the baseline undo returns to, so record
    // it now. Debounced, an edit made within 400ms of opening a map (a template
    // picked straight away, or on a slow machine) replaced it, and Undo then
    // had nothing to step back to.
    if (!top && !h.pending) {
      h.stack = [project];
      h.index = 0;
      return undefined;
    }
    if (!h.pending && top && Object.keys({ ...top, ...project }).every((k) => k === 'mapView' || k === 'ratioMapStates' || top[k] === project[k])) {
      h.stack[h.index] = project;
      return undefined;
    }
    h.pending = project;
    const t = setTimeout(() => {
      h.pending = null;
      h.stack = h.stack.slice(0, h.index + 1);
      h.stack.push(project);
      if (h.stack.length > 30) h.stack.shift();
      h.index = h.stack.length - 1;
    }, 400);
    return () => clearTimeout(t);
  }, [project]);

  // One step back (or forward) through the history. Shared by Ctrl+Z / Ctrl+Y
  // and the toolbar's Undo and Redo buttons.
  const stepHistory = (redoWanted) => {
    const h = historyRef.current;
    // A change made in the last 400ms hasn't been pushed yet — flush it so
    // undo steps back from what's on screen, not from an older state.
    if (h.pending) {
      h.stack = h.stack.slice(0, h.index + 1);
      h.stack.push(h.pending);
      if (h.stack.length > 30) h.stack.shift();
      h.index = h.stack.length - 1;
      h.pending = null;
    }
    if (redoWanted) {
      if (h.index >= h.stack.length - 1) return;
      h.index += 1;
    } else {
      if (h.index <= 0) return;
      h.index -= 1;
    }
    h.restoring = true;
    // Tied to this state, not a bare flag: when the undo does not change what
    // the map frames, the next fit (say, an import) must still frame.
    skipAutoFitRef.current = h.stack[h.index];
    setProject(h.stack[h.index]);
  };
  const stepHistoryRef = useRef(stepHistory);
  stepHistoryRef.current = stepHistory;

  useEffect(() => {
    const handler = (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = (e.key || '').toLowerCase();
      if (key !== 'z' && key !== 'y') return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
      if (screen !== 'editor') return;
      e.preventDefault();
      stepHistoryRef.current(key === 'y' || e.shiftKey);
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [screen]);

  // Local → cloud migration on sign-in, with per-project tracking and retries
  // (utils/cloudMigration.js). Completion is recorded only when every eligible
  // project uploaded; temporary failures retry on later sessions without
  // duplicating already-migrated projects. Local copies are never deleted.
  useEffect(() => {
    // Wait for the account's plan before starting. Otherwise a newly upgraded
    // account can be treated as Free, enter the plan-limit back-off, and never
    // retry when the Pro/Company entitlement finishes loading (PR #426 review).
    if (!user || !supabase || !planReady) return;
    // A sign-in URL carrying a map has its own verified server copy and save
    // flow below. Let that flow own the map before bulk-migrating local state;
    // otherwise both effects can create the same project in the account.
    if (signupHandoffActiveRef.current) return;
    const ticket = saveCoordRef.current.begin();
    (async () => {
      const pending = loadAccountSave();
      const { runCloudMigrationExclusive } = await import('./utils/cloudMigration');
      const openAtStart = projectIdRef.current;
      const result = await runCloudMigrationExclusive({
        userId: user.id,
        localProjects: listProjects().filter(p => p.id !== pending?.projectId),
        maxUploads: 10,
        // Over the plan's map limit, a pass stops and backs off (ED-8).
        unlimited: tier === 'pro' || tier === 'company',
        // The explicit account-save handoff owns this draft, including retries.
        draft: pending ? null : loadDraft(),
        uploadProject: ({ name, payload }) => saveCloudProject({ id: null, name, payload, silent: true }),
      });
      // If the open map was just uploaded, point the workspace at its cloud copy.
      // Left on the local id, Save failed ("not found") and autosave's fallback
      // created a second cloud copy of the same map.
      // Only if the map is still the one that was open when the pass began: a
      // manual Save during the pass already gave it a cloud row (ED-6).
      const moved = result.uploaded?.[openAtStart || 'draft'];
      if (moved?.id && ticket.stillCurrent() && projectIdRef.current === openAtStart) {
        setProjectId(moved.id);
        projectRevisionRef.current = moved.revision;
      }
      if (result.migrated > 0) {
        listCloudProjects().then(setRecentProjects).catch(() => {});
        setUploadStatus({ type: 'success', message: `${result.migrated} map${result.migrated === 1 ? '' : 's'} from this browser ${result.migrated === 1 ? 'is' : 'are'} now saved to your account.` });
      }
      if (result.tooLarge > 0) {
        // Retrying can't fix this one; say what can.
        trackEvent('cloud_migration_failed', { reason: 'too_large', count: result.tooLarge }, user.id);
        const n = result.tooLarge;
        setUploadStatus({ type: 'error', message: `${n} map${n === 1 ? ' is' : 's are'} too large to save to your account. ${n === 1 ? 'It is' : 'They are'} still safe in this browser. Remove some claim layers, then save again.` });
      } else if (result.failed > 0) {
        trackEvent('cloud_migration_failed', { reason: 'other', count: result.failed }, user.id);
        setUploadStatus({ type: 'info', message: `${result.failed} local map${result.failed === 1 ? '' : 's'} couldn't be uploaded to your account yet — they're still safe in this browser and will retry next time you sign in.` });
      }
    })();
  // Re-run when the entitlement resolves or changes so an upgrade bypasses
  // a Free-plan back-off immediately.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, planReady, tier]);

  // Funnel: editor_opened (once per browser session)
  useEffect(() => {
    if (screen !== 'editor') return;
    try {
      if (sessionStorage.getItem('em_editor_opened')) return;
      sessionStorage.setItem('em_editor_opened', '1');
    } catch { /* if sessionStorage is unavailable, still fire once per mount */ }
    trackEvent('editor_opened', {}, user?.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  // Funnel: first_layer_added — the activation event (once per browser session)
  useEffect(() => {
    if (project.layers.length === 0) return;
    try {
      if (sessionStorage.getItem('em_first_layer')) return;
      sessionStorage.setItem('em_first_layer', '1');
    } catch { /* noop */ }
    trackEvent('first_layer_added', { count: project.layers.length }, user?.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [project.layers.length]);

  const [localRecoveries, setLocalRecoveries] = useState([]);
  // Corrupted-record recovery: if a stored project blob failed to decompress,
  // the original bytes were preserved under a .recovery key. Surface a
  // non-blocking download notice and retain legacy debugging helpers — the
  // corrupted copy is never deleted automatically.
  useEffect(() => {
    const recoveries = getRecoveryInfo();
    if (!recoveries.length) return;
    window.__exportRecovery = (key) => exportRecoveryRecord(key || recoveries[0].key);
    window.__discardRecovery = (key) => discardRecoveryRecord(key || recoveries[0].key);
    setLocalRecoveries(recoveries);
  }, []);

  // When user logs in, apply their default brand kit to a fresh, empty workspace.
  // This also runs on every signed-in page load, so a restored saved project or
  // in-progress draft is left alone — re-applying would reset its template,
  // legend title, footer and overlays and then autosave that over their work.
  useEffect(() => {
    if (!user) return;
    if (projectId) return;
    getDefaultBrandKit().then((tmpl) => {
      if (tmpl?.config) {
        setProject((prev) => (prev.layers.length ? prev : { ...prev, layout: applyBrandKitConfig(tmpl.config, prev.layout) }));
      }
    }).catch(() => {});
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Load account-level defaults (company/QP/projection): from the cloud when
  // signed in, otherwise from the local mirror for anonymous users.
  useEffect(() => {
    if (user) {
      getAccountSettings().then(setAccountSettings).catch(() => {});
    } else {
      setAccountSettings(getAccountSettingsLocal());
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Merge the saved account defaults into a fresh layout (only non-empty fields).
  const seedLayoutWithSettings = (layout) => {
    const patch = {};
    for (const k of ACCOUNT_SETTINGS_KEYS) {
      if (accountSettings[k]) patch[k] = accountSettings[k];
    }
    return Object.keys(patch).length ? { ...layout, ...patch } : layout;
  };

  const handleSaveAccountSettings = async (next) => {
    setAccountSettings(next);
    try {
      if (user) await saveAccountSettings(next);
      else saveAccountSettingsLocal(next);
    } catch (err) {
      setUploadStatus({ type: 'error', message: `Could not save settings: ${err.message}` });
    }
  };

  useEffect(() => {
    const handler = () => setUploadStatus({
      type: 'error',
      message: 'Storage full — project may not be saved. Export your work to avoid losing it.',
    });
    window.addEventListener('storage-quota-exceeded', handler);
    return () => window.removeEventListener('storage-quota-exceeded', handler);
  }, []);

  // Show storage warning banner for anonymous users when local storage is getting full
  const storageUsedBytes = useStorageUsage(!user && !storageWarningDismissed);
  const showStorageWarning = !user && !storageWarningDismissed && storageUsedBytes > 3_500_000;

  // Claim-set qualifications carried on layers by the registry import: degraded
  // US state scoping, and jurisdictions the app auto-adopted instead of the user
  // picking them. Rendered over the map (see the editor-main banners) so they
  // are visible wherever the claims are, and they follow the layer through save
  // and reload because provenance lives in project state.
  // Tenure layers whose claim boundaries the province has redrawn since the
  // map was built. Keyed by layer id → { changed: string[], since: string }.
  const [staleTenureLayers, setStaleTenureLayers] = useState({});

  // A map saved in March carries March's claim outlines. When the province
  // redraws a boundary that saved map quietly becomes wrong — and it is exactly
  // the artefact that ends up in an investor deck or a technical report, long
  // after anybody remembers when it was made. So every claim layer that came
  // from Tenure Monitor is checked against the change log, and a mismatch is
  // stated on the map rather than left for the reader to discover.
  useEffect(() => {
    if (!supabase) return undefined;
    const candidates = project.layers.filter(
      (l) => l.provenance?.tenureNumbers?.length && l.provenance?.syncedAt,
    );
    if (!candidates.length) {
      setStaleTenureLayers((prev) => (Object.keys(prev).length ? {} : prev));
      return undefined;
    }
    let cancelled = false;
    (async () => {
      const next = {};
      for (const layer of candidates) {
        try {
          const { data, error } = await supabase.rpc('tenure_boundaries_changed_since', {
            p_tenure_numbers: layer.provenance.tenureNumbers,
            p_since: layer.provenance.syncedAt,
          });
          if (error || !data?.length) continue;
          next[layer.id] = {
            changed: [...new Set(data.map((r) => r.tenure_number))],
            since: layer.provenance.syncedAt,
          };
        } catch {
          // Best effort. A failed check must never block the editor — the
          // worst case is that the notice does not appear, which is the same
          // state the product was in before this existed.
        }
      }
      if (!cancelled) setStaleTenureLayers(next);
    })();
    return () => { cancelled = true; };
    // Only the identity of the tenure layers matters, not every style edit.
  }, [project.layers.map((l) => `${l.id}:${l.provenance?.syncedAt || ''}`).join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const claimProvenanceNotices = useMemo(() => {
    const out = [];
    for (const layer of project.layers) {
      const p = layer.provenance;
      if (!p) continue;
      if (p.scopingWarning) {
        out.push({
          layerId: `${layer.id}-scope`,
          layerName: layer.displayName || layer.name,
          severity: 'warning',
          title: `⚠ ${p.scopingWarning.short} — ${p.provinceLabel}`,
          detail: p.scopingWarning.detail,
        });
      }
      // Claims linked by claim name rather than by a claimant record. The map
      // must not let a reader assume ownership the data does not establish.
      if (p.resolvedAgainst === 'claim_name') {
        out.push({
          layerId: `${layer.id}-namematch`,
          layerName: layer.displayName || layer.name,
          severity: 'warning',
          title: '⚠ Matched by claim name — ownership not established',
          detail: CLAIM_NAME_CAVEAT,
        });
      }
      const stale = staleTenureLayers[layer.id];
      if (stale) {
        const n = stale.changed.length;
        out.push({
          layerId: `${layer.id}-stale`,
          layerName: layer.displayName || layer.name,
          severity: 'warning',
          title: `⚠ ${n} claim ${n === 1 ? 'boundary has' : 'boundaries have'} changed since this map was built`,
          detail: `Tenure ${stale.changed.slice(0, 8).join(', ')}`
            + `${n > 8 ? ` and ${n - 8} more` : ''} changed in the B.C. dataset after `
            + `${String(stale.since).slice(0, 10)}. Re-import the layer from Tenure Monitor `
            + 'to refresh the outlines, and verify in MTO before this map is used in a filing.',
        });
      }
      if (p.autoAdopted) {
        out.push({
          layerId: `${layer.id}-adopted`,
          layerName: layer.displayName || layer.name,
          severity: 'notice',
          title: p.autoAdopted.message,
          detail: `This jurisdiction was selected automatically because the requested one (${p.autoAdopted.requestedLabel}) returned no claims.`,
        });
      }
    }
    // The nearby-claims overlay isn't a layer, but it is claims drawn on the
    // map, so a degraded scope has to be declared for it too.
    if (areaClaims?.visible && areaClaims.scoping) {
      out.push({
        layerId: 'area-claims-scope',
        layerName: `Nearby claims (${areaClaims.radius} km)`,
        severity: 'warning',
        title: `⚠ ${areaClaims.scoping.short}`,
        detail: areaClaims.scoping.detail,
      });
    }
    return out;
  }, [project.layers, areaClaims, staleTenureLayers]);

  // Sync local fields when project changes from an external action (open, duplicate, new).
  // Cancel pending debounce timers first to prevent cross-project writes.
  useEffect(() => {
    clearTimeout(titleDebounceRef.current);
    clearTimeout(subtitleDebounceRef.current);
    clearTimeout(legendTitleDebounceRef.current);
    clearTimeout(footerTextDebounceRef.current);
    clearTimeout(mapDateDebounceRef.current);
    clearTimeout(projectNumberDebounceRef.current);
    clearTimeout(mapScaleNoteDebounceRef.current);
    metaDirtyRef.current = {};
    setLocalTitle(project.layout.title || '');
    setLocalSubtitle(project.layout.subtitle || '');
    setLocalLegendTitle(project.layout.legendTitle ?? 'Legend');
    setLocalFooterText(project.layout.footerText || '');
    setLocalMapDate(project.layout.mapDate || '');
    setLocalProjectNumber(project.layout.projectNumber || '');
    setLocalMapScaleNote(project.layout.mapScaleNote || '');
  }, [projectId]);

  // Resync individual metadata fields when layout changes externally (e.g. template applied),
  // but not while the user is actively editing that field. Title and subtitle
  // included: undo, New, a demo or a deep link can change them with projectId
  // unchanged, which left the fields showing the previous map's title.
  useEffect(() => { if (!metaDirtyRef.current.title) setLocalTitle(project.layout.title || ''); }, [project.layout.title]);
  useEffect(() => { if (!metaDirtyRef.current.subtitle) setLocalSubtitle(project.layout.subtitle || ''); }, [project.layout.subtitle]);
  useEffect(() => { if (!metaDirtyRef.current.legendTitle) setLocalLegendTitle(project.layout.legendTitle ?? 'Legend'); }, [project.layout.legendTitle]);
  useEffect(() => { if (!metaDirtyRef.current.footerText) setLocalFooterText(project.layout.footerText || ''); }, [project.layout.footerText]);
  useEffect(() => { if (!metaDirtyRef.current.mapDate) setLocalMapDate(project.layout.mapDate || ''); }, [project.layout.mapDate]);
  useEffect(() => { if (!metaDirtyRef.current.projectNumber) setLocalProjectNumber(project.layout.projectNumber || ''); }, [project.layout.projectNumber]);
  useEffect(() => { if (!metaDirtyRef.current.mapScaleNote) setLocalMapScaleNote(project.layout.mapScaleNote || ''); }, [project.layout.mapScaleNote]);

  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container) return undefined;
    const update = () => {
      if (draggingActiveRef.current) return; // freeze during template-zone drag — prevents resolvedZones from jumping
      const s = { width: container.clientWidth, height: container.clientHeight };
      setMapSize(s);
      mapSizeRef.current = s;
    };
    update();
    const ro = new ResizeObserver(update);
    ro.observe(container);
    return () => ro.disconnect();
  }, [screen]);

  useEffect(() => {
    const viewport = mapViewportRef.current;
    if (!viewport) return undefined;
    const update = () => setViewportSize({ width: viewport.clientWidth, height: viewport.clientHeight });
    update();
    const ro = new ResizeObserver(update);
    ro.observe(viewport);
    return () => ro.disconnect();
  }, [screen]);

  // Sync URL bar with screen state
  // Keep the URL in step with the current screen. pushState (not replaceState)
  // so Back and Forward actually move between landing / editor / account /
  // admin / shared map — previously every transition overwrote the same entry
  // and browser navigation did nothing useful (audit P1-17).
  useEffect(() => {
    const target = screen === 'admin' ? '/admin'
      : screen === 'dashboard' ? '/dashboard'
        : screen === 'account' ? '/account'
          : screen === 'tenure' ? '/tenure-monitor'
            : screen === 'workspace' ? '/workspace'
              : (screen === 'property' && propertyRef) ? propertyPath(propertyRef.orgSlug, propertyRef.slug)
                : screen === 'invite' ? '/invite'
                  : (screen === 'shared_view' && sharedMapId) ? `/map/${sharedMapId}`
                    : '/';
    const replace = replaceUrlRef.current;
    replaceUrlRef.current = false;
    if (window.location.pathname === target) return;
    try {
      window.history[replace ? 'replaceState' : 'pushState']({ screen, sharedMapId: sharedMapId || null }, '', target);
    } catch { /* history unavailable — URL simply won't track */ }
  }, [screen, sharedMapId, propertyRef]);

  // A signed-in customer landing on "/" should see their work, not the pitch.
  //
  // Five conditions on the redirect itself, and every one is load-bearing:
  //
  //   authLoading  — redirecting before auth resolves would bounce a signed-out
  //                  visitor off the marketing page for a moment, or worse,
  //                  land a signed-in one on the pitch and then yank it away.
  //   user         — anonymous visitors must always get the landing page. It is
  //                  the acquisition funnel and everything the SEO work points at.
  //   screen       — only from 'landing'. Never interrupt the editor, a shared
  //                  map, or a screen the user navigated to deliberately.
  //   pathname     — only at exactly "/". A deep link is an explicit destination.
  //   no params    — ?claims=, ?tenure=, ?intent= and friends all mean "open the
  //                  editor and do this"; a dashboard redirect would swallow the
  //                  request. Checked as "any query string at all" rather than a
  //                  list, so a new parameter cannot silently start being eaten.
  //
  // TWO SEPARATE PIECES OF STATE, because they answer different questions and
  // an earlier version conflated them into one ref that got both wrong:
  //
  //   wantsLandingRef       did the user ASK for the marketing page? Set by
  //                         goToLanding() at every deliberate navigation to it.
  //                         Without this, somebody who entered through
  //                         /dashboard — a bookmark, the usual case for a
  //                         returning customer — could never reach the landing
  //                         page at all: the ref had never been set, so the
  //                         first click on the wordmark bounced straight back.
  //
  //   redirectedForUserRef  which account have we already redirected? Keyed by
  //                         user id and cleared on sign-out, so this genuinely
  //                         means "once per sign-in". A single boolean meant
  //                         "once per page load", and a second sign-in in the
  //                         same tab silently stopped redirecting.
  const wantsLandingRef = useRef(false);
  const redirectedForUserRef = useRef(null);

  const goToLanding = useCallback(() => {
    wantsLandingRef.current = true;
    setScreen('landing');
  }, []);

  useEffect(() => {
    // Signing out forgets both: the next sign-in is a fresh session and should
    // be sent to its dashboard, and it should not inherit the previous user's
    // decision to sit on the marketing page.
    if (!user) {
      redirectedForUserRef.current = null;
      wantsLandingRef.current = false;
    }
  }, [user]);

  useEffect(() => {
    if (authLoading || !user) return;
    if (wantsLandingRef.current) return;
    if (redirectedForUserRef.current === user.id) return;
    if (screen !== 'landing') return;
    if (window.location.pathname !== '/') return;
    if (window.location.search) return;
    redirectedForUserRef.current = user.id;
    setScreen('dashboard');
  }, [authLoading, user, screen]);

  // Respond to Back/Forward by deriving the screen from the URL the browser
  // restored, rather than leaving the app on a screen the URL disagrees with.
  useEffect(() => {
    const onPop = (e) => {
      const path = window.location.pathname;
      const fromState = e.state?.screen;
      if (path === '/admin') setScreen('admin');
      else if (path === '/dashboard') setScreen('dashboard');
      else if (path === '/account') setScreen('account');
      else if (path === '/tenure-monitor') setScreen('tenure');
      else if (parseWorkspacePath(path)) {
        const r = parseWorkspacePath(path);
        if (r.screen === 'property') setPropertyRef({ orgSlug: r.orgSlug, slug: r.slug });
        setScreen(r.screen);
      } else if (path.startsWith('/map/')) {
        setSharedMapId(path.slice(5));
        setScreen('shared_view');
      } else {
        // '/' is either the landing page or the editor depending on how the
        // user got there; the pushed state remembers which.
        setScreen(fromState === 'editor' ? 'editor' : 'landing');
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const customExportW = project.layout.exportSettings?.customWidth || 0;
  const customExportH = project.layout.exportSettings?.customHeight || 0;
  // The stage renders at a FIXED logical size for the chosen shape and is
  // CSS-scaled to fit the window. It used to take its pixel size from the
  // window, so resizing the browser (or a side panel opening) changed the
  // composition — panels are sized in fixed pixels — and the exported size.
  const stageLogical = useMemo(() => {
    let targetRatio = null;
    if (customExportW > 0 && customExportH > 0) targetRatio = customExportW / customExportH;
    else if (activeRatio) targetRatio = EXPORT_RATIOS[activeRatio].ratio;
    return targetRatio ? logicalStageSize(targetRatio) : null;
  }, [activeRatio, customExportW, customExportH]);
  const constrainedStageSize = useMemo(() => {
    if (!stageLogical) return null;
    const PAD = 32;
    const availW = Math.max(40, viewportSize.width - PAD * 2);
    const availH = Math.max(40, viewportSize.height - PAD * 2);
    const scale = Math.min(availW / stageLogical.width, availH / stageLogical.height);
    return { ...stageLogical, scale: Number.isFinite(scale) && scale > 0 ? scale : 1 };
  }, [stageLogical, viewportSize]);

  // Stable key for the auto-fit effect — changes only when layers are added or
  // removed or their GeoJSON arrives. Turning a layer on or off and changing
  // its role used to be in the key too, so either zoomed the map out and lost
  // the user's framing; Refit Map / Use for Framing reframe on request.
  const layerFitKey = useMemo(
    () => project.layers.map(l => `${l.id}:${l.geojson ? 1 : 0}`).join('|'),
    [project.layers]
  );

  const mapStageStyle = useMemo(() => ({
    ...(constrainedStageSize ? (() => {
      const { width, height, scale } = constrainedStageSize;
      return {
        width, height,
        transform: `scale(${scale})`,
        transformOrigin: 'center center',
        // Negative margins make the layout box the scaled size, so the flex
        // parent centres what is actually visible.
        margin: `${(height * scale - height) / 2}px ${(width * scale - width) / 2}px`,
      };
    })() : {}),
    '--template-radius': project.layout.cornerRadius != null ? `${project.layout.cornerRadius}px` : `${themeTokens.panelRadius}px`,
    '--title-radius': project.layout.cornerRadius != null ? `${project.layout.cornerRadius}px` : `${themeTokens.titleRadius}px`,
    '--panel-bg': themeTokens.panelFill,
    '--panel-border': themeTokens.panelBorder,
    '--panel-shadow': themeTokens.panelShadow,
    '--title-bg': themeTokens.titleFill,
    '--title-border': themeTokens.titleBorder,
    '--title-accent': themeTokens.titleAccent || 'transparent',
    '--title-fg': themeTokens.titleText,
    '--subtitle-fg': themeTokens.subtitleText,
    '--panel-title': themeTokens.panelTitle,
    '--body-text': themeTokens.bodyText,
    '--muted-text': themeTokens.mutedText,
    '--footer-bg': themeTokens.footerFill,
    '--footer-fg': themeTokens.footerText,
    '--callout-bg': themeTokens.calloutFill,
    '--callout-border': themeTokens.calloutBorder,
    '--callout-fg': themeTokens.calloutText,
    '--north-fill': themeTokens.northArrowFill,
    '--north-fg': themeTokens.northArrowText,
    '--scale-bg': themeTokens.scaleFill,
    '--scale-stroke': themeTokens.scaleStroke,
    '--inset-bg': themeTokens.insetFill,
    '--inset-border': themeTokens.insetBorder,
    '--inset-title': themeTokens.insetTitle,
    '--inset-muted': themeTokens.insetMuted,
    '--logo-bg': themeTokens.logoFill,
    '--logo-border': themeTokens.logoBorder,
    '--font-title': `${project.layout.fonts?.title || 'Inter'}, Arial, Helvetica, sans-serif`,
    '--font-legend': `${project.layout.fonts?.legend || 'Inter'}, Arial, Helvetica, sans-serif`,
    '--font-label': `${project.layout.fonts?.label || 'Inter'}, Arial, Helvetica, sans-serif`,
    '--font-callout': `${project.layout.fonts?.callout || 'Inter'}, Arial, Helvetica, sans-serif`,
    '--font-footer': `${project.layout.fonts?.footer || 'Inter'}, Arial, Helvetica, sans-serif`,
  }), [themeTokens, constrainedStageSize, project.layout.fonts, project.layout.cornerRadius]);

  const handleRatioChange = useCallback((newRatio) => {
    const map = leafletMapRef.current;
    const prevRatio = activeRatioRef.current;

    if (map && prevRatio !== null) {
      const center = map.getCenter();
      const zoom = map.getZoom();
      setProject((p) => ({
        ...p,
        ratioMapStates: { ...(p.ratioMapStates || {}), [prevRatio]: { center: { lat: center.lat, lng: center.lng }, zoom } },
      }));
    }

    activeRatioRef.current = newRatio;
    setActiveRatio(newRatio);
    // Saved with the project, so a reload reopens in the same shape.
    // A preset ratio and a custom pixel size are mutually exclusive framing modes.
    updateLayout(newRatio ? { exportRatio: newRatio, exportSettings: { customWidth: 0, customHeight: 0 } } : { exportRatio: null });
  }, []);

  // A project opened, restored or undone carries its export shape; adopt it.
  useEffect(() => {
    const r = project.layout?.exportRatio;
    const next = r && EXPORT_RATIOS[r] ? r : null;
    if (next !== activeRatioRef.current) {
      activeRatioRef.current = next;
      setActiveRatio(next);
    }
  }, [project.layout?.exportRatio]);

  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return undefined;
    const timer = setTimeout(() => {
      map.invalidateSize({ animate: false });
      if (activeRatio) {
        const saved = project.ratioMapStates?.[activeRatio];
        if (saved?.center) {
          map.setView([saved.center.lat, saved.center.lng], saved.zoom, { animate: false });
        }
      }
    }, 60);
    return () => clearTimeout(timer);
  // A fixed-size stage keeps its logical dimensions. The free-size stage also
  // changes when Preview hides the inspector: refresh Leaflet's tile coverage
  // then, or the wider preview and PNG have an unpainted strip at the right.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stageLogical, mapSize.width, mapSize.height]);

  useEffect(() => {
    if (screen !== 'editor') {
      setMapReady(false);
      leafletMapRef.current = null;
      initialFitDoneRef.current = false;
    } else if (project.layers.length === 0 && project.areaClaims?.features?.length) {
      // Entering the editor on a claims-only project (e.g. a restored draft or a
      // reopened pin-based search): frame to the saved view / claims so they
      // aren't left rendered off-screen. Scoped to claims-only so projects with
      // uploaded layers keep their existing autofit behavior.
      skipAutoFitRef.current = true;
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen]);

  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return;
    if (preserveViewRef.current) { preserveViewRef.current = false; return; }
    // With an export shape set, the first fit on a (re)loaded map and any
    // "keep the saved view" fit restore that shape's saved view.
    const ratio = activeRatioRef.current;
    const ratioView = ratio ? project.ratioMapStates?.[ratio] : null;
    if (ratioView?.center && (!initialFitDoneRef.current || skipAutoFitRef.current === true || skipAutoFitRef.current === project)) {
      initialFitDoneRef.current = true;
      skipAutoFitRef.current = false;
      map.setView([ratioView.center.lat, ratioView.center.lng], ratioView.zoom, { animate: false });
      return;
    }
    const firstFit = !initialFitDoneRef.current;
    initialFitDoneRef.current = true;
    const noLayers = project.layers.length === 0;
    // Use the ref so cosmetic layout changes (title, logo size, opacity…) don't
    // trigger a map reframe. Only the explicit deps below cause refitting.
    // true = keep the saved view on the next fit; a project = only while that
    // project (an undo target) is the one on screen.
    const skip = skipAutoFitRef.current;
    skipAutoFitRef.current = false;
    // A reloaded project reopens at its saved view too, not refitted.
    if (skip === true || skip === project || (firstFit && project.mapView?.center)) {
      const saved = project.mapView;
      if (saved?.center && Number.isFinite(saved.zoom)) {
        // Restore the saved view — works even for claims-only projects (no
        // layers). On a different-sized window the zoom is adjusted to keep
        // the same extent in view rather than refitting to the layers.
        const zoom = zoomForSize({ zoom: saved.zoom, width: saved.screenW, height: saved.screenH }, mapSizeRef.current.width, mapSizeRef.current.height);
        map.setView([saved.center.lat, saved.center.lng], zoom, { animate: false });
      } else if (noLayers) {
        // No usable saved view and no layers — frame the nearby claims so a
        // claims-only project reopens showing its claims rather than blank.
        fitMapToAreaClaims(map, project.areaClaims);
      } else {
        // No saved view, or different screen size — fit to focus layers for this screen
        fitProjectToTemplate(
          project,
          map,
          { ...template, zones: resolvedZonesRef.current },
          project.layout.compositionPreset || template.modePresets?.[project.layout.mode]?.framing || 'balanced',
          { focusRoles: true }
        );
      }
      return;
    }
    if (noLayers) return;
    fitProjectToTemplate(
      project,
      map,
      { ...template, zones: resolvedZonesRef.current },
      project.layout.compositionPreset || template.modePresets?.[project.layout.mode]?.framing || 'balanced',
      { focusRoles: true }
    );
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mapReady, template, project.layout.frameVersion, project.layout.primaryLayerId, project.layout.compositionPreset, layerFitKey]);

  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return undefined;
    const rerender = () => setFeatureEditorTick((value) => value + 1);
    map.on('moveend zoomend resize', rerender);
    return () => map.off('moveend zoomend resize', rerender);
  }, [mapReady]);

  useEffect(() => {
    const map = leafletMapRef.current;
    if (!map) return undefined;
    let saveTimer;
    // Every move is saved — the user's and programmatic ones (fits, restores)
    // alike: with an export shape set, as that shape's view; otherwise as the
    // free-form view. Ratio views used to be saved only when switching shape,
    // so a reload lost the framing.
    const handleMoveEnd = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(() => {
        const center = map.getCenter();
        const zoom = map.getZoom();
        const view = { center: { lat: center.lat, lng: center.lng }, zoom };
        const ratio = activeRatioRef.current;
        if (ratio) {
          setProject((p) => {
            const prev = p.ratioMapStates?.[ratio];
            if (prev && prev.zoom === zoom && prev.center?.lat === view.center.lat && prev.center?.lng === view.center.lng) return p;
            return { ...p, ratioMapStates: { ...(p.ratioMapStates || {}), [ratio]: view } };
          });
        } else {
          setProject((p) => ({ ...p, mapView: { ...view, screenW: mapSizeRef.current.width, screenH: mapSizeRef.current.height } }));
        }
      }, 600);
    };
    map.on('moveend', handleMoveEnd);
    return () => { map.off('moveend', handleMoveEnd); clearTimeout(saveTimer); };
  }, [mapReady]);

  // Keyboard deletion of selected overlay elements
  useEffect(() => {
    const handler = (e) => {
      if (e.key !== 'Delete' && e.key !== 'Backspace') return;
      const tag = document.activeElement?.tagName?.toLowerCase();
      if (tag === 'input' || tag === 'textarea' || document.activeElement?.isContentEditable) return;
      let deleted = null;
      if (selectedMarkerId) {
        setProject((prev) => ({ ...prev, markers: (prev.markers || []).filter((m) => m.id !== selectedMarkerId) }));
        setSelectedMarkerId(null);
        deleted = 'Marker';
      } else if (selectedCalloutId) {
        setProject((prev) => ({ ...prev, callouts: prev.callouts.filter((c) => c.id !== selectedCalloutId) }));
        setSelectedCalloutId(null);
        deleted = 'Callout';
      } else if (selectedEllipseId) {
        setProject((prev) => ({ ...prev, ellipses: (prev.ellipses || []).filter((el) => el.id !== selectedEllipseId) }));
        setSelectedEllipseId(null);
        deleted = 'Ellipse';
      } else if (selectedPolygonId) {
        setProject((prev) => ({ ...prev, polygons: (prev.polygons || []).filter((poly) => poly.id !== selectedPolygonId) }));
        setSelectedPolygonId(null);
        deleted = 'Polygon';
      }
      if (deleted) setUploadStatus({ type: 'info', message: `${deleted} deleted — press Ctrl+Z to undo.` });
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [selectedMarkerId, selectedCalloutId, selectedEllipseId, selectedPolygonId]);

  // Selecting something on the map has to bring its controls into view, and the
  // controls now live behind a tab — so switch to the owning tab first, then
  // scroll once React has actually rendered that panel.
  const revealSection = useCallback((tabId, ref) => {
    setInspectorTab(tabId);
    requestAnimationFrame(() => {
      ref?.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    });
  }, []);

  // The first data a session adds lands on the Style step — "now pick a look"
  // is the next thing to do, and the old jump to the new layer's settings left
  // people on a form with no next step. Opening a saved map (a new project id)
  // is not a first add. The skip flag stops the import's own layer selection,
  // committed in the same render, from pulling the panel to Customize.
  const [mapTypeNudge, setMapTypeNudge] = useState(false);
  // Set by a sample / ?demo= load, read at the first layer that follows it.
  const demoLoadRef = useRef(false);
  const prevLayerCountRef = useRef(project.layers.length);
  const prevProjectIdRef = useRef(projectId);
  const skipLayerRevealRef = useRef(false);
  // The layer a first-map import selected last. Its selection can commit after
  // the import has finished and the one-tick skip above has expired (a batch
  // of files commits its final selection late), which pulled the panel from
  // Style to Customize. Skipping by id instead of by time closes that race.
  const importRevealSkipIdRef = useRef(null);
  useEffect(() => {
    const prevCount = prevLayerCountRef.current;
    const sameProject = prevProjectIdRef.current === projectId;
    prevLayerCountRef.current = project.layers.length;
    prevProjectIdRef.current = projectId;
    if (sameProject && prevCount === 0 && project.layers.length > 0) {
      // Once per session, and not for a demo, a saved map or a style already
      // chosen: offer the map types where the first layer just landed.
      const wasDemo = demoLoadRef.current;
      demoLoadRef.current = false;
      if (shouldShowMapTypeNudge({
        firstAdd: true, demo: wasDemo, projectId, layoutChosen: Boolean(project.layout.onboardingLayoutSelected),
        phone: Boolean(mobileViewer), state: readNudgeState(),
      })) {
        writeNudgeState('shown');
        setMapTypeNudge(true);
        trackEvent('onboarding_step', { step: 'map_type_nudge', action: 'shown' });
      }
      setInspectorTab('style');
      skipLayerRevealRef.current = true;
      setTimeout(() => { skipLayerRevealRef.current = false; }, 0);
    }
  }, [project.layers.length, projectId]);

  useEffect(() => {
    if (!selectedLayerId) return;
    if (selectedLayerId === importRevealSkipIdRef.current) { importRevealSkipIdRef.current = null; return; }
    if (skipLayerRevealRef.current || uploadQueueRef.current?.firstMap) return;
    setCustomizeGroup('layers');
    revealSection('customize', layersSectionRef);
  }, [selectedLayerId, revealSection]);

  useEffect(() => {
    if (selectedMarkerId) revealSection('annotate', markersSectionRef);
  }, [selectedMarkerId, revealSection]);

  useEffect(() => {
    if (selectedEllipseId) revealSection('annotate', markersSectionRef);
  }, [selectedEllipseId, revealSection]);

  useEffect(() => {
    if (selectedCalloutId) revealSection('annotate', calloutsSectionRef);
  }, [selectedCalloutId, revealSection]);

  // A click on a map element (title, legend, inset…) opens its group in the
  // Customize step. Called from the element's drag handler when the pointer
  // did not move, so dragging an element still only moves it.
  const ELEMENT_GROUPS = { title: ['title', titleGroupRef], footer: ['title', titleGroupRef], legend: ['legend', legendGroupRef] };
  const revealMapElement = (elementId) => {
    const [group, ref] = ELEMENT_GROUPS[elementId] || ['elements', elementsGroupRef];
    setCustomizeGroup(group);
    revealSection('customize', ref);
  };


  const updateLayout = (patch) => {
    setProject((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        ...patch,
        fonts: patch.fonts ? { ...(prev.layout.fonts || {}), ...patch.fonts } : prev.layout.fonts,
        referenceOverlays: patch.referenceOverlays ? { ...(prev.layout.referenceOverlays || {}), ...patch.referenceOverlays } : prev.layout.referenceOverlays,
        exportSettings: patch.exportSettings ? { ...(prev.layout?.exportSettings || {}), ...patch.exportSettings } : prev.layout?.exportSettings,
      },
    }));
  };

  // A saved brand kit on this map. "style": its colours, fonts and logo only (shared/brandKit.js), so the
  // extent, layers, callout text and data colours stay; "full": its whole saved layout, as Apply always did.
  // Either way the map records the kit id, revision and the style applied (layout.brandStyle).
  const applyKitToMap = (kit, mode = 'style') => {
    const next = (mode === 'full' ? applyBrandKitTemplate : applyBrandKitStyle)(kit, project.layout);
    updateLayout(Object.fromEntries(Object.entries(next).filter(([k]) => next[k] !== project.layout[k])));
    setUploadStatus({ type: 'success', message: `"${kit.name || 'Brand kit'}" ${mode === 'full' ? 'template' : 'style'} applied.` });
  };

  const SP_SIDEBAR_ELEMENTS = ['inset', 'legend', 'logo', 'title', 'footer', 'northArrow', 'scaleBar'];

  const makeDragHandler = (id, ghostW, ghostH) => (e) => {
    if (e.target.closest('.panel-resize-handle') || e.target.closest('.panel-delete-btn')) return;
    e.preventDefault();
    const map = leafletMapRef.current;
    if (map) map.dragging.disable();
    // Capture snapshot at drag start to prevent shaking (live ref reads cause jitter)
    const zonesSnapshot = resolvedZonesRef.current ? { ...resolvedZonesRef.current } : {};
    const isSidePanel = project.layout.templateId === 'side_panel';
    const layoutSnapshot = project.layout;

    // For northArrow/scaleBar: check if currently in the sidebar grid
    const _grid = layoutSnapshot.sidePanelGrid || layoutSnapshot.sidePanelOrder || [];
    const _inGrid = (eid) => _grid.some(item => Array.isArray(item) ? item.includes(eid) : item === eid);
    const alwaysSidebar = ['inset', 'legend', 'logo', 'title', 'footer'];
    const isInSidebar = isSidePanel && (alwaysSidebar.includes(id) || _inGrid(id));
    const isMapInSidePanel = isSidePanel && !alwaysSidebar.includes(id) && !_inGrid(id);

    let currentHoverZone = null;
    let currentGridSlot = null;
    let currentMapSlot = null;
    let finalClientX = e.clientX, finalClientY = e.clientY;
    const pressX = e.clientX, pressY = e.clientY;

    const sb = zonesSnapshot.sidebar || {};
    const sbLeft = sb.left ?? Math.round(mapSize.width * 0.72);
    const sbW = sb.width ?? Math.round(mapSize.width * 0.28);
    const innerW = sbW - 32;
    const colW = Math.floor((innerW - 8) / 2);
    const rowH = Math.floor((mapSize.height - 32) / 5);

    const effectiveGhostW = isInSidebar
      ? Math.max(ghostW, (zonesSnapshot.sidebar?.width ?? 0) - 32)
      : ghostW;

    const getMapSlots = () => {
      const sl = zonesSnapshot.sidebar?.left ?? Math.round(mapSize.width * 0.72);
      return Object.entries(mapSlotPositions(sl, mapSize.height, ghostW || 80, ghostH || 80)).map(([key, pos]) => ({ id: key, ...pos }));
    };

    // Capture container rect ONCE at drag start — prevents forced reflow on every mousemove (shaking fix)
    const containerRect = mapContainerRef.current?.getBoundingClientRect() ?? { left: 0, top: 0, width: 0, height: 0 };
    // Pointer positions are screen px; zones are logical stage px.
    const sc = screenScale(mapContainerRef.current);

    dragHoverRef.current = {};
    draggingActiveRef.current = true; // freeze ResizeObserver so mapSize can't change during drag
    // Set ghost position via CSS custom property — React can never overwrite this on re-render
    document.documentElement.style.setProperty('--ghost-x', e.clientX + 'px');
    document.documentElement.style.setProperty('--ghost-y', e.clientY + 'px');
    setDragging({ id, hoverZone: null, ghostX: e.clientX, ghostY: e.clientY, ghostW: effectiveGhostW, ghostH });
    document.body.classList.add('is-dragging');

    const onMove = (me) => {
      finalClientX = me.clientX;
      finalClientY = me.clientY;

      // Update ghost via CSS custom property — bypasses React entirely, no re-renders, no snap-back
      document.documentElement.style.setProperty('--ghost-x', me.clientX + 'px');
      document.documentElement.style.setProperty('--ghost-y', me.clientY + 'px');

      if (isInSidebar || (isSidePanel && SP_SIDEBAR_ELEMENTS.includes(id))) {
        const cursorX = ((me.clientX - containerRect.left) / sc) - sbLeft - 16;
        const cursorY = ((me.clientY - containerRect.top) / sc) - 16;
        const row = Math.max(0, Math.min(4, Math.floor(cursorY / (rowH + 6))));
        // Three targets per row, not two: the outer thirds are the left and
        // right halves, and dropping across the middle spans the row. Without
        // the middle band every drop landed in a column, so a legend could
        // only ever be half the rail wide.
        const rowW = colW * 2 + 8;
        const col = cursorX < rowW * 0.34 ? 0
          : cursorX > rowW * 0.66 ? 1
            : 'full';
        currentGridSlot = { row, col };

        let newMapSlot = null;
        // northArrow/scaleBar can also drop to map area
        if (['northArrow', 'scaleBar'].includes(id) && (((me.clientX - containerRect.left) / sc)) < sbLeft) {
          const zW = ghostW || 80, zH = ghostH || 48;
          const slots = getMapSlots();
          const cx = ((me.clientX - containerRect.left) / sc);
          const cy = ((me.clientY - containerRect.top) / sc);
          let bestKey = null, bestDist = Infinity;
          slots.forEach((s) => {
            const d = Math.hypot(cx - (s.left + zW / 2), cy - (s.top + zH / 2));
            if (d < bestDist) { bestDist = d; bestKey = s.id; }
          });
          newMapSlot = bestKey;
          currentGridSlot = null;
        }
        currentMapSlot = newMapSlot;

        // Only update React state when hover slot actually changes (not every pixel)
        const prev = dragHoverRef.current;
        const rowChanged = currentGridSlot?.row !== prev.row || currentGridSlot?.col !== prev.col;
        const mapSlotChanged = currentMapSlot !== prev.mapSlot;
        if (rowChanged || mapSlotChanged) {
          dragHoverRef.current = { row: currentGridSlot?.row, col: currentGridSlot?.col, mapSlot: currentMapSlot };
          setDragging((d) => d ? { ...d, hoverGridSlot: currentGridSlot, hoverMapSlot: currentMapSlot } : null);
        }
        return;
      }

      if (isMapInSidePanel) {
        const cursorX = ((me.clientX - containerRect.left) / sc);
        const cursorY = ((me.clientY - containerRect.top) / sc);
        const zW = ghostW || 80, zH = ghostH || 48;
        const slots = getMapSlots();
        let bestKey = null, bestDist = Infinity;
        slots.forEach((s) => {
          const d = Math.hypot(cursorX - (s.left + zW / 2), cursorY - (s.top + zH / 2));
          if (d < bestDist) { bestDist = d; bestKey = s.id; }
        });
        currentMapSlot = bestKey;
        // Only update state when map slot changes
        if (bestKey !== dragHoverRef.current.mapSlot) {
          dragHoverRef.current = { mapSlot: bestKey };
          setDragging((d) => d ? { ...d, hoverMapSlot: bestKey } : null);
        }
        return;
      }

      // Standard template: detect drop zone hover via data-slot elements
      const el = document.elementFromPoint(me.clientX, me.clientY);
      const zoneEl = el?.closest('[data-slot]');
      const hz = zoneEl ? { corner: zoneEl.dataset.corner, slot: zoneEl.dataset.slot } : null;
      currentHoverZone = hz;
      // Only update state when hover zone changes
      const prev = dragHoverRef.current;
      if (hz?.corner !== prev.hzCorner || hz?.slot !== prev.hzSlot) {
        dragHoverRef.current = { hzCorner: hz?.corner, hzSlot: hz?.slot };
        setDragging((d) => d ? { ...d, hoverZone: hz } : null);
      }
    };

    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.classList.remove('is-dragging');
      document.documentElement.style.removeProperty('--ghost-x');
      document.documentElement.style.removeProperty('--ghost-y');
      if (map) map.dragging.enable();
      // Unfreeze ResizeObserver and flush any pending size measurement
      draggingActiveRef.current = false;
      if (mapContainerRef.current) {
        const s = { width: mapContainerRef.current.clientWidth, height: mapContainerRef.current.clientHeight };
        if (s.width !== mapSizeRef.current.width || s.height !== mapSizeRef.current.height) {
          setMapSize(s);
          mapSizeRef.current = s;
        }
      }

      // A press that never moved is a click: open the element's controls in
      // the Customize step instead of re-dropping it where it already sits
      // (a drop on the far side of the canvas centre used to move it).
      if (Math.hypot(finalClientX - pressX, finalClientY - pressY) < 4) {
        setDragging(null);
        revealMapElement(id);
        return;
      }

      // Helper: remove id from grid (handles string items and [id1,id2] arrays)
      const removeFromGrid = (grid, removeId) =>
        grid.reduce((acc, row) => {
          if (Array.isArray(row)) {
            const f = row.filter(x => x !== removeId);
            if (f.length === 2) acc.push(row);
            else if (f.length === 1) acc.push(f[0]);
          } else if (row !== removeId) {
            acc.push(row);
          }
          return acc;
        }, []);

      if (isInSidebar || (isSidePanel && SP_SIDEBAR_ELEMENTS.includes(id) && currentGridSlot !== null)) {
        const baseGrid = layoutSnapshot.sidePanelGrid || layoutSnapshot.sidePanelOrder || DEFAULT_SIDE_PANEL_GRID;

        // northArrow/scaleBar dropping to map area
        if (['northArrow', 'scaleBar'].includes(id) && currentMapSlot) {
          const slots = getMapSlots();
          const sp = slots.find(s => s.id === currentMapSlot);
          if (sp) {
            const zW = ghostW || 80, zH = ghostH || 48;
            const clampedLeft = Math.max(8, Math.min(mapSize.width - zW - 8, sp.left));
            const clampedTop = Math.max(8, Math.min(mapSize.height - zH - 8, sp.top));
            const grid = removeFromGrid(baseGrid, id);
            setProject((p) => ({
              ...p,
              layout: {
                ...p.layout,
                sidePanelGrid: grid,
                sidePanelPositions: { ...(p.layout.sidePanelPositions || {}), [id]: { top: clampedTop, left: clampedLeft } },
              },
            }));
          }
          setDragging(null);
          return;
        }

        if (currentGridSlot) {
          let grid = removeFromGrid(baseGrid, id);
          const { row, col } = currentGridSlot;

          // Ensure grid has enough rows
          while (grid.length <= row) grid.push(null);

          const existingRow = grid[row];
          if (col === 'full') {
            // Spanning the row takes it over. Whatever was there moves down
            // rather than disappearing from the rail — an element that
            // vanished on a drop would look like data loss.
            const displaced = (Array.isArray(existingRow) ? existingRow : [existingRow])
              .filter((x) => x && x !== id);
            grid[row] = id;
            for (const d of displaced) grid.push(d);
          } else if (col === 0) {
            if (Array.isArray(existingRow)) {
              grid[row] = [id, existingRow[1]];
            } else if (existingRow && existingRow !== id) {
              grid[row] = [id, existingRow];
            } else {
              grid[row] = id;
            }
          } else {
            if (Array.isArray(existingRow)) {
              grid[row] = [existingRow[0], id];
            } else if (existingRow && existingRow !== id) {
              grid[row] = [existingRow, id];
            } else {
              grid[row] = id;
            }
          }

          // Keep nulls (they represent empty spacer rows), limit to 5 rows, trim trailing nulls
          grid = grid.slice(0, 5);
          while (grid.length > 0 && !grid[grid.length - 1]) grid.pop();
          updateLayout({ sidePanelGrid: grid });
        }
      } else if (isMapInSidePanel) {
        {
          const zW = ghostW || 80, zH = ghostH || 48;
          const slots = getMapSlots();
          let sp = slots.find(s => s.id === currentMapSlot);
          if (!sp) {
            const cursorX = finalClientX - containerRect.left, cursorY = finalClientY - containerRect.top;
            let bestDist = Infinity;
            slots.forEach(s => { const d = Math.hypot(cursorX - s.left, cursorY - s.top); if (d < bestDist) { bestDist = d; sp = s; } });
          }
          if (sp) {
            const clampedLeft = Math.max(8, Math.min(mapSize.width - zW - 8, sp.left));
            const clampedTop = Math.max(8, Math.min(mapSize.height - zH - 8, sp.top));
            setProject((p) => ({
              ...p,
              layout: {
                ...p.layout,
                sidePanelPositions: { ...(p.layout.sidePanelPositions || {}), [id]: { top: clampedTop, left: clampedLeft } },
              },
            }));
          }
        }
      } else {
        const cl = getCornerLayout(layoutSnapshot);
        if (currentHoverZone) {
          const { corner, slot } = currentHoverZone;
          const newCl = slot === 'first' ? moveToCornerFirst(cl, id, corner)
            : slot === 'beside' ? moveToCornerBeside(cl, id, corner)
            : moveToCorner(cl, id, corner);
          updateLayout({ cornerLayout: newCl, [CORNER_KEY[id]]: corner });
        } else {
          // Dropped on blank canvas — snap to nearest corner based on which quadrant the cursor is in
          const canvasCenterX = containerRect.left + mapSize.width / 2;
          const canvasCenterY = containerRect.top + mapSize.height / 2;
          const inferredCorner = (finalClientY < canvasCenterY ? 't' : 'b') + (finalClientX < canvasCenterX ? 'l' : 'r');
          const currentPos = findElement(cl, id);
          // Only move if inferred corner differs — same-corner drop is a no-op to preserve ordering
          if (currentPos?.corner !== inferredCorner) {
            const newCl = moveToCorner(cl, id, inferredCorner);
            updateLayout({ cornerLayout: newCl, [CORNER_KEY[id]]: inferredCorner });
          }
        }
      }
      setDragging(null);
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const startResize = (e, { direction, elemId, startW, startH, minW = 40, maxW = 800, minH = 30, maxH = 600, applyW, applyH }) => {
    e.preventDefault();
    e.stopPropagation();
    const map = leafletMapRef.current;
    if (map) map.dragging.disable();
    const sx = e.clientX, sy = e.clientY;
    const sc = screenScale(mapContainerRef.current);
    const initZone = resolvedZonesRef.current?.[elemId] || {};
    const zLeft = initZone.left != null ? initZone.left
      : initZone.right != null ? mapSize.width - initZone.right - startW : 0;
    const zTop = initZone.top != null ? initZone.top
      : initZone.bottom != null ? mapSize.height - initZone.bottom - startH : 0;
    const onMove = (me) => {
      const dx = (me.clientX - sx) / sc, dy = (me.clientY - sy) / sc;
      let newW = null, newH = null;
      if (direction.includes('r')) newW = Math.max(minW, Math.min(maxW, Math.round(startW + dx)));
      if (direction.includes('l')) newW = Math.max(minW, Math.min(maxW, Math.round(startW - dx)));
      if (direction.includes('b')) newH = Math.max(minH, Math.min(maxH, Math.round(startH + dy)));
      if (direction.includes('t')) newH = Math.max(minH, Math.min(maxH, Math.round(startH - dy)));
      const guides = [];
      const allZ = resolvedZonesRef.current ?? {};
      const SNAP = 7;
      for (const [zid, z] of Object.entries(allZ)) {
        if (zid === elemId || !(z?.width > 0)) continue;
        const zl = z.left != null ? z.left
          : z.right != null ? mapSize.width - z.right - z.width : null;
        const zt = z.top != null ? z.top
          : z.bottom != null ? mapSize.height - z.bottom - z.height : null;
        if (newW !== null && zl != null) {
          const re = zLeft + newW;
          for (const tx of [zl, zl + z.width]) {
            if (Math.abs(re - tx) <= SNAP) { newW = Math.max(minW, Math.round(tx - zLeft)); guides.push({ type: 'v', pos: tx }); break; }
          }
          if (!guides.find(g => g.type === 'v') && Math.abs(newW - z.width) <= SNAP) { newW = z.width; guides.push({ type: 'v', pos: zLeft + z.width }); }
        }
        if (newH !== null && zt != null) {
          const be = zTop + newH;
          for (const ty of [zt, zt + z.height]) {
            if (Math.abs(be - ty) <= SNAP) { newH = Math.max(minH, Math.round(ty - zTop)); guides.push({ type: 'h', pos: ty }); break; }
          }
          if (!guides.find(g => g.type === 'h') && Math.abs(newH - z.height) <= SNAP) { newH = z.height; guides.push({ type: 'h', pos: zTop + z.height }); }
        }
      }
      setResizeGuides(guides);
      if (newW !== null && applyW) applyW(newW);
      if (newH !== null && applyH) applyH(newH);
    };
    const onUp = () => {
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (map) map.dragging.enable();
      setResizeGuides([]);
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  };

  const makeResizeHandles = (anchorCorner, { elemId, startW, startH, minW = 40, maxW = 800, minH = 30, maxH = 600, applyW, applyH }) => {
    const wDir = anchorCorner[1] === 'l' ? 'r' : 'l';
    const hDir = anchorCorner[0] === 't' ? 'b' : 't';
    const cDir = hDir + wDir;
    const cursorC = (cDir === 'br' || cDir === 'tl') ? 'nwse-resize' : 'nesw-resize';
    const wSide = wDir === 'r' ? 'right' : 'left';
    const hSide = hDir === 'b' ? 'bottom' : 'top';
    const go = (dir) => (e) => startResize(e, { direction: dir, elemId, startW, startH, minW, maxW, minH, maxH, applyW, applyH });
    return (
      <>
        {applyW && applyH && <div className="prh prh-corner" style={{ cursor: cursorC, [hSide]: -6, [wSide]: -6 }} onMouseDown={go(cDir)} />}
        {applyW && <div className="prh prh-edge" style={{ cursor: 'ew-resize', top: '50%', [wSide]: -6, transform: 'translateY(-50%)' }} onMouseDown={go(wDir)} />}
        {applyH && <div className="prh prh-edge" style={{ cursor: 'ns-resize', left: '50%', [hSide]: -6, transform: 'translateX(-50%)' }} onMouseDown={go(hDir)} />}
      </>
    );
  };

  const updateLayer = (layerId, patch) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => (layer.id === layerId ? { ...mergeDeep(layer, patch), userStyled: true } : layer)),
    }));
  };

  const moveLayer = (layerId, direction) => {
    setProject((prev) => {
      const idx = prev.layers.findIndex((layer) => layer.id === layerId);
      if (idx < 0) return prev;
      const next = [...prev.layers];
      const swap = direction === 'up' ? idx + 1 : idx - 1;
      if (swap < 0 || swap >= next.length) return prev;
      [next[idx], next[swap]] = [next[swap], next[idx]];
      return { ...prev, layers: next };
    });
  };

  const onMapReady = useCallback((map) => {
    leafletMapRef.current = map;
    setMapReady(true);
  }, []);

  const AREA_CLAIMS_COLORS = [
    '#e63946','#457b9d','#2a9d8f','#e9c46a','#f4a261','#264653','#a8dadc','#6a4c93',
    '#1982c4','#8ac926','#ff595e','#ffca3a','#6a4c93','#c77dff','#48cae4','#e76f51',
    '#0096c7','#52b788','#fb8500','#b5838d',
  ];

  const loadAreaClaims = async (radiusKm) => {
    const province = areaClaimsProvince;
    const reqId = ++areaClaimsReqRef.current;
    const stillCurrent = () => areaClaimsReqRef.current === reqId;
    setAreaClaims({ status: 'loading', radius: radiusKm, visible: true, features: [], ownerColors: {}, message: 'Searching for nearby claims…' });

    try {
      // Custom pinned location takes priority; otherwise centroid of the primary claims layer
      let centerLat, centerLng;
      if (areaClaimsPickCenter) {
        centerLat = areaClaimsPickCenter.lat;
        centerLng = areaClaimsPickCenter.lng;
      } else {
        const claimsLayer = project.layers.find((l) => l.role === 'claims' || l.role === 'property') || project.layers[0];
        if (!claimsLayer?.geojson) {
          setAreaClaims((prev) => ({ ...prev, status: 'error', message: 'No claims layer found — upload one or set a search location pin.' }));
          return;
        }
        // Centre the nearby-claims search on what is actually on the map. If
        // the southern block has been trimmed away, searching from the centre
        // of the untrimmed extent looks for ground the user has said they do
        // not care about.
        const bounds = geojsonBounds(visibleGeojson(claimsLayer));
        if (!bounds) { setAreaClaims((prev) => ({ ...prev, status: 'error', message: 'Could not compute layer bounds.' })); return; }
        centerLat = (bounds.minLat + bounds.maxLat) / 2;
        centerLng = (bounds.minLng + bounds.maxLng) / 2;
      }
      const KM_PER_DEG_LAT = 111.32;
      const KM_PER_DEG_LNG = KM_PER_DEG_LAT * Math.cos((centerLat * Math.PI) / 180);
      const dLat = radiusKm / KM_PER_DEG_LAT;
      const dLng = radiusKm / KM_PER_DEG_LNG;
      const minLng = centerLng - dLng, maxLng = centerLng + dLng;
      const minLat = centerLat - dLat, maxLat = centerLat + dLat;
      const bboxStr = `${minLng},${minLat},${maxLng},${maxLat}`;

      let data;
      if (province === 'bc') {
        // DataBC GeoServer WFS — BBOX param with lon,lat order + EPSG:4326
        const wfsBase = 'https://openmaps.gov.bc.ca/geo/pub/wfs'
          + '?SERVICE=WFS&VERSION=2.0.0&REQUEST=GetFeature'
          + '&outputFormat=application/json'
          + '&typeNames=pub:WHSE_MINERAL_TENURE.MTA_ACQUIRED_TENURE_SVW'
          + '&SRSNAME=EPSG:4326'
          + '&count=2000'
          + `&BBOX=${bboxStr},EPSG:4326`;

        // Direct browser fetch is only possible in local dev: production CSP
        // (connect-src) does not include openmaps.gov.bc.ca, so attempting it
        // there is a guaranteed CSP failure before the proxy fallback.
        try {
          if (!import.meta.env.DEV) throw new Error('prod: use proxy');
          const directResp = await fetch(wfsBase, { signal: AbortSignal.timeout(30000) });
          if (!directResp.ok) throw new Error(`WFS ${directResp.status}`);
          data = await directResp.json();
        } catch (_directErr) {
          const proxyResp = await fetch(
            `/api/bc-claims?bbox=${encodeURIComponent(bboxStr)}`,
            { signal: AbortSignal.timeout(35000) }
          );
          if (!proxyResp.ok) {
            const errBody = await proxyResp.json().catch(() => null);
            throw new Error(errBody?.error || `Request failed: ${proxyResp.status}`);
          }
          data = await proxyResp.json();
        }
      } else {
        // Non-BC provinces: route through the multi-province proxy (ArcGIS REST spatial query)
        const proxyResp = await fetch(
          `/api/claims?bbox=${encodeURIComponent(bboxStr)}&province=${province}`,
          { signal: AbortSignal.timeout(45000) }
        );
        if (!proxyResp.ok) {
          const errBody = await proxyResp.json().catch(() => null);
          throw new Error(errBody?.error || `Request failed: ${proxyResp.status}`);
        }
        data = await proxyResp.json();
      }

      if (!stillCurrent()) return; // a newer nearby search (or reset) took over
      const features = (data.features || []).filter((f) => f.geometry);
      trackSearch({
        kind: 'nearby', province, mode: 'radius', resultCount: features.length,
        outcome: features.length ? 'ok' : 'empty',
      });
      if (features.length === 0) {
        setAreaClaims((prev) => ({ ...prev, status: 'loaded', features: [], message: `No claims found within ${radiusKm} km. Try a larger radius.` }));
        return;
      }

      // BC WFS field for owner/holder is OWNER_NAME; fall back to scanning
      // properties. US federal claims carry no claimant in the spatial data —
      // group the overlay by claim name instead so the legend stays useful.
      const sampleProps = features[0]?.properties || {};
      const ownerField = 'OWNER_NAME' in sampleProps ? 'OWNER_NAME'
        : 'TENURE_HOLDER_NAME' in sampleProps ? 'TENURE_HOLDER_NAME'
        : 'CLAIM_NAME' in sampleProps ? 'CLAIM_NAME'
        : Object.keys(sampleProps).find((k) => /owner|holder|client/i.test(k)) || null;

      const owners = [...new Set(features.map((f) => (ownerField ? f.properties?.[ownerField] : null) || 'Unknown'))];
      const ownerColors = {};
      owners.forEach((owner, i) => { ownerColors[owner] = AREA_CLAIMS_COLORS[i % AREA_CLAIMS_COLORS.length]; });

      if (!stillCurrent()) return;
      const truncNote = data.meta?.truncated
        ? ` (large area — showing the first ${features.length}${data.meta.totalKnown ? ` of ${data.meta.totalKnown}` : ''}; try a smaller radius)`
        : '';
      // The nearby overlay draws claims on the map, so it declares a degraded
      // US state scope exactly like an imported claim layer does.
      const scoping = scopingWarning(data.meta);
      setAreaClaims({ status: 'loaded', radius: radiusKm, visible: true, features, ownerColors, ownerLabels: {}, hiddenOwners: [], showInLegend: false, ownerField, center: { lat: centerLat, lng: centerLng }, message: `${features.length} claims found within ${radiusKm} km${truncNote}`, scoping, province });
    } catch (err) {
      if (!stillCurrent()) return;
      // A failed nearby search used to record NOTHING — the throw above skips
      // the trackSearch on the success path — so radius searches only ever
      // reported their successes and a broken province looked simply quiet.
      trackSearch({ kind: 'nearby', province, mode: 'radius', resultCount: 0, outcome: 'error' });
      setAreaClaims((prev) => ({
        ...prev, status: 'error',
        message: err.name === 'TimeoutError' ? 'Request timed out. Try a smaller radius.' : `Failed to load: ${String(err.message || err).slice(0, 160)}`,
      }));
    }
  };

  // Sync areaClaims overlay to Leaflet map
  useEffect(() => {
    if (!mapReady || !leafletMapRef.current) return;

    if (areaClaimsLayerRef.current) {
      areaClaimsLayerRef.current.remove();
      areaClaimsLayerRef.current = null;
    }

    if (!areaClaims?.visible || !areaClaims.features?.length) return;

    const { features, ownerColors, ownerLabels = {}, ownerField, hiddenOwners = [], dissolve = false } = areaClaims;
    const fillOpacity = areaClaims.fillOpacity ?? 0.22;
    const group = L.layerGroup();

    if (dissolve) {
      // One merged outline per owner — internal borders between claims disappear.
      const byOwner = {};
      features.forEach((f) => {
        const owner = (ownerField ? f.properties?.[ownerField] : null) || 'Unknown';
        if (hiddenOwners.includes(owner)) return;
        (byOwner[owner] = byOwner[owner] || []).push(f);
      });
      Object.entries(byOwner).forEach(([owner, feats]) => {
        const color = ownerColors[owner] || '#888888';
        const displayName = ownerLabels[owner] ?? owner;
        const merged = dissolveOwnerFeatures(feats, owner);
        const totalHa = feats.reduce((s, f) => s + (Number(f.properties?.AREA_IN_HECTARES) || 0), 0);
        const layer = L.geoJSON(merged, {
          style: { fillColor: color, color, weight: 1.5, fillOpacity, opacity: 0.85 },
          onEachFeature: (feat, lyr) => {
            const haText = totalHa ? ` · ${Math.round(totalHa).toLocaleString()} ha` : '';
            lyr.bindTooltip(`<strong>${esc(displayName)}</strong><br/>${feats.length} claim${feats.length > 1 ? 's' : ''}${haText}`,
              { sticky: true, className: 'area-claims-tooltip' });
            lyr.bindPopup(() => {
              const el = document.createElement('div');
              el.className = 'area-claims-popup';
              el.innerHTML = `<div class="acp-owner">${esc(displayName)}</div>`
                + `<div class="acp-row">${feats.length} claim${feats.length > 1 ? 's' : ''}${haText}</div>`
                + '<button type="button" class="acp-callout-btn">+ Add Callout</button>';
              el.querySelector('.acp-callout-btn').onclick = () => {
                const center = geojsonCenter(feat);
                if (!center) return;
                addCalloutAtAnchor({
                  text: displayName,
                  subtext: `${feats.length} claim${feats.length > 1 ? 's' : ''}${haText}`,
                  type: 'leader',
                  anchor: { lat: center.lat, lng: center.lng },
                });
                lyr.closePopup();
              };
              return el;
            });
          },
        });
        layer.addTo(group);
      });
    } else {
      features.forEach((feature) => {
        const owner = (ownerField ? feature.properties?.[ownerField] : null) || 'Unknown';
        if (hiddenOwners.includes(owner)) return;
        const color = ownerColors[owner] || '#888888';
        const displayName = ownerLabels[owner] ?? owner;
        const layer = L.geoJSON(feature, {
          style: { fillColor: color, color, weight: 1, fillOpacity, opacity: 0.7 },
          onEachFeature: (feat, lyr) => {
            const props = feat.properties || {};
            lyr.bindTooltip(claimTooltipHtml(props, displayName), { sticky: true, className: 'area-claims-tooltip' });
            lyr.bindPopup(() => {
              const el = document.createElement('div');
              el.className = 'area-claims-popup';
              el.innerHTML = claimPopupRowsHtml(props, displayName)
                + '<button type="button" class="acp-callout-btn">+ Add Callout</button>';
              el.querySelector('.acp-callout-btn').onclick = () => {
                const center = geojsonCenter(feat);
                if (!center) return;
                const s = claimSummary(props, displayName);
                addCalloutAtAnchor({
                  text: displayName,
                  subtext: [s.tenure, s.status].filter(Boolean).join(' · '),
                  type: 'leader',
                  anchor: { lat: center.lat, lng: center.lng },
                });
                lyr.closePopup();
              };
              return el;
            });
          },
        });
        layer.addTo(group);
      });
    }

    group.addTo(leafletMapRef.current);
    areaClaimsLayerRef.current = group;

    return () => {
      group.remove();
      areaClaimsLayerRef.current = null;
    };
  }, [mapReady, areaClaims]);

  // Close the Add-Claims dialog and drop its deep-link prefill, so the next
  // open starts clean.
  const closeAddClaimsModal = () => {
    setShowAddClaimsModal(false); setAddClaimsModalPath(null); setAddClaimsProvince(null);
    setAddClaimsQuery(''); setAddClaimsAutoSearch(false); setAddClaimsMode(null);
  };

  // From the registry search: a query that named a place (coordinates, a map
  // sheet, an Ontario cell ID) runs as a Nearby Claims search on that point.
  // The point decides the jurisdiction when it falls in one we search, since a
  // pasted coordinate is often in a different province from the dropdown.
  const searchClaimsNear = async ({ lat, lng, radiusKm = 25, province, label }) => {
    const region = await detectRegion({ minLng: lng, maxLng: lng, minLat: lat, maxLat: lat }).catch(() => null);
    const code = region ? (region.country === 'CA' ? region.abbrev.toLowerCase() : `us-${region.abbrev.toLowerCase()}`) : null;
    const nearbyCodes = ['bc', 'on', 'qc', 'sk', 'mb', 'nl', 'yt', ...(US_CLAIMS_ENABLED ? US_STATES.map((st) => st.value) : [])];
    const where = nearbyCodes.includes(code) ? code : province;
    closeAddClaimsModal();
    setScreen('editor');
    setAreaClaimsProvince(where);
    setCollapsedSections((s) => ({ ...s, areaClaims: false }));
    setAreaClaimsPickCenter({ lat, lng });
    setAreaDeepLink({ province: where, point: { lat, lng }, radiusKm });
    setUploadStatus({ type: 'info', message: `Showing claims within ${radiusKm} km of ${label}. Change the radius or move the pin under Nearby Claims.` });
  };

  // From an empty holder search that looked like a place name ("Chapel",
  // "lake temiskaming"): let the visitor point at it on the map.
  const pickClaimsArea = ({ province, query }) => {
    closeAddClaimsModal();
    setScreen('editor');
    setAreaClaimsProvince(province);
    setCollapsedSections((s) => ({ ...s, areaClaims: false }));
    setAreaClaimsPicking(true);
    setAreaDeepLink({ province, point: null });
    setUploadStatus({ type: 'info', message: `Click the map where ${query ? `"${query}"` : 'your area'} is, then press Load Claims under Nearby Claims.` });
  };

  // ?mode=area: frame the point (or the province) once the map exists, and run
  // the 25 km search when a point was given.
  useEffect(() => {
    if (!areaDeepLink || !mapReady || !leafletMapRef.current) return;
    const { point, province, radiusKm = 25 } = areaDeepLink;
    const view = point ? [[point.lat, point.lng], radiusKm > 30 ? 8 : 10] : PROVINCE_VIEWS[province];
    if (view) leafletMapRef.current.setView(...view);
    if (point) loadAreaClaims(radiusKm);
    setAreaDeepLink(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [areaDeepLink, mapReady]);

  // Pick-on-map mode for the nearby claims search origin
  useEffect(() => {
    if (!areaClaimsPicking || !mapReady || !leafletMapRef.current) return;
    const map = leafletMapRef.current;
    const container = map.getContainer();
    const prevCursor = container.style.cursor;
    container.style.cursor = 'crosshair';
    const onClick = (e) => {
      setAreaClaimsPickCenter({ lat: e.latlng.lat, lng: e.latlng.lng });
      setAreaClaimsPicking(false);
    };
    map.on('click', onClick);
    return () => {
      map.off('click', onClick);
      container.style.cursor = prevCursor;
    };
  }, [areaClaimsPicking, mapReady]);

  // Leave trim mode when its layer stops being the one in front of the user.
  // Without this the crosshair and the box-drag stay armed for a layer that is
  // no longer selected — or has been deleted — and the next drag on the map
  // silently cuts features out of it.
  useEffect(() => {
    if (!trimLayerId) return;
    const stillThere = project.layers.some((l) => l.id === trimLayerId);
    if (!stillThere || selectedLayerId !== trimLayerId) setTrimLayerId(null);
  }, [trimLayerId, selectedLayerId, project.layers]);

  useEffect(() => {
    if (!featureStyleLayerId) return;
    const stillThere = project.layers.some((l) => l.id === featureStyleLayerId);
    if (!stillThere || selectedLayerId !== featureStyleLayerId) {
      setFeatureStyleLayerId(null);
      setStyledFeatureKey(null);
    }
  }, [featureStyleLayerId, selectedLayerId, project.layers]);

  useEffect(() => {
    if (!trimListLayerId) return;
    const stillThere = project.layers.some((l) => l.id === trimListLayerId);
    if (!stillThere || selectedLayerId !== trimListLayerId) setTrimListLayerId(null);
  }, [trimListLayerId, selectedLayerId, project.layers]);

  // Drag a box to remove every feature inside it.
  //
  // Clicking claims off one at a time is fine for three and miserable for
  // forty, and forty is the normal size of a block somebody wants gone. One
  // drag around the southern group is the whole interaction.
  //
  // Leaflet's own dragging is suspended while the box is being drawn, otherwise
  // the map pans out from under the rectangle. It is restored on cleanup even
  // if the mode is left mid-drag.
  useEffect(() => {
    if (!trimLayerId || !mapReady || !leafletMapRef.current) return;
    const map = leafletMapRef.current;
    const container = map.getContainer();
    const prevCursor = container.style.cursor;
    container.style.cursor = 'crosshair';

    let origin = null;
    let box = null;

    const clearBox = () => {
      if (box) { try { box.remove(); } catch (_) { /* already gone */ } box = null; }
    };

    const onMouseDown = (e) => {
      // Left button only: a right-drag is the browser's, and a middle-drag pans.
      if (e.originalEvent?.button !== 0) return;
      origin = e.latlng;
      map.dragging.disable();
      box = L.rectangle([origin, origin], {
        className: 'trim-select-box', color: '#c65322', weight: 1, dashArray: '4,3', fillOpacity: 0.08,
      }).addTo(map);
    };

    const onMouseMove = (e) => {
      if (!origin || !box) return;
      box.setBounds(L.latLngBounds(origin, e.latlng));
    };

    const onMouseUp = (e) => {
      if (!origin) return;
      const end = e.latlng;
      const started = origin;
      origin = null;
      clearBox();
      map.dragging.enable();

      // A click with no drag is the single-feature path, handled by the
      // polygon's own click handler. Anything under a few pixels is a click.
      const startPt = map.latLngToContainerPoint(started);
      const endPt = map.latLngToContainerPoint(end);
      if (Math.abs(startPt.x - endPt.x) < 4 && Math.abs(startPt.y - endPt.y) < 4) return;

      const layer = project.layers.find((l) => l.id === trimLayerId);
      if (!layer) return;
      const bounds = {
        minLng: Math.min(started.lng, end.lng),
        maxLng: Math.max(started.lng, end.lng),
        minLat: Math.min(started.lat, end.lat),
        maxLat: Math.max(started.lat, end.lat),
      };
      const caught = featuresInBounds(layer, bounds);
      if (!caught.length) {
        setUploadStatus({ type: 'info', message: 'No features had their centre inside that box.' });
        return;
      }
      setFeaturesHidden(trimLayerId, caught, true);
      trackEvent('features_removed', { count: caught.length, method: 'box', role: layer.role });
      setUploadStatus({
        type: 'success',
        message: `Removed ${caught.length} ${caught.length === 1 ? 'feature' : 'features'} from the map. Use Restore to bring them back.`,
      });
    };

    map.on('mousedown', onMouseDown);
    map.on('mousemove', onMouseMove);
    map.on('mouseup', onMouseUp);
    return () => {
      map.off('mousedown', onMouseDown);
      map.off('mousemove', onMouseMove);
      map.off('mouseup', onMouseUp);
      clearBox();
      map.dragging.enable();
      container.style.cursor = prevCursor;
    };
  }, [trimLayerId, mapReady, project.layers]);

  // Show a pin marker at the custom search origin
  useEffect(() => {
    if (areaClaimsPinRef.current) {
      areaClaimsPinRef.current.remove();
      areaClaimsPinRef.current = null;
    }
    if (!areaClaimsPickCenter || !mapReady || !leafletMapRef.current) return;
    const pin = L.circleMarker([areaClaimsPickCenter.lat, areaClaimsPickCenter.lng], {
      radius: 7, color: '#a8451c', fillColor: '#c65322', fillOpacity: 0.85, weight: 2,
    }).bindTooltip('Claims search origin', { direction: 'top', offset: [0, -8] });
    pin.addTo(leafletMapRef.current);
    areaClaimsPinRef.current = pin;
    return () => { pin.remove(); areaClaimsPinRef.current = null; };
  }, [areaClaimsPickCenter, mapReady]);

  // `source` distinguishes user-supplied data (upload/csv/registry — real
  // value) from curated content (demo/template/deeplink). It feeds the
  // layer_added analytics event and, via the activation taxonomy, decides
  // whether adding a layer counts toward activation (only upload/csv do).
  // provenance (optional): qualifications that must travel with the claim set —
  // degraded state scoping, or a jurisdiction the app auto-adopted rather than
  // the user choosing it. Stored on the layer so it persists into project state
  // and is rendered over the map, not just in the search panel it came from.
  // roleHint: the caller knows what the layer is (claims from a registry
  // search or the Add Claims dialog); otherwise the role is inferred from the
  // file name and falls back to a neutral "Other" rather than "Claims".
  const addGeoJSONAsLayer = async (geojson, fileName, source = 'upload', provenance = null, roleHint = null) => {
    const id = crypto.randomUUID();
    const baseName = fileName.replace(/\.(zip|geojson|json|kml|kmz|csv)$/i, '') || 'Layer';
    const kind = detectLayerKind(geojson);
    const role = roleHint || inferRoleFromLayer({ name: baseName, type: kind });
    // Curated loads (demo, template, deep link) frame the map as before; a
    // user's own import into a map that already shows data keeps the view.
    const preserveView = !['demo', 'template', 'deeplink'].includes(source)
      && !!leafletMapRef.current
      // Any existing content counts — a placed raster or tile layer included,
      // which has no geojson.
      && project.layers.some((l) => l.geojson?.features?.length || l.type === 'raster' || l.type === 'tiles');
    // Collars that carry azimuth, dip and length get a surface trace each,
    // whatever file they arrived in.
    if (role === 'drillholes' && geojson?.features) geojson = addDrillTraces(geojson, { maxFeatures: MAX_FEATURES });
    const displayName = cleanLayerName(baseName, role);
    trackEvent('layer_added', { source, role, kind, feature_count: geojson?.features?.length ?? 0 });

    const baseLayer = {
      id,
      name: baseName,
      sourceName: fileName,
      dataSource: source,
      displayName,
      type: kind,
      visible: true,
      role,
      geojson,
      userStyled: false,
      legend: { enabled: true, label: displayName },
      ...(provenance ? { provenance } : {}),
    };

    if (preserveView) preserveViewRef.current = true;
    setProject((prev) => {
      // Count inside the callback so rapid sequential imports each see up-to-date count
      const existingClaimsCount = prev.layers.filter((l) => l.role === 'claims').length;
      const nextLayer = applyRoleToLayer(baseLayer, role, existingClaimsCount);
      const allLayers = [...prev.layers, nextLayer];
      // Adding to an existing map: leave the other layers' visibility, the
      // framing layer and the view alone, and show the new layer even if the
      // current mode preset would hide its role — the user just imported it.
      if (preserveView) return { ...prev, layers: allLayers };
      const next = {
        ...prev,
        layers: allLayers,
        layout: {
          ...prev.layout,
          primaryLayerId: prev.layout.primaryLayerId || id,
          frameVersion: (prev.layout.frameVersion || 0) + 1,
        },
      };
      return applyModeToProject(next, template, prev.layout.mode);
    });

    // Detect region from the new layer's bounds only (not the union of all layers,
    // which would misplace the centroid when layers span multiple regions).
    const newLayerBounds = geojsonBounds(geojson);
    detectRegion(newLayerBounds).then(region => {
      if (region) {
        setProject(prev => applyImportedLocatorRegion(prev, id, region));
      }
    }).catch(() => {});

    setSelectedLayerId(id);
    if (uploadQueueRef.current?.firstMap) importRevealSkipIdRef.current = id;
    setUploadStatus({
      type: 'success',
      message: `Imported ${fileName} as ${ROLE_LABELS[role] || 'a layer'}${role === 'other' ? ' — set its role in the layer panel' : ''}.${preserveView ? ' The view was kept.' : ''}`,
      ...(preserveView ? { action: { label: 'Zoom to imported layer', onClick: () => fitMapToLayer(leafletMapRef.current, { geojson }) } } : {}),
    });
    return id;
  };

  // Hand a monitored portfolio (or one claim) to the map editor.
  //
  // Tenure Monitor deliberately does not contain a map editor. It answers
  // operational questions — what is due, what changed, what did we decide —
  // and hands off here for everything about presentation. The claims arrive as
  // an ordinary layer, so every existing tool (styling, labels, callouts,
  // legend, templates, brand kits, exports) works on them unchanged.
  //
  // `provenance` records where the boundaries came from and how fresh they
  // were at import. That is what later lets a saved project notice its claim
  // outlines are older than the current tenure dataset, rather than silently
  // presenting last quarter's boundaries as today's.
  const handleOpenTenuresInEditor = async (geojson, info = {}) => {
    if (!geojson?.features?.length) {
      setUploadStatus({ type: 'error', message: 'Those claims have no boundaries in the current dataset.' });
      return;
    }
    const label = info.name || 'Monitored claims';
    setScreen('editor');
    await addGeoJSONAsLayer(geojson, `${label}.geojson`, 'tenure_monitor', {
      source: 'BC Mineral Titles (via Exploration Maps Tenure Monitor)',
      syncedAt: info.syncedAt || null,
      tenureNumbers: info.tenureNumbers || [],
      attribution: 'Contains information licensed under the Open Government Licence – British Columbia.',
    }, 'claims');
    // Only title the map when it is a fresh workspace — overwriting the title
    // of a project the user has been working on would be rude and surprising.
    if (!projectId && !project.layers.length) {
      updateLayout({
        title: label,
        exportSettings: { filename: label.replace(/[^a-z0-9]+/gi, '-').toLowerCase(), pixelRatio: 2 },
      });
    }
    setUploadStatus({
      type: 'success',
      message: `Loaded ${geojson.features.length} monitored ${geojson.features.length === 1 ? 'claim' : 'claims'} — style and export your map.`,
    });
  };

  // A picture goes through the placement dialog: it needs edges before it
  // can be a layer. A world file beside it fills the edges in.
  const beginRasterPlacement = async (imageFile, worldFile = null, uploadQueue = null) => {
    const image = await loadRasterImage(imageFile);
    if (uploadQueue && !uploadQueue.ticket.stillCurrent()) return;
    let initialBounds = null;
    let initialCrs = null;
    if (worldFile) {
      const wf = parseWorldFile(await worldFile.text());
      if (uploadQueue && !uploadQueue.ticket.stillCurrent()) return;
      const raw = boundsFromWorldFile(wf, image.sourceWidth, image.sourceHeight);
      if (raw) {
        initialBounds = raw;
        initialCrs = looksLikeLatLng(raw) ? 'latlng' : 'utm';
      } else {
        setUploadStatus({ type: 'info', message: `Could not read ${worldFile.name}; enter the image edges by hand.` });
      }
    }
    if (uploadQueue && !uploadQueue.ticket.stillCurrent()) return;
    setRasterPlacement({ image, initialBounds, initialCrs, uploadQueue });
    if (screen !== 'editor') setScreen('editor');
  };

  const addRasterLayer = (image, bounds, opacity) => {
    const id = crypto.randomUUID();
    const layer = rasterLayer({ id, name: image.name, dataUri: image.dataUri, width: image.width, height: image.height, bounds, opacity });
    trackEvent('layer_added', { source: 'raster', role: layer.role, kind: 'raster', feature_count: 0 });
    setProject((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setSelectedLayerId(id);
    setUploadStatus({ type: 'info', message: `${layer.displayName} placed. Adjust its edges or opacity under Layers.` });
  };

  const addCustomTileLayer = () => {
    const error = validateTileSource(customTile);
    if (error) { setCustomTile((c) => ({ ...c, error })); return; }
    const id = crypto.randomUUID();
    const layer = tileLayer({ id, ...customTile });
    trackEvent('layer_added', { source: 'tiles', role: layer.role, kind: layer.tiles.kind, feature_count: 0 });
    setProject((prev) => ({ ...prev, layers: [...prev.layers, layer] }));
    setCustomTile({ kind: 'xyz', url: '', layers: '', name: '', attribution: '', error: '' });
    setSelectedLayerId(id);
  };

  const finishUploadStep = (queue, imported) => {
    if (!queue) return;
    const resolve = queue.pending;
    queue.pending = null;
    resolve?.(imported);
  };

  const handleUploadFiles = async (files) => {
    if (uploadQueueRef.current) {
      setUploadStatus({ type: 'info', message: 'Finish or cancel the current import before adding more files.' });
      return;
    }
    let groups;
    try { groups = groupUploadFiles(files); }
    catch (err) { setUploadStatus({ type: 'error', message: err.message }); return; }
    const queue = { ticket: saveCoordRef.current.begin(), pending: null, imported: 0, warnings: [], firstMap: project.layers.length === 0 };
    uploadQueueRef.current = queue;
    try {
      for (const group of groups) {
        if (!queue.ticket.stillCurrent()) return;
        const file = group.files[0];
        let imported = true;
        if (group.kind === 'raster' || isRasterName(file.name)) {
          const image = group.files.find((entry) => isRasterName(entry.name));
          const confirmed = new Promise((resolve) => { queue.pending = resolve; });
          await beginRasterPlacement(image, worldFileFor(image.name, group.files), queue);
          if (!queue.ticket.stillCurrent()) return;
          imported = await confirmed;
        } else {
          if (isWorldFileName(file.name)) throw new Error('Drop the world file together with its image (select both files at once).');
          const result = group.kind === 'shapefile' ? await loadShapefileSet(group.files)
            : file.name.toLowerCase().endsWith('.csv') ? await loadCSV(file) : await loadGeoJSON(file);
          if (!queue.ticket.stillCurrent()) return;
          if (result.needsMapping) {
            const confirmed = new Promise((resolve) => { queue.pending = resolve; });
            setCsvMappingData({ headers: result.headers, rows: result.rows, filename: file.name, guesses: result.guesses, hint: result.hint, uploadQueue: queue });
            imported = await confirmed;
          } else {
            const name = group.kind === 'shapefile' ? group.files.find((entry) => /\.shp$/i.test(entry.name))?.name || file.name : file.name;
            await addGeoJSONAsLayer(result, name, file.name.toLowerCase().endsWith('.csv') ? 'csv' : 'upload');
            if (result.meta?.skippedRows) queue.warnings.push(`${file.name}: ${result.meta.skippedRows} rows skipped (missing or invalid coordinates).`);
            if (screen !== 'editor') setScreen('editor');
          }
        }
        if (!queue.ticket.stillCurrent()) return;
        if (!imported) {
          if (queue.error) throw queue.error;
          setUploadStatus({ type: 'info', message: `Import cancelled. ${queue.imported} earlier ${queue.imported === 1 ? 'import was' : 'imports were'} kept; remaining files were not imported.${queue.warnings.length ? ` ${queue.warnings.join(' ')}` : ''}` });
          return;
        }
        queue.imported++;
      }
      if (queue.warnings.length && queue.ticket.stillCurrent()) setUploadStatus({ type: 'info', message: queue.warnings.join(' ') });
    } catch (err) {
      if (queue.ticket.stillCurrent()) setUploadStatus({ type: 'error', message: `Import failed: ${err.message}. ${queue.imported} earlier ${queue.imported === 1 ? 'import was' : 'imports were'} kept; remaining files were not imported.${queue.warnings.length ? ` ${queue.warnings.join(' ')}` : ''}` });
    } finally {
      queue.pending = null;
      if (queue.firstMap && queue.imported && queue.ticket.stillCurrent()) {
        setInspectorTab('style');
        skipLayerRevealRef.current = true;
        setTimeout(() => { skipLayerRevealRef.current = false; }, 0);
      }
      if (uploadQueueRef.current === queue) uploadQueueRef.current = null;
    }
  };
  const handleUploadFile = (file) => handleUploadFiles([file]);

  // The 6 gallery cards are handled by GALLERY_DEMOS (assets/galleryDemos.js);
  // aurora_demo (the before/after compare) keeps its dedicated loader.
  const SAMPLE_STYLE_PRESETS = {
    aurora_demo: { basemap: 'satellite', mode: 'target_anomaly', accent: AURORA_ACCENT, _aurora: true },
  };

  const loadSampleData = async (styleId) => {
    demoLoadRef.current = true;
    setMapTypeNudge(false);
    saveCoordRef.current.switchWorkspace();
    resetHistory();
    // The sample and gallery demos were made in the Clean theme; a recipe that names its own theme still wins.
    const demoBase = createInitialProjectState();
    setProject({ ...demoBase, layout: { ...demoBase.layout, themeId: 'investor_clean' } });
    // A demo is its own, unowned workspace. It used to keep the id and name of
    // whatever project was open, so the autosave that followed wrote the demo
    // over that project's draft — and Save wrote it over the cloud copy —
    // which is why "my project" kept opening as Cedar Ridge.
    setProjectId(null);
    setProjectName('Untitled map');
    projectRevisionRef.current = null;
    setSelectedLayerId(null);
    setSelectedCalloutId(null);
    setSelectedFeature(null);
    setSelectedMarkerId(null);
    setSelectedEllipseId(null);
    setAnnotationTool(null);
    setShowRecentProjects(false);
    clearActiveProjectContext();
    lastSavedSnapshotRef.current = null;
    try {
      const preset = styleId ? (SAMPLE_STYLE_PRESETS[styleId] || {}) : {};
      if (preset._aurora) {
        await loadAuroraDemo();
        return;
      }
      const { GALLERY_DEMOS } = await import('./assets/galleryDemos');
      // Each gallery card loads its own real, style-matched demo project.
      if (typeof styleId === 'string' && GALLERY_DEMOS[styleId]) {
        await loadGalleryDemo(GALLERY_DEMOS[styleId]);
        return;
      }
      const [{ default: sampleClaims }, { default: sampleDrillholes }] = await Promise.all([
        import('./assets/sampleClaims.json'), import('./assets/sampleDrillholes.json'),
      ]);
      await addGeoJSONAsLayer(sampleClaims, 'Sample Claims.geojson', 'demo');
      await addGeoJSONAsLayer(sampleDrillholes, 'Sample Drillholes.geojson', 'demo');
      const accent = preset.accent || SAMPLE_ACCENT;
      const { accent: _a, _aurora, ...styleOverride } = preset;
      setProjectName('Buckhorn Creek Property');
      updateLayout({
        logo: SAMPLE_LOGO_URL,
        accentColor: accent,
        title: 'Buckhorn Creek Property',
        subtitle: 'Cariboo Region, British Columbia',
        footerText: 'Buckhorn Creek Mining Corp. | Cariboo Region, BC | For internal use only',
        footerEnabled: true,
        exportSettings: { filename: 'buckhorn-creek-property', pixelRatio: 2 },
        ...styleOverride,
      });
      applyBrandPaletteToLayers(accent);
      setScreen('editor');
      setUploadStatus({ type: 'success', message: 'Sample data loaded. Explore the editor and export to try it out.' });
    } catch (err) {
      setUploadStatus({ type: 'error', message: `Sample data error: ${err.message}` });
    }
  };

  // Loads one of the 6 landing-page gallery demos (see assets/galleryDemos.js).
  // Adds each layer from real GeoJSON data, applies the recipe's per-role
  // styling/legend, places callouts, and configures the layout so the loaded
  // map matches the style the gallery card advertises.
  const loadGalleryDemo = async (recipe) => {
    // A layer may name its GeoJSON by url (a public file fetched on open) instead of carrying it.
    const datas = await Promise.all(recipe.layers.map(async (layer) => {
      if (layer.data || !layer.url) return layer.data;
      try {
        const r = await fetch(layer.url);
        const text = await r.text();
        return r.ok && text.trim().startsWith('{') ? JSON.parse(text) : null;
      } catch { return null; }
    }));
    for (const [i, layer] of recipe.layers.entries()) {
      if (datas[i]) await addGeoJSONAsLayer(datas[i], layer.name, 'demo');
    }
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        // By file name: a recipe can carry two point files (collars and a
        // soil grid) that the importer would give the same role.
        const r = recipe.layers.find((x) => x.name === layer.sourceName) || recipe.layers.find((x) => x.role === layer.role);
        if (!r) return layer;
        return {
          ...layer,
          role: r.role ?? layer.role,
          displayName: r.displayName ?? layer.displayName,
          visible: r.visible ?? layer.visible,
          style: { ...layer.style, ...(r.style || {}) },
          legend: r.legend ?? layer.legend,
          ...(r.classification ? { classification: r.classification } : {}),
          userStyled: true,
        };
      }),
      callouts: (recipe.callouts || []).map((callout) => ({
        ...callout,
        id: crypto.randomUUID(),
        featureId: null,
        layerId: null,
      })),
      distanceLines: (recipe.distanceLines || []).map((line) => ({ ...line, id: crypto.randomUUID() })),
    }));
    setProjectName(recipe.title);
    updateLayout({
      logo: AURORA_LOGO_URL,
      title: recipe.title,
      subtitle: recipe.subtitle,
      legendTitle: 'Legend',
      ...recipe.layout,
    });
    setScreen('editor');
    setUploadStatus({ type: 'success', message: `${recipe.title} demo loaded — ${recipe.subtitle}. Explore the editor and export to try it out.` });
  };

  // Aurora Ridge Minerals "Cedar Ridge Project" demo — a live recreation of the
  // landing page investor map: dissolved teal claims on satellite, drill
  // collars, gold dashed target areas, and intercept callouts.
  const loadAuroraDemo = async () => {
    const { auroraClaims, auroraDrillholes, auroraTargets, auroraCallouts } = await import('./assets/auroraDemo');
    await addGeoJSONAsLayer(auroraClaims, 'Claims.geojson', 'demo');
    await addGeoJSONAsLayer(auroraDrillholes, 'Drill Collars.geojson', 'demo');
    await addGeoJSONAsLayer(auroraTargets, 'Target Areas.geojson', 'demo');
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.role === 'claims') {
          return {
            ...layer,
            displayName: 'Claims',
            style: { ...layer.style, stroke: '#ffffff', fill: '#117a68', fillOpacity: 0.55, strokeWidth: 2.5, dissolve: true },
            legend: { enabled: true, label: 'Claims' },
          };
        }
        if (layer.role === 'drillholes') {
          return {
            ...layer,
            displayName: 'Drill Collars',
            style: { ...layer.style, markerColor: '#0b3533', markerFill: '#ffffff', markerSize: 12 },
            legend: { enabled: true, label: 'Drill Collars' },
          };
        }
        if (layer.role === 'target_areas') {
          return {
            ...layer,
            displayName: 'Target Areas',
            style: { ...layer.style, stroke: '#d4a72c', fill: '#d4a72c', fillOpacity: 0, strokeWidth: 2.5, dashArray: '8 6' },
            legend: { enabled: true, label: 'Target Areas' },
          };
        }
        return layer;
      }),
      callouts: auroraCallouts.map((callout) => ({
        ...callout,
        id: crypto.randomUUID(),
        featureId: null,
        layerId: null,
      })),
    }));
    setProjectName('Cedar Ridge Project');
    updateLayout({
      logo: AURORA_LOGO_URL,
      accentColor: AURORA_ACCENT,
      title: 'Cedar Ridge Project',
      subtitle: 'Investor Map',
      basemap: 'satellite',
      mode: 'target_anomaly',
      titleBgColor: '#0b3533',
      titleFgColor: '#ffffff',
      insetEnabled: true,
      insetMode: 'province_state',
      insetTitle: 'Location Map',
      legendTitle: 'Legend',
      footerEnabled: false,
      northArrowStyle: 'arrow',
      cornerRadius: 3,
      exportSettings: { filename: 'cedar-ridge-investor-map', pixelRatio: 2 },
    });
    setScreen('editor');
    setUploadStatus({ type: 'success', message: 'Aurora Ridge Minerals demo loaded — explore the live investor map.' });
  };

  // Deep link from a public /companies/[ticker] page. "/?claims=TICKER" fetches
  // that company's registered claim geometry (served by the pSEO pipeline at
  // /companies-assets/[TICKER].geojson) and opens it as an editable claims layer
  // — so "Open interactive version" lands on the company's real map, not a blank
  // editor. Runs once on mount. When no geometry is published, the flow degrades
  // gracefully: "Claim this page" (&claim=1) still opens the account prompt, and
  // both paths drop the visitor into the Add-Claims flow rather than an error.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('claims');
    if (!raw) return;
    const ticker = raw.toUpperCase();
    if (!/^[A-Z0-9.-]{1,12}$/.test(ticker)) return;
    const company = params.get('company');
    // "Claim this page" links carry &claim=1 — after the claims load we prompt
    // account creation so the map is saved to the visitor's own account.
    const wantClaim = params.get('claim');
    let cancelled = false;
    (async () => {
      const label = company || ticker;
      setUploadStatus({ type: 'info', message: `Loading ${label} claims…` });
      // Fetch the published geometry, but never assume it exists: the SPA
      // rewrite in vercel.json serves index.html (HTTP 200, HTML body) for any
      // unknown path, so a missing /companies-assets/[TICKER].geojson comes back
      // as HTML, not a 404. Parse defensively and treat anything that isn't a
      // real FeatureCollection as "no published claims".
      let geojson = null;
      try {
        const res = await fetch(`/companies-assets/${ticker}.geojson`);
        if (res.ok) {
          const ct = res.headers.get('content-type') || '';
          const text = await res.text();
          if (!/^\s*</.test(text) && (ct.includes('json') || ct.includes('geo') || text.trimStart().startsWith('{'))) {
            const parsed = JSON.parse(text);
            if (parsed?.features?.length) geojson = parsed;
          }
        }
      } catch {
        geojson = null; // fall through to the claim-intent fallback below
      }
      if (cancelled) return;

      // Start a fresh, unowned workspace either way so Save/autosave creates a
      // NEW map rather than overwriting whatever project was last open.
      saveCoordRef.current.switchWorkspace();
      resetHistory();
      setProject(createInitialProjectState());
      setProjectId(null);
      setProjectName(`${label} — Mineral Claims`);
      setSelectedLayerId(null);
      setSelectedCalloutId(null);
      setSelectedFeature(null);
      setSelectedMarkerId(null);
      setSelectedEllipseId(null);
      clearActiveProjectContext();

      if (geojson) {
        const layerId = await addGeoJSONAsLayer(geojson, `${label} Claims.geojson`, 'deeplink', null, 'claims');
        updateLayout({
          title: `${label} — Mineral Claims`,
          exportSettings: { filename: `${ticker.toLowerCase()}-claims`, pixelRatio: 2 },
        });
        setScreen('editor');
        setUploadStatus({ type: 'success', message: `Loaded ${geojson.features.length} claims — style and export your map.` });
        // A phone gets the claims viewer; "Claim this page" opens it on the
        // email hand-off, the phone's way to save a copy to an account.
        const phone = isPhoneDevice();
        if (phone) setMobileViewer({ source: 'company', layerIds: [layerId], title: label, initialSheet: wantClaim ? 'desktop' : null });
        if (wantClaim) {
          trackEvent('claim_intent', { ticker, loaded: true }, null);
          if (!phone) setClaimPrompt({ company: label, loaded: true });
        }
      } else if (wantClaim) {
        // No published geometry available — the "Claim this page" CTA must still
        // route the visitor to account creation rather than dead-ending. Land
        // them in the editor with their company pre-titled and honest guidance.
        updateLayout({
          title: `${label} — Mineral Claims`,
          exportSettings: { filename: `${ticker.toLowerCase()}-claims`, pixelRatio: 2 },
        });
        setScreen('editor');
        // Account prompt is the single primary action here — it's what "Claim
        // this page" asked for. Dismissing it leaves a usable editor with the
        // guidance below (don't stack the Add-Claims modal on top of it).
        setUploadStatus({ type: 'info', message: `Start ${label}'s map — search the registry or upload your claims to begin.` });
        trackEvent('claim_intent', { ticker, loaded: false }, null);
        setClaimPrompt({ company: label, loaded: false });
      } else {
        // "Open interactive version" with no published geometry: don't dump the
        // visitor on a raw error or a blank search — open Add-Claims → registry
        // pre-filled with the company name (and province, if the CTA passed one)
        // and auto-run the search so they land on the company's live claims.
        // Cross-province fallback in RegistrySearch covers a wrong/absent region.
        const province = REGION_TO_PROVINCE[(params.get('region') || '').toLowerCase()] || null;
        // US states are the exception: BLM publishes no claimant names, so a
        // company search there resolves against CLAIM NAMES, which establishes
        // nothing about ownership (see docs/us-claims.md). Auto-running it from
        // a page titled with the company's name would present a name
        // coincidence as that company's ground — the one thing this must not
        // do. Pre-fill the state and the name, then let the visitor press
        // Search themselves. Restore the auto-search once the claimant join is
        // loaded and results come back resolvedAgainst: 'claimant'.
        const autoSearchable = !isUsJurisdiction(province);
        // Registries store holders in clipped legal form ("GOLIATH RESOURCES
        // LTD") while the CTA carries the full issuer name ("Goliath Resources
        // Limited") — an ILIKE on the full name misses. Search without the
        // trailing corporate suffix; display labels keep the full name.
        const searchQuery = (company || '')
          .replace(/[,.]?\s+(limited|ltd|corp(oration)?|inc(orporated)?|company|co|plc)\.?\s*$/i, '')
          .trim();
        setScreen('editor');
        setAddClaimsProvince(province);
        setAddClaimsQuery(searchQuery);
        setAddClaimsAutoSearch(Boolean(searchQuery) && autoSearchable);
        setAddClaimsModalPath('registry');
        setShowAddClaimsModal(true);
        setUploadStatus({ type: 'info', message: `Searching the live registry for ${label}'s claims…` });
      }
      // Drop the query string so a refresh doesn't re-trigger the load.
      if (!cancelled) window.history.replaceState({}, '', '/');
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep link from a Tenure Monitor reminder email's "Open map" button:
  // "/?tenure=1044501". The email is often read on a phone days after it
  // arrived, so this has to work from a cold start with no app state — it
  // fetches the claim's current boundary and drops the reader straight into
  // the editor with it.
  //
  // Uses the CURRENT geometry rather than whatever the email was generated
  // from, and labels the layer with the sync timestamp, so the stale-boundary
  // check above applies to it like any other tenure layer.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const raw = params.get('tenure');
    if (!raw) return undefined;
    // Registry numbers only. Anything else is dropped rather than sent to the
    // API as a search term.
    if (!/^[A-Za-z0-9-]{1,24}$/.test(raw)) return undefined;

    let cancelled = false;
    (async () => {
      setUploadStatus({ type: 'info', message: `Loading tenure ${raw}…` });
      try {
        const res = await fetch(`/api/tenure-search?mode=number&q=${encodeURIComponent(raw)}`);
        const body = await res.json().catch(() => ({}));
        if (cancelled) return;
        const hit = (body.results || [])[0];
        if (!res.ok || !hit) {
          // Do not dead-end. The claim may have been terminated, or our copy of
          // the registry may not have caught up — either way the honest next
          // step is MTO, and the editor still opens.
          setScreen('editor');
          setUploadStatus({
            type: 'error',
            message: `Tenure ${raw} is not in the latest B.C. dataset Exploration Maps holds. `
              + 'Verify it in Mineral Titles Online.',
          });
          return;
        }
        const geoRes = await fetch(`/api/tenure-search?mode=geometry&q=${encodeURIComponent(hit.id)}`);
        const geoBody = await geoRes.json().catch(() => ({}));
        if (cancelled) return;
        const fc = geoBody.featureCollection;
        if (!fc?.features?.length) {
          setScreen('editor');
          setUploadStatus({
            type: 'error',
            message: `Tenure ${raw} has no boundary in the current dataset. Verify it in MTO.`,
          });
          return;
        }
        await handleOpenTenuresInEditor(fc, {
          name: hit.tenure_name || `Tenure ${hit.tenure_number}`,
          syncedAt: geoBody.meta?.lastSyncedAt || null,
          tenureNumbers: [hit.tenure_number],
        });
      } catch {
        if (!cancelled) {
          setScreen('editor');
          setUploadStatus({ type: 'error', message: `Could not load tenure ${raw}. Try again shortly.` });
        }
      } finally {
        // Drop the query string so a refresh does not re-run the load.
        if (!cancelled) {
          try { window.history.replaceState({}, '', '/'); } catch { /* noop */ }
        }
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Return from Stripe Checkout / billing portal. `?billing=success` is NOT
  // proof of payment — anyone can type it, and a real customer can land here
  // while the webhook has failed. Verify the session server-side and report
  // confirmed / still-processing / unpaid honestly.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const billing = params.get('billing');
    const sessionId = params.get('session_id');
    if (!billing) return;
    try { window.history.replaceState({}, '', window.location.pathname); } catch { /* noop */ }
    if (billing === 'success') {
      // Stripe's redirect lands on '/' — send them back to where checkout
      // started (UpgradeModal records it) rather than stranding them on the
      // landing page. The editor draft is restored independently of `screen`.
      let checkoutOrigin = 'editor';
      try {
        checkoutOrigin = sessionStorage.getItem('em_checkout_origin') === 'tenure' ? 'tenure' : 'editor';
        sessionStorage.removeItem('em_checkout_origin');
      } catch { /* noop */ }
      setScreen(checkoutOrigin);
      const report = (status) => { setUploadStatus(status); if (checkoutOrigin === 'tenure') setBillingNotice(status); };
      let cancelled = false;
      const timers = [];
      (async () => {
        // No session id (older link, or hand-typed) → never claim Pro; just
        // re-read the authoritative plan.
        if (!sessionId) { refreshPlan(); return; }
        report({ type: 'info', message: 'Confirming your upgrade…' });
        try {
          let result = await verifyCheckoutSession(sessionId);
          // The webhook can lag the redirect by a few seconds — poll briefly
          // before settling on "processing".
          for (let i = 0; i < 4 && !cancelled && result.status === 'processing'; i += 1) {
            await new Promise((r) => { timers.push(setTimeout(r, 2500)); });
            if (cancelled) return;
            result = await verifyCheckoutSession(sessionId);
          }
          if (cancelled) return;
          await refreshPlan();
          if (result.status === 'paid') {
            trackEvent('upgrade_verified_paid', {}, user?.id);
            // Google Ads conversion — fired on the server-verified paid
            // result, not the raw ?billing=success query param, since that
            // param is user-typeable/reloadable and would inflate/corrupt
            // the Ads account's conversion data.
            trackVerifiedPurchase(result);
            report({ type: 'success', message: checkoutOrigin === 'tenure'
              ? 'Welcome to Pro! You can now monitor up to 50 claims, with a final 7-day reminder and a second recipient.'
              : 'Welcome to Pro! Clean exports, HD formats, and unlimited projects are unlocked.' });
            // Resume the export that triggered the paywall, once entitlements
            // actually reflect Pro (see the effect below) — not immediately,
            // since `entitlements` here is still the stale value from when
            // this effect was created on mount.
            try {
              const fmt = sessionStorage.getItem('em_pro_gate_export_format');
              if (fmt) { sessionStorage.removeItem('em_pro_gate_export_format'); setPendingProGateExport(fmt); }
            } catch { /* noop */ }
          } else if (result.status === 'processing') {
            trackEvent('upgrade_processing', {}, user?.id);
            report({ type: 'info', message: 'Payment received — we’re still activating your account. This usually takes a few seconds; reload if it doesn’t appear shortly.' });
          } else {
            report({ type: 'info', message: 'That checkout wasn’t completed, so no charge was made.' });
          }
        } catch {
          if (!cancelled) {
            refreshPlan();
            report({ type: 'info', message: 'We couldn’t confirm the upgrade automatically. Reload in a moment, or check Account → Plan & Billing.' });
          }
        }
      })();
      return () => { cancelled = true; timers.forEach(clearTimeout); };
    }
    if (billing === 'portal-return') refreshPlan();
    if (billing === 'cancelled') {
      setUploadStatus({ type: 'info', message: 'Checkout cancelled — no charge was made.' });
    }
    return undefined;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Deep links from blog/location SEO pages — lands visitors in a purposeful
  // editor instead of a blank one:
  //   /?intent=claims&region=british-columbia → editor + registry search with
  //     the region's province pre-selected (7 supported registries)
  //   …&q=2351771&mode=company|number           → that registry tab, pre-filled and run
  //   …&mode=area[&q=49.9,-74.4]                → Nearby Claims around the point (or pick one)
  //   /?intent=drill-results                  → editor, CSV upload prompt
  //   /?demo=aurora_demo                      → loads the styled demo map
  // UTM params are captured by the page_views effect before we strip the query.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const intent = params.get('intent');
    const demo = params.get('demo');
    // A sign-in link sent from the export gate carries the map it was sent
    // from (utils/signupHandoff.js); claimed once the account is signed in.
    if (params.get('handoff')) {
      // Share one promise with the authenticated claim effect below. Without
      // this ordering, a fast restored session can try to take the token before
      // the lazy module has copied it out of the URL.
      signupHandoffModuleRef.current = import('./utils/signupHandoff').then((m) => {
        m.captureHandoffToken(params);
        return m;
      });
    }
    if (!intent && !demo) return;
    try { window.history.replaceState({}, '', '/'); } catch { /* noop */ }
    if (demo) {
      loadSampleData(demo);
      return;
    }
    setScreen('editor');
    if (intent !== 'resume') leaveSavedMap();
    const linkMode = params.get('mode');
    const linkQ = params.get('q')?.trim();
    if (intent === 'claims' && linkMode === 'area' && REGION_TO_PROVINCE[(params.get('region') || '').toLowerCase()]) {
      // An area search is the Nearby Claims tool, not the registry dialog.
      const province = REGION_TO_PROVINCE[params.get('region').toLowerCase()];
      const [lat, lng] = (linkQ || '').split(/[\s,;]+/).map(Number);
      const point = Math.abs(lat) <= 90 && Math.abs(lng) <= 180 && lat && lng ? { lat, lng } : null;
      setAreaClaimsProvince(province);
      setCollapsedSections((s) => ({ ...s, areaClaims: false }));
      if (point) setAreaClaimsPickCenter(point);
      else setAreaClaimsPicking(true);
      setAreaDeepLink({ province, point });
      setUploadStatus({ type: 'info', message: point
        ? 'Showing claims within 25 km of your point. Change the radius under Nearby Claims.'
        : 'Click the map where you want to see claims, then press Load Claims under Nearby Claims.' });
    } else if (intent === 'claims') {
      const province = REGION_TO_PROVINCE[(params.get('region') || '').toLowerCase()] || null;
      if (['blog', 'companies'].includes(params.get('utm_source')) && !isPhoneDevice()) {
        let returnTo = null;
        try {
          const ref = document.referrer ? new URL(document.referrer) : null;
          if (ref && ref.origin === window.location.origin && ref.pathname !== '/') {
            returnTo = { path: ref.pathname, label: ref.pathname.startsWith('/blog') ? 'Back to the article' : 'Back to the page' };
          }
        } catch { /* no usable referrer */ }
        contentEntryRef.current = { returnTo };
      }
      // No live registry for this region → open the upload path instead of the
      // registry search silently defaulting to BC.
      if (!province && params.get('region')) {
        setAddClaimsModalPath('upload');
      } else {
        setAddClaimsProvince(province);
        setAddClaimsModalPath('registry');
      }
      const query = params.get('query')?.trim() || linkQ;
      if (query) { setAddClaimsQuery(query); setAddClaimsAutoSearch(true); }
      if (linkQ && (linkMode === 'company' || linkMode === 'number')) setAddClaimsMode(linkMode);
      setShowAddClaimsModal(true);
    } else if (intent === 'claims-upload') {
      setAddClaimsModalPath('upload');
      setShowAddClaimsModal(true);
    } else if (intent === 'drill-results' || intent === 'csv') {
      setAddClaimsModalPath('upload');
      setShowAddClaimsModal(true);
      setUploadStatus({ type: 'info', message: 'Start with your drill hole or sample CSV.' });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const hexToHsl = (hex) => {
    const r = parseInt(hex.slice(1, 3), 16) / 255;
    const g = parseInt(hex.slice(3, 5), 16) / 255;
    const b = parseInt(hex.slice(5, 7), 16) / 255;
    const max = Math.max(r, g, b); const min = Math.min(r, g, b);
    let h = 0; let s = 0; const l = (max + min) / 2;
    if (max !== min) {
      const d = max - min;
      s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
      if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) / 6;
      else if (max === g) h = ((b - r) / d + 2) / 6;
      else h = ((r - g) / d + 4) / 6;
    }
    return [Math.round(h * 360), Math.round(s * 100), Math.round(l * 100)];
  };

  const hslToHex = (h, s, l) => {
    const hn = ((h % 360) + 360) % 360;
    const sn = s / 100; const ln = l / 100;
    const k = (n) => (n + hn / 30) % 12;
    const a = sn * Math.min(ln, 1 - ln);
    const f = (n) => ln - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
    return '#' + [f(0), f(8), f(4)].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('');
  };

  // Extract a small palette of distinct colours from a logo, sorted by how much
  // of the logo each covers. Returns [{ hex, h, s, l, count }]. Multi-colour logos
  // (e.g. navy + copper) yield more than one entry, so callers can pull both a
  // base colour and a separate accent instead of deriving everything from one.
  const extractLogoPalette = (imageData) => {
    const buckets = {};
    for (let i = 0; i < imageData.length; i += 4) {
      const r = imageData[i]; const g = imageData[i + 1]; const b = imageData[i + 2]; const a = imageData[i + 3];
      if (a < 128) continue;
      const brightness = (r + g + b) / 3;
      if (brightness > 232 || brightness < 20) continue; // drop near-white / near-black
      const key = `${r >> 5},${g >> 5},${b >> 5}`;
      const bk = buckets[key] || (buckets[key] = { count: 0, r: 0, g: 0, b: 0 });
      bk.count += 1; bk.r += r; bk.g += g; bk.b += b;
    }
    const clusters = Object.values(buckets).map((bk) => {
      const r = Math.round(bk.r / bk.count); const g = Math.round(bk.g / bk.count); const b = Math.round(bk.b / bk.count);
      const hex = '#' + [r, g, b].map((v) => v.toString(16).padStart(2, '0')).join('');
      const [h, s, l] = hexToHsl(hex);
      return { hex, h, s, l, count: bk.count };
    }).sort((a, b) => b.count - a.count);
    const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
    const out = [];
    for (const c of clusters) {
      if (out.some((o) => hueDist(o.h, c.h) < 22 && Math.abs(o.l - c.l) < 16)) continue;
      out.push(c);
      if (out.length >= 4) break;
    }
    return out;
  };

  const applyBrandPaletteToLayers = (color) => {
    const [h, s] = hexToHsl(color);
    const sat = Math.max(s, 62);
    const claimsStroke = hslToHex(h, sat, 48);
    const claimsFill   = hslToHex(h, Math.max(s, 42), 76);
    const targetsStroke = hslToHex((h + 150) % 360, Math.max(s, 65), 48);
    const targetsFill   = hslToHex((h + 150) % 360, Math.max(s, 48), 76);
    const drillColor    = hslToHex(h, Math.max(s, 65), 24);
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.role === 'claims') {
          return { ...layer, style: { ...layer.style, stroke: claimsStroke, fill: claimsFill } };
        }
        if (layer.role === 'target_areas' || layer.role === 'anomalies') {
          return { ...layer, style: { ...layer.style, stroke: targetsStroke, fill: targetsFill } };
        }
        if (POINT_ROLES.has(layer.role)) {
          return { ...layer, style: { ...layer.style, markerColor: drillColor, markerFill: '#ffffff' } };
        }
        return layer;
      }),
    }));
  };

  const handleLogoChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setUploadStatus({ type: 'error', message: 'Logo image must be under 3 MB.' });
      e.target.value = '';
      return;
    }
    try {
      let dataUrl = await readFileAsDataURL(file);
      if (isSvgFile(file)) {
        dataUrl = sanitizeSvgDataUrl(dataUrl);
        if (!dataUrl) {
          setUploadStatus({ type: 'error', message: 'That SVG could not be used safely — try exporting it as a PNG.' });
          e.target.value = '';
          return;
        }
      }
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          canvas.width = 64; canvas.height = 64;
          const ctx = canvas.getContext('2d');
          ctx.drawImage(img, 0, 0, 64, 64);
          const { data } = ctx.getImageData(0, 0, 64, 64);
          const palette = extractLogoPalette(data);
          if (palette.length) {
            // Base = the colour covering the most of the logo (drives the dark
            // title strip). Accent = a distinct, saturated second colour if the
            // logo has one (so a two-colour logo keeps both), else the base.
            const base = palette[0];
            const hueDist = (a, b) => { const d = Math.abs(a - b) % 360; return d > 180 ? 360 - d : d; };
            const accentSrc = palette.find((c) => c !== base && c.s >= 28 && hueDist(c.h, base.h) > 28)
              || (base.s >= 28 ? base : palette.find((c) => c.s >= 28) || base);
            const titleBg = hslToHex(base.h, Math.max(base.s, 58), 18);
            const accentColor = accentSrc.s < 34 ? hslToHex(accentSrc.h, Math.max(accentSrc.s, 52), 50) : accentSrc.hex;
            updateLayout({ logo: dataUrl, accentColor, titleBgColor: titleBg, titleFgColor: '#ffffff' });
            applyBrandPaletteToLayers(accentColor);
          } else {
            updateLayout({ logo: dataUrl });
          }
        } catch {
          updateLayout({ logo: dataUrl });
        }
      };
      img.onerror = () => updateLayout({ logo: dataUrl });
      img.src = dataUrl;
      setUploadStatus({ type: 'success', message: `Loaded logo: ${file.name}. Brand colours applied.` });
    } catch (err) {
      setUploadStatus({ type: 'error', message: `Logo import failed: ${err.message}` });
    } finally {
      e.target.value = '';
    }
  };

  // A logo or image pinned to a map location — e.g. neighbouring companies'
  // logos over their ground. Stored as a marker (type 'image') so it moves
  // with the map, drags like any marker and exports with the others. Raster
  // images are downscaled so a project does not carry a print-size file.
  const handleImageMarkerChange = async (e) => {
    const file = e.target.files?.[0];
    const replaceId = imageMarkerReplaceIdRef.current;
    imageMarkerReplaceIdRef.current = null;
    if (!file) return;
    try {
      const { dataUrl, aspect } = await readImageForMap(file);
      if (replaceId) {
        updateMarker(replaceId, { image: dataUrl, aspect });
      } else {
        const center = leafletMapRef.current?.getCenter() || { lat: 0, lng: 0 };
        const id = crypto.randomUUID();
        trackEventOnce('element_added', 'image', { type: 'image' });
        setProject((prev) => ({
          ...prev,
          markers: [...(prev.markers || []), { id, lat: center.lat, lng: center.lng, type: 'image', image: dataUrl, aspect, size: 90, opacity: 1, plate: false, label: '' }],
        }));
        setSelectedMarkerId(id);
        setSelectedEllipseId(null);
        setSelectedCalloutId(null);
      }
      setUploadStatus({ type: 'success', message: `Placed ${file.name} on the map — drag it over the ground it identifies.` });
    } catch (err) {
      setUploadStatus({ type: 'error', message: err.message });
    } finally {
      e.target.value = '';
    }
  };

  // Optional logo at the top of one callout card (e.g. the neighbour's logo on
  // their project's callout). Never added unless the user picks one.
  const handleCalloutLogoChange = async (e) => {
    const file = e.target.files?.[0];
    const id = calloutLogoTargetRef.current;
    calloutLogoTargetRef.current = null;
    if (!file || !id) return;
    try {
      const { dataUrl, aspect } = await readImageForMap(file);
      setProject((prev) => ({
        ...prev,
        callouts: (prev.callouts || []).map((c) => (c.id === id ? { ...c, logo: { width: c.logo?.width || 70, ...(c.logo || {}), image: dataUrl, aspect } } : c)),
      }));
    } catch (err) {
      setUploadStatus({ type: 'error', message: err.message });
    } finally {
      e.target.value = '';
    }
  };

  const handleInsetImageChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      setUploadStatus({ type: 'error', message: 'Inset image must be under 3 MB.' });
      e.target.value = '';
      return;
    }
    try {
      let dataUrl = await readFileAsDataURL(file);
      // Inset SVG lands in saved projects, public shares, and exports exactly
      // like the logo does, so it gets the same treatment.
      if (isSvgFile(file)) {
        dataUrl = sanitizeSvgDataUrl(dataUrl);
        if (!dataUrl) {
          setUploadStatus({ type: 'error', message: 'That SVG could not be used safely — try exporting it as a PNG.' });
          e.target.value = '';
          return;
        }
      }
      const aspectRatio = await new Promise((resolve) => {
        const img = new Image();
        img.onload = () => resolve(img.naturalWidth && img.naturalHeight ? img.naturalWidth / img.naturalHeight : null);
        img.onerror = () => resolve(null);
        img.src = dataUrl;
      });
      updateLayout({ insetImage: dataUrl, insetMode: 'custom_image', insetEnabled: true, insetAspectRatio: aspectRatio });
      setUploadStatus({ type: 'success', message: `Loaded inset image: ${file.name}` });
    } catch (err) {
      setUploadStatus({ type: 'error', message: `Inset import failed: ${err.message}` });
    } finally {
      e.target.value = '';
    }
  };

  const toggleLayerVisible = (layerId) => {
    const layer = project.layers.find((item) => item.id === layerId);
    if (!layer) return;
    updateLayer(layerId, { visible: layer.visible === false });
  };

  const removeLayer = (layerId) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.filter((layer) => layer.id !== layerId),
      layout: {
        ...prev.layout,
        primaryLayerId: prev.layout.primaryLayerId === layerId ? null : prev.layout.primaryLayerId,
      },
    }));
    setSelectedLayerId((prev) => (prev === layerId ? null : prev));
  };

  const setFeatureOverride = (layerId, key, overrides) => {
    if (!key) return;
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.id !== layerId) return layer;
        return {
          ...layer,
          featureOverrides: {
            ...(layer.featureOverrides || {}),
            [key]: { ...(layer.featureOverrides?.[key] || {}), ...overrides },
          },
        };
      }),
    }));
  };

  const resetFeatureStyle = (layerId, key) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.id !== layerId || !layer.featureOverrides?.[key]) return layer;
        return {
          ...layer,
          featureOverrides: { ...layer.featureOverrides, [key]: stripFeatureStyle(layer.featureOverrides[key]) },
        };
      }),
    }));
  };

  const resetAllFeatureStyles = (layerId) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.id !== layerId || !layer.featureOverrides) return layer;
        const next = {};
        for (const [k, v] of Object.entries(layer.featureOverrides)) next[k] = stripFeatureStyle(v);
        return { ...layer, featureOverrides: next };
      }),
    }));
  };

  // ── Removing individual features from a layer ────────────────────────────
  //
  // A company's ground is rarely one tidy block. A search returns everything
  // they hold, and the map usually wants a subset — the northern group, not the
  // southern one 60 km away that would force the scale out until neither is
  // legible.
  //
  // Removal sets `hidden` in featureOverrides rather than splicing
  // layer.geojson.features. The feature stays in the project, so:
  //   - it can be restored without going back to the registry,
  //   - a saved project still records everything the search returned, and
  //   - a layer handed over from Tenure Monitor still matches its portfolio.
  // Both renderers read the same flag through visibleGeojson(), so the map and
  // the exported PDF cannot disagree about what is on the page.
  const setFeaturesHidden = (layerId, features, hidden) => {
    // Only keys that belong to a feature this layer actually holds.
    //
    // Not paranoia: a click handler can be handed a SYNTHETIC feature. When a
    // layer is dissolved, Leaflet is rendering turf's merged output, whose
    // properties are empty — so featureKey falls back to the merged outline's
    // coordinates, and writing that would leave an override matching nothing,
    // hiding nothing, with no way for the user to tell why the click did
    // nothing. Dissolve is now suspended while trimming so that shape never
    // reaches here, and this is the backstop for the next such path.
    const layer = project.layers.find((l) => l.id === layerId);
    const known = new Set(layerFeatures(layer).map(featureKey).filter(Boolean));
    const keys = features.map(featureKey).filter((k) => k && known.has(k));
    if (!keys.length) return 0;
    setProject((prev) => {
      const layers = prev.layers.map((layer) => {
        if (layer.id !== layerId) return layer;
        const next = { ...(layer.featureOverrides || {}) };
        for (const key of keys) {
          if (hidden) {
            next[key] = { ...(next[key] || {}), hidden: true };
          } else if (next[key]) {
            // Drop the flag rather than storing `hidden: false`, and drop the
            // whole entry once nothing else is on it, so restoring everything
            // leaves the project exactly as it was before any trimming.
            const { hidden: _drop, ...rest } = next[key];
            if (Object.keys(rest).length) next[key] = rest;
            else delete next[key];
          }
        }
        return { ...layer, featureOverrides: next };
      });

      // Bring back any label that is now pointing at ground that has gone.
      // The rules live in reanchorCalloutsForLayer, which is pure and tested.
      const trimmed = layers.find((l) => l.id === layerId);
      const map = leafletMapRef.current;
      const callouts = reanchorCalloutsForLayer(
        prev.callouts,
        trimmed,
        map ? (lat, lng) => map.latLngToContainerPoint([lat, lng]) : null,
      );

      return { ...prev, layers, callouts };
    });
    return keys.length;
  };

  const restoreHiddenFeatures = (layerId) => {
    const layer = project.layers.find((l) => l.id === layerId);
    if (!layer) return;
    const hiddenFeatures = layerFeatures(layer).filter((f) => isFeatureHidden(layer, f));
    if (!hiddenFeatures.length) return;
    setFeaturesHidden(layerId, hiddenFeatures, false);
    trackEvent('features_restored', { count: hiddenFeatures.length, role: layer.role });
    setUploadStatus({
      type: 'success',
      message: `Restored ${hiddenFeatures.length} ${hiddenFeatures.length === 1 ? 'feature' : 'features'} to the map.`,
    });
  };

  const changeLayerRole = (layerId, role) => {
    setProject((prev) => ({
      ...prev,
      layers: prev.layers.map((layer) => {
        if (layer.id !== layerId) return layer;
        const displayName = cleanLayerName(layer.displayName || layer.name, role);
        return { ...applyRoleToLayer({ ...layer, displayName, legend: { ...(layer.legend || {}), label: displayName } }, role), userStyled: true };
      }),
    }));
  };

  const applyMode = (mode) => {
    setProject((prev) => applyModeToProject(prev, template, mode));
  };

  // Template + mode + theme in one move. The template has to be swapped before
  // the mode preset is applied, because the presets belong to the template —
  // reading them off the outgoing one is how a map type would silently apply
  // the wrong basemap and framing.
  const applyMapType = (typeId) => {
    const t = MAP_TYPES[typeId];
    if (!t) return;
    setProject((prev) => {
      const switchingToRail = t.templateId === 'side_panel' && prev.layout.templateId !== 'side_panel';
      const extra = switchingToRail ? {
        sidePanelPositions: {},
        sidePanelGrid: DEFAULT_SIDE_PANEL_GRID,
        insetEnabled: true,
        insetHeightPx: null,
        legendHeightPx: null,
        titleHeightPx: 108,
      } : {};
      const withTemplate = {
        ...prev,
        layout: { ...prev.layout, templateId: t.templateId, themeId: t.themeId, propertyNeighboursVersion: undefined, locationAccessVersion: undefined, explorationDrillVersion: typeId === 'drill' ? prev.layout.explorationDrillVersion : undefined, technicalReportVersion: typeId === 'ni_43101' ? prev.layout.technicalReportVersion : undefined, ...extra },
      };
      const next = applyModeToProject(withTemplate, getTemplate(t.templateId), t.mode);
      if (typeId === 'claims') return applyPropertyNeighbours(next);
      if (typeId === 'drill') return applyExplorationDrill(next, prev.layout.referenceOverlays || {});
      if (typeId === 'infrastructure') return applyLocationAccess(next, prev.layout.referenceOverlays || {});
      if (typeId === 'ni_43101') return applyTechnicalReport({
        ...next, layers: prev.layers, layout: { ...next.layout, propertyNeighboursVersion: undefined },
      });
      return { ...next, layout: { ...next.layout, propertyNeighboursVersion: undefined, technicalReportVersion: undefined } };
    });
  };

  // A card in the Style step's gallery. Same change as the old Map type
  // dropdown, plus a refit (the drill template moves the legend into a side
  // rail, so the old framing no longer fits) and the default subtitle swap the
  // first-map checklist used to make for the investor layout.
  const pickMapStyle = (typeId) => {
    if (!MAP_TYPES[typeId]) return;
    const changed = mapTypeOf(project.layout) !== typeId;
    if (typeId === 'claims' && !propertySubject(project)) setUploadStatus({ type: 'info', message: 'Property template applied. To emphasise your property, select its claims layer in Customize → Layers and choose “Use for Framing”. Other claim layers will remain neutral until then.' });
    applyMapType(typeId);
    updateLayout({
      onboardingLayoutSelected: true,
      ...(typeId === 'investor' && project.layout.subtitle === 'Technical Results' ? { subtitle: 'Investor Map' } : {}),
    });
    if (changed || typeId === 'claims' || typeId === 'drill' || typeId === 'infrastructure') setInvestorFrameRequest((value) => value + 1);
    trackEvent('onboarding_step', { step: 'style', via: 'card', type: typeId });
  };

  // The prompt above the map after the first layer: same change as a Style
  // card, then the prompt goes.
  const pickMapTypeFromNudge = (typeId) => {
    pickMapStyle(typeId);
    setMapTypeNudge(false);
    trackEvent('onboarding_step', { step: 'map_type_nudge', action: 'picked', type: typeId });
  };
  const dismissMapTypeNudge = () => {
    setMapTypeNudge(false);
    writeNudgeState('dismissed');
    trackEvent('onboarding_step', { step: 'map_type_nudge', action: 'dismissed' });
  };

  // Moving between the inspector's steps, from a tab, a Next button or a link.
  const goToStep = (step, via = 'tab') => {
    if (step === inspectorTab) return;
    setInspectorTab(step);
    trackEvent('onboarding_step', { step, via });
  };
  useEffect(() => {
    setVisitedSteps((prev) => (prev[inspectorTab] ? prev : { ...prev, [inspectorTab]: true }));
  }, [inspectorTab]);

  useEffect(() => {
    if (!investorFrameRequest || !mapReady) return undefined;
    // Fit after the 16:9 surface has resized; fitting the previous dimensions
    // clips claims at the bottom of the new export frame.
    const timer = setTimeout(() => {
      const map = leafletMapRef.current;
      if (!map) return;
      map.invalidateSize({ animate: false });
      fitProjectToTemplate(project, map, { ...template, zones: resolvedZonesRef.current },
        project.layout.compositionPreset || 'balanced', { focusRoles: true });
    }, 120);
    return () => clearTimeout(timer);
    // Snapshot the chosen layout once, without refitting later manual edits.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [investorFrameRequest, mapReady]);


  const setDisplayLabel = (itemId, value) => {
    if (itemId.includes('::')) {
      const sep = itemId.lastIndexOf('::');
      const layerId = itemId.slice(0, sep);
      const shape = itemId.slice(sep + 2);
      setProject((prev) => ({
        ...prev,
        layers: prev.layers.map((layer) => layer.id !== layerId ? layer : {
          ...layer,
          legend: { ...(layer.legend || {}), shapeLabels: { ...(layer.legend?.shapeLabels || {}), [shape]: value } },
        }),
      }));
      return;
    }
    updateLayer(itemId, { displayName: value, legend: { label: value } });
  };

  const setFramingLayer = (layerId) => {
    setProject((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        primaryLayerId: prev.layout.primaryLayerId === layerId ? null : layerId,
        frameVersion: (prev.layout.frameVersion || 0) + 1,
      },
    }));
  };

  const autoFrameAll = () => {
    setProject((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        primaryLayerId: null,
        frameVersion: (prev.layout.frameVersion || 0) + 1,
      },
    }));
  };

  const improveMap = () => {
    setProject((prev) => ({
      ...prev,
      layout: {
        ...prev.layout,
        legendMode: prev.layers.length > 4 ? 'full' : 'auto',
        titleWidth: prev.layout.title?.length > 30 ? 'wide' : 'standard',
        referenceOpacity: 0.72,
        insetEnabled: true,
        insetSize: 'medium',
        safeMargins: { top: 22, right: 22, bottom: 22, left: 22 },
        compositionPreset: 'balanced',
        logoScale: Math.max(0.85, Math.min(1.15, Number(prev.layout.logoScale || 1))),
        insetScale: Math.max(0.9, Math.min(1.1, Number(prev.layout.insetScale || 1))),
        zoomPercent: 100,
        frameVersion: (prev.layout.frameVersion || 0) + 1,
      },
      callouts: prev.callouts.map((callout, idx) => ({
        ...callout,
        priority: idx < 2 ? 1 : 2,
        offset: callout.offset || { x: 20, y: -18 },
      })),
    }));
    setUploadStatus({ type: 'success', message: 'Applied polished default template spacing and alignment.' });
  };

  const addCalloutAtAnchor = ({ text, subtext = '', type = 'leader', anchor, featureId, layerId, style = {}, boxWidth = 188, badgeValue, badgeColor }) => {
    trackEventOnce('element_added', 'callout', { type: 'callout' });
    const calloutId = crypto.randomUUID();
    setProject((prev) => {
      const accent = prev.layout?.accentColor || null;
      return {
        ...prev,
        callouts: [
          ...prev.callouts,
          {
            id: calloutId,
            text,
            subtext,
            type,
            priority: 2,
            anchor,
            offset: { x: 20, y: -18 },
            featureId: featureId || null,
            layerId: layerId || null,
            boxWidth,
            ...(badgeValue !== undefined ? { badgeValue } : {}),
            ...(badgeColor !== undefined ? { badgeColor } : {}),
            style: {
              background: '#ffffff',
              border: accent || '#102640',
              textColor: '#0f172a',
              subtextColor: '#475569',
              fontSize: 12,
              paddingX: 10,
              paddingY: 8,
              ...style,
            },
          },
        ],
      };
    });
    setSelectedCalloutId(calloutId);
    return calloutId;
  };

  // Published results (a release table the user picks): each approved result's text on its hole's collar,
  // labelled as at the collar; the parsing and matching load on first use (utils/publishedCallouts.js).
  const publishedInputRef = useRef(null);
  // A reader a deploy removed reloads for the new build (or offers to; Vite resolves it to undefined while
  // the guard reloads); any other failure is said here, not left as an unhandled rejection.
  const addPublishedResults = (file) => file && retryImport(() => import('./utils/publishedCallouts.js')).then((m) => (m ? m.fromFile(file, project.layers) : new Promise(() => {}))).then(({ callouts, status }) => {
    callouts.forEach((c) => addCalloutAtAnchor(c));
    setUploadStatus(status);
  }, (err) => {
    if (isChunkLoadError(err)) recoverFromStaleChunk(err);
    else setUploadStatus({ type: 'error', message: `Couldn't read that results file (${err?.message || 'unknown error'}).` });
  });

  const addCalloutFromSelectedLayer = () => {
    if (!selectedLayer?.geojson) return;
    // NOT geojsonCenter(layer.geojson), which is the mean of every feature's
    // centre and so fails twice over on split ground: it counts shapes the user
    // has removed, and for a northern block plus a southern block it lands
    // halfway between them, drawing a leader line to open country the company
    // does not hold. The average of two places is generally not a place.
    //
    // This anchors on a real shape inside the largest visible block; the Anchor
    // picker on the callout moves it to another block.
    const center = defaultAnchorForLayer(selectedLayer);
    if (!center) return;
    addCalloutAtAnchor({
      text: selectedLayer.displayName || selectedLayer.legend?.label || selectedLayer.name,
      type: POINT_ROLES.has(selectedLayer.role) ? 'leader' : 'boxed',
      anchor: { lat: center.lat, lng: center.lng },
      layerId: selectedLayer.id,
    });
    setSelectedCalloutId(null);
  };

  // The drill plan (utils/drillPlan.js): opt-in, absent on every map until one is built; removing it removes the
  // key, so the map is again as it was.
  const updateDrillPlan = (patch) => setProject((prev) => (prev.drillPlan ? { ...prev, drillPlan: { ...prev.drillPlan, ...patch } } : prev));
  const replaceDrillPlan = (plan) => setProject((prev) => {
    if (plan) return { ...prev, drillPlan: plan };
    const { drillPlan: _gone, ...rest } = prev;
    return rest;
  });

  const updateCallout = (calloutId, patch) => {
    setProject((prev) => ({
      ...prev,
      callouts: prev.callouts.map((callout) => (callout.id === calloutId ? { ...callout, ...patch } : callout)),
    }));
  };

  // "Apply to all": copy one style value from the selected callout to every
  // callout, so recolouring a dozen leader lines is one click, not twelve.
  const applyCalloutStyleToAll = (key, value) => {
    setProject((prev) => ({
      ...prev,
      callouts: prev.callouts.map((callout) => ({ ...callout, style: { ...(callout.style || {}), [key]: value } })),
    }));
  };
  const applyAllLink = (key, value) => (project.callouts.length > 1 ? (
    <button type="button" className="link-btn apply-all-link" title="Use this value on every callout" onClick={() => applyCalloutStyleToAll(key, value)}>Apply to all</button>
  ) : null);

  // The point a label is attached to, so a sample that is already labelled can
  // be restyled from its label instead of deleting and re-creating it.
  const calloutPoint = (callout) => {
    const layer = project.layers.find((l) => l.id === callout?.layerId);
    const a = callout?.anchor;
    if (!layer || !a) return null;
    const feature = layerFeatures(layer).find((f) => {
      const c = f?.geometry?.type === 'Point' && f.geometry.coordinates;
      return c && Math.abs(c[0] - a.lng) < 2e-6 && Math.abs(c[1] - a.lat) < 2e-6;
    });
    return feature ? { layerId: layer.id, key: featureKey(feature) } : null;
  };

  // One point's own marker — size, shape, border and fill — stored as that
  // feature's override, which the map and every exporter already honour.
  const POINT_STYLE_KEYS = ['markerSize', 'markerShape', 'markerColor', 'markerFill'];
  const pointStyleControls = (layerId, key, where = 'pt') => {
    const layer = project.layers.find((l) => l.id === layerId);
    if (!layer || !key) return null;
    const own = layer.featureOverrides?.[key] || {};
    const base = layer.style || {};
    const set = (patch) => setFeatureOverride(layerId, key, patch);
    const feature = layerFeatures(layer).find((f) => featureKey(f) === key);
    const inherited = (layer.classification && classStyle(layer.classification, feature, 'points')?.markerSize) || Number(base.markerSize) || DEFAULT_POINT_SIZE;
    const size = own.markerSize ?? inherited;
    const shape = own.markerShape ?? base.markerShape ?? 'circle';
    const customised = POINT_STYLE_KEYS.some((k) => own[k] !== undefined);
    const idp = `f-${where}-${String(key).replace(/[^A-Za-z0-9_-]/g, '_')}`;
    return (
      <div className="point-style-controls">
        <div className="control-row inline-2">
          <div>
            <label htmlFor={`${idp}-size`}>This Point&apos;s Size{own.markerSize != null ? ' (own size)' : ''}</label>
            <input id={`${idp}-size`} type="range" min="1" max="48" step="0.5" value={Math.min(48, size)} onChange={(e) => set({ markerSize: clampPointSize(e.target.value) })} />
          </div>
          <input className="size-number" type="number" min="1" max="64" step="0.5" value={size} aria-label="This point's size in px" onChange={(e) => { const n = clampPointSize(e.target.value); if (n != null) set({ markerSize: n }); }} />
        </div>
        <div className="control-row">
          <div className="control-label">Marker Shape</div>
          <div className="marker-shape-picker">
            {[['circle', 'Circle'], ['triangle_down', 'Tri ▼'], ['triangle', 'Tri ▲'], ['square', 'Square'], ['diamond', 'Diamond'], ['cross', 'Cross'], ['drillhole', 'DH Pin'], ['star', 'Star']].map(([val, label]) => (
              <button key={val} type="button" className={`shape-btn${shape === val ? ' active' : ''}`} onClick={() => set({ markerShape: val })} title={label}>{label}</button>
            ))}
          </div>
        </div>
        <div className="control-row inline-2">
          <div>
            <label htmlFor={`${idp}-border`}>Point Border</label>
            <ColorField id={`${idp}-border`} value={own.markerColor ?? base.markerColor ?? base.stroke ?? '#111111'} onChange={(e) => set({ markerColor: e.target.value })} brandColors={brandColors} />
          </div>
          <div>
            <label htmlFor={`${idp}-fill`}>Point Fill</label>
            <ColorField id={`${idp}-fill`} value={own.markerFill ?? base.markerFill ?? base.fill ?? '#ffffff'} onChange={(e) => set({ markerFill: e.target.value })} brandColors={brandColors} />
          </div>
        </div>
        {customised && (
          <button type="button" className="link-btn apply-all-link" onClick={() => setProject((prev) => ({
            ...prev,
            layers: prev.layers.map((l) => {
              if (l.id !== layerId) return l;
              const rest = { ...(l.featureOverrides?.[key] || {}) };
              for (const k of POINT_STYLE_KEYS) delete rest[k];
              return { ...l, featureOverrides: { ...(l.featureOverrides || {}), [key]: rest } };
            }),
          }))}>Match layer style</button>
        )}
      </div>
    );
  };

  const nudgeCallout = (calloutId, dx, dy) => {
    setProject((prev) => ({
      ...prev,
      callouts: prev.callouts.map((callout) =>
        callout.id === calloutId
          ? { ...callout, offset: { x: (callout.offset?.x || 0) + dx, y: (callout.offset?.y || 0) + dy }, isManualPosition: true }
          : callout
      ),
    }));
  };

  // Auto-arrange: the scored layout (lazy chunk) places every automatic card
  // and saves the result as its offset; pinned cards never move. It also opts
  // a project saved before the latest layout (none, or 2) into it — until
  // then such a project keeps its earlier placement exactly.
  const autoArrangeCallouts = async () => {
    const map = leafletMapRef.current;
    if (!map) return;
    const { autoArrangeCallouts: arrange } = await import('./utils/calloutScorer.js');
    setProject((prev) => ({
      ...prev,
      layout: { ...prev.layout, layoutAlgorithm: 3 },
      callouts: arrange(prev.callouts, map, { obstacles: panelObstacles(resolvedZones, prev.layout), font: prev.layout.fonts?.callout }),
    }));
    setUploadStatus({ type: 'info', message: 'Callouts arranged — press Ctrl+Z to undo.' });
  };

  const removeCallout = (calloutId) => {
    setProject((prev) => ({ ...prev, callouts: prev.callouts.filter((callout) => callout.id !== calloutId) }));
    if (selectedCalloutId === calloutId) setSelectedCalloutId(null);
    setUploadStatus({ type: 'info', message: 'Callout deleted — press Ctrl+Z to undo.' });
  };

  const handleOverlayError = useCallback((key) => {
    setOverlayErrors((prev) => (prev[key] ? prev : { ...prev, [key]: true }));
  }, []);

  const handleFeatureClick = ({ layerId, feature, latlng, isLayerSelect }) => {
    const layer = project.layers.find((item) => item.id === layerId) || null;
    if (!layer) return;

    // Trim mode owns the click, and only on the layer being trimmed. Clicking
    // any other layer while trimming does nothing rather than silently
    // switching which layer the next drag would cut into.
    if (trimLayerId) {
      if (layerId !== trimLayerId || !feature) return;
      setFeaturesHidden(layerId, [feature], true);
      trackEvent('features_removed', { count: 1, method: 'click', role: layer.role });
      return;
    }

    // Per-shape styling owns the click the same way, and only for a shape
    // with a stable identity: a dissolved blob has none to hang a style on.
    if (featureStyleLayerId) {
      if (layerId !== featureStyleLayerId || !feature) return;
      const key = featureKey(feature);
      if (key) setStyledFeatureKey(key);
      return;
    }

    setAnnotationTool(null);
    annotationToolRef.current = null;
    setSelectedMarkerId(null);
    setSelectedEllipseId(null);
    if (isLayerSelect) {
      setSelectedLayerId(layerId);
      setSelectedFeature(null);
      return;
    }
    setSelectedFeature({
      layerId,
      layerName: layer.displayName || layer.name,
      role: layer.role,
      feature,
      latlng: { lat: latlng.lat, lng: latlng.lng },
      featureId: feature?.id || feature?.properties?.id || `${layerId}:${latlng.lat.toFixed(6)}:${latlng.lng.toFixed(6)}`,
      suggestedLabel: getFeatureLabel(feature, layer),
      suggestedSubtext: feature?.properties?.result || feature?.properties?.interval || feature?.properties?.notes || '',
      boxWidth: 188,
      calloutType: 'leader',
      style: {
        background: '#ffffff',
        border: '#102640',
        textColor: '#0f172a',
        subtextColor: '#475569',
        fontSize: 12,
        paddingX: 10,
        paddingY: 8,
      },
    });
  };

  const addCalloutFromSelectedFeature = () => {
    if (!selectedFeature?.latlng) return;
    addCalloutAtAnchor({
      text: selectedFeature.suggestedLabel,
      subtext: selectedFeature.suggestedSubtext || '',
      type: selectedFeature.calloutType || 'leader',
      anchor: selectedFeature.latlng,
      featureId: selectedFeature.featureId,
      layerId: selectedFeature.layerId,
      boxWidth: selectedFeature.boxWidth || 188,
      style: selectedFeature.style || {},
      badgeValue: selectedFeature.badgeValue,
      badgeColor: selectedFeature.badgeColor,
    });
    setSelectedCalloutId(null);
    setSelectedFeature(null);
  };

  const addMarkerAt = (latlng) => {
    trackEventOnce('element_added', 'marker', { type: 'marker' });
    const id = crypto.randomUUID();
    setProject((prev) => ({
      ...prev,
      markers: [
        ...(prev.markers || []),
        {
          id,
          lat: latlng.lat,
          lng: latlng.lng,
          ...(prev.layout?.markerDefaults || { type: 'circle', size: 18, label: '' }),
          color: prev.layout?.accentColor || '#dc2626',
        },
      ],
    }));
    setSelectedMarkerId(id);
    setSelectedEllipseId(null);
    setSelectedCalloutId(null);
    return id;
  };

  const addEllipseAt = (latlng) => {
    trackEventOnce('element_added', 'ellipse', { type: 'ellipse' });
    const id = crypto.randomUUID();
    setProject((prev) => {
      const accent = prev.layout?.accentColor || null;
      const defaults = prev.layout?.zoneDefaults || { width: 90, height: 56, rotation: -18, color: '#dc2626', dashed: true, label: '' };
      return {
        ...prev,
        ellipses: [
          ...(prev.ellipses || []),
          {
            id,
            lat: latlng.lat,
            lng: latlng.lng,
            ...defaults,
            color: accent || defaults.color || '#dc2626',
          },
        ],
      };
    });
    setSelectedEllipseId(id);
    setSelectedMarkerId(null);
    setSelectedCalloutId(null);
  };

  const addRingAt = (latlng) => {
    trackEventOnce('element_added', 'ring', { type: 'ring' });
    const id = crypto.randomUUID();
    let radiusKm = 10;
    if (leafletMapRef.current) {
      const bounds = leafletMapRef.current.getBounds();
      const spanKm = (bounds.getNorth() - bounds.getSouth()) * 111.32;
      radiusKm = Math.max(1, Math.round(spanKm * 0.22));
    }
    setProject((prev) => ({
      ...prev,
      ellipses: [
        ...(prev.ellipses || []),
        { id, lat: latlng.lat, lng: latlng.lng, isRing: true, radiusKm, color: prev.layout?.accentColor || '#dc2626', dashed: true, label: '' },
      ],
    }));
    setSelectedEllipseId(id);
    setSelectedMarkerId(null);
    setSelectedCalloutId(null);
  };

  const addMapLabelAt = (latlng) => {
    const id = crypto.randomUUID();
    setProject((prev) => ({
      ...prev,
      markers: [
        ...(prev.markers || []),
        { id, lat: latlng.lat, lng: latlng.lng, type: 'maplabel', label: 'REGION NAME', size: 28, color: '#1e293b', opacity: 0.35, rotation: 0, bold: true, tracking: 0.12 },
      ],
    }));
    setSelectedMarkerId(id);
    setSelectedEllipseId(null);
    setSelectedCalloutId(null);
    return id;
  };

  const addDistanceLine = (p1, p2) => {
    trackEventOnce('element_added', 'distance', { type: 'distance' });
    const id = crypto.randomUUID();
    setProject(prev => ({
      ...prev,
      distanceLines: [...(prev.distanceLines || []), { id, p1, p2, color: '#e11d48', units: 'km' }],
    }));
    setSelectedDistanceLineId(id);
  };
  const removeDistanceLine = (id) => {
    setProject(prev => ({ ...prev, distanceLines: (prev.distanceLines || []).filter(d => d.id !== id) }));
    if (selectedDistanceLineId === id) setSelectedDistanceLineId(null);
  };
  const updateDistanceLine = (id, patch) => {
    setProject(prev => ({ ...prev, distanceLines: (prev.distanceLines || []).map(d => d.id === id ? { ...d, ...patch } : d) }));
  };

  const handleMapClick = (latlng) => {
    if (annotationTool === 'marker') {
      addMarkerAt(latlng);
      setAnnotationTool(null);
      annotationToolRef.current = null;
    } else if (annotationTool === 'ellipse') {
      addEllipseAt(latlng);
      setAnnotationTool(null);
      annotationToolRef.current = null;
    } else if (annotationTool === 'ring') {
      addRingAt(latlng);
      setAnnotationTool(null);
      annotationToolRef.current = null;
    } else if (annotationTool === 'maplabel') {
      addMapLabelAt(latlng);
      setAnnotationTool(null);
      annotationToolRef.current = null;
    } else if (annotationTool === 'polygon') {
      // Check if clicking near first point to close polygon
      if (pendingPolygonPoints.length >= 3 && leafletMapRef.current) {
        const firstPt = leafletMapRef.current.latLngToContainerPoint([pendingPolygonPoints[0].lat, pendingPolygonPoints[0].lng]);
        const thisPt = leafletMapRef.current.latLngToContainerPoint([latlng.lat, latlng.lng]);
        const dist = Math.hypot(thisPt.x - firstPt.x, thisPt.y - firstPt.y);
        if (dist < 18) {
          finishPolygon();
          return;
        }
      }
      setPendingPolygonPoints((prev) => [...prev, { lat: latlng.lat, lng: latlng.lng }]);
    } else if (annotationTool === 'distanceLine') {
      if (!pendingDistanceP1) {
        setPendingDistanceP1({ lat: latlng.lat, lng: latlng.lng });
      } else {
        addDistanceLine(pendingDistanceP1, { lat: latlng.lat, lng: latlng.lng });
        setPendingDistanceP1(null);
        setAnnotationTool(null);
        annotationToolRef.current = null;
      }
    }
  };

  // Where the inline collar editor opens: beside the hole, kept on the stage.
  // The person can then drag it by its header; the drag is an offset from
  // that anchor so the box follows the hole when the map pans, and it is
  // forgotten when another hole is picked.
  const [featureEditorOffset, setFeatureEditorOffset] = useState({ x: 0, y: 0 });
  const featureEditorDragRef = useRef(null);
  useEffect(() => { setFeatureEditorOffset({ x: 0, y: 0 }); }, [selectedFeature?.layerId, selectedFeature?.featureId]);
  const featureEditorPoint = useMemo(() => {
    if (!leafletMapRef.current || !selectedFeature?.latlng) return null;
    const pt = leafletMapRef.current.latLngToContainerPoint([selectedFeature.latlng.lat, selectedFeature.latlng.lng]);
    const maxLeft = Math.max(12, mapSize.width - 292);
    const maxTop = Math.max(12, mapSize.height - 340);
    const rawLeft = pt.x + 14, rawTop = pt.y - 24;
    return {
      left: Math.min(maxLeft, Math.max(12, rawLeft + featureEditorOffset.x)),
      top: Math.min(maxTop, Math.max(12, rawTop + featureEditorOffset.y)),
      rawLeft, rawTop,
    };
  }, [selectedFeature, mapSize, featureEditorTick, featureEditorOffset]);
  const startFeatureEditorDrag = (event) => {
    // The header carries the drag; its close button still closes.
    if (event.target.closest('button, input, select, textarea')) return;
    event.preventDefault();
    // Start from where the box is DRAWN, not from its stored offset: near a
    // stage edge the box is clamped on screen, and a drag that began from the
    // unclamped position would not move it until the pointer had made up the
    // hidden difference.
    const shown = featureEditorPoint || { left: 0, top: 0, rawLeft: 0, rawTop: 0 };
    const base = { x: shown.left - shown.rawLeft, y: shown.top - shown.rawTop };
    const start = { x: event.clientX, y: event.clientY, base, pointerId: event.pointerId, sc: screenScale(mapContainerRef.current) };
    featureEditorDragRef.current = start;
    const move = (ev) => {
      if (ev.pointerId !== start.pointerId) return;
      setFeatureEditorOffset({ x: start.base.x + (ev.clientX - start.x) / start.sc, y: start.base.y + (ev.clientY - start.y) / start.sc });
    };
    const end = () => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
      featureEditorDragRef.current = null;
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
  };

  const updateMarker = (markerId, patch) => {
    setProject((prev) => ({
      ...prev,
      markers: (prev.markers || []).map((marker) => (marker.id === markerId ? { ...marker, ...patch } : marker)),
    }));
  };

  const updateEllipse = (ellipseId, patch) => {
    setProject((prev) => ({
      ...prev,
      ellipses: (prev.ellipses || []).map((ellipse) => (ellipse.id === ellipseId ? { ...ellipse, ...patch } : ellipse)),
    }));
  };

  const removeMarker = (markerId) => {
    setProject((prev) => ({ ...prev, markers: (prev.markers || []).filter((marker) => marker.id !== markerId) }));
    if (selectedMarkerId === markerId) setSelectedMarkerId(null);
  };

  const removeEllipse = (ellipseId) => {
    setProject((prev) => ({ ...prev, ellipses: (prev.ellipses || []).filter((ellipse) => ellipse.id !== ellipseId) }));
    if (selectedEllipseId === ellipseId) setSelectedEllipseId(null);
  };

  const updatePolygon = (polyId, patch) => {
    setProject((prev) => ({
      ...prev,
      polygons: (prev.polygons || []).map((poly) => (poly.id === polyId ? { ...poly, ...patch } : poly)),
    }));
  };

  const removePolygon = (polyId) => {
    setProject((prev) => ({ ...prev, polygons: (prev.polygons || []).filter((poly) => poly.id !== polyId) }));
    if (selectedPolygonId === polyId) setSelectedPolygonId(null);
  };

  const finishPolygon = () => {
    if (pendingPolygonPoints.length < 3) return;
    trackEventOnce('element_added', 'polygon', { type: 'polygon' });
    const id = crypto.randomUUID();
    setProject((prev) => ({
      ...prev,
      polygons: [
        ...(prev.polygons || []),
        {
          id,
          points: pendingPolygonPoints,
          color: prev.layout?.accentColor || '#000000',
          strokeWidth: 2,
          dashed: true,
          label: '',
          labelFontSize: 13,
          labelBold: true,
          labelColor: null,
          labelOffsetX: 0,
          labelOffsetY: 0,
          smoothed: false,
          outsideShade: false,
          outsideShadeColor: '#000000',
          outsideShadeOpacity: 0.35,
        },
      ],
    }));
    setPendingPolygonPoints([]);
    setAnnotationTool(null);
    annotationToolRef.current = null;
    setSelectedPolygonId(id);
    setSelectedEllipseId(null);
    setSelectedMarkerId(null);
    setSelectedCalloutId(null);
  };

  // extraOptions.as ("blob", "dataUrl" or "text", from window.EMAP): the file comes back instead of downloading,
  // a failure is thrown, and no upgrade or sign-up prompt opens.
  const handleExport = async (format, extraOptions = {}) => {
    const api = Boolean(extraOptions.as);
    if (exportingRef.current) { if (api) throw new Error('An export is already running: wait for it to finish.'); return; }
    setExportError('');
    if (!leafletMapRef.current || !mapContainerRef.current) {
      if (api) throw new Error('The map is not ready yet: await EMAP.ready(), then export.');
      setExportError('Map not ready — please wait a moment then try again.');
      return;
    }
    exportingRef.current = true;
    setExporting(true);
    try {
      const [{ buildScene }, { exportPNG }, { exportSVG }, { createExportContext }] = await Promise.all([
        import('./export/buildScene'),
        import('./export/exportPNG'),
        import('./export/exportSVG'),
        import('./export/renderScene'),
      ]);
      // Visible nearby claims as layers, so they appear in the export (utils/nearbyClaims.js)
      const exportLayers = layersWithNearbyClaims(project);
      const scene = buildScene(mapContainerRef.current, { ...project, layers: exportLayers, layout: { ...project.layout, legendItems: allLegendItems } }, leafletMapRef.current);
      // Entitlements decide the OUTPUT, not just which buttons are visible.
      // clean_export removes the corner credit; max_export_pixels caps the
      // raster size here in the render path so a free account cannot reach a
      // Pro-only resolution by editing state, replaying a request, or
      // restoring a project saved while on Pro.
      const baseSettings = project.layout?.exportSettings || {};
      const { fullResCredit, freeVector, preflightOk, ...exportOptions } = extraOptions;
      // This export's own warnings: a thumbnail render started meanwhile has its own.
      const exportContext = createExportContext();
      const opts = { ...baseSettings, ...exportOptions, paidTier: entitlements.clean_export, exportContext };
      // API dimensions scale the current composition; changing its aspect ratio
      // would also change the map framing. Refuse a size we cannot deliver.
      if (api && format === 'png' && exportOptions.customWidth) {
        const expectedHeight = Math.round(scene.height * exportOptions.customWidth / scene.width);
        if (exportOptions.customHeight !== expectedHeight) {
          throw new Error(`PNG dimensions must preserve the current map's aspect ratio: width ${exportOptions.customWidth} needs height ${expectedHeight}. Omit width and height to use pixelRatio, or change the map size in the Export step first.`);
        }
        if (exportOptions.customWidth < scene.width * 0.1) {
          throw new Error(`PNG width must be at least ${Math.ceil(scene.width * 0.1)} px for this map.`);
        }
      }
      if (opts.band ?? bandDefault) opts.watermarkBand = { client: opts.bandClient || project.layout.companyName };
      if (opts.draft ?? bandDefault) opts.draftOverlay = true;
      if (format === 'layers') opts.svg = opts.layersSvg && canExportFormat(entitlements, 'svg');
      // The account's one free full-resolution export lifts the pixel cap for
      // this PNG only; the corner credit stays.
      const spendingCredit = Boolean(fullResCredit) && format === 'png' && Boolean(user)
        && !entitlements.clean_export && !fullResCreditUsed(user);
      // The account's one free vector export: this SVG/PDF only.
      const spendingVector = Boolean(freeVector) && isFreeVectorFormat(format) && Boolean(user)
        && !canExportFormat(entitlements, format) && !freeVectorUsed(user) && !api;
      if (!api && !spendingVector && isFreeVectorFormat(format) && !canExportFormat(entitlements, format)) {
        throw new Error(`${vectorFormatLabel(format)} export is a Pro format.`);
      }
      const pixelPlan = spendingCredit ? { ...entitlements, max_export_pixels: PRO_MAX_EXPORT_PIXELS } : entitlements;
      let resolutionClamped = false;
      let requestedPx = 0;
      if (format === 'png' || format === 'layers') {
        const frame = mapContainerRef.current;
        const baseW = (opts.customWidth || 0) > 0 ? opts.customWidth : (frame?.clientWidth || viewportSize.width || 1600);
        const baseH = (opts.customHeight || 0) > 0 ? opts.customHeight : (frame?.clientHeight || viewportSize.height || 1000);
        const ratio = (opts.customWidth || 0) > 0 ? 1 : (Number(opts.pixelRatio) || 1);
        const fit = clampExportSize(pixelPlan, baseW * ratio, baseH * ratio);
        resolutionClamped = fit.clamped;
        requestedPx = Math.max(Math.round(baseW * ratio), Math.round(baseH * ratio));
        if (fit.clamped) {
          // Render at the plan's ceiling rather than refusing the export —
          // the user still gets their map, plus an explicit upgrade nudge.
          opts.customWidth = fit.width;
          opts.customHeight = fit.height;
          opts.pixelRatio = 1;
        }
      }
      // Publication check: findings are shown before anything downloads;
      // "Export anyway" comes back here with preflightOk.
      let checked = false;
      if (pubCheckOn && !preflightOk) {
        const { runPreflight, needsReview } = await import('./export/preflight');
        const diagnostics = await runPreflight(scene, { ...opts, format });
        if (needsReview(diagnostics)) { setPreflight({ format, extraOptions, diagnostics }); return; }
        checked = true;
      }
      let file;
      if (format === 'png') {
        file = await exportPNG(scene, opts);
      } else if (format === 'svg' || format === 'svg_ai') {
        file = await exportSVG(scene, { ...opts, illustratorMode: format === 'svg_ai' });
      } else if (format === 'pdf') {
        const { exportPDF } = await import('./export/exportPDF');
        file = await exportPDF(scene, opts);
      } else if (format === 'layers') {
        const { exportLayers } = await import('./export/exportLayers');
        file = await exportLayers(scene, opts);
      }
      const warnings = exportContext.warnings;
      // Free and not yet spent: offer the full-resolution export in place of
      // the plain upgrade prompt. An anonymous exporter pays with an email.
      const offerFullRes = resolutionClamped && !entitlements.clean_export && !spendingCredit
        && (!user || !fullResCreditUsed(user)) && !api;
      if (spendingVector) {
        clearFreeVectorExport();
        markFreeVectorUsed().catch(() => {});
        trackEvent('free_vector_export_completed', { format }, user?.id);
        setUploadStatus({
          type: 'success',
          message: `Downloaded as ${vectorFormatLabel(format)}: your free vector export. Pro gives you SVG and PDF on every export, without the corner credit.`,
        });
      } else if (spendingCredit) {
        clearFullResExport();
        markFullResCreditUsed().catch(() => {});
        trackEvent('fullres_export_completed', { px: requestedPx }, user?.id);
        setUploadStatus({
          type: 'success',
          message: `Downloaded at ${requestedPx.toLocaleString()} px: your free full-resolution export. Pro gives you full resolution on every export, without the corner credit.`,
        });
      } else if (offerFullRes) {
        setFullResOffer({ mode: user ? 'credit' : 'email', requestedPx, allowedPx: entitlements.max_export_pixels });
        trackEvent('fullres_offer_shown', { mode: user ? 'credit' : 'email', requested_px: requestedPx }, user?.id);
        setUploadStatus({
          type: 'info',
          message: `Exported at ${entitlements.max_export_pixels.toLocaleString()} px, the free plan's maximum.`,
        });
      } else if (resolutionClamped && !api) {
        setUpgradeReason('export_resolution');
        trackEvent('pro_gate_shown', {
          feature: 'export_resolution', format,
          requested_px: requestedPx,
          allowed_px: pixelPlan.max_export_pixels,
          tier,
          signedIn: Boolean(user),
        }, user?.id);
        setUploadStatus({
          type: 'info',
          message: `Exported at ${entitlements.max_export_pixels.toLocaleString()} px — the free plan's maximum. Upgrade to Pro for high-resolution output up to ${PRO_MAX_EXPORT_PIXELS.toLocaleString()} px.`,
        });
      } else if (warnings.length > 0) {
        setUploadStatus({ type: 'info', message: `Export complete — note: ${warnings.join('; ')}.` });
      } else if (checked) {
        setUploadStatus({ type: 'success', message: 'Publication check passed.' });
      }
      // Describe what the file ACTUALLY is. `noWatermark` only means "the big
      // watermark was suppressed" — free exports still carry the small
      // explorationmaps.com credit, so treating that flag as paid behaviour
      // inflated the admin "paid intent" cohort with ordinary free exports.
      const outputBranding = entitlements.clean_export
        ? 'clean'
        : (extraOptions.noWatermark ? 'small_credit' : 'large_mark');
      if (supabase) {
        supabase.from('export_events').insert({
          user_id: user?.id ?? null,
          session_id: getSessionId(),
          format,
          project_name: project.layout?.title || projectName || 'Untitled',
          // Kept for backwards compatibility with existing rows/queries, but
          // it is NOT a paid signal — output_branding is the truthful field.
          noWatermark: Boolean(extraOptions.noWatermark),
          output_branding: outputBranding,
          entitlement_plan: tier,
        }).then(() => {});
      }
      trackEvent('export_completed', {
        format,
        output_branding: outputBranding,
        entitlement_plan: tier,
        resolution_clamped: resolutionClamped,
        noWatermark: Boolean(extraOptions.noWatermark),
        real_data: project.layers.some((layer) => ['upload', 'csv', 'registry', 'deeplink', 'tenure_monitor'].includes(layer.dataSource)),
      }, user?.id);
      setHasExported(true);
      // Anonymous exporter just got value — nudge them to save it to an account.
      // Once per session, and not while an auth modal is already up.
      if (!user && !offerFullRes && !api) {
        try {
          if (!sessionStorage.getItem('em_post_export_nudge')) {
            sessionStorage.setItem('em_post_export_nudge', '1');
            setShowPostExportSignup(true);
          }
        } catch { setShowPostExportSignup(true); }
      }
      if (api) return { file, clamped: resolutionClamped, warnings };
    } catch (err) {
      trackEvent('export_failed', { format, message: String(err?.message ?? err).slice(0, 120) });
      setExportError(`Export failed: ${err.message}`);
      setUploadStatus({ type: 'error', message: `Export failed: ${err.message}` });
      if (api) throw err;
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  };

  const handleExportClick = (format) => {
    // Format gate reads the entitlement matrix directly. Standard PNG is in
    // every tier's allowed list, so export is never fully blocked — but SVG /
    // Illustrator / PDF now require a resolved Pro entitlement (or the
    // confirmed-Pro grace window), rather than merely an unresolved plan.
    if (!canExportFormat(entitlements, format === 'layers' ? 'png' : format)) {
      // SVG/PDF: one free vector export per account. Anonymous exporters get it
      // for creating an account; a free account that has spent it sees Pro.
      const vectorMode = vectorGateMode({ format, user, cleanExport: entitlements.clean_export });
      if (vectorMode !== 'pro') {
        setFreeVectorLink(null);
        setFreeVectorOffer({ mode: vectorMode, format });
        trackEvent('free_vector_offer_shown', { mode: vectorMode, format }, user?.id);
        return;
      }
      trackEvent('pro_gate_shown', { feature: 'export_format', format, tier, signedIn: Boolean(user) }, user?.id);
      setUpgradeReason('export');
      try { sessionStorage.setItem('em_pro_gate_export_format', format); } catch { /* noop */ }
      return;
    }
    // Signed-in users, or anyone who's already left an email, skip the gate for
    // raster/vector exports and get a clean file straight away. PDF always shows
    // the modal so the user can choose the page size.
    if (format !== 'pdf' && (user || getLastLeadEmail())) {
      handleExport(format, { noWatermark: true });
    } else {
      setPendingExportFormat(format);
      setShowExportModal(true);
      // The export gate is the strongest natural signup moment — measure how
      // often it's seen so we can separate a traffic problem from a conversion one.
      trackEvent('export_gate_shown', { format, signedIn: Boolean(user) }, user?.id);
    }
  };

  // Resumes an export that was interrupted by the Pro paywall, once
  // entitlements actually reflect the new plan. Waiting on `entitlements`
  // itself (rather than firing right after the checkout-success handler
  // above) avoids resuming with the stale, pre-upgrade entitlements that
  // effect closed over on mount.
  useEffect(() => {
    if (!pendingProGateExport) return;
    if (!canExportFormat(entitlements, pendingProGateExport)) return;
    const format = pendingProGateExport;
    setPendingProGateExport(null);
    handleExportClick(format);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingProGateExport, entitlements]);

  // The map travels with the sign-in link, so it is waiting in the account
  // even when the email opens in a different browser from this one.
  const linkTarget = async (email, extras = null) => {
    const { stashSignupHandoff, handoffRedirectPath } = await import('./utils/signupHandoff');
    return handoffRedirectPath(await stashSignupHandoff({
      email,
      payload: project,
      projectName,
      extras: { ...(extras || {}), migrationSource: projectId || 'draft' },
      // Without a token the map only reaches the account from this browser.
      // Say so, and record it: these failures used to be invisible.
      onFail: (reason, bytes) => {
        trackEvent('signup_handoff_stash_failed', { reason, kb: Number.isFinite(bytes) ? Math.round(bytes / 1024) : null }, user?.id);
        if (reason === 'too_large') {
          setUploadStatus({ type: 'info', message: 'This map is too large to travel with the email link. Open the link in this browser to keep it.' });
        }
      },
    }));
  };

  const sendExportLink = async (email) => {
    setExportLinkStatus({ email, state: 'sending' });
    try {
      await signInWithMagicLink(email, { resumeEditor: true, redirectPath: await linkTarget(email) });
      setExportLinkStatus({ email, state: 'sent' });
    } catch {
      setExportLinkStatus({ email, state: 'failed' });
    }
  };

  const sendFullResLink = async (email) => {
    queueFullResExport({ requestedPx: fullResOffer?.requestedPx });
    saveDraft({ payload: project, projectId, projectName });
    trackEvent('fullres_offer_sent', {}, null);
    // The export gate may have just sent this address a link; that one works.
    if (exportLinkStatus?.email === email && ['sending', 'sent'].includes(exportLinkStatus.state)) {
      setFullResLink({ email, state: 'sent' });
      return;
    }
    saveLead({ email, projectTitle: project.layout?.title || '' });
    setFullResLink({ email, state: 'sending' });
    try {
      const redirectPath = await linkTarget(email, { fullResPx: Math.round(fullResOffer?.requestedPx) || null });
      await signInWithMagicLink(email, { resumeEditor: true, context: 'fullres_export', redirectPath });
      setFullResLink({ email, state: 'sent' });
    } catch {
      setFullResLink({ email, state: 'failed' });
    }
  };

  // "Email me this map" (lookup card, phone banner): the same lead + map
  // handoff + sign-in link as the export gate, without the export. Rejects
  // when the link could not be sent so the caller can offer a retry.
  const sendMapLink = async (email, { context, projectTitle = '' }) => {
    saveLead({ email, projectTitle: projectTitle || project.layout?.title || projectName || '' });
    saveDraft({ payload: project, projectId, projectName });
    const redirectPath = await linkTarget(email);
    await signInWithMagicLink(email, { resumeEditor: true, context, redirectPath });
  };

  const sendFreeVectorLink = async (email) => {
    const format = freeVectorOffer?.format;
    queueFreeVectorExport({ format });
    saveDraft({ payload: project, projectId, projectName });
    trackEvent('free_vector_offer_sent', { format }, null);
    if (exportLinkStatus?.email === email && ['sending', 'sent'].includes(exportLinkStatus.state)) {
      setFreeVectorLink({ email, state: 'sent' });
      return;
    }
    saveLead({ email, projectTitle: project.layout?.title || '' });
    setFreeVectorLink({ email, state: 'sending' });
    try {
      const redirectPath = await linkTarget(email, { freeVectorFormat: format });
      await signInWithMagicLink(email, { resumeEditor: true, context: 'free_vector_export', redirectPath });
      setFreeVectorLink({ email, state: 'sent' });
    } catch {
      setFreeVectorLink({ email, state: 'failed' });
    }
  };

  const spendFreeVector = () => {
    const format = freeVectorOffer?.format;
    setFreeVectorOffer(null);
    if (isFreeVectorFormat(format)) handleExport(format, { noWatermark: true, freeVector: true });
  };

  // Back from the sign-in link with a free vector export waiting.
  useEffect(() => {
    if (!user || screen !== 'editor') return;
    const pending = loadFreeVectorExport();
    if (!pending) return;
    if (canExportFormat(entitlements, pending.format) || freeVectorUsed(user)) { clearFreeVectorExport(); return; }
    setFreeVectorOffer({ mode: 'credit', format: pending.format, returning: true });
    trackEvent('free_vector_offer_shown', { mode: 'returning', format: pending.format }, user.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, screen]);

  const spendFullResCredit = () => {
    setFullResOffer(null);
    handleExport('png', { noWatermark: true, fullResCredit: true });
  };

  // Back from the sign-in link with a full-resolution export waiting.
  useEffect(() => {
    if (!user || screen !== 'editor') return;
    const pending = loadFullResExport();
    if (!pending) return;
    if (entitlements.clean_export || fullResCreditUsed(user)) { clearFullResExport(); return; }
    setFullResOffer({ mode: 'credit', requestedPx: pending.requestedPx, allowedPx: entitlements.max_export_pixels, returning: true });
    trackEvent('fullres_offer_shown', { mode: 'returning', requested_px: pending.requestedPx }, user.id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id, screen]);

  // Back from a sign-in link that carries a map (utils/signupHandoff.js).
  // The server keeps the map until it is safely somewhere else: saved to the
  // account. A local copy is not enough: the user asked to save the map to an
  // account, and local migration may not include an unsaved editor draft.
  // Until the cloud save succeeds a refresh retries. The map is opened only if
  // the workspace holds nothing the visitor could lose.
  useEffect(() => {
    if (!user || !supabase) return;
    // The workspace as it was before the slow part: anything the visitor
    // opens or edits while the map is fetched and saved wins over it.
    const ticket = saveCoordRef.current.begin();
    const startSnapshot = lastSerializedRef.current;
    (async () => {
      const handoff = await (signupHandoffModuleRef.current || import('./utils/signupHandoff'));
      await handoff.withHandoffLock(async () => {
        const pending = handoff.peekPendingHandoff();
        if (!pending) return;
        const claimed = await handoff.claimSignupHandoff(pending.token);
        if (claimed.status === 'error') {
          setUploadStatus({ type: 'info', message: "Couldn't load your map from before you signed in. Refresh the page to try again." });
          return;
        }
        if (claimed.status !== 'claimed') { handoff.clearPendingHandoff(pending.token); return; }
        const done = () => { handoff.clearPendingHandoff(pending.token); handoff.ackSignupHandoff(pending.token); };

        const name = claimed.projectName || claimed.payload?.layout?.title || 'Untitled map';
        trackEvent('signup_handoff_claimed', { layers: claimed.payload?.layers?.length || 0 }, user.id);
        let saved = null;
        let saveError = null;
        try {
          saved = await saveCloudProject({ id: null, name, payload: claimed.payload, silent: true });
        } catch (err) { saveError = err; }
        if (saved) {
          const source = claimed.extras?.migrationSource;
          if (source) {
            const { recordCloudMigrationSource } = await import('./utils/cloudMigration');
            recordCloudMigrationSource(user.id, source, saved.id);
            // Point the anonymous draft at the cloud row too. This preserves
            // edits made after the link was sent and prevents a reload from
            // treating that draft as another map to migrate.
            const draft = loadDraft();
            if (draft?.payload && (source === 'draft' ? !draft.projectId : draft.projectId === source)) {
              saveDraft({
                payload: draft.payload,
                projectId: saved.id,
                projectName: draft.projectName || name,
                baseRevision: saved.revision ?? null,
              });
            }
          }
          // This is a real account save even though the low-level create stays
          // silent to avoid double-counting it as a fresh editor project.
          trackEventOnce('project_saved', saved.id, { project_id: saved.id, source: 'signup_handoff' });
          done();
        }

        // Replace the workspace only if it is the one we started with and
        // holds nothing unsaved: empty, or an unchanged saved map.
        const now = lastSerializedRef.current;
        let nowLayers = 0;
        try { nowLayers = JSON.parse(now || 'null')?.layers?.length || 0; } catch { nowLayers = 1; }
        const canReplace = ticket.stillCurrent()
          && (nowLayers === 0 || (now === startSnapshot && Boolean(projectIdRef.current)));

        if (!canReplace) {
          if (saved) {
            listCloudProjects().then(setRecentProjects).catch(() => {});
            setUploadStatus({ type: 'success', message: `Your map from before you signed in is saved to your account: ${name}. Open it from your maps.` });
          } else {
            // Still on the server and the token is kept: a refresh retries.
            setUploadStatus({ type: 'error', message: `Couldn't save your map from before you signed in (${name}) to your account${saveError?.message ? `: ${saveError.message}` : ''}. It is kept for 7 days; refresh the page to try again.` });
          }
          return;
        }

        if (saved) {
          await openProjectFromRecent({ id: saved.id, name, payload: claimed.payload, revision: saved.revision ?? null });
          listCloudProjects().then(setRecentProjects).catch(() => {});
          setUploadStatus({ type: 'success', message: `Your map from before you signed in is saved to your account: ${name}` });
        } else {
          // Open it unsaved. The server copy stays until a later visit finds
          // it kept in this browser, so a draft that fails to store is retried.
          saveCoordRef.current.switchWorkspace();
          resetHistory();
          skipAutoFitRef.current = true;
          setProject(claimed.payload);
          setProjectId(null);
          setProjectName(name);
          setUploadStatus({ type: 'info', message: 'Your map from before you signed in is open. Save it to keep it in your account.' });
        }
        setScreen('editor');
        const vf = claimed.extras?.freeVectorFormat;
        if (isFreeVectorFormat(vf) && !canExportFormat(entitlements, vf) && !freeVectorUsed(user)) {
          setFreeVectorOffer({ mode: 'credit', format: vf, returning: true });
          trackEvent('free_vector_offer_shown', { mode: 'returning', format: vf }, user.id);
        }
        const px = claimed.extras?.fullResPx;
        if (px && !entitlements.clean_export && !fullResCreditUsed(user)) {
          setFullResOffer({ mode: 'credit', requestedPx: px, allowedPx: entitlements.max_export_pixels, returning: true });
          trackEvent('fullres_offer_shown', { mode: 'returning', requested_px: px }, user.id);
        }
      });
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  const handleExportModalConfirm = async (email, extraOpts = {}) => {
    setShowExportModal(false);
    saveLead({ email, projectTitle: project.layout?.title || '' });
    // Anonymous export: fire a no-password magic link alongside the clean
    // download so the same email that unlocked the watermark also creates a
    // saved account. Fire-and-forget — never hold the user's export hostage to
    // the email round-trip.
    if (!user && email) {
      trackEvent('export_gate_signup_started', { format: pendingExportFormat }, null);
      sendExportLink(email);
      // They just got a sign-in link — don't also fire the post-export nudge.
      try { sessionStorage.setItem('em_post_export_nudge', '1'); } catch { /* noop */ }
    }
    await handleExport(pendingExportFormat, { noWatermark: true, ...extraOpts });
  };

  const handleExportModalWithWatermark = () => {
    setShowExportModal(false);
    handleExport(pendingExportFormat, { noWatermark: false });
  };


  const captureAndStoreThumbnail = (id, isCloud) => {
    if (!id || !mapContainerRef.current || !leafletMapRef.current) return;
    captureProjectThumbnail({
      mapContainer: mapContainerRef.current,
      project,
      map: leafletMapRef.current,
    }).then((thumbnail) => {
      if (!thumbnail) return;
      if (isCloud) {
        updateProjectThumbnail(id, thumbnail).catch(() => {});
      } else {
        updateProjectThumbnailRecord(id, thumbnail);
      }
      setRecentProjects((prev) => prev.map((p) => (p.id === id ? { ...p, thumbnail } : p)));
    }).catch(() => {});
  };

  const saveCurrentProject = async (nextName = null, accountSave = null) => {
    const nameToSave = (nextName || (accountSave ? mapName(accountSave.projectName, accountSave.payload?.layout?.title) : currentMapName)).trim();
    if (user && !accountSave && projectId && projectHome?.readOnly) {
      setUploadStatus({ type: 'error', message: `View only: changes to ${projectHome.propertyName || projectHome.orgName} maps are not saved. Use Save As for a personal copy.` });
      return { status: 'error', err: new Error('This map is view only. Use saveAs for a personal copy.') };
    }
    if (user) {
      // Snapshot + ticket BEFORE the await: edits made while the save is in
      // flight must not be masked (dirty stays set), and a workspace switch
      // mid-save must detach this completion entirely.
      const payloadToSave = accountSave?.payload || project;
      const snapshot = JSON.stringify(payloadToSave);
      const ticket = accountSave?.ticket || saveCoordRef.current.begin();
      // Pass projectId as-is: when it's null (a new or deep-linked map),
      // saveCloudProject INSERTS a fresh row and returns its id. Fabricating
      // a random id here would send it down the UPDATE path, which matches no
      // row and silently saves nothing while the UI reports success.
      // Serialized with autosave so both never send the same expectedRevision
      // (that made this tab's own saves look like a conflict from elsewhere).
      // The revision is recorded inside the callbacks, before the next queued
      // save reads it.
      const outcome = await saveCoordRef.current.serialize(() => runGuardedSave({
        ticket,
        snapshot,
        doSave: () => saveCloudProject({ id: accountSave ? null : projectId, name: nameToSave, payload: payloadToSave, expectedRevision: accountSave ? null : projectRevisionRef.current }),
        getCurrentSerialized: () => lastSerializedRef.current,
        onSaved: (r) => { projectRevisionRef.current = r?.revision ?? 1; lastSavedSnapshotRef.current = snapshot; setIsDirty(false); },
        onMismatch: (r) => { projectRevisionRef.current = r?.revision ?? 1; lastSavedSnapshotRef.current = snapshot; },
        onError: (err) => {
          if (err?.code === 'SAVE_CONFLICT') {
            setSaveConflict({ name: nameToSave });
            setUploadStatus({ type: 'error', message: 'This project was changed elsewhere. Reload it, or choose Overwrite to keep this version.' });
          } else if (err?.code === 'ORG_READ_ONLY') {
            setProjectHome((h) => (h ? { ...h, readOnly: true } : h));
            setUploadStatus({ type: 'error', message: err.message });
          } else {
            setUploadStatus({ type: 'error', message: `Cloud save failed: ${err.message}. Your work is still saved in this browser.` });
          }
        },
      }));
      if ((outcome.status === 'saved' || outcome.status === 'saved-but-dirty') && ticket.stillCurrent()) {
        const cloudId = outcome.result.id;
        setProjectId(cloudId);
        setProjectName(nameToSave);
        const pending = loadAccountSave();
        const requested = accountSaveTicketRef.current;
        if (pending && (JSON.stringify(pending.payload) === snapshot
          || (requested?.nonce === pending.nonce && requested.ticket.stillCurrent()))) clearAccountSave(pending.nonce);
        // Edits made during the save are newer than what was saved: keep them.
        saveDraft({ payload: outcome.status === 'saved-but-dirty' ? latestProjectRef.current : payloadToSave, projectId: cloudId, projectName: nameToSave });
        listCloudProjects().then(setRecentProjects).catch(() => {});
        setUploadStatus({ type: 'success', message: projectHome?.propertyName && projectId === cloudId ? `Saved to ${projectHome.propertyName}: ${nameToSave}` : `Saved to cloud: ${nameToSave}` });
        captureAndStoreThumbnail(cloudId, true);
      }
      return outcome;
    } else {
      // Local store needs an explicit id; reuse the current one or mint a new
      // record. (saveProjectRecord updates in place when the id already exists.)
      const saved = saveProjectRecord({ id: projectId || crypto.randomUUID(), name: nameToSave, payload: project }, { draftCanPoint: true });
      if (!saved.storage?.ok) {
        // The write FAILED — never claim success. The in-memory project is
        // untouched and stays dirty so the user can free space and retry.
        setUploadStatus({ type: 'error', message: `Couldn't save to this browser: ${saved.storage?.message || 'storage write failed.'} Your map is still open — free up space (delete an old project) and save again.` });
        return { status: 'error', err: new Error(saved.storage?.message || 'Browser storage write failed.') };
      }
      setProjectId(saved.id);
      setProjectName(saved.name);
      setRecentProjects(listProjects());
      lastSavedSnapshotRef.current = JSON.stringify(project);
      setIsDirty(false);
      pointDraftAtSaved(saved, project);
      setUploadStatus({ type: 'success', message: `Saved project: ${saved.name}` });
      captureAndStoreThumbnail(saved.id, false);
      return { status: 'saved', result: { id: saved.id, name: saved.name } };
    }
  };

  const requestAccountSave = () => {
    if (user) return saveCurrentProject();
    const result = queueAccountSave({ payload: project, projectId, projectName });
    if (!result.ok) {
      setUploadStatus({ type: 'error', message: 'Could not preserve your map for sign-in. Free up browser storage or export a project file, then try again.' });
      return;
    }
    accountSaveTicketRef.current = { nonce: result.request.nonce, ticket: saveCoordRef.current.begin() };
    saveDraft({ payload: project, projectId, projectName });
    setShowAuthFromGate(true);
  };

  useEffect(() => {
    if (!user || !supabase || !loadAccountSave()) return;
    import('./utils/resumeAccountSave').then(({ resumeAccountSave }) => resumeAccountSave(request => {
      const original = accountSaveTicketRef.current;
      const sameWorkspace = original?.nonce === request.nonce
        ? original.ticket.stillCurrent() : JSON.stringify(project) === JSON.stringify(request.payload);
      setShowAuthFromGate(false);
      if (sameWorkspace) {
        accountSaveTicketRef.current = { nonce: request.nonce, ticket: saveCoordRef.current.begin() };
        setScreen('editor');
      }
      return saveCurrentProject(null, {
        ...request,
        ...(sameWorkspace ? { payload: project, projectName } : {}),
        ticket: sameWorkspace ? saveCoordRef.current.begin() : { stillCurrent: () => false },
      });
    })).catch(err => setUploadStatus({ type: 'error', message: `Could not complete the account save: ${err.message}. Your map is still in this browser.` }));
  // Resume once per sign-in, not after every edit or auth-token refresh.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Opened from the menu (an event, not a name) it asks for the name in a
  // dialog, offering the map's name or, when taken, its next "(copy)" name;
  // the dialog calls back with the name to save under.
  const saveAsProject = async (nextName) => {
    if (typeof nextName !== 'string') {
      const names = recentProjects.map(p => p.name);
      setSaveAsName(names.includes(currentMapName) ? copyName(currentMapName, names) : currentMapName);
      return;
    }
    setSaveAsName(null);
    const nameToSave = nextName.trim();
    if (!nameToSave) return;
    if (user) {
      const snapshot = JSON.stringify(project);
      const payloadToSave = project;
      const ticket = saveCoordRef.current.begin();
      // A company map's editors save the copy into the same property; a
      // viewer's copy (or a personal map's) goes to their personal maps.
      const intoProperty = projectHome && !projectHome.readOnly ? projectHome : null;
      const outcome = await runGuardedSave({
        ticket,
        snapshot,
        doSave: () => saveCloudProject({ id: null, name: nameToSave, payload: payloadToSave, propertyId: intoProperty?.propertyId || null }),
        getCurrentSerialized: () => lastSerializedRef.current,
        onSaved: () => { lastSavedSnapshotRef.current = snapshot; setIsDirty(false); },
        onMismatch: () => { lastSavedSnapshotRef.current = snapshot; },
        onError: (err) => {
          setUploadStatus({ type: 'error', message: `Cloud save failed: ${err.message}. Your work is still saved in this browser.` });
        },
      });
      if ((outcome.status === 'saved' || outcome.status === 'saved-but-dirty') && ticket.stillCurrent()) {
        const cloudId = outcome.result.id;
        projectRevisionRef.current = outcome.result.revision ?? 1;
        setProjectId(cloudId);
        setProjectName(nameToSave);
        saveDraft({ payload: outcome.status === 'saved-but-dirty' ? latestProjectRef.current : payloadToSave, projectId: cloudId, projectName: nameToSave });
        listCloudProjects().then(setRecentProjects).catch(() => {});
        setUploadStatus({ type: 'success', message: intoProperty?.propertyName ? `Saved to ${intoProperty.propertyName} as: ${nameToSave}` : `Saved to cloud as: ${nameToSave}` });
        captureAndStoreThumbnail(cloudId, true);
      }
      return outcome;
    } else {
      const saved = saveProjectRecord({ id: crypto.randomUUID(), name: nameToSave, payload: project }, { draftCanPoint: true });
      if (!saved.storage?.ok) {
        setUploadStatus({ type: 'error', message: `Couldn't save to this browser: ${saved.storage?.message || 'storage write failed.'} Your map is still open — free up space and try again.` });
        return { status: 'error', err: new Error(saved.storage?.message || 'Browser storage write failed.') };
      }
      setProjectId(saved.id);
      setProjectName(saved.name);
      setRecentProjects(listProjects());
      lastSavedSnapshotRef.current = JSON.stringify(project);
      setIsDirty(false);
      pointDraftAtSaved(saved, project);
      setUploadStatus({ type: 'success', message: `Saved as new project: ${saved.name}` });
      captureAndStoreThumbnail(saved.id, false);
      return { status: 'saved', result: { id: saved.id, name: saved.name } };
    }
  };

  const openProjectFromRecent = async (entry) => {
    // Switching workspaces: detach every in-flight save completion from the
    // UI immediately, and take a ticket so that if a SECOND open starts while
    // this one is still fetching, the slower fetch cannot clobber it.
    saveCoordRef.current.switchWorkspace();
    const openTicket = saveCoordRef.current.begin();
    let payload = entry.payload;
    // entry.revision comes from listCloudProjects and goes stale as the list
    // does, so it only describes a payload that came with the entry; a freshly
    // loaded payload carries its own. A locally-cached entry has none, in which
    // case we save without an expectation.
    let revision = entry.revision ?? null;
    if (!payload && user) {
      try {
        const full = await loadCloudProject(entry.id);
        payload = full.payload;
        revision = full.revision ?? null;
      } catch (err) {
        if (openTicket.stillCurrent()) {
          setUploadStatus({ type: 'error', message: `Failed to open project: ${err.message}` });
        }
        return { status: 'error', err };
      }
    }
    if (!openTicket.stillCurrent()) return { status: 'stale' };
    if (!payload) return { status: 'error', err: new Error('The saved map has no project data.') };
    resetHistory();
    skipAutoFitRef.current = true;
    projectRevisionRef.current = revision;
    rememberCloudRevision(entry.id, revision);
    setProject(payload);
    setProjectId(entry.id);
    setProjectName(entry.name);
    setSelectedLayerId(null);
    setSelectedCalloutId(null);
    setSelectedFeature(null);
    setSelectedMarkerId(null);
    setSelectedEllipseId(null);
    setAnnotationTool(null);
    setShowRecentProjects(false);
    touchLastOpenedProject(entry.id);
    saveDraft({ payload, projectId: entry.id, projectName: entry.name });
    lastSavedSnapshotRef.current = JSON.stringify(payload);
    setIsDirty(false);
    if (entry.id) trackEvent('project_opened', { project_id: entry.id, source: 'recent' });
    setUploadStatus({ type: 'success', message: `Opened project: ${entry.name}` });
    return { status: 'opened', result: { id: entry.id, name: entry.name } };
  };

  // Fork a shared map's state into the signed-in user's account and open the new
  // copy in the editor. The recipient gets an independent project; the sender's
  // map is untouched.
  const cloneSharedMapAndOpen = async (state) => {
    const name = state?.layout?.title || 'Shared map';
    trackEvent('share_forked', { mapId: sharedMapId, mode: 'cloud' }, user?.id);
    const { id: newId, revision } = await cloneSharedMapToCloud(state, name);
    // Drop the /map/:id URL so a later refresh lands on the editor, not the viewer.
    try { window.history.replaceState({}, '', '/'); } catch { /* noop */ }
    setSharedMapId(null);
    openProjectFromRecent({ id: newId, name, payload: state, revision });
    setScreen('editor');
  };

  // "Make a copy" on a shared view: signed-in users get a cloud clone;
  // anonymous users get a local copy immediately — no signup wall on the viral
  // loop. The local draft autosaves and migrates to cloud if they sign in later.
  const handleEditSharedCopy = async (state) => {
    if (user) {
      try {
        await cloneSharedMapAndOpen(state);
      } catch (err) {
        setUploadStatus({ type: 'error', message: `Couldn't open a copy: ${err.message}` });
      }
      return;
    }
    trackEvent('share_forked', { mapId: sharedMapId, mode: 'local' });
    try { window.history.replaceState({}, '', '/'); } catch { /* noop */ }
    setSharedMapId(null);
    saveCoordRef.current.switchWorkspace();
    resetHistory();
    skipAutoFitRef.current = true;
    setProject(state);
    setProjectId(null);
    setProjectName(state?.layout?.title ? `${state.layout.title} (copy)` : 'Shared map (copy)');
    setSelectedLayerId(null);
    setSelectedCalloutId(null);
    setSelectedFeature(null);
    setSelectedMarkerId(null);
    setSelectedEllipseId(null);
    clearActiveProjectContext();
    setScreen('editor');
    setUploadStatus({ type: 'success', message: 'This is your own editable copy — sign in any time to save it to an account.' });
  };

  // Resume a pending "edit a copy" once the user becomes authenticated while on
  // the shared view (covers both in-tab sign-in and the email-confirm round-trip,
  // where the page reloads on /map/:id and we re-fetch the state ourselves).
  useEffect(() => {
    if (screen !== 'shared_view' || !user || !sharedMapId) return;
    let pending = null;
    try { pending = localStorage.getItem('pendingEditShareId'); } catch { /* noop */ }
    if (pending !== sharedMapId) return;
    try { localStorage.removeItem('pendingEditShareId'); } catch { /* noop */ }
    setShowAuthFromGate(false);
    (async () => {
      try {
        const state = await loadSharedMap(sharedMapId);
        if (state) await cloneSharedMapAndOpen(state);
      } catch (err) {
        setUploadStatus({ type: 'error', message: `Couldn't open a copy: ${err.message}` });
      }
    })();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, user, sharedMapId]);

  const duplicateCurrentProject = async () => {
    const name = copyName(currentMapName, recentProjects.map(p => p.name));
    if (user) {
      const snapshot = JSON.stringify(project);
      const payloadToSave = project;
      const ticket = saveCoordRef.current.begin();
      const outcome = await runGuardedSave({
        ticket,
        snapshot,
        doSave: () => saveCloudProject({ id: null, name, payload: payloadToSave }),
        getCurrentSerialized: () => lastSerializedRef.current,
        onSaved: () => { lastSavedSnapshotRef.current = snapshot; setIsDirty(false); },
        onMismatch: () => { lastSavedSnapshotRef.current = snapshot; },
        onError: (err) => {
          setUploadStatus({ type: 'error', message: `Cloud duplicate failed: ${err.message}` });
        },
      });
      if ((outcome.status === 'saved' || outcome.status === 'saved-but-dirty') && ticket.stillCurrent()) {
        setProjectId(outcome.result.id);
        projectRevisionRef.current = outcome.result.revision ?? 1;
        setProjectName(name);
        saveDraft({ payload: outcome.status === 'saved-but-dirty' ? latestProjectRef.current : payloadToSave, projectId: outcome.result.id, projectName: name });
        listCloudProjects().then(setRecentProjects).catch(() => {});
        setUploadStatus({ type: 'success', message: `Duplicated to cloud as: ${name}` });
      }
      return outcome;
    } else {
      const saved = duplicateProjectRecord({ sourcePayload: project, name });
      if (!saved.storage?.ok) {
        setUploadStatus({ type: 'error', message: `Couldn't duplicate in this browser: ${saved.storage?.message || 'storage write failed.'}` });
        return { status: 'error', err: new Error(saved.storage?.message || 'Browser storage write failed.') };
      }
      setProjectId(saved.id);
      setProjectName(saved.name);
      setRecentProjects(listProjects());
      lastSavedSnapshotRef.current = JSON.stringify(project);
      setIsDirty(false);
      pointDraftAtSaved(saved, project);
      setUploadStatus({ type: 'success', message: `Duplicated project as: ${saved.name}` });
      return { status: 'saved', result: { id: saved.id, name: saved.name } };
    }
  };


  const startNewProject = () => {
    demoLoadRef.current = false;
    const base = createInitialProjectState();
    const blank = { ...base, layout: seedLayoutWithSettings(base.layout) };
    saveCoordRef.current.switchWorkspace();
    resetHistory();
    setProject(blank);
    setProjectId(null);
    setProjectName('Untitled map');
    setSelectedLayerId(null);
    setSelectedCalloutId(null);
    setSelectedFeature(null);
    setSelectedMarkerId(null);
    setSelectedEllipseId(null);
    setAnnotationTool(null);
    setShowRecentProjects(false);
    clearActiveProjectContext();
    saveDraft({ payload: blank, projectId: null, projectName: 'Untitled map' });
    lastSavedSnapshotRef.current = JSON.stringify(blank);
    setIsDirty(false);
    setUploadStatus({ type: 'success', message: 'Started a new blank project workspace.' });
  };
  // A registry search or upload begun from the home page, the dashboard or an
  // ?intent= link starts a new map. It used to land in the last saved map, so
  // the new claims, and autosave, went into a map nobody had opened.
  // An unsaved map with layers (an anonymous visitor's draft) used to be
  // added to instead: a second blog link in a new tab piled its search onto
  // the first tab's map until the map was too big to save or keep in memory.
  // Keep it as a map in this browser first; if that copy can't be written
  // (storage full), add to it rather than lose it.
  const leaveSavedMap = () => {
    if (projectId) { startNewProject(); return; }
    if (demoLoadRef.current || !project.layers?.length) return;
    const name = projectName && projectName !== 'Untitled map' ? projectName : (project.layout?.title || 'Untitled map');
    const kept = saveProjectRecord({ id: crypto.randomUUID(), name, payload: project });
    if (!kept.storage?.ok) return;
    trackEvent('unsaved_map_kept', { layers: project.layers.length }, user?.id);
    startNewProject();
    setUploadStatus({ type: 'info', message: `Started a new map. Your previous map is kept in this browser: ${name}. Open it from your maps.` });
  };

  // "New map in this property": the row is created in the property first, so
  // every save after this goes to the company, then the editor opens it.
  // With a file (the property's "Start a map from a file", or "Use in map" on
  // a data library file), the editor's own import adds it once the new map is
  // open, so it lands in that map and is saved to the property.
  const [pendingImport, setPendingImport] = useState(null); // { file, projectId }
  const startPropertyMap = async (property, { file = null } = {}) => {
    const base = createInitialProjectState();
    const blank = { ...base, layout: { ...seedLayoutWithSettings(base.layout), title: property.name } };
    const name = file ? `${property.name} – ${file.name.replace(/\.[^.]+$/, '')}` : `${property.name} map`;
    const created = await saveCloudProject({ id: null, name, payload: blank, propertyId: property.id });
    await openProjectFromRecent({ id: created.id, name, payload: blank, revision: created.revision ?? 1 });
    if (file) setPendingImport({ file, projectId: created.id });
    setScreen('editor');
  };
  useEffect(() => {
    if (!pendingImport || screen !== 'editor' || projectId !== pendingImport.projectId) return;
    setPendingImport(null);
    handleUploadFile(pendingImport.file);
  // handleUploadFile is a fresh closure each render; this runs once per pending file.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingImport, screen, projectId]);

  // A sign-in link that lost its way back to /invite (Supabase falls back to
  // the site root for an unlisted redirect) still finishes the invite.
  useEffect(() => {
    if (!user || !['landing', 'dashboard'].includes(screen)) return;
    import('./utils/workspace').then(({ pendingInviteToken }) => {
      if (pendingInviteToken()) setScreen('invite');
    }).catch(() => {});
  }, [user, screen]);

  // /?project=<id>: a saved map opened by link, as the QGIS plugin's "Open in
  // ExplorationMaps" does. Only the owner can load it, so a signed-out visitor
  // is asked to sign in first and the map opens once they have.
  // The id is also kept for two hours, because an emailed sign-in link comes
  // back as a fresh page load without the query.
  const [linkedProject, setLinkedProject] = useState(() => {
    const valid = (id) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id || '');
    const id = new URLSearchParams(window.location.search).get('project');
    if (valid(id)) return { id, fromLink: true };
    try {
      const kept = JSON.parse(localStorage.getItem('em_pending_project') || 'null');
      if (valid(kept?.id) && Date.now() - kept.at < 2 * 3600_000) return { id: kept.id, fromLink: false };
    } catch { /* storage unavailable */ }
    return null;
  });
  useEffect(() => {
    if (!linkedProject || authLoading) return;
    const forget = () => { try { localStorage.removeItem('em_pending_project'); } catch { /* noop */ } };
    if (!user) {
      // A kept id only matters once someone signs in; it never interrupts a signed-out visit.
      if (!linkedProject.fromLink) return;
      try { window.history.replaceState({}, '', '/'); } catch { /* noop */ }
      try { localStorage.setItem('em_pending_project', JSON.stringify({ id: linkedProject.id, at: Date.now() })); } catch { /* noop */ }
      setScreen('editor');
      setUploadStatus({ type: 'info', message: 'Sign in to open the map you sent from QGIS.' });
      setShowAuthFromGate(true);
      return;
    }
    if (linkedProject.fromLink) { try { window.history.replaceState({}, '', '/'); } catch { /* noop */ } }
    setLinkedProject(null);
    forget();
    setScreen('editor');
    setShowAuthFromGate(false);
    loadCloudProject(linkedProject.id)
      .then((full) => openProjectFromRecent({ id: full.id, name: full.name, payload: full.payload, revision: full.revision ?? null }))
      .catch(() => setUploadStatus({ type: 'error', message: 'That map could not be opened. It may belong to a different account than the one signed in here.' }));
  // openProjectFromRecent is a fresh closure each render; this runs once per link and sign-in.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedProject, authLoading, user]);

  const initialActionHandled = useRef(false);
  useEffect(() => {
    if (!initialAction || initialActionHandled.current) return;
    initialActionHandled.current = true;
    if (initialAction.type === 'project') {
      openProjectFromRecent(initialAction.entry);
      setScreen('editor');
    }
  // This is a one-time handoff from the lightweight marketing entry.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [initialAction]);

  // window.EMAP (src/emap/api.js), loaded once the editor opens: it reads the map and changes it through the same
  // state and actions as the controls, so undo and unsaved changes follow its edits as they follow a click.
  const emap = useRef({});
  Object.assign(emap.current, {
    screen, project, setProject, projectId, projectName, isDirty, user, entitlements, bandDefault, recentProjects, mapReady,
    map: leafletMapRef.current, legend: allLegendItems, zones: resolvedZones,
    updateLayout, updateLayer, setDisplayLabel, changeLayerRole, removeLayer, moveLayer, setFramingLayer, autoFrameAll, pickMapStyle,
    addLayer: addGeoJSONAsLayer, addCallout: addCalloutAtAnchor, updateCallout, removeCallout, arrangeCallouts: autoArrangeCallouts,
    addMarker: addMarkerAt, addMapLabel: addMapLabelAt, updateMarker, removeMarker, updateDrillPlan, replaceDrillPlan,
    exportFile: (format, o) => handleExport(format, { noWatermark: Boolean(user || getLastLeadEmail()), preflightOk: true, ...o }),
    save: saveCurrentProject, saveAs: saveAsProject, duplicate: duplicateCurrentProject, open: openProjectFromRecent, newMap: startNewProject,
    step: stepHistory,
  });
  useEffect(() => {
    if (screen !== 'editor' || window.EMAP) return undefined;
    const t = setTimeout(() => import('./emap/api.js').then((m) => m.install(() => emap.current), () => {}), 1000);
    return () => clearTimeout(t);
  }, [screen]);

  const referenceOverlays = project.layout.referenceOverlays || {};

  if (screen === 'admin') {
    return (
      <React.Suspense fallback={null}>
        <AdminPage onExit={goToLanding} />
      </React.Suspense>
    );
  }

  if (screen === 'account') {
    if (!user) {
      return (
        <div className="acct-signin-gate">
          <div className="acct-signin-card">
            <h2>Sign in to view your dashboard</h2>
            <p className="acct-signin-hint">Your projects and brand kits live in your account.</p>
            <div className="acct-signin-actions">
              <button className="btn primary" type="button" onClick={() => setShowAuthFromGate(true)}>Sign in / Create account</button>
              <button className="secondary-btn" type="button" onClick={goToLanding}>← Back</button>
            </div>
          </div>
          {showAuthFromGate && <AuthModal onClose={() => setShowAuthFromGate(false)} />}
        </div>
      );
    }
    return (
      <React.Suspense fallback={null}>
        <AccountPage
          onExit={() => setScreen('dashboard')}
          onOpenDashboard={() => setScreen('dashboard')}
          onApplyBrandKit={(kit, mode) => {
            applyKitToMap(kit, mode);
            setScreen('editor');
          }}
          onUseKit={(config) => {
            startNewProject();
            updateLayout(applyBrandKitConfig(config, createInitialProjectState().layout));
            setScreen('editor');
          }}
          accountSettings={accountSettings}
          onSaveSettings={handleSaveAccountSettings}
        />
      </React.Suspense>
    );
  }

  if (screen === 'tenure') {
    return (
      <React.Suspense fallback={null}>
        <TenureMonitorPage
          initialFilter={tenureInitialFilter}
          onExit={goToLanding}
          onOpenTenuresInEditor={handleOpenTenuresInEditor}
          onUpgrade={(reason) => setUpgradeReason(reason || 'general')}
          onSignIn={() => setShowAuthFromGate(true)}
          statusNotice={billingNotice}
        />
        {/* This screen returns before the editor's overlay block, so the
            modals it can raise have to be rendered here too. Without the
            upgrade modal, every limit and reminder-tier button in Tenure
            Monitor sets state and appears to do nothing. */}
        {upgradeReason && (
          <UpgradeModal
            reason={upgradeReason}
            onClose={() => setUpgradeReason(null)}
            onNeedSignIn={() => {
              // Sign in over the portfolio rather than routing to /account —
              // the user came here to act on a claim, and sending them to a
              // different screen loses that thread.
              setUpgradeReason(null);
              setShowAuthFromGate(true);
            }}
          />
        )}
        {showAuthFromGate && <AuthModal onClose={() => setShowAuthFromGate(false)} />}
      </React.Suspense>
    );
  }

  if (screen === 'shared_view') {
    return (
      <>
        <SharedMapViewer
          mapId={sharedMapId}
          user={user}
          entitlements={entitlements}
          entitlementsReady={!authLoading && (!user || planReady)}
          onEditCopy={handleEditSharedCopy}
          onExit={() => { window.location.href = '/'; }}
        />
        {showAuthFromGate && <AuthModal onClose={() => setShowAuthFromGate(false)} />}
      </>
    );
  }

  if (screen === 'invite' || screen === 'workspace' || screen === 'property') {
    return (
      <React.Suspense fallback={<div className="shared-map-loading" role="status">Opening the workspace…</div>}>
        <WorkspaceScreens
          screen={screen}
          propertyRef={propertyRef}
          go={(to) => { if (to === 'landing') goToLanding(); else { if (to === 'tenure') setTenureInitialFilter(null); setScreen(to); } }}
          onOpenProperty={openProperty}
          onOpenMap={(entry) => { openProjectFromRecent(entry); setScreen('editor'); }}
          onNewMap={startPropertyMap}
        />
      </React.Suspense>
    );
  }

  if (screen === 'dashboard') {
    // Same gate /account has. Somebody arriving on /dashboard signed out — a
    // bookmark, a shared link, an expired session — gets an explanation and a
    // way in, not an empty shell that looks like their work disappeared.
    if (!user) {
      return (
        <div className="acct-signin-gate">
          <div className="acct-signin-card">
            <h2>Sign in to see your maps</h2>
            <p className="acct-signin-hint">Your saved maps and monitored claims live in your account.</p>
            <div className="acct-signin-actions">
              <button className="btn primary" type="button" onClick={() => setShowAuthFromGate(true)}>Sign in / Create account</button>
              <button className="secondary-btn" type="button" onClick={goToLanding}>← Back</button>
            </div>
          </div>
          {showAuthFromGate && <AuthModal onClose={() => setShowAuthFromGate(false)} />}
        </div>
      );
    }
    return (
      <React.Suspense fallback={null}>
      <DashboardPage
        // The open map renamed here: the editor must save the new name, not
        // put the old one back (ED-7).
        onRenamedProject={(id, name, revision) => {
          if (id !== projectIdRef.current) return;
          setProjectName(name);
          if (revision != null) { projectRevisionRef.current = revision; updateDraftBaseRevision(id, revision); }
        }}
        onOpenProject={(entry) => { openProjectFromRecent(entry); setScreen('editor'); }}
        onNewProject={() => { startNewProject(); setScreen('editor'); }}
        onOpenEditor={() => setScreen('editor')}
        onOpenTenureMonitor={(filter = null) => { setTenureInitialFilter(filter); setScreen('tenure'); }}
        onOpenAccount={() => setScreen('account')}
        onOpenBrandKits={() => { setScreen('editor'); setShowBrandKitManager(true); }}
        onSearchClaims={() => { leaveSavedMap(); setScreen('editor'); setAddClaimsModalPath('registry'); setShowAddClaimsModal(true); }}
        onOpenWorkspace={() => setScreen('workspace')}
        onOpenProperty={openProperty}
        onExit={goToLanding}
      />
      </React.Suspense>
    );
  }

  if (screen === 'landing') {
    return (
      <>
        <LandingPage
          onOpenEditor={() => { leaveSavedMap(); setScreen('editor'); setAddClaimsModalPath('registry'); setShowAddClaimsModal(true); }}
          onLoadSample={loadSampleData}
          onLoadSampleStyle={(styleId) => loadSampleData(styleId)}
          recentProjects={recentProjects}
          onOpenProject={(entry) => { openProjectFromRecent(entry); setScreen('editor'); }}
          onShowHelp={() => setShowHelpModal(true)}
          onSearchBCClaims={(query) => {
            // The landing page's hero lookup passes the term the visitor typed;
            // the plain CTAs pass a click event, hence the string check.
            leaveSavedMap();
            setScreen('editor');
            setAddClaimsModalPath('registry');
            if (typeof query === 'string' && query.trim()) {
              setAddClaimsQuery(query.trim());
              setAddClaimsAutoSearch(true);
            }
            setShowAddClaimsModal(true);
          }}
          onUploadFile={() => { leaveSavedMap(); setScreen('editor'); setAddClaimsModalPath('upload'); setShowAddClaimsModal(true); }}
          onOpenAccount={() => setScreen('dashboard')}
          onOpenTenureMonitor={() => { setTenureInitialFilter(null); setScreen('tenure'); }}
        />
        {showHelpModal && <React.Suspense fallback={null}><HowToUseModal onClose={() => setShowHelpModal(false)} /></React.Suspense>}
      </>
    );
  }

  return (
    <div className="app-shell" data-preview={previewMode ? 'true' : 'false'}>
      {!user && exportLinkStatus && <React.Suspense fallback={null}>
        <SigninLinkStatus status={exportLinkStatus}
          onRetry={() => sendExportLink(exportLinkStatus.email)} onClose={() => setExportLinkStatus(null)} />
      </React.Suspense>}
      {mobileViewer && (
        <React.Suspense fallback={null}>
          <MobileClaimsViewer
            project={project}
            layerIds={mobileViewer.layerIds}
            title={mobileViewer.title}
            source={mobileViewer.source}
            initialSheet={mobileViewer.initialSheet}
            user={user}
            entitlements={entitlements}
            signInWithMagicLink={signInWithMagicLink}
            onSaveToAccount={requestAccountSave}
            onEditHere={() => { mobileViewerOffRef.current = true; setMobileViewer(null); }}
            onBack={() => {
              setMobileViewer(null);
              if (mobileViewer.source === 'company' && window.history.length > 1) window.history.back();
              else goToLanding();
            }}
          />
        </React.Suspense>
      )}
      {showMobileBanner && !showAuthFromGate && !mobileViewer && (
        <React.Suspense fallback={null}>
          <MobileEditorBanner preview={previewMode} hasData={onbStep1} signedIn={Boolean(user)}
            onPreview={() => setPreviewMode(!previewMode)}
            onSave={requestAccountSave}
            onEmailLink={(email) => sendMapLink(email, { context: 'mobile_banner' })}
            onDismiss={() => setShowMobileBanner(false)} />
        </React.Suspense>
      )}
      <header className="ed-toolbar" data-em="toolbar">
        <div className="ed-toolbar-left">
          <button className="ed-brand" type="button" onClick={goToLanding} title="Back to Exploration Maps" aria-label="Exploration Maps — back to the home page">
            <BrandMarkInline />
            <span className="ed-wide-label em-wordmark">Exploration&nbsp;<b>Maps</b></span>
          </button>
          <span className="ed-toolbar-sep ed-desktop-only" />
          <Menu dataEm="project-menu" label="Project" align="left" title="Project file actions">
            <MenuItem onClick={startNewProject}>New map</MenuItem>
            <MenuItem onClick={() => setShowRecentProjects(true)}>Open…</MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => saveCurrentProject()}>Save</MenuItem>
            <MenuItem onClick={saveAsProject}>Save As…</MenuItem>
            <MenuItem onClick={duplicateCurrentProject}>Duplicate</MenuItem>
          </Menu>
          <div className="ed-doc">
            {/* The open map's own name (as on the dashboard), not the figure title. */}
            <span className="ed-doc-name" title={currentMapName}>{currentMapName}</span>
            {projectHome && (
              <button
                type="button"
                className={`ed-doc-home${projectHome.readOnly ? ' ed-doc-home--readonly' : ''}`}
                title={`${projectHome.orgName}${projectHome.propertyName ? ` › ${projectHome.propertyName}` : ''}${projectHome.readOnly ? ' (view only: changes are not saved)' : ''}`}
                onClick={() => {
                  if (projectHome.propertySlug) openProperty(projectHome.orgSlug, projectHome.propertySlug); else setScreen('workspace');
                }}
              >
                {projectHome.propertyName || projectHome.orgName}{projectHome.readOnly ? ' · View only' : ''}
              </button>
            )}
            {!user && !isDirty ? (
              <button
                type="button"
                className="ed-doc-state ed-doc-state--action"
                onClick={() => setShowAuthFromGate(true)}
                title="Saved only on this device — sign in to keep your maps"
              >On this device — sign in to keep</button>
            ) : (
              <span className={`ed-doc-state${isDirty ? ' ed-doc-state--dirty' : saveFlash ? ' ed-doc-state--saved' : ''}`}>
                {projectHome?.readOnly ? (isDirty ? 'Not saved (view only)' : 'View only') : isDirty ? 'Unsaved' : saveFlash ? 'Saved' : user && projectId && projectRevisionRef.current != null ? 'Saved to cloud' : 'Saved on this device'}
              </span>
            )}
          </div>
        </div>
        <div className="ed-toolbar-right">
          <button className="ui-btn ui-btn--ghost ui-btn--icon ed-desktop-only" type="button" aria-label="Undo" title="Undo (Ctrl+Z)" onClick={() => stepHistory(false)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M9 14L4 9l5-5" /><path d="M4 9h10a6 6 0 0 1 0 12h-3" /></svg>
          </button>
          <button className="ui-btn ui-btn--ghost ui-btn--icon ed-desktop-only" type="button" aria-label="Redo" title="Redo (Ctrl+Y)" onClick={() => stepHistory(true)}>
            <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M15 14l5-5-5-5" /><path d="M20 9H10a6 6 0 0 0 0 12h3" /></svg>
          </button>
          <button className="ui-btn ui-btn--ghost ed-desktop-only" type="button" aria-label="Fit to data" title="Zoom the map to fit your data" onClick={autoFrameAll} disabled={!mapReady}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true"><path d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5" /></svg>
            <span className="ed-wide-label">Fit to data</span>
          </button>
          <span className="ed-toolbar-sep ed-desktop-only" />
          <button className="ui-btn ui-btn--ghost ui-btn--icon ed-desktop-only" type="button" aria-label="Zoom out" onClick={() => leafletMapRef.current?.zoomOut(0.5)}>&#8722;</button>
          <button className="ui-btn ui-btn--ghost ui-btn--icon ed-desktop-only" type="button" aria-label="Zoom in" onClick={() => leafletMapRef.current?.zoomIn(0.5)}>+</button>
          <span className="ed-toolbar-sep ed-desktop-only" />
          <button
            className="ui-btn"
            type="button"
            aria-pressed={previewMode}
            aria-label={previewMode ? 'Exit preview' : 'Preview'}
            title="Hide the editing controls and show the map as it will export"
            onClick={() => { setPreviewMode((v) => !v); setInspectorOpen(false); }}
          >
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" aria-hidden="true">
              <path d="M2 12s3.8-6.5 10-6.5S22 12 22 12s-3.8 6.5-10 6.5S2 12 2 12z" /><circle cx="12" cy="12" r="2.6" />
            </svg>
            <span className="ed-wide-label">{previewMode ? 'Exit preview' : 'Preview'}</span>
          </button>
          <button className="ui-btn ui-btn--ghost ui-btn--icon ed-desktop-only" type="button" title="How to use Exploration Maps" aria-label="How to use Exploration Maps" onClick={() => setShowHelpModal(true)}>?</button>
          <span className="ed-toolbar-sep" />
          <button className="ui-btn ui-btn--primary" type="button" title="Share map" aria-label="Share map" onClick={() => { setShareUrl(null); setShowShareModal(true); }}>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
              <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
            </svg>
            <span className="ed-wide-label">Share</span>
          </button>
          <Menu
            dataEm="export-menu"
            label={exporting ? 'Exporting…' : 'Export'}
            align="right"
            triggerClassName="ui-btn"
            disabled={!mapReady || exporting}
            title={!mapReady ? 'Map is initializing…' : 'Export this map'}
          >
            <MenuLabel>Export map</MenuLabel>
            <MenuItem hint="PNG" onClick={() => { try { handleExportClick('png'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }}>Image for slides and web</MenuItem>
            <MenuItem hint="SVG" onClick={() => { try { handleExportClick('svg'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }}>Vector for editing</MenuItem>
            <MenuItem hint="ZIP" title="SVG bundled with a separate basemap PNG — opens correctly in Adobe Illustrator" onClick={() => { try { handleExportClick('svg_ai'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }}>Vector for Illustrator</MenuItem>
            <MenuItem hint="PDF" onClick={() => { try { handleExportClick('pdf'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }}>Document for reports</MenuItem>
            <MenuItem hint="ZIP" title="Terrain, claims, targets and drill holes as a 3D scene package for a website" onClick={() => setWeb3dOpen(true)}>Web 3D (.zip)</MenuItem>
            <MenuSeparator />
            <MenuItem onClick={() => { setInspectorTab('export'); setInspectorOpen(true); }}>Export settings…</MenuItem>
          </Menu>
          <button
            className="ui-btn ed-mobile-only"
            type="button"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen((v) => !v)}
          >Edit</button>
        </div>
      </header>
      {web3dOpen && <React.Suspense fallback={null}><Web3DExport payload={project} mapId={projectId || null} mapName={projectName || project.layout?.title || ''} savedAt={new Date().toISOString().slice(0, 10)} onClose={() => setWeb3dOpen(false)} /></React.Suspense>}
      <div className="ed-body">
      <Sidebar
        tab={inspectorTab}
        onTabChange={(step) => goToStep(step, 'tab')}
        done={stepsDone}
        next={NEXT_STEP[inspectorTab] && { label: NEXT_STEP[inspectorTab].label, onClick: () => goToStep(NEXT_STEP[inspectorTab].step, 'next') }}
        open={inspectorOpen}
        onClose={() => setInspectorOpen(false)}
        footer={<>
          {project.layers.length > 0 && inspectorTab !== 'export' && (
            <React.Suspense fallback={null}>
              <ExportSizesLine onOpen={() => { setInspectorTab('export'); trackEvent('onboarding_step', { step: 'export_sizes_link' }); }} />
            </React.Suspense>
          )}
          <UserMenu onSaveToAccount={() => { requestAccountSave(); trackEvent('onboarding_step', { step: 'save', before_export: !hasExported }); }} onOpenTemplates={() => setShowBrandKitManager(true)} onOpenAccount={() => setScreen('dashboard')} onOpenTenureMonitor={() => { setTenureInitialFilter(null); setScreen('tenure'); }} onOpenWorkspace={() => setScreen('workspace')} />
        </>}
      >
        {inspectorTab === 'data' && (
          <>
          <section className="control-section ins-add-data">
            <h2 className="ins-group-title">Add data</h2>
            <div className="add-claims-sidebar-btn-wrap">
              <button
                className="ui-btn ui-btn--primary ui-btn--block add-claims-sidebar-btn"
                type="button"
                onClick={() => { setAddClaimsModalPath(null); setShowAddClaimsModal(true); }}
              >
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{ flexShrink: 0 }}>
                  <rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/>
                  <rect x="3" y="14" width="7" height="7" rx="1"/><path d="M17.5 14v6M14.5 17h6"/>
                </svg>
                Add Claims
              </button>
            </div>
            <UploadPanel onUploadFile={handleUploadFile} onUploadFiles={handleUploadFiles} inputRef={uploadInputRef} status={uploadStatus} />
            <button type="button" className="link-btn ins-sample-link" onClick={() => setFigureImport({})}>Import a company figure…</button>
            {/* Loading the sample replaces the open map, so it is offered only
                while there is nothing on the map to lose. */}
            {project.layers.length === 0 && (
              <button
                type="button"
                className="link-btn ins-sample-link"
                onClick={() => { loadSampleData(); trackEvent('onboarding_step', { step: 'add_data', via: 'sample' }); }}
              >Try sample data</button>
            )}
          </section>
          {project.layers.length > 0 && (
            <section className="control-section">
              <h2 className="ins-group-title">Your layers</h2>
              {/* Reveal here as well as in the selection effect: clicking the layer
                  that is already selected (an import selects its new layer)
                  changes no state, so the effect would not run. */}
              <LayerList
                layers={project.layers}
                selectedLayerId={selectedLayerId}
                onSelect={(id) => { setSelectedLayerId(id); setCustomizeGroup('layers'); revealSection('customize', layersSectionRef); }}
                onToggleVisible={toggleLayerVisible}
                onRemove={removeLayer}
              />
              <p className="ins-hint">Click a layer to style it in Customize.</p>
              {/* The toolbar's Fit to data has no room under 900px. */}
              <button className="ui-btn ui-btn--ghost ed-mobile-only" type="button" onClick={() => { autoFrameAll(); setInspectorOpen(false); }} disabled={!mapReady}>
                Fit map to data
              </button>
            </section>
          )}
          <h2 className="ins-group-title ins-context-title">Add context</h2>
          <section className="control-section cs-collapsible">
            <h2 className="control-section-heading">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => toggleSection('areaClaims')}
                aria-expanded={!collapsedSections.areaClaims}
                aria-controls="section-areaClaims"
              >Nearby Claims <span aria-hidden="true" className={`section-chevron${collapsedSections.areaClaims ? '' : ' open'}`}>›</span></button>
            </h2>
            {!collapsedSections.areaClaims && (
              <div id="section-areaClaims" className="control-grid">
                <p className="small-note">Load mineral tenure claims within a radius of your project area. Each claim owner is shown in a distinct colour.</p>
                <div className="control-row">
                  <label htmlFor="nearby-claims-jurisdiction">{US_CLAIMS_ENABLED ? 'Jurisdiction' : 'Province'}</label>
                  <select id="nearby-claims-jurisdiction" data-em="nearby-claims-jurisdiction" value={areaClaimsProvince} onChange={(e) => setAreaClaimsProvince(e.target.value)}>
                    <optgroup label="Canada">
                      <option value="bc">British Columbia</option>
                      <option value="on">Ontario</option>
                      <option value="qc">Quebec</option>
                      <option value="sk">Saskatchewan</option>
                      <option value="mb">Manitoba</option>
                      <option value="nl">Newfoundland &amp; Labrador</option>
                      <option value="yt">Yukon</option>
                    </optgroup>
                    {US_CLAIMS_ENABLED && (
                      <optgroup label={US_GROUP_LABEL}>
                        {US_STATES.map((st) => (
                          <option key={st.value} value={st.value}>{st.label}</option>
                        ))}
                      </optgroup>
                    )}
                  </select>
                </div>
                {US_CLAIMS_ENABLED && isUsJurisdiction(areaClaimsProvince) && (
                  <p className="small-note">{US_GEOMETRY_DISCLAIMER}</p>
                )}
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-search-radius-4453">Search Radius</label>
                    <select id="f-search-radius-4453"
                      value={areaClaims?.radius ?? 25}
                      onChange={(e) => setAreaClaims((prev) => ({ ...(prev || {}), radius: Number(e.target.value) }))}
                    >
                      {[10, 25, 50, 100].map((r) => <option key={r} value={r}>{r} km</option>)}
                    </select>
                  </div>
                  <div style={{ display: 'flex', alignItems: 'flex-end' }}>
                    <button
                      className="btn primary"
                      type="button"
                      disabled={!mapReady || areaClaims?.status === 'loading'}
                      onClick={() => loadAreaClaims(areaClaims?.radius ?? 25)}
                    >
                      {areaClaims?.status === 'loading' ? 'Loading…' : 'Load Claims'}
                    </button>
                  </div>
                </div>
                <div className="control-row">
                  <span className="control-label">Search Location</span>
                  <div role="group" aria-label="Search Location" className="acl-pick-row">
                    <button
                      className={`secondary-btn compact${areaClaimsPicking ? ' active-toggle' : ''}`}
                      type="button"
                      disabled={!mapReady}
                      onClick={() => setAreaClaimsPicking((p) => !p)}
                    >
                      {areaClaimsPicking ? 'Click map…' : '📍 Pick on map'}
                    </button>
                    {areaClaimsPickCenter && (
                      <>
                        <span className="acl-pick-coords">{areaClaimsPickCenter.lat.toFixed(4)}, {areaClaimsPickCenter.lng.toFixed(4)}</span>
                        <button className="acl-hide-btn" type="button" aria-label="Clear pin — use claims layer instead" title="Clear pin — use claims layer instead" onClick={() => setAreaClaimsPickCenter(null)}>×</button>
                      </>
                    )}
                  </div>
                  {!areaClaimsPickCenter && <span className="small-note">Defaults to your claims layer. Drop a pin to search anywhere.</span>}
                </div>
                {areaClaims && (
                  <>
                    <div className={`area-claims-status${areaClaims.status === 'error' ? ' error' : ''}`}>
                      {areaClaims.message}
                    </div>
                    {areaClaims.status === 'loaded' && areaClaims.features.length > 0 && (
                      <>
                        <label className="toggle-row">
                          <input type="checkbox" checked={!!areaClaims.visible} onChange={(e) => setAreaClaims((prev) => ({ ...prev, visible: e.target.checked }))} />
                          <span>Show on map</span>
                        </label>
                        <label className="toggle-row">
                          <input type="checkbox" checked={!!areaClaims.showInLegend} onChange={(e) => setAreaClaims((prev) => ({ ...prev, showInLegend: e.target.checked }))} />
                          <span>Add to legend</span>
                        </label>
                        <label className="toggle-row">
                          <input type="checkbox" checked={!!areaClaims.dissolve} onChange={(e) => setAreaClaims((prev) => ({ ...prev, dissolve: e.target.checked }))} />
                          <span>Dissolve inner borders</span>
                        </label>
                        <div className="acl-opacity-row">
                          <label htmlFor="f-fill-opacity-4512">Fill opacity</label>
                          <input id="f-fill-opacity-4512"
                            type="range" min="0" max="1" step="0.05"
                            value={areaClaims.fillOpacity ?? 0.22}
                            onChange={(e) => setAreaClaims((prev) => ({ ...prev, fillOpacity: Number(e.target.value) }))}
                          />
                          <span className="acl-opacity-val">{Math.round((areaClaims.fillOpacity ?? 0.22) * 100)}%</span>
                        </div>
                        <div className="acl-legend-label">Claim owners</div>
                        <div className="area-claims-legend">
                          {Object.entries(areaClaims.ownerColors).map(([owner, color]) => {
                            const hidden = (areaClaims.hiddenOwners || []).includes(owner);
                            return (
                              <div key={owner} className={`acl-row${hidden ? ' acl-hidden' : ''}`}>
                                <input
                                  type="color"
                                  value={color}
                                  title="Change colour"
                                  onChange={(e) => setAreaClaims((prev) => ({ ...prev, ownerColors: { ...prev.ownerColors, [owner]: e.target.value } }))}
                                  className="acl-color-pick"
                                />
                                <input
                                  type="text"
                                  value={(areaClaims.ownerLabels || {})[owner] ?? owner}
                                  onChange={(e) => setAreaClaims((prev) => ({ ...prev, ownerLabels: { ...(prev.ownerLabels || {}), [owner]: e.target.value } }))}
                                  className="acl-name-input"
                                  title="Edit display name"
                                />
                                <button
                                  type="button"
                                  className="acl-hide-btn"
                                  title={hidden ? 'Show owner' : 'Hide owner'}
                                  onClick={() => setAreaClaims((prev) => {
                                    const h = prev.hiddenOwners || [];
                                    return { ...prev, hiddenOwners: h.includes(owner) ? h.filter((o) => o !== owner) : [...h, owner] };
                                  })}
                                >{hidden ? '👁' : '×'}</button>
                              </div>
                            );
                          })}
                        </div>
                        <button className="secondary-btn" type="button" onClick={() => { setAreaClaims(null); }}>Clear All</button>
                      </>
                    )}
                  </>
                )}
              </div>
            )}
          </section>
          <section className="control-section cs-collapsible">
            <h2 className="control-section-heading">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => toggleSection('refoverlays')}
                aria-expanded={!collapsedSections.refoverlays}
                aria-controls="section-refoverlays"
              >Reference Overlays <span aria-hidden="true" className={`section-chevron${collapsedSections.refoverlays ? '' : ' open'}`}>›</span></button>
            </h2>
            {!collapsedSections.refoverlays && <div id="section-refoverlays" className="toggle-grid">
              <div className="control-row inline-2">
                <div>
                  <label htmlFor="f-overlay-opacity-5350">Overlay Opacity</label>
                  <input id="f-overlay-opacity-5350" type="range" min="0.2" max="1" step="0.05" value={project.layout.referenceOpacity ?? 0.65} onChange={(e) => updateLayout({ referenceOpacity: Number(e.target.value) })} />
                </div>
                <div className="range-value">{Math.round((project.layout.referenceOpacity ?? 0.65) * 100)}%</div>
              </div>
              <label className="toggle-row"><input type="checkbox" checked={!!referenceOverlays.context} onChange={(e) => updateLayout({ referenceOverlays: { context: e.target.checked } })} /> <span>Roads + Settlements</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!!referenceOverlays.labels} onChange={(e) => updateLayout({ referenceOverlays: { labels: e.target.checked } })} /> <span>Reference Labels</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!!referenceOverlays.rail} onChange={(e) => updateLayout({ referenceOverlays: { rail: e.target.checked } })} /> <span>Railways</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!!referenceOverlays.geology} onChange={(e) => updateLayout({ referenceOverlays: { geology: e.target.checked } })} /> <span>Bedrock Geology (USGS)</span></label>
              {referenceOverlays.geology && (
                <p className="overlay-help-note">{OVERLAY_DESCRIPTIONS.geology}</p>
              )}
              <details className="sub-details" style={{ marginTop: 8 }}>
                <summary>Add a tile or WMS service</summary>
                <div className="sub-details-body">
                  <div className="small-note" style={{ marginBottom: 6 }}>A published map service — a survey's magnetics or bedrock geology, say. It becomes a layer under Layers, above the basemap and below your data.</div>
                  <div className="control-row inline-2">
                    <div>
                      <label htmlFor="f-tile-kind">Type</label>
                      <select id="f-tile-kind" value={customTile.kind} onChange={(e) => setCustomTile((c) => ({ ...c, kind: e.target.value, error: '' }))}>
                        <option value="xyz">Tile URL ({'{z}/{x}/{y}'})</option>
                        <option value="wms">WMS</option>
                      </select>
                    </div>
                    <div>
                      <label htmlFor="f-tile-name">Name</label>
                      <input id="f-tile-name" value={customTile.name} placeholder="e.g. YGS magnetics" onChange={(e) => setCustomTile((c) => ({ ...c, name: e.target.value }))} />
                    </div>
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-tile-url">{customTile.kind === 'wms' ? 'WMS endpoint' : 'Tile URL template'}</label>
                    <input id="f-tile-url" value={customTile.url} placeholder={customTile.kind === 'wms' ? 'https://…/geoserver/wms' : 'tiles/{z}/{x}/{y}.png (https)'} onChange={(e) => setCustomTile((c) => ({ ...c, url: e.target.value, error: '' }))} />
                  </div>
                  {customTile.kind === 'wms' && (
                    <div className="control-row">
                      <label htmlFor="f-tile-layers">WMS layers</label>
                      <input id="f-tile-layers" value={customTile.layers} placeholder="layer name(s), comma separated" onChange={(e) => setCustomTile((c) => ({ ...c, layers: e.target.value }))} />
                    </div>
                  )}
                  <div className="control-row">
                    <label htmlFor="f-tile-credit">Credit (printed on the export)</label>
                    <input id="f-tile-credit" value={customTile.attribution} placeholder="e.g. Yukon Geological Survey" onChange={(e) => setCustomTile((c) => ({ ...c, attribution: e.target.value }))} />
                  </div>
                  {customTile.error && <p className="overlay-error-note">{customTile.error}</p>}
                  <button className="secondary-btn" type="button" style={{ width: '100%' }} onClick={addCustomTileLayer}>Add as layer</button>
                </div>
              </details>
              {Object.keys(overlayErrors).filter((k) => referenceOverlays[k]).length > 0 && (
                <p className="overlay-error-note">
                  {Object.keys(overlayErrors).filter((k) => referenceOverlays[k]).map((k) => OVERLAY_LABELS[k] || k).join(', ')}
                  {' '}could not be loaded — the map service did not respond. Your own layers are unaffected.
                </p>
              )}
            </div>}
          </section>
          <section className="control-section cs-collapsible">
            <h2 className="control-section-heading">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => toggleSection('regions')}
                aria-expanded={!collapsedSections.regions}
                aria-controls="section-regions"
              >Region Highlights {(project.layout.regionHighlights || []).length > 0 && <span className="sub-badge">{project.layout.regionHighlights.length}</span>} <span aria-hidden="true" className={`section-chevron${collapsedSections.regions ? '' : ' open'}`}>›</span></button>
            </h2>
            {!collapsedSections.regions && <div id="section-regions" className="control-grid">
              {(project.layout.regionHighlights || []).map((h, i) => {
                const regionName = regionsNA.find((r) => r.id === h.regionId)?.name || h.regionId;
                return (
                  <div key={h.regionId} className="region-highlight-row">
                    <span className="region-highlight-name">{regionName}</span>
                    <ColorField value={h.color || '#ef4444'} title="Color" onChange={(e) => updateLayout({ regionHighlights: project.layout.regionHighlights.map((x, j) => j === i ? { ...x, color: e.target.value } : x) })} brandColors={brandColors} />
                    <input type="range" min="0.1" max="1" step="0.05" value={h.opacity ?? 0.45} title="Opacity" onChange={(e) => updateLayout({ regionHighlights: project.layout.regionHighlights.map((x, j) => j === i ? { ...x, opacity: Number(e.target.value) } : x) })} />
                    <span className="range-label">{Math.round((h.opacity ?? 0.45) * 100)}%</span>
                    <button className="icon-btn remove-btn" type="button" aria-label="Remove" title="Remove" onClick={() => updateLayout({ regionHighlights: project.layout.regionHighlights.filter((_, j) => j !== i) })}>×</button>
                  </div>
                );
              })}
              <div className="region-highlight-add-row">
                <select aria-label="Add region highlight" value="" onChange={(e) => { const id = e.target.value; if (!id || (project.layout.regionHighlights || []).some((h) => h.regionId === id)) return; updateLayout({ regionHighlights: [...(project.layout.regionHighlights || []), { regionId: id, color: '#ef4444', opacity: 0.45 }] }); }}>
                  <option value="">+ Add Region…</option>
                  {regionsNA.map((r) => <option key={r.id} value={r.id}>{r.name} ({r.abbrev})</option>)}
                </select>
              </div>
            </div>}
          </section>
          </>
        )}

        {inspectorTab === 'style' && (
          <React.Suspense fallback={null}>
          <section className="control-section">
            <h2 className="ins-group-title">Map style</h2>
            <MapStyleGallery
              value={mapTypeOf(project.layout)}
              onSelect={pickMapStyle}
              onCustom={() => setCollapsedSections((prev) => ({ ...prev, advancedStyle: false }))}
            />
          </section>
          <section className="control-section">
            <h2 className="ins-group-title">Theme</h2>
            <ThemePicker value={project.layout.themeId || 'investor_clean'} onChange={(themeId) => updateLayout({ themeId, onboardingLayoutSelected: true })} />
            {(project.layout.themeId === 'studio' || project.layout.themeId === 'atlas') && <React.Suspense fallback={null}><StudioControls layout={project.layout} updateLayout={updateLayout} /></React.Suspense>}
          </section>
          <section className="control-section">
            <h2 className="ins-group-title">Frame shape</h2>
            <RatioSwitcher label={null} activeRatio={activeRatio} onRatioChange={(ratio) => { handleRatioChange(ratio); updateLayout({ onboardingLayoutSelected: true }); }} />
          </section>
          <section className="control-section">
            <h2 className="ins-group-title">Basemap</h2>
            <div className="basemap-picker">
              {BASEMAP_OPTIONS.map(({ key, label, thumb }) => (
                <button
                  key={key}
                  type="button"
                  className={`basemap-thumb${(project.layout.basemap || 'light') === key ? ' active' : ''}`}
                  onClick={() => updateLayout({ basemap: key })}
                  aria-label={label} title={label}
                >
                  <div className="basemap-thumb-swatch">
                    {thumb
                      ? <img src={thumb} alt={label} loading="lazy" draggable={false} />
                      : <div className="basemap-thumb-blank" style={{ background: project.layout.blankBg || '#ffffff' }} />
                    }
                  </div>
                  <span className="basemap-thumb-label">{label}</span>
                </button>
              ))}
            </div>
            {project.layout.basemap !== 'blank' && <React.Suspense fallback={null}><WashControls layout={project.layout} updateLayout={updateLayout} /></React.Suspense>}
            {(project.layout.basemap === 'blank') && (
              <div className="control-row inline-2" style={{ marginTop: 8 }}>
                <label htmlFor="f-background-color-4216">Background Color</label>
                <ColorField id="f-background-color-4216" value={project.layout.blankBg || '#ffffff'} onChange={(e) => updateLayout({ blankBg: e.target.value })} brandColors={brandColors} />
              </div>
            )}
          </section>
          <section className="control-section">
            <h2 className="ins-group-title">Brand</h2>
            <div className={`logo-upload-card${project.layout.logo ? ' has-logo' : ''}`}>
              {project.layout.logo ? (
                <>
                  <img className="logo-thumb" src={project.layout.logo} alt="Logo" />
                  <div className="logo-card-info">
                    <span className="logo-card-status">Brand colors applied</span>
                    <div className="logo-card-actions">
                      <button className="btn compact" type="button" onClick={() => logoInputRef.current?.click()}>Replace</button>
                      <button className="secondary-btn compact" type="button" onClick={() => updateLayout({ logo: null, accentColor: null, titleBgColor: null, titleFgColor: null })}>Remove</button>
                    </div>
                  </div>
                </>
              ) : (
                <>
                  <button className="logo-upload-btn" type="button" onClick={() => logoInputRef.current?.click()}>
                    <span className="logo-upload-icon">↑</span> Upload Logo
                  </button>
                  <span className="logo-card-hint">Auto-applies your brand colors</span>
                </>
              )}
            </div>
            {project.layout.logo ? (
              <div className="control-row inline-2">
                <div>
                  <label htmlFor="f-logo-opacity">Logo Opacity</label>
                  <input id="f-logo-opacity" type="range" min="0.1" max="1" step="0.05" value={project.layout.logoOpacity ?? 1} onChange={(e) => updateLayout({ logoOpacity: Number(e.target.value) })} />
                </div>
                <div className="range-value">{Math.round((project.layout.logoOpacity ?? 1) * 100)}%</div>
              </div>
            ) : null}
            <input ref={logoInputRef} type="file" accept="image/*" onChange={handleLogoChange} hidden />
            {/* Brand Kits */}
            <div className="template-manager-block">
              <div className="template-manager-header">
                <span className="template-manager-label">Brand Kits</span>
                {user && (
                  <button className="btn compact secondary" type="button" onClick={() => setShowBrandKitManager(true)}>
                    {cloudTemplates.length > 0 ? 'Manage' : '+ New kit'}
                  </button>
                )}
              </div>
              {!user ? (
                <p className="template-manager-hint">Sign in to save and apply brand kits.</p>
              ) : cloudTemplates.length === 0 ? (
                <p className="template-manager-hint">No brand kits yet — open the studio to create one.</p>
              ) : (
                <div className="bk-side-list">
                  {cloudTemplates.map((tmpl) => (
                    <div key={tmpl.id} className="bk-side-card">
                      <img className="bk-side-swatch" src={renderBrandKitSwatch(tmpl.config || {}, { width: 132, height: 46 })} alt="" />
                      <div className="bk-side-info">
                        <span className="bk-side-name" title={tmpl.name}>
                          {tmpl.name || 'Untitled kit'}
                          {tmpl.is_default && <span className="bk-side-badge">Default</span>}
                        </span>
                        <span className="bk-side-actions">
                          <button className="btn compact" type="button" onClick={() => applyKitToMap(tmpl, 'style')}
                            title="Colours, fonts and logo only. The map's layout, extent, layers and data stay as they are.">Apply style</button>
                          <button className="btn compact secondary" type="button" onClick={() => applyKitToMap(tmpl, 'full')}
                            title="The kit's whole saved layout (template, panel positions and sizes, inset, footer) as well as its style.">Full template</button>
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </section>
          <section className="control-section cs-collapsible">
            <h2 className="control-section-heading">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => toggleSection('advancedStyle')}
                aria-expanded={!collapsedSections.advancedStyle}
                aria-controls="section-advancedStyle"
              >Advanced: template and mode <span aria-hidden="true" className={`section-chevron${collapsedSections.advancedStyle ? '' : ' open'}`}>›</span></button>
            </h2>
            {!collapsedSections.advancedStyle && <div id="section-advancedStyle" className="control-grid">
              <p className="small-note">The pieces a map style sets for you. Change one and the style reads “Custom”.</p>
              <div className="control-row">
                <label htmlFor="f-template-4142">Template</label>
                <select id="f-template-4142"
                  value={project.layout.templateId || 'technical_results_v2'}
                  onChange={(e) => {
                    const tid = e.target.value;
                    const themeMap = {
                      'technical_results_v2': 'investor_clean',
                      'ni_43101_technical': 'ni_43101',
                      'side_panel': 'technical_sharp',
                    };
                    const extra = tid === 'side_panel' ? {
                      sidePanelPositions: {},
                      sidePanelGrid: DEFAULT_SIDE_PANEL_GRID,
                      insetEnabled: true,
                      insetHeightPx: null,
                      legendHeightPx: null,
                      titleHeightPx: 108,
                    } : {};
                    updateLayout({ templateId: tid, themeId: themeMap[tid] || 'investor_clean', stripTitle: '', stripSubtitle: '', technicalReportVersion: undefined, ...extra });
                  }}
                >
                  <option value="technical_results_v2">Standard</option>
                  <option value="ni_43101_technical">NI 43-101</option>
                  <option value="side_panel">Technical</option>
                </select>
              </div>
              {project.layout.templateId === 'side_panel' && Object.keys(project.layout.sidePanelPositions || {}).length > 0 && (
                <div style={{ padding: '4px 0 6px' }}>
                  <button className="secondary-btn" style={{ width: '100%', fontSize: 12 }} onClick={() => updateLayout({ sidePanelPositions: {} })}>
                    Reset Panel Layout
                  </button>
                </div>
              )}
              <div className="control-row">
                <label htmlFor="f-mode-5038">Mode</label>
                <select id="f-mode-5038" value={project.layout.mode} onChange={(e) => applyMode(e.target.value)}>
                  {Object.entries(TEMPLATE_MODES).map(([value, label]) => (
                    <option key={value} value={value}>{label}</option>
                  ))}
                </select>
              </div>
            </div>}
          </section>
          </React.Suspense>
        )}

        {inspectorTab === 'customize' && (
          <>
          <p className="ins-hint">Click the title, legend, a layer or any map element on the map to edit it here.</p>
          <InspectorGroup id="title" title="Title & text" summary={project.layout.title || 'No title'} open={customizeGroup === 'title'} onToggle={() => toggleCustomizeGroup('title')} groupRef={titleGroupRef}>
            <div className="element-visibility-row">
              <label className="toggle-row"><input type="checkbox" checked={project.layout.showTitle !== false} onChange={(e) => updateLayout({ showTitle: e.target.checked })} /><span>Show title</span></label>
              <label className="toggle-row"><input type="checkbox" checked={project.layout.footerEnabled !== false} onChange={(e) => updateLayout({ footerEnabled: e.target.checked })} /><span>Show footer</span></label>
            </div>
            <div className="control-row"><label htmlFor="f-title-4176">Title</label><input id="f-title-4176" value={localTitle} onChange={(e) => {
              const val = e.target.value;
              setLocalTitle(val);
              metaDirtyRef.current.title = true;
              clearTimeout(titleDebounceRef.current);
              titleDebounceRef.current = setTimeout(() => { updateLayout({ title: val }); metaDirtyRef.current.title = false; }, 300);
            }} /></div>
            <div className="control-row"><label htmlFor="f-subtitle-4182">Subtitle</label><input id="f-subtitle-4182" value={localSubtitle} onChange={(e) => {
              const val = e.target.value;
              setLocalSubtitle(val);
              metaDirtyRef.current.subtitle = true;
              clearTimeout(subtitleDebounceRef.current);
              subtitleDebounceRef.current = setTimeout(() => { updateLayout({ subtitle: val }); metaDirtyRef.current.subtitle = false; }, 300);
            }} /></div>
            <div className="control-row slider">
              <label htmlFor="f-title-size-4189">Title Size</label>
              <input id="f-title-size-4189" type="range" min="0.6" max="1.5" step="0.05" value={project.layout.titleFontScale ?? 1} onChange={(e) => updateLayout({ titleFontScale: parseFloat(e.target.value) })} />
              <span className="range-value">{Math.round((project.layout.titleFontScale ?? 1) * 100)}%</span>
            </div>
            <div className="control-row"><label htmlFor="f-footer-disclaimer-5214">Footer / Disclaimer</label><input id="f-footer-disclaimer-5214" value={localFooterText} onChange={(e) => { const val = e.target.value; setLocalFooterText(val); metaDirtyRef.current.footerText = true; clearTimeout(footerTextDebounceRef.current); footerTextDebounceRef.current = setTimeout(() => { updateLayout({ footerText: val }); metaDirtyRef.current.footerText = false; }, 300); }} placeholder="e.g. For internal use only" /></div>
            <div className="control-row inline-2">
              <div><label htmlFor="f-map-date-5216">Map Date</label><input id="f-map-date-5216" value={localMapDate} onChange={(e) => { const val = e.target.value; setLocalMapDate(val); metaDirtyRef.current.mapDate = true; clearTimeout(mapDateDebounceRef.current); mapDateDebounceRef.current = setTimeout(() => { updateLayout({ mapDate: val }); metaDirtyRef.current.mapDate = false; }, 300); }} placeholder="e.g. April 2025" /></div>
              <div><label htmlFor="f-project-5217">Project #</label><input id="f-project-5217" value={localProjectNumber} onChange={(e) => { const val = e.target.value; setLocalProjectNumber(val); metaDirtyRef.current.projectNumber = true; clearTimeout(projectNumberDebounceRef.current); projectNumberDebounceRef.current = setTimeout(() => { updateLayout({ projectNumber: val }); metaDirtyRef.current.projectNumber = false; }, 300); }} placeholder="e.g. P-2024-01" /></div>
            </div>
            <div className="control-row"><label htmlFor="f-scale-note-5219">Scale Note</label><input id="f-scale-note-5219" value={localMapScaleNote} onChange={(e) => { const val = e.target.value; setLocalMapScaleNote(val); metaDirtyRef.current.mapScaleNote = true; clearTimeout(mapScaleNoteDebounceRef.current); mapScaleNoteDebounceRef.current = setTimeout(() => { updateLayout({ mapScaleNote: val }); metaDirtyRef.current.mapScaleNote = false; }, 300); }} placeholder="e.g. 1:50,000" /></div>
            {/* NI 43-101 Title Strip fields */}
            {project.layout.templateId === 'ni_43101_technical' && (
              <details className="sub-details" open>
                <summary>NI 43-101 Title Strip</summary>
                <div className="sub-details-body">
                  <div className="control-row">
                    <label htmlFor="f-figure-title-5137">Figure Title</label>
                    <input id="f-figure-title-5137" type="text" value={project.layout.stripTitle || ''} placeholder="(leave blank to hide)" onChange={(e) => updateLayout({ stripTitle: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-subtitle-property-5141">Subtitle / Property</label>
                    <input id="f-subtitle-property-5141" type="text" value={project.layout.stripSubtitle || ''} placeholder="(optional)" onChange={(e) => updateLayout({ stripSubtitle: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-strip-position-5145">Strip Position</label>
                    <select id="f-strip-position-5145" value={project.layout.titleStripPosition || 'bottom'} onChange={(e) => updateLayout({ titleStripPosition: e.target.value })}>
                      <option value="bottom">Bottom</option>
                      <option value="top">Top</option>
                    </select>
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-scale-override-5152">Scale Override</label>
                    <input id="f-scale-override-5152" type="text" value={project.layout.manualScaleDenom || ''} placeholder="e.g. 25000 (auto if blank)" onChange={(e) => updateLayout({ manualScaleDenom: e.target.value })} />
                  </div>
                  <div className="control-row slider">
                    <label htmlFor="f-text-size-5156">Text Size</label>
                    <input id="f-text-size-5156" type="range" min="0.7" max="1.4" step="0.05" value={project.layout.stripFontScale || 1} onChange={(e) => updateLayout({ stripFontScale: parseFloat(e.target.value) })} style={{ flex: 1 }} />
                    <span className="range-value">{Math.round((project.layout.stripFontScale || 1) * 100)}%</span>
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-qualified-person-5161">Qualified Person</label>
                    <input id="f-qualified-person-5161" type="text" value={project.layout.qpName || ''} placeholder="Name, P.Geo." onChange={(e) => updateLayout({ qpName: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-qp-credentials-5165">QP Credentials</label>
                    <input id="f-qp-credentials-5165" type="text" value={project.layout.qpCredentials || ''} placeholder="P.Geo., M.Sc." onChange={(e) => updateLayout({ qpCredentials: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-company-5169">Company</label>
                    <input id="f-company-5169" type="text" value={project.layout.companyName || ''} placeholder="Company Name" onChange={(e) => updateLayout({ companyName: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-figure-no-5173">Figure No.</label>
                    <input id="f-figure-no-5173" type="text" value={project.layout.figureNumber || ''} placeholder="Fig. 3-2" onChange={(e) => updateLayout({ figureNumber: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-revision-5177">Revision</label>
                    <input id="f-revision-5177" type="text" value={project.layout.figureRevision || ''} placeholder="Rev. A" onChange={(e) => updateLayout({ figureRevision: e.target.value })} />
                  </div>
                  <div className="control-row">
                    <label htmlFor="f-projection-5181">Projection</label>
                    <input id="f-projection-5181"
                      type="text"
                      value={project.layout.projectionName || ''}
                      placeholder="e.g. NAD83 / UTM Zone 10N"
                      onChange={(e) => updateLayout({ projectionName: e.target.value })}
                    />
                  </div>
                </div>
              </details>
            )}
          </InspectorGroup>
          <InspectorGroup
            id="colors"
            title="Colors"
            summary={(
              <span className="ins-acc-swatches">
                {[project.layout.titleBgColor || themeTokens.titleFill, project.layout.titleFgColor || themeTokens.titleText, project.layout.panelBgColor || themeTokens.panelFill, project.layout.accentColor || themeTokens.titleAccent]
                  .filter(Boolean).map((c, i) => <i key={i} style={{ background: c }} />)}
              </span>
            )}
            open={customizeGroup === 'colors'}
            onToggle={() => toggleCustomizeGroup('colors')}
          >
            <div className="color-overrides-grid">
              <div className="color-override-cell">
                <label htmlFor="f-title-bg-5055">Title bg</label>
                <ColorField id="f-title-bg-5055"
                  value={project.layout.titleBgColor || themeTokens.titleFill?.replace(/rgba?\([^)]+\)/i, '') || '#0c1a35'}
                  onChange={(e) => updateLayout({ titleBgColor: e.target.value })}
                  title="Title block background"
                  brandColors={brandColors}
                  onReset={project.layout.titleBgColor ? () => updateLayout({ titleBgColor: null }) : undefined}
                />
              </div>
              <div className="color-override-cell">
                <label htmlFor="f-title-text-5065">Title text</label>
                <ColorField id="f-title-text-5065"
                  value={project.layout.titleFgColor || themeTokens.titleText || '#ffffff'}
                  onChange={(e) => updateLayout({ titleFgColor: e.target.value })}
                  title="Title text color"
                  brandColors={brandColors}
                  onReset={project.layout.titleFgColor ? () => updateLayout({ titleFgColor: null }) : undefined}
                />
              </div>
              <div className="color-override-cell">
                <label htmlFor="f-panel-bg-5075">Panel bg</label>
                <ColorField id="f-panel-bg-5075"
                  value={project.layout.panelBgColor || '#ffffff'}
                  onChange={(e) => updateLayout({ panelBgColor: e.target.value })}
                  title="Overlay panel background"
                  brandColors={brandColors}
                  onReset={project.layout.panelBgColor ? () => updateLayout({ panelBgColor: null }) : undefined}
                />
              </div>
              <div className="color-override-cell">
                <label htmlFor="f-panel-text-5085">Panel text</label>
                <ColorField id="f-panel-text-5085"
                  value={project.layout.panelFgColor || themeTokens.bodyText || '#1e293b'}
                  onChange={(e) => updateLayout({ panelFgColor: e.target.value })}
                  title="Panel text color"
                  brandColors={brandColors}
                  onReset={project.layout.panelFgColor ? () => updateLayout({ panelFgColor: null }) : undefined}
                />
              </div>
              <div className="color-override-cell">
                <label htmlFor="f-accent-5095">Accent</label>
                <ColorField id="f-accent-5095"
                  value={project.layout.accentColor || themeTokens.titleAccent || '#2563eb'}
                  onChange={(e) => updateLayout({ accentColor: e.target.value })}
                  title="Accent color (stripe, callout borders)"
                  brandColors={brandColors}
                  onReset={project.layout.accentColor ? () => updateLayout({ accentColor: null }) : undefined}
                />
              </div>
              {(project.layout.titleBgColor || project.layout.titleFgColor || project.layout.panelBgColor || project.layout.panelFgColor || project.layout.accentColor) && (
                <div className="color-override-cell">
                  <span className="control-label" aria-hidden="true">&nbsp;</span>
                  <button className="swatch-reset-all" type="button" onClick={() => updateLayout({ titleBgColor: null, titleFgColor: null, panelBgColor: null, panelFgColor: null, accentColor: null })}>Reset all</button>
                </div>
              )}
            </div>
            <div className="control-row inline-2" style={{ marginTop: 10 }}>
              <div>
                <label htmlFor="f-panel-corners-4254">Panel Corners</label>
                <input id="f-panel-corners-4254" type="range" min="0" max="24" step="1"
                  value={project.layout.cornerRadius ?? themeTokens.panelRadius ?? 10}
                  onChange={(e) => updateLayout({ cornerRadius: Number(e.target.value) })} />
              </div>
              <div className="range-value" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 2 }}>
                <span>{project.layout.cornerRadius ?? themeTokens.panelRadius ?? 10}px</span>
                {project.layout.cornerRadius != null && (
                  <button type="button" style={{ fontSize: 10, padding: '1px 5px', background: 'none', border: '1px solid #cbd5e1', borderRadius: 4, cursor: 'pointer', color: '#64748b' }}
                    onClick={() => updateLayout({ cornerRadius: null })} aria-label="Reset to theme default" title="Reset to theme default">↺</button>
                )}
              </div>
            </div>
          </InspectorGroup>
          <InspectorGroup id="fonts" title="Fonts" summary="Title, legend, labels, callouts" open={customizeGroup === 'fonts'} onToggle={() => toggleCustomizeGroup('fonts')}>
            <div className="control-row inline-2">
              <div><label htmlFor="f-title-5121">Title</label><FontSelect id="f-title-5121" value={project.layout.fonts?.title} brandFonts={brandFonts} onChange={(e) => updateLayout({ fonts: { title: e.target.value } })} /></div>
              <div><label htmlFor="f-legend-5122">Legend</label><FontSelect id="f-legend-5122" value={project.layout.fonts?.legend} brandFonts={brandFonts} onChange={(e) => updateLayout({ fonts: { legend: e.target.value } })} /></div>
            </div>
            <div className="control-row inline-2">
              <div><label htmlFor="f-labels-5125">Labels</label><FontSelect id="f-labels-5125" value={project.layout.fonts?.label} brandFonts={brandFonts} onChange={(e) => updateLayout({ fonts: { label: e.target.value } })} /></div>
              <div><label htmlFor="f-callouts-5126">Callouts</label><FontSelect id="f-callouts-5126" value={project.layout.fonts?.callout} brandFonts={brandFonts} onChange={(e) => updateLayout({ fonts: { callout: e.target.value } })} /></div>
            </div>
          </InspectorGroup>
          <InspectorGroup
            id="legend"
            title="Legend"
            summary={project.layout.showLegend === false ? 'Hidden' : `${derivedLegendItems.length} item${derivedLegendItems.length === 1 ? '' : 's'}`}
            open={customizeGroup === 'legend'}
            onToggle={() => toggleCustomizeGroup('legend')}
            groupRef={legendGroupRef}
          >
            <div className="element-visibility-row">
              <label className="toggle-row"><input type="checkbox" checked={project.layout.showLegend !== false} onChange={(e) => updateLayout({ showLegend: e.target.checked })} /><span>Show legend</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!project.layout.legendTransparent} onChange={(e) => updateLayout({ legendTransparent: !e.target.checked })} /><span>Legend box</span></label>
            </div>
            <div className="control-row"><label htmlFor="f-legend-title-5208">Legend Title</label><input id="f-legend-title-5208" value={localLegendTitle} onChange={(e) => { const val = e.target.value; setLocalLegendTitle(val); metaDirtyRef.current.legendTitle = true; clearTimeout(legendTitleDebounceRef.current); legendTitleDebounceRef.current = setTimeout(() => { updateLayout({ legendTitle: val }); metaDirtyRef.current.legendTitle = false; }, 300); }} placeholder="Legend" /></div>
            <div className="control-row slider">
              <label htmlFor="f-text-size-5210">Text Size</label>
              <input id="f-text-size-5210" type="range" min="0.6" max="1.5" step="0.05" value={project.layout.legendFontScale ?? 1} onChange={(e) => updateLayout({ legendFontScale: parseFloat(e.target.value) })} style={{ flex: 1 }} />
              <span className="range-value">{Math.round((project.layout.legendFontScale ?? 1) * 100)}%</span>
            </div>
            <React.Suspense fallback={null}>
              <LegendEditor
                derivedItems={derivedLegendItems}
                layout={project.layout}
                updateLayout={updateLayout}
              />
            </React.Suspense>
          </InspectorGroup>
          <InspectorGroup id="elements" title="Map elements" summary="North arrow, scale bar, inset, logo" open={customizeGroup === 'elements'} onToggle={() => toggleCustomizeGroup('elements')} groupRef={elementsGroupRef}>
            <div className="element-visibility-row">
              <label className="toggle-row"><input type="checkbox" checked={project.layout.showNorthArrow !== false} onChange={(e) => updateLayout({ showNorthArrow: e.target.checked })} /><span>North Arrow</span></label>
              <label className="toggle-row"><input type="checkbox" checked={project.layout.showScaleBar !== false} onChange={(e) => updateLayout({ showScaleBar: e.target.checked })} /><span>Scale Bar</span></label>
              <label className="toggle-row"><input type="checkbox" checked={project.layout.insetEnabled !== false} onChange={(e) => updateLayout({ insetEnabled: e.target.checked })} /><span>Inset Map</span></label>
            </div>
            {project.layout.showNorthArrow !== false && (
              <div className="control-row" style={{ marginTop: 10 }}>
                <span className="control-label">Compass Style</span>
                <div role="group" aria-label="Compass Style" className="north-arrow-style-picker">
                  {NORTH_ARROW_STYLES.map(({ key, label }) => (
                    <button key={key} type="button"
                      className={`north-arrow-style-btn${(project.layout.northArrowStyle || 'classic') === key ? ' active' : ''}`}
                      onClick={() => updateLayout({ northArrowStyle: key })}
                      aria-label={label} title={label}>
                      <NorthArrow scale={52} style={key} />
                      <span>{label}</span>
                    </button>
                  ))}
                </div>
                <label className="toggle-row" style={{ marginTop: 6 }}>
                  <input type="checkbox" checked={!project.layout.northArrowTransparent} onChange={(e) => updateLayout({ northArrowTransparent: !e.target.checked })} />
                  <span>Show panel box</span>
                </label>
              </div>
            )}
            <div className="element-visibility-row">
              <label className="toggle-row"><input type="checkbox" checked={!project.layout.titleTransparent} onChange={(e) => updateLayout({ titleTransparent: !e.target.checked })} /><span>Title box</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!project.layout.logoTransparent} onChange={(e) => updateLayout({ logoTransparent: !e.target.checked })} /><span>Logo box</span></label>
              <label className="toggle-row"><input type="checkbox" checked={!project.layout.scaleBarTransparent} onChange={(e) => updateLayout({ scaleBarTransparent: !e.target.checked })} /><span>Scale bar box</span></label>
            </div>
            <h3 className="ins-sub-title">Inset</h3>
            <div className="button-row three">
              <button className="btn" type="button" onClick={() => insetInputRef.current?.click()}>Upload Inset</button>
            </div>
            {project.layout.insetImage ? (
              <div className="inset-status-card">
                <div className="inset-preview"><img src={project.layout.insetImage} alt="Inset preview" /></div>
                <button className="secondary-btn" type="button" onClick={() => updateLayout({ insetImage: null, insetEnabled: true })}>Remove Inset Image</button>
              </div>
            ) : null}
            {project.layout.autoInsetRegion && !project.layout.insetImage && project.layout.insetEnabled !== false && (
              <div className="inset-detected-badge">Detected: {project.layout.autoInsetRegion.name}</div>
            )}
            {!project.layout.insetImage && (
              <div className="control-row">
                <label htmlFor="f-inset-mode">Inset Style</label>
                {/* Two choices, because there were only ever two ANSWERS. The
                    old list offered province / country / regional / secondary
                    zoom, which all render the same generic backdrop at slightly
                    different zoom factors — indistinguishable in the panel, so
                    the extra entries read as broken rather than as options.
                    Standard keeps whichever of those a saved project already
                    has; only an explicit change collapses it. A map tile
                    locator (from the MCP connector) shows as its own entry so
                    Satellite can still be chosen over it. */}
                <select id="f-inset-mode"
                  value={insetStyle(project.layout)}
                  onChange={(e) => updateLayout(insetStylePatch(e.target.value))}>
                  <option value="standard">Standard</option>
                  <option value="satellite_locator">Satellite</option>
                  {insetStyle(project.layout) === 'tiles' && (
                    <option value="tiles">Map tiles ({basemapConfig(project.layout.insetBasemap).label})</option>
                  )}
                </select>
              </div>
            )}
            <div className="control-row inline-2">
              <div><label htmlFor="f-inset-title-5314">Inset Title</label><input id="f-inset-title-5314" value={project.layout.insetTitle ?? 'Project Locator'} onChange={(e) => updateLayout({ insetTitle: e.target.value })} placeholder="Project Locator" /></div>
              <div><label htmlFor="f-inset-label-5315">Inset Label</label><input id="f-inset-label-5315" value={project.layout.insetLabel ?? ''} onChange={(e) => updateLayout({ insetLabel: e.target.value })} placeholder={project.layout.autoInsetRegion?.name || 'Province / State'} /></div>
            </div>
            {project.layout.autoInsetRegion && !project.layout.insetImage && (
              <div className="control-row inline-2" style={{ flexWrap: 'wrap', gap: 8 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label htmlFor="f-region-5320" style={{ marginBottom: 0 }}>Region</label>
                  <ColorField id="f-region-5320" value={project.layout.insetRegionFill || '#dce8f5'} onChange={(e) => updateLayout({ insetRegionFill: e.target.value })} title="Region fill" brandColors={brandColors} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label htmlFor="f-background-5324" style={{ marginBottom: 0 }}>Background</label>
                  <ColorField id="f-background-5324" value={project.layout.insetBgFill || '#f0f4f8'} onChange={(e) => updateLayout({ insetBgFill: e.target.value })} title="Background" brandColors={brandColors} />
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <label htmlFor="f-marker-5328" style={{ marginBottom: 0 }}>Marker</label>
                  <ColorField id="f-marker-5328" value={project.layout.insetMarkerColor || '#2563eb'} onChange={(e) => updateLayout({ insetMarkerColor: e.target.value })} title="Marker color" brandColors={brandColors} />
                </div>
              </div>
            )}
            <input ref={insetInputRef} type="file" accept="image/*" onChange={handleInsetImageChange} hidden />
            {/* Coordinate frame and datum: the UTM tick frame any template
                can wear (NI 43-101 always does), and the projection line
                under the scale bar that says what the ticks are in. */}
            <details className="sub-details">
              <summary>Coordinate Frame &amp; Datum</summary>
              <div className="sub-details-body">
                <label className="toggle-row">
                  <input
                    type="checkbox"
                    checked={project.layout.templateId === 'ni_43101_technical' || !!project.layout.showCoordinateFrame}
                    disabled={project.layout.templateId === 'ni_43101_technical'}
                    onChange={(e) => updateLayout({ showCoordinateFrame: e.target.checked })}
                  />
                  <span>UTM coordinate frame (ticks and labels on every edge)</span>
                </label>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!project.layout.showProjectionLabel} onChange={(e) => updateLayout({ showProjectionLabel: e.target.checked })} />
                  <span>Projection under the scale bar</span>
                </label>
                <div className="control-row" style={{ marginTop: 6 }}>
                  <label htmlFor="f-projection-frame">Projection / Datum</label>
                  <input
                    id="f-projection-frame"
                    type="text"
                    value={project.layout.projectionName || ''}
                    placeholder={projectionLabel({}, leafletMapRef.current)}
                    onChange={(e) => updateLayout({ projectionName: e.target.value })}
                  />
                </div>
                <div className="small-note">Leave blank to derive the UTM zone from the map centre. Write the datum you work in, e.g. NAD83 / UTM Zone 7N.</div>
              </div>
            </details>
            <div className="button-row">
              <button
                type="button"
                className="secondary-btn"
                style={{ width: '100%', marginTop: 6, fontSize: 12 }}
                onClick={() => updateLayout({ cornerLayout: null, titleCorner: 'tl', logoCorner: 'tl', insetCorner: 'tr', northArrowCorner: 'br', scaleBarCorner: 'bl', legendCorner: 'bl' })}
                title="Move all elements back to their default corner positions"
              >
                Reset Element Positions
              </button>
              <button type="button" className="secondary-btn" style={{ width: '100%', marginTop: 6, fontSize: 12 }} onClick={improveMap} title="Reset spacing, margins and inset size to the template's defaults">Tidy layout</button>
            </div>
          </InspectorGroup>
          <InspectorGroup id="layers" title="Layers" summary={`${project.layers.length} layer${project.layers.length === 1 ? '' : 's'}`} open={customizeGroup === 'layers'} onToggle={() => toggleCustomizeGroup('layers')} groupRef={layersSectionRef}>
            <LayerList layers={project.layers} selectedLayerId={selectedLayerId} onSelect={setSelectedLayerId} onToggleVisible={toggleLayerVisible} onRemove={removeLayer} />
            {selectedLayer && (selectedLayer.type === 'raster' || selectedLayer.type === 'tiles') ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="control-row">
                  <label htmlFor="f-display-label-raster">Display Label</label>
                  <input id="f-display-label-raster" value={selectedLayer.displayName || ''} onChange={(e) => updateLayer(selectedLayer.id, { displayName: e.target.value })} />
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-raster-layer-opacity">Opacity</label>
                    <input id="f-raster-layer-opacity" type="range" min="0.1" max="1" step="0.05"
                      value={(selectedLayer.type === 'raster' ? selectedLayer.raster?.opacity : selectedLayer.tiles?.opacity) ?? 0.85}
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        updateLayer(selectedLayer.id, selectedLayer.type === 'raster'
                          ? { raster: { ...selectedLayer.raster, opacity: v } }
                          : { tiles: { ...selectedLayer.tiles, opacity: v } });
                      }} />
                  </div>
                  <div className="range-value">{Math.round((((selectedLayer.type === 'raster' ? selectedLayer.raster?.opacity : selectedLayer.tiles?.opacity) ?? 0.85)) * 100)}%</div>
                </div>
                <div className="button-row two">
                  <button className="secondary-btn" type="button" onClick={() => moveLayer(selectedLayer.id, 'down')}>Move Down</button>
                  <button className="secondary-btn" type="button" onClick={() => moveLayer(selectedLayer.id, 'up')}>Move Up</button>
                </div>
                {selectedLayer.type === 'raster' ? (
                  <>
                    <div className="small-note">
                      Edges: {selectedLayer.raster?.bounds?.north?.toFixed(5)}N · {selectedLayer.raster?.bounds?.south?.toFixed(5)}S · {selectedLayer.raster?.bounds?.west?.toFixed(5)}W · {selectedLayer.raster?.bounds?.east?.toFixed(5)}E
                    </div>
                    {!selectedLayer.raster?.corners && <button className="secondary-btn" type="button" onClick={() => setRasterPlacement({
                      image: { name: selectedLayer.sourceName || selectedLayer.name, dataUri: selectedLayer.raster?.dataUri, width: selectedLayer.raster?.width, height: selectedLayer.raster?.height, sourceWidth: selectedLayer.raster?.width, sourceHeight: selectedLayer.raster?.height },
                      initialBounds: selectedLayer.raster?.bounds || null,
                      initialCrs: 'latlng',
                      layerId: selectedLayer.id,
                    })}>Re-place image…</button>}
                    <p className="small-note">Drawn above the basemap and below every data layer. Exports include it at the same place and opacity.</p>
                  </>
                ) : (
                  <p className="small-note" style={{ wordBreak: 'break-all' }}>{selectedLayer.tiles?.kind === 'wms' ? 'WMS' : 'Tiles'}: {selectedLayer.tiles?.url}{selectedLayer.tiles?.wms?.layers ? ` (${selectedLayer.tiles.wms.layers})` : ''}</p>
                )}
              </div>
            ) : selectedLayer ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="control-row">
                  <label htmlFor="f-display-label-4286">Display Label</label>
                  <input id="f-display-label-4286" value={selectedLayer.displayName || selectedLayer.legend?.label || ''} onChange={(e) => setDisplayLabel(selectedLayer.id, e.target.value)} />
                </div>
                <div className="control-row">
                  <label htmlFor="f-layer-role-4290">Layer Role</label>
                  <select id="f-layer-role-4290" value={selectedLayer.role} onChange={(e) => changeLayerRole(selectedLayer.id, e.target.value)}>
                    {Object.entries(ROLE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                </div>
                <div className="button-row three">
                  <button className="secondary-btn" type="button" onClick={() => moveLayer(selectedLayer.id, 'down')}>Move Down</button>
                  <button className={`secondary-btn ${project.layout.primaryLayerId === selectedLayer.id ? 'active-toggle' : ''}`} type="button" onClick={() => setFramingLayer(selectedLayer.id)}>
                    {project.layout.primaryLayerId === selectedLayer.id ? 'Framing Layer' : 'Use for Framing'}
                  </button>
                  <button className="secondary-btn" type="button" onClick={() => moveLayer(selectedLayer.id, 'up')}>Move Up</button>
                </div>
                {selectedLayer.geojson?.features?.length ? (
                  <button className="link-btn" type="button" style={{ justifySelf: 'start' }} onClick={() => fitMapToLayer(leafletMapRef.current, selectedLayer)}>Zoom to layer</button>
                ) : null}
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="layer-outline-color">{isPointStyledLayer(selectedLayer) ? 'Point Border' : 'Outline Color'}</label>
                    <ColorField id="layer-outline-color" value={selectedLayer.style?.stroke || selectedLayer.style?.markerColor || '#2563eb'} onChange={(e) => { const id = selectedLayer.id, val = e.target.value; clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { stroke: val, markerColor: val } }), 50); }} brandColors={brandColors} />
                  </div>
                  <div>
                    <label htmlFor="layer-fill-color">{isPointStyledLayer(selectedLayer) ? 'Point Fill' : 'Fill Color'}</label>
                    <ColorField id="layer-fill-color" value={selectedLayer.style?.fill || selectedLayer.style?.markerFill || '#93c5fd'} onChange={(e) => { const id = selectedLayer.id, val = e.target.value; clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { fill: val, markerFill: val } }), 50); }} brandColors={brandColors} />
                  </div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-layer-opacity-4378">Layer Opacity</label>
                    <input id="f-layer-opacity-4378" type="range" min="0" max="1" step="0.05" value={selectedLayer.style?.layerOpacity ?? 1} onChange={(e) => { const id = selectedLayer.id, val = Number(e.target.value); clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { layerOpacity: val } }), 50); }} />
                  </div>
                  <div className="range-value">{Math.round((selectedLayer.style?.layerOpacity ?? 1) * 100)}%</div>
                </div>
                {isPointStyledLayer(selectedLayer) ? (
                  <>
                    {(() => {
                      // Size = symbol diameter in px at 1x (utils/pointSymbol.js).
                      // Precedence: a point's own size > its class size > this.
                      const base = Number(selectedLayer.style?.markerSize) || DEFAULT_POINT_SIZE;
                      const setBase = (v) => { const n = clampPointSize(v); if (n != null) updateLayer(selectedLayer.id, { style: { markerSize: n } }); };
                      const cls = selectedLayer.classification;
                      const classSized = hasClassSizes(cls) ? cls.classes.filter((c) => Number.isFinite(c.size)).length : 0;
                      const pointSized = sizedFeatureCount(selectedLayer);
                      return (
                        <>
                          <div className="control-row inline-2">
                            <div>
                              <label htmlFor="f-point-size-4316">{classSized || pointSized ? 'Base Point Size' : 'Point Size'}</label>
                              <input id="f-point-size-4316" type="range" min="1" max="40" step="0.5" value={Math.min(40, base)} onChange={(e) => setBase(e.target.value)} />
                            </div>
                            <input className="size-number" type="number" min="1" max="64" step="0.5" value={base} aria-label="Point size in px" onChange={(e) => setBase(e.target.value)} />
                          </div>
                          {(classSized > 0 || pointSized > 0) && (
                            <p className="small-note size-override-note" role="note">
                              {classSized > 0 && `${classSized} of ${cls.classes.length} classes set their own size`}
                              {classSized > 0 && pointSized > 0 && ' and '}
                              {pointSized > 0 && `${pointSized} point${pointSized === 1 ? '' : 's'} ${pointSized === 1 ? 'has its' : 'have their'} own size`}
                              {' — this base size applies only to points without one. '}
                              {classSized > 0 && <button type="button" className="link-btn" onClick={() => updateLayer(selectedLayer.id, { classification: withoutClassSizes(cls) })}>Reset classes to layer size</button>}
                              {classSized > 0 && pointSized > 0 && ' · '}
                              {pointSized > 0 && <button type="button" className="link-btn" onClick={() => updateLayer(selectedLayer.id, { featureOverrides: withoutFeatureSizes(selectedLayer.featureOverrides) })}>Reset points to layer size</button>}
                            </p>
                          )}
                          <div className="control-row inline-2 scale-all-row">
                            <span className="control-label">Scale all points</span>
                            <div className="button-row">
                              {[[0.8, '−20%'], [1.25, '+25%']].map(([k, label]) => (
                                <button key={label} type="button" className="secondary-btn" title="Scale the layer, class and individual point sizes together, keeping their differences"
                                  onClick={() => updateLayer(selectedLayer.id, scalePointSizes(selectedLayer, k, { base: DEFAULT_POINT_SIZE }))}>{label}</button>
                              ))}
                            </div>
                          </div>
                        </>
                      );
                    })()}
                    <div className="control-row">
                      <span className="control-label">Marker Shape</span>
                      <div role="group" aria-label="Marker Shape" className="marker-shape-picker-visual">
                        {[
                          ['circle', 'Circle'], ['square', 'Square'], ['triangle', 'Tri ▲'], ['triangle_down', 'Tri ▼'],
                          ['diamond', 'Diamond'], ['cross', 'Cross'], ['star', 'Star'], ['hexagon', 'Hexagon'],
                          ['pin', 'Pin'], ['drillhole', 'DH Pin'],
                        ].map(([val, label]) => {
                          const color = selectedLayer.style?.markerColor || '#2563eb';
                          const isActive = (selectedLayer.style?.markerShape || 'circle') === val;
                          return (
                            <button key={val} type="button" className={`shape-visual-btn${isActive ? ' active' : ''}`}
                              onClick={() => updateLayer(selectedLayer.id, { style: { markerShape: val } })} aria-label={label} title={label}>
                              <img src={markerSvgUrl(val, isActive ? '#ffffff' : color, 18)} alt={label} width="18" height="18" />
                            </button>
                          );
                        })}
                      </div>
                    </div>
                    <div className="control-row">
                      <span className="control-label">Custom Icon</span>
                      <div role="group" aria-label="Custom Icon" style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                        {selectedLayer.style?.customMarkerDataUri && (
                          <img src={selectedLayer.style.customMarkerDataUri} alt="custom icon" style={{ width: 24, height: 24, objectFit: 'contain', border: '1px solid #d4deea', borderRadius: 4 }} />
                        )}
                        <button type="button" className="secondary-btn" style={{ flex: 1 }}
                          onClick={() => {
                            const input = document.createElement('input');
                            input.type = 'file'; input.accept = 'image/png,image/svg+xml,image/jpeg,image/gif';
                            input.onchange = (e) => {
                              const file = e.target.files?.[0]; if (!file) return;
                              const reader = new FileReader();
                              reader.onload = (ev) => updateLayer(selectedLayer.id, { style: { customMarkerDataUri: ev.target.result } });
                              reader.readAsDataURL(file);
                            };
                            input.click();
                          }}>
                          {selectedLayer.style?.customMarkerDataUri ? 'Change Icon' : 'Upload Icon'}
                        </button>
                        {selectedLayer.style?.customMarkerDataUri && (
                          <button type="button" className="secondary-btn" aria-label="Remove custom icon" style={{ flexShrink: 0 }}
                            onClick={() => updateLayer(selectedLayer.id, { style: { customMarkerDataUri: null } })}>✕</button>
                        )}
                      </div>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-fill-opacity-4371">Fill Opacity</label>
                        <input id="f-fill-opacity-4371" type="range" min="0" max="1" step="0.05" value={selectedLayer.style?.fillOpacity ?? 0.22} onChange={(e) => { const id = selectedLayer.id, val = Number(e.target.value); clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { fillOpacity: val } }), 50); }} />
                      </div>
                      <div className="range-value">{Math.round((selectedLayer.style?.fillOpacity ?? 0.22) * 100)}%</div>
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-outline-width-4379">Outline Width</label>
                        <input id="f-outline-width-4379" type="range" min="0.5" max="6" step="0.5" value={selectedLayer.style?.strokeWidth ?? 2} onChange={(e) => { const id = selectedLayer.id, val = Number(e.target.value); clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { strokeWidth: val } }), 50); }} />
                      </div>
                      <div className="range-value">{selectedLayer.style?.strokeWidth ?? 2}px</div>
                    </div>
                    <label className="toggle-row" style={{ marginTop: 4 }}>
                      <input type="checkbox" checked={!!selectedLayer.style?.dashArray}
                        onChange={(e) => updateLayer(selectedLayer.id, { style: { dashArray: e.target.checked ? '8 5' : '' } })} />
                      <span>Dashed outline</span>
                    </label>
                    <label className="toggle-row" style={{ marginTop: 4 }}>
                      <input type="checkbox" checked={!!selectedLayer.style?.dissolve}
                        onChange={(e) => updateLayer(selectedLayer.id, { style: { dissolve: e.target.checked } })} />
                      <span>Dissolve inner borders</span>
                    </label>
                    {(() => {
                      const trimming = trimLayerId === selectedLayer.id;
                      const listing = trimListLayerId === selectedLayer.id;
                      // Collars, not geometry: a trace goes with its collar and is not a row.
                      const removed = layerFeatures(selectedLayer).filter((f) => !isTrace(f) && isFeatureHidden(selectedLayer, f)).length;
                      const total = layerFeatures(selectedLayer).filter((f) => !isTrace(f)).length;
                      return (
                        <div className="trim-panel">
                          <div className="control-row">
                            <span className="control-label">Remove individual shapes</span>
                          </div>
                          <div className="trim-actions" role="group" aria-label="Remove individual shapes">
                            <button
                              type="button"
                              className={`secondary-btn trim-toggle${trimming ? ' active' : ''}`}
                              aria-pressed={trimming}
                              onClick={() => { setTrimLayerId(trimming ? null : selectedLayer.id); if (!trimming) { setFeatureStyleLayerId(null); setStyledFeatureKey(null); } }}
                            >
                              {trimming ? 'Done removing' : 'Select on map'}
                            </button>
                            <button
                              type="button"
                              className="secondary-btn trim-toggle"
                              aria-expanded={listing}
                              onClick={() => setTrimListLayerId(listing ? null : selectedLayer.id)}
                            >
                              {listing ? 'Hide list' : `List (${total})`}
                            </button>
                          </div>
                          {trimming && (
                            <p className="trim-hint">
                              Click a shape to remove it, or drag a box to remove a whole
                              group. A shape is caught when its centre is inside the box.
                            </p>
                          )}
                          {removed > 0 && (
                            <div className="trim-status">
                              <span>
                                {removed} of {total} removed — not shown on the map, in the
                                legend or in exports.
                              </span>
                              <button
                                type="button"
                                className="link-btn"
                                onClick={() => restoreHiddenFeatures(selectedLayer.id)}
                              >
                                Restore all
                              </button>
                            </div>
                          )}
                          {listing && (
                            <FeatureTrimList
                              layer={selectedLayer}
                              onSetHidden={(features, hidden) => {
                                const n = setFeaturesHidden(selectedLayer.id, features, hidden);
                                if (n) {
                                  trackEvent(hidden ? 'features_removed' : 'features_restored',
                                    { count: n, method: 'list', role: selectedLayer.role });
                                }
                              }}
                            />
                          )}
                        </div>
                      );
                    })()}
                    {(() => {
                      const styling = featureStyleLayerId === selectedLayer.id;
                      const styledCount = styledFeatureCount(selectedLayer);
                      const feature = styling && styledFeatureKey
                        ? layerFeatures(selectedLayer).find((f) => featureKey(f) === styledFeatureKey)
                        : null;
                      const override = feature ? (selectedLayer.featureOverrides?.[styledFeatureKey] || {}) : {};
                      const base = selectedLayer.style || {};
                      const set = (patch) => setFeatureOverride(selectedLayer.id, styledFeatureKey, patch);
                      return (
                        <div className="trim-panel">
                          <div className="control-row">
                            <span className="control-label">Style individual shapes</span>
                          </div>
                          <div className="trim-actions" role="group" aria-label="Style individual shapes">
                            <button
                              type="button"
                              className={`secondary-btn trim-toggle${styling ? ' active' : ''}`}
                              aria-pressed={styling}
                              onClick={() => { setFeatureStyleLayerId(styling ? null : selectedLayer.id); setStyledFeatureKey(null); if (!styling) setTrimLayerId(null); }}
                            >
                              {styling ? 'Done styling' : 'Select on map'}
                            </button>
                            {styledCount > 0 && (
                              <button type="button" className="link-btn" onClick={() => resetAllFeatureStyles(selectedLayer.id)}>
                                Reset {styledCount} styled
                              </button>
                            )}
                          </div>
                          {styling && !feature && (
                            <p className="trim-hint">
                              Click a shape on the map to give it its own outline and fill —
                              a bold priority target beside thinner ones, for example.
                            </p>
                          )}
                          {feature && (
                            <div className="control-grid" style={{ marginTop: 6 }}>
                              <div className="small-note">{featureLabel(feature).title}</div>
                              <div className="control-row inline-2">
                                <div>
                                  <label htmlFor="shape-stroke">Outline</label>
                                  <ColorField id="shape-stroke" value={override.stroke ?? base.stroke ?? '#2563eb'} onChange={(e) => set({ stroke: e.target.value })} brandColors={brandColors} />
                                </div>
                                <div>
                                  <label htmlFor="shape-fill">Fill</label>
                                  <ColorField id="shape-fill" value={override.fill ?? base.fill ?? '#93c5fd'} onChange={(e) => set({ fill: e.target.value })} brandColors={brandColors} />
                                </div>
                              </div>
                              <div className="control-row inline-2">
                                <div>
                                  <label htmlFor="f-shape-width">Outline Width</label>
                                  <input id="f-shape-width" type="range" min="0.5" max="6" step="0.5" value={override.strokeWidth ?? base.strokeWidth ?? 2} onChange={(e) => set({ strokeWidth: Number(e.target.value) })} />
                                </div>
                                <div className="range-value">{override.strokeWidth ?? base.strokeWidth ?? 2}px</div>
                              </div>
                              <div className="control-row inline-2">
                                <div>
                                  <label htmlFor="f-shape-fill-opacity">Fill Opacity</label>
                                  <input id="f-shape-fill-opacity" type="range" min="0" max="1" step="0.05" value={override.fillOpacity ?? base.fillOpacity ?? 0.22} onChange={(e) => set({ fillOpacity: Number(e.target.value) })} />
                                </div>
                                <div className="range-value">{Math.round((override.fillOpacity ?? base.fillOpacity ?? 0.22) * 100)}%</div>
                              </div>
                              <label className="toggle-row">
                                <input type="checkbox" checked={!!(override.dashArray ?? base.dashArray)}
                                  onChange={(e) => set({ dashArray: e.target.checked ? '8 5' : '' })} />
                                <span>Dashed outline</span>
                              </label>
                              <button type="button" className="link-btn" style={{ textAlign: 'left' }} onClick={() => resetFeatureStyle(selectedLayer.id, styledFeatureKey)}>
                                Reset this shape
                              </button>
                            </div>
                          )}
                        </div>
                      );
                    })()}
                    <div className="control-row">
                      <span className="control-label">Fill Pattern</span>
                      <div role="group" aria-label="Fill Pattern" className="fill-pattern-picker">
                        {[['none', 'Solid'], ['hatch', 'Hatch'], ['cross', 'Cross'], ['dots', 'Dots']].map(([val, title]) => (
                          <button
                            key={val}
                            type="button"
                            title={title}
                            className={`pattern-btn${(selectedLayer.style?.fillPattern || 'none') === val ? ' active' : ''}`}
                            onClick={() => updateLayer(selectedLayer.id, { style: { fillPattern: val === 'none' ? undefined : val } })}
                          >
                            {val === 'none' && <svg width="24" height="18"><rect x="1" y="1" width="22" height="16" rx="2" fill="rgba(100,116,139,0.3)" /></svg>}
                            {val === 'hatch' && <svg width="24" height="18"><rect x="1" y="1" width="22" height="16" rx="2" fill="none" stroke="#94a3b8" />{[0,6,12,18,24].map((o) => <line key={o} x1={o} y1={18} x2={o + 18} y2={0} stroke="#64748b" strokeWidth="1.2" />)}</svg>}
                            {val === 'cross' && <svg width="24" height="18"><rect x="1" y="1" width="22" height="16" rx="2" fill="none" stroke="#94a3b8" />{[3,9,15,21].map((x) => <line key={`v${x}`} x1={x} y1={2} x2={x} y2={16} stroke="#64748b" strokeWidth="1.2" />)}{[4,10,16].map((y) => <line key={`h${y}`} x1={2} y1={y} x2={22} y2={y} stroke="#64748b" strokeWidth="1.2" />)}</svg>}
                            {val === 'dots' && <svg width="24" height="18"><rect x="1" y="1" width="22" height="16" rx="2" fill="none" stroke="#94a3b8" />{[5,11,17].map((x) => [4,10,16].map((y) => <circle key={`${x}${y}`} cx={x} cy={y} r="1.8" fill="#64748b" />))}</svg>}
                          </button>
                        ))}
                      </div>
                    </div>
                    {hasFillPattern(selectedLayer.style) && (
                      <div className="control-row inline-2">
                        <div>
                          <label htmlFor="f-pattern-spacing">Pattern spacing</label>
                          <input id="f-pattern-spacing" type="range" min="3" max="16" step="1"
                            value={selectedLayer.style.fillPatternSpacing || DEFAULT_PATTERN_SPACING}
                            onChange={(e) => { const id = selectedLayer.id, val = Number(e.target.value); clearTimeout(layerStyleDebounceRef.current); layerStyleDebounceRef.current = setTimeout(() => updateLayer(id, { style: { fillPatternSpacing: val } }), 50); }} />
                        </div>
                        <div className="range-value">{selectedLayer.style.fillPatternSpacing || DEFAULT_PATTERN_SPACING}px</div>
                      </div>
                    )}
                  </>
                )}
                <React.Suspense fallback={null}>
                  <ClassificationPanel layer={selectedLayer} isPoint={isPointStyledLayer(selectedLayer)} updateLayer={updateLayer} brandColors={brandColors} />
                  {selectedLayer.geojson && <NumericColumnInspector layer={selectedLayer} />}
                </React.Suspense>
                {selectedLayer.geojson && !isPointStyledLayer(selectedLayer) && (
                  <React.Suspense fallback={null}><GeoStyleControls layer={selectedLayer} project={project} setProject={setProject} map={leafletMapRef.current} /></React.Suspense>
                )}
              </div>
            ) : <p className="small-note">Select a layer to edit its display label, role, order, and colors.</p>}
            {selectedLayer?.figure ? (
              <React.Suspense fallback={null}>
                <FigureLayerControls layer={selectedLayer} setProject={setProject} onEdit={() => setFigureImport({ layerId: selectedLayer.id })} />
              </React.Suspense>
            ) : null}
          </InspectorGroup>
          </>
        )}

        {inspectorTab === 'annotate' && (
          <>
          <section className="control-section cs-collapsible" ref={drillholeSectionRef}>
            <h2 className="control-section-heading">
              <button
                type="button"
                className="section-toggle-btn"
                onClick={() => toggleSection('drillhole')}
                aria-expanded={!collapsedSections.drillhole}
                aria-controls="section-drillhole"
              >Drillhole Labels <span aria-hidden="true" className={`section-chevron${collapsedSections.drillhole ? '' : ' open'}`}>›</span></button>
            </h2>
            {!collapsedSections.drillhole && selectedFeature ? (
              <div id="section-drillhole" className="control-grid">
                <div className="feature-chip">Selected: {selectedFeature.layerName}</div>
                <div className="small-note">Click a drillhole on the map, then refine the callout here. The selected hole is editable before you add the callout.</div>
                <div className="control-row">
                  <label htmlFor="f-title-4577">Title</label>
                  <input id="f-title-4577" value={selectedFeature.suggestedLabel} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, suggestedLabel: e.target.value }))} />
                </div>
                <div className="control-row">
                  <label htmlFor="f-subtext-4581">Subtext</label>
                  <textarea id="f-subtext-4581" className="callout-subtext-area" rows={3} value={selectedFeature.suggestedSubtext || ''} placeholder={'One result per line, e.g.\n2.25m @ 7.18% Cu, 3.55g/t Au'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, suggestedSubtext: e.target.value }))} />
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-callout-type-4586">Callout Type</label>
                    <select id="f-callout-type-4586" value={selectedFeature.calloutType || 'leader'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, calloutType: e.target.value }))}>
                      {Object.entries(CALLOUT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                </div>
                {selectedFeature.calloutType === 'badge' && (
                  <div className="control-row inline-2">
                    <div>
                      <label htmlFor="f-chip-text-4595">Chip Text</label>
                      <input id="f-chip-text-4595" value={selectedFeature.badgeValue || ''} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, badgeValue: e.target.value }))} placeholder=">14 Moz" />
                    </div>
                    <div>
                      <label htmlFor="f-chip-color-4599">Chip Color</label>
                      <ColorField id="f-chip-color-4599" value={selectedFeature.badgeColor || '#d97706'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, badgeColor: e.target.value }))} brandColors={brandColors} />
                    </div>
                  </div>
                )}
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-background-4606">Background</label>
                    <ColorField id="f-background-4606" value={selectedFeature.style?.background || '#ffffff'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), background: e.target.value } }))} brandColors={brandColors} />
                  </div>
                  <div>
                    <label htmlFor="f-border-4610">Border</label>
                    <ColorField id="f-border-4610" value={selectedFeature.style?.border || '#102640'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), border: e.target.value } }))} brandColors={brandColors} />
                  </div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-text-4616">Text</label>
                    <ColorField id="f-text-4616" value={selectedFeature.style?.textColor || '#0f172a'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), textColor: e.target.value } }))} brandColors={brandColors} />
                  </div>
                  <div>
                    <label htmlFor="f-subtext-4620">Subtext</label>
                    <ColorField id="f-subtext-4620" value={selectedFeature.style?.subtextColor || '#475569'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), subtextColor: e.target.value } }))} brandColors={brandColors} />
                  </div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-font-size-4626">Font Size</label>
                    <input id="f-font-size-4626" type="range" min="11" max="16" step="1" value={selectedFeature.style?.fontSize || 12} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), fontSize: Number(e.target.value) } }))} />
                  </div>
                  <div className="range-value">{selectedFeature.style?.fontSize || 12}px</div>
                </div>
                <button className="btn primary" type="button" onClick={addCalloutFromSelectedFeature}>Add / Update Callout</button>
              </div>
            ) : (!collapsedSections.drillhole &&
              <div className="small-note">Click a drillhole point on the map to open its callout editor.</div>
            )}
          </section>
          {/* The drill plan: traces, assay bars, pad, tags and cards from drill files (lazy controls). Closed until
              opened, or open while the map has one. */}
          <section className="control-section cs-collapsible">
            <h2 className="control-section-heading">
              <button type="button" className="section-toggle-btn" onClick={() => setCollapsedSections((prev) => ({ ...prev, drillPlan: drillPlanOpen }))} aria-expanded={drillPlanOpen} aria-controls="section-drill-plan">
                Drill plan <span aria-hidden="true" className={`section-chevron${drillPlanOpen ? ' open' : ''}`}>›</span>
              </button>
            </h2>
            {drillPlanOpen && (
              <div id="section-drill-plan">
                <React.Suspense fallback={<div className="small-note">Loading…</div>}>
                  <DrillPlanControls key={projectId || 'draft'} plan={project.drillPlan || null} onChange={updateDrillPlan} onReplace={replaceDrillPlan} map={leafletMapRef.current} propertyId={projectHome?.propertyId || null} zones={resolvedZones} layout={project.layout} />
                </React.Suspense>
              </div>
            )}
          </section>
          <section className="control-section cs-collapsible" ref={calloutsSectionRef}>
            <h2>Callouts</h2>
            <div className="button-row" style={{ marginBottom: 10 }}>
              <button className="btn primary" type="button" onClick={addCalloutFromSelectedLayer} disabled={!selectedLayer}>Add From Selected Layer</button>
              <button className="btn" type="button" onClick={() => publishedInputRef.current?.click()} title="A table of published results (Result ID, Hole ID, From, To, Approved text): each goes on its hole's collar">Add Published Results</button>
              <input ref={publishedInputRef} type="file" accept=".csv,.txt" hidden aria-label="Published results table" onChange={(e) => { addPublishedResults(e.target.files?.[0]); e.target.value = ''; }} />
              <button className="secondary-btn" type="button" onClick={autoArrangeCallouts} disabled={!project.callouts.length}>Auto-arrange</button>
            </div>
            {calloutConflicts.length > 0 && (
              <div className="callout-conflicts small-note" role="status">
                <strong>Still overlapping</strong>
                {calloutConflicts.map((c) => (
                  <div key={c.id}>
                    {c.text || 'Callout'}: {c.with.join(', ')}{' '}
                    <button type="button" className="link-btn" onClick={() => setSelectedCalloutId(c.id)}>Focus</button>
                  </div>
                ))}
              </div>
            )}
            <div className="callout-list">
              {project.callouts.map((callout, index) => {
                const isOpen = selectedCalloutId === callout.id;
                return (
                  <div key={callout.id} className={`callout-card ${isOpen ? 'active' : ''}`}>
                    <div className="callout-card-header" style={{ cursor: 'pointer', marginBottom: isOpen ? 8 : 0 }} onClick={() => setSelectedCalloutId(isOpen ? null : callout.id)}>
                      <span>{callout.text ? callout.text.slice(0, 28) : `Callout ${index + 1}`}</span>
                      <div className="callout-card-actions">
                        <button className="secondary-btn" type="button" onClick={(e) => { e.stopPropagation(); removeCallout(callout.id); }}>Remove</button>
                      </div>
                    </div>
                    {isOpen && (
                      <div className="control-grid">
                        <div className="control-row"><label htmlFor="f-text-4657">Text</label><input id="f-text-4657" autoFocus value={callout.text} onChange={(e) => updateCallout(callout.id, { text: e.target.value })} onKeyDown={(e) => { if (e.key === 'Enter') setSelectedCalloutId(null); }} /></div>
                        <div className="control-row"><label htmlFor="f-subtext-4658">Subtext</label><textarea id="f-subtext-4658" className="callout-subtext-area" rows={3} value={callout.subtext || ''} placeholder={'Details / results, one per line'} onChange={(e) => updateCallout(callout.id, { subtext: e.target.value })} /></div>
                        {callout.type !== 'badge' ? (
                          callout.logo?.image ? (
                            <div className="control-row inline-2">
                              <div>
                                <label htmlFor={`f-callout-logo-${callout.id}`}>Logo width</label>
                                <input id={`f-callout-logo-${callout.id}`} type="range" min="20" max="240" step="1" value={callout.logo.width || 70} onChange={(e) => updateCallout(callout.id, { logo: { ...callout.logo, width: Number(e.target.value) } })} />
                              </div>
                              <div className="button-row">
                                <button type="button" className="link-btn" onClick={() => { calloutLogoTargetRef.current = callout.id; calloutLogoInputRef.current?.click(); }}>Replace logo</button>
                                <button type="button" className="link-btn" onClick={() => updateCallout(callout.id, { logo: null })}>Remove logo</button>
                              </div>
                            </div>
                          ) : (
                            <button type="button" className="link-btn" style={{ justifySelf: 'start' }} onClick={() => { calloutLogoTargetRef.current = callout.id; calloutLogoInputRef.current?.click(); }}>+ Add logo to this callout</button>
                          )
                        ) : null}
                        {(() => {
                          // A label on a sample point: restyle the point itself here.
                          const pt = calloutPoint(callout);
                          return pt ? (<><div className="control-label">Labelled point</div>{pointStyleControls(pt.layerId, pt.key, 'lbl')}</>) : null;
                        })()}
                        {(() => {
                          // Which block this label points at. Only shown when the
                          // layer actually splits into more than one — a single
                          // compact block has nothing to choose between, and an
                          // inert dropdown is worse than no dropdown.
                          const anchorLayer = project.layers.find((l) => l.id === callout.layerId);
                          if (!anchorLayer) return null;
                          const groups = layerAnchorGroups(anchorLayer);
                          if (groups.length < 2) return null;
                          // Match on the anchor point rather than an index, so the
                          // selection survives trimming a block away — indices
                          // shift, coordinates do not.
                          const current = groups.findIndex(
                            (g) => callout.anchor
                              && Math.abs(g.anchor.lat - callout.anchor.lat) < 1e-9
                              && Math.abs(g.anchor.lng - callout.anchor.lng) < 1e-9,
                          );
                          return (
                            <div className="control-row">
                              <label htmlFor={`f-anchor-${callout.id}`}>Anchor</label>
                              <select
                                id={`f-anchor-${callout.id}`}
                                value={current}
                                onChange={(e) => {
                                  const g = groups[Number(e.target.value)];
                                  if (!g) return;
                                  // isManualPosition is cleared so the leader line
                                  // re-lays itself against the new anchor instead
                                  // of keeping an offset measured from the old one.
                                  updateCallout(callout.id, { anchor: g.anchor, isManualPosition: false });
                                }}
                              >
                                {current === -1 && <option value={-1}>Custom position</option>}
                                {groups.map((g, gi) => (
                                  <option key={g.label} value={gi}>
                                    {g.label} ({g.count} {g.count === 1 ? 'shape' : 'shapes'})
                                  </option>
                                ))}
                              </select>
                            </div>
                          );
                        })()}
                        <div className="control-row inline-2">
                          <div>
                            <label htmlFor="f-type-4661">Type</label>
                            <select id="f-type-4661" value={callout.type} onChange={(e) => updateCallout(callout.id, { type: e.target.value })}>
                              {Object.entries(CALLOUT_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                            </select>
                          </div>
                          <div>
                            <label htmlFor="f-priority-4667">Priority</label>
                            <select id="f-priority-4667" value={callout.priority} onChange={(e) => updateCallout(callout.id, { priority: Number(e.target.value) })}>
                              <option value={1}>High</option>
                              <option value={2}>Medium</option>
                              <option value={3}>Low</option>
                            </select>
                          </div>
                        </div>
                        {callout.type === 'badge' && (
                          <div className="control-row inline-2">
                            <div>
                              <label htmlFor="f-chip-text-4678">Chip Text</label>
                              <input id="f-chip-text-4678" value={callout.badgeValue || ''} onChange={(e) => updateCallout(callout.id, { badgeValue: e.target.value })} placeholder=">14 Moz" />
                            </div>
                            <div>
                              <label htmlFor="f-chip-color-4682">Chip Color</label>
                              <ColorField id="f-chip-color-4682" value={callout.badgeColor || '#d97706'} onChange={(e) => updateCallout(callout.id, { badgeColor: e.target.value })} brandColors={brandColors} />
                            </div>
                          </div>
                        )}
                        {callout.type !== 'plain' && (
                          <>
                            <div className="control-row inline-2">
                              <div>
                                <label htmlFor="f-background-4691">Background</label>
                                <ColorField id="f-background-4691" value={callout.style?.background || '#ffffff'} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), background: e.target.value } })} brandColors={brandColors} />
                                {applyAllLink('background', callout.style?.background || '#ffffff')}
                              </div>
                              <div>
                                <label htmlFor="f-border-line-4695">Border / Line</label>
                                <ColorField id="f-border-line-4695" value={callout.style?.border || '#102640'} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), border: e.target.value } })} brandColors={brandColors} />
                                {applyAllLink('border', callout.style?.border || '#102640')}
                              </div>
                            </div>
                            <div className="control-row inline-2">
                              <div>
                                <label htmlFor="f-text-color-4701">Text Color</label>
                                <ColorField id="f-text-color-4701" value={callout.style?.textColor || '#0f172a'} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), textColor: e.target.value } })} brandColors={brandColors} />
                                {applyAllLink('textColor', callout.style?.textColor || '#0f172a')}
                              </div>
                              <div>
                                <label htmlFor="f-subtext-color-4705">Subtext Color</label>
                                <ColorField id="f-subtext-color-4705" value={callout.style?.subtextColor || '#475569'} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), subtextColor: e.target.value } })} brandColors={brandColors} />
                                {applyAllLink('subtextColor', callout.style?.subtextColor || '#475569')}
                              </div>
                            </div>
                            <div className="control-row inline-2">
                              <div>
                                <label htmlFor="f-font-size-4711">Font Size</label>
                                <input id="f-font-size-4711" type="range" min="9" max="18" step="1" value={callout.style?.fontSize || 12} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), fontSize: Number(e.target.value) } })} />
                              </div>
                              <div className="range-value">{callout.style?.fontSize || 12}px</div>
                            </div>
                            <div className="control-row">
                              <div>
                                <label htmlFor="f-text-align-4718">Text Align</label>
                                <select id="f-text-align-4718" value={callout.style?.textAlign || 'left'} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), textAlign: e.target.value } })}>
                                  <option value="left">Left</option>
                                  <option value="center">Center</option>
                                </select>
                              </div>
                            </div>
                            <div className="control-row">
                              <span className="control-label">Style preset</span>
                              <div role="group" aria-label="Style preset" className="button-row two">
                                <button type="button" className="secondary-btn" onClick={() => updateCallout(callout.id, { style: { ...(callout.style || {}), background: '#ffffff', border: '#102640', textColor: '#0f172a', subtextColor: '#475569', textAlign: 'left' } })}>Card</button>
                                <button type="button" className="secondary-btn" onClick={() => updateCallout(callout.id, { style: { ...(callout.style || {}), background: '#111827', border: '#111827', textColor: '#ffffff', subtextColor: '#e5e7eb', textAlign: 'center', fontSize: Math.max(callout.style?.fontSize || 12, 13) } })}>Banner</button>
                              </div>
                            </div>
                            {(callout.type === 'leader' || callout.type === 'boxed') && (<>
                              <div className="control-row inline-2">
                                {[['leaderShape', 'Leader', { straight: 'Straight', elbow: 'Elbow', curve: 'Curved' }], ['anchorMark', 'Anchor mark', { none: 'None', dot: 'Dot', ring: 'Circle' }]].map(([key, label, opts]) => {
                                  const value = callout.style?.[key] || Object.keys(opts)[0];
                                  return (
                                    <div key={key}>
                                      <label htmlFor={`f-${key}-${callout.id}`}>{label}</label>
                                      <select id={`f-${key}-${callout.id}`} value={value} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), [key]: e.target.value } })}>
                                        {Object.entries(opts).map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                                      </select>
                                      {applyAllLink(key, value)}
                                    </div>
                                  );
                                })}
                              </div>
                              <label className="toggle-row">
                                <input type="checkbox" checked={!!callout.style?.arrowhead} onChange={(e) => updateCallout(callout.id, { style: { ...(callout.style || {}), arrowhead: e.target.checked } })} />
                                <span>Arrowhead on the leader line</span>
                              </label>
                            </>)}
                          </>
                        )}
                        <div className="control-label">Nudge</div>
                        <div className="nudge-grid">
                          <span />
                          <button className="secondary-btn" type="button" aria-label="Move callout up" onClick={() => nudgeCallout(callout.id, 0, -8)}>↑</button>
                          <span />
                          <button className="secondary-btn" type="button" aria-label="Move callout left" onClick={() => nudgeCallout(callout.id, -8, 0)}>←</button>
                          <button className="secondary-btn" type="button" aria-label="Move callout down" onClick={() => nudgeCallout(callout.id, 0, 8)}>↓</button>
                          <button className="secondary-btn" type="button" aria-label="Move callout right" onClick={() => nudgeCallout(callout.id, 8, 0)}>→</button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
          <section className="control-section cs-collapsible" ref={markersSectionRef}>
            <h2>Annotations</h2>
            <div className="button-row ins-tool-grid">
              <button className={`secondary-btn ${annotationTool === 'marker' ? 'active-toggle' : ''}`} type="button" onClick={() => { const next = annotationTool === 'marker' ? null : 'marker'; setAnnotationTool(next); annotationToolRef.current = next; setSelectedFeature(null); }}>Place Marker</button>
              <button className={`secondary-btn ${annotationTool === 'ellipse' ? 'active-toggle' : ''}`} type="button" onClick={() => { const next = annotationTool === 'ellipse' ? null : 'ellipse'; setAnnotationTool(next); annotationToolRef.current = next; setSelectedFeature(null); }}>Draw Dashed Area</button>
              <button className={`secondary-btn ${annotationTool === 'ring' ? 'active-toggle' : ''}`} type="button" onClick={() => { const next = annotationTool === 'ring' ? null : 'ring'; setAnnotationTool(next); annotationToolRef.current = next; setSelectedFeature(null); }}>Draw Distance Ring</button>
              <button className={`secondary-btn ${annotationTool === 'maplabel' ? 'active-toggle' : ''}`} type="button" onClick={() => { const next = annotationTool === 'maplabel' ? null : 'maplabel'; setAnnotationTool(next); annotationToolRef.current = next; setSelectedFeature(null); }}>Place Map Label</button>
              <button className="secondary-btn" type="button" onClick={() => { imageMarkerReplaceIdRef.current = null; imageMarkerInputRef.current?.click(); }}>Add Logo / Image</button>
              <input ref={imageMarkerInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleImageMarkerChange} hidden />
              <input ref={calloutLogoInputRef} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml" onChange={handleCalloutLogoChange} hidden />
              <button className={`secondary-btn ${annotationTool === 'polygon' ? 'active-toggle' : ''}`} type="button" onClick={() => { const next = annotationTool === 'polygon' ? null : 'polygon'; setAnnotationTool(next); annotationToolRef.current = next; setPendingPolygonPoints([]); setSelectedFeature(null); }}>Draw Boundary</button>
              <button className={`secondary-btn ${annotationTool === 'distanceLine' ? 'active-toggle' : ''}`} type="button"
                onClick={() => { const next = annotationTool === 'distanceLine' ? null : 'distanceLine'; setAnnotationTool(next); annotationToolRef.current = next; setPendingDistanceP1(null); setSelectedFeature(null); }}>
                Measure Distance
              </button>
            </div>
            {annotationTool === 'polygon' && (
              <div className="polygon-drawing-status">
                <span>{pendingPolygonPoints.length < 3 ? `Click map to add points (${pendingPolygonPoints.length} so far, need 3+)` : `${pendingPolygonPoints.length} points — click first point or Close to finish`}</span>
                <div className="button-row" style={{ marginTop: 6 }}>
                  <button className="btn primary" type="button" disabled={pendingPolygonPoints.length < 3} onClick={finishPolygon}>Close & Save</button>
                  <button className="btn" type="button" onClick={() => { setPendingPolygonPoints([]); setAnnotationTool(null); annotationToolRef.current = null; }}>Cancel</button>
                </div>
              </div>
            )}
            <div className="small-note" style={{ marginTop: 8 }}>{annotationTool === 'polygon' ? '' : annotationTool ? 'Click anywhere on the map to place the selected annotation.' : 'Add highlight markers or dashed ellipses anywhere on the map.'}</div>

            {selectedMarker?.type === 'image' ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="selected-note">Logo / image</div>
                <div className="control-row"><label htmlFor="f-image-label">Caption (optional)</label><input id="f-image-label" value={selectedMarker.label || ''} onChange={(e) => updateMarker(selectedMarker.id, { label: e.target.value })} placeholder="Neighbour name" /></div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-image-width">Width</label>
                    <input id="f-image-width" type="range" min="20" max="300" step="1" value={selectedMarker.size || 90} onChange={(e) => updateMarker(selectedMarker.id, { size: Number(e.target.value) })} />
                  </div>
                  <input className="size-number" type="number" min="20" max="600" step="1" aria-label="Width in pixels" value={selectedMarker.size || 90} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v > 0) updateMarker(selectedMarker.id, { size: Math.min(600, Math.max(20, v)) }); }} />
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-image-opacity">Opacity</label>
                    <input id="f-image-opacity" type="range" min="0.1" max="1" step="0.05" value={selectedMarker.opacity ?? 1} onChange={(e) => updateMarker(selectedMarker.id, { opacity: Number(e.target.value) })} />
                  </div>
                  <div className="range-value">{Math.round((selectedMarker.opacity ?? 1) * 100)}%</div>
                </div>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!selectedMarker.plate} onChange={(e) => updateMarker(selectedMarker.id, { plate: e.target.checked })} />
                  <span>White backing</span>
                </label>
                <div className="small-note">Drag the image on the map to place it. It stays pinned to that ground when you pan or zoom.</div>
                <div className="button-row">
                  <button className="secondary-btn" type="button" onClick={() => { imageMarkerReplaceIdRef.current = selectedMarker.id; imageMarkerInputRef.current?.click(); }}>Replace Image</button>
                  <button className="secondary-btn" type="button" onClick={() => removeMarker(selectedMarker.id)}>Remove</button>
                </div>
              </div>
            ) : selectedMarker?.type === 'maplabel' ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="selected-note">Map Label</div>
                <div className="control-row"><label htmlFor="f-text-4771">Text</label><input id="f-text-4771" value={selectedMarker.label || ''} onChange={(e) => updateMarker(selectedMarker.id, { label: e.target.value })} placeholder="BRITISH COLUMBIA" /></div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-size-4774">Size</label>
                    <input id="f-size-4774" type="range" min="14" max="72" step="1" value={selectedMarker.size || 28} onChange={(e) => updateMarker(selectedMarker.id, { size: Number(e.target.value) })} />
                  </div>
                  <div className="range-value">{selectedMarker.size || 28}pt</div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-opacity-4781">Opacity</label>
                    <input id="f-opacity-4781" type="range" min="0.05" max="1" step="0.05" value={selectedMarker.opacity ?? 0.35} onChange={(e) => updateMarker(selectedMarker.id, { opacity: Number(e.target.value) })} />
                  </div>
                  <div className="range-value">{Math.round((selectedMarker.opacity ?? 0.35) * 100)}%</div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-rotation-4788">Rotation</label>
                    <input id="f-rotation-4788" type="number" min="-180" max="180" step="1" value={selectedMarker.rotation || 0} onChange={(e) => updateMarker(selectedMarker.id, { rotation: Number(e.target.value) })} />
                  </div>
                  <div>
                    <label htmlFor="f-color-4792">Color</label>
                    <ColorField id="f-color-4792" value={selectedMarker.color || '#1e293b'} onChange={(e) => updateMarker(selectedMarker.id, { color: e.target.value })} brandColors={brandColors} />
                  </div>
                </div>
                <button className="secondary-btn" type="button" onClick={() => { setProject((prev) => ({ ...prev, markers: prev.markers.filter((m) => m.id !== selectedMarker.id) })); setSelectedFeature(null); }}>Remove Label</button>
              </div>
            ) : selectedMarker ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="selected-note">Selected marker</div>
                <div className="control-row"><label htmlFor="f-label-4801">Label</label><input id="f-label-4801" value={selectedMarker.label || ''} onChange={(e) => updateMarker(selectedMarker.id, { label: e.target.value })} /></div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-marker-type-4804">Marker Type</label>
                    <select id="f-marker-type-4804" value={selectedMarker.type} onChange={(e) => updateMarker(selectedMarker.id, { type: e.target.value })}>
                      {Object.entries(MARKER_TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  </div>
                  <div>
                    <label htmlFor="f-color-4810">Color</label>
                    <ColorField id="f-color-4810" value={selectedMarker.color} onChange={(e) => updateMarker(selectedMarker.id, { color: e.target.value })} brandColors={brandColors} />
                  </div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-size-4816">Size</label>
                    <input id="f-size-4816" type="range" min="12" max="36" step="1" value={selectedMarker.size} onChange={(e) => updateMarker(selectedMarker.id, { size: Number(e.target.value) })} />
                  </div>
                  <div className="range-value">{selectedMarker.size}px</div>
                </div>
                <button className="secondary-btn" type="button" onClick={() => removeMarker(selectedMarker.id)}>Remove Marker</button>
              </div>
            ) : null}

            {selectedEllipse ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="selected-note">{selectedEllipse.isRing ? 'Selected distance ring' : 'Selected highlight area'}</div>
                <div className="control-row"><label htmlFor="f-label-4828">Label</label><input id="f-label-4828" value={selectedEllipse.label || ''} onChange={(e) => updateEllipse(selectedEllipse.id, { label: e.target.value })} placeholder={selectedEllipse.isRing ? (selectedEllipse.units === 'mi' ? `${(selectedEllipse.radiusKm * 0.621371).toFixed(1)} mi` : `${selectedEllipse.radiusKm} km`) : ''} /></div>
                {selectedEllipse.isRing ? (
                  <>
                    <div className="control-row inline-2">
                      <div>
                        <label>Radius ({selectedEllipse.units === 'mi' ? 'mi' : 'km'})</label>
                        <input type="number" min="0.1" max="5000" step={selectedEllipse.units === 'mi' ? '0.1' : '1'}
                          value={selectedEllipse.units === 'mi' ? Math.round((selectedEllipse.radiusKm ?? 50) * 0.621371 * 10) / 10 : (selectedEllipse.radiusKm ?? 50)}
                          onChange={(e) => {
                            const v = Number(e.target.value);
                            updateEllipse(selectedEllipse.id, { radiusKm: selectedEllipse.units === 'mi' ? v / 0.621371 : v });
                          }} />
                      </div>
                      <div>
                        <label htmlFor="f-ring-color-4842">Ring Color</label>
                        <ColorField id="f-ring-color-4842" value={selectedEllipse.color || '#dc2626'} onChange={(e) => updateEllipse(selectedEllipse.id, { color: e.target.value })} brandColors={brandColors} />
                      </div>
                    </div>
                    <div className="control-row">
                      <span className="control-label">Units</span>
                      <div role="group" aria-label="Units" className="unit-toggle-row">
                        <button type="button" className={`unit-toggle-btn${!selectedEllipse.units || selectedEllipse.units === 'km' ? ' active' : ''}`} onClick={() => updateEllipse(selectedEllipse.id, { units: 'km' })}>km</button>
                        <button type="button" className={`unit-toggle-btn${selectedEllipse.units === 'mi' ? ' active' : ''}`} onClick={() => updateEllipse(selectedEllipse.id, { units: 'mi' })}>mi</button>
                      </div>
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-label-size-4855">Label Size</label>
                        <input id="f-label-size-4855" type="range" min="9" max="22" step="1" value={selectedEllipse.labelFontSize || 11} onChange={(e) => updateEllipse(selectedEllipse.id, { labelFontSize: Number(e.target.value) })} />
                      </div>
                      <div className="range-value">{selectedEllipse.labelFontSize || 11}px</div>
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-label-color-4862">Label Color</label>
                        <ColorField id="f-label-color-4862" value={selectedEllipse.labelColor || selectedEllipse.color || '#dc2626'} onChange={(e) => updateEllipse(selectedEllipse.id, { labelColor: e.target.value })} brandColors={brandColors} />
                      </div>
                      <label className="toggle-row" style={{ marginTop: 0 }}>
                        <input type="checkbox" checked={selectedEllipse.labelBold !== false} onChange={(e) => updateEllipse(selectedEllipse.id, { labelBold: e.target.checked })} />
                        <span>Bold</span>
                      </label>
                    </div>
                    <label className="toggle-row">
                      <input type="checkbox" checked={!!selectedEllipse.labelArc} onChange={(e) => updateEllipse(selectedEllipse.id, { labelArc: e.target.checked })} />
                      <span>Curved arc label</span>
                    </label>
                    {selectedEllipse.labelArc && (
                      <div className="control-row inline-2">
                        <div>
                          <label htmlFor="f-angle-0-top-4877">Angle (0° = top)</label>
                          <input id="f-angle-0-top-4877" type="range" min="0" max="359" step="1" value={selectedEllipse.labelAngle ?? 0} onChange={(e) => updateEllipse(selectedEllipse.id, { labelAngle: Number(e.target.value) })} />
                        </div>
                        <div className="range-value">{selectedEllipse.labelAngle ?? 0}°</div>
                      </div>
                    )}
                  </>
                ) : (
                  <>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-width-4888">Width</label>
                        <input id="f-width-4888" type="number" min="24" max="320" step="1" value={selectedEllipse.width} onChange={(e) => updateEllipse(selectedEllipse.id, { width: Number(e.target.value) })} />
                      </div>
                      <div>
                        <label htmlFor="f-height-4892">Height</label>
                        <input id="f-height-4892" type="number" min="24" max="320" step="1" value={selectedEllipse.height} onChange={(e) => updateEllipse(selectedEllipse.id, { height: Number(e.target.value) })} />
                      </div>
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-rotation-4898">Rotation</label>
                        <input id="f-rotation-4898" type="number" min="-180" max="180" step="1" value={selectedEllipse.rotation} onChange={(e) => updateEllipse(selectedEllipse.id, { rotation: Number(e.target.value) })} />
                      </div>
                      <div>
                        <label htmlFor="f-color-4902">Color</label>
                        <ColorField id="f-color-4902" value={selectedEllipse.color} onChange={(e) => updateEllipse(selectedEllipse.id, { color: e.target.value })} brandColors={brandColors} />
                      </div>
                    </div>
                  </>
                )}
                <label className="toggle-row"><input type="checkbox" checked={selectedEllipse.dashed !== false} onChange={(e) => updateEllipse(selectedEllipse.id, { dashed: e.target.checked })} /> <span>Dashed outline</span></label>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!selectedEllipse.outsideShade} onChange={(e) => updateEllipse(selectedEllipse.id, { outsideShade: e.target.checked })} />
                  <span>Outside shade</span>
                </label>
                {selectedEllipse.outsideShade && (
                  <>
                    <div className="shade-presets">
                      {[{ label: 'Dark', c: '#000000', o: 0.35 }, { label: 'Light', c: '#ffffff', o: 0.30 }, { label: 'Warm', c: '#7c3b1a', o: 0.25 }].map(({ label, c, o }) => (
                        <button key={label} className="shade-preset-btn" type="button" onClick={() => updateEllipse(selectedEllipse.id, { outsideShadeColor: c, outsideShadeOpacity: o })}>{label}</button>
                      ))}
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-shade-color-4922">Shade Color</label>
                        <ColorField id="f-shade-color-4922" value={selectedEllipse.outsideShadeColor || '#000000'} onChange={(e) => updateEllipse(selectedEllipse.id, { outsideShadeColor: e.target.value })} brandColors={brandColors} />
                      </div>
                      <div>
                        <label htmlFor="f-opacity-4926">Opacity</label>
                        <input id="f-opacity-4926" type="range" min="0.05" max="0.75" step="0.05" value={selectedEllipse.outsideShadeOpacity ?? 0.35} onChange={(e) => updateEllipse(selectedEllipse.id, { outsideShadeOpacity: Number(e.target.value) })} />
                      </div>
                    </div>
                  </>
                )}
                <button className="secondary-btn" type="button" onClick={() => removeEllipse(selectedEllipse.id)}>{selectedEllipse.isRing ? 'Remove Ring' : 'Remove Highlight Area'}</button>
              </div>
            ) : null}

            {selectedPolygon ? (
              <div className="control-grid" style={{ marginTop: 10 }}>
                <div className="selected-note">Selected boundary</div>
                <div className="control-row"><label htmlFor="f-label-4939">Label</label><input id="f-label-4939" value={selectedPolygon.label || ''} onChange={(e) => updatePolygon(selectedPolygon.id, { label: e.target.value })} placeholder="e.g. Target Zone" /></div>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!selectedPolygon.arcLabel} onChange={(e) => updatePolygon(selectedPolygon.id, { arcLabel: e.target.checked })} />
                  <span>Arc label along boundary</span>
                </label>
                {selectedPolygon.arcLabel && (
                  <div className="control-row inline-2">
                    <div>
                      <label htmlFor="f-position-0-start-4947">Position (0° = start)</label>
                      <input id="f-position-0-start-4947" type="range" min="0" max="359" step="1" value={selectedPolygon.labelAngle ?? 0} onChange={(e) => updatePolygon(selectedPolygon.id, { labelAngle: Number(e.target.value) })} />
                    </div>
                    <div className="range-value">{selectedPolygon.labelAngle ?? 0}°</div>
                  </div>
                )}
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-color-4955">Color</label>
                    <ColorField id="f-color-4955" value={selectedPolygon.color || '#000000'} onChange={(e) => updatePolygon(selectedPolygon.id, { color: e.target.value })} brandColors={brandColors} />
                  </div>
                  <div>
                    <label htmlFor="f-stroke-width-4959">Stroke Width</label>
                    <input id="f-stroke-width-4959" type="range" min="1" max="8" step="0.5" value={selectedPolygon.strokeWidth ?? 2} onChange={(e) => updatePolygon(selectedPolygon.id, { strokeWidth: Number(e.target.value) })} />
                  </div>
                </div>
                <div className="control-row inline-2">
                  <div>
                    <label htmlFor="f-label-size-4965">Label Size</label>
                    <input id="f-label-size-4965" type="range" min="9" max="28" step="1" value={selectedPolygon.labelFontSize || 12} onChange={(e) => updatePolygon(selectedPolygon.id, { labelFontSize: Number(e.target.value) })} />
                  </div>
                  <div className="range-value">{selectedPolygon.labelFontSize || 12}px</div>
                </div>
                <label className="toggle-row">
                  <input type="checkbox" checked={selectedPolygon.dashed !== false} onChange={(e) => updatePolygon(selectedPolygon.id, { dashed: e.target.checked })} />
                  <span>Dashed outline</span>
                </label>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!selectedPolygon.smoothed} onChange={(e) => updatePolygon(selectedPolygon.id, { smoothed: e.target.checked })} />
                  <span>Smooth boundary</span>
                </label>
                <label className="toggle-row">
                  <input type="checkbox" checked={!!selectedPolygon.outsideShade} onChange={(e) => updatePolygon(selectedPolygon.id, { outsideShade: e.target.checked })} />
                  <span>Outside shade</span>
                </label>
                {selectedPolygon.outsideShade && (
                  <>
                    <div className="shade-presets">
                      {[{ label: 'Dark', c: '#000000', o: 0.35 }, { label: 'Light', c: '#ffffff', o: 0.30 }, { label: 'Warm', c: '#7c3b1a', o: 0.25 }].map(({ label, c, o }) => (
                        <button key={label} className="shade-preset-btn" type="button" onClick={() => updatePolygon(selectedPolygon.id, { outsideShadeColor: c, outsideShadeOpacity: o })}>{label}</button>
                      ))}
                    </div>
                    <div className="control-row inline-2">
                      <div>
                        <label htmlFor="f-shade-color-4991">Shade Color</label>
                        <ColorField id="f-shade-color-4991" value={selectedPolygon.outsideShadeColor || '#000000'} onChange={(e) => updatePolygon(selectedPolygon.id, { outsideShadeColor: e.target.value })} brandColors={brandColors} />
                      </div>
                      <div>
                        <label htmlFor="f-opacity-4995">Opacity</label>
                        <input id="f-opacity-4995" type="range" min="0.05" max="0.75" step="0.05" value={selectedPolygon.outsideShadeOpacity ?? 0.35} onChange={(e) => updatePolygon(selectedPolygon.id, { outsideShadeOpacity: Number(e.target.value) })} />
                      </div>
                    </div>
                  </>
                )}
                <button className="secondary-btn" type="button" onClick={() => removePolygon(selectedPolygon.id)}>Remove Boundary</button>
              </div>
            ) : null}

            {selectedDistanceLineId && (() => {
              const dl = (project.distanceLines || []).find(d => d.id === selectedDistanceLineId);
              if (!dl) return null;
              return (
                <div className="control-section">
                  <div className="control-section-title">Distance Line</div>
                  <div className="control-row">
                    <label htmlFor="f-color-5012">Color</label>
                    <ColorField id="f-color-5012" value={dl.color || '#e11d48'}
                      onChange={(e) => updateDistanceLine(dl.id, { color: e.target.value })} brandColors={brandColors} />
                  </div>
                  <div className="control-row">
                    <span className="control-label">Style</span>
                    <div role="group" aria-label="Style" className="unit-toggle-row">
                      {[['measure', 'Measure'], ['bracket', 'Bracket']].map(([v, l]) => (
                        <button key={v} className={`unit-toggle-btn${(dl.style || 'measure') === v ? ' active' : ''}`}
                          title={v === 'bracket' ? 'Solid line with end ticks: a strike length' : 'Dashed line with the distance in the middle'}
                          onClick={() => updateDistanceLine(dl.id, { style: v })}>{l}</button>
                      ))}
                    </div>
                  </div>
                  <div className="control-row">
                    <span className="control-label">Units</span>
                    <div role="group" aria-label="Units" className="unit-toggle-row">
                      {['km', 'mi'].map(u => (
                        <button key={u} className={`unit-toggle-btn${(dl.units || 'km') === u ? ' active' : ''}`}
                          onClick={() => updateDistanceLine(dl.id, { units: u })}>{u}</button>
                      ))}
                    </div>
                  </div>
                  <label className="toggle-row">
                    <input type="checkbox" checked={dl.showLabel !== false} onChange={(e) => updateDistanceLine(dl.id, { showLabel: e.target.checked })} />
                    <span>Show caption</span>
                  </label>
                  {dl.showLabel !== false && (
                    <div className="control-row">
                      <label htmlFor="f-distance-label">Caption</label>
                      <input id="f-distance-label" value={dl.label || ''} placeholder="Measured length (leave blank)" onChange={(e) => updateDistanceLine(dl.id, { label: e.target.value })} />
                    </div>
                  )}
                  <div className="control-row">
                    <button className="secondary-btn" style={{ color: '#ef4444' }}
                      onClick={() => removeDistanceLine(dl.id)}>Delete Distance Line</button>
                  </div>
                </div>
              );
            })()}
          </section>
          </>
        )}

        {inspectorTab === 'export' && (
          <>
          <section className="control-section">
            <h2 className="ins-group-title">Download</h2>
            <div className="control-grid">
              <div className="button-row ins-export-buttons">
                <button className={`btn primary${exporting ? ' loading' : !mapReady ? ' initializing' : ''}`} type="button" onClick={() => { try { handleExportClick('png'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }} disabled={!mapReady || exporting} title={!mapReady ? 'Map is initializing, please wait…' : ''}>{exporting ? 'Exporting…' : !mapReady ? 'Initializing…' : 'Export PNG'}</button>
                <button className={`btn${exporting ? ' loading' : !mapReady ? ' initializing' : ''}`} type="button" onClick={() => { try { handleExportClick('svg'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }} disabled={!mapReady || exporting} title={!mapReady ? 'Map is initializing, please wait…' : ''}>{exporting ? 'Exporting…' : !mapReady ? 'Initializing…' : 'Export SVG'}</button>
                <button className={`btn${exporting ? ' loading' : !mapReady ? ' initializing' : ''}`} type="button" onClick={() => { try { handleExportClick('svg_ai'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }} disabled={!mapReady || exporting} title="SVG bundled with separate basemap PNG — opens correctly in Adobe Illustrator">{exporting ? 'Exporting…' : !mapReady ? 'Initializing…' : 'SVG (Illustrator)'}</button>
                <button className={`btn${exporting ? ' loading' : !mapReady ? ' initializing' : ''}`} type="button" onClick={() => { try { handleExportClick('pdf'); } catch (err) { setExportError(`Export failed: ${err.message}`); } }} disabled={!mapReady || exporting} title={!mapReady ? 'Map is initializing, please wait…' : ''}>{exporting ? 'Exporting…' : !mapReady ? 'Initializing…' : 'Export PDF'}</button>
              </div>
              <label className="toggle-row">
                <input type="checkbox" checked={pubCheckOn} onChange={(e) => setPubCheck(e.target.checked)} />
                <span>Publication check before download</span>
              </label>
              <React.Suspense fallback={null}><DisclosureControls layout={project.layout} updateLayout={updateLayout} /></React.Suspense>
              <React.Suspense fallback={null}><ExportExtras layout={project.layout} updateLayout={updateLayout} bandDefault={bandDefault} svgAllowed={canExportFormat(entitlements, 'svg')} disabled={!mapReady || exporting} onLayers={() => handleExportClick('layers')} /></React.Suspense>
              {project.layout.basemap === 'blank' && <React.Suspense fallback={null}><ExportBackground layout={project.layout} updateLayout={updateLayout} /></React.Suspense>}
              {exportError && <div className="export-error-msg">{exportError}</div>}
            </div>
          </section>
          <section className="control-section">
            <h2 className="ins-group-title">Size</h2>
            <div className="control-grid">
              <div className="ins-frame-summary">
                <span>Frame: <strong>{activeRatio ? `${EXPORT_RATIOS[activeRatio].label} ${EXPORT_RATIOS[activeRatio].description}` : (project.layout.exportSettings.customWidth || 0) > 0 ? `Custom ${project.layout.exportSettings.customWidth} × ${project.layout.exportSettings.customHeight} px` : 'Map window'}</strong></span>
                <button type="button" className="link-btn" onClick={() => goToStep('style', 'frame_link')}>Change</button>
              </div>
              <div className="control-row inline-2">
                <div>
                  <label htmlFor="f-filename-5376">Filename</label>
                  <input id="f-filename-5376" value={project.layout.exportSettings.filename} onChange={(e) => updateLayout({ exportSettings: { filename: e.target.value } })} />
                </div>
                <div>
                  <label htmlFor="f-scale-5380">Scale</label>
                  <select id="f-scale-5380"
                    value={(project.layout.exportSettings.customWidth || 0) > 0 ? 'custom' : project.layout.exportSettings.pixelRatio}
                    onChange={(e) => {
                      if (e.target.value === 'custom') {
                        // Seed the custom size from the current on-screen frame, then
                        // constrain the editing canvas to it (clearing any preset ratio).
                        const el = mapContainerRef.current;
                        const baseW = el?.clientWidth || viewportSize.width || 1600;
                        const baseH = el?.clientHeight || viewportSize.height || 1000;
                        activeRatioRef.current = null;
                        setActiveRatio(null);
                        updateLayout({ exportRatio: null, exportSettings: { customWidth: Math.round(baseW * 2), customHeight: Math.round(baseH * 2) } });
                      } else {
                        updateLayout({ exportSettings: { pixelRatio: Number(e.target.value), customWidth: 0, customHeight: 0 } });
                      }
                    }}
                  >
                    {[1, 2, 3].map((r) => {
                      const el = mapContainerRef.current;
                      const baseLong = Math.max(el?.clientWidth || viewportSize.width || 1600, el?.clientHeight || viewportSize.height || 1000);
                      const allowed = r <= maxPixelRatioFor(entitlements, baseLong);
                      const label = { 1: '1× — Screen', 2: '2× — Print', 3: '3× — Large format' }[r];
                      return (
                        <option key={r} value={r} disabled={!allowed}>
                          {label}{allowed ? '' : ' (Pro)'}
                        </option>
                      );
                    })}
                    <option value="custom">Custom (px){entitlements.max_export_pixels < PRO_MAX_EXPORT_PIXELS ? ` — up to ${entitlements.max_export_pixels.toLocaleString()}px` : ''}</option>
                  </select>
                </div>
              </div>
              {(project.layout.exportSettings.customWidth || 0) > 0 && (
                <div className="export-custom-size">
                  <div className="control-row inline-2">
                    <div>
                      <label htmlFor="f-width-px-5417">Width (px)</label>
                      <input id="f-width-px-5417"
                        type="number"
                        min="200"
                        max={entitlements.max_export_pixels}
                        step="50"
                        value={project.layout.exportSettings.customWidth || 0}
                        onChange={(e) => updateLayout({ exportSettings: { customWidth: Math.max(200, Math.min(entitlements.max_export_pixels, Math.round(Number(e.target.value) || 200))) } })}
                      />
                    </div>
                    <div>
                      <label htmlFor="f-height-px-5428">Height (px)</label>
                      <input id="f-height-px-5428"
                        type="number"
                        min="200"
                        max={entitlements.max_export_pixels}
                        step="50"
                        value={project.layout.exportSettings.customHeight || 0}
                        onChange={(e) => updateLayout({ exportSettings: { customHeight: Math.max(200, Math.min(entitlements.max_export_pixels, Math.round(Number(e.target.value) || 200))) } })}
                      />
                    </div>
                  </div>
                  <p className="export-custom-hint">The editing canvas matches this size — pan &amp; zoom to frame, then export at exactly {project.layout.exportSettings.customWidth || 0}×{project.layout.exportSettings.customHeight || 0}px.</p>
                </div>
              )}
              <label className="toggle-row">
                <input type="checkbox" checked={Boolean(project.layout.exportSettings.creditLink)} onChange={(e) => updateLayout({ exportSettings: { creditLink: e.target.checked } })} />
                <span>Add a &quot;Map: ExplorationMaps&quot; credit (a link in SVG and PDF)</span>
              </label>
            </div>
          </section>
          </>
        )}
      </Sidebar>

      <div className="editor-main">
        {localRecoveries.length > 0 && <React.Suspense fallback={null}>
          <LocalRecoveryNotice records={localRecoveries} onDismiss={() => setLocalRecoveries([])} />
        </React.Suspense>}
        {showStorageWarning && (
          <div className="storage-warning-banner">
            Local storage is getting full.{' '}
            <strong>Sign in</strong> to save projects to the cloud.
            <button className="storage-warning-dismiss" aria-label="Dismiss storage warning" onClick={() => setStorageWarningDismissed(true)}>✕</button>
          </div>
        )}
        {/* Claim-set qualifications, over the map itself. These maps are placed
            in NI 43-101 filings and investor decks, so a degraded state scope or
            a jurisdiction the app chose on the user's behalf has to be visible
            where the map is — not only in the search panel it came from. Not
            dismissible: it describes the data currently on the map. */}
        {claimProvenanceNotices.map((n) => (
          <div key={n.layerId} className={`claims-provenance-banner${n.severity === 'warning' ? ' claims-provenance-banner--warning' : ''}`} role={n.severity === 'warning' ? 'alert' : 'status'}>
            <strong>{n.title}</strong>
            <span>{n.detail}</span>
            <span className="claims-provenance-layer">Layer: {n.layerName}</span>
          </div>
        ))}
        {exportError && (
          <div className="ed-banner ed-banner--error" role="alert">
            {exportError}
            <button type="button" className="ui-btn ui-btn--sm" onClick={() => setExportError(null)}>Dismiss</button>
          </div>
        )}
        {mapTypeNudge && project.layers.length > 0 && !previewMode && !project.layout.onboardingLayoutSelected && (
          <React.Suspense fallback={null}>
            <MapTypeNudge onPick={pickMapTypeFromNudge} onDismiss={dismissMapTypeNudge} />
          </React.Suspense>
        )}
        {lookupCard && contentEntryRef.current && !mobileViewer && (
          <React.Suspense fallback={null}>
            <ClaimLookupCard
              project={project}
              layerIds={lookupCard.layerIds}
              returnTo={contentEntryRef.current.returnTo}
              signedIn={Boolean(user)}
              onEmailLink={(email, projectTitle) => sendMapLink(email, { context: 'lookup_card', projectTitle })}
              emptySearch={lastEmptySearch}
              onExport={() => handleExportClick('png')}
              onSearchAgain={() => {
                const last = project.layers.find((l) => l.id === lookupCard.layerIds[lookupCard.layerIds.length - 1]);
                setAddClaimsProvince(last?.provenance?.province || null);
                setAddClaimsModalPath('registry');
                setShowAddClaimsModal(true);
              }}
              onDismiss={() => { contentEntryRef.current = null; setLookupCard(null); }}
            />
          </React.Suspense>
        )}
        <div ref={mapViewportRef} className={`map-viewport${constrainedStageSize ? ' map-viewport--ratio-active' : ''}`}>
          {constrainedStageSize && (
            <div className="ratio-frame-badge">
              {activeRatio
                ? `${EXPORT_RATIOS[activeRatio].label} — ${EXPORT_RATIOS[activeRatio].description}`
                : `Custom — ${customExportW} × ${customExportH} px`}
            </div>
          )}
          <div
            ref={mapContainerRef}
            className={`map-stage${constrainedStageSize ? ' map-stage--ratio-constrained' : ''}`}
            data-theme={project.layout.themeId || 'modern_rounded'}
            data-template={project.layout.templateId || 'technical_results_v2'}
            data-title-accent-style={themeTokens.titleAccentStyle || 'top'}
            data-annotation-tool={annotationTool || ''}
            style={mapStageStyle}
          >
        <React.Suspense fallback={null}>
          <MapCanvas onReady={onMapReady} project={project} template={template} onFeatureClick={handleFeatureClick} onMapClick={handleMapClick} annotationToolRef={annotationToolRef} trimLayerId={trimLayerId} featureStyleLayerId={featureStyleLayerId} onOverlayError={handleOverlayError} zones={resolvedZones} legendItems={allLegendItems} />
        </React.Suspense>
        {mapReady && (
          <>
            <AnnotationOverlay
              map={leafletMapRef.current}
              markers={project.markers || []}
              ellipses={project.ellipses || []}
              polygons={project.polygons || []}
              pendingPolygon={pendingPolygonPoints}
              selectedMarkerId={selectedMarkerId}
              selectedEllipseId={selectedEllipseId}
              selectedPolygonId={selectedPolygonId}
              onSelectMarker={(id) => { setSelectedMarkerId(id); setSelectedEllipseId(null); setSelectedPolygonId(null); setSelectedFeature(null); }}
              onSelectEllipse={(id) => { setSelectedEllipseId(id); setSelectedMarkerId(null); setSelectedPolygonId(null); setSelectedFeature(null); }}
              onSelectPolygon={(id) => { setSelectedPolygonId(id); setSelectedEllipseId(null); setSelectedMarkerId(null); setSelectedFeature(null); }}
              onMoveMarker={updateMarker}
              onMoveEllipse={updateEllipse}
              onMoveLabelOffset={(id, offset) => updateMarker(id, { labelOffsetX: offset.x, labelOffsetY: offset.y })}
              onMoveEllipseLabelOffset={(id, offset) => updateEllipse(id, { labelOffsetX: offset.x, labelOffsetY: offset.y })}
              onMoveEllipseLabelAngle={(id, angle) => updateEllipse(id, { labelAngle: angle })}
              onMovePolygonLabel={(id, data) => {
                if ('angle' in data) {
                  updatePolygon(id, { labelAngle: data.angle });
                } else {
                  updatePolygon(id, { labelOffsetX: data.x, labelOffsetY: data.y });
                }
              }}
              labelFont={project.layout.fonts?.label}
              pendingDistanceP1={pendingDistanceP1}
              distanceLines={project.distanceLines || []}
              selectedDistanceLineId={selectedDistanceLineId}
              onSelectDistanceLine={setSelectedDistanceLineId}
              onRemoveDistanceLine={removeDistanceLine}
            />
            {project.drillPlan && (
              <React.Suspense fallback={null}>
                <DrillPlanOverlay map={leafletMapRef.current} plan={project.drillPlan} zones={resolvedZones} layout={project.layout} onChange={updateDrillPlan} />
              </React.Suspense>
            )}
            <CalloutsOverlay
              map={leafletMapRef.current}
              callouts={project.callouts}
              selectedCalloutId={selectedCalloutId}
              onSelect={(id) => { setSelectedCalloutId(id); setSelectedMarkerId(null); setSelectedEllipseId(null); setSelectedFeature(null); }}
              onMove={(id, offset) => updateCallout(id, { offset: { x: offset.x, y: offset.y }, isManualPosition: true })}
              onUpdate={updateCallout}
              onConflicts={setCalloutConflicts}
              fontFamily={project.layout.fonts?.callout}
              zones={resolvedZones}
              layout={project.layout}
            />
          </>
        )}

        <ShadeOverlay
          map={leafletMapRef.current}
          ellipses={project.ellipses || []}
          polygons={project.polygons || []}
        />

        <CoordinateFrameOverlay map={leafletMapRef.current} frame={mapFrame} stage={mapSize} />
        {(studio || project.layout.labelHalo) && sc('style')}

        {project.layout.templateId === 'ni_43101_technical' && (() => {
          const STRIP_H = technicalStripHeight(project.layout, mapSize?.width || 1000);
          const stripPos = project.layout.titleStripPosition || 'bottom';
          const stageH = mapSize?.height || 600;
          const stageW = mapSize?.width || 1000;
          const stripY = stripPos === 'bottom' ? stageH - STRIP_H : 0;
          const monoFont = "'Courier New', Courier, monospace";
          const fs = Math.max(0.7, Math.min(1.4, Number(project.layout.stripFontScale || 1)));
          // Exactly what the PNG and SVG exporters print, from the same resolver.
          const strip = resolveTitleStripFields(project.layout, {
            scaleText: formatScaleDenom(scaleDenomFromMap(leafletMapRef.current)),
            projectionText: autoProjectionName(leafletMapRef.current),
          });
          const missingStyle = { fontStyle: 'italic' };
          if (project.layout.technicalReportVersion === 1) return project.layout.showTitle === false ? null
            : <TechnicalReportStrip layout={project.layout} fields={strip} width={stageW} height={stageH} />;
          return (
            <>
              {/* Title strip */}
              <div style={{ position: 'absolute', left: 0, top: stripY, width: stageW, height: STRIP_H, background: '#fff', border: '1.5px solid #000', boxSizing: 'border-box', zIndex: 410, display: 'flex', fontFamily: monoFont }}>
                {/* Cell 0: Title */}
                <div style={{ flex: '0 0 45%', borderRight: '1px solid #000', padding: '6px 8px', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontSize: 8 * fs, fontWeight: 700, color: '#000', marginBottom: 2 }}>TITLE</div>
                  {strip.title && <div style={{ fontSize: 14 * fs, fontWeight: 700, fontFamily: 'Arial, sans-serif', color: '#000', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{strip.title}</div>}
                  {strip.subtitle && <div style={{ fontSize: 9 * fs, fontFamily: 'Arial, sans-serif', color: '#222', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{strip.subtitle}</div>}
                </div>
                {/* Cell 1: Scale / Projection */}
                <div style={{ flex: '0 0 20%', borderRight: '1px solid #000', padding: '6px 8px', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontSize: 7 * fs, fontWeight: 700, color: '#000', marginBottom: 1 }}>SCALE</div>
                  <div style={{ fontSize: 10 * fs, color: '#000', marginBottom: 4, ...(strip.missing.scale ? missingStyle : null) }}>{strip.scale}</div>
                  <div style={{ fontSize: 7 * fs, fontWeight: 700, color: '#000', marginBottom: 1 }}>PROJECTION</div>
                  <div style={{ fontSize: 8 * fs, color: '#000' }}>{strip.projection}</div>
                </div>
                {/* Cell 2: QP */}
                <div style={{ flex: '0 0 20%', borderRight: '1px solid #000', padding: '6px 8px', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontSize: 7 * fs, fontWeight: 700, color: '#000', marginBottom: 1 }}>QUALIFIED PERSON</div>
                  <div style={{ fontSize: 10 * fs, color: '#000', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', ...(strip.missing.qpName ? missingStyle : null) }}>{strip.qpName}</div>
                  {strip.qpCredentials && <div style={{ fontSize: 8 * fs, color: '#000' }}>{strip.qpCredentials}</div>}
                  {strip.companyName && <div style={{ fontSize: 7 * fs, color: '#444', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{strip.companyName}</div>}
                </div>
                {/* Cell 3: Figure */}
                <div style={{ flex: '0 0 15%', padding: '6px 8px', overflow: 'hidden', display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
                  <div style={{ fontSize: 7 * fs, fontWeight: 700, color: '#000', marginBottom: 1 }}>FIGURE</div>
                  <div style={{ fontSize: 12 * fs, fontWeight: 700, color: '#000', ...(strip.missing.figureNumber ? missingStyle : null) }}>{strip.figureNumber}</div>
                  <div style={{ fontSize: 8 * fs, color: '#000', ...(strip.missing.figureRevision ? missingStyle : null) }}>{strip.figureRevision}</div>
                  <div style={{ fontSize: 7 * fs, color: '#444', ...(strip.missing.date ? missingStyle : null) }}>{strip.date}</div>
                </div>
              </div>
            </>
          );
        })()}

        {project.layout.templateId === 'side_panel' && resolvedZones.sidebar?.width > 0 && (
          <div style={{
            position: 'absolute',
            top: resolvedZones.sidebar.top,
            left: resolvedZones.sidebar.left,
            width: resolvedZones.sidebar.width,
            height: resolvedZones.sidebar.height,
            background: 'var(--panel-fill, #ffffff)',
            borderLeft: '1.5px solid var(--panel-border, #d4deea)',
            zIndex: 4,
            pointerEvents: 'none',
          }} />
        )}

        {project.layout.templateId !== 'ni_43101_technical' && project.layout.showTitle !== false && <div className="template-zone" style={{ ...zoneStyle(resolvedZones.title), zIndex: 410, opacity: dragging?.id === 'title' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('title', project.layout.titleWidthPx ?? 520, project.layout.titleHeightPx ?? 92)}>
          <button className="panel-delete-btn" aria-label="Hide title" title="Hide title" onClick={() => updateLayout({ showTitle: false })}>×</button>
          {studio ? sc('title') : <div className={`template-card title-card${project.layout.titleTransparent ? ' panel--transparent' : ''}`}>
            {editingTitleField === 'title' ? (
              <input
                className="title-inline-input"
                autoFocus
                defaultValue={project.layout.title || ''}
                onBlur={(e) => { updateLayout({ title: e.target.value }); setLocalTitle(e.target.value); setEditingTitleField(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); }}
              />
            ) : (
              <h2 style={{ cursor: 'text', fontSize: Math.round(22 * (project.layout.titleFontScale ?? 1)) + 'px' }} title="Click to edit" onClick={() => setEditingTitleField('title')}>{project.layout.title}</h2>
            )}
            {editingTitleField === 'subtitle' ? (
              <input
                className="title-inline-input subtitle-inline-input"
                autoFocus
                defaultValue={project.layout.subtitle || ''}
                onBlur={(e) => { updateLayout({ subtitle: e.target.value }); setLocalSubtitle(e.target.value); setEditingTitleField(null); }}
                onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.target.blur(); }}
              />
            ) : (
              <p style={{ cursor: 'text', fontSize: Math.round(12 * (project.layout.titleFontScale ?? 1)) + 'px' }} title="Click to edit" onClick={() => setEditingTitleField('subtitle')}>{project.layout.subtitle}</p>
            )}
            {(() => {
              const meta = [project.layout.mapDate, project.layout.projectNumber, project.layout.mapScaleNote].filter(Boolean);
              return meta.length ? <div className="title-meta-row" style={{ fontSize: Math.round(10 * (project.layout.titleFontScale ?? 1)) + 'px' }}>{meta.join('  ·  ')}</div> : null;
            })()}
          </div>}
          {makeResizeHandles(project.layout.titleCorner || 'tl', {
            elemId: 'title', startW: project.layout.titleWidthPx ?? 520, startH: project.layout.titleHeightPx ?? 92,
            minW: 300, maxW: 800, minH: 60, maxH: 180,
            applyW: (w) => updateLayout({ titleWidthPx: w }), applyH: (h) => updateLayout({ titleHeightPx: h }),
          })}
        </div>}

        {allLegendItems.length && project.layout.showLegend !== false ? (
          <div className="template-zone" style={{ ...zoneStyle(resolvedZones.legend), opacity: dragging?.id === 'legend' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('legend', resolvedZones.legend?.width ?? project.layout.legendWidthPx ?? 300, project.layout.legendHeightPx ?? resolvedZones.legend?.height ?? 168)}>
            <button className="panel-delete-btn" aria-label="Hide legend" title="Hide legend" onClick={() => updateLayout({ showLegend: false })}>×</button>
            <div className={`template-card legend-card${project.layout.legendTransparent ? ' panel--transparent' : ''}`} data-compact={project.layout.legendCompact || undefined}>
              <div className="legend-header"><h3 style={{ fontSize: Math.round(15 * (project.layout.legendFontScale ?? 1)) + 'px' }}>{project.layout.legendTitle || 'Legend'}</h3></div>
              <div className="legend-list" style={{ fontSize: Math.round(13 * (project.layout.legendFontScale ?? 1)) + 'px' }}>
                {legendGroups.map((group) => (
                  <div key={group.heading || 'all'} className="legend-group">
                    {group.heading ? (
                      <div className="legend-group-title">
                        <LegendLabelEditable
                          label={group.heading}
                          onSave={(v) => { const next = renameLegendHeading(derivedLegendItems, project.layout, group.heading, v); if (next) updateLayout({ legendOverrides: next }); }}
                        />
                      </div>
                    ) : null}
                    {group.items.map((item) => (
                      <div
                        key={item.id}
                        className="legend-item legend-item-clickable"
                        onClick={() => { const lid = item.id.includes('::') ? item.id.slice(0, item.id.lastIndexOf('::')) : item.id; setSelectedLayerId(lid); }}
                      >
                        {item.type === 'points' ? (
                          <LegendPointSwatch style={item.style} size={item.swatchSize || 14} />
                        ) : item.type === 'line' ? (
                          <LegendLineSwatch style={item.style} fx={item.fx} />
                        ) : (
                          <LegendAreaSwatch style={item.style} fx={item.fx} />
                        )}
                        <LegendLabelEditable label={item.label} onSave={(val) => setDisplayLabel(item.id, val)} />
                      </div>
                    ))}
                  </div>
                ))}
              </div>
              {noteInLegend(project.layout, allLegendItems) && <div className="legend-note">{project.layout.footerText}</div>}
            </div>
            {makeResizeHandles(project.layout.legendCorner || 'bl', {
              elemId: 'legend', startW: resolvedZones.legend?.width ?? project.layout.legendWidthPx ?? 300, startH: project.layout.legendHeightPx ?? resolvedZones.legend?.height ?? 168,
              minW: 180, maxW: 480, minH: 60, maxH: 900,
              applyW: (w) => updateLayout({ legendWidthPx: w }), applyH: (h) => updateLayout({ legendHeightPx: h }),
            })}
          </div>
        ) : null}

        {project.layout.showNorthArrow !== false && resolvedZones.northArrow?.width > 0 && (
          <div className={`template-zone${project.layout.northArrowTransparent ? ' panel--transparent' : ''}`} style={{ ...zoneStyle(resolvedZones.northArrow), opacity: dragging?.id === 'northArrow' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('northArrow', resolvedZones.northArrow?.width ?? 80, project.layout.northArrowHeightPx ?? 100)}>
            <button className="panel-delete-btn" aria-label="Hide compass rose" title="Hide compass rose" onClick={() => updateLayout({ showNorthArrow: false })}>×</button>
            {studio ? sc('north') : <NorthArrow scale={project.layout.northArrowHeightPx ?? 100} style={project.layout.northArrowStyle || 'classic'} />}
            {makeResizeHandles(project.layout.northArrowCorner || 'br', {
              elemId: 'northArrow', startW: resolvedZones.northArrow?.width ?? 80, startH: project.layout.northArrowHeightPx ?? 100,
              minW: 40, maxW: 200, minH: 50, maxH: 200,
              applyW: null, applyH: (h) => updateLayout({ northArrowHeightPx: h }),
            })}
          </div>
        )}
        {project.layout.insetEnabled !== false && resolvedZones.inset?.width ? (
          <div className="template-zone" style={{ ...zoneStyle(resolvedZones.inset), opacity: dragging?.id === 'inset' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('inset', project.layout.insetWidthPx ?? 244, project.layout.insetHeightPx ?? 190)}>
            <button className="panel-delete-btn" aria-label="Hide inset map" title="Hide inset map" onClick={() => updateLayout({ insetEnabled: false })}>×</button>
            {studio ? sc('inset') : <LocatorInset layers={project.layers} layout={project.layout} insetMode={project.layout.insetMode} insetBasemap={project.layout.insetBasemap} insetImage={project.layout.insetImage} autoInsetRegion={project.layout.autoInsetRegion} insetTitle={project.layout.insetTitle} insetLabel={project.layout.insetLabel} mode={project.layout.mode} zone={{ width: '100%', height: '100%' }} regionFill={project.layout.insetRegionFill} regionStroke={project.layout.insetRegionStroke} bgFill={project.layout.insetBgFill} markerColor={project.layout.insetMarkerColor} />}
            {makeResizeHandles(project.layout.insetCorner || 'tr', {
              elemId: 'inset', startW: project.layout.insetWidthPx ?? 244, startH: project.layout.insetHeightPx ?? 190,
              minW: 100, maxW: 600, minH: 80, maxH: 500,
              applyW: (w) => updateLayout({ insetWidthPx: w }), applyH: (h) => updateLayout({ insetHeightPx: h }),
            })}
          </div>
        ) : null}
        {project.layout.showScaleBar !== false && resolvedZones.scaleBar?.height > 0 && (
          <div className={`template-zone${project.layout.scaleBarTransparent ? ' panel--transparent' : ''}`} style={{ ...zoneStyle(resolvedZones.scaleBar), width: project.layout.scaleBarWidthPx || resolvedZones.scaleBar?.width, opacity: dragging?.id === 'scaleBar' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('scaleBar', project.layout.scaleBarWidthPx || resolvedZones.scaleBar?.width || 160, scaleBarHeight(project.layout))}>
            {studio ? sc('scale') : <ScaleBar map={leafletMapRef.current} projection={!!project.layout.showProjectionLabel} projectionName={project.layout.projectionName} />}
            <button className="panel-delete-btn" aria-label="Hide scale bar" title="Hide scale bar" onClick={() => updateLayout({ showScaleBar: false })}>×</button>
            {makeResizeHandles(project.layout.scaleBarCorner || 'bl', {
              elemId: 'scaleBar', startW: project.layout.scaleBarWidthPx || resolvedZones.scaleBar?.width || 160, startH: scaleBarHeight(project.layout),
              minW: 80, maxW: 400, minH: 30, maxH: 100,
              applyW: (w) => updateLayout({ scaleBarWidthPx: w }), applyH: (h) => updateLayout({ scaleBarHeightPx: h }),
            })}
          </div>
        )}
        {project.layout.templateId !== 'ni_43101_technical' && project.layout.footerText && project.layout.footerEnabled !== false && !noteInLegend(project.layout, allLegendItems) ? (
          <div className="template-zone" style={{ ...zoneStyle(resolvedZones.footer), zIndex: 408, height: project.layout.footerHeightPx || resolvedZones.footer?.height, opacity: dragging?.id === 'footer' ? 0.3 : 1 }} onMouseDown={makeDragHandler('footer', resolvedZones.footer?.width ?? 260, project.layout.footerHeightPx || resolvedZones.footer?.height || 28)}>
            <div className="template-card footer-card">{project.layout.footerText}</div>
            <button className="panel-delete-btn" aria-label="Hide disclaimer" title="Hide disclaimer" onClick={() => updateLayout({ footerEnabled: false })}>×</button>
            {makeResizeHandles('bl', {
              elemId: 'footer', startW: resolvedZones.footer?.width ?? 260, startH: project.layout.footerHeightPx || resolvedZones.footer?.height || 28,
              minW: 80, maxW: 600, minH: 22, maxH: 200,
              applyW: null, applyH: (h) => updateLayout({ footerHeightPx: h }),
            })}
          </div>
        ) : null}
        {project.layout.logo && !atlasLockupLogo(project.layout) ? (
          <div className="template-zone" style={{ ...zoneStyle(resolvedZones.logo), opacity: dragging?.id === 'logo' ? 0.3 : 1, cursor: 'grab' }} onMouseDown={makeDragHandler('logo', project.layout.logoWidthPx ?? 168, project.layout.logoHeightPx ?? 74)}>
            <div className={`template-card logo-card${project.layout.logoTransparent ? ' panel--transparent' : ''}`}><img src={project.layout.logo} alt="Logo" style={{ opacity: project.layout.logoOpacity ?? 1 }} /></div>
            <button className="panel-delete-btn" aria-label="Remove logo" title="Remove logo" onClick={() => updateLayout({ logo: null })}>×</button>
            {makeResizeHandles(project.layout.logoCorner || 'tl', {
              elemId: 'logo', startW: project.layout.logoWidthPx ?? 168, startH: project.layout.logoHeightPx ?? 74,
              minW: 40, maxW: 400, minH: 20, maxH: 300,
              applyW: (w) => updateLayout({ logoWidthPx: w }), applyH: (h) => updateLayout({ logoHeightPx: h }),
            })}
          </div>
        ) : null}
        {selectedFeature && featureEditorPoint ? (
          <div className="drillhole-inline-editor" style={{ left: featureEditorPoint.left, top: featureEditorPoint.top }}>
            <div className="drillhole-inline-header" onPointerDown={startFeatureEditorDrag} title="Drag to move">
              <div className="drillhole-inline-title">{selectedFeature.layerName}</div>
              <button className="drillhole-inline-close" aria-label="Close drillhole editor" type="button" onClick={() => setSelectedFeature(null)}>×</button>
            </div>
            <div className="control-row">
              <label htmlFor="f-title-5807">Title</label>
              <input id="f-title-5807" value={selectedFeature.suggestedLabel} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, suggestedLabel: e.target.value }))} placeholder="Title" />
            </div>
            <div className="control-row">
              <label htmlFor="f-subtext-5811">Subtext</label>
              <textarea id="f-subtext-5811" className="callout-subtext-area" rows={2} value={selectedFeature.suggestedSubtext || ''} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, suggestedSubtext: e.target.value }))} placeholder="Results, one per line" />
            </div>
            <div className="drillhole-inline-row2">
              <div className="control-row">
                <label htmlFor="f-type-5816">Type</label>
                <select id="f-type-5816" value={selectedFeature.calloutType || 'leader'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, calloutType: e.target.value }))}>
                  {Object.entries(CALLOUT_TYPES).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </div>
            </div>
            {selectedFeature.calloutType === 'badge' && (
              <div className="drillhole-inline-row2">
                <div className="control-row">
                  <label htmlFor="f-chip-text-5825">Chip Text</label>
                  <input id="f-chip-text-5825" value={selectedFeature.badgeValue || ''} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, badgeValue: e.target.value }))} placeholder=">14 Moz" />
                </div>
                <div className="control-row">
                  <label htmlFor="f-chip-color-5829">Chip Color</label>
                  <ColorField id="f-chip-color-5829" value={selectedFeature.badgeColor || '#d97706'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, badgeColor: e.target.value }))} brandColors={brandColors} />
                </div>
              </div>
            )}
            <div className="drillhole-inline-row2">
              <div className="control-row">
                <label htmlFor="f-bg-5836">BG</label>
                <ColorField id="f-bg-5836" value={selectedFeature.style?.background || '#ffffff'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), background: e.target.value } }))} brandColors={brandColors} />
              </div>
              <div className="control-row">
                <label htmlFor="f-border-5840">Border</label>
                <ColorField id="f-border-5840" value={selectedFeature.style?.border || '#102640'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), border: e.target.value } }))} brandColors={brandColors} />
              </div>
              <div className="control-row">
                <label htmlFor="f-text-5844">Text</label>
                <ColorField id="f-text-5844" value={selectedFeature.style?.textColor || '#0f172a'} onChange={(e) => setSelectedFeature((prev) => ({ ...prev, style: { ...(prev.style || {}), textColor: e.target.value } }))} brandColors={brandColors} />
              </div>
            </div>
            {/Point$/.test(selectedFeature.feature?.geometry?.type || '') && pointStyleControls(selectedFeature.layerId, featureKey(selectedFeature.feature))}
            <button className="btn primary" style={{ width: '100%', marginTop: 8 }} type="button" onClick={addCalloutFromSelectedFeature}>Add Callout</button>
          </div>
        ) : null}
        {resizeGuides.map((g, i) => (
          <div key={i} className={`resize-guide resize-guide--${g.type}`} style={g.type === 'v' ? { left: g.pos } : { top: g.pos }} />
        ))}
        {/* Standard template: corner drop zone clusters + center crosshair guides */}
        {dragging && project.layout.templateId !== 'side_panel' && (
          <>
            <div className="canvas-drag-guide-v" />
            <div className="canvas-drag-guide-h" />
            {['tl','tr','bl','br'].map((corner) => {
              const isTop = corner[0] === 't';
              const hz = dragging.hoverZone;
              const isHov = (slot) => hz?.corner === corner && hz?.slot === slot;
              const slots = isTop
                ? [
                    { slot: 'first', label: 'Closest to corner' },
                    { slot: 'beside', label: 'Side by side' },
                    { slot: 'last',  label: 'Furthest in' },
                  ]
                : [
                    { slot: 'last',  label: 'Furthest in' },
                    { slot: 'beside', label: 'Side by side' },
                    { slot: 'first', label: 'Closest to corner' },
                  ];
              return (
                <div key={corner} className={`drop-zone-cluster drop-zone-cluster--${corner}`}>
                  {slots.map(({ slot, label }) => (
                    <div
                      key={slot}
                      className={`dzs dzs-${slot}${isHov(slot) ? ' dzs--hover' : ''}`}
                      data-corner={corner}
                      data-slot={slot}
                    >
                      {label}
                    </div>
                  ))}
                </div>
              );
            })}
          </>
        )}
        {/* Side panel template: grid cells + map area slot targets */}
        {dragging && project.layout.templateId === 'side_panel' && (() => {
          const sb = resolvedZonesRef.current?.sidebar || {};
          const sbLeft = sb.left ?? Math.round(mapSize.width * 0.72);
          const sbW = sb.width ?? Math.round(mapSize.width * 0.28);
          const innerW = sbW - 32;
          const colW = Math.floor((innerW - 8) / 2);
          const rowH = Math.floor((mapSize.height - 32) / 5);
          const elements = [];

          // Sidebar grid cells (shown for all SP_SIDEBAR_ELEMENTS drags)
          if (SP_SIDEBAR_ELEMENTS.includes(dragging.id)) {
            for (let r = 0; r < 5; r++) {
              const spanning = dragging.hoverGridSlot?.row === r && dragging.hoverGridSlot?.col === 'full';
              if (spanning) {
                // One cell across the row, so "this will span both columns" is
                // visible before the drop rather than discovered after it.
                elements.push(
                  <div key={`cell-${r}-full`}
                    className="sp-grid-cell sp-grid-cell--active"
                    style={{
                      left: sbLeft + 16,
                      top: 16 + r * (rowH + 6),
                      width: colW * 2 + 8,
                      height: rowH,
                    }} />
                );
                continue;
              }
              for (let c = 0; c < 2; c++) {
                const isHov = dragging.hoverGridSlot?.row === r && dragging.hoverGridSlot?.col === c;
                elements.push(
                  <div key={`cell-${r}-${c}`}
                    className={`sp-grid-cell${isHov ? ' sp-grid-cell--active' : ''}`}
                    style={{
                      left: sbLeft + 16 + c * (colW + 8),
                      top: 16 + r * (rowH + 6),
                      width: colW,
                      height: rowH,
                    }} />
                );
              }
            }
          }

          // Map area slots (for northArrow/scaleBar, and for non-sidebar SP elements)
          const showMapSlots = ['northArrow', 'scaleBar'].includes(dragging.id) || !SP_SIDEBAR_ELEMENTS.includes(dragging.id);
          if (showMapSlots) {
            const slots = Object.entries(mapSlotPositions(sbLeft, mapSize.height)).map(([key, pos]) => ({ id: key, ...pos }));
            const zW = dragging.ghostW || 80, zH = dragging.ghostH || 48;
            slots.forEach(s => {
              elements.push(
                <div key={s.id} className={`sp-map-slot${dragging.hoverMapSlot === s.id ? ' sp-map-slot--active' : ''}`}
                  style={{ left: s.left, top: s.top, width: zW, height: zH }} />
              );
            });
          }

          return elements;
        })()}
          </div>
        </div>
      </div>
      </div>
      {dragging && (
        <div className="drag-ghost" style={{
          // The ghost follows the pointer outside the (scaled) stage.
          width: (dragging.ghostW || 0) * (constrainedStageSize?.scale || 1),
          height: (dragging.ghostH || 0) * (constrainedStageSize?.scale || 1),
        }} />
      )}
      {/* Save conflict — another tab or device changed this project. The
          user chooses; we never silently pick a winner (audit P1-01). */}
      {saveConflict && (
        <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="conflict-title">
          <div className="modal-panel auth-modal">
            <h2 className="auth-modal-title" id="conflict-title">This project changed elsewhere</h2>
            <p className="auth-modal-sub">
              “{saveConflict.name}” was saved in another tab or on another device after you opened it.
              Saving now would overwrite that version.
            </p>
            <div className="export-hd-actions">
              <button
                className="btn primary"
                type="button"
                autoFocus
                onClick={async () => {
                  // Take the other version: reload it and discard local edits.
                  try {
                    const full = await loadCloudProject(projectId);
                    saveCoordRef.current.switchWorkspace();
                    resetHistory();
                    setProject(full.payload);
                    projectRevisionRef.current = full.revision ?? null;
                    rememberCloudRevision(projectId, full.revision);
                    lastSavedSnapshotRef.current = JSON.stringify(full.payload);
                    setIsDirty(false);
                    setUploadStatus({ type: 'success', message: 'Reloaded the newer version from the cloud.' });
                  } catch (e) {
                    setUploadStatus({ type: 'error', message: `Couldn't reload: ${e.message}` });
                  }
                  setSaveConflict(null);
                }}
              >Reload the newer version</button>
              <button
                className="btn"
                type="button"
                onClick={async () => {
                  // Keep both: save these edits as a separate project.
                  setSaveConflict(null);
                  const copyName = `${saveConflict.name} (this device)`;
                  // Guarded like every other save: edits made while this is
                  // in flight stay dirty, and opening another map meanwhile
                  // must not re-point THAT map at this copy.
                  const snapshot = JSON.stringify(project);
                  const payloadToSave = project;
                  const ticket = saveCoordRef.current.begin();
                  const outcome = await saveCoordRef.current.serialize(() => runGuardedSave({
                    ticket,
                    snapshot,
                    doSave: () => saveCloudProject({ id: null, name: copyName, payload: payloadToSave }),
                    getCurrentSerialized: () => lastSerializedRef.current,
                    onSaved: (r) => { projectRevisionRef.current = r?.revision ?? 1; lastSavedSnapshotRef.current = snapshot; setIsDirty(false); },
                    onMismatch: (r) => { projectRevisionRef.current = r?.revision ?? 1; lastSavedSnapshotRef.current = snapshot; },
                    onError: (e) => setUploadStatus({ type: 'error', message: `Couldn't save a copy: ${e.message}` }),
                  }));
                  if ((outcome.status === 'saved' || outcome.status === 'saved-but-dirty') && ticket.stillCurrent()) {
                    setProjectId(outcome.result.id);
                    setProjectName(copyName);
                    listCloudProjects().then(setRecentProjects).catch(() => {});
                    setUploadStatus({ type: 'success', message: `Saved your version separately as “${copyName}”.` });
                  }
                }}
              >Save mine as a copy</button>
              <button
                className="export-hd-skip"
                type="button"
                onClick={async () => {
                  // Deliberate overwrite: null expectation skips the check.
                  setSaveConflict(null);
                  const snapshot = JSON.stringify(project);
                  const payloadToSave = project;
                  const targetId = projectId;
                  const ticket = saveCoordRef.current.begin();
                  const outcome = await saveCoordRef.current.serialize(() => runGuardedSave({
                    ticket,
                    snapshot,
                    doSave: () => saveCloudProject({ id: targetId, name: currentMapName, payload: payloadToSave, expectedRevision: null }),
                    getCurrentSerialized: () => lastSerializedRef.current,
                    onSaved: (r) => { projectRevisionRef.current = r?.revision ?? null; updateDraftBaseRevision(targetId, r?.revision); lastSavedSnapshotRef.current = snapshot; setIsDirty(false); },
                    onMismatch: (r) => { projectRevisionRef.current = r?.revision ?? null; updateDraftBaseRevision(targetId, r?.revision); lastSavedSnapshotRef.current = snapshot; },
                    onError: (e) => setUploadStatus({ type: 'error', message: `Overwrite failed: ${e.message}` }),
                  }));
                  if (outcome.status === 'saved' || outcome.status === 'saved-but-dirty') {
                    setUploadStatus({ type: 'success', message: 'Overwrote the cloud version with this one.' });
                  }
                }}
              >Overwrite with mine</button>
            </div>
          </div>
        </div>
      )}

      {/* Brand Kit Manager Modal */}
      {showBrandKitManager && (
        <BrandKitStudio
          onClose={() => setShowBrandKitManager(false)}
          isAuthed={!!user}
          kits={cloudTemplates}
          brandColors={brandColors}
          project={project}
          onReload={() => listBrandKits().then(setCloudTemplates).catch(() => {})}
          entitlements={entitlements}
          onRequestUpgrade={(feature) => {
            trackEvent('pro_gate_shown', { feature, tier, signedIn: Boolean(user) }, user?.id);
            setShowBrandKitManager(false);
            setUpgradeReason('brand_kit');
          }}
          applyToProject={(config, mode, kit) => {
            setShowBrandKitManager(false);
            if (kit) { applyKitToMap(kit, mode); return; }
            const newLayout = applyBrandKitConfig(config || {}, project.layout);
            updateLayout(Object.fromEntries(Object.entries(newLayout).filter(([k]) => newLayout[k] !== project.layout[k])));
            setUploadStatus({ type: 'success', message: 'Brand kit applied to your map.' });
          }}
        />
      )}

      {showRecentProjects ? (
        <RecentProjectsModal
          entries={recentProjects}
          currentProjectId={projectId}
          onOpen={(entry) => { openProjectFromRecent(entry); setShowRecentProjects(false); }}
          onRename={(id, newName) => {
            if (user) {
              renameCloudProject(id, newName).then((r) => {
                if (id === projectIdRef.current && r?.revision != null) { projectRevisionRef.current = r.revision; updateDraftBaseRevision(id, r.revision); }
                return listCloudProjects().then(setRecentProjects);
              }).catch(() => {});
            } else {
              renameProjectRecord(id, newName);
              setRecentProjects(listProjects());
            }
            if (id === projectId) setProjectName(newName);
          }}
          onDelete={(id) => {
            if (user) {
              deleteCloudProject(id).then(() => listCloudProjects().then(setRecentProjects)).catch(() => {});
            } else {
              deleteProjectRecord(id);
              setRecentProjects(listProjects());
            }
            if (id === projectId) { setProjectId(null); clearActiveProjectContext(); }
          }}
          onClose={() => setShowRecentProjects(false)}
        />
      ) : null}
      <React.Suspense fallback={null}>
        {showAddClaimsModal && (
          <AddClaimsModal
            defaultPath={addClaimsModalPath}
            initialProvince={addClaimsProvince}
            initialQuery={addClaimsQuery}
            autoSearch={addClaimsAutoSearch}
            initialMode={addClaimsMode}
            onSearchNear={searchClaimsNear}
            onPickArea={pickClaimsArea}
            onEmptySearch={setLastEmptySearch}
            onClose={() => {
              closeAddClaimsModal();
              // Closed with or without a result: a lookup visitor keeps a card
              // on the map saying what they found, or how to search.
              if (contentEntryRef.current) setLookupCard((c) => c || { layerIds: [] });
            }}
            onCSVFile={(file) => {
              setShowAddClaimsModal(false);
              setAddClaimsModalPath(null);
              handleUploadFile(file);
            }}
            onImport={(geojson, name, provenance, source = 'registry') => {
              const added = addGeoJSONAsLayer(geojson, `${name}.geojson`, source, provenance, 'claims');
              if (source === 'registry' && !mobileViewerOffRef.current && isPhoneDevice()) {
                added.then((id) => { if (id) setMobileViewer((v) => (v ? { ...v, layerIds: [...v.layerIds, id] } : { source: 'search', layerIds: [id] })); }).catch(() => {});
              } else if (source === 'registry' && contentEntryRef.current) {
                added.then((id) => { if (id) setLookupCard((c) => ({ layerIds: [...(c?.layerIds || []), id] })); }).catch(() => {});
              }
              // A company search imports one layer per group; one bad group
              // must not fail silently (or stop the others).
              added.catch((err) => {
                trackEvent('claims_import_failed', { source, message: String(err?.message || err).slice(0, 200) }, user?.id);
                setUploadStatus({ type: 'error', message: `Couldn't add "${name}" to the map (${err?.message || 'unknown error'}). Any other groups were added.` });
              });
              setShowAddClaimsModal(false);
              setAddClaimsModalPath(null);
              if (screen !== 'editor') setScreen('editor');
            }}
          />
        )}
        {upgradeReason && (
          <UpgradeModal
            reason={upgradeReason}
            onClose={() => {
              setUpgradeReason(null);
              try { sessionStorage.removeItem('em_pro_gate_export_format'); } catch { /* noop */ }
            }}
            onNeedSignIn={() => {
              setUpgradeReason(null);
              try { sessionStorage.removeItem('em_pro_gate_export_format'); } catch { /* noop */ }
              setScreen('account');
            }}
          />
        )}
        {freeVectorOffer && (
          <FreeVectorOfferModal
            {...freeVectorOffer}
            defaultEmail={getLastLeadEmail() || ''}
            link={freeVectorLink}
            onSendLink={sendFreeVectorLink}
            onUseCredit={spendFreeVector}
            onSeePro={() => {
              setFreeVectorOffer(null);
              setUpgradeReason('export');
              try { sessionStorage.setItem('em_pro_gate_export_format', freeVectorOffer.format); } catch { /* noop */ }
            }}
            onClose={() => {
              if (freeVectorOffer.returning) clearFreeVectorExport();
              setFreeVectorOffer(null);
            }}
          />
        )}
        {fullResOffer && (
          <FullResOfferModal
            {...fullResOffer}
            defaultEmail={getLastLeadEmail() || ''}
            link={fullResLink}
            onSendLink={sendFullResLink}
            onUseCredit={spendFullResCredit}
            onSeePro={() => { setFullResOffer(null); setUpgradeReason('export_resolution'); }}
            onClose={() => {
              // Declined after the round trip: the account keeps its export
              // for the next time an export hits the cap.
              if (fullResOffer.returning) clearFullResExport();
              setFullResOffer(null);
            }}
          />
        )}
        {preflight && (
          <PublicationCheck
            diagnostics={preflight.diagnostics}
            onClose={() => setPreflight(null)}
            onExport={() => { setPreflight(null); handleExport(preflight.format, { ...preflight.extraOptions, preflightOk: true }); }}
            onFix={async (d) => {
              const { applyFix } = await import('../shared/disclosure.js');
              updateLayout(applyFix(project.layout, d.fix));
              setPreflight((p) => p && { ...p, diagnostics: p.diagnostics.filter((x) => x !== d) });
            }}
          />
        )}
        {showExportModal ? (
          <ExportHDModal
            format={pendingExportFormat}
            activeRatio={activeRatio}
            isSignedIn={Boolean(user)}
            userEmail={user?.email || ''}
            cleanExport={entitlements.clean_export}
            maxExportPixels={entitlements.max_export_pixels}
            onConfirm={handleExportModalConfirm}
            onWithWatermark={handleExportModalWithWatermark}
            onClose={() => setShowExportModal(false)}
          />
        ) : null}
        {showHelpModal && <HowToUseModal onClose={() => setShowHelpModal(false)} />}
      </React.Suspense>
      {claimPrompt && !user && (
        <AuthModal
          onClose={() => setClaimPrompt(null)}
          context={claimPrompt.loaded
            ? `Save a copy of the ${claimPrompt.company} map to a free account. Customize it and download a PNG with credit. Pro removes the credit.`
            : `Create a free account to build and save your ${claimPrompt.company} map. Free PNG exports include credit; Pro removes it.`}
        />
      )}
      {showPostExportSignup && !user && (
        <div className="post-export-toast" role="status">
          <div className="post-export-toast-body">
            <strong>Map exported.</strong> Create a free account to save it and reuse your branding next time — no password.
          </div>
          <div className="post-export-toast-actions">
            <button className="btn compact primary" type="button" onClick={() => { setShowPostExportSignup(false); requestAccountSave(); }}>Save to account</button>
            <button className="post-export-toast-dismiss" type="button" onClick={() => setShowPostExportSignup(false)} aria-label="Dismiss">✕</button>
          </div>
        </div>
      )}
      {showAuthFromGate && <AuthModal resumeEditor onClose={() => setShowAuthFromGate(false)} context="Sign in on this device to save your map to your account. Once it is saved, you can open it from your dashboard on desktop." />}
      {saveAsName != null && <React.Suspense fallback={null}>
        <NameDialog title="Save as a new map" label="Map name" initialValue={saveAsName} onSubmit={saveAsProject} onClose={() => setSaveAsName(null)} />
      </React.Suspense>}
      {showShareModal && (
        <div className="modal-backdrop" onClick={() => setShowShareModal(false)}>
          <div className="share-modal" onClick={e => e.stopPropagation()}>
            <button className="export-hd-close" aria-label="Close sharing dialog" onClick={() => setShowShareModal(false)}>✕</button>
            <div className="share-modal-icon-wrap">
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <circle cx="18" cy="5" r="3"/><circle cx="6" cy="12" r="3"/><circle cx="18" cy="19" r="3"/>
                <line x1="8.59" y1="13.51" x2="15.42" y2="17.49"/><line x1="15.41" y1="6.51" x2="8.59" y2="10.49"/>
              </svg>
            </div>
            <h3 className="share-modal-title">Share Map</h3>
            {!shareUrl ? (
              <>
                <p className="share-modal-desc">Create a public read-only link — anyone can view your map without an account.</p>
                <button
                  className="share-generate-btn"
                  disabled={shareLoading}
                  onClick={async () => {
                    setShareLoading(true);
                    setShareElapsed(0);
                    shareElapsedRef.current = setInterval(() => setShareElapsed(s => s + 1), 1000);
                    try {
                      // Bake visible nearby claims into layers so recipients see them
                      const shareLayers = layersWithNearbyClaims(project);
                      const shareProject = shareLayers === project.layers ? project : { ...project, layers: shareLayers };
                      const id = await shareMap(shareProject);
                      const base = window.location.origin;
                      // No ?ref: the share id is already a unique opaque token,
                      // so share_viewed/share_forked join back to share_created
                      // on mapId alone. Embedding the sharer's live session id
                      // in a durable public URL correlated their analytics
                      // identity to anyone who ever saw the link (audit P1-06).
                      setShareUrl(`${base}/map/${id}`);
                      trackEvent('share_created', { mapId: id }, user?.id);
                    } catch (e) {
                      // The editor's error banner, not alert(), which blocks the page.
                      setShowShareModal(false);
                      setExportError(`Failed to create share link: ${e.message}`);
                    } finally {
                      clearInterval(shareElapsedRef.current);
                      setShareLoading(false);
                    }
                  }}
                >
                  {shareLoading ? (
                    <span className="share-loading-state">
                      <span className="share-spinner" />
                      <span>Creating link… {shareElapsed > 0 ? `${shareElapsed}s` : ''}</span>
                    </span>
                  ) : 'Generate Share Link'}
                </button>
              </>
            ) : (
              <>
                <p className="share-modal-desc">Anyone with this link can view your map (read-only).</p>
                <div className="share-url-row">
                  <input readOnly value={shareUrl} className="share-url-input" onFocus={e => e.target.select()} />
                  <button
                    className={`share-copy-btn${linkCopied ? ' copied' : ''}`}
                    onClick={() => navigator.clipboard.writeText(shareUrl).then(() => {
                      setLinkCopied(true);
                      setTimeout(() => setLinkCopied(false), 2000);
                    }).catch(() => {})}
                  >{linkCopied ? '✓ Copied!' : 'Copy'}</button>
                </div>
                <p className="share-note">This link is permanent. Viewers see the map exactly as it is now.</p>
              </>
            )}
            <button type="button" className="share-embed-link" onClick={() => { setShowShareModal(false); setShowEmbedDialog(true); }}>
              Embed a live map on your website{entitlements.live_embed || (projectHome && !projectHome.readOnly && projectHome.orgPlan !== 'free') ? '' : ' (Pro)'}
            </button>
          </div>
        </div>
      )}
      {showEmbedDialog && <React.Suspense fallback={null}>
        <EmbedCodeDialog
          projectId={user ? projectId : null}
          canPublish={Boolean(user && projectId && !projectHome?.readOnly)}
          entitlements={entitlements}
          workspacePaid={Boolean(projectHome && !projectHome.readOnly && projectHome.orgPlan !== 'free')}
          title={project.layout?.title}
          getState={() => ({ ...project, layers: layersWithNearbyClaims(project) })}
          onUpgrade={(reason) => { setShowEmbedDialog(false); setUpgradeReason(reason); }}
          onClose={() => setShowEmbedDialog(false)}
        />
      </React.Suspense>}
      <React.Suspense fallback={null}>
        {rasterPlacement ? (
          <RasterPlacementModal
            key={rasterPlacement.image.name}
            image={rasterPlacement.image}
            initialBounds={rasterPlacement.initialBounds}
            initialCrs={rasterPlacement.initialCrs}
            mapCenter={(() => { try { const c = leafletMapRef.current?.getCenter(); return c ? { lat: c.lat, lng: c.lng } : null; } catch { return null; } })()}
            onImport={(bounds, opacity) => {
              const { image, layerId, uploadQueue } = rasterPlacement;
              if (uploadQueue && !uploadQueue.ticket.stillCurrent()) return;
              setRasterPlacement(null);
              if (layerId) {
                updateLayer(layerId, { raster: { ...(project.layers.find((l) => l.id === layerId)?.raster || {}), bounds, opacity } });
              } else {
                addRasterLayer(image, bounds, opacity);
              }
              finishUploadStep(uploadQueue, true);
            }}
            onClose={() => { finishUploadStep(rasterPlacement.uploadQueue, false); setRasterPlacement(null); }}
            onGeoreference={() => { setFigureImport({ source: rasterPlacement.image, uploadQueue: rasterPlacement.uploadQueue }); setRasterPlacement(null); }}
          />
        ) : null}
        {figureImport ? (
          <FigureImport
            key={figureImport.source?.name || figureImport.layerId || 'new'}
            source={figureImport.source}
            existing={project.layers.find((l) => l.id === figureImport.layerId)}
            map={leafletMapRef.current}
            setProject={(update) => { if (!figureImport.uploadQueue || figureImport.uploadQueue.ticket.stillCurrent()) setProject(update); }}
            onClose={(id) => { finishUploadStep(figureImport.uploadQueue, !!id); setFigureImport(null); if (id) setSelectedLayerId(id); }}
          />
        ) : null}
        {csvMappingData ? (
          <ColumnMapperModal
            key={csvMappingData.filename}
            headers={csvMappingData.headers}
            rows={csvMappingData.rows}
            filename={csvMappingData.filename}
            guesses={csvMappingData.guesses}
            hint={csvMappingData.hint}
            onImport={async (geojson) => {
              const queue = csvMappingData.uploadQueue;
              if (queue && !queue.ticket.stillCurrent()) return;
              setCsvMappingData(null);
              try {
                await addGeoJSONAsLayer(geojson, csvMappingData.filename, 'csv');
                if (queue && geojson.meta?.skippedRows) queue.warnings.push(`${csvMappingData.filename}: ${geojson.meta.skippedRows} rows skipped (missing or invalid coordinates).`);
                if (screen !== 'editor') setScreen('editor');
                finishUploadStep(queue, true);
              } catch (err) {
                if (queue) queue.error = err;
                finishUploadStep(queue, false);
                setUploadStatus({ type: 'error', message: `Import failed: ${err.message}` });
              }
            }}
            onClose={() => { finishUploadStep(csvMappingData.uploadQueue, false); setCsvMappingData(null); }}
          />
        ) : null}
      </React.Suspense>
    </div>
  );
}
