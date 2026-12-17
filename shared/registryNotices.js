// Notices a registry's data licence requires wherever its claims are shown.
//
// Quebec: the Centre de services des mines authorised use of GESTIM mining
// title data on 2026-12-17 (see docs/qgis-plugin.md, "Registry licences") on
// four conditions. Three of them are text that must travel with the claims:
// the source line, a link to the data agreement, and a statement that the map
// is not the official map of Quebec mining titles. They are written once here
// so the editor, the exports, the share and embed pages, the claim search, the
// data downloads and the agent API cannot drift apart.

/** Required verbatim, French punctuation included. Do not reword or translate. */
export const QC_SOURCE_LINE = 'Source : GESTIM, © Gouvernement du Québec';

/** The GESTIM data agreement the authorisation asks every use to link to. */
export const QC_AGREEMENT_URL = 'https://diffusion.mern.gouv.qc.ca/public/GESTIM/cartes_quebec_minier/entente.pdf';

export const QC_AGREEMENT_LABEL = 'GESTIM data agreement';

/** Required on every map and figure that shows Quebec claims. */
export const QC_NOT_OFFICIAL_NOTICE = 'Not the official map of Quebec mining titles.';

/** All three in one sentence, for plain-text places (API responses, file headers). */
export const QC_NOTICE_TEXT = `${QC_SOURCE_LINE}. ${QC_NOT_OFFICIAL_NOTICE} Data agreement: ${QC_AGREEMENT_URL}`;

// The lines printed into an exported figure. The agreement URL has a line to
// itself so no line is wider than the URL: the credit is set in small type at
// the foot of the map and a narrow export must not cut it off.
export const QC_FIGURE_LINES = [
  QC_SOURCE_LINE,
  `${QC_NOT_OFFICIAL_NOTICE} Data agreement:`,
  QC_AGREEMENT_URL,
];

// The same three items as footnotes for a 3D figure, where notes are joined on
// a line and wrapped at word breaks: each stands alone, none wider than the URL.
export const QC_NOTE_LINES = [
  QC_SOURCE_LINE,
  QC_NOT_OFFICIAL_NOTICE,
  `Data agreement: ${QC_AGREEMENT_URL}`,
];

/** One object for data files (the Web 3D export's manifest and claims.json). */
export const QC_ATTRIBUTION = {
  registry: 'qc',
  source: QC_SOURCE_LINE,
  notice: QC_NOT_OFFICIAL_NOTICE,
  licence_url: QC_AGREEMENT_URL,
  licence_label: QC_AGREEMENT_LABEL,
  required: 'Show the source exactly as written, the notice and a link to licence_url wherever these claims are drawn.',
};

const isQc = (value) => String(value || '').trim().toLowerCase() === 'qc';

/** True for Quebec's province code, as a claim search or nearby claims carry it. */
export const isQuebecProvince = isQc;

/**
 * True for a layer of Quebec registry claims, however it was made: the
 * editor's registry search (provenance.province), the agent and QGIS map
 * builder (provenance.jurisdiction, sourceName "agent:qc"), or nearby claims
 * turned into layers for an export or a share (utils/nearbyClaims.js).
 */
export function isQuebecClaimsLayer(layer) {
  if (!layer) return false;
  const p = layer.provenance || {};
  return isQc(p.province) || isQc(p.jurisdiction) || layer.sourceName === 'agent:qc';
}

/**
 * True for a 3D studio overlay (src/three-d/overlays.js) of Quebec registry
 * claims: "Find claims" stamps the province on it. A figure saved before it
 * did is known by its registry credit ("Claims: Quebec GESTIM, retrieved …").
 */
export function isQuebecClaimsOverlay(overlay) {
  if (!overlay || overlay.role !== 'claims') return false;
  return isQc(overlay.province) || /^Claims: Quebec GESTIM\b/.test(String(overlay.credit || ''));
}

const shown = (layer) => layer?.visible !== false && Boolean(layer?.geojson?.features?.length);

/** True when any visible layer in the list holds Quebec registry claims. */
export function layersShowQuebecClaims(layers) {
  return (layers || []).some((layer) => shown(layer) && isQuebecClaimsLayer(layer));
}

/** True when the project shows Quebec claims, in a layer or as nearby claims. */
export function projectShowsQuebecClaims(project) {
  if (!project) return false;
  const near = project.areaClaims;
  if (near?.visible && near.features?.length && isQc(near.province)) return true;
  return layersShowQuebecClaims(project.layers);
}

/** The lines an exported figure must carry for these layers (none without Quebec claims). */
export function registryFigureLines(layers) {
  return layersShowQuebecClaims(layers) ? [...QC_FIGURE_LINES] : [];
}

/** The same notice as attribution HTML for a Leaflet map. */
export const QC_ATTRIBUTION_HTML = `<span class="registry-notice-qc">${QC_SOURCE_LINE}. ${QC_NOT_OFFICIAL_NOTICE} <a href="${QC_AGREEMENT_URL}" target="_blank" rel="noopener noreferrer">${QC_AGREEMENT_LABEL}</a></span>`;
