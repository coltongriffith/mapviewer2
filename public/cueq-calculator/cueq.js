// CuEq / AuEq calculator for /cueq-calculator/ and the CuEq blog post.
// The arithmetic is the 3D app's own (metal-eq.js is copied from shared/metalEq.js
// by scripts/generate-blog.js), so the page and the app can never disagree.
import { METAL_DEFAULTS, priceUnit, eqFactors, eqFormula, eqValue, fmtFactor } from './metal-eq.js';

const METALS = ['Cu', 'Au', 'Ag', 'Mo', 'Zn'];
const NAMES = { Cu: 'Copper', Au: 'Gold', Ag: 'Silver', Mo: 'Molybdenum', Zn: 'Zinc' };
const UNITS = ['%', 'g/t', 'ppm', 'ppb'];
// Worked example 1 from the guide: 0.45% Cu, 0.30 g/t Au, Cu 90% / Au 80% recovery.
const START = {
  base: 'Cu', insitu: false,
  rows: {
    Cu: { on: true, grade: 0.45, unit: '%', price: METAL_DEFAULTS.Cu, rec: 90 },
    Au: { on: true, grade: 0.3, unit: 'g/t', price: METAL_DEFAULTS.Au, rec: 80 },
    Ag: { on: false, grade: 4, unit: 'g/t', price: METAL_DEFAULTS.Ag, rec: 80 },
    Mo: { on: false, grade: 150, unit: 'ppm', price: METAL_DEFAULTS.Mo, rec: 85 },
    Zn: { on: false, grade: 0.5, unit: '%', price: METAL_DEFAULTS.Zn, rec: 85 },
  },
};

const money = (n) => `US$${Number(n).toLocaleString('en', Number.isInteger(Number(n)) ? {} : { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const gradeTxt = (v, unit) => (unit === '%' ? `${v}%` : `${v} ${unit}`);
const num = (v) => { const n = Number(String(v).trim()); return String(v).trim() !== '' && Number.isFinite(n) ? n : NaN; };

// State <-> URL (?base=Cu&insitu=0&m=Cu:0.45:%25:4.5:90,...) so a result can be shared.
export function encodeState(s) {
  const m = METALS.filter((k) => s.rows[k].on).map((k) => { const r = s.rows[k]; return [k, r.grade, r.unit, r.price, r.rec].join(':'); }).join(',');
  return new URLSearchParams({ base: s.base, insitu: s.insitu ? '1' : '0', m }).toString();
}
export function decodeState(query, start = START) {
  const p = new URLSearchParams(query);
  const s = JSON.parse(JSON.stringify(start));
  if (!p.has('m')) return s;
  if (METALS.includes(p.get('base'))) s.base = p.get('base');
  s.insitu = p.get('insitu') === '1';
  for (const k of METALS) s.rows[k].on = false;
  for (const part of p.get('m').split(',')) {
    const [k, grade, unit, price, rec] = part.split(':');
    if (!METALS.includes(k)) continue;
    s.rows[k] = { on: true, grade: num(grade), unit: UNITS.includes(unit) ? unit : s.rows[k].unit, price: num(price), rec: num(rec) };
  }
  s.rows[s.base].on = true;
  return s;
}

// The calculation, separate from the page so it can be tested.
export function calculate(s) {
  const rec = (r) => (s.insitu ? 100 : r.rec);
  const b = s.rows[s.base];
  const others = METALS.filter((k) => k !== s.base && s.rows[k].on);
  const errors = [];
  for (const k of [s.base, ...others]) {
    const r = s.rows[k];
    if (!(r.price > 0)) errors.push(`${NAMES[k]} needs a price above zero.`);
    if (!s.insitu && !(r.rec > 0 && r.rec <= 100)) errors.push(`${NAMES[k]} recovery must be between 1 and 100%.`);
    if (!Number.isFinite(r.grade) || r.grade < 0) errors.push(`${NAMES[k]} grade must be a number, 0 or more.`);
  }
  if (errors.length) return { errors };
  const factors = eqFactors({ metal: s.base, unit: b.unit, price: b.price, recovery: rec(b) / 100 },
    others.map((k) => ({ metal: k, unit: s.rows[k].unit, price: s.rows[k].price, recovery: rec(s.rows[k]) / 100 })));
  const value = eqValue(b.grade, others.map((k) => s.rows[k].grade), factors);
  const eqUnit = b.unit;
  const formula = eqFormula(s.base, factors);
  const prices = [s.base, ...others].map((k) => `${k} ${money(s.rows[k].price)}/${priceUnit(k)}`).join(', ');
  const recoveries = s.insitu ? 'none applied (in-situ equivalent)' : [s.base, ...others].map((k) => `${k} ${s.rows[k].rec}%`).join(', ');
  const grades = [s.base, ...others].map((k) => `${gradeTxt(s.rows[k].grade, s.rows[k].unit)} ${k}`).join(', ');
  const rounded = Number(value.toFixed(value >= 10 ? 1 : 2));
  const text = `${s.base}Eq (${eqUnit}) = ${formula.split(' = ')[1]}. Metal prices: ${prices}. Recoveries: ${recoveries}. Example: ${grades} = ${gradeTxt(rounded, eqUnit)} ${s.base}Eq.`;
  return { errors: [], value, rounded, eqUnit, formula, factors, text };
}

function render(root, s) {
  const isBase = (k) => k === s.base;
  root.innerHTML = `
  <div class="cq-top">
    <label>Equivalent of <select data-f="base">${['Cu', 'Au'].map((k) => `<option value="${k}"${k === s.base ? ' selected' : ''}>${k === 'Cu' ? 'Copper (CuEq %)' : 'Gold (AuEq g/t)'}</option>`).join('')}</select></label>
    <label class="cq-check"><input type="checkbox" data-f="insitu"${s.insitu ? ' checked' : ''}> In-situ (ignore recoveries)</label>
  </div>
  <div class="cq-table" role="table" aria-label="Metals, grades, prices and recoveries">
    <div class="cq-row cq-head" role="row"><span role="columnheader">Metal</span><span role="columnheader">Grade</span><span role="columnheader">Unit</span><span role="columnheader">Price (US$)</span><span role="columnheader">Recovery %</span></div>
    ${METALS.map((k) => { const r = s.rows[k]; return `
    <div class="cq-row${r.on ? '' : ' off'}" role="row">
      <label class="cq-metal" role="cell"><input type="checkbox" data-k="${k}" data-f="on"${r.on ? ' checked' : ''}${isBase(k) ? ' disabled' : ''}> ${NAMES[k]}${isBase(k) ? ' <small>base</small>' : ''}</label>
      <input role="cell" aria-label="${NAMES[k]} grade" inputmode="decimal" data-k="${k}" data-f="grade" value="${Number.isFinite(r.grade) ? r.grade : ''}">
      <select role="cell" aria-label="${NAMES[k]} grade unit" data-k="${k}" data-f="unit">${UNITS.map((u) => `<option${u === r.unit ? ' selected' : ''}>${u}</option>`).join('')}</select>
      <label class="cq-price" role="cell"><input aria-label="${NAMES[k]} price" inputmode="decimal" data-k="${k}" data-f="price" value="${Number.isFinite(r.price) ? r.price : ''}"><small>/${priceUnit(k)}</small></label>
      <input role="cell" aria-label="${NAMES[k]} recovery" inputmode="decimal" data-k="${k}" data-f="rec" value="${Number.isFinite(r.rec) ? r.rec : ''}"${s.insitu ? ' disabled' : ''}>
    </div>`; }).join('')}
  </div>
  <div class="cq-out" aria-live="polite"></div>`;
}

function update(root, s) {
  const out = root.querySelector('.cq-out');
  const res = calculate(s);
  if (res.errors.length) { out.innerHTML = `<p class="cq-err">${res.errors.join(' ')}</p>`; return; }
  out.innerHTML = `
    <p class="cq-result"><b>${gradeTxt(res.rounded, res.eqUnit)}</b> ${s.base}Eq</p>
    <p class="cq-formula">${res.formula}</p>
    ${res.factors.length ? `<p class="cq-factors">${res.factors.map((f) => `${f.metal} factor ${fmtFactor(f.factor)}`).join(' · ')}</p>` : ''}
    <div class="cq-actions"><button type="button" data-act="copy">Copy for a news release</button><button type="button" data-act="link" class="ghost">Copy link to this calculation</button><span class="cq-done" role="status"></span></div>
    <p class="cq-note">The copied text states the formula, prices and recoveries, as readers expect next to a ${s.base}Eq number.</p>`;
  out.dataset.text = res.text;
  try { history.replaceState(null, '', `${location.pathname}?${encodeState(s)}${location.hash}`); } catch { /* not in a browser */ }
}

export function mount(root) {
  let s = decodeState(location.search);
  render(root, s); update(root, s);
  root.addEventListener('input', (e) => {
    const el = e.target; const f = el.dataset.f; if (!f) return;
    if (f === 'base') { s.base = el.value; s.rows[s.base].on = true; render(root, s); }
    else if (f === 'insitu') { s.insitu = el.checked; render(root, s); }
    else if (f === 'on') { s.rows[el.dataset.k].on = el.checked; el.closest('.cq-row').classList.toggle('off', !el.checked); }
    else s.rows[el.dataset.k][f] = f === 'unit' ? el.value : num(el.value);
    update(root, s);
  });
  root.addEventListener('click', async (e) => {
    const act = e.target.closest('button')?.dataset.act; if (!act) return;
    const text = act === 'copy' ? root.querySelector('.cq-out').dataset.text : location.href;
    const done = root.querySelector('.cq-done');
    try { await navigator.clipboard.writeText(text); done.textContent = act === 'copy' ? 'Copied' : 'Link copied'; }
    catch { done.textContent = text; }
    window.gtag?.('event', 'cueq_copy', { kind: act });
  });
}

if (typeof document !== 'undefined') document.querySelectorAll('[data-cueq]').forEach(mount);
