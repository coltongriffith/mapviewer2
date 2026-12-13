// @vitest-environment jsdom
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { webglAvailable, showNoWebGL } from '../src/three-d/webgl-guard.js';

describe('/3d WebGL guard', () => {
  it('reports no WebGL when the browser cannot create a context', () => {
    const doc = { createElement: () => ({ getContext: () => null }) };
    expect(webglAvailable(doc)).toBe(false);
  });

  it('reports no WebGL when getContext throws', () => {
    const doc = { createElement: () => ({ getContext: () => { throw new Error('blocked'); } }) };
    expect(webglAvailable(doc)).toBe(false);
  });

  it('reports WebGL and frees the probe context when one is created', () => {
    const loseContext = vi.fn();
    const gl = { getExtension: () => ({ loseContext }) };
    const doc = { createElement: () => ({ getContext: (k) => (k === 'webgl2' ? gl : null) }) };
    expect(webglAvailable(doc)).toBe(true);
    expect(loseContext).toHaveBeenCalled();
  });

  it('shows a plain message in the stage instead of a blank page', () => {
    document.body.innerHTML = '<main id="stage"><div class="toolbar"></div></main>';
    const box = showNoWebGL(document.getElementById('stage'));
    expect(box.getAttribute('role')).toBe('alert');
    expect(document.querySelector('#stage .no-webgl').textContent).toMatch(/needs WebGL/);
  });

  it('/3d loads the studio through the guarded entry', () => {
    const html = readFileSync('3d/index.html', 'utf8');
    expect(html).toContain('src="/src/three-d/studio-entry.js"');
    expect(html).not.toContain('src="/src/three-d/studio.js"');
    expect(html).not.toContain('src="/src/three-d/account.js"');
  });

  it('loads account.js only after the studio has set window.EM3D', () => {
    const entry = readFileSync('src/three-d/studio-entry.js', 'utf8');
    expect(entry).toMatch(/import\('\.\/studio\.js'\)\.then\(\(\) => import\('\.\/account\.js'\)\)/);
  });
});
