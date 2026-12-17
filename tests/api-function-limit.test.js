import { describe, it, expect } from 'vitest';
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';

describe('api/ function count', () => {
  it('stays within the Vercel Hobby limit of 12 serverless functions', () => {
    const files = readdirSync(resolve(process.cwd(), 'api'), { withFileTypes: true })
      .filter((e) => e.isFile() && /\.(js|mjs|cjs|ts)$/.test(e.name) && !e.name.startsWith('_'))
      .map((e) => e.name);
    expect(
      files.length,
      `api/ has ${files.length} top-level function files (${files.join(', ')}). Vercel Hobby allows 12; fold new endpoints into an existing function or put helpers in api/_lib.`,
    ).toBeLessThanOrEqual(12);
  });
});
