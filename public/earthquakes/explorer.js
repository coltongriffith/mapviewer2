// Generic interactive world map for the series pages (copied next to each page by
// scripts/viral/lib.mjs#copyMapAssets). The page supplies a JSON config
// (#wm-config): data file, drill-down levels, colour classes, an optional numeric
// filter. Points draw as canvas circles, so tens of thousands stay fast. Loads
// Leaflet, the basemap and the data only when the map nears the viewport.

const root = document.getElementById('wm-explore');
const cfg = JSON.parse(document.getElementById('wm-config').textContent);
const mapEl = root.querySelector('.ex-map');
const crumb = root.querySelector('.crumb');
const title = root.querySelector('.ex-title');
const sum = root.querySelector('.sum');
const list = root.querySelector('.ex-list');
const selects = [...root.querySelectorAll('select[data-level]')];
const filterSel = root.querySelector('select[data-filter]');
const WORLD = cfg.world || [[-50, -165], [75, 175]];
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const color = Object.fromEntries(cfg.classes.map((c) => [c.k, c.color]));
const label = Object.fromEntries(cfg.classes.map((c) => [c.k, c.label]));

const loadScript = (src) => new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
const loadCss = (href) => { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); };

// Rings crossing the antimeridian (Russia, Fiji) jump +180 -> -180; keep longitudes continuous.
function unwrap(ring) {
  let shift = 0;
  return ring.map(([x, y], i) => {
    if (i) { const d = x - ring[i - 1][0]; if (d > 180) shift -= 360; else if (d < -180) shift += 360; }
    return [x + shift, y];
  });
}
function toGeo(topo) {
  const g = window.topojson.feature(topo, topo.objects.countries);
  if (!cfg.antarctica) g.features = g.features.filter((f) => f.properties?.name !== 'Antarctica');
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
  // Live items (e.g. volcanoes erupting now) come from an API; the page may have started the
  // request already (window.wmLive). Without it the map simply shows no live markers.
  const live = cfg.liveUrl ? await (window.wmLive || fetch(cfg.liveUrl).then((r) => (r.ok ? r.json() : null))).catch(() => null) : null;
  const fresh = live && !live.stale && live.volcanoes?.length && (!live.fetched || Date.now() - Date.parse(live.fetched) < 45 * 864e5);
  liveIds = fresh ? new Set(live.volcanoes.map((v) => v.id)) : null;
  liveRecs = fresh ? new Map(live.volcanoes.map((v) => [v.id, v])) : new Map();
  liveThrough = fresh ? live.through : null;
  const extra = cfg.overlay ? await fetch(cfg.overlay.file).then((r) => r.json()).catch(() => null) : null;
  build(data.items, topo, extra);
}

function build(items, topo, overlay) {
  const L = window.L;
  mapEl.innerHTML = '';
  const map = L.map(mapEl, { zoomSnap: 0.25, minZoom: 1, maxZoom: 10, preferCanvas: true, maxBounds: [[-85, -220], [86, 220]], maxBoundsViscosity: 0.8 });
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution(cfg.credit || 'Borders: Natural Earth');
  const landStyle = { color: '#C3D1DC', weight: 0.8, fillColor: '#FFFFFF', fillOpacity: 1 };
  let land = L.geoJSON(toGeo(topo), { style: landStyle, interactive: false }).addTo(map);
  if (overlay) L.geoJSON(overlay, { style: cfg.overlay.style, interactive: false }).addTo(map);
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
  const shown = Object.fromEntries(cfg.classes.map((c) => [c.k, true]));
  const state = { path: [], filter: 0 };
  const levels = cfg.levels;
  const rad = (it) => (cfg.radius?.key ? Math.max(cfg.radius.min, (it[cfg.radius.key] - cfg.radius.from) * cfg.radius.per + cfg.radius.min) : (cfg.radius?.min || 5));

  function popupHtml(it) {
    let h = `<div style="--c:${color[it.k]}"><div class="pop-t">${esc(it.t || label[it.k])}</div><div class="pop-n">${esc(it.n)}</div>`;
    if (it.s) h += `<span class="pop-s">${esc(it.s)}</span> `;
    if (it.ap) h += `<span class="pop-s">approx.</span> `;
    h += esc([it.l1, it.l0].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(', '));
    for (const d of it.d || []) h += `<div style="margin-top:4px">${esc(d)}</div>`;
    if (it.u) h += `<div style="margin-top:6px"><a href="${esc((cfg.urlPrefix || '') + it.u)}" target="_blank" rel="noopener">${esc(cfg.sourceLabel || 'Source')}</a></div>`;
    return `${h}</div>`;
  }

  // Bigger and more important points draw last (on top).
  const order = cfg.classes.map((c) => c.k);
  const sorted = [...items].sort((a, b) => order.indexOf(b.k) - order.indexOf(a.k) || (a[cfg.radius?.key] || 0) - (b[cfg.radius?.key] || 0));
  const liveIcon = cfg.live ? L.divIcon({ className: '', iconSize: [22, 22], iconAnchor: [11, 14], popupAnchor: [0, -12], html: '<div class="wm-live"><b></b><i></i><i></i><i></i></div>' }) : null;
  const markers = sorted.map((it) => {
    const m = L.circleMarker([it.la, it.lo], { renderer, radius: rad(it), color: it.h ? '#C81E1E' : '#fff', weight: it.h ? 2.5 : 1, fillColor: color[it.k], fillOpacity: 0.9 });
    m.bindPopup(() => popupHtml(it), { maxWidth: 300, autoPanPadding: [16, 16] });
    m.bindTooltip(it.n, { direction: 'top', offset: [0, -4] });
    return [it, m];
  });
  // Live items (e.g. continuing eruptions) are their own layer with their own toggle: an animated
  // DOM marker per item, independent of the historical classes and filters above.
  const liveOn = { on: true };
  const liveMarkers = liveIds ? sorted.filter(isLive).map((it) => {
    const m = L.marker([it.la, it.lo], { icon: liveIcon, title: `${it.n}: ${cfg.live.label}`, zIndexOffset: 1000, keyboard: false });
    m.bindPopup(() => popupHtml(it) + `<div class="pop-s" style="margin-top:6px">Continuing eruption${liveRecs.get(it.id)?.last ? ` · latest report ${esc(liveRecs.get(it.id).last)}` : ''}</div>`, { maxWidth: 300, autoPanPadding: [16, 16] });
    m.bindTooltip(it.n, { direction: 'top', offset: [0, -4] });
    return [it, m];
  }) : [];

  const tl = cfg.timeline;
  state.year = tl ? tl.to : null;
  const passFilter = (it) => (!cfg.filter || it[cfg.filter.key] >= cfg.filter.options[state.filter].min) && (!tl || it[tl.key] <= state.year);
  const inPath = (it) => state.path.every((v, i) => it[levels[i].key] === v);
  const scoped = () => items.filter((it) => inPath(it) && passFilter(it));

  function refresh() {
    for (const [it, m] of markers) {
      const on = shown[it.k] && passFilter(it) && (state.path.length < levels.length ? true : inPath(it));
      if (on && !map.hasLayer(m)) m.addTo(map);
      if (!on && map.hasLayer(m)) map.removeLayer(m);
    }
    for (const [it, m] of liveMarkers) {
      const on = liveOn.on && (state.path.length < levels.length ? true : inPath(it));
      if (on && !map.hasLayer(m)) m.addTo(map);
      if (!on && map.hasLayer(m)) map.removeLayer(m);
    }
    renderList(); renderCrumb();
  }
  function fit(arr, maxZoom) {
    if (!arr.length) return;
    if (arr.length === 1) { map.setView([arr[0].la, arr[0].lo], 6); return; }
    map.fitBounds(L.latLngBounds(arr.map((it) => [it.la, it.lo])).pad(0.15), { maxZoom, animate: true });
  }
  function renderCrumb() {
    const parts = [`<button type="button" data-go="-1">World</button>`];
    state.path.forEach((v, i) => parts.push(i < state.path.length - 1 ? `<button type="button" data-go="${i}">${esc(v)}</button>` : esc(v)));
    crumb.innerHTML = parts.join(' › ');
  }
  crumb.addEventListener('click', (e) => {
    const go = e.target.closest('button')?.dataset.go;
    if (go != null) setLevel(+go + 1, '');
  });

  function renderList() {
    const all = scoped().filter((it) => shown[it.k]);
    const counts = cfg.classes.map((c) => [c, all.filter((it) => it.k === c.k).length]).filter(([, n]) => n);
    sum.textContent = `${all.length.toLocaleString('en')} ${all.length === 1 ? cfg.unit.one : cfg.unit.many}: ${counts.map(([c, n]) => `${n.toLocaleString('en')} ${c.short || c.label}`.toLowerCase()).join(' · ')}`;
    const deep = state.path.length >= (cfg.listFrom ?? levels.length);
    if (!deep) {
      title.textContent = cfg.listPrompt;
      list.innerHTML = '';
      return;
    }
    title.textContent = `${state.path[state.path.length - 1] || 'World'}`;
    const sorted = [...all].sort(cfg.listSort === 'v' ? (a, b) => (b.v ?? 0) - (a.v ?? 0) : (a, b) => order.indexOf(a.k) - order.indexOf(b.k) || a.n.localeCompare(b.n));
    const rows = sorted.slice(0, 400);
    list.innerHTML = rows.map((it, i) => `<li><button type="button" data-i="${i}" style="--c:${color[it.k]}"><i></i><span>${esc(it.n)}<small>${esc(it.t || label[it.k])}${it.s ? ` · ${esc(it.s)}` : ''}</small></span></button></li>`).join('')
      + (sorted.length > rows.length ? `<li class="more">Showing ${rows.length.toLocaleString('en')} of ${sorted.length.toLocaleString('en')}</li>` : '');
    list.onclick = (e) => {
      const i = e.target.closest('button')?.dataset.i; if (i == null) return;
      const it = rows[+i]; const m = markers.find(([x]) => x === it)[1];
      map.once('moveend', () => m.openPopup());
      map.setView([it.la, it.lo], Math.max(map.getZoom(), 5), { animate: true });
      if (window.matchMedia('(max-width: 899px)').matches) mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }

  function fillLevel(i) {
    const sel = selects[i]; if (!sel) return;
    const pool = items.filter((it) => state.path.slice(0, i).every((v, j) => it[levels[j].key] === v));
    const vals = [...new Set(pool.map((it) => it[levels[i].key]).filter(Boolean))].sort();
    sel.innerHTML = `<option value="">${esc(levels[i].all)}</option>${vals.map((v) => `<option>${esc(v)}</option>`).join('')}`;
    sel.disabled = i > state.path.length;
  }
  function setLevel(depth, value) {
    state.path = state.path.slice(0, depth);
    if (value) state.path.push(value);
    selects.forEach((s, i) => { s.value = state.path[i] || ''; if (i > state.path.length) { s.innerHTML = `<option value="">${esc(levels[i].all)}</option>`; s.disabled = true; } });
    fillLevel(state.path.length);
    if (state.path.length) { detail(); fit(scoped(), state.path.length >= levels.length ? 8 : 5); } else map.fitBounds(WORLD, { animate: true });
    refresh();
  }
  selects.forEach((s, i) => s.addEventListener('change', () => setLevel(i, s.value)));
  filterSel?.addEventListener('change', () => { state.filter = +filterSel.value; refresh(); });
  root.querySelectorAll('.tog').forEach((b) => b.addEventListener('click', () => {
    shown[b.dataset.k] = !shown[b.dataset.k]; b.setAttribute('aria-pressed', String(shown[b.dataset.k])); refresh();
  }));
  const togBar = root.querySelector('.toggles');
  if (cfg.toggleLabel) togBar.insertAdjacentHTML('afterbegin', `<span class="tog-h">${esc(cfg.toggleLabel)}</span>`);
  if (liveMarkers.length) {
    const day = liveThrough ? new Date(`${liveThrough}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
    togBar.insertAdjacentHTML('beforeend', `<span class="tog-h tog-live">${esc(cfg.live.label)}</span><button type="button" class="tog tog-live" aria-pressed="true" style="--c:#C81E1E"><i></i>${liveMarkers.length} continuing${day ? ` · as of ${esc(day)}` : ''}</button>`);
    const lb = togBar.querySelector('button.tog-live');
    lb.addEventListener('click', () => { liveOn.on = !liveOn.on; lb.setAttribute('aria-pressed', String(liveOn.on)); refresh(); });
  }

  // Timelapse: replay the items year by year, newest year's points flashing.
  if (tl) {
    const bar = document.createElement('div');
    bar.className = 'tl';
    bar.innerHTML = `<button type="button" class="tl-play" aria-label="Play">▶ Play ${tl.from} to ${tl.to}</button><input type="range" min="${tl.from}" max="${tl.to}" value="${tl.to}" aria-label="Year"><b class="tl-year">${tl.to}</b><span class="tl-count"></span>`;
    root.querySelector('.toggles').after(bar);
    const btn = bar.querySelector('.tl-play'), range = bar.querySelector('input'), yearEl = bar.querySelector('.tl-year'), countEl = bar.querySelector('.tl-count');
    const flash = L.layerGroup().addTo(map);
    let timer = null;
    const setYear = (y, pulse) => {
      state.year = y; range.value = y; yearEl.textContent = y;
      refresh();
      const n = items.filter((it) => shown[it.k] && passFilter(it)).length;
      countEl.textContent = `${n.toLocaleString('en')} so far`;
      flash.clearLayers();
      if (pulse) for (const [it] of markers) if (it[tl.key] === y && shown[it.k] && passFilter(it)) {
        L.circleMarker([it.la, it.lo], { renderer, radius: rad(it) + 6, color: color[it.k], weight: 2, fill: false, opacity: 0.9, interactive: false }).addTo(flash);
      }
    };
    const stop = () => { clearInterval(timer); timer = null; btn.textContent = `▶ Play ${tl.from} to ${tl.to}`; };
    btn.addEventListener('click', () => {
      if (timer) { stop(); return; }
      if (state.path.length) setLevel(0, '');
      let y = state.year >= tl.to ? tl.from : state.year;
      btn.textContent = '❚❚ Pause';
      setYear(y, true);
      timer = setInterval(() => { y += 1; if (y > tl.to) { stop(); flash.clearLayers(); return; } setYear(y, true); }, tl.ms || 140);
    });
    range.addEventListener('input', () => { stop(); setYear(+range.value, true); });
  }

  // "Take me to …" buttons: fly to a random live item and open it.
  flyTo = (k) => {
    const pool = k === 'live' ? liveMarkers.filter(() => liveOn.on) : markers.filter(([it]) => (k === 'hot' ? it.h : it.k === k) && shown[it.k] && passFilter(it));
    if (!pool.length) return;
    const [it, m] = pool[Math.floor(Math.random() * pool.length)];
    map.once('moveend', () => m.openPopup());
    map.flyTo([it.la, it.lo], 6, { duration: 1.6 });
  };
  fillLevel(0);
  map.fitBounds(WORLD, { animate: false });
  refresh();
  if (pendingFly) { const k = pendingFly; pendingFly = null; setTimeout(() => flyTo(k), 700); }

  // Guided tour: fly through items ranked 1..n (it.rank), opening each one.
  tourRun = () => {
    const stops = markers.filter(([it]) => it.rank).sort((a, b) => a[0].rank - b[0].rank);
    if (!stops.length) return;
    if (state.path.length) setLevel(0, '');
    let i = 0;
    const next = () => {
      if (i >= stops.length) { map.closePopup(); map.flyToBounds(WORLD, { duration: 1.4 }); return; }
      const [it, m] = stops[i++];
      if (!map.hasLayer(m)) m.addTo(map);
      map.once('moveend', () => { m.openPopup(); tourTimer = setTimeout(next, cfg.tour?.ms || 3800); });
      map.flyTo([it.la, it.lo], cfg.tour?.zoom || 5, { duration: 1.5 });
    };
    clearTimeout(tourTimer);
    next();
  };
  if (pendingTour) { pendingTour = false; setTimeout(() => tourRun(), 700); }
  built = true;
  if (pendingPlay) { pendingPlay = false; setTimeout(() => root.querySelector('.tl-play')?.click(), 700); }
}
let built = false;
let pendingPlay = false;
let tourRun = null;
let tourTimer = null;
let pendingTour = false;
document.querySelectorAll('[data-tour]').forEach((b) => b.addEventListener('click', () => {
  if (tourRun) setTimeout(() => tourRun(), 600); else pendingTour = true;
}));
document.querySelectorAll('[data-play]').forEach((b) => b.addEventListener('click', () => {
  if (built) setTimeout(() => root.querySelector('.tl-play')?.click(), 600); else pendingPlay = true;
}));
let flyTo = null;
let liveIds = null;
let liveRecs = new Map();
let liveThrough = null;
// An item is live if the live API lists it, or (without an API) if it is in cfg.live.k.
const isLive = (it) => (liveIds ? liveIds.has(it.id) : Boolean(cfg.live?.k) && it.k === cfg.live.k);
let pendingFly = null;
document.querySelectorAll('[data-fly]').forEach((b) => b.addEventListener('click', () => {
  const k = b.dataset.fly;
  if (flyTo) setTimeout(() => flyTo(k), 600); else pendingFly = k;
}));

let started = false;
const go = () => { if (started) return; started = true; start().catch((e) => { console.error(e); mapEl.innerHTML = '<div class="loading">The map could not load. Please refresh the page.</div>'; }); };
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: '600px 0px' });
  io.observe(root);
} else go();
document.querySelector('a[href="#explore"]')?.addEventListener('click', go);
