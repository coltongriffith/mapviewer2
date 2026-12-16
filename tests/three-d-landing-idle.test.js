// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

const s = readFileSync('src/three-d/landing-run.js', 'utf8');
describe('3D landing idle guard', () => {
  it('pauses the hero tour after 3 minutes without input and resumes on input', () => {
    expect(s).toContain('180000');
    expect(s).toMatch(/idlePaused = true; scene\.setPlaying\(false\)/);
    expect(s).toMatch(/if \(idlePaused && !pausedByUser\)/);
  });
});
