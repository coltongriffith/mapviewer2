// Static pages are not rebuilt daily, so they must not make "right now" claims about the
// world ("36 volcanoes erupting in November 2026", "594 reactors operating today"): within
// weeks they read as stale. State a record that stays true (eruptions since 1900), a rounded
// figure, or a data cut-off ("1900 to November 2026", "retrieved 1 Dec 2026") instead.
// Company pages are exempt: their dated lines are refreshed by the monthly pSEO job.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const PUB = path.join(ROOT, 'public');
const MONTHS = 'January|February|March|April|May|June|July|August|September|October|November|December';
const BANNED = [
  /\b(erupting|operating|working|running|producing|active|open) (now|today)\b/i,
  /\b(right now|as we speak|at this moment)\b/i,
  /\bthis (week|month)\b/i,
  new RegExp(`\\breported \\w+(?: \\w+)? (in|during) (${MONTHS}) \\d{4}\\b`, 'i'),
  new RegExp(`\\bas of (${MONTHS}) \\d{4}\\b`, 'i'),
];
// Wording about what a live search or the product does, not a snapshot of the world.
const ALLOWED = [/state of the registry right now/i];

function pages() {
  const out = [];
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) { if (e.name !== 'companies') walk(p); } else if (e.name === 'index.html') out.push(p);
    }
  };
  walk(PUB);
  return out;
}

const visibleText = (html) => html
  .replace(/<script[\s\S]*?<\/script>/g, ' ').replace(/<style[\s\S]*?<\/style>/g, ' ')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');

describe('no dated "right now" claims on static pages', () => {
  it('finds no snapshot wording that goes stale', () => {
    const hits = [];
    for (const f of pages()) {
      const text = visibleText(fs.readFileSync(f, 'utf8'));
      for (const re of BANNED) {
        const m = text.match(new RegExp(`[^.]{0,60}${re.source}[^.]{0,30}`, re.flags));
        if (m && !ALLOWED.some((a) => a.test(m[0]))) hits.push(`${path.relative(PUB, f)}: …${m[0].trim()}…`);
      }
    }
    expect(hits).toEqual([]);
  });

  it('catches the kind of claim it is for', () => {
    const t = '36 volcanoes were reported erupting in November 2026. 594 operating today.';
    expect(BANNED.some((re) => re.test(t))).toBe(true);
    expect(BANNED.some((re) => re.test('14,494 earthquakes, from 1900 to November 2026'))).toBe(false);
  });
});
