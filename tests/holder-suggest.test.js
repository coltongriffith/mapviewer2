import { describe, it, expect, vi, beforeEach } from 'vitest';
import {
  normalizeName, matchTokens, dice, suggestHolders, prepareIndex, loadHolderIndex, _resetHolderIndexForTests,
} from '../src/utils/holderSuggest.js';

const FIXTURE = {
  generated: '2026-12-01',
  holders: [
    ['JUGGERNAUT EXPLORATION LTD.', 'BC', 120],
    ['Allegiance Mining Services Inc.', 'ON', 40],
    ['ALX RESOURCES CORP.', 'BC', 300],
    ['TRIPOINT GOLD CORP', 'ON', 25],
    ['Tri-Point Minerals Ltd', 'BC', 9],
    ['Caprock Mining Corp.', 'ON', 408],
    ['CONNELLY-GRIFFIN MINING INC', 'BC', 12],
    ['BAKER TALC LIMITED', 'ON', 33],
    ['Pichogen Resources Ltd', 'BC', 5],
    ['KENORLAND EXPLORATION LTD', 'ON', 64691],
    ['Kenorland Minerals Ltd.', 'BC', 10],
    ['SHARON ELIZABETH ALLAN', 'ON', 10638],
  ],
};
const idx = prepareIndex(FIXTURE);
const names = (q, o) => suggestHolders(q, idx, o).map((h) => h.name);

describe('normalisation', () => {
  it('upper-cases, strips punctuation and collapses spaces', () => {
    expect(normalizeName("  Juggernaut   Exploration Ltd.  ")).toBe('JUGGERNAUT EXPLORATION LTD');
    expect(normalizeName('Société Minière Ltée')).toBe('SOCIETE MINIERE LTEE');
  });
  it('drops corporate suffixes for matching only, but never empties a name', () => {
    expect(matchTokens('Caprock Mining Corp.')).toEqual(['CAPROCK', 'MINING']);
    expect(matchTokens('Acme Co Inc')).toEqual(['ACME']);
    expect(matchTokens('Corp')).toEqual(['CORP']);
  });
  it('dice is 1 for identical and low for unrelated strings', () => {
    expect(dice('ABC', 'ABC')).toBe(1);
    expect(dice('TRIPOINT', 'KENORLAND')).toBeLessThan(0.2);
  });
});

describe('suggestHolders', () => {
  it('finds the holder despite a typo', () => {
    expect(names('juggernaut explortion')[0]).toBe('JUGGERNAUT EXPLORATION LTD.');
  });
  it('ignores a corporate suffix typed by the user', () => {
    expect(names('Caprock Mining Corp')[0]).toBe('Caprock Mining Corp.');
    expect(names('allegiance mining services corp')[0]).toBe('Allegiance Mining Services Inc.');
  });
  it('does not match on a generic word alone', () => {
    expect(names('Allegiance Resources Corp')).not.toContain('ALX RESOURCES CORP.');
    expect(names('Allegiance Resources Corp')[0]).toBe('Allegiance Mining Services Inc.');
  });
  it('matches run-together and hyphen/space variants', () => {
    expect(names('tripoint')).toEqual(expect.arrayContaining(['TRIPOINT GOLD CORP', 'Tri-Point Minerals Ltd']));
    expect(names('bakertalc')[0]).toBe('BAKER TALC LIMITED');
    expect(names('tri point')).toContain('Tri-Point Minerals Ltd');
  });
  it('matches near-names', () => {
    expect(names('connelly')[0]).toBe('CONNELLY-GRIFFIN MINING INC');
    expect(names('Pichogen')[0]).toBe('Pichogen Resources Ltd');
    expect(names('pichogn')[0]).toBe('Pichogen Resources Ltd');
  });
  it('matches a prefix while typing', () => {
    expect(names('kenorl')[0]).toBe('KENORLAND EXPLORATION LTD');
    expect(names('capr')[0]).toBe('Caprock Mining Corp.');
  });
  it('ranks an exact name first and returns {name, province, claims}', () => {
    const r = suggestHolders('kenorland exploration', idx);
    expect(r[0]).toEqual({ name: 'KENORLAND EXPLORATION LTD', province: 'ON', claims: 64691 });
  });
  it('filters by province (case-insensitive)', () => {
    expect(names('kenorland', { province: 'bc' })).toEqual(['Kenorland Minerals Ltd.']);
    expect(names('kenorland', { province: 'ON' })).toEqual(['KENORLAND EXPLORATION LTD']);
    expect(names('kenorland', { province: 'SK' })).toEqual([]);
  });
  it('respects the limit and returns nothing for junk or short input', () => {
    expect(names('kenorland', { limit: 1 })).toHaveLength(1);
    expect(names('zzzzqqqq')).toEqual([]);
    expect(names('a')).toEqual([]);
    expect(names('')).toEqual([]);
  });
});

describe('loadHolderIndex', () => {
  beforeEach(() => _resetHolderIndexForTests());
  it('fetches once and caches the promise', async () => {
    const f = vi.fn().mockResolvedValue({ ok: true, json: async () => FIXTURE });
    const [a, b] = await Promise.all([loadHolderIndex(f), loadHolderIndex(f)]);
    expect(f).toHaveBeenCalledTimes(1);
    expect(a).toBe(b);
    expect(a).toHaveLength(FIXTURE.holders.length);
  });
  it('degrades to an empty index when the file is missing', async () => {
    const f = vi.fn().mockResolvedValue({ ok: false, status: 404 });
    expect(await loadHolderIndex(f)).toEqual([]);
  });
});
