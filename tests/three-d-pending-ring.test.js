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

describe('callout card styles', () => {
  const codec = readFileSync('src/three-d/local-backup-codec.js', 'utf8');
  it('offers a "tab" card with the hole ID on a primary header band, saved in backups', () => {
    expect(st).toContain("calloutCard: 'bar'");
    expect(st).toContain("['bar', 'tab'].includes(o.calloutCard)");
    expect(st).toContain("const tab = S.calloutCard === 'tab' ? 20 * u : 0;");
    expect(codec).toContain("calloutCard: ['bar', 'tab']");
  });
});

describe('side title size', () => {
  const bl = readFileSync('src/three-d/block.js', 'utf8');
  it('takes titleSize "medium" for a smaller side title', () => {
    expect(bl).toContain("['large', 'medium'].includes(o.titleSize)");
    expect(bl).toContain("let ts = md ? 34 : 50;");
  });
});

describe('release legend bracket row', () => {
  it('can be hidden with legend.bracket ""', () => {
    expect(readFileSync('src/three-d/block.js', 'utf8')).toContain("H.shownCallouts().length && L.bracket !== ''");
  });
});

describe('callout leader ends', () => {
  it('slide along their interval when closer than 48 px, and the tab grammar is shared with the legend card', () => {
    expect(st).toContain('room(it.s, rest) >= 48 * u');
    expect(st).toContain("const tab = S.calloutCard === 'tab' && secs[0]?.title;");
    expect(st).toContain('function tabBand(ctx, u, x, y, w, h, tab)');
  });
});

describe('scene soften', () => {
  it('blurs the hillshade, damps the hollows and drops contours from 0.5', () => {
    expect(readFileSync('src/three-d/look.js', 'utf8')).toContain('soften: [0, 1]');
    expect(st).toContain('const passes = Math.round((S.scene.soften || 0) * 6);');
    expect(st).toContain("quiet = (S.scene.soften || 0) >= 0.5;");
    expect(st).toContain('ao = 0.45 * S.scene.ao * (1 - 0.85 * (S.scene.soften || 0));');
  });
});
