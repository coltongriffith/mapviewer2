import json, math, os, urllib.request
import numpy as np
from PIL import Image, ImageDraw, ImageFilter
from shapely.geometry import shape, box
from shapely.ops import unary_union
W0,S0,E0,N0=-129.62,55.595,-129.30,55.745
g=json.load(open('/home/user/mapviewer2/public/companies-assets/DV.geojson'))
fe=[f for f in g['features'] if shape(f['geometry']).within(box(W0,S0,E0,N0))]
u=unary_union([shape(f['geometry']).buffer(0.00025) for f in fe]).buffer(-0.00025)
print('claims',len(fe),'ha',round(sum(f['properties'].get('area_ha') or 0 for f in fe)))
Z=14
def merc(lon,lat):
    n=256*2**Z; x=(lon+180)/360*n; r=math.radians(lat); y=(1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*n; return x,y
bx0,by0=merc(*u.bounds[:2][::-1][::-1]) if False else merc(u.bounds[0],u.bounds[3]); bx1,by1=merc(u.bounds[2],u.bounds[1])
pad=520
X0,Y0,X1,Y1=bx0-pad,by0-pad,bx1+pad,by1+pad
tx0,ty0,tx1,ty1=int(X0//256),int(Y0//256),int(X1//256),int(Y1//256)
os.makedirs('t',exist_ok=True)
mos=Image.new('RGB',((tx1-tx0+1)*256,(ty1-ty0+1)*256))
for tx in range(tx0,tx1+1):
  for ty in range(ty0,ty1+1):
    f=f't/{tx}_{ty}.jpg'
    import subprocess, time
    for attempt in range(5):
        if os.path.exists(f) and os.path.getsize(f)>500: break
        subprocess.run(['curl','-s','-m','30','-o',f,f'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{Z}/{ty}/{tx}'])
        if not (os.path.exists(f) and os.path.getsize(f)>500): time.sleep(1+attempt)
    mos.paste(Image.open(f).convert('RGB'),((tx-tx0)*256,(ty-ty0)*256))
crop=mos.crop((int(X0-tx0*256),int(Y0-ty0*256),int(X1-tx0*256),int(Y1-ty0*256)))
Wc,Hc=crop.size; print('crop',Wc,Hc)
# polygon mask at 4x then down
SS=4; m=Image.new('L',(Wc*SS,Hc*SS),0); d=ImageDraw.Draw(m)
polys=list(u.geoms) if u.geom_type=='MultiPolygon' else [u]
def pts(r): return [((merc(x,y)[0]-X0)*SS,(merc(x,y)[1]-Y0)*SS) for x,y in r.coords]
for p in polys:
    d.polygon(pts(p.exterior),fill=255)
    for i in p.interiors: d.polygon(pts(i),fill=0)
mask=m.resize((Wc,Hc),Image.LANCZOS)
json.dump({'X0':X0,'Y0':Y0,'Z':Z,'W':Wc,'H':Hc,'n':len(fe)},open('meta.json','w'))
crop.save('sat.png'); mask.save('mask.png')
# outline rings for SVG
def ring(r): return 'M'+' L'.join('%.1f,%.1f'%((merc(x,y)[0]-X0),(merc(x,y)[1]-Y0)) for x,y in r.coords)+'Z'
open('outline.txt','w').write(' '.join(ring(p.exterior)+' '+' '.join(ring(i) for i in p.interiors) for p in polys))
