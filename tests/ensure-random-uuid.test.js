import { describe, it, expect } from 'vitest';
import { ensureRandomUUID } from '../src/utils/ensureRandomUUID.js';

describe('ensureRandomUUID', () => {
  it('installs a v4 UUID fallback when randomUUID is missing', () => {
    const orig = crypto.randomUUID;
    try {
      delete crypto.randomUUID;
      Object.defineProperty(crypto, 'randomUUID', { value: undefined, configurable: true, writable: true });
      ensureRandomUUID();
      const a = crypto.randomUUID();
      expect(a).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
      expect(crypto.randomUUID()).not.toBe(a);
    } finally {
      Object.defineProperty(crypto, 'randomUUID', { value: orig, configurable: true, writable: true });
    }
  });
});
