import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Chrome fires keydown with no `key` when a field is autofilled. Two /3d
// visitors (2026-12-11 and 12-22, Windows Chrome) hit
// "Cannot read properties of undefined (reading 'toLowerCase')" from a
// document keydown shortcut handler reading e.key.toLowerCase().
const FILES = ['src/App.jsx', 'src/three-d/studio.js', 'src/three-d/account.js'];

describe('keyboard shortcuts tolerate keydown events without a key', () => {
  for (const f of FILES) {
    it(`${f} never calls toLowerCase on a bare e.key`, () => {
      const src = readFileSync(f, 'utf8');
      expect(src).not.toMatch(/\be\.key\.toLowerCase\(\)/);
    });
  }

  it('the guarded form treats a missing key as no shortcut', () => {
    const shortcutFor = (e) => (e.key || '').toLowerCase();
    expect(shortcutFor({})).toBe('');
    expect(shortcutFor({ key: 'H' })).toBe('h');
  });
});
