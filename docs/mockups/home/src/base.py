import json, math, os, io, urllib.request
import numpy as np
from PIL import Image
from scipy import ndimage as ndi
from shapely.geometry import shape, mapping
from shapely.ops import unary_union
W0,E0,S0,N0 = -130.78,-129.05,55.36,56.80
Z=11
def merc(lon,lat,z=Z):
    n=256*2**z; x=(lon+180)/360*n; r=math.radians(lat); y=(1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*n; return x,y
x0,y0=merc(W0,N0); x1,y1=merc(E0,S0)
tx0,ty0,tx1,ty1=int(x0//256),int(y0//256),int(x1//256),int(y1//256)
os.makedirs('tiles',exist_ok=True)
mos=np.zeros(((ty1-ty0+1)*256,(tx1-tx0+1)*256),np.float32)
for tx in range(tx0,tx1+1):
  for ty in range(ty0,ty1+1):
    f=f'tiles/{Z}_{tx}_{ty}.png'
    if not os.path.exists(f):
      open(f,'wb').write(urllib.request.urlopen(f'https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{Z}/{tx}/{ty}.png',timeout=30).read())
    a=np.asarray(Image.open(f).convert('RGB')).astype(np.float32)
    mos[(ty-ty0)*256:(ty-ty0+1)*256,(tx-tx0)*256:(tx-tx0+1)*256]=a[...,0]*256+a[...,1]+a[...,2]/256-32768
ox,oy=x0-tx0*256,y0-ty0*256
dem=mos[int(oy):int(math.ceil(y1-ty0*256)),int(ox):int(math.ceil(x1-tx0*256))]
H,Wd=dem.shape
# upscale to output width 2400
OUTW=2400; s=OUTW/Wd; OUTH=int(round(H*s))
demU=np.asarray(Image.fromarray(dem).resize((OUTW,OUTH),Image.BICUBIC))
# hillshade
lat_mid=math.radians((S0+N0)/2); mpp=156543.03*math.cos(lat_mid)/2**Z/s
gy,gx=np.gradient(ndi.gaussian_filter(demU,1.2),mpp)
slope=np.arctan(np.hypot(gx,gy)*1.35); aspect=np.arctan2(-gx,gy)
az,alt=math.radians(315),math.radians(42)
hs=np.sin(alt)*np.cos(slope)+np.cos(alt)*np.sin(slope)*np.cos(az-aspect)
hs=np.clip(hs,0,1)
water=ndi.binary_opening(demU<=2,iterations=2)
water=ndi.binary_closing(water,iterations=2)
# pale relief palette: warm grey land, pale blue-grey water
land_hi=np.array([247,246,241],np.float32); land_lo=np.array([204,206,200],np.float32)
t=np.clip((hs-0.25)/0.75,0,1)**0.9
img=land_lo+(land_hi-land_lo)*t[...,None]
# gentle elevation tint: low valleys slightly green-grey, high pale
el=np.clip(demU/2200,0,1)[...,None]
img=img*(0.97+0.03*el)+np.array([-4,0,-6],np.float32)*(1-el)
wcol=np.array([206,221,228],np.float32)
img[water]=wcol
edge=water & ~ndi.binary_erosion(water,iterations=2)
img[edge]=np.array([168,192,204],np.float32)
Image.fromarray(np.clip(img,0,255).astype(np.uint8)).save('base.png')
# projection helper for SVG
def P(lon,lat):
    x,y=merc(lon,lat); return ((x-x0)*s,(y-y0)*s)
meta={'W':OUTW,'H':OUTH,'x0':x0,'y0':y0,'s':s,'Z':Z,'mpp':mpp}
json.dump(meta,open('meta.json','w'))
# claims per company, dissolved
COS=['DV','GOT','SCOT','TUD','ESK','SKP']
out={}
for c in COS:
    g=json.load(open(f'/home/user/mapviewer2/public/companies-assets/{c}.geojson'))
    geoms=[shape(f['geometry']).buffer(0) for f in g['features']]
    geoms=[gm for gm in geoms if gm.bounds[0]>W0-0.05 and gm.bounds[2]<E0+0.05 and gm.bounds[1]>S0-0.05 and gm.bounds[3]<N0+0.05]
    u=unary_union([gm.buffer(0.0004) for gm in geoms]).buffer(-0.0004)
    polys=list(u.geoms) if u.geom_type=='MultiPolygon' else [u]
    def ring(r): return 'M'+' L'.join('%.1f,%.1f'%P(x,y) for x,y in r.coords)+' Z'
    d=' '.join(ring(p.exterior)+' '+' '.join(ring(i) for i in p.interiors) for p in polys)
    big=max(polys,key=lambda p:p.area); cx,cy=P(big.representative_point().x,big.representative_point().y)
    bb=[P(big.bounds[0],big.bounds[3]),P(big.bounds[2],big.bounds[1])]
    out[c]={'d':d,'n':len(geoms),'ha':round(sum(f['properties'].get('area_ha') or 0 for f in g['features'] if shape(f['geometry']).bounds[0]>W0-0.05 and shape(f['geometry']).bounds[2]<E0+0.05 and shape(f['geometry']).bounds[1]>S0-0.05 and shape(f['geometry']).bounds[3]<N0+0.05)),'c':[cx,cy],'bb':bb}
    print(c,len(geoms),out[c]['ha'],[round(v) for v in out[c]['c']])
json.dump(out,open('claims.json','w'))
print('size',OUTW,OUTH,'water px',int(water.sum()))
print('stewart',P(-129.9910,55.9364))
