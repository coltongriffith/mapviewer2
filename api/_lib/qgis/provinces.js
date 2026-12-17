// Provinces the QGIS plugin can load, with the attribution each registry asks
// for. `defaultEnabled` reflects the licence review recorded in
// docs/qgis-plugin.md: British Columbia publishes its tenure layer under an
// open licence, as does Saskatchewan, and Quebec's Centre de services des mines
// authorised this use in writing on 2026-12-17. The rest stay off until their terms are confirmed;
// QGIS_ENABLED_PROVINCES (comma-separated codes) overrides the defaults
// without a code change.
export const QGIS_PROVINCES = Object.freeze({
  bc: {
    code: 'bc',
    label: 'British Columbia',
    abbrev: 'BC',
    source: 'BC Mineral Titles Online',
    attribution: 'Contains information licensed under the Open Government Licence – British Columbia.',
    licence_url: 'https://www2.gov.bc.ca/gov/content/data/open-data/open-government-licence-bc',
    defaultEnabled: true,
  },
  on: {
    code: 'on',
    label: 'Ontario',
    abbrev: 'ON',
    source: 'Ontario Mining Lands Administration System (MLAS)',
    attribution: '© King’s Printer for Ontario. Source: Mining Lands Administration System.',
    licence_url: 'https://www.ontario.ca/page/copyright-information',
    defaultEnabled: false,
  },
  qc: {
    code: 'qc',
    label: 'Quebec',
    abbrev: 'QC',
    source: 'GESTIM, Ministère des Ressources naturelles et des Forêts',
    // Conditions of the 2026-12-17 authorisation: this exact source line, a
    // link to the data agreement, and a notice that the result is not the
    // official map of Quebec mining titles. The attribution travels into the
    // layer metadata and every figure footer, so all three live in it.
    attribution: 'Source : GESTIM, © Gouvernement du Québec. Not the official map of Quebec mining titles. Data agreement: https://diffusion.mern.gouv.qc.ca/public/GESTIM/cartes_quebec_minier/entente.pdf',
    licence_url: 'https://diffusion.mern.gouv.qc.ca/public/GESTIM/cartes_quebec_minier/entente.pdf',
    defaultEnabled: true,
  },
  // Saskatchewan and Yukon come through the same registry search the web app
  // already uses. Saskatchewan's own service metadata names the licence below
  // (checked 2026-12-16). Yukon stays off until its terms are confirmed.
  sk: {
    code: 'sk',
    label: 'Saskatchewan',
    abbrev: 'SK',
    source: 'Saskatchewan Mineral Tenure, Ministry of Energy and Resources',
    attribution: 'Contains information licensed under the Government of Saskatchewan Standard Unrestricted Use Data Licence (Version 2.0).',
    licence_url: 'https://gisappl.saskatchewan.ca/Html5Ext/Resources/GOS_Standard_Unrestricted_Use_Data_Licence_v2.0.pdf',
    defaultEnabled: true,
  },
  yt: {
    code: 'yt',
    label: 'Yukon',
    abbrev: 'YT',
    source: 'GeoYukon quartz claims, Government of Yukon',
    attribution: 'Contains information licensed under the Open Government Licence – Yukon.',
    licence_url: 'https://open.yukon.ca/open-government-licence-yukon',
    defaultEnabled: false,
  },
});

export const QGIS_DISCLAIMER = 'Public registry data, provided as is. Not an official record, legal survey or title opinion; confirm with the registry before relying on it.';

export function enabledProvinces(env = process.env) {
  const raw = String(env.QGIS_ENABLED_PROVINCES || '').trim().toLowerCase();
  if (!raw) return new Set(Object.values(QGIS_PROVINCES).filter((p) => p.defaultEnabled).map((p) => p.code));
  return new Set(raw.split(',').map((code) => code.trim()).filter((code) => QGIS_PROVINCES[code]));
}

export function provinceList(env = process.env) {
  const enabled = enabledProvinces(env);
  return Object.values(QGIS_PROVINCES).map(({ code, label, source, attribution, licence_url }) => ({
    code, label, enabled: enabled.has(code), source, attribution, licence_url,
  }));
}
