import { describe, it, expect } from 'vitest';
import { acquiredFor, ACQUIRED } from '../src/utils/acquiredHolders.js';

describe('acquired companies', () => {
  it('matches the names visitors type, including the zero-for-O typo', () => {
    for (const q of ['O3 Mining', 'o3 mining inc.', '03 mining', '03']) expect(acquiredFor(q)?.owner).toBe('Agnico Eagle');
    expect(acquiredFor('Marban Engineering Inc')?.former).toBe('Marban');
    expect(acquiredFor('kirkland lake gold ltd')?.former).toBe('Kirkland Lake Gold');
  });

  it('does not fire on other companies or partial words', () => {
    for (const q of ['Agnico Eagle', 'Wallbridge', 'Kirkland', 'marbank', '', '   ']) expect(acquiredFor(q)).toBeNull();
  });

  it('every entry names a searchable owner and a dated note', () => {
    for (const a of ACQUIRED) {
      expect(a.search.length).toBeGreaterThan(2);
      expect(a.note).toMatch(/20\d\d/);
    }
  });
});
