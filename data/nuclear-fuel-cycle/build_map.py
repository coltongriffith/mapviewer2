#!/usr/bin/env python3
"""Build the nuclear fuel cycle map: standalone Leaflet HTML from the 4 CSVs.
Drill-down: Continent -> Country -> sites, with a site list."""
import csv, json, os

BASE = os.path.expanduser("~/workspace/goals/explorationmaps-custom-map-outreach/files/viral-maps/nuclear-fuel-cycle")

NORMALIZE = {
    "USA": "United States",
    "United States of America": "United States",
    "Russian Federation": "Russia",
    "Korea, Republic of": "South Korea",
    "Iran, Islamic Republic of": "Iran",
    "Netherlands, Kingdom of the": "Netherlands",
}

CONTINENT = {}
for _c in ["Botswana", "DR Congo", "Egypt", "Gabon", "Malawi", "Namibia", "Niger", "South Africa", "Tanzania"]:
    CONTINENT[_c] = "Africa"
for _c in ["Armenia", "Bangladesh", "China", "India", "Iran", "Japan", "Kazakhstan", "South Korea", "Mongolia", "Pakistan", "Türkiye", "Uzbekistan", "United Arab Emirates"]:
    CONTINENT[_c] = "Asia"
for _c in ["Belarus", "Belgium", "Bulgaria", "Czech Republic", "Finland", "France", "Germany", "Hungary", "Italy", "Lithuania", "Netherlands", "Portugal", "Romania", "Russia", "Slovakia", "Slovenia", "Spain", "Sweden", "Switzerland", "Ukraine", "United Kingdom"]:
    CONTINENT[_c] = "Europe"
for _c in ["Canada", "Mexico", "United States"]:
    CONTINENT[_c] = "North America"
for _c in ["Argentina", "Brazil"]:
    CONTINENT[_c] = "South America"
CONTINENT["Australia"] = "Oceania"

ICON_SVGS = {
    "Uranium mines": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3 L5 21 M12 3 L19 21 M8.6 12 H15.4 M7.2 16.5 H16.8"/></svg>',
    "Nuclear reactors": '<svg viewBox="0 0 24 24" fill="currentColor"><path d="M8.5 2.5 h7 c-1.6 4.2 -1.6 7.3 0 10.3 c1 1.9 1.5 4 1.5 8.2 h-14 c0-4.2 0.5-6.3 1.5-8.2 c1.6-3 1.6-6.1 0-10.3 z"/></svg>',
    "Enrichment, conversion & mills": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M3 21 h18 M5 21 V10 l5 3.5 V10 l5 3.5 V10 l4 2.8 V21"/></svg>',
    "Waste sites": '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round"><rect x="7" y="4" width="10" height="16" rx="1.5"/><path d="M7 9 h10 M7 15 h10"/></svg>',
}

def load(fname, extra_fn):
    rows = []
    with open(os.path.join(BASE, fname), newline="", encoding="utf-8") as f:
        for r in csv.DictReader(f):
            try:
                lat, lon = float(r["latitude"]), float(r["longitude"])
            except (KeyError, ValueError):
                continue
            country = NORMALIZE.get(r["country"], r["country"])
            if country not in CONTINENT:
                print("UNMAPPED COUNTRY:", country)
            rows.append({
                "lat": lat, "lon": lon,
                "name": r["name"] if "name" in r else r.get("reactor_name", ""),
                "country": country,
                "continent": CONTINENT.get(country, "Other"),
                "status": r["status"],
                "extra": extra_fn(r),
            })
    return rows

mines = load("uranium-mines.csv", lambda r: (r.get("type") or "") + (" | " + r.get("operator", "") if r.get("operator") else ""))
reactors = load("reactors.csv", lambda r: (r.get("reactor_type") or "") + ((" | " + r["capacity_mwe"] + " MWe") if r.get("capacity_mwe") else ""))
midstream = load("midstream.csv", lambda r: (r.get("facility_type") or "") + ((" | " + r.get("capacity", "") + " " + r.get("capacity_unit", "")).strip() if r.get("capacity") else ""))
waste = load("waste.csv", lambda r: r.get("type") or "")

legs = [
    ("Uranium mines", "#D97706", mines),
    ("Nuclear reactors", "#DC2626", reactors),
    ("Enrichment, conversion & mills", "#2563EB", midstream),
    ("Waste sites", "#7C3AED", waste),
]
total = sum(len(rows) for _, _, rows in legs)
data = {label: rows for label, _, rows in legs}

legend_rows = "".join(
    '<div class="leg"><span class="mk" style="--c:' + color + '">' + ICON_SVGS[label] + '</span>'
    '<span class="leg-name">' + label + '</span><span class="leg-count">' + str(len(rows)) + '</span></div>'
    for label, color, rows in legs
)
status_rows = (
    '<div class="status-block">'
    '<div class="leg-sub"><span>Status</span></div>'
    '<div class="leg"><span class="dot solid"></span><span class="leg-name">Operating</span><span class="leg-count">594</span></div>'
    '<div class="leg"><span class="dot hollow"></span><span class="leg-name">Not operating</span><span class="leg-count">435</span></div>'
    '</div>'
)
leg_checks = "".join(
    '<label class="leg-check"><input type="checkbox" data-leg="' + label + '" checked>'
    '<span class="glyph" style="color:' + color + '">' + ICON_SVGS[label] + '</span>' + label + '</label>'
    for label, color, _ in legs
)

leaflet_js = open("/tmp/leaflet.js", encoding="utf-8").read()
leaflet_css = open("/tmp/leaflet.css", encoding="utf-8").read()
_world = json.loads(open("/tmp/countries.geo.json", encoding="utf-8").read())
_world["features"] = [f for f in _world["features"] if f.get("properties", {}).get("name") != "Antarctica"]
world = json.dumps(_world)

TEMPLATE = """<!DOCTYPE html>
<html><head><meta charset="utf-8">
<title>The Nuclear Fuel Cycle</title>
<style>%%LEAFLET_CSS%%</style>
<script>%%LEAFLET_JS%%</script>
<style>
  html,body { margin:0; padding:0; height:100%; font-family: -apple-system, "Segoe UI", Helvetica, Arial, sans-serif; }
  #map { height:100%; width:100%; background:#dbe6ee; }
  .card { background:#fff; border-radius:10px; box-shadow:0 2px 10px rgba(0,0,0,.18); padding:12px 16px; }
  .title-card { position:absolute; top:14px; left:14px; z-index:1000; max-width:340px; border-left:4px solid #D97706; }
  .eyebrow { font-size:10px; letter-spacing:.14em; text-transform:uppercase; color:#6b7280; font-weight:700; }
  .title-card h1 { margin:2px 0 4px; font-size:20px; color:#0f2040; }
  .title-card p { margin:0; font-size:12px; color:#4b5563; line-height:1.45; }
  .title-card p.stats { margin-top:6px; font-size:12px; font-weight:700; color:#0f2040; }
  .filter-card { position:absolute; top:14px; left:50%; transform:translateX(-50%); z-index:1000; width:460px; max-width:46vw; padding:14px 16px 12px; }
  .filter-card .eyebrow { font-size:10px; letter-spacing:.14em; text-transform:uppercase; color:#6b7280; font-weight:700; margin-bottom:6px; }
  .crumbs { font-size:13px; color:#4b5563; margin-bottom:9px; }
  .crumbs b { color:#0f2040; }
  .crumbs a { color:#2563EB; cursor:pointer; text-decoration:none; font-weight:600; }
  .crumbs a:hover { text-decoration:underline; }
  .select-row { display:flex; gap:8px; }
  .select-row select { flex:1; min-width:0; font-size:13px; font-weight:600; padding:8px 10px; border:1.5px solid #cbd5e1; border-radius:8px; color:#0f2040; background:#fff; cursor:pointer; }
  .select-row select:focus { outline:none; border-color:#2563EB; }
  .select-row button { font-size:13px; font-weight:600; padding:8px 12px; border:none; border-radius:8px; background:none; color:#2563EB; cursor:pointer; }
  .select-row button:hover { text-decoration:underline; }
  .leg-row { display:flex; flex-wrap:wrap; gap:6px; margin-top:10px; }
  .leg-check { display:flex; align-items:center; gap:6px; font-size:12px; font-weight:600; color:#1f2937; cursor:pointer; background:#f1f5f9; border:1px solid #e2e8f0; border-radius:999px; padding:4px 10px 4px 8px; }
  .leg-check.off { opacity:.4; }
  .leg-check input { accent-color:#0f2040; margin:0; }
  .count { margin-top:10px; font-size:13px; font-weight:700; color:#0f2040; }
  .site-list { position:absolute; top:150px; left:14px; z-index:1000; width:300px; max-height:52vh; overflow-y:auto; padding:10px 12px; }
  .site-list-head { display:flex; justify-content:space-between; font-size:11px; letter-spacing:.1em; text-transform:uppercase; color:#6b7280; font-weight:700; margin-bottom:6px; }
  .site-row { display:flex; align-items:center; gap:8px; padding:6px 4px; border-top:1px solid #e5e7eb; font-size:12px; color:#1f2937; cursor:pointer; }
  .site-row:hover { background:#f3f4f6; }
  .site-row .nm { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; }
  .site-row .st { color:#6b7280; font-size:11px; white-space:nowrap; }
  .legend { position:absolute; bottom:22px; left:14px; z-index:1000; min-width:230px; }
  .legend h2 { margin:0 0 8px; font-size:11px; letter-spacing:.12em; text-transform:uppercase; color:#6b7280; }
  .legend h2 span { border-bottom:2px solid #D97706; padding-bottom:3px; }
  .leg { display:flex; align-items:center; gap:8px; margin:5px 0; font-size:13px; color:#1f2937; }
  .dot { width:11px; height:11px; border-radius:50%; flex:none; }
  .mk { width:16px; height:16px; border-radius:50%; background:#fff; border:1.8px solid var(--c); color:var(--c); display:flex; align-items:center; justify-content:center; box-shadow:0 1px 2px rgba(0,0,0,.22); flex:none; }
  .mk svg { width:10px; height:10px; display:block; }
  .mk.off { border-style:dashed; border-color:#9ca3af; color:#9ca3af; opacity:.85; }
  .glyph { display:inline-flex; flex:none; }
  .glyph svg { width:14px; height:14px; display:block; }
  body.post .filter-card, body.post .site-list, body.post .status-block { display:none !important; }
  .leg-count { margin-left:auto; font-weight:700; color:#0f2040; }
  .leg-sub { margin:9px 0 2px; font-size:10px; letter-spacing:.12em; text-transform:uppercase; color:#6b7280; font-weight:700; }
  .dot.solid { background:#0f2040; }
  .dot.hollow { background:#fff; border:2px solid #0f2040; width:9px; height:9px; }
  .brand-chip { position:absolute; bottom:14px; left:50%; transform:translateX(-50%); z-index:1000; background:#0f2040; color:#fff; border-radius:10px; padding:10px 18px; text-align:center; box-shadow:0 2px 10px rgba(0,0,0,.25); }
  .brand-chip .eyebrow { color:#9fb3d1; font-size:10px; letter-spacing:.18em; text-transform:uppercase; font-weight:700; }
  .brand-chip .name { font-size:14px; font-weight:700; margin-top:1px; }
  .facts-card { position:absolute; left:42%; bottom:110px; z-index:1000; max-width:270px; border-left:4px solid #D97706; }
  .facts-card .eyebrow { font-size:10px; letter-spacing:.14em; text-transform:uppercase; color:#6b7280; font-weight:700; }
  .facts-card p { margin:3px 0 0; font-size:13px; color:#1f2937; line-height:1.45; }
  .facts-card p b { color:#0f2040; }
  .facts-card .sub { margin-top:4px; font-size:11px; color:#6b7280; }
  .orient-card { position:absolute; bottom:44px; right:14px; z-index:1000; display:flex; align-items:center; gap:10px; padding:8px 12px; }
  .orient-card .north { text-align:center; line-height:1.1; color:#0f2040; }
  .orient-card .north .arrow { font-size:16px; font-weight:700; }
  .orient-card .north .lbl { font-size:10px; font-weight:700; }
  .orient-card .div { width:1px; height:26px; background:#d1d5db; }
  .orient-card .datum { font-size:11px; color:#4b5563; }
  .sources { position:absolute; bottom:4px; left:14px; z-index:1000; font-size:10px; color:#6b7280; }
  .leaflet-popup-content { font-size:13px; line-height:1.4; }
  .leaflet-popup-content b { color:#0f2040; }
</style></head>
<body>
<div id="map"></div>
<div class="card title-card">
  <div class="eyebrow">ExplorationMaps</div>
  <h1>The Nuclear Fuel Cycle</h1>
  <p>Every uranium mine, reactor, enrichment plant and waste site on one map.</p>
  <p class="stats">1,029 sites &middot; 594 operating &middot; 440 reactors &middot; 78 mines</p>
</div>
<div class="card filter-card">
  <div class="eyebrow">Explore the cycle</div>
  <div class="crumbs" id="crumbs"><b>World</b></div>
  <div class="select-row">
    <select id="continentSel">
      <option value="All">All continents</option>
      <option>Africa</option><option>Asia</option><option>Europe</option>
      <option>North America</option><option>South America</option><option>Oceania</option>
    </select>
    <select id="countrySel"><option value="All">All countries</option></select>
    <button id="resetBtn" type="button">Reset</button>
  </div>
  <div class="leg-row">%%LEG_CHECKS%%</div>
  <div class="count" id="countLine">Showing 1,029 of 1,029 sites</div>
</div>
<div class="card site-list" id="siteList" style="display:none">
  <div class="site-list-head"><span id="siteListTitle"></span><span id="siteListCount"></span></div>
  <div id="siteRows"></div>
</div>
<div class="card legend"><h2><span>Legend</span></h2>%%LEGEND%%%%STATUS%%</div>
<div class="brand-chip">
  <div class="eyebrow">ExplorationMaps</div>
  <div class="name">The Nuclear Fuel Cycle &middot; 1,029 sites</div>
</div>
<div class="card facts-card">
  <div class="eyebrow">Headline</div>
  <p><b>No commercial spent-fuel repository is emplacing waste yet.</b></p>
  <div class="sub">Onkalo, Finland, licensed Oct 2026. First disposal not yet begun.</div>
</div>
<div class="card orient-card">
  <div class="north"><div class="arrow">&#8593;</div><div class="lbl">N</div></div>
  <div class="div"></div>
  <div class="datum">WGS 84</div>
</div>
<div class="sources">Sources: IAEA PRIS &middot; World Nuclear Association &middot; USGS &middot; national waste agencies</div>
<script>
var DATA = %%DATA%%;
var ICONS = %%ICONS%%;
var COLORS = {"Uranium mines": "#D97706", "Nuclear reactors": "#DC2626", "Enrichment, conversion & mills": "#2563EB", "Waste sites": "#7C3AED"};
var OUTLINES = {"Uranium mines": "#92400E", "Nuclear reactors": "#7F1D1D", "Enrichment, conversion & mills": "#1E3A8A", "Waste sites": "#4C1D95"};
var BOUNDS = {
  "Africa": [[-35, -18], [37, 52]],
  "Asia": [[-10, 25], [80, 180]],
  "Europe": [[36, -11], [71, 40]],
  "North America": [[7, -168], [72, -52]],
  "South America": [[-56, -80], [12, -35]],
  "Oceania": [[-50, 110], [0, 180]]
};
var WORLD = %%WORLD%%;
var TOTAL = %%TOTAL%%;
var map = L.map("map", { worldCopyJump: true, zoomControl: false, renderer: L.canvas(), minZoom: 2, maxBounds: [[-60, -180], [85, 180]], maxBoundsViscosity: 1.0 });
map.fitBounds([[-55, -168], [83, 178]]);
L.geoJSON(WORLD, { style: { color: "#b0b6bf", weight: 0.8, fillColor: "#f2f4f6", fillOpacity: 1 } }).addTo(map);
L.control.scale({ position: "bottomright", imperial: false }).addTo(map);
var markersLayer = L.layerGroup().addTo(map);
var state = { continent: "All", country: "All", legs: {"Uranium mines": true, "Nuclear reactors": true, "Enrichment, conversion & mills": true, "Waste sites": true} };
var ALL = [];
Object.keys(DATA).forEach(function(leg) {
  DATA[leg].forEach(function(p) { p.leg = leg; ALL.push(p); });
});
function match(p) {
  if (!state.legs[p.leg]) return false;
  if (state.continent !== "All" && p.continent !== state.continent) return false;
  if (state.country !== "All" && p.country !== state.country) return false;
  return true;
}
function markerFor(p) {
  var post = location.search.indexOf("post=1") !== -1;
  var operating = post || /operat/i.test(p.status);
  var icon = L.divIcon({ className: "", html: '<div class="mk' + (operating ? "" : " off") + '" style="--c:' + COLORS[p.leg] + '">' + ICONS[p.leg] + "</div>", iconSize: [16, 16], iconAnchor: [8, 8] });
  var m = L.marker([p.lat, p.lon], { icon: icon });
  var extra = p.extra ? "<br>" + p.extra : "";
  m.bindPopup("<b>" + p.name + "</b><br>" + p.country + " &middot; " + p.status + extra);
  m._pt = p;
  return m;
}
function render() {
  markersLayer.clearLayers();
  var shown = 0, list = [];
  ALL.forEach(function(p) {
    if (!match(p)) return;
    markersLayer.addLayer(markerFor(p));
    shown++;
    if (state.country !== "All") list.push(p);
  });
  var where = state.country !== "All" ? state.country : (state.continent !== "All" ? state.continent : "the world");
  document.getElementById("countLine").textContent = "Showing " + shown.toLocaleString() + " of " + TOTAL.toLocaleString() + " sites in " + where;
  var crumbs = document.getElementById("crumbs");
  if (state.country !== "All") {
    crumbs.innerHTML = '<a id="crumbWorld">World</a> &rsaquo; <a id="crumbCont">' + state.continent + '</a> &rsaquo; <b>' + state.country + '</b>';
    document.getElementById("crumbWorld").onclick = resetAll;
    document.getElementById("crumbCont").onclick = function() { setContinent(state.continent, true); };
  } else if (state.continent !== "All") {
    crumbs.innerHTML = '<a id="crumbWorld">World</a> &rsaquo; <b>' + state.continent + '</b>';
    document.getElementById("crumbWorld").onclick = resetAll;
  } else {
    crumbs.innerHTML = "<b>World</b>";
  }
  var sl = document.getElementById("siteList");
  if (state.country !== "All") {
    list.sort(function(a, b) { return a.name < b.name ? -1 : 1; });
    document.getElementById("siteListTitle").textContent = state.country;
    document.getElementById("siteListCount").textContent = list.length + " sites";
    var rows = document.getElementById("siteRows");
    rows.innerHTML = "";
    list.forEach(function(p) {
      var row = document.createElement("div");
      row.className = "site-row";
      row.innerHTML = '<span class="glyph" style="color:' + COLORS[p.leg] + '">' + ICONS[p.leg] + '</span><span class="nm">' + p.name + '</span><span class="st">' + p.status + '</span>';
      row.onclick = function() {
        map.flyTo([p.lat, p.lon], 7, { duration: 0.8 });
        var m = markerFor(p).addTo(map);
        setTimeout(function() { m.openPopup(); }, 850);
      };
      rows.appendChild(row);
    });
    sl.style.display = "block";
  } else {
    sl.style.display = "none";
  }
}
function populateCountries() {
  var sel = document.getElementById("countrySel");
  var counts = {};
  ALL.forEach(function(p) {
    if (state.continent !== "All" && p.continent !== state.continent) return;
    counts[p.country] = (counts[p.country] || 0) + 1;
  });
  var names = Object.keys(counts).sort();
  sel.innerHTML = '<option value="All">All countries' + (state.continent !== "All" ? " in " + state.continent : "") + '</option>';
  names.forEach(function(n) {
    var o = document.createElement("option");
    o.value = n; o.textContent = n + " (" + counts[n] + ")";
    sel.appendChild(o);
  });
}
function setContinent(cont, keepZoom) {
  state.continent = cont;
  state.country = "All";
  document.getElementById("continentSel").value = cont;
  populateCountries();
  if (cont !== "All" && !keepZoom) map.fitBounds(BOUNDS[cont], { padding: [40, 40] });
  if (cont !== "All" && keepZoom) { /* breadcrumb back-step: keep current zoom */ }
  render();
}
function setCountry(country) {
  state.country = country;
  if (country === "All") { render(); return; }
  var pts = ALL.filter(function(p) { return p.country === country && state.legs[p.leg]; });
  if (pts.length === 1) map.setView([pts[0].lat, pts[0].lon], 6);
  else if (pts.length > 1) {
    var b = L.latLngBounds(pts.map(function(p) { return [p.lat, p.lon]; }));
    map.fitBounds(b, { padding: [60, 60] });
  }
  render();
}
function resetAll() {
  state.continent = "All"; state.country = "All";
  document.getElementById("continentSel").value = "All";
  populateCountries();
  map.fitBounds([[-55, -168], [83, 178]]);
  render();
}
document.getElementById("continentSel").addEventListener("change", function(e) { setContinent(e.target.value, false); });
document.getElementById("countrySel").addEventListener("change", function(e) { setCountry(e.target.value); });
document.getElementById("resetBtn").addEventListener("click", resetAll);
document.querySelectorAll(".leg-check input").forEach(function(cb) {
  cb.addEventListener("change", function() {
    state.legs[cb.getAttribute("data-leg")] = cb.checked;
    cb.closest("label").classList.toggle("off", !cb.checked);
    render();
  });
});
populateCountries();
render();
if (location.search.indexOf("post=1") !== -1) document.body.classList.add("post");
</script></body></html>
"""

html = (TEMPLATE
        .replace("%%LEAFLET_CSS%%", leaflet_css)
        .replace("%%LEAFLET_JS%%", leaflet_js)
        .replace("%%WORLD%%", world)
        .replace("%%DATA%%", json.dumps(data))
        .replace("%%ICONS%%", json.dumps(ICON_SVGS))
        .replace("%%TOTAL%%", str(total))
        .replace("%%LEGEND%%", legend_rows)
        .replace("%%STATUS%%", status_rows)
        .replace("%%LEG_CHECKS%%", leg_checks))

out = os.path.join(BASE, "nuclear-fuel-cycle-map.html")
with open(out, "w", encoding="utf-8") as f:
    f.write(html)
print("wrote", out, len(html), "bytes; total", total)
