import { describe, it, expect } from 'vitest';
import handler, { firstQueryValue } from '../api/claims.js';

describe('firstQueryValue', () => {
  it('takes the first of a repeated param and stringifies', () => {
    expect(firstQueryValue(['bc', 'on'])).toBe('bc');
    expect(firstQueryValue('on')).toBe('on');
    expect(firstQueryValue(undefined)).toBeUndefined();
    expect(firstQueryValue([5])).toBe('5');
  });
});

describe('claims handler with repeated query params', () => {
  it('does not throw or 500 on array province/type', async () => {
    const res = { statusCode: 200, headers: {}, setHeader(k, v) { this.headers[k] = v; return this; }, status(c) { this.statusCode = c; return this; }, json() { return this; }, end() { return this; } };
    await expect(handler({ method: 'GET', url: '/api/claims', headers: {}, query: { province: ['bc', 'on'], type: ['name', 'number'], q: ['a', 'b'] } }, res)).resolves.not.toThrow();
    expect(res.statusCode).toBeLessThan(500);
  });
});
