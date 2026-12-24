import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAccountMap, sameMap, saveAccountMap, saveKnownAccountMap, sameAccountPayload } from '../src/utils/accountMapOnce.js';

const map = (...ids) => ({ layers: ids.map((id) => ({ id })) });
const base = { userId: 'u', source: 'draft', payload: map('a') };
beforeEach(() => localStorage.clear());

describe('one cloud copy per map', () => {
  it('matches a map with its later state, never another map, source or account', async () => {
    expect(sameMap(map('a'), map('a', 'b'))).toBe(true);
    expect(sameMap(map('a', 'c'), map('a', 'b', 'd'))).toBe(false);
    expect(sameMap(map(), map('a'))).toBe(false);
    await saveAccountMap({ ...base, create: async () => ({ id: 'c1', revision: 1 }) });
    expect(findAccountMap({ ...base, payload: map('a', 'b') })?.cloudId).toBe('c1');
    expect(findAccountMap({ ...base, payload: map('z') })).toBeNull();
    expect(findAccountMap({ ...base, source: 'copy' })).toBeNull();
    expect(findAccountMap({ ...base, userId: 'other' })).toBeNull();
  });

  it('creates again only when the copy was deleted, and passes other failures on', async () => {
    const create = vi.fn(async () => ({ id: 'c1', revision: 1 }));
    await saveAccountMap({ ...base, create });
    const conflict = Object.assign(new Error('x'), { code: 'SAVE_CONFLICT' });
    await expect(saveAccountMap({ ...base, create, existing: async () => { throw conflict; } })).rejects.toBe(conflict);
    expect(create).toHaveBeenCalledTimes(1);
    create.mockResolvedValue({ id: 'c2', revision: 1 });
    await saveAccountMap({ ...base, create, existing: async () => { throw Object.assign(new Error('gone'), { code: 'PROJECT_NOT_FOUND' }); } });
    expect(findAccountMap(base).cloudId).toBe('c2');
  });
});

it('does not treat the shared ledger as the older workspace revision', async () => {
  let row = { id: 'c1', revision: 1, payload: { ...map('a'), title: 'initial' } };
  const create = vi.fn(async () => row);
  const load = vi.fn(async () => row);
  const save = vi.fn(async (id, revision) => {
    if (revision !== row.revision) throw Object.assign(new Error('Stale'), { code: 'SAVE_CONFLICT' });
    return row = { id, revision: revision + 1, payload: { ...map('a'), title: 'newer A' } };
  });
  await saveAccountMap({ ...base, create });
  const run = (payload, baseline) => saveAccountMap({ ...base, payload, create,
    existing: ({ cloudId }) => saveKnownAccountMap({ cloudId, payload, baseline, load, save }) });
  await run({ ...map('a'), title: 'newer A' }, { id: 'c1', revision: 1 });
  const older = { ...map('a'), title: 'older B' };
  await expect(run(older, { id: 'c1', revision: 1 })).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
  await expect(run(older, { id: 'other', revision: 2 })).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
  expect(older.title).toBe('older B');
  expect(row.payload.title).toBe('newer A');
  await expect(run({ title: 'newer A', layers: [{ id: 'a' }] })).resolves.toEqual(row);
  expect(save).toHaveBeenCalledTimes(2);
  expect(create).toHaveBeenCalledTimes(1);
});

it('compares all JSONB values, ignoring object key order but never array order', async () => {
  const payload = { layers: [{ id: 'a', rings: [[1, 2], [3, 4]], style: { fill: 'red', width: 2 } }], title: 'draft' };
  const exact = { title: 'draft', layers: [{ style: { width: 2, fill: 'red' }, rings: [[1, 2], [3, 4]], id: 'a' }] };
  expect(sameAccountPayload(payload, exact)).toBe(true);
  expect(sameAccountPayload(payload, { ...exact, layers: [{ ...exact.layers[0], rings: [[3, 4], [1, 2]] }] })).toBe(false);
  expect(sameAccountPayload(payload, { ...exact, layers: [{ ...exact.layers[0], style: { width: 2, fill: 'blue' } }] })).toBe(false);
  const save = vi.fn();
  await expect(saveKnownAccountMap({ cloudId: 'c1', payload, baseline: { id: 'c1', revision: null },
    load: async () => ({ id: 'different', payload: exact }), save })).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
  expect(save).not.toHaveBeenCalled();
});

it('acknowledges only the exact persisted rounding and never writes rounded coordinates back', async () => {
  const { storedProjectPayload } = await import('../src/utils/projectStorage.js');
  const payload = { title: 'copy', layers: [{ id: 'a', geojson: { type: 'Feature', geometry: { type: 'Point', coordinates: [12.34567891, 49.12345678] }, properties: { assay: 0.123456789 } } }] };
  const row = { id: 'c', revision: 4, payload };
  const load = async () => row;
  const save = vi.fn();
  const submitted = storedProjectPayload(payload);
  expect(submitted.layers[0].geojson.geometry.coordinates[0]).toBe(12.345679);
  expect(submitted.layers[0].geojson.properties.assay).toBe(0.123456789);
  await expect(saveKnownAccountMap({ cloudId: 'c', payload: submitted, load, save, stored: storedProjectPayload })).resolves.toBe(row);
  submitted.layers[0].geojson.geometry.coordinates[0] += 0.000002;
  await expect(saveKnownAccountMap({ cloudId: 'c', payload: submitted, load, save, stored: storedProjectPayload })).rejects.toMatchObject({ code: 'SAVE_CONFLICT' });
  expect(save).not.toHaveBeenCalled();
  expect(row.payload.layers[0].geojson.geometry.coordinates[0]).toBe(12.34567891);
});
