// The site's Content-Security-Policy (vercel.json) allows scripts from 'self' and a few analytics hosts only,
// so an inline <script> on a static page is silently blocked in production: the world-map quizzes and the
// volcano live pins once shipped that way and did nothing on the live site. JSON data blocks are fine.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const PUB = path.join(process.cwd(), 'public');
const DATA_TYPES = /type="application\/(ld\+)?json"/;

function pages(dir = PUB, out = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { if (!e.name.startsWith('.')) pages(p, out); } else if (e.name.endsWith('.html')) out.push(p);
  }
  return out;
}

describe('static pages and the CSP', () => {
  it('the CSP still forbids inline scripts (so this test still matters)', () => {
    const csp = JSON.stringify(JSON.parse(fs.readFileSync(path.join(process.cwd(), 'vercel.json'), 'utf8')).headers);
    expect(csp).toContain("script-src 'self'");
    expect(csp).not.toMatch(/script-src[^;]*'unsafe-inline'/);
  });

  it('no page runs an inline script', () => {
    const bad = [];
    for (const f of pages()) {
      for (const [tag] of fs.readFileSync(f, 'utf8').matchAll(/<script\b[^>]*>/g)) {
        if (!/\bsrc=/.test(tag) && !DATA_TYPES.test(tag)) bad.push(`${path.relative(PUB, f)}: ${tag}`);
      }
    }
    expect(bad).toEqual([]);
  });
});
