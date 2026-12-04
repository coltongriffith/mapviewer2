import { describe, it, expect } from 'vitest';
import { searchProgressMessage } from '../src/utils/searchProgress.js';

describe('searchProgressMessage', () => {
  it('names the registry and query at first', () => {
    const m = searchProgressMessage(1, { registry: 'MLAS', query: 'agnico' });
    expect(m.slow).toBe(false);
    expect(m.text).toContain('MLAS');
    expect(m.text).toContain('agnico');
  });
  it('warns about large holders once it runs long', () => {
    const m = searchProgressMessage(8, { registry: 'MLAS', query: 'agnico' });
    expect(m.slow).toBe(true);
    expect(m.text).toMatch(/thousands of claims/);
  });
  it('keeps reassuring after 20 s', () => {
    expect(searchProgressMessage(30, { registry: 'MLAS' }).text).toMatch(/Hold on/);
  });
  it('says claim numbers for a number search', () => {
    expect(searchProgressMessage(0, { mode: 'number' }).text).toContain('claim numbers');
  });
});
