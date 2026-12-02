// /cueq-calculator/: the page calculator uses the 3D app's metal-equivalent arithmetic and
// reproduces the worked examples in the CuEq guide; a shared link restores the calculation.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calculate, encodeState, decodeState } from '../public/cueq-calculator/cueq.js';

const ROOT = process.cwd();
const base = () => decodeState('');

describe('CuEq calculator', () => {
  it('runs exactly the shared/metalEq.js arithmetic', () => {
    const copy = fs.readFileSync(path.join(ROOT, 'public', 'cueq-calculator', 'metal-eq.js'), 'utf8');
    const source = fs.readFileSync(path.join(ROOT, 'shared', 'metalEq.js'), 'utf8');
    expect(copy.endsWith(source)).toBe(true);
  });

  it('reproduces worked example 1: 0.45% Cu + 0.30 g/t Au = 0.71% CuEq', () => {
    const r = calculate(base());
    expect(r.errors).toEqual([]);
    expect(r.factors[0].factor).toBeCloseTo(0.864, 3);
    expect(r.rounded).toBe(0.71);
    expect(r.formula).toBe('CuEq = Cu + 0.864 × Au');
  });

  it('reproduces worked example 2: adding 4 g/t Ag gives 0.75% CuEq', () => {
    const s = base(); s.rows.Ag.on = true;
    const r = calculate(s);
    expect(r.rounded).toBe(0.75);
    expect(r.text).toBe('CuEq (%) = Cu + 0.864 × Au + 0.0101 × Ag. Metal prices: Cu US$4.50/lb, Au US$3,000/oz, Ag US$35/oz. Recoveries: Cu 90%, Au 80%, Ag 80%. Example: 0.45% Cu, 0.3 g/t Au, 4 g/t Ag = 0.75% CuEq.');
  });

  it('works as AuEq and in situ', () => {
    const s = base(); s.base = 'Au';
    expect(calculate(s).formula).toBe('AuEq = Au + 1.16 × Cu');
    s.insitu = true;
    expect(calculate(s).text).toContain('Recoveries: none applied (in-situ equivalent)');
  });

  it('refuses missing prices and grades instead of guessing', () => {
    const s = base(); s.rows.Au.price = NaN; s.rows.Cu.grade = NaN;
    expect(calculate(s).errors.length).toBe(2);
  });

  it('restores a shared calculation from its link', () => {
    const s = base(); s.rows.Ag.on = true; s.rows.Au.price = 2800;
    expect(decodeState(encodeState(s))).toEqual(s);
  });

  it('is on the tool page and the CuEq guide', () => {
    for (const p of ['cueq-calculator/index.html', 'blog/copper-equivalent-cueq-formula-calculator/index.html']) {
      const html = fs.readFileSync(path.join(ROOT, 'public', p), 'utf8');
      expect(html).toContain('data-cueq');
      expect(html).toContain('<script type="module" src="/cueq-calculator/cueq.js"></script>');
    }
    expect(fs.readFileSync(path.join(ROOT, 'public', 'drill-results-map', 'index.html'), 'utf8')).toContain('href="/cueq-calculator/"');
  });
});
