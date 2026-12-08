// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const st = readFileSync('src/three-d/studio.js', 'utf8'), tg = readFileSync('src/three-d/tags.js', 'utf8');
describe('pending holes as dashed collars', () => {
  it('accepts pending: "ring" and draws an Assays pending legend row instead of tags', () => {
    expect(tg).toContain("['collar', 'trace', 'ring'].includes(o.pending)");
    expect(st).toContain("h.pendRing = S.pendingLabels && S.tags.pending === 'ring' && isPending(h)");
    expect(st).toContain("label: 'Assays pending'");
    expect(st).toContain("S.tags.pending !== 'ring'");
    expect(st).toContain('if (h.prov || h.planned || h.pendRing) ctx.setLineDash');
  });
});
