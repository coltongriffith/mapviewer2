import { describe, it, expect } from 'vitest';
import { redact } from '../api/_lib/redact.js';

describe('redact email handling', () => {
  it('is fast on long word/dot input', () => {
    const t = Date.now();
    redact('a.'.repeat(8192));
    expect(Date.now() - t).toBeLessThan(50);
  });
  it('still redacts ordinary emails', () => {
    expect(redact('contact jane.doe+x@example.co.uk now')).toBe('contact [email] now');
  });
});
