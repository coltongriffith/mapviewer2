// /ring-of-fire/ explorer. Ring-of-Fire specific (the shared one is scripts/viral/explorer.js);
// build.mjs copies this file to public/ring-of-fire/explorer.js.
// The map is Pacific-centred: longitudes are stored 0-360 (the Americas east of Asia), so the
// antimeridian is in the middle and nothing is split. Leaflet, the basemap and the data load
// only when the explorer nears the viewport, is linked to, or a shared view is opened.

const root = document.getElementById('wm-explore');
const cfg = JSON.parse(document.getElementById('wm-config').textContent);
const mapEl = root.querySelector('.ex-map');
const body = root.querySelector('.ex-body');
const $ = (s) => root.querySelector(s);
const WORLD = cfg.world;
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const color = Object.fromEntries(cfg.classes.map((c) => [c.k, c.color]));
const fmtN = (n) => Number(n).toLocaleString('en');
const LAYERS = ['q', 'v', 'p'];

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
  if (rel) track('related_map_click', { to: rel.getAttribute('href') });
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

// Countries on a Pacific-centred world: rings are made continuous across the antimeridian, then
// any ring that sits in the western hemisphere moves 360 degrees east. Old World rings are also
// repeated at +360 so the Atlantic side has land if the window is wider than the frame.
function unwrap(ring) {
  let shift = 0;
  return ring.map(([x, y], i) => {
    if (i) { const d = x - ring[i - 1][0]; if (d > 180) shift -= 360; else if (d < -180) shift += 360; }
    return [x + shift, y];
  });
}
function recentre(ring) {
  const r = unwrap(ring);
  const mean = r.reduce((a, p) => a + p[0], 0) / r.length;
  const off = mean < 0 ? 360 : 0;
  return r.map(([x, y]) => [x + off, y]);
}
function toGeo(topo) {
  const g = window.topojson.feature(topo, topo.objects.countries);
  const polys = [];
  for (const f of g.features) {
    if (f.properties?.name === 'Antarctica' || !f.geometry) continue;
    const gm = f.geometry;
    const list = gm.type === 'Polygon' ? [gm.coordinates] : gm.type === 'MultiPolygon' ? gm.coordinates : [];
    for (const poly of list) {
      const rings = poly.map(recentre);
      polys.push(rings);
      const mean = rings[0].reduce((a, p) => a + p[0], 0) / rings[0].length;
      if (mean > -30 && mean < 70) polys.push(rings.map((r) => r.map(([x, y]) => [x + 360, y])));
    }
  }
  return { type: 'Feature', geometry: { type: 'MultiPolygon', coordinates: polys } };
}

async function start() {
  loadCss('leaflet.css');
  const [, , data, topo, plates] = await Promise.all([
    loadScript('leaflet.js'), loadScript('topojson-client.min.js'),
    fetch(cfg.data).then((r) => r.json()), fetch('countries-110m.json').then((r) => r.json()),
    fetch(cfg.plates).then((r) => r.json()),
  ]);
  build(data.items, topo, plates.lines);
}

function build(items, topo, plateLines) {
  const L = window.L;
  mapEl.innerHTML = '';
  const BOUNDS = L.latLngBounds(WORLD);
  const map = L.map(mapEl, { zoomSnap: 0.25, minZoom: 1, maxZoom: 10, preferCanvas: true, worldCopyJump: false, maxBounds: [[-75, 60], [80, 340]], maxBoundsViscosity: 0.8 });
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

  const plateLayer = L.layerGroup(plateLines.map((f) => {
    const pts = []; for (let i = 0; i < f.length; i += 2) pts.push([f[i + 1], f[i]]);
    return L.polyline(pts, { color: color.p, weight: 1.6, dashArray: '6 5', opacity: 0.7, interactive: false, smoothFactor: 1 });
  }));

  const renderer = L.canvas({ padding: 0.3 });
  const rad = (it) => 2 + Math.max(0, (it.v - 6.5)) * 3.2;
  const volIcon = L.divIcon({ className: 'vol-ic', html: '<i></i>', iconSize: [19, 18], iconAnchor: [9.5, 10] });
  const sourceUrl = (it) => (cfg.sources[it.k].prefix + it.u);

  function popupHtml(it) {
    const src = cfg.sources[it.k];
    let h = `<div style="--c:${color[it.k]}"><div class="pop-t">${it.k === 'q' ? 'Earthquake, M7 and above' : esc(it.t || 'Holocene volcano')}</div><div class="pop-n">${esc(it.n)}</div>`;
    h += esc(it.c);
    for (const d of it.d || []) h += `<div style="margin-top:4px">${esc(d)}</div>`;
    h += `<div style="margin-top:4px">${it.r ? 'Inside' : 'Outside'} the Ring of Fire (${cfg.rimKm} km rule)</div>`;
    h += `<div style="margin-top:6px"><a href="${esc(sourceUrl(it))}" target="_blank" rel="noopener">${esc(src.label)}</a></div>`;
    return `${h}</div>`;
  }

  // Volcanoes sit under the quakes; bigger quakes draw last.
  const sorted = [...items].sort((a, b) => (b.k === 'v') - (a.k === 'v') || (a.v || 0) - (b.v || 0));
  const markers = sorted.map((it) => {
    const m = it.k === 'q'
      ? L.circleMarker([it.la, it.lo], { renderer, radius: rad(it), color: '#fff', weight: it.v >= 8 ? 1.4 : 0.8, fillColor: color.q, fillOpacity: it.v >= 8 ? 0.85 : 0.65 })
      : L.marker([it.la, it.lo], { icon: volIcon, keyboard: false, riseOnHover: true });
    m.bindPopup(() => popupHtml(it), { maxWidth: Math.max(200, Math.min(300, mapEl.clientWidth - 120)), autoPanPaddingTopLeft: [56, 16], autoPanPaddingBottomRight: [16, 16] });
    m.bindTooltip(it.n, { direction: 'top', offset: it.k === 'q' ? [0, -4] : [0, -8] });
    return [it, m];
  });
  const markerOf = new Map(markers);

  // ---------- state ----------
  const state = { preset: '', f: 0, shown: { q: true, v: true, p: true } };
  const preset = () => cfg.presets.find((p) => p.id === state.preset);
  const inBox = (it, b) => it.la >= b[0] && it.la <= b[2] && it.lo >= b[1] && it.lo <= b[3];
  const passes = (it) => { const r = cfg.filter.options[state.f].rim; return r < 0 || it.r === r; };
  const visible = (it) => state.shown[it.k] && passes(it);
  const isDefault = () => !state.preset && !state.f && LAYERS.every((k) => state.shown[k]);

  const filterSel = $('select[data-filter]');
  const listEl = $('.ex-list');
  const titleEl = $('.ex-title');
  const sumEl = $('.sum');
  const tourBar = $('.tour-bar');
  const stops = items.filter((i) => i.k === 'q' && i.v >= 9).sort((a, b) => a.y - b.y);

  // The list shows what is on screen for the preset (or the whole frame): the biggest quakes, then volcanoes by last eruption.
  let rows = [];
  function renderList(res) {
    const p = preset();
    const scope = p ? res.filter((it) => inBox(it, p.bbox)) : res;
    const qs = scope.filter((i) => i.k === 'q').sort((a, b) => b.v - a.v);
    const vs = scope.filter((i) => i.k === 'v').sort((a, b) => (b.v ?? -1e6) - (a.v ?? -1e6));
    rows = [...qs.slice(0, 12), ...vs.slice(0, 12)];
    titleEl.textContent = p ? p.label : isDefault() ? 'Biggest earthquakes' : 'Results';
    sumEl.textContent = `${fmtN(qs.length)} earthquakes · ${fmtN(vs.length)} volcanoes`;
    let html = '', n = 0;
    const li = (it, i) => `<li><button type="button" data-i="${i}" style="--c:${color[it.k]}"><i class="${it.k}"></i><span>${esc(it.n)}<small>${esc([it.k === 'q' ? null : (it.t || 'Volcano'), it.c, it.y != null ? (it.k === 'q' ? it.y : `last eruption ${it.y < 0 ? `${-it.y} BCE` : it.y}`) : (it.k === 'v' ? 'no known eruption date' : '')].filter(Boolean).join(' · '))}</small></span></button></li>`;
    if (qs.length) { html += '<li class="hd">Earthquakes</li>'; for (const it of qs.slice(0, 12)) html += li(it, n++); }
    if (vs.length) { html += '<li class="hd">Volcanoes</li>'; for (const it of vs.slice(0, 12)) html += li(it, n++); }
    listEl.innerHTML = html || '<li class="empty">Nothing to show</li>';
  }
  listEl.addEventListener('click', (e) => {
    const i = e.target.closest('button')?.dataset.i; if (i == null) return;
    touched('list');
    setPane('map');
    fly(rows[+i], Math.max(map.getZoom(), 5));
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
    filterSel.value = String(state.f);
    root.querySelectorAll('.tog').forEach((b) => b.setAttribute('aria-pressed', String(state.shown[b.dataset.k])));
    root.querySelectorAll('[data-preset]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.preset === state.preset)));
  }
  function refresh() {
    const res = [];
    for (const [it, m] of markers) {
      const on = visible(it);
      if (on) res.push(it);
      if (on && !map.hasLayer(m)) m.addTo(map);
      if (!on && map.hasLayer(m)) map.removeLayer(m);
    }
    if (state.shown.p) { if (!map.hasLayer(plateLayer)) plateLayer.addTo(map).eachLayer((l) => l.bringToBack()); } else if (map.hasLayer(plateLayer)) map.removeLayer(plateLayer);
    renderList(res); syncControls();
    return res;
  }
  function fitFrame(animate) { map.fitBounds(BOUNDS, { animate, padding: [4, 4] }); }
  function fitPreset(p) {
    const b = p.bbox;
    map.fitBounds([[b[0], b[1]], [b[2], b[3]]], { animate: true, maxZoom: 7, padding: [10, 10] });
  }
  function apply(patch, how, { refit = true } = {}) {
    stopTour();
    Object.assign(state, patch);
    if (state.preset) detail();
    refresh();
    if (refit) { if (state.preset) fitPreset(preset()); else fitFrame(true); }
    if (how) touched(how);
  }

  filterSel.addEventListener('change', () => apply({ f: +filterSel.value }, 'filter', { refit: false }));
  root.querySelectorAll('.tog').forEach((b) => b.addEventListener('click', () => {
    state.shown[b.dataset.k] = !state.shown[b.dataset.k]; refresh(); touched('toggle');
  }));
  root.querySelectorAll('[data-preset]').forEach((b) => b.addEventListener('click', () => {
    if (state.preset === b.dataset.preset) { reset(); return; }
    apply({ preset: b.dataset.preset }, 'preset');
    setPane('map');
  }));
  const reset = () => apply({ preset: '', f: 0, shown: { q: true, v: true, p: true } }, 'reset');
  $('[data-reset]').addEventListener('click', reset);

  function viewUrl() {
    const q = new URLSearchParams();
    if (state.preset) q.set('p', state.preset);
    if (state.f) q.set('f', String(state.f));
    const hide = LAYERS.filter((k) => !state.shown[k]);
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
    stopTour(); map.closePopup(); map.flyToBounds(BOUNDS, { duration: 1.4 });
  }
  tourRun = () => {
    if (!isDefault()) { Object.assign(state, { preset: '', f: 0, shown: { q: true, v: true, p: true } }); refresh(); }
    tour.paused = false; pauseBtn.textContent = 'Pause';
    setPane('map');
    touched('tour');
    showStop(0);
    // On a phone the map sits below the controls: bring the tour bar and map into view.
    if (window.matchMedia('(max-width: 899px)').matches) tourBar.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
  fitFrame(false);
  map.setMinZoom(Math.max(1, map.getBoundsZoom(BOUNDS) - 0.5));
  const q = new URLSearchParams(location.search);
  const p0 = q.get('p');
  const hide = (q.get('hide') || '').split(',');
  Object.assign(state, {
    preset: cfg.presets.some((p) => p.id === p0) ? p0 : '',
    f: Math.min(Math.max(+q.get('f') || 0, 0), cfg.filter.options.length - 1),
    shown: { q: !hide.includes('q'), v: !hide.includes('v'), p: !hide.includes('p') },
  });
  if (state.preset) detail();
  refresh();
  const v = (q.get('v') || '').split(',').map(Number);
  if (v.length === 3 && v.every(Number.isFinite)) map.setView([v[0], v[1]], v[2], { animate: false });
  else if (state.preset) fitPreset(preset());
  if (pendingTour) { pendingTour = false; setTimeout(() => tourRun(), 700); }
}

let started = false;
function go(trigger) {
  if (started) return; started = true;
  start().then(() => track('explorer_open', { trigger })).catch((e) => { console.error(e); mapEl.innerHTML = '<div class="loading">The map could not load. Please refresh the page.</div>'; });
}
const shared = ['p', 'f', 'hide', 'v'].some((k) => new URLSearchParams(location.search).has(k));
if (shared) go('shared_view');
else if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go('scroll'); } }, { rootMargin: '600px 0px' });
  io.observe(root);
} else go('scroll');
document.querySelectorAll('a[href="#explore"]').forEach((a) => a.addEventListener('click', () => go('link')));
