import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const html = readFileSync(resolve(process.cwd(), 'src/webexport/preview.html'), 'utf8');

describe('webexport preview.html failure fallbacks', () => {
  it('has a visible message container and both plain-language messages', () => {
    expect(html).toContain('id="fail"');
    expect(html).toContain("This 3D view needs WebGL");
    expect(html).toContain("The 3D viewer couldn't load its files. Check your connection and reload.");
  });
  it('detects missing import map support in a classic script before the module', () => {
    const classic = html.indexOf("HTMLScriptElement.supports('importmap')");
    const mod = html.indexOf('<script type="module">');
    expect(classic).toBeGreaterThan(-1);
    expect(classic).toBeLessThan(mod);
    expect(html.slice(0, classic)).toMatch(/<script>\s*\/\//);
  });
  it('has a ~20 s timeout fallback and catches renderer / start() errors', () => {
    expect(html).toMatch(/\}, 20000\)/);
    expect(html).toMatch(/new THREE\.WebGLRenderer[\s\S]*catch \(e\) \{ e\.webgl = true/);
    expect(html).toContain('start().catch(fail);');
    expect(html).toContain('window.__w3dReady = true;');
  });
});
