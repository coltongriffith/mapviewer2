import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Presenter mode (meetings, booths): a Present button goes full screen and a
// clicker or keyboard steps through the three views. Behaviour was checked in
// a browser; this guards the wiring that a refactor could silently drop.
const t = readFileSync('src/features/tour3d/tour-template.html', 'utf8');

describe('3D tour presenter mode', () => {
  it('has a Present button and a step counter', () => {
    expect(t).toContain('id="present"');
    expect(t).toContain('id="step"');
  });
  it('steps with clicker keys (Page Up/Down) and arrows, and Esc exits', () => {
    for (const k of ["'PageDown'", "'PageUp'", "'ArrowRight'", "'ArrowLeft'", "'Escape'"]) expect(t).toContain(k);
    expect(t).toMatch(/requestFullscreen/);
    expect(t).toMatch(/webkitRequestFullscreen/);
    expect(t).toContain('fullscreenchange');
  });
  it('exposes the presenter state for checks', () => {
    expect(t).toContain('present:on=>setPresenting(on!==false)');
  });
});
