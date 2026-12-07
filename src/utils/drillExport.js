// Download a property's current drill data (not superseded, not rolled back) as one .xlsx:
// a README sheet, then Collars, Surveys, Assays, Lithology, Alteration and Structure.
// Built for handing data to a 3D modeller: numbers stay numeric, one row per record,
// assay elements as columns with their units. Loaded only after Download.

import writeExcelFile from 'write-excel-file/universal';
import { drillError } from './drillDb';

const PAGE = 1000;
const MAX_ROWS = 200000;

export const TABLES = {
  collars: { select: 'hole_id,x,y,z,crs,azimuth,dip,depth,status,planned', order: ['hole_id'] },
  surveys: { select: 'hole_id,depth_m,azimuth,dip', order: ['hole_id', 'depth_m'] },
  assays: { select: 'hole_id,from_m,to_m,sample_id,values,bdl,units', order: ['hole_id', 'from_m', 'to_m'] },
  lithology: { select: 'hole_id,from_m,to_m,code,description', order: ['hole_id', 'from_m', 'to_m'] },
  alteration: { select: 'hole_id,from_m,to_m,code,intensity,description', order: ['hole_id', 'from_m', 'to_m', 'source_row'], extra: 'source_row' },
  structure: { select: 'hole_id,depth_m,type,alpha,beta,dip,dip_direction,description', order: ['hole_id', 'depth_m', 'source_row'], extra: 'source_row' },
};
const OPTIONAL = new Set(['alteration', 'structure']); // added by later migrations; absent on older sites
const MISSING_TABLE = ['42P01', 'PGRST205'];

const quote = (v) => typeof v === 'string' ? `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : String(v);

/** One table's current rows in key order, a page at a time. null when an optional table does not exist. */
export async function readCurrent(sb, kind, propertyId) {
  const { select, order, extra } = TABLES[kind], rows = [], seen = new Set();
  let cursor = null;
  while (rows.length < MAX_ROWS) {
    let q = sb.from(`drill_${kind}`).select(extra ? `${select},${extra}` : select).eq('property_id', propertyId).is('superseded_by_batch', null);
    order.forEach((k) => { q = q.order(k, { ascending: true }); });
    if (cursor) {
      const terms = order.map((k, i) => {
        const parts = order.slice(0, i).map((p, j) => `${p}.eq.${quote(cursor[j])}`);
        parts.push(`${k}.gt.${quote(cursor[i])}`);
        return parts.length === 1 ? parts[0] : `and(${parts.join(',')})`;
      });
      q = order.length === 1 ? q.gt(order[0], cursor[0]) : q.gte(order[0], cursor[0]).or(terms.join(','));
    }
    const { data, error } = await q.limit(PAGE);
    if (error) {
      if (OPTIONAL.has(kind) && MISSING_TABLE.includes(error.code)) return null;
      throw drillError(error);
    }
    if (!data?.length) return rows;
    rows.push(...data);
    cursor = order.map((k) => data.at(-1)[k]);
    const key = JSON.stringify(cursor);
    if (seen.has(key)) throw new Error(`Could not read the property's ${kind} (repeated page).`);
    seen.add(key);
    // Continue to an empty page even if a deployment caps responses below PAGE.
  }
  throw new Error(`This property has more than ${MAX_ROWS.toLocaleString('en-US')} ${kind} rows, too many to download here.`);
}

/** Assay elements in first-seen order, each with its most common unit. */
export function assayColumns(rows) {
  const units = new Map();
  for (const r of rows) {
    for (const el of new Set([...Object.keys(r.values || {}), ...Object.keys(r.bdl || {})])) {
      if (!units.has(el)) units.set(el, new Map());
      const u = r.units?.[el];
      if (u) units.get(el).set(u, (units.get(el).get(u) || 0) + 1);
    }
  }
  return [...units.entries()].map(([el, m]) => {
    const unit = [...m.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] || '';
    return { el, unit, mixed: m.size > 1 };
  });
}

const head = (labels) => labels.map((value) => ({ value, type: String, fontWeight: 'bold', backgroundColor: '#E2E8F0' }));
const num = (v) => (Number.isFinite(v) ? { value: v, type: Number } : null);
const text = (v) => (v == null || v === '' ? null : { value: String(v), type: String });
const yes = (v) => ({ value: v ? 'Yes' : 'No', type: String });

/** The workbook's sheets as write-excel-file data, plus the README lines. Pure, for tests. */
export function buildSheets({ property, rows, exportedAt = new Date() }) {
  const sheets = [];
  const collars = rows.collars || [];
  const crs = [...new Set(collars.map((c) => c.crs).filter(Boolean))];
  sheets.push({ sheet: 'Collars', columns: [24, 14, 14, 11, 10, 9, 10, 16, 9, 13].map((width) => ({ width })), data: [
    head(['HoleID', 'Easting_X', 'Northing_Y', 'Elevation_Z', 'Azimuth', 'Dip', 'Depth_m', 'Status', 'Planned', 'CRS']),
    ...collars.map((c) => [text(c.hole_id), num(c.x), num(c.y), num(c.z), num(c.azimuth), num(c.dip), num(c.depth), text(c.status), yes(c.planned), text(c.crs)]),
  ] });
  sheets.push({ sheet: 'Surveys', columns: [24, 11, 10, 9].map((width) => ({ width })), data: [
    head(['HoleID', 'Depth_m', 'Azimuth', 'Dip']),
    ...(rows.surveys || []).map((s) => [text(s.hole_id), num(s.depth_m), num(s.azimuth), num(s.dip)]),
  ] });
  const assays = rows.assays || [], cols = assayColumns(assays);
  sheets.push({ sheet: 'Assays', columns: [24, 10, 10, 10, 16, ...cols.map(() => 12)].map((width) => ({ width })), data: [
    head(['HoleID', 'From_m', 'To_m', 'Length_m', 'SampleID', ...cols.map((c) => (c.unit ? `${c.el}_${c.unit}` : c.el))]),
    ...assays.map((a) => [text(a.hole_id), num(a.from_m), num(a.to_m), num(Math.round((a.to_m - a.from_m) * 1000) / 1000), text(a.sample_id),
      ...cols.map(({ el }) => {
        const b = a.bdl?.[el];
        if (b != null && b !== false) return text(typeof b === 'number' ? `<${b}` : 'BDL');
        return num(a.values?.[el]);
      })]),
  ] });
  const interval = (name, list, extra) => sheets.push({ sheet: name, columns: [24, 10, 10, 16, ...extra.map(() => 14), 60].map((width) => ({ width })), data: [
    head(['HoleID', 'From_m', 'To_m', 'Code', ...extra.map(([label]) => label), 'Description']),
    ...list.map((r) => [text(r.hole_id), num(r.from_m), num(r.to_m), text(r.code), ...extra.map(([, k]) => text(r[k])), text(r.description)]),
  ] });
  if (rows.lithology?.length) interval('Lithology', rows.lithology, []);
  if (rows.alteration?.length) interval('Alteration', rows.alteration, [['Intensity', 'intensity']]);
  if (rows.structure?.length) sheets.push({ sheet: 'Structure', columns: [24, 10, 14, 9, 9, 9, 13, 60].map((width) => ({ width })), data: [
    head(['HoleID', 'Depth_m', 'Type', 'Alpha', 'Beta', 'Dip', 'DipDirection', 'Description']),
    ...rows.structure.map((s) => [text(s.hole_id), num(s.depth_m), text(s.type), num(s.alpha), num(s.beta), num(s.dip), num(s.dip_direction), text(s.description)]),
  ] });

  const holes = new Set(collars.map((c) => c.hole_id));
  const surveyed = new Set((rows.surveys || []).map((s) => s.hole_id));
  const unsurveyed = [...holes].filter((h) => !surveyed.has(h));
  const noCollar = [...new Set([...(rows.surveys || []), ...assays].map((r) => r.hole_id))].filter((h) => !holes.has(h));
  const count = (k) => (rows[k] || []).length.toLocaleString('en-US');
  const readme = [
    [`${property?.name || 'Property'}: drill data`],
    ['Exported', exportedAt.toISOString().slice(0, 10)],
    ['Source', 'Exploration Maps workspace, current imports only (superseded and rolled-back rows are left out).'],
    ['Coordinate system', crs.length ? crs.join(', ') : 'Not recorded on the collars.'],
    ['Units', 'Metres. Depths are along the hole from the collar. Dip is negative downward.'],
    ['Collars', `${count('collars')} holes`],
    ['Surveys', `${count('surveys')} stations${unsurveyed.length ? `. No downhole survey for ${unsurveyed.length} of ${holes.size} holes: use the collar azimuth/dip` : ''}`],
    ['Assays', `${count('assays')} intervals${cols.length ? `; ${cols.map((c) => (c.unit ? `${c.el} (${c.unit})` : c.el)).join(', ')}` : ''}. Below-detection values show as <limit.`],
    ...(rows.lithology?.length ? [['Lithology', `${count('lithology')} intervals`]] : []),
    ...(rows.alteration?.length ? [['Alteration', `${count('alteration')} intervals`]] : []),
    ...(rows.structure?.length ? [['Structure', `${count('structure')} measurements`]] : []),
    ...(cols.some((c) => c.mixed) ? [['Check', `Mixed units for ${cols.filter((c) => c.mixed).map((c) => c.el).join(', ')}; the column header shows the most common unit.`]] : []),
    ...(noCollar.length ? [['Check', `No collar for ${noCollar.slice(0, 20).join(', ')}${noCollar.length > 20 ? '…' : ''}`]] : []),
  ];
  sheets.unshift({ sheet: 'README', columns: [{ width: 20 }, { width: 110 }], data: readme.map(([a, b], i) => [
    { value: a, type: String, fontWeight: 'bold', ...(i === 0 ? { fontSize: 14 } : {}) },
    b == null ? null : { value: b, type: String, wrap: true },
  ]) });
  return sheets;
}

export const exportFilename = (property, date = new Date()) =>
  `${String(property?.name || 'property').replace(/[^\w-]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 60) || 'property'}_drill_data_${date.toISOString().slice(0, 10)}.xlsx`;

/** Reads every current drill table for the property and returns { blob, filename, counts }. */
export async function drillDataXlsx(sb, property) {
  const kinds = Object.keys(TABLES);
  const read = await Promise.all(kinds.map((k) => readCurrent(sb, k, property.id)));
  const rows = Object.fromEntries(kinds.map((k, i) => [k, read[i] || []]));
  if (!rows.collars.length && !rows.surveys.length && !rows.assays.length) throw new Error('No drill data has been imported for this property yet.');
  const sheets = buildSheets({ property, rows });
  const blob = await writeExcelFile(sheets.map(({ sheet, data, columns }) => ({ data, sheet, columns, stickyRowsCount: sheet === 'README' ? 0 : 1 })),
    { fontFamily: 'Calibri', fontSize: 11 }).toBlob();
  return { blob, filename: exportFilename(property), counts: Object.fromEntries(kinds.map((k) => [k, rows[k].length])) };
}
