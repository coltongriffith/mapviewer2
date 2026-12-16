import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';

// Vercel's Hobby plan rejects a deployment with more than 12 serverless
// functions (each top-level file in api/). Add routes to an existing function
// and a vercel.json rewrite instead (see api/_lib/auth-link.js).
describe('vercel function count', () => {
  it('stays within the 12-function Hobby limit', () => {
    const fns = readdirSync('api').filter((f) => /\.(js|ts|mjs)$/.test(f));
    expect(fns.length).toBeLessThanOrEqual(12);
  });
});
