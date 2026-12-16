import { describe, it, expect } from 'vitest';
import { existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { EXAMPLE_MAPS, EXAMPLE_GROUPS } from '../src/assets/exampleMaps.js';

describe('example maps manifest', () => {
  it('has 9 items, 3 per group, unique ids', () => {
    expect(EXAMPLE_MAPS).toHaveLength(9);
    for (const g of EXAMPLE_GROUPS) expect(EXAMPLE_MAPS.filter((m) => m.group === g.id)).toHaveLength(3);
    expect(new Set(EXAMPLE_MAPS.map((m) => m.id)).size).toBe(9);
  });
  it('has complete fields and image files in public/gallery/examples', () => {
    for (const m of EXAMPLE_MAPS) {
      expect(m.title.split(/\s+/).length).toBeLessThanOrEqual(4);
      expect(m.alt).toBeTruthy();
      expect(m.width).toBeGreaterThan(0);
      expect(m.height).toBeGreaterThan(0);
      expect(m.src).toBe(`/gallery/examples/${m.id}.webp`);
      const f = resolve(__dirname, '../public', m.src.slice(1));
      expect(existsSync(f)).toBe(true);
      expect(statSync(f).size).toBeLessThan(160 * 1024);
    }
  });
});
