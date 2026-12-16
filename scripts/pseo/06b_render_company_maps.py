#!/usr/bin/env python3
"""06b - Render the "district style" claim map for each /companies/ page.

    python3 scripts/pseo/06b_render_company_maps.py                # every public/companies-assets/*.geojson
    python3 scripts/pseo/06b_render_company_maps.py DV GOT SCOT    # just these tickers
    python3 scripts/pseo/06b_render_company_maps.py --keep-svg DV  # also leave the composed SVG next to the webp

Output, per ticker, in public/companies-assets/:
    [TICKER]-map.webp       1600x1000
    [TICKER]-map-800.webp    800x500
    [TICKER]-og.jpg         1200x630 share image (og:image), the same map composed for that shape
and records the other directory companies drawn on each map in data/pseo/map_neighbours.json (largest first),
which 07 uses for the alt text and caption. 07 then renames the three images to their descriptive names.

Style follows docs/mockups/home/src/base.py + fur.py (the "Stewart District" map): pale relief from AWS
Terrarium DEM tiles, the company's claims dissolved with a 0.34 fill, white halo and coloured stroke, other
companies' claims in muted grey, title / legend / locator inset / scale bar / north arrow / source line.

Inputs (all committed, nothing is fetched except the public AWS terrain tiles):
    public/companies-assets/*.geojson   claim geometry (also gives the neighbours)
    public/companies/<ticker>/index.html or data/pseo/issuers.csv   company names
    src/components/LandingPage.jsx      COMPANY_PAGES colours (copper #c65322 otherwise)
    src/assets/regionsNA.json           province outlines for the locator

Needs: python3, PIL, numpy, scipy, shapely, curl, and Node with Playwright + a Chromium
(set CHROMIUM_PATH, default /opt/pw-browsers/chromium, or Playwright's own browser if that path is missing).
Text is set in 'Source Sans 3' from Google Fonts at render time.
"""
import argparse, base64, csv, glob, html, io, itertools, json, math, os, re, subprocess, sys, tempfile, time
from concurrent.futures import ThreadPoolExecutor

import warnings
warnings.filterwarnings('ignore', category=DeprecationWarning)
import numpy as np
from PIL import Image, ImageDraw
from scipy import ndimage as ndi
from shapely.geometry import shape, box, Point
from shapely.ops import unary_union, transform as shp_transform

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), '..', '..'))
ASSETS = os.path.join(ROOT, 'public', 'companies-assets')
PAGES = os.path.join(ROOT, 'public', 'companies')
W, H = 1600, 1000
MAIN_SIZE = (1600, 1000)
# The share image is composed at 1600x840 (the 1200x630 shape) and scaled down, so the type keeps its proportions.
OG_CANVAS, OG_SIZE = (1600, 840), (1200, 630)
NEIGHBOURS = os.path.join(ROOT, 'data', 'pseo', 'map_neighbours.json')
DEFAULT_COLOR = '#c65322'
INK, MUTED = '#1c2629', '#5f6e72'
PROVINCES = {'BC': ('British Columbia', 'BC Mineral Titles Online', 'CA-BC'),
             'ON': ('Ontario', 'Ontario MLAS', 'CA-ON')}
EARTH = 156543.03392  # metres per pixel at zoom 0, equator

# ---------------------------------------------------------------- helpers

def merc0(lon, lat):
    """Web-mercator at zoom 0 in 256-px world units."""
    x = (lon + 180) / 360 * 256
    r = math.radians(lat)
    y = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 256
    return x, y

def unmerc0(x, y):
    lon = x / 256 * 360 - 180
    lat = math.degrees(math.atan(math.sinh(math.pi * (1 - 2 * y / 256))))
    return lon, lat

def esc(s):
    return html.escape(str(s), quote=True)

def short_name(name):
    n = html.unescape(name).strip()
    prev = None
    while prev != n:
        prev = n
        n = re.sub(r'[,\s]+(Corporation|Corp\.?|Limited|Ltd\.?|Incorporated|Inc\.?)$', '', n, flags=re.I).strip()
    return n or name

def load_colors():
    colors = {}
    try:
        src = open(os.path.join(ROOT, 'src', 'components', 'LandingPage.jsx'), encoding='utf8').read()
        for m in re.finditer(r"ticker:\s*'([A-Z0-9]+)'\s*,\s*name:\s*'[^']*'\s*,\s*color:\s*'(#[0-9a-fA-F]{6})'", src):
            colors[m.group(1)] = m.group(2)
    except OSError:
        pass
    return colors

def load_names():
    """ticker -> (full company name, page 'Claims updated' date or None)."""
    names, dates = {}, {}
    p = os.path.join(ROOT, 'data', 'pseo', 'issuers.csv')
    if os.path.exists(p):
        for r in csv.DictReader(open(p, encoding='utf8')):
            names[r['ticker']] = r['company']
    for f in glob.glob(os.path.join(PAGES, '*', 'index.html')):
        t = os.path.basename(os.path.dirname(f)).upper()
        s = open(f, encoding='utf8').read()
        m = re.search(r'<h1>(.*?)\s+\([A-Za-z]+:\s*[A-Za-z0-9]+\)', s)
        if m:
            names[t] = html.unescape(m.group(1))
        d = re.search(r'Claims updated\s*(?:<time[^>]*>)?\s*(\d{4}-\d{2}-\d{2})', s)
        if d:
            dates[t] = d.group(1)
    # The claims file's own snapshot date (05 writes data_date) wins over the page's.
    for f in glob.glob(os.path.join(ASSETS, '*.geojson')):
        try:
            d = json.load(open(f, encoding='utf8')).get('data_date')
        except Exception:
            d = None
        if d:
            dates[os.path.basename(f)[:-8]] = d
    return names, dates

# ---------------------------------------------------------------- terrain

def fetch_tile(z, x, y, cache):
    f = os.path.join(cache, f'{z}_{x}_{y}.png')
    if os.path.exists(f) and os.path.getsize(f) > 100:
        return f
    url = f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png'
    last = ''
    for attempt in range(5):
        r = subprocess.run(['curl', '-sS', '-f', '--max-time', '40', '-o', f + '.part', url], capture_output=True, text=True)
        if r.returncode == 0 and os.path.exists(f + '.part') and os.path.getsize(f + '.part') > 100:
            os.replace(f + '.part', f)
            return f
        last = r.stderr.strip()
        time.sleep(1.5 * (attempt + 1))
    raise RuntimeError(f'tile {z}/{x}/{y} failed: {last}')

def terrain_base(fx0, fy0, fw, fh, z, lat_c, cache):
    """Hillshade relief RGB (H, W, 3 uint8) + water mask for the frame given in zoom-z world pixels."""
    tx0, ty0 = int(fx0 // 256), int(fy0 // 256)
    tx1, ty1 = int((fx0 + fw) // 256), int((fy0 + fh) // 256)
    tiles = [(tx, ty) for tx in range(tx0, tx1 + 1) for ty in range(ty0, ty1 + 1)]
    os.makedirs(cache, exist_ok=True)
    with ThreadPoolExecutor(8) as ex:
        files = list(ex.map(lambda t: fetch_tile(z, t[0], t[1], cache), tiles))
    mos = np.zeros(((ty1 - ty0 + 1) * 256, (tx1 - tx0 + 1) * 256), np.float32)
    for (tx, ty), f in zip(tiles, files):
        a = np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
        # decode at native resolution BEFORE any resampling
        mos[(ty - ty0) * 256:(ty - ty0 + 1) * 256, (tx - tx0) * 256:(tx - tx0 + 1) * 256] = a[..., 0] * 256 + a[..., 1] + a[..., 2] / 256 - 32768
    ox, oy = fx0 - tx0 * 256, fy0 - ty0 * 256
    box_ = (ox, oy, ox + fw, oy + fh)
    dem = np.asarray(Image.fromarray(mos, 'F').resize((W, H), Image.BICUBIC, box=box_))
    # water: sea level plus flat lake surfaces (flat in the DEM over a window), measured at native resolution
    mpp_native = EARTH * math.cos(math.radians(lat_c)) / 2 ** z
    flat = (ndi.maximum_filter(mos, 5) - ndi.minimum_filter(mos, 5)) < 0.06
    flat = ndi.binary_opening(flat, iterations=1)
    lab, n = ndi.label(flat)
    if n:
        sizes = ndi.sum(flat, lab, range(1, n + 1))
        min_px = max(4, 120000 / mpp_native ** 2)  # ~0.12 km2
        keep = np.zeros(n + 1, bool)
        keep[1:] = sizes >= min_px
        flat = keep[lab]
    sea = mos <= 0.5
    wm = (flat | sea).astype(np.float32)
    wm = np.asarray(Image.fromarray(wm, 'F').resize((W, H), Image.BILINEAR, box=box_))
    water = ndi.gaussian_filter(wm, 1.2) > 0.5
    water = ndi.binary_opening(water, iterations=2)
    water = ndi.binary_closing(water, iterations=2)
    # hillshade as in base.py
    s = W / fw
    mpp = mpp_native / s
    gy, gx = np.gradient(ndi.gaussian_filter(dem, max(1.2, 0.9 * s)), mpp)
    slope = np.arctan(np.hypot(gx, gy) * 1.35)
    aspect = np.arctan2(-gx, gy)
    az, alt = math.radians(315), math.radians(42)
    hs = np.clip(np.sin(alt) * np.cos(slope) + np.cos(alt) * np.sin(slope) * np.cos(az - aspect), 0, 1)
    land_hi = np.array([247, 246, 241], np.float32)
    land_lo = np.array([204, 206, 200], np.float32)
    t = np.clip((hs - 0.25) / 0.75, 0, 1) ** 0.9
    img = land_lo + (land_hi - land_lo) * t[..., None]
    el = np.clip(dem / 2200, 0, 1)[..., None]
    img = img * (0.97 + 0.03 * el) + np.array([-4, 0, -6], np.float32) * (1 - el)
    img[water] = np.array([206, 221, 228], np.float32)
    edge = water & ~ndi.binary_erosion(water, iterations=2)
    img[edge] = np.array([168, 192, 204], np.float32)
    return np.clip(img, 0, 255).astype(np.uint8), mpp

# ---------------------------------------------------------------- data

class Company:
    def __init__(self, ticker, path):
        self.ticker = ticker
        gj = json.load(open(path, encoding='utf8'))
        self.props, self.geoms = [], []
        for f in gj['features']:
            if not f.get('geometry'):
                continue
            g = shape(f['geometry']).buffer(0)
            if g.is_empty:
                continue
            self.geoms.append(g)
            self.props.append(f.get('properties') or {})
        self.bounds = unary_union(self.geoms).bounds if self.geoms else None

def clusters(geoms, gap_km=14):
    """Group claims whose gaps are < gap_km. Returns list of lists of indices."""
    lat0 = np.mean([g.centroid.y for g in geoms])
    kx, ky = 111.32 * math.cos(math.radians(lat0)), 110.57
    def proj(g):
        return shp_transform(lambda x, y, z=None: (np.asarray(x) * kx, np.asarray(y) * ky), g)
    pg = [proj(g).buffer(gap_km / 2, 4) for g in geoms]
    u = unary_union(pg)
    comps = list(u.geoms) if u.geom_type == 'MultiPolygon' else [u]
    out = [[] for _ in comps]
    for i, g in enumerate(pg):
        p = g.representative_point()
        for ci, c in enumerate(comps):
            if c.contains(p):
                out[ci].append(i)
                break
    return [c for c in out if c]

def choose_frame(co):
    """Pick the claims to frame, return (frame bbox in zoom-0 units, used-claim indices)."""
    geoms = co.geoms
    cl = clusters(geoms)
    def stats(idx):
        b = unary_union([geoms[i] for i in idx]).bounds
        ha = sum(float(co.props[i].get('area_ha') or 0) for i in idx)
        return b, ha
    infos = []
    for idx in cl:
        b, ha = stats(idx)
        infos.append((idx, b, ha or len(idx)))
    infos.sort(key=lambda t: -t[2])
    lat_c = (infos[0][1][1] + infos[0][1][3]) / 2
    kx, ky = 111.32 * math.cos(math.radians(lat_c)), 110.57
    def ext(b):
        return max((b[2] - b[0]) * kx, (b[3] - b[1]) * ky)
    chosen, bb = [infos[0]], infos[0][1]
    main_ext = ext(bb)
    for info in infos[1:]:
        nb = (min(bb[0], info[1][0]), min(bb[1], info[1][1]), max(bb[2], info[1][2]), max(bb[3], info[1][3]))
        if ext(nb) <= 250 and ext(nb) <= max(35, 2 * main_ext):
            chosen.append(info)
            bb = nb
    return bb

def build_frame(bb):
    """bb in lon/lat -> (x0, y0, w, h) in zoom-0 world units, padded, the canvas shape (16:10 for the map), min ~12 km."""
    ar = W / H
    lat_c = (bb[1] + bb[3]) / 2
    xa, ya = merc0(bb[0], bb[3])
    xb, yb = merc0(bb[2], bb[1])
    w, h = xb - xa, yb - ya
    # at least ~12 km across AND at least 800 native DEM pixels at zoom 12 (so the 1600 px map never upsamples the DEM more than 2x)
    min_w = max(12000 / (EARTH * math.cos(math.radians(lat_c))), 800 / 2 ** 12)  # zoom-0 px
    w = max(w * 1.7, min_w)
    h = max(h * 1.7, min_w / ar)
    if w / h > ar:
        h = w / ar
    else:
        w = h * ar
    cx, cy = (xa + xb) / 2, (ya + yb) / 2
    return cx - w / 2, cy - h / 2, w, h, lat_c

# ---------------------------------------------------------------- composition

def path_d(poly_list):
    d = []
    for p in poly_list:
        for ring in [p.exterior] + list(p.interiors):
            d.append('M' + ' L'.join('%.1f,%.1f' % xy for xy in ring.coords) + ' Z')
    return ' '.join(d)

def polys(g):
    if g.is_empty:
        return []
    if g.geom_type == 'Polygon':
        return [g]
    return [p for p in getattr(g, 'geoms', []) if p.geom_type == 'Polygon'] + \
           [q for p in getattr(g, 'geoms', []) if p.geom_type == 'MultiPolygon' for q in p.geoms]

def dissolve_px(geoms, P):
    """Project, dissolve touching claims, simplify. Returns shapely geometry in output pixels."""
    pg = [shp_transform(P, g) for g in geoms]
    u = unary_union([g.buffer(1.2, 2) for g in pg]).buffer(-1.2, 2)
    return u.simplify(0.5)

def nice_scale(mpp_out):
    for km in [200, 100, 60, 40, 20, 10, 6, 4, 2, 1]:
        if km * 1000 / mpp_out <= 250:
            return km
    return 1

def fmt_num(v):
    return ('%g' % v)

def text_w(s, fs, weight=600):
    k = {400: .50, 600: .53, 700: .55, 800: .57}.get(weight, .53)
    return len(s) * fs * k

def locator(region_id, frame_ll, regions, x, y, bw, bh, clip_id, marker_col):
    reg = next((r for r in regions if r['id'] == region_id), None)
    if not reg:
        return '', 0, 0
    b = reg['bbox']
    xa, ya = merc0(b[0], b[3]); xb, yb = merc0(b[2], b[1])
    mw, mh = (xb - xa) * 1.12, (yb - ya) * 1.12
    sc = min(bw / mw, bh / mh)
    cx, cy = (xa + xb) / 2, (ya + yb) / 2
    def L(lon, lat):
        px, py = merc0(lon, lat)
        return x + bw / 2 + (px - cx) * sc, y + bh / 2 + (py - cy) * sc
    def ringd(r):
        return 'M' + ' L'.join('%.1f,%.1f' % L(a, c) for a, c in r) + 'Z'
    def reg_d(r):
        co = r['coordinates']
        if isinstance(co[0][0][0], (int, float)):
            return ''.join(ringd(q) for q in co)
        return ''.join(ringd(q) for p in co for q in p)
    out = f'<clipPath id="{clip_id}"><rect x="{x}" y="{y}" width="{bw}" height="{bh}"/></clipPath>'
    out += f'<g clip-path="url(#{clip_id})"><rect x="{x}" y="{y}" width="{bw}" height="{bh}" fill="#c9dce7"/>'
    for r in regions:
        rb = r['bbox']
        if rb[2] < b[0] - 20 or rb[0] > b[2] + 20 or rb[3] < b[1] - 12 or rb[1] > b[3] + 12:
            continue
        own = r['id'] == region_id
        out += f'<path d="{reg_d(r)}" fill="#f1ede4" stroke="{INK if own else "#b9bcb6"}" stroke-width="{1.1 if own else 0.8}" stroke-linejoin="round"/>'
    fx0, fy0 = L(frame_ll[0], frame_ll[3]); fx1, fy1 = L(frame_ll[2], frame_ll[1])
    rw, rh = max(fx1 - fx0, 11), max(fy1 - fy0, 8)
    mx, my = (fx0 + fx1) / 2 - rw / 2, (fy0 + fy1) / 2 - rh / 2
    out += f'<rect x="{mx - 3:.1f}" y="{my - 3:.1f}" width="{rw + 6:.1f}" height="{rh + 6:.1f}" fill="{marker_col}" fill-opacity=".3" stroke="{marker_col}" stroke-width="2.6"/></g>'
    return out, bw, bh

def keep_out():
    return [(28, 28, 372, 372, 1.0), (28, H - 230, 450, H - 48, 1.0), (W - 700, 28, W - 28, 175, 0.7), (W - 330, H - 200, W - 28, H - 48, 0.6)]

def shift_frame(co, bb, fx, fy, fw0, fh0, n):
    """Return a (fx, fy) near the given one where own claims overlap the fixed furniture least and stay inside the frame."""
    s = W / (fw0 * n)
    # rings: the framed claims (they must stay inside the frame); near: the company's other claims that the frame
    # may still show (an outlying group) - they must not sit under the title, legend or locator either.
    rings, near = [], []
    sel = box(*bb).buffer(0.001)
    for g in co.geoms:
        inside = g.intersects(sel)
        for p in polys(g):
            a = np.array(p.exterior.coords)
            x = ((a[:, 0] + 180) / 360 * 256 * n - fx * n) * s
            r = np.radians(a[:, 1])
            y = ((1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * 256 * n - fy * n) * s
            ring = np.stack([x, y], 1)
            if inside:
                rings.append(ring)
            elif x.max() > -0.4 * W and x.min() < 1.4 * W and y.max() > -0.4 * H and y.min() < 1.4 * H:
                near.append(ring)
    allp = np.concatenate(rings)
    best = (1e9, 0, 0)
    steps = np.linspace(-0.26, 0.26, 14)
    for dx in steps:
        for dy in steps:
            ox, oy = -dx * W, -dy * H
            bx0, by0 = allp[:, 0].min() + ox, allp[:, 1].min() + oy
            bx1, by1 = allp[:, 0].max() + ox, allp[:, 1].max() + oy
            m = Image.new('L', (W // 8, H // 8), 0)
            d = ImageDraw.Draw(m)
            for r in rings + near:
                if len(r) > 2:
                    d.polygon([((x + ox) / 8, (y + oy) / 8) for x, y in r], fill=255)
            arr = np.asarray(m) > 0
            cost = 0.0
            for x0, y0, x1, y1, wgt in keep_out():
                sub = arr[y0 // 8:y1 // 8, x0 // 8:x1 // 8]
                cost += wgt * float(sub.mean()) * 10
            for v in (max(0, 36 - bx0), max(0, bx1 - (W - 36)), max(0, 36 - by0), max(0, by1 - (H - 70))):
                cost += v / 20  # keep the claims inside the frame
            cost += 0.8 * (abs(dx) + abs(dy))
            if cost < best[0] - 1e-9:
                best = (cost, dx, dy)
    return fx + best[1] * fw0, fy + best[2] * fh0

def render_company(co, others, names, dates, colors, regions, cache, outdir):
    t = co.ticker
    full = names.get(t) or t
    name = short_name(full)
    color = colors.get(t, DEFAULT_COLOR)
    bb = choose_frame(co)
    fx, fy, fw0, fh0, lat_c = build_frame(bb)
    z = int(min(12, max(4, math.ceil(math.log2(1500 / fw0)))))
    n = 2 ** z
    # keep the layout fixed (locator top-left, legend bottom-left, title top-right, scale bottom-right) and slide
    # the frame centre instead if the claims would sit under the furniture
    fx, fy = shift_frame(co, bb, fx, fy, fw0, fh0, n)
    fx0, fy0, fw, fh = fx * n, fy * n, fw0 * n, fh0 * n
    s = W / fw
    def P(x, y, zz=None):
        lon = np.asarray(x); lat = np.asarray(y)
        px = (lon + 180) / 360 * 256 * n
        r = np.radians(lat)
        py = (1 - np.log(np.tan(r) + 1 / np.cos(r)) / math.pi) / 2 * 256 * n
        return (px - fx0) * s, (py - fy0) * s
    lon0, lat1 = unmerc0(fx, fy)
    lon1, lat0 = unmerc0(fx + fw0, fy + fh0)
    frame_ll = (lon0, lat0, lon1, lat1)
    fbox = box(*frame_ll)

    inside = [i for i, g in enumerate(co.geoms) if g.intersects(fbox)]
    outside = len(co.geoms) - len(inside)
    own_px = dissolve_px([co.geoms[i].intersection(fbox.buffer(0.01)) for i in inside], P)
    n_own = len(inside)
    ha = sum(float(co.props[i].get('area_ha') or 0) for i in inside)
    provs = []
    for i in inside:
        p = co.props[i].get('province')
        if p and p not in provs:
            provs.append(p)
    provs.sort(key=lambda p: 0 if p == 'BC' else 1)

    # neighbours: other companies' claims inside the frame
    neigh = []
    for o in others:
        if o.ticker == t or not o.bounds:
            continue
        b = o.bounds
        if b[2] < lon0 or b[0] > lon1 or b[3] < lat0 or b[1] > lat1:
            continue
        gs = [g.intersection(fbox.buffer(0.01)) for g in o.geoms if g.intersects(fbox)]
        gs = [g for g in gs if not g.is_empty]
        if not gs:
            continue
        u = dissolve_px(gs, P)
        if u.is_empty or u.area < 4:
            continue
        neigh.append((o.ticker, short_name(names.get(o.ticker) or o.ticker), u))

    base, mpp = terrain_base(fx0, fy0, fw, fh, z, lat_c, cache)
    buf = io.BytesIO()
    Image.fromarray(base).save(buf, 'JPEG', quality=90)
    b64 = base64.b64encode(buf.getvalue()).decode()

    # ---- furniture sizes
    M = 28
    prov_names = [PROVINCES.get(p, (p,))[0] for p in provs]
    prov_text = ' & '.join(prov_names) if prov_names else ''
    title_fs = min(70, 800 / max(1, len(name) * 0.54))
    title_w = max(text_w(name, title_fs, 800), text_w('Mineral claims · ' + prov_text, 30, 600)) + 8
    title_h = title_fs + 62
    loc_w, loc_h = 300, 250
    loc_total_h = loc_h + 62
    # legend
    own_label = name
    leg_name_fs = min(24, 270 / max(1, len(own_label) * 0.55))
    rows_h = 70 + (50 if outside else 0) + (46 if neigh else 0)
    leg_w = max(380, text_w(own_label, leg_name_fs, 700) + 110)
    leg_h = 62 + rows_h
    scale_km = nice_scale(mpp)
    bar_px = scale_km * 1000 / mpp
    sn_w, sn_h = max(bar_px + 90, 150), 140

    elements = {'title': (title_w, title_h), 'loc': (loc_w + 32, loc_total_h + 24), 'leg': (leg_w, leg_h), 'scale': (sn_w, sn_h)}
    strip_h = 34
    bottom = H - strip_h - 14
    def slot_rect(slot, w, h):
        left = slot in ('TL', 'BL')
        top = slot in ('TL', 'TR')
        x = M if left else W - M - w
        y = M if top else bottom - h
        return (x, y, x + w, y + h)
    slots = {'title': 'TR', 'loc': 'TL', 'leg': 'BL', 'scale': 'BR'}
    best = (0, slots)
    place = {k: slot_rect(sl, *elements[k]) for k, sl in best[1].items()}
    slots = best[1]
    used = [place[k] for k in place]

    # ---- SVG pieces
    claims_svg = ''
    for tk, nm, u in neigh:
        d = path_d(polys(u))
        claims_svg += f'<path d="{d}" fill="#fff" fill-opacity="0" stroke="#fff" stroke-width="3.6" stroke-opacity=".6" fill-rule="evenodd"/>'
        claims_svg += f'<path d="{d}" fill="#79868a" fill-opacity=".18" stroke="#79868a" stroke-width="1.5" stroke-opacity=".9" fill-rule="evenodd"/>'
    od = path_d(polys(own_px))
    claims_svg += f'<path d="{od}" fill="{color}" fill-opacity=".34" stroke="#fff" stroke-width="6.5" stroke-opacity=".75" stroke-linejoin="round" fill-rule="evenodd"/>'
    claims_svg += f'<path d="{od}" fill="none" stroke="{color}" stroke-width="3" stroke-linejoin="round" fill-rule="evenodd"/>'

    # neighbour labels, where there is room
    labels = ''
    placed = [box(*r).buffer(6) for r in used] + [box(0, H - strip_h - 4, W, H)]
    lab_fs = 15
    for tk, nm, u in sorted(neigh, key=lambda a: -a[2].area):
        tw, th = text_w(nm, lab_fs, 700) + 8, lab_fs + 8
        pl = polys(u)
        if not pl:
            continue
        cands = []
        for p in pl:
            if p.area < tw * th * 1.5:
                continue
            minx, miny, maxx, maxy = p.bounds
            xs = np.linspace(minx + tw / 2, maxx - tw / 2, 14) if maxx - minx > tw else [p.centroid.x]
            ys = np.linspace(miny + th / 2, maxy - th / 2, 14) if maxy - miny > th else [p.centroid.y]
            c = p.centroid
            for xx in xs:
                for yy in ys:
                    rect = box(xx - tw / 2, yy - th / 2, xx + tw / 2, yy + th / 2)
                    if rect.bounds[0] < 6 or rect.bounds[2] > W - 6 or rect.bounds[1] < 6 or rect.bounds[3] > H - 6:
                        continue
                    if rect.difference(p).area > rect.area * 0.12:
                        continue
                    cands.append((math.hypot(xx - c.x, yy - c.y), rect, xx, yy))
        cands.sort(key=lambda a: a[0])
        for _, rect, xx, yy in cands:
            if any(rect.intersects(q) for q in placed) or rect.intersects(own_px.buffer(3)):
                continue
            placed.append(rect.buffer(4))
            labels += f'<text x="{xx:.1f}" y="{yy + lab_fs * .35:.1f}" text-anchor="middle" font-size="{lab_fs}" font-weight="700" fill="#4a575b" stroke="#fff" stroke-width="4" stroke-opacity=".85" paint-order="stroke" stroke-linejoin="round">{esc(nm)}</text>'
            break

    # title
    x0_, y0_, x1_, y1_ = place['title']
    right = slots['title'] in ('TR', 'BR')
    anc = 'end' if right else 'start'
    tx = x1_ if right else x0_
    halo = 'stroke="#fff" stroke-width="9" stroke-opacity=".8" paint-order="stroke" stroke-linejoin="round"'
    halo2 = halo.replace('stroke-width="9"', 'stroke-width="7"')
    title = f'<text x="{tx:.0f}" y="{y0_ + title_fs * .82:.0f}" text-anchor="{anc}" font-size="{title_fs:.0f}" font-weight="800" fill="{INK}" letter-spacing="-1.5" {halo}>{esc(name)}</text>'
    sub = 'Mineral claims' + (' · ' + prov_text if prov_text else '')
    title += f'<text x="{tx:.0f}" y="{y0_ + title_fs * .82 + 44:.0f}" text-anchor="{anc}" font-size="30" font-weight="600" fill="{color}" {halo2}>{esc(sub)}</text>'
    rule_w = 110
    rx = tx - rule_w if right else tx
    title += f'<rect x="{rx:.0f}" y="{y0_ + title_fs * .82 + 62:.0f}" width="{rule_w}" height="4" fill="{color}"/>'

    # locator
    lx0, ly0, lx1, ly1 = place['loc']
    region_id = None
    for p in provs:
        region_id = PROVINCES.get(p, (None, None, None))[2]
        if region_id:
            break
    loc_svg = ''
    if region_id:
        card_x, card_y = lx0, ly0
        inner, _, _ = locator(region_id, frame_ll, regions, card_x + 16, card_y + 12, loc_w, loc_h, 'lc-' + t, color)
        loc_svg = f'<rect x="{card_x}" y="{card_y}" width="{loc_w + 32}" height="{loc_total_h + 24}" fill="#fff" filter="url(#sh2)"/>' + inner
        reg_name = PROVINCES[provs[0]][0] if provs else ''
        loc_svg += f'<text x="{card_x + 16}" y="{card_y + loc_h + 44}" font-size="17" font-weight="700" letter-spacing="3.2" fill="{MUTED}">{esc(reg_name.upper())}</text>'

    # legend
    gx, gy, _, _ = place['leg']
    lg = f'<rect x="{gx}" y="{gy}" width="{leg_w}" height="{leg_h}" fill="#fff" fill-opacity=".94"/>'
    lg += f'<text x="{gx + 24}" y="{gy + 38}" font-size="17" font-weight="800" letter-spacing="3.2" fill="{INK}">CLAIM HOLDER</text>'
    yy = gy + 76
    lg += f'<rect x="{gx + 24}" y="{yy - 21}" width="44" height="30" fill="{color}" fill-opacity=".38" stroke="{color}" stroke-width="3.5"/>'
    lg += f'<text x="{gx + 84}" y="{yy}" font-size="{leg_name_fs:.0f}" font-weight="700" fill="{INK}">{esc(own_label)}</text>'
    ha_txt = f'{round(ha):,} ha' if ha > 0 else ''
    cl_txt = f'{n_own:,} claim' + ('' if n_own == 1 else 's') + (' · ' + ha_txt if ha_txt else '')
    lg += f'<text x="{gx + 84}" y="{yy + 26}" font-size="18" fill="{MUTED}">{esc(cl_txt)}</text>'
    yy += 62
    if outside:
        lg += f'<text x="{gx + 84}" y="{yy - 14}" font-size="18" font-weight="600" fill="{MUTED}">+{outside:,} claim{"" if outside == 1 else "s"} elsewhere</text>'
        yy += 46
    if neigh:
        lg += f'<rect x="{gx + 24}" y="{yy - 21}" width="44" height="30" fill="#79868a" fill-opacity=".28" stroke="#79868a" stroke-width="2.4"/>'
        lg += f'<text x="{gx + 84}" y="{yy}" font-size="21" font-weight="600" fill="{INK}">Neighbouring holders</text>'

    # scale bar + north arrow
    sx0, sy0, sx1, sy1 = place['scale']
    sright = slots['scale'] in ('TR', 'BR')
    SX = (sx1 - bar_px - 8) if sright else sx0 + 8
    SY = sy1 - 30
    ts = 'stroke="#fff" stroke-width="7" stroke-opacity=".85" paint-order="stroke"'
    sc = f'<rect x="{SX:.0f}" y="{SY}" width="{bar_px / 2:.1f}" height="12" fill="{INK}"/><rect x="{SX + bar_px / 2:.1f}" y="{SY}" width="{bar_px / 2:.1f}" height="12" fill="#fff" stroke="{INK}" stroke-width="2.4"/>'
    sc += f'<text x="{SX:.0f}" y="{SY - 12}" font-size="18" font-weight="600" fill="{INK}" {ts}>0</text>'
    sc += f'<text x="{SX + bar_px / 2:.1f}" y="{SY - 12}" text-anchor="middle" font-size="18" font-weight="600" fill="{INK}" {ts}>{fmt_num(scale_km / 2)}</text>'
    sc += f'<text x="{SX + bar_px:.1f}" y="{SY - 12}" text-anchor="middle" font-size="18" font-weight="600" fill="{INK}" {ts}>{fmt_num(scale_km)} km</text>'
    NX, NY = SX + 22, SY - 108
    sc += f'<path d="M{NX:.0f},{NY} L{NX + 18:.0f},{NY + 52} L{NX:.0f},{NY + 40} L{NX - 18:.0f},{NY + 52} Z" fill="{INK}" stroke="#fff" stroke-width="2.5" paint-order="stroke"/>'
    sc += f'<text x="{NX:.0f}" y="{NY - 8}" text-anchor="middle" font-size="24" font-weight="800" fill="{INK}" {ts}>N</text>'

    # source line
    regs = [PROVINCES[p][1] for p in provs if p in PROVINCES]
    reg_txt = ' and '.join(dict.fromkeys(regs)) or 'provincial mineral tenure registry'
    date = dates.get(t)
    src_txt = f'Claims: {reg_txt} (public registry' + (f', fetched {date}' if date else '') + '); relief: AWS Terrain Tiles. Not a title opinion.'
    src = f'<rect x="0" y="{H - strip_h}" width="{W}" height="{strip_h}" fill="#fff" fill-opacity=".86"/><text x="{M}" y="{H - 11}" font-size="15" fill="{MUTED}">{esc(src_txt)}</text>'
    src += f'<text x="{W - M}" y="{H - 11}" text-anchor="end" font-size="15" font-weight="700" fill="{MUTED}">explorationmaps.com</text>'

    defs = '<defs><filter id="sh2" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="5" stdDeviation="9" flood-opacity=".18"/></filter></defs>'
    svg = (f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" '
           f'font-family="\'Source Sans 3\', \'Segoe UI\', sans-serif">{defs}'
           f'<image href="data:image/jpeg;base64,{b64}" width="{W}" height="{H}"/>'
           f'{claims_svg}{labels}{title}{loc_svg}{lg}{sc}{src}</svg>')
    page = ('<!doctype html><meta charset="utf-8"><link rel="stylesheet" '
            'href="https://fonts.googleapis.com/css2?family=Source+Sans+3:wght@400;600;700;800&display=swap">'
            f'<body style="margin:0">{svg}</body>')
    hp = os.path.join(outdir, f'{t}.html')
    open(hp, 'w', encoding='utf8').write(page)
    # The other companies drawn on this map, largest area in the frame first.
    drawn = [tk for tk, _, u in sorted(neigh, key=lambda x: -x[2].area)]
    return {'ticker': t, 'html': hp, 'png': os.path.join(outdir, f'{t}.png'), 'svg': svg, 'neighbours': drawn,
            'w': W, 'h': H,
            'info': f'{t}: z{z}, {n_own} claims in frame (+{outside} elsewhere), {len(neigh)} neighbours, slots {slots}'}

# ---------------------------------------------------------------- main

def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('tickers', nargs='*')
    ap.add_argument('--cache', default=os.path.join(tempfile.gettempdir(), 'terrarium-tiles'), help='DEM tile cache dir')
    ap.add_argument('--keep-svg', action='store_true', help='also write [TICKER]-map.svg next to the webp')
    ap.add_argument('--out', default=ASSETS)
    args = ap.parse_args()

    files = sorted(glob.glob(os.path.join(ASSETS, '*.geojson')))
    allco = {os.path.basename(f)[:-8]: f for f in files}
    todo = [t.upper() for t in args.tickers] or list(allco)
    for t in todo:
        if t not in allco:
            sys.exit(f'no geojson for {t}')
    names, dates = load_names()
    colors = load_colors()
    regions = json.load(open(os.path.join(ROOT, 'src', 'assets', 'regionsNA.json'), encoding='utf8'))
    companies = {t: Company(t, f) for t, f in allco.items()}
    others = list(companies.values())

    work = tempfile.mkdtemp(prefix='pseo-maps-')
    helper = os.path.join(os.path.dirname(os.path.abspath(__file__)), '06b_rasterise.mjs')

    def render_pass(size, sub):
        """Compose and screenshot every requested company on a size[0] x size[1] canvas."""
        global W, H
        W, H = size
        outdir = os.path.join(work, sub)
        os.makedirs(outdir, exist_ok=True)
        jobs = []
        for t in todo:
            r = render_company(companies[t], others, names, dates, colors, regions, args.cache, outdir)
            print(' ', sub, r['info'], flush=True)
            jobs.append(r)
        jf = os.path.join(outdir, 'jobs.json')
        json.dump([{'html': j['html'], 'png': j['png'], 'w': j['w'], 'h': j['h']} for j in jobs], open(jf, 'w'))
        subprocess.run(['node', helper, jf], check=True, cwd=ROOT)
        return jobs

    def save_under(img, fmt, limit, **kw):
        for q in (80, 76, 72, 68, 64, 60):
            bio = io.BytesIO()
            img.save(bio, fmt, quality=q, **kw)
            if bio.tell() <= limit:
                break
        return bio.getvalue(), q

    jobs = render_pass(MAIN_SIZE, 'map')
    for j in jobs:
        if args.keep_svg:
            open(os.path.join(args.out, f'{j["ticker"]}-map.svg'), 'w', encoding='utf8').write(j['svg'])
        im = Image.open(j['png']).convert('RGB')
        assert im.size == MAIN_SIZE, im.size
        sizes = []
        for out, size in ((f'{j["ticker"]}-map.webp', MAIN_SIZE), (f'{j["ticker"]}-map-800.webp', (800, 500))):
            img = im if size == MAIN_SIZE else im.resize(size, Image.LANCZOS)
            data, q = save_under(img, 'WEBP', 250_000 if size == MAIN_SIZE else 90_000, method=6)
            open(os.path.join(args.out, out), 'wb').write(data)
            sizes.append(f'{out} {len(data) // 1024} KB (q{q})')
        print('  wrote', ', '.join(sizes), flush=True)

    # Share image: JPEG, because some link previews do not read WebP.
    for j in render_pass(OG_CANVAS, 'og'):
        im = Image.open(j['png']).convert('RGB')
        assert im.size == OG_CANVAS, im.size
        data, q = save_under(im.resize(OG_SIZE, Image.LANCZOS), 'JPEG', 300_000, optimize=True, progressive=True)
        out = f'{j["ticker"]}-og.jpg'
        open(os.path.join(args.out, out), 'wb').write(data)
        print(f'  wrote {out} {len(data) // 1024} KB (q{q})', flush=True)

    # Which other directory companies each map shows. Only the rendered tickers change; the rest keep the
    # neighbours their own (older) image was drawn with.
    drawn = {}
    if os.path.exists(NEIGHBOURS):
        drawn = json.load(open(NEIGHBOURS, encoding='utf8'))
    for j in jobs:
        drawn[j['ticker']] = j['neighbours']
    drawn = {t: v for t, v in drawn.items() if t in allco}
    with open(NEIGHBOURS, 'w', encoding='utf8') as fh:
        fh.write('{\n' + ',\n'.join(f'{json.dumps(t)}: {json.dumps(drawn[t])}' for t in sorted(drawn)) + '\n}\n')

if __name__ == '__main__':
    main()
