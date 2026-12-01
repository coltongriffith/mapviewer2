"""The homepage before/after pair, both in one closer frame on Dolly Varden Silver's main claim block (Kitsault
valley, BC), so the comparison lines up claim for claim:
  before  public/landing/before-registry.webp  the claims as the BC Mineral Titles download gives them (one outline
          and tenure number per claim on a bare lat/long grid, no styling)
  after   public/landing/after-registry.webp   the same claims through the company-map renderer
          (scripts/pseo/06b_render_company_maps.py): merged, relief, neighbours, locator, legend.
Usage: python3 scripts/homepage/render_before_after.py   (needs network for the terrain tiles, and Node + Playwright)"""
import importlib.util, json, math, os, subprocess, tempfile
import numpy as np
from PIL import Image, ImageDraw, ImageFont

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, '..', '..'))
spec = importlib.util.spec_from_file_location('cmaps', os.path.join(ROOT, 'scripts', 'pseo', '06b_render_company_maps.py'))
M = importlib.util.module_from_spec(spec); spec.loader.exec_module(M)

T = 'DV'
CORE = (-129.52, 55.50, -129.16, 55.73)  # lon0, lat0, lon1, lat1: the main claim block south of the Kitsault
M.choose_frame = lambda co: CORE
OUT = os.path.join(ROOT, 'public', 'landing')

# after: the company map renderer, in this frame
files = sorted(f for f in os.listdir(M.ASSETS) if f.endswith('.geojson'))
companies = {f[:-8]: M.Company(f[:-8], os.path.join(M.ASSETS, f)) for f in files}
names, dates = M.load_names()
regions = json.load(open(os.path.join(ROOT, 'src', 'assets', 'regionsNA.json'), encoding='utf8'))
work = tempfile.mkdtemp(prefix='home-ba-')
job = M.render_company(companies[T], list(companies.values()), names, dates, M.load_colors(), regions,
                       os.path.join(tempfile.gettempdir(), 'terrarium-tiles'), work)
jf = os.path.join(work, 'jobs.json')
json.dump([{'html': job['html'], 'png': job['png']}], open(jf, 'w'))
subprocess.run(['node', os.path.join(ROOT, 'scripts', 'pseo', '06b_rasterise.mjs'), jf], check=True, cwd=ROOT)
Image.open(job['png']).convert('RGB').save(os.path.join(OUT, 'after-registry.webp'), 'WEBP', quality=82, method=6)

# before: the same frame, as the raw download looks in a GIS
co = companies[T]
fx, fy, fw0, fh0, lat_c = M.build_frame(CORE)
z = int(min(12, max(4, math.ceil(math.log2(1500 / fw0)))))
n = 2 ** z
fx, fy = M.shift_frame(co, CORE, fx, fy, fw0, fh0, n)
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
font = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 12 * SS)
small = ImageFont.truetype('/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf', 11 * SS)
lon0, lat1 = M.unmerc0(fx, fy)
lon1, lat0 = M.unmerc0(fx + fw0, fy + fh0)
for k in np.arange(math.ceil(lon0 * 10) / 10, lon1, 0.1):
    x, _ = P(k, lat0)
    d.line([(x * SS, 0), (x * SS, M.H * SS)], fill='#e6e6e6', width=SS)
    d.text((x * SS + 6, 8), f'{abs(k):.1f}°W', fill='#9a9a9a', font=small)
for k in np.arange(math.ceil(lat0 * 20) / 20, lat1, 0.05):
    _, y = P(lon0, k)
    d.line([(0, y * SS), (M.W * SS, y * SS)], fill='#e6e6e6', width=SS)
    d.text((8, y * SS + 6), f'{k:.2f}°N', fill='#9a9a9a', font=small)
for g in co.geoms:
    for poly in M.polys(g):
        d.polygon([(x * SS, y * SS) for x, y in (P(a, b) for a, b in poly.exterior.coords)], outline='#2f5fb3', width=SS)
for g, p in zip(co.geoms, co.props):
    c = g.representative_point()
    x, y = P(c.x, c.y)
    if -40 < x < M.W + 40 and -20 < y < M.H + 20:
        d.text((x * SS, y * SS), str(p.get('claim_id', '')), fill='#33415c', font=font, anchor='mm')
img.resize((M.W, M.H), Image.LANCZOS).save(os.path.join(OUT, 'before-registry.webp'), 'WEBP', quality=80, method=6)
for f in ('before-registry.webp', 'after-registry.webp'):
    print(f, os.path.getsize(os.path.join(OUT, f)) // 1024, 'KB')
