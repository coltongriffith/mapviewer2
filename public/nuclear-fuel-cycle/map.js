// Interactive nuclear fuel cycle map: World > continent > country drill-down,
// a site list per country, popups, and a toggle per stage. Loads Leaflet, the
// basemap and the data only when the map section nears the viewport, so the
// hero image stays the first thing to load. No tile server: the basemap is
// Natural Earth country outlines (world-atlas TopoJSON), served from this folder.

const STAGES = {
  m: { label: 'Uranium mine', color: '#D97706' },
  e: { label: 'Enrichment, conversion or mill', color: '#2563EB' },
  r: { label: 'Nuclear power plant', color: '#DC2626' },
  w: { label: 'Waste site', color: '#7C3AED' },
};
const ORDER = { m: 0, e: 1, r: 2, w: 3 };
const STATUS = {
  operating: 'Operating', closed: 'Closed', development: 'In development', 'care-and-maintenance': 'Paused',
  'under construction': 'Under construction', 'permanently shut down': 'Shut down', suspended: 'Suspended', licensed: 'Licensed — first disposal pending',
  planned: 'Planned', uncertain: 'Status uncertain', proposed: 'Proposed', cancelled: 'Cancelled',
};
const WORLD = [[-50, -165], [75, 175]];
const CONTINENTS = ['Africa', 'Asia', 'Europe', 'North America', 'Oceania', 'South America'];

const root = document.getElementById('nfc-explore');
const mapEl = document.getElementById('nfc-map');
const selCont = document.getElementById('nfc-continent');
const selCountry = document.getElementById('nfc-country');
const crumb = document.getElementById('nfc-crumb');
const listTitle = document.getElementById('nfc-list-title');
const listSum = document.getElementById('nfc-sum');
const list = document.getElementById('nfc-list');
const iconFor = (k) => root.querySelector(`.tog[data-k="${k}"] .badge svg`).outerHTML;

const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function loadScript(src) {
  return new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = rej; document.head.appendChild(s); });
}
function loadCss(href) { const l = document.createElement('link'); l.rel = 'stylesheet'; l.href = href; document.head.appendChild(l); }

async function start() {
  loadCss('leaflet.css');
  const [, , data, topo110] = await Promise.all([
    loadScript('leaflet.js'), loadScript('topojson-client.min.js'),
    fetch('sites.json').then((r) => r.json()), fetch('countries-110m.json').then((r) => r.json()),
  ]);
  build(data.sites, topo110);
}

// Rings that cross the antimeridian (Russia, Fiji) jump from +180 to -180, which Leaflet
// draws as a band across the whole map. Unwrap each ring so its longitudes stay continuous
// (Chukotka then runs past 180, which Leaflet draws correctly east of the date line).
function unwrapRing(ring) {
  let shift = 0;
  return ring.map(([x, y], i) => {
    if (i) { const d = x + shift - (ring[i - 1][0] + shiftPrev); if (d > 180) shift -= 360; else if (d < -180) shift += 360; }
    shiftPrev = shift;
    return [x + shift, y];
  });
}
let shiftPrev = 0;
function toGeo(topo) {
  const g = window.topojson.feature(topo, topo.objects.countries);
  g.features = g.features.filter((f) => f.properties?.name !== 'Antarctica');
  for (const f of g.features) {
    const geom = f.geometry;
    if (!geom) continue;
    if (geom.type === 'Polygon') geom.coordinates = geom.coordinates.map((r) => { shiftPrev = 0; return unwrapRing(r); });
    if (geom.type === 'MultiPolygon') geom.coordinates = geom.coordinates.map((p) => p.map((r) => { shiftPrev = 0; return unwrapRing(r); }));
  }
  return g;
}

function build(sites, topo110) {
  const L = window.L;
  mapEl.innerHTML = '';
  const map = L.map(mapEl, {
    zoomSnap: 0.25, minZoom: 1, maxZoom: 10, worldCopyJump: false,
    maxBounds: [[-62, -200], [86, 200]], maxBoundsViscosity: 0.8, attributionControl: true,
  });
  map.attributionControl.setPrefix(false);
  map.attributionControl.addAttribution('Borders: Natural Earth');
  const landStyle = { color: '#C3D1DC', weight: 0.8, fillColor: '#FFFFFF', fillOpacity: 1 };
  let land = L.geoJSON(toGeo(topo110), { style: landStyle, interactive: false }).addTo(map);
  let detailed = false;
  async function detail() {
    if (detailed) return; detailed = true;
    try {
      const t = await fetch('countries-50m.json').then((r) => r.json());
      const next = L.geoJSON(toGeo(t), { style: landStyle, interactive: false }).addTo(map);
      next.bringToBack(); map.removeLayer(land); land = next;
    } catch { detailed = false; }
  }

  const shown = { m: true, e: true, r: true, w: true };
  const state = { continent: '', country: '' };
  const markers = new Map();

  const pinIcon = (s, size) => L.divIcon({
    className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], popupAnchor: [0, -size / 2],
    html: `<div class="nfc-pin${s.op ? '' : s.s === 'suspended' ? ' sus' : s.s === 'licensed' ? ' lic' : ' off'}" style="--c:${STAGES[s.k].color};width:${size}px;height:${size}px">${iconFor(s.k).replace(/width="\d+" height="\d+"/, `width="${Math.round(size * 0.6)}" height="${Math.round(size * 0.6)}"`)}</div>`,
  });

  function popupHtml(s) {
    const st = STAGES[s.k];
    let body = `<div style="--c:${st.color}"><div class="pop-t">${esc(s.t || st.label)}</div><div class="pop-n">${esc(s.n)}</div>`;
    body += `<span class="pop-s">${esc(STATUS[s.s] || s.s)}</span> · ${esc(s.c)}`;
    if (s.units) {
      body += `<table class="pop-u"><tbody>${s.units.map(([n, us, mw, type, year]) => `<tr><td><b>${esc(n)}</b></td><td>${esc(STATUS[us] || us)}</td><td>${mw ? `${mw} MW` : ''}</td><td>${esc(type || '')}</td><td>${year || ''}</td></tr>`).join('')}</tbody></table>`;
    }
    for (const d of s.d || []) body += `<div style="margin-top:4px">${esc(d)}</div>`;
    if (s.u) body += `<div style="margin-top:6px"><a href="${esc(s.u)}" target="_blank" rel="noopener">Source</a></div>`;
    return `${body}</div>`;
  }

  // Operating sites draw on top of closed ones.
  const rank = (s) => (s.s === 'licensed' ? 2 : s.op ? 1 : 0);
  const sorted = [...sites].sort((a, b) => (rank(a) - rank(b)) || ORDER[a.k] - ORDER[b.k]);
  for (const s of sorted) {
    const m = L.marker([s.la, s.lo], { icon: pinIcon(s, 22), title: s.n, keyboard: false, riseOnHover: true });
    m.bindPopup(() => popupHtml(s), { maxWidth: 300, autoPanPadding: [16, 16] });
    markers.set(s, m);
  }
  function refresh() {
    for (const [s, m] of markers) {
      const inScope = (!state.continent || s.ct === state.continent) && (!state.country || s.c === state.country);
      const on = shown[s.k] && (inScope || !state.country);
      if (on && !map.hasLayer(m)) m.addTo(map);
      if (!on && map.hasLayer(m)) map.removeLayer(m);
    }
    renderList();
    renderCrumb();
  }

  const scoped = () => sites.filter((s) => (!state.continent || s.ct === state.continent) && (!state.country || s.c === state.country));
  function fit(list, maxZoom) {
    const pts = list.map((s) => [s.la, s.lo]);
    if (!pts.length) return;
    if (pts.length === 1) { map.setView(pts[0], 6); return; }
    map.fitBounds(L.latLngBounds(pts).pad(0.15), { maxZoom, animate: true });
  }

  function renderCrumb() {
    const parts = [`<button type="button" data-go="world">World</button>`];
    if (state.continent) parts.push(state.country ? `<button type="button" data-go="continent">${esc(state.continent)}</button>` : esc(state.continent));
    if (state.country) parts.push(esc(state.country));
    crumb.innerHTML = parts.join(' › ');
  }
  crumb.addEventListener('click', (e) => {
    const go = e.target.closest('button')?.dataset.go;
    if (go === 'world') setContinent('');
    if (go === 'continent') setCountry('');
  });

  function counts(list) {
    const c = { m: 0, e: 0, r: 0, w: 0 };
    for (const s of list) c[s.k] += s.k === 'r' ? s.nUnits : 1;
    return c;
  }
  function renderList() {
    const all = scoped();
    const c = counts(all);
    const where = state.country || state.continent || 'the world';
    const op = all.filter((s) => s.op).length;
    const n = (k, one, many) => `${k} ${k === 1 ? one : many}`;
    listSum.textContent = `${n(c.m, 'mine', 'mines')} · ${n(c.e, 'enrichment or mill site', 'enrichment and mill sites')} · ${n(c.r, 'reactor', 'reactors')} · ${n(c.w, 'waste site', 'waste sites')}. ${op} of ${all.length} sites operating.`;
    if (!state.country) {
      listTitle.textContent = state.continent ? `${state.continent}: pick a country to list its sites` : 'Pick a continent and a country to list sites';
      list.innerHTML = '';
      return;
    }
    listTitle.textContent = `Sites in ${where}`;
    const rows = all.filter((s) => shown[s.k]).sort((a, b) => ORDER[a.k] - ORDER[b.k] || (b.op - a.op) || a.n.localeCompare(b.n));
    list.innerHTML = rows.map((s, i) => `<li><button type="button" data-i="${i}"><span class="badge${s.op ? '' : s.s === 'suspended' ? ' sus' : s.s === 'licensed' ? ' lic' : ' off'}" style="--c:${STAGES[s.k].color}">${iconFor(s.k).replace(/width="\d+" height="\d+"/, 'width="15" height="15"')}</span><span>${esc(s.n)}<small>${esc(s.t || STAGES[s.k].label)} · ${esc(STATUS[s.s] || s.s)}</small></span></button></li>`).join('');
    list.onclick = (e) => {
      const i = e.target.closest('button')?.dataset.i;
      if (i == null) return;
      const s = rows[+i];
      const m = markers.get(s);
      map.once('moveend', () => m.openPopup());
      map.setView([s.la, s.lo], Math.max(map.getZoom(), 5), { animate: true });
      if (window.matchMedia('(max-width: 899px)').matches) mapEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    };
  }

  function fillCountries() {
    const cs = [...new Set(sites.filter((s) => s.ct === state.continent).map((s) => s.c))].sort();
    selCountry.innerHTML = `<option value="">All countries</option>${cs.map((c) => `<option>${esc(c)}</option>`).join('')}`;
    selCountry.disabled = !state.continent;
  }
  function setContinent(c) {
    state.continent = c; state.country = '';
    selCont.value = c; fillCountries();
    if (c) { detail(); fit(scoped(), 5); } else map.fitBounds(WORLD, { animate: true });
    refresh();
  }
  function setCountry(c) {
    state.country = c; selCountry.value = c;
    if (c) { detail(); fit(scoped(), 8); } else fit(scoped(), 5);
    refresh();
  }

  selCont.innerHTML = `<option value="">World</option>${CONTINENTS.filter((c) => sites.some((s) => s.ct === c)).map((c) => `<option>${c}</option>`).join('')}`;
  selCont.addEventListener('change', () => setContinent(selCont.value));
  selCountry.addEventListener('change', () => setCountry(selCountry.value));
  root.querySelectorAll('.tog').forEach((b) => b.addEventListener('click', () => {
    const k = b.dataset.k; shown[k] = !shown[k];
    b.setAttribute('aria-pressed', String(shown[k]));
    refresh();
  }));

  map.fitBounds(WORLD, { animate: false });
  refresh();
}

let started = false;
const go = () => { if (started) return; started = true; start().catch(() => { mapEl.innerHTML = '<div class="loading">The map could not load. Please refresh the page.</div>'; }); };
if ('IntersectionObserver' in window) {
  const io = new IntersectionObserver((es) => { if (es.some((e) => e.isIntersecting)) { io.disconnect(); go(); } }, { rootMargin: '600px 0px' });
  io.observe(root);
} else go();
document.querySelector('a[href="#explore"]')?.addEventListener('click', go);
