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
// One-click deposit types: which metals and which base. Prices and recoveries stay as the user set them.
export const PRESETS = [
  { id: 'cu-au', label: 'Porphyry Cu-Au', base: 'Cu', metals: ['Cu', 'Au'] },
  { id: 'cu-mo', label: 'Porphyry Cu-Mo', base: 'Cu', metals: ['Cu', 'Mo'] },
  { id: 'cu-au-ag', label: 'Cu-Au-Ag', base: 'Cu', metals: ['Cu', 'Au', 'Ag'] },
  { id: 'au', label: 'Gold project (AuEq)', base: 'Au', metals: ['Au', 'Ag', 'Cu'] },
];
const SAVED = 'em_cueq_assumptions';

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

export function applyPreset(s, id) {
  const p = PRESETS.find((x) => x.id === id);
  if (!p) return s;
  s.base = p.base;
  for (const k of METALS) s.rows[k].on = p.metals.includes(k);
  return s;
}

function factorsFor(s) {
  const rec = (r) => (s.insitu ? 100 : r.rec);
  const b = s.rows[s.base];
  const others = METALS.filter((k) => k !== s.base && s.rows[k].on);
  const errors = [];
  for (const k of [s.base, ...others]) {
    const r = s.rows[k];
    if (!(r.price > 0)) errors.push(`${NAMES[k]} needs a price above zero.`);
    if (!s.insitu && !(r.rec > 0 && r.rec <= 100)) errors.push(`${NAMES[k]} recovery must be between 1 and 100%.`);
  }
  if (errors.length) return { errors, others };
  const factors = eqFactors({ metal: s.base, unit: b.unit, price: b.price, recovery: rec(b) / 100 },
    others.map((k) => ({ metal: k, unit: s.rows[k].unit, price: s.rows[k].price, recovery: rec(s.rows[k]) / 100 })));
  return { errors, others, factors };
}

function assumptions(s, others) {
  const prices = [s.base, ...others].map((k) => `${k} ${money(s.rows[k].price)}/${priceUnit(k)}`).join(', ');
  const recoveries = s.insitu ? 'none applied (in-situ equivalent)' : [s.base, ...others].map((k) => `${k} ${s.rows[k].rec}%`).join(', ');
  return `Metal prices: ${prices}. Recoveries: ${recoveries}.`;
}

// The calculation, separate from the page so it can be tested.
export function calculate(s) {
  const f = factorsFor(s);
  const { others } = f;
  const errors = [...f.errors];
  for (const k of [s.base, ...others]) {
    const r = s.rows[k];
    if (!Number.isFinite(r.grade) || r.grade < 0) errors.push(`${NAMES[k]} grade must be a number, 0 or more.`);
  }
  if (errors.length) return { errors };
  const b = s.rows[s.base];
  const value = eqValue(b.grade, others.map((k) => s.rows[k].grade), f.factors);
  const eqUnit = b.unit;
  const formula = eqFormula(s.base, f.factors);
  const grades = [s.base, ...others].map((k) => `${gradeTxt(s.rows[k].grade, s.rows[k].unit)} ${k}`).join(', ');
  const rounded = Number(value.toFixed(value >= 10 ? 1 : 2));
  const text = `${s.base}Eq (${eqUnit}) = ${formula.split(' = ')[1]}. ${assumptions(s, others)} Example: ${grades} = ${gradeTxt(rounded, eqUnit)} ${s.base}Eq.`;
  return { errors: [], value, rounded, eqUnit, formula, factors: f.factors, text };
}

// Batch: a table pasted from Excel (tabs or commas). Columns are found by header
// (any header containing Cu, Au, Ag, Mo or Zn as a word or prefix, e.g. "Au_gpt");
// with no header, the columns are the ticked metals in order. Other columns
// (hole, from, to) pass through. A row missing a formula metal gets no value.
export function parseTable(text) {
  const lines = String(text || '').replace(/\r/g, '').split('\n').filter((l) => l.trim() !== '');
  if (!lines.length) return { header: null, rows: [] };
  const sep = lines[0].includes('\t') ? '\t' : lines[0].includes(';') ? ';' : ',';
  const cells = lines.map((l) => l.split(sep).map((c) => c.trim()));
  const looksHeader = cells[0].some((c) => c !== '' && !Number.isFinite(Number(c)));
  return looksHeader ? { header: cells[0], rows: cells.slice(1) } : { header: null, rows: cells };
}

export function metalColumns(header, wanted) {
  const map = {};
  if (!header) { wanted.forEach((k, i) => { map[k] = i; }); return map; }
  header.forEach((h, i) => {
    const m = String(h).match(/^(cu|au|ag|mo|zn)(?![a-z])/i) || String(h).match(/(?:^|[^a-z])(cu|au|ag|mo|zn)(?![a-z])/i);
    if (!m) return;
    const k = m[1][0].toUpperCase() + m[1][1].toLowerCase();
    if (wanted.includes(k) && map[k] === undefined) map[k] = i;
  });
  return map;
}

export function batchCalc(s, text) {
  const f = factorsFor(s);
  if (f.errors.length) return { errors: f.errors };
  const { header, rows } = parseTable(text);
  const wanted = [s.base, ...f.others];
  const cols = metalColumns(header, wanted);
  const missing = wanted.filter((k) => cols[k] === undefined);
  if (missing.length) return { errors: [`No ${missing.join(', ')} column found. Name the columns (for example Cu_pct, Au_gpt) or paste them in the order ${wanted.join(', ')}.`] };
  const values = rows.map((r) => {
    const v = eqValue(num(r[cols[s.base]]), f.others.map((k) => num(r[cols[k]])), f.factors);
    return Number.isFinite(v) ? Number(v.toFixed(3)) : null;
  });
  return { errors: [], header, rows, values, eqName: `${s.base}Eq_${s.rows[s.base].unit === '%' ? 'pct' : s.rows[s.base].unit.replace('/', '')}`, formula: eqFormula(s.base, f.factors), assumptions: assumptions(s, f.others) };
}

// ---- page ----
function track(action, s, extra = {}) {
  try {
    let sid = sessionStorage.getItem('em_live_sid');
    if (!sid) { sid = (crypto.randomUUID?.() || String(Math.random()).slice(2)); sessionStorage.setItem('em_live_sid', sid); }
    fetch('/api/track', { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ kind: 'event', session_id: sid, event: 'cueq_used', props: { action, base: s.base, metals: METALS.filter((k) => s.rows[k].on).join('+'), path: location.pathname, ...extra }, automated: navigator.webdriver === true || undefined }) }).catch(() => {});
  } catch { /* tracking is optional */ }
  window.gtag?.('event', 'cueq_used', { action });
}

function loadSaved(s) {
  try {
    const saved = JSON.parse(localStorage.getItem(SAVED) || 'null');
    if (saved) for (const k of METALS) if (saved[k]) { s.rows[k].price = num(saved[k].price) || s.rows[k].price; s.rows[k].rec = num(saved[k].rec) || s.rows[k].rec; }
  } catch { /* optional */ }
  return s;
}
function save(s) {
  try { localStorage.setItem(SAVED, JSON.stringify(Object.fromEntries(METALS.map((k) => [k, { price: s.rows[k].price, rec: s.rows[k].rec }])))); } catch { /* optional */ }
}

function render(root, s) {
  const isBase = (k) => k === s.base;
  root.innerHTML = `
  <div class="cq-presets" role="group" aria-label="Deposit type">${PRESETS.map((p) => `<button type="button" data-preset="${p.id}">${p.label}</button>`).join('')}</div>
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
  <div class="cq-out" aria-live="polite"></div>
  <details class="cq-batch"${root.dataset.batchOpen ? ' open' : ''}>
    <summary>Calculate a whole table of intervals</summary>
    <p class="cq-note">Paste rows from Excel or a CSV, with a header row naming the metal columns (for example Hole, From, To, Cu_pct, Au_gpt). Grades use the units set above. Each row gets a ${s.base}Eq value; a row missing a metal gets none.</p>
    <textarea data-batch rows="6" spellcheck="false" aria-label="Pasted intervals" placeholder="Hole	From	To	Cu_pct	Au_gpt&#10;DDH-01	12	48	0.45	0.30">${root.dataset.batchText || ''}</textarea>
    <div class="cq-batch-out"></div>
  </details>`;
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

const escHtml = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;');
function updateBatch(root, s) {
  const box = root.querySelector('.cq-batch-out');
  const text = root.querySelector('[data-batch]').value;
  root.dataset.batchText = text;
  if (!text.trim()) { box.innerHTML = ''; return; }
  const r = batchCalc(s, text);
  if (r.errors.length) { box.innerHTML = `<p class="cq-err">${escHtml(r.errors.join(' '))}</p>`; return; }
  const head = r.header || r.rows[0]?.map((_, i) => `Col ${i + 1}`) || [];
  const shown = r.rows.slice(0, 200);
  const done = r.values.filter((v) => v != null).length;
  box.innerHTML = `
    <p class="cq-factors">${done} of ${r.rows.length} rows calculated · ${escHtml(r.formula)}</p>
    <div class="cq-actions"><button type="button" data-act="batch-col">Copy ${escHtml(r.eqName)} column</button><button type="button" data-act="batch-table" class="ghost">Copy whole table</button><span class="cq-done" role="status"></span></div>
    <div class="cq-batch-table"><table><thead><tr>${head.map((h) => `<th>${escHtml(h)}</th>`).join('')}<th>${escHtml(r.eqName)}</th></tr></thead><tbody>${shown.map((row, i) => `<tr>${row.map((c) => `<td>${escHtml(c)}</td>`).join('')}<td><b>${r.values[i] ?? ''}</b></td></tr>`).join('')}</tbody></table></div>
    ${r.rows.length > shown.length ? `<p class="cq-note">Showing the first ${shown.length} of ${r.rows.length} rows; the copy buttons include all of them.</p>` : ''}`;
  const col = [r.eqName, ...r.values.map((v) => (v ?? ''))].join('\n');
  const table = [[...head, r.eqName].join('\t'), ...r.rows.map((row, i) => [...row, r.values[i] ?? ''].join('\t'))].join('\n') + `\n\n${r.formula}. ${r.assumptions}`;
  box.dataset.col = r.header ? col : col.split('\n').slice(1).join('\n');
  box.dataset.table = table;
  return r;
}

export function mount(root) {
  let s = location.search.includes('m=') ? decodeState(location.search) : loadSaved(decodeState(''));
  let used = false;
  let batched = false;
  const touched = () => { if (!used) { used = true; track('calc', s); } };
  render(root, s); update(root, s);
  root.addEventListener('input', (e) => {
    const el = e.target;
    if (el.matches('[data-batch]')) {
      const r = updateBatch(root, s);
      if (r?.values && !batched) { batched = true; track('batch', s, { rows: r.rows.length }); }
      return;
    }
    const f = el.dataset.f; if (!f) return;
    if (f === 'base') { s.base = el.value; s.rows[s.base].on = true; render(root, s); }
    else if (f === 'insitu') { s.insitu = el.checked; render(root, s); }
    else if (f === 'on') { s.rows[el.dataset.k].on = el.checked; el.closest('.cq-row').classList.toggle('off', !el.checked); }
    else { s.rows[el.dataset.k][f] = f === 'unit' ? el.value : num(el.value); if (f === 'price' || f === 'rec') save(s); }
    update(root, s); updateBatch(root, s); touched();
  });
  root.addEventListener('toggle', (e) => { if (e.target.matches?.('.cq-batch')) root.dataset.batchOpen = e.target.open ? '1' : ''; }, true);
  root.addEventListener('click', async (e) => {
    const preset = e.target.closest('[data-preset]')?.dataset.preset;
    if (preset) { applyPreset(s, preset); render(root, s); update(root, s); updateBatch(root, s); track('preset', s, { preset }); used = true; return; }
    const btn = e.target.closest('button[data-act]'); const act = btn?.dataset.act; if (!act) return;
    const batch = root.querySelector('.cq-batch-out');
    const text = act === 'copy' ? root.querySelector('.cq-out').dataset.text : act === 'link' ? location.href : act === 'batch-col' ? batch.dataset.col : batch.dataset.table;
    const done = btn.parentElement.querySelector('.cq-done');
    try { await navigator.clipboard.writeText(text); done.textContent = 'Copied'; }
    catch { done.textContent = 'Select and copy manually'; }
    track(act === 'copy' ? 'copy' : act === 'link' ? 'link' : 'batch_copy', s);
  });
}

if (typeof document !== 'undefined') document.querySelectorAll('[data-cueq]').forEach(mount);
