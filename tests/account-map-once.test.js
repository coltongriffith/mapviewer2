import { beforeEach, describe, expect, it, vi } from 'vitest';
import { findAccountMap, sameMap, saveAccountMap } from '../src/utils/accountMapOnce.js';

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
