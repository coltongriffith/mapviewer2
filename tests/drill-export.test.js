import { describe, it, expect } from 'vitest';
import JSZip from 'jszip';
import { buildSheets, readCurrent, drillDataXlsx, exportFilename, assayColumns } from '../src/utils/drillExport.js';

const base = { property_id: 'p1', superseded_by_batch: null };
const db = () => ({
  drill_collars: [
    { ...base, hole_id: 'R-001', x: 400000.5, y: 6000000.25, z: 300, crs: 'EPSG:26914', azimuth: 90, dip: -60, depth: 150, status: 'Completed', planned: false },
    { ...base, hole_id: 'R-002', x: 400100, y: 6000100, z: 301, crs: 'EPSG:26914', azimuth: 0, dip: -90, depth: 90, status: null, planned: false },
    { ...base, hole_id: 'R-001', x: 1, y: 1, z: 1, crs: 'EPSG:26914', superseded_by_batch: 'old' },
    { ...base, property_id: 'other', hole_id: 'X-9', x: 1, y: 1 },
  ],
  drill_surveys: [0, 50, 150].map((depth_m) => ({ ...base, hole_id: 'R-001', depth_m, azimuth: 90, dip: -60 })),
  drill_assays: [
    { ...base, hole_id: 'R-001', from_m: 10, to_m: 22.5, sample_id: null, values: { TREO: 1.21 }, bdl: {}, units: { TREO: '%' } },
    { ...base, hole_id: 'R-001', from_m: 40, to_m: 41, sample_id: 'S1', values: {}, bdl: { TREO: 0.01 }, units: { TREO: '%' } },
  ],
  drill_lithology: [],
});

// A minimal PostgREST stand-in: eq/is filters, ordering, limit, and keyset paging (the cursor is
// the last row it returned for that table, which is what readCurrent's gt/or filters encode).
function client(tables, { missing = ['drill_alteration', 'drill_structure'], page } = {}) {
  const last = {};
  return { from(name) {
    const f = [], ord = []; let lim = 1000, after = false;
    const q = {
      select: () => q, eq: (k, v) => (f.push((r) => r[k] === v), q), is: (k, v) => (f.push((r) => (r[k] ?? null) === v), q),
      order: (k) => (ord.push(k), q), gt: () => ((after = true), q), gte: () => q, or: () => ((after = true), q),
      limit: (n) => ((lim = page || n), q),
      then(res) {
        if (missing.includes(name)) return res({ data: null, error: { code: '42P01', message: 'missing' } });
        const cmp = (a, b) => { for (const k of ord) { if (a[k] < b[k]) return -1; if (a[k] > b[k]) return 1; } return 0; };
        let rows = (tables[name] || []).filter((r) => f.every((fn) => fn(r))).sort(cmp);
        if (after) rows = rows.filter((r) => cmp(r, last[name]) > 0);
        const data = rows.slice(0, lim);
        if (data.length) last[name] = data.at(-1);
        return res({ data, error: null });
      },
    };
    return q;
  } };
}

describe('drill data export', () => {
  it('reads current rows only and skips tables a site does not have', async () => {
    const sb = client(db());
    expect((await readCurrent(sb, 'collars', 'p1')).map((r) => r.hole_id)).toEqual(['R-001', 'R-002']);
    expect(await readCurrent(sb, 'structure', 'p1')).toBeNull();
  });

  it('pages a single-key table past the first page', async () => {
    const tables = { drill_collars: Array.from({ length: 5 }, (_, i) => ({ ...base, hole_id: `H${i}`, x: i, y: i })) };
    expect((await readCurrent(client(tables, { page: 2 }), 'collars', 'p1')).map((r) => r.hole_id)).toEqual(['H0', 'H1', 'H2', 'H3', 'H4']);
  });

  it('lays out modeller-ready sheets with numeric cells, element columns and a README', () => {
    const t = db();
    const rows = { collars: t.drill_collars.slice(0, 2), surveys: t.drill_surveys, assays: t.drill_assays, lithology: [] };
    const sheets = buildSheets({ property: { name: 'Rift' }, rows, exportedAt: new Date('2026-12-07T00:00:00Z') });
    expect(sheets.map((s) => s.sheet)).toEqual(['README', 'Collars', 'Surveys', 'Assays']);
    const collars = sheets[1].data;
    expect(collars[0].map((c) => c.value)).toEqual(['HoleID', 'Easting_X', 'Northing_Y', 'Elevation_Z', 'Azimuth', 'Dip', 'Depth_m', 'Status', 'Planned', 'CRS']);
    expect(collars[1][1]).toEqual({ value: 400000.5, type: Number });
    const assays = sheets[3].data;
    expect(assays[0].map((c) => c.value)).toEqual(['HoleID', 'From_m', 'To_m', 'Length_m', 'SampleID', 'TREO_%']);
    expect(assays[1][3].value).toBe(12.5);
    expect(assays[1][5]).toEqual({ value: 1.21, type: Number });
    expect(assays[2][5].value).toBe('<0.01');
    const readme = Object.fromEntries(sheets[0].data.map(([a, b]) => [a.value, b?.value]));
    expect(readme['Coordinate system']).toBe('EPSG:26914');
    expect(readme.Surveys).toMatch(/No downhole survey for 1 of 2 holes/);
    expect(readme.Exported).toBe('2026-12-07');
  });

  it('picks the most common unit and flags mixed ones', () => {
    const cols = assayColumns([{ values: { Au: 1 }, units: { Au: 'g/t' } }, { values: { Au: 2 }, units: { Au: 'g/t' } }, { values: { Au: 900 }, units: { Au: 'ppb' } }]);
    expect(cols).toEqual([{ el: 'Au', unit: 'g/t', mixed: true }]);
  });

  it('writes a real .xlsx with every sheet', async () => {
    const { blob, filename, counts } = await drillDataXlsx(client(db()), { id: 'p1', name: 'Rift Rare Earth Project' });
    expect(filename).toMatch(/^Rift_Rare_Earth_Project_drill_data_\d{4}-\d{2}-\d{2}\.xlsx$/);
    expect(counts).toMatchObject({ collars: 2, surveys: 3, assays: 2, lithology: 0, alteration: 0, structure: 0 });
    const zip = await JSZip.loadAsync(await blob.arrayBuffer());
    const wb = await zip.file('xl/workbook.xml').async('string');
    for (const name of ['README', 'Collars', 'Surveys', 'Assays']) expect(wb).toContain(`name="${name}"`);
  });

  it('refuses an empty property and names files safely', async () => {
    await expect(drillDataXlsx(client({}), { id: 'p1', name: 'x' })).rejects.toThrow(/No drill data/);
    expect(exportFilename({ name: '../Bad / Name!' }, new Date('2026-01-02T00:00:00Z'))).toBe('Bad_Name_drill_data_2026-01-02.xlsx');
  });
});
