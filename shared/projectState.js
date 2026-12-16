export const ROLE_LABELS = {
  claims: 'Claims',
  drillholes: 'Drillholes',
  rock_samples: 'Rock Samples',
  soil_samples: 'Soil Samples',
  target_areas: 'Target Areas',
  anomalies: 'Anomalies',
  faults_structures: 'Faults / Structures',
  roads_access: 'Roads / Access',
  rivers_water: 'Rivers / Water',
  labels: 'Labels',
  sampling_extent: 'Sampling Extent',
  other: 'Other / Unassigned',
};

export const POINT_ROLES = new Set([
  'drillholes',
  'rock_samples',
  'soil_samples',
]);

export const TEMPLATE_MODES = {
  project_overview: 'Regional Location Map',
  regional_claims: 'Claims Map',
  drill_plan: 'Exploration & Drill Map',
  target_anomaly: 'Target Generation Map',
  access_location: 'Infrastructure Map',
};

export const INSET_MODES = {
  province_state: 'Province / State',
  country: 'Country',
  regional_district: 'Regional',
  secondary_zoom: 'Secondary Zoom',
  satellite_locator: 'Satellite Locator',
  custom_image: 'Uploaded Inset',
};

export const CALLOUT_TYPES = {
  plain: 'Plain Label',
  leader: 'Leader Label',
  boxed: 'Boxed Annotation',
  badge: 'Badge Label',
  tag: 'Result Tag',
};

export const MAP_TYPES = {
  investor: {
    label: 'Investor / presentation map',
    note: 'Property in district context for decks and news releases.',
    templateId: 'technical_results_v2', mode: 'project_overview', themeId: 'atlas', legacyThemeIds: ['investor_clean'],
  },
  claims: {
    label: 'Property & Neighbours',
    note: 'A ready-to-refine property map using supplied labels and company branding.',
    templateId: 'technical_results_v2', mode: 'regional_claims', themeId: 'atlas', legacyThemeIds: ['investor_clean'],
  },
  drill: {
    label: 'Exploration & Drill',
    note: 'Supplied drilling, samples and targets with a branded technical rail.',
    templateId: 'side_panel', mode: 'drill_plan', themeId: 'technical_sharp',
  },
  infrastructure: {
    label: 'Location & Access',
    note: 'Regional project context and supplied access routes, coordinated with your brand.',
    templateId: 'technical_results_v2', mode: 'access_location', themeId: 'atlas', legacyThemeIds: ['investor_clean'],
  },
  ni_43101: {
    label: 'NI 43-101 figure',
    note: 'Coordinate frame and technical title block for a report.',
    templateId: 'ni_43101_technical', mode: 'project_overview', themeId: 'ni_43101',
  },
};

// The theme new maps start in. A saved map carries its own themeId; one saved without any reads as the old
// default (investor_clean) wherever a theme is resolved.
export const DEFAULT_THEME_ID = 'atlas';

export function mapTypeOf(layout) {
  const templateId = layout?.templateId || 'technical_results_v2';
  const themeId = layout?.themeId || 'investor_clean';
  const mode = layout?.mode || 'project_overview';
  // A map made before Atlas became these types' theme still reads as its type.
  const hit = Object.entries(MAP_TYPES).find(([, t]) =>
    t.templateId === templateId && t.mode === mode && (t.themeId === themeId || t.legacyThemeIds?.includes(themeId)));
  return hit ? hit[0] : 'custom';
}

export const TEMPLATE_THEMES = {
  atlas: 'Atlas',
  investor_clean: 'Clean',
  technical_sharp: 'Technical',
  modern_dark: 'Dark',
  warm_terrain: 'Warm',
  studio: 'Studio',
};

export const FONT_OPTIONS = {
  Inter: 'Inter',
  Roboto: 'Roboto',
  'Open Sans': 'Open Sans',
  Montserrat: 'Montserrat',
  Lato: 'Lato',
};

export function createInitialProjectState() {
  return {
    layers: [],
    layout: {
      title: 'Project Map',
      subtitle: 'Technical Results',
      basemap: 'light',
      blankBg: '#ffffff',
      templateId: 'technical_results_v2',
      themeId: DEFAULT_THEME_ID,
      mode: 'project_overview',
      compositionPreset: 'balanced',
      insetMode: 'province_state',
      insetEnabled: true,
      insetSize: 'medium',
      primaryLayerId: null,
      frameVersion: 0,
      logo: null,
      logoScale: 1,
      insetImage: null,
      autoInsetRegion: null,
      insetTitle: 'Project Locator',
      insetLabel: '',
      legendItems: [],
      legendMode: 'auto',
      titleWidth: 'standard',
      footerText: '',
      footerEnabled: true,
      showNorthArrow: true,
      showScaleBar: true,
      regionHighlights: [],
      legendTitle: 'Legend',
      mapDate: '',
      projectNumber: '',
      mapScaleNote: '',
      referenceOverlays: {
        geology: false,
        context: false,
        labels: false,
        rail: false,
      },
      referenceOpacity: 0.65,
      zoomPercent: 100,
      zoomDelta: 0,
      accentColor: null,
      titleBgColor: null,
      titleFgColor: null,
      panelBgColor: null,
      panelFgColor: null,
      logoCorner: 'tl',
      legendCorner: 'bl',
      insetCorner: 'tr',
      titleCorner: 'tl',
      scaleBarCorner: 'bl',
      northArrowCorner: 'br',
      cornerOrder: ['title', 'logo', 'inset', 'northArrow', 'scaleBar', 'legend'],
      cornerLayout: null,
      sidePanelPositions: {},
      sidePanelOrder: ['logo', 'title', 'legend', 'inset'],
      sidePanelGrid: ['logo', 'title', 'legend', 'inset', 'footer'],
      scaleBarHeightPx: 48,
      insetRegionFill: null,
      insetRegionStroke: null,
      insetBgFill: null,
      insetMarkerColor: null,
      northArrowHeightPx: 100,
      northArrowStyle: 'classic',
      northArrowTransparent: true,
      scaleBarTransparent: true,
      cornerRadius: null,
      insetAspectRatio: null,
      safeMargins: { top: 18, right: 18, bottom: 18, left: 18 },
      markerDefaults: { type: 'circle', color: '#d97706', size: 18, label: '' },
      zoneDefaults: { width: 90, height: 56, rotation: -18, color: '#dc2626', dashed: true, label: '' },
      fonts: {
        title: 'Inter',
        legend: 'Inter',
        callout: 'Inter',
        label: 'Inter',
        footer: 'Inter',
      },
      legendFontScale: 1,
      titleFontScale: 1,
      titleSize: 'standard',
      titleHeightPx: 92,
      titleWidthPx: 520,
      titleTransparent: false,
      legendWidth: 'standard',
      legendWidthPx: 300,
      legendHeightPx: null,
      // New maps fit the legend to its entries; a saved map without the field keeps
      // the older, roomier estimate until "Fit to entries" is ticked.
      legendFit: true,
      legendTransparent: false,
      logoWidthPx: 168,
      logoHeightPx: 74,
      logoTransparent: true,
      insetWidthPx: 244,
      insetHeightPx: 190,
      // Scored callout layout (src/utils/calloutScorer.js). New projects only:
      // a saved project without the field keeps the legacy placement, and one
      // saved with 2 keeps layout 2's, until the user runs Auto-arrange. 3 adds
      // ID labels (hole IDs) placed at their own collar.
      layoutAlgorithm: 3,
      exportSettings: {
        pixelRatio: 2,
        filename: 'exploration-maps-export',
      },
    },
    callouts: [],
    markers: [],
    ellipses: [],
    polygons: [],
    distanceLines: [],
    ratioMapStates: {},
    mapView: null,
    areaClaims: null,
  };
}
