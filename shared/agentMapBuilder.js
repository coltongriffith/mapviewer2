import { createInitialProjectState, MAP_TYPES, FONT_OPTIONS } from './projectState.js';
import { applyRoleToLayer, inferRoleFromLayer } from './mapPresets.js';
import { AGENT_OVERLAYS, AGENT_JURISDICTIONS } from './agentSchema.js';
import { claimCentroid, claimGroups, claimHolder, claimSummary } from './claimData.js';

function id() {
  if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
  return `agent-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

function safeFilename(value) {
  return String(value || 'exploration-maps-export')
    .normalize('NFKD')
    .replace(/[^a-zA-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .toLowerCase()
    .slice(0, 100) || 'exploration-maps-export';
}

function detectKind(featureCollection) {
  const first = featureCollection?.features?.find((f) => f?.geometry?.type);
  return first && ['Point', 'MultiPoint'].includes(first.geometry.type) ? 'points' : 'geojson';
}

function referenceOverlays(include = []) {
  const next = { geology: false, context: false, labels: false, rail: false };
  for (const requested of include) {
    const key = AGENT_OVERLAYS[requested];
    if (key) next[key] = true;
  }
  return next;
}

const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);

/**
 * Where to name each neighbouring holder: on one of its own claims, clear of
 * the subject's ground and of the labels already placed. Biggest holders first.
 */
function holderLabelSpots(groups, subject, max) {
  const centres = subject.map(claimCentroid).filter(Boolean);
  // One latitude for the whole map, so distances compare.
  const scale = Math.cos((centres[0]?.lat || 0) * Math.PI / 180);
  const flat = (p) => ({ x: p.lng * scale, y: p.lat });
  const own = centres.map(flat);
  const xs = own.map((p) => p.x), ys = own.map((p) => p.y);
  const span = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys), 0.02);
  const middle = { x: (Math.max(...xs) + Math.min(...xs)) / 2, y: (Math.max(...ys) + Math.min(...ys)) / 2 };
  const placed = [];
  // Companies before private holders ("SURNAME, GIVEN NAMES"), then by claims held.
  const person = (name) => /^[^,\d]+, [^,\d]+$/.test(name) && !/\b(inc|ltd|corp|llc|limited|company|co)\b/i.test(name);
  for (const [holder, features] of [...groups].sort((a, b) => person(a[0]) - person(b[0]) || b[1].length - a[1].length)) {
    if (placed.length >= max) break;
    const spot = features.map(claimCentroid).filter(Boolean)
      .map((anchor) => ({ anchor, at: flat(anchor) }))
      // The name is centred on the spot: keep its whole width off the subject.
      .filter(({ at }) => own.every((p) => Math.abs(p.y - at.y) > span * 0.06 || Math.abs(p.x - at.x) > span * 0.17)
        // Text runs along a line, so labels need more room sideways than up and down.
        && placed.every((q) => Math.abs(q.at.y - at.y) > span * 0.08 || Math.abs(q.at.x - at.x) > span * 0.5))
      .sort((a, b) => apart(a.at, middle) - apart(b.at, middle))[0];
    if (spot) placed.push({ holder, ...spot });
  }
  return placed;
}

// "VIZSLA COPPER CORP." reads as "Vizsla Copper Corp." on the map.
function holderName(value) {
  const name = String(value).replace(/\s+/g, ' ').trim();
  if (name !== name.toUpperCase()) return name;
  return name.toLowerCase().replace(/(^|[\s\-(&/.'])([a-z])/g, (_, before, letter) => before + letter.toUpperCase())
    // Initials: KSM, NV, BC, LLC. "Ltd" is the one common word with no vowel.
    .replace(/\b(Usa|Ulc|(?!Ltd\b)[B-DF-HJ-NP-TV-XZ][b-df-hj-np-tv-xz]{1,3})\b/g, (word) => word.toUpperCase());
}

export function createAgentMapProject(input, {
  featureCollection,
  neighbours = null,
  source = null,
  sourceMeta = null,
  extraLayers = [],
  // A company search can return projects hundreds of km apart. Frame the largest
  // and keep the rest on the map, so the first view is a property, not a province.
  focusMainArea = false,
} = {}) {
  if (!input) throw new Error('Agent map input is required.');
  if (!featureCollection?.features?.length) throw new Error('At least one mapped feature is required.');

  const areas = focusMainArea ? claimGroups(featureCollection.features) : [];
  const elsewhere = areas.length > 1 ? areas.slice(1).flat() : [];
  if (elsewhere.length) featureCollection = { ...featureCollection, features: areas[0] };

  const type = MAP_TYPES[input.map_type] || MAP_TYPES.claims;
  const project = createInitialProjectState();
  const layerId = id();
  const jurisdiction = AGENT_JURISDICTIONS[input.jurisdiction] || null;
  const layerName = input.company?.name || input.search?.query || jurisdiction?.label || 'Exploration Data';
  const kind = detectKind(featureCollection);
  const defaultRole = input.map_type === 'drill' ? 'drillholes' : 'claims';
  const role = input.data?.role || defaultRole;

  const baseLayer = {
    id: layerId,
    name: layerName,
    sourceName: `agent:${input.jurisdiction}`,
    dataSource: 'agent_registry',
    displayName: layerName,
    type: kind,
    visible: true,
    role,
    geojson: featureCollection,
    userStyled: false,
    legend: { enabled: true, label: layerName },
    provenance: {
      source: source || jurisdiction?.registry || 'Official mineral registry',
      jurisdiction: input.jurisdiction,
      generatedBy: 'ExplorationMaps Agent API',
      ...(jurisdiction?.caveat ? { caveat: jurisdiction.caveat } : {}),
      ...(sourceMeta ? { meta: sourceMeta } : {}),
    },
  };

  const mappedLayer = applyRoleToLayer(baseLayer, role, 0);
  const brand = input.branding || {};
  const themeId = input.style || type.themeId;
  // Atlas (the default look): the company name rides in the title lockup's dark tab, the project in its pill;
  // unbranded, the claims take Atlas's deep teal and the pill its teal.
  const atlas = themeId === 'atlas';
  const primaryColor = brand.primary_color || (atlas ? '#0f4c55' : '#2563eb');
  const onDark = Boolean(input.basemap?.startsWith('satellite') || input.basemap === 'dark');
  // The subject carries the map: a solid tint on light bases, and a lighter
  // teal over imagery, where the deep one sinks into forest.
  const claimColor = onDark && atlas && !brand.primary_color ? '#5fe0d8' : primaryColor;
  if (role === 'claims') mappedLayer.style = { ...mappedLayer.style, stroke: claimColor, fill: claimColor, fillOpacity: onDark ? 0.35 : 0.5, strokeWidth: 2.5 };
  else mappedLayer.style = { ...mappedLayer.style, stroke: primaryColor, fill: primaryColor, fillOpacity: input.basemap?.startsWith('satellite') ? 0.25 : 0.22, strokeWidth: 2.5 };
  const elsewhereLayer = elsewhere.length ? {
    ...mappedLayer,
    id: id(),
    name: `${layerName}: other areas`,
    displayName: `${layerName}: other areas`,
    geojson: { type: 'FeatureCollection', features: elsewhere },
    focus: false,
    legend: { enabled: false, label: `${layerName}: other areas` },
  } : null;
  const neighbourLayer = neighbours?.features?.length ? applyRoleToLayer({
    ...baseLayer,
    id: id(),
    name: 'Neighbouring claims',
    displayName: 'Neighbouring claims',
    geojson: neighbours,
    // Context, not subject: framing fits the project claims, not the neighbourhood.
    focus: false,
    legend: { enabled: true, label: 'Neighbouring claims' },
    style: { stroke: onDark ? '#ffffff' : '#8b95a3', fill: '#a9b0bb', fillOpacity: onDark ? 0 : 0.18, strokeWidth: 1, dashArray: '4 4' },
  }, 'claims', 1) : null;
  // The user's own layers sent along with the claims (the QGIS plugin's "Open
  // in ExplorationMaps"): context under the subject, styled by a guessed role
  // and left for the user to restyle in the editor.
  const contextLayers = (extraLayers || []).filter((extra) => extra?.geojson?.features?.length).map((extra, index) => {
    const name = String(extra.name || `Layer ${index + 1}`).slice(0, 80);
    const layer = {
      id: id(),
      name,
      sourceName: name,
      dataSource: 'upload',
      displayName: name,
      type: detectKind(extra.geojson),
      visible: true,
      focus: false,
      geojson: extra.geojson,
      userStyled: false,
      legend: { enabled: true, label: name },
      provenance: { source: extra.source || 'User supplied layer', generatedBy: 'ExplorationMaps Agent API' },
    };
    return applyRoleToLayer(layer, extra.role || inferRoleFromLayer(layer), 1);
  });
  // Point the project callout at the property's eastern-most claim and set the box out to the east, so the
  // leader reaches the claims and the box sits beside them rather than over them.
  const east = featureCollection.features.map((feature) => ({ feature, at: claimCentroid(feature) })).filter((c) => c.at)
    .reduce((best, c) => (!best || c.at.lng > best.at.lng ? c : best), null);
  // Near that claim's eastern edge, so the box clears a claim drawn large.
  const edge = east ? Math.max(east.at.lng, ...(JSON.stringify(east.feature.geometry?.coordinates || []).match(/\[-?[\d.]+(?=,)/g) || []).map((v) => Number(v.slice(1)))) : 0;
  const anchor = east && { lng: east.at.lng + (edge - east.at.lng) * 0.7, lat: east.at.lat };
  const sourceLabel = source || input.data?.source_name || jurisdiction?.registry || 'Map data';
  const facts = input.facts_panel || {};
  const callout = input.claims_callout || { show: true };
  // Published facts ride in the project callout: callouts are drawn by the
  // editor, the share page and export alike, and stay editable. (A separate
  // layout.factsPanel existed only on the share page, clipped inside the legend.)
  const hectares = Number.isFinite(facts.hectares) ? `${Math.round(facts.hectares).toLocaleString('en-US')} ha` : null;
  const factLines = [
    facts.commodity && `Commodity: ${facts.commodity}`,
    Number.isInteger(facts.claims) ? `Claims: ${facts.claims}${hectares ? ` (${hectares})` : ''}` : hectares && `Area: ${hectares}`,
    facts.ownership && `Ownership: ${facts.ownership}`,
    facts.access && `Access: ${facts.access}`,
    facts.tickers?.length && facts.tickers.join(' · '),
  ].filter(Boolean);
  const fieldText = Object.values(callout.fields || {}).filter(Boolean).slice(0, 6).map(String);
  if (!fieldText.length && !factLines.length) {
    const count = featureCollection.features.length;
    const areasHa = featureCollection.features.map((f) => claimSummary(f).area_hectares);
    // Only when every claim states its area: a partial sum would understate the ground.
    const total = areasHa.every((a) => a > 0) ? Math.round(areasHa.reduce((s, a) => s + a, 0)) : 0;
    fieldText.push(`${count.toLocaleString('en-US')} claim${count === 1 ? '' : 's'}${total ? ` · ${total.toLocaleString('en-US')} ha` : ''}`);
  }
  const overlay = referenceOverlays(input.include);
  if (input.basemap === 'geology') overlay.geology = true;
  if (input.basemap === 'satellite_hybrid') overlay.labels = true;
  if (input.basemap?.startsWith('satellite') && !input.include.includes('geology')) overlay.geology = false;
  const holderGroups = new Map();
  if (input.neighbours?.label_holders) {
    for (const feature of neighbours?.features || []) {
      const holder = claimHolder(feature);
      if (!holder) continue;
      if (!holderGroups.has(holder)) holderGroups.set(holder, []);
      holderGroups.get(holder).push(feature);
    }
  }
  const neighbourLabels = holderLabelSpots(holderGroups, featureCollection.features, input.neighbours?.max_holders ?? 8)
    .map(({ holder, anchor: at }) => ({
      id: id(), type: 'plain', priority: 3, text: holderName(holder),
      anchor: at, offset: { x: -Math.round(Math.min(180, holder.length * 6.2 + 16) / 2), y: -14 }, boxWidth: 180,
      // Dark on every base: plain labels carry a white halo.
      style: { textColor: '#374151', fontSize: 11 },
    }));

  return {
    ...project,
    layers: [...(neighbourLayer ? [neighbourLayer] : []), ...(elsewhereLayer ? [elsewhereLayer] : []), mappedLayer, ...contextLayers],
    callouts: [...(role === 'claims' && anchor && callout.show !== false ? [{
      id: id(), type: 'boxed', priority: 1,
      text: String(callout.fields?.project || facts.project || input.title),
      subtext: [...factLines, ...fieldText, callout.source_note].filter(Boolean).join('\n'),
      anchor, offset: { x: 90, y: -60 }, boxWidth: factLines.length + fieldText.length > 1 ? 250 : 200,
      style: { background: '#ffffff', border: callout.style === 'technical' ? '#111827' : primaryColor, textColor: '#17212f', fontSize: callout.style === 'minimal' ? 11 : 12 },
    }] : []), ...neighbourLabels],
    markers: (input.annotations || []).map((annotation) => ({ id: id(), lat: annotation.lat, lng: annotation.lng, type: 'pin', label: annotation.label, color: primaryColor, size: 18 })),
    layout: {
      ...project.layout,
      title: input.title,
      subtitle: input.subtitle || (atlas
        ? `Mineral claims · ${jurisdiction?.label || input.jurisdiction}`
        : input.company?.name ? `${input.company.name} — ${jurisdiction?.label || input.jurisdiction}` : 'Mineral exploration project'),
      templateId: type.templateId,
      mode: type.mode,
      themeId,
      ...(atlas && input.company?.name && input.company.name !== input.title ? { companyName: input.company.name, studio: { kicker: input.company.name } } : {}),
      basemap: input.basemap === 'white' ? 'white' : input.basemap,
      basemapOpacity: input.basemap_opacity,
      insetEnabled: input.inset?.show !== false,
      insetBasemap: input.inset?.basemap || input.basemap,
      // A tiled locator for any inset basemap except 'white', which is the
      // plain province/state locator. insetMode is what the editor, the share
      // page and export all key on.
      insetMode: (input.inset?.basemap || input.basemap) === 'white' ? 'province_state' : 'satellite_locator',
      logo: brand.logo_data_uri || null,
      accentColor: brand.accent_color || (atlas && !brand.primary_color ? '#2f8f95' : primaryColor),
      fonts: brand.font && FONT_OPTIONS[brand.font]
        ? { ...project.layout.fonts, title: brand.font, legend: brand.font, callout: brand.font, label: brand.font, footer: brand.font }
        : project.layout.fonts,
      mapDate: new Date().toISOString().slice(0, 10),
      footerText: `Data: ${sourceLabel} · ${new Date().toISOString().slice(0, 10)}`,
      // The property first, its context last.
      // Place names explain themselves.
      legendOverrides: { 'overlay-labels': { hidden: true } },
      legendOrder: [mappedLayer, ...contextLayers, neighbourLayer].filter(Boolean).map((l) => l.id),
      primaryLayerId: layerId,
      frameVersion: 1,
      referenceOverlays: overlay,
      exportSettings: {
        ...project.layout.exportSettings,
        filename: safeFilename(input.title),
      },
    },
  };
}
