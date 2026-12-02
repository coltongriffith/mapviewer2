// The CuEq guide's calculator (script in public/cueq-calculator/) uses the 3D app's metal-equivalent arithmetic and
// reproduces the worked examples in the CuEq guide; a shared link restores the calculation.
import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { calculate, encodeState, decodeState, applyPreset, parseTable, metalColumns, batchCalc } from '../public/cueq-calculator/cueq.js';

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

  it('presets switch metals and base, keeping prices', () => {
    const s = base(); s.rows.Au.price = 2500;
    applyPreset(s, 'cu-mo');
    expect([s.base, s.rows.Cu.on, s.rows.Au.on, s.rows.Mo.on]).toEqual(['Cu', true, false, true]);
    applyPreset(s, 'au');
    expect(s.base).toBe('Au');
    expect(s.rows.Au.price).toBe(2500);
    expect(calculate(s).formula).toMatch(/^AuEq = Au \+ /);
  });

  it('adds a CuEq column to a pasted table, by header or by column order', () => {
    const pasted = 'Hole\tFrom\tTo\tCu_pct\tAu_gpt\nDDH-01\t12\t48\t0.45\t0.30\nDDH-02\t0\t9\t0.2\t\n';
    const r = batchCalc(base(), pasted);
    expect(r.errors).toEqual([]);
    expect(r.eqName).toBe('CuEq_pct');
    expect(r.values).toEqual([0.709, null]); // a missing Au gives no value, never Au = 0
    expect(batchCalc(base(), '0.45,0.30\n1,0').values).toEqual([0.709, 1]);
    expect(metalColumns(['hole', 'Au (g/t)', 'CU%'], ['Cu', 'Au'])).toEqual({ Au: 1, Cu: 2 });
    expect(parseTable('a;b\n1;2').rows).toEqual([['1', '2']]);
    expect(batchCalc(base(), 'Hole\tZn_pct\nA\t1').errors[0]).toMatch(/No Cu, Au column/);
  });

  it('lives on one page, the CuEq guide, and the old URL redirects there', () => {
    const GUIDE = '/blog/copper-equivalent-cueq-formula-calculator/';
    const html = fs.readFileSync(path.join(ROOT, 'public', GUIDE, 'index.html'), 'utf8');
    expect(html).toContain('data-cueq');
    expect(html).toContain('<script type="module" src="/cueq-calculator/cueq.js"></script>');
    expect(html).toContain('"@type":"WebApplication"');
    expect(fs.existsSync(path.join(ROOT, 'public', 'cueq-calculator', 'index.html'))).toBe(false);
    const redirects = JSON.parse(fs.readFileSync(path.join(ROOT, 'vercel.json'), 'utf8')).redirects;
    expect(redirects.find((r) => r.source === '/cueq-calculator{/}?')).toMatchObject({ destination: GUIDE, permanent: true });
    expect(fs.readFileSync(path.join(ROOT, 'public', 'drill-results-map', 'index.html'), 'utf8')).toContain(`href="${GUIDE}"`);
  });
});
