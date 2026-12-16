// /copper-deposits/ explorer. Copper-specific (the shared one is scripts/viral/explorer.js);
// build.mjs copies this file to public/copper-deposits/explorer.js.
// Leaflet, the basemap and the data load only when the explorer nears the viewport,
// is linked to, or a shared view is opened.

const root = document.getElementById('wm-explore');
const cfg = JSON.parse(document.getElementById('wm-config').textContent);
const mapEl = root.querySelector('.ex-map');
const body = root.querySelector('.ex-body');
const $ = (s) => root.querySelector(s);
const WORLD = cfg.world;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const color = Object.fromEntries(cfg.classes.map((c) => [c.k, c.color]));
const label = Object.fromEntries(cfg.classes.map((c) => [c.k, c.label]));
const NR_COLOR = '#6B7A90';
const fmtN = (n) => Number(n).toLocaleString('en');
const fmtCu = (cu) => `${cu >= 10 ? fmtN(Math.round(cu)) : cu >= 1 ? cu.toFixed(1) : cu.toFixed(2)} Mt Cu`;

// ---------- analytics: the site's own /api/track and gtag, no new scripts ----------
function sid() {
  try {
    let id = sessionStorage.getItem('em_live_sid');
    if (!id) { id = `${Date.now()}-${Math.random().toString(36).slice(2)}`; sessionStorage.setItem('em_live_sid', id); }
    return id;
  } catch { return null; }
}
function track(event, props) {
  const p = { page: cfg.page, ...props };
  try { if (typeof window.gtag === 'function') window.gtag('event', event, p); } catch { /* optional */ }
  const s = sid();
  if (!s) return;
  fetch('/api/track', {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ kind: 'event', session_id: s, event, props: p, automated: navigator.webdriver === true || undefined }),
  }).catch(() => { /* never block the page */ });
}
let interacted = false;
const touched = (how) => { if (interacted) return; interacted = true; track('first_map_interaction', { how }); };

// ---------- copy buttons (downloads, "Copy this view") ----------
async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; } catch { /* fall back */ }
  const t = document.createElement('textarea');
  t.value = text; t.style.position = 'fixed'; t.style.opacity = '0';
  document.body.appendChild(t); t.select();
  let ok = false;
  try { ok = document.execCommand('copy'); } catch { /* ignore */ }
  t.remove();
  return ok;
}
function flash(btn, text) {
  const was = btn.dataset.label || (btn.dataset.label = btn.textContent);
  btn.textContent = text;
  clearTimeout(btn._t);
  btn._t = setTimeout(() => { btn.textContent = was; }, 1600);
}

document.addEventListener('click', (e) => {
  const t = e.target;
  if (!(t instanceof Element)) return;
  const copy = t.closest('[data-copy]');
  if (copy) { copyText(copy.dataset.copy).then((ok) => flash(copy, ok ? 'Copied' : 'Copy failed')); return; }
  const dl = t.closest('a[download]');
  if (dl) {
    const href = dl.getAttribute('href') || '';
    const ext = href.split('.').pop().toLowerCase();
    track('map_download', { format: ext, file: href });
    return;
  }
  const rel = t.closest('.series a');
  if (rel) { track('related_map_click', { to: rel.getAttribute('href') }); return; }
  if (t.closest('[data-bc-cta]')) track('bc_claims_cta_click', { preset: 'bc' });
});

// ---------- lazy start ----------
let tourRun = null;
let pendingTour = false;
document.querySelectorAll('[data-tour]').forEach((b) => b.addEventListener('click', () => {
  go('tour');
  if (tourRun) setTimeout(() => tourRun(), 500); else pendingTour = true;
}));

const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
const loadCss = (href) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); };
function unwrap(ring) {
  let shift = 0;
  return ring.map(([x, y], i) => {
    if (i) { const d = x - ring[i - 1][0]; if (d > 180) shift -= 360; else if (d < -180) shift += 360; }
    return [x + shift, y];
  });
}
function toGeo(topo) {
  const g = window.topojson.feature(topo, topo.objects.countries);
  g.features = g.features.filter((f) => f.properties?.name !== 'Antarctica');
  for (const f of g.features) {
    const gm = f.geometry; if (!gm) continue;
    if (gm.type === 'Polygon') gm.coordinates = gm.coordinates.map(unwrap);
    if (gm.type === 'MultiPolygon') gm.coordinates = gm.coordinates.map((p) => p.map(unwrap));
  }
  return g;
}

async function start() {
  loadCss('leaflet.css');
  const [, , data, topo] = await Promise.all([
    loadScript('leaflet.js'), loadScript('topojson-client.min.js'),
    fetch(cfg.data).then((r) => r.json()), fetch('countries-110m.json').then((r) => r.json()),
  ]);
  build(data.items, topo);
}

function build(items, topo) {
  const L = window.L;
  mapEl.innerHTML = '';
  const map = L.map(mapEl, { zoomSnap: 0.25, minZoom: 1, maxZoom: 10, preferCanvas: true, maxBounds: [[-85, -220], [86, 220]], maxBoundsViscosity: 0.8 });
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution(cfg.credit);
  const landStyle = { color: '#C3D1DC', weight: 0.8, fillColor: '#FFFFFF', fillOpacity: 1 };
  let land = L.geoJSON(toGeo(topo), { style: landStyle, interactive: false }).addTo(map);
  let detailed = false;
  async function detail() {
    if (detailed) return; detailed = true;
    try {
      const t = await fetch('countries-50m.json').then((r) => r.json());
      const next = L.geoJSON(toGeo(t), { style: landStyle, interactive: false }).addTo(map);
      next.bringToBack(); map.removeLayer(land); land = next;
    } catch { detailed = false; }
  }

  const renderer = L.canvas({ padding: 0.3 });
  const sized = (it) => it.cu != null;
  const rad = (it) => Math.max(cfg.radius.min, it[cfg.radius.key] * cfg.radius.per + cfg.radius.min);

  function popupHtml(it) {
    let h = `<div style="--c:${color[it.k]}"><div class="pop-t">${esc(it.t || label[it.k])}</div><div class="pop-n">${esc(it.n)}</div>`;
    h += esc(it.l0);
    for (const d of it.d || []) h += `<div style="margin-top:4px">${esc(d)}</div>`;
    if (!sized(it)) h += '<div style="margin-top:4px">Size not reported</div>';
    if (it.u) h += `<div style="margin-top:6px"><a href="${esc(it.u)}" target="_blank" rel="noopener">${esc(cfg.sourceLabel)}</a></div>`;
    return `${h}</div>`;
  }

  // Sized deposits draw on top, the biggest last; "size not reported" ones are hollow grey rings underneath.
  const sorted = [...items].sort((a, b) => (sized(a) - sized(b)) || (a.v || 0) - (b.v || 0));
  const markers = sorted.map((it) => {
    const m = sized(it)
      ? L.circleMarker([it.la, it.lo], { renderer, radius: rad(it), color: '#fff', weight: 1, fillColor: color[it.k], fillOpacity: 0.9 })
      : L.circleMarker([it.la, it.lo], { renderer, radius: cfg.nrRadius, color: NR_COLOR, weight: 1.4, fill: false, opacity: 0.9 });
    m.bindPopup(() => popupHtml(it), { maxWidth: 300, autoPanPadding: [16, 16] });
    m.bindTooltip(it.n, { direction: 'top', offset: [0, -4] });
    return [it, m];
  });
  const markerOf = new Map(markers);

  // ---------- state ----------
  const state = { country: '', min: 0, preset: '', shown: { por: true, sed: true, nr: true } };
  const preset = () => cfg.presets.find((p) => p.id === state.preset);
  const inPreset = (it, p) => (!p.countries || p.countries.includes(it.l0)) && (!p.k || p.k.includes(it.k))
    && (!p.bbox || (it.la >= p.bbox[0] && it.la <= p.bbox[2] && it.lo >= p.bbox[1] && it.lo <= p.bbox[3]));
  const visible = (it) => {
    const p = preset();
    return (!state.country || it.l0 === state.country) && (!p || inPreset(it, p))
      && it.v >= cfg.filter.options[state.min].min && state.shown[it.k] && (sized(it) || state.shown.nr);
  };
  const isDefault = () => !state.country && !state.preset && !state.min && state.shown.por && state.shown.sed && state.shown.nr;

  const countrySel = $('select[data-country]');
  const filterSel = $('select[data-filter]');
  const listEl = $('.ex-list');
  const titleEl = $('.ex-title');
  const sumEl = $('.sum');
  const cta = $('.bc-cta');
  const tourBar = $('.tour-bar');
  const featured = items.filter((it) => it.rank).sort((a, b) => a.rank - b.rank);

  countrySel.innerHTML = `<option value="">All countries</option>${[...new Set(items.map((i) => i.l0))].sort().map((v) => `<option>${esc(v)}</option>`).join('')}`;

  let rows = [];
  function renderList(res) {
    const dflt = isDefault();
    rows = dflt ? featured : [...res].sort((a, b) => (b.v || 0) - (a.v || 0)).slice(0, 200);
    const p = preset();
    titleEl.textContent = dflt ? 'Largest mapped deposits' : p ? p.label : state.country || 'Results';
    sumEl.textContent = `${fmtN(res.length)} ${res.length === 1 ? 'result' : 'results'}`;
    listEl.innerHTML = rows.map((it, i) => `<li><button type="button" data-i="${i}" style="--c:${color[it.k]}"><i${sized(it) ? '' : ' class="nr"'}></i><span>${esc(it.n)}<small>${esc([it.t || label[it.k], it.l0, sized(it) ? fmtCu(it.cu) : 'size not reported'].join(' · '))}</small></span></button></li>`).join('')
      || '<li class="empty">No results</li>';
  }
  listEl.addEventListener('click', (e) => {
    const i = e.target.closest('button')?.dataset.i; if (i == null) return;
    touched('list');
    const it = rows[+i];
    setPane('map');
    fly(it, Math.max(map.getZoom(), 5));
  });
  function fly(it, z) {
    const m = markerOf.get(it);
    if (!map.hasLayer(m)) m.addTo(map);
    let done = false;
    const open = () => { if (!done) { done = true; m.openPopup(); } };
    map.once('moveend', open); setTimeout(open, 900);
    map.setView([it.la, it.lo], z, { animate: true });
  }

  function syncControls() {
    countrySel.value = state.country;
    filterSel.value = String(state.min);
    root.querySelectorAll('.tog').forEach((b) => b.setAttribute('aria-pressed', String(state.shown[b.dataset.k])));
    root.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === state.preset)));
    cta.hidden = !preset()?.cta;
  }
  function refresh() {
    const res = [];
    for (const [it, m] of markers) {
      const on = visible(it);
      if (on) res.push(it);
      if (on && !map.hasLayer(m)) { m.addTo(map); if (!sized(it)) m.bringToBack(); }
      if (!on && map.hasLayer(m)) map.removeLayer(m);
    }
    renderList(res); syncControls();
    return res;
  }
  function fit(arr, maxZoom) {
    if (!arr.length) return;
    if (arr.length === 1) { map.setView([arr[0].la, arr[0].lo], 6); return; }
    map.fitBounds(L.latLngBounds(arr.map((it) => [it.la, it.lo])).pad(0.15), { maxZoom, animate: true });
  }
  function apply(patch, how, { refit = true } = {}) {
    stopTour();
    Object.assign(state, patch);
    if (state.country || state.preset) detail();
    const res = refresh();
    if (refit) { if (state.country || state.preset) fit(res, state.preset ? 7 : 5); else map.fitBounds(WORLD, { animate: true }); }
    if (how) touched(how);
  }

  countrySel.addEventListener('change', () => apply({ country: countrySel.value, preset: '' }, 'country'));
  filterSel.addEventListener('change', () => apply({ min: +filterSel.value }, 'filter', { refit: false }));
  root.querySelectorAll('.tog').forEach((b) => b.addEventListener('click', () => {
    state.shown[b.dataset.k] = !state.shown[b.dataset.k]; refresh(); touched('toggle');
  }));
  root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    if (state.preset === b.dataset.preset) { reset(); return; }
    apply({ preset: b.dataset.preset, country: '' }, 'preset');
    setPane('map');
  }));
  const reset = () => apply({ country: '', min: 0, preset: '', shown: { por: true, sed: true, nr: true } }, 'reset');
  $('[data-reset]').addEventListener('click', reset);

  function viewUrl() {
    const q = new URLSearchParams();
    if (state.country) q.set('c', state.country);
    if (state.preset) q.set('p', state.preset);
    if (state.min) q.set('m', String(state.min));
    const hide = Object.keys(state.shown).filter((k) => !state.shown[k]);
    if (hide.length) q.set('hide', hide.join(','));
    const c = map.getCenter();
    q.set('v', `${c.lat.toFixed(2)},${c.lng.toFixed(2)},${map.getZoom()}`);
    return `${location.origin}${location.pathname}?${q}#explore`;
  }
  const copyView = $('[data-copy-view]');
  copyView.addEventListener('click', () => copyText(viewUrl()).then((ok) => flash(copyView, ok ? 'Copied' : 'Copy failed')));

  // ---------- phone Map / List panes ----------
  function setPane(p) {
    body.dataset.pane = p;
    root.querySelectorAll('[data-pane-btn]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.paneBtn === p)));
    if (p === 'map') setTimeout(() => map.invalidateSize(), 50);
  }
  root.querySelectorAll('[data-pane-btn]').forEach((b) => b.addEventListener('click', () => setPane(b.dataset.paneBtn)));

  // ---------- guided tour with Previous / Pause / Next ----------
  const stops = featured;
  const tour = { i: -1, paused: false, timer: null, token: 0 };
  const prevBtn = $('[data-tour-prev]'), nextBtn = $('[data-tour-next]'), pauseBtn = $('[data-tour-pause]'), countEl = $('.tour-count');
  function stopTour() {
    tour.token += 1; clearTimeout(tour.timer); tour.i = -1;
    tourBar.hidden = true;
  }
  function showStop(i) {
    clearTimeout(tour.timer);
    if (i >= stops.length) { endTour(); return; }
    i = Math.max(0, i);
    const token = ++tour.token;
    tour.i = i;
    tourBar.hidden = false;
    countEl.textContent = `${i + 1} / ${stops.length}`;
    prevBtn.disabled = i === 0;
    const it = stops[i], m = markerOf.get(it);
    if (!map.hasLayer(m)) m.addTo(map);
    let done = false;
    const arrive = () => {
      if (done || token !== tour.token) return;
      done = true; m.openPopup();
      if (!tour.paused) tour.timer = setTimeout(() => showStop(i + 1), cfg.tour.ms);
    };
    map.once('moveend', arrive); setTimeout(arrive, 1900);
    map.flyTo([it.la, it.lo], cfg.tour.zoom, { duration: 1.5 });
  }
  function endTour() {
    stopTour(); map.closePopup(); map.flyToBounds(WORLD, { duration: 1.4 });
  }
  tourRun = () => {
    if (!isDefault()) { Object.assign(state, { country: '', min: 0, preset: '', shown: { por: true, sed: true, nr: true } }); refresh(); }
    tour.paused = false; pauseBtn.textContent = 'Pause';
    setPane('map');
    touched('tour');
    showStop(0);
  };
  prevBtn.addEventListener('click', () => { touched('tour'); showStop(tour.i - 1); });
  nextBtn.addEventListener('click', () => { touched('tour'); showStop(tour.i + 1); });
  pauseBtn.addEventListener('click', () => {
    tour.paused = !tour.paused;
    pauseBtn.textContent = tour.paused ? 'Resume' : 'Pause';
    clearTimeout(tour.timer);
    if (!tour.paused && tour.i >= 0) tour.timer = setTimeout(() => showStop(tour.i + 1), 1200);
  });

  // ---------- user input on the map itself ----------
  ['pointerdown', 'wheel', 'keydown'].forEach((ev) => mapEl.addEventListener(ev, () => touched('map'), { passive: true, once: true }));

  // ---------- initial view (shared link or default) ----------
  setPane('map');
  map.fitBounds(WORLD, { animate: false });
  const q = new URLSearchParams(location.search);
  const p0 = q.get('p');
  const hide = (q.get('hide') || '').split(',');
  Object.assign(state, {
    country: q.get('c') && items.some((i) => i.l0 === q.get('c')) ? q.get('c') : '',
    preset: cfg.presets.some((p) => p.id === p0) ? p0 : '',
    min: Math.min(Math.max(+q.get('m') || 0, 0), cfg.filter.options.length - 1),
    shown: { por: !hide.includes('por'), sed: !hide.includes('sed'), nr: !hide.includes('nr') },
  });
  if (state.country || state.preset) detail();
  const res = refresh();
  const v = (q.get('v') || '').split(',').map(Number);
  if (v.length === 3 && v.every(Number.isFinite)) map.setView([v[0], v[1]], v[2], { animate: false });
  else if (state.country || state.preset) fit(res, state.preset ? 7 : 5);
  if (pendingTour) { pendingTour = false; setTimeout(() => tourRun(), 700); }
}

let started = false;
function go(trigger) {
  if (started) return; started = true;
  start().then(() => track('explorer_open', { trigger })).catch((e) => { console.error(e); mapEl.innerHTML = '<div class="loading">The map could not load. Please refresh the page.</div>'; });
}
const shared = ['c', 'p', 'm', 'hide', 'v'].some((k) => new URLSearchParams(location.search).has(k));
if (shared) go('shared_view');
else if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go('scroll'); } }, { rootMargin: '600px 0px' });
  io.observe(root);
} else go('scroll');
document.querySelectorAll('a[href="#explore"]').forEach((a) => a.addEventListener('click', () => go('link')));
