"""The homepage before/after "before" image: Dolly Varden Silver's claims exactly as the registry download gives
them (one outline per claim, claim numbers, no relief, no styling), in the same frame as the finished company map
public/companies-assets/DV-map.webp, which is the "after". Usage: python3 scripts/homepage/render_before.py
Writes public/landing/before-registry.webp (1600x1000)."""
import importlib.util, json, math, os
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
spec = importlib.util.spec_from_file_location('cmaps', os.path.join(ROOT, 'scripts', 'pseo', '06b_render_company_maps.py'))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)

T = 'DV'
co = M.Company(T, os.path.join(M.ASSETS, f'{T}.geojson'))
bb = M.choose_frame(co)
fx, fy, fw0, fh0, lat_c = M.build_frame(bb)
z = int(min(12, max(4, math.ceil(math.log2(1500 / fw0)))))
n = 2 ** z
fx, fy = M.shift_frame(co, bb, fx, fy, fw0, fh0, n)
fx0, fy0, fw = fx * n, fy * n, fw0 * n
s = M.W / fw
def P(lon, lat):
    px = (lon + 180) / 360 * 256 * n
    r = math.radians(lat)
    py = (1 - math.log(math.tan(r) + 1 / math.cos(r)) / math.pi) / 2 * 256 * n
    return (px - fx0) * s, (py - fy0) * s

SS = 2
img = Image.new('RGB', (M.W * SS, M.H * SS), '#ffffff')
d = ImageDraw.Draw(img)
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 11 * SS)
lon0, lat1 = M.unmerc0(fx, fy); lon1, lat0 = M.unmerc0(fx + fw0, fy + fh0)
# a bare lat/long graticule, as a GIS shows an unstyled layer
for k in np.arange(math.ceil(lon0 * 10) / 10, lon1, 0.1):
    x, _ = P(k, lat0); d.line([(x * SS, 0), (x * SS, M.H * SS)], fill='#e3e3e3', width=SS)
    if round(k * 10) % 2 == 0: d.text((x * SS + 4, 6), f'{abs(k):.1f}°W', fill='#9a9a9a', font=font)
for k in np.arange(math.ceil(lat0 * 10) / 10, lat1, 0.1):
    _, y = P(lon0, k); d.line([(0, y * SS), (M.W * SS, y * SS)], fill='#e3e3e3', width=SS)
    d.text((6, y * SS + 4), f'{k:.1f}°N', fill='#9a9a9a', font=font)
# every claim as its own outline, with its tenure number, in the default thin blue
for g, p in zip(co.geoms, co.props):
    for poly in M.polys(g):
        pts = [P(x, y) for x, y in poly.exterior.coords]
        d.polygon([(x * SS, y * SS) for x, y in pts], outline='#2f5fb3', width=SS)
    c = g.representative_point(); x, y = P(c.x, c.y)
    d.text((x * SS, y * SS), str(p.get('claim_id', '')), fill='#33415c', font=font, anchor='mm')
img = img.resize((M.W, M.H), Image.LANCZOS)
out = os.path.join(ROOT, 'public', 'landing', 'before-registry.webp')
img.save(out, 'WEBP', quality=78, method=6)
print('wrote', out, os.path.getsize(out) // 1024, 'KB')
