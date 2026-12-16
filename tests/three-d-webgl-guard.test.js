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

  it('the studio stops before its renderer when WebGL is missing, and does not report that as a fault', () => {
    const studio = readFileSync('src/three-d/studio.js', 'utf8');
    const guard = studio.indexOf('if (!webglAvailable()) { showNoWebGL');
    expect(guard).toBeGreaterThan(0);
    expect(guard).toBeLessThan(studio.indexOf('new THREE.WebGLRenderer'));
    expect(studio).toMatch(/=== NO_WEBGL\) return;/);
  });

  it('/3d keeps the studio and account.js as script tags, in that order', () => {
    const html = readFileSync('3d/index.html', 'utf8');
    const s = html.indexOf('src="/src/three-d/studio.js"'), a = html.indexOf('src="/src/three-d/account.js"');
    expect(s).toBeGreaterThan(0);
    expect(a).toBeGreaterThan(s);
  });
});
