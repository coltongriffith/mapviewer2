import json, math
c=json.load(open('claims.json')); m=json.load(open('meta.json')); W,H=m['W'],m['H']
x0,y0,s,Z=m['x0'],m['y0'],m['s'],m['Z']
def P(lon,lat):
    n=256*2**Z; x=(lon+180)/360*n; r=math.radians(lat); y=(1-math.log(math.tan(r)+1/math.cos(r))/math.pi)/2*n; return ((x-x0)*s,(y-y0)*s)
COL={'DV':'#d0582a','GOT':'#1f8a7e','SCOT':'#5b57b8','TUD':'#3d8a3a','ESK':'#b07d1c','SKP':'#a8457a'}
NAME={'DV':'Dolly Varden Silver','GOT':'Goliath Resources','SCOT':'Scottie Resources','TUD':'Tudor Gold','ESK':'Eskay Mining','SKP':'StrikePoint Gold'}
reg=json.load(open('/home/user/mapviewer2/src/assets/regionsNA.json'))
# claims
paths=''.join(f'<path d="{v["d"]}" fill="{COL[k]}" fill-opacity=".34" stroke="#fff" stroke-width="9" stroke-opacity=".75" fill-rule="evenodd"/><path d="{v["d"]}" fill="none" stroke="{COL[k]}" stroke-width="4.5" fill-rule="evenodd"/>' for k,v in c.items())
# owner tabs: (key, tab x, tab y, anchor lon/lat or None)
def tab(k,x,y,ax=None,ay=None):
    name=NAME[k].upper(); fs=40; w=len(name)*(fs*0.69+2)+150; h=78
    g=''
    if ax is not None: g+=f'<path d="M{x+w/2:.0f},{y+h/2:.0f} L{ax:.0f},{ay:.0f}" stroke="#fff" stroke-width="9"/><path d="M{x+w/2:.0f},{y+h/2:.0f} L{ax:.0f},{ay:.0f}" stroke="#1c2629" stroke-width="3"/><circle cx="{ax:.0f}" cy="{ay:.0f}" r="9" fill="#1c2629" stroke="#fff" stroke-width="4"/>'
    g+=f'<g filter="url(#sh)"><rect x="{x}" y="{y}" width="{w:.0f}" height="{h}" fill="{COL[k]}"/><rect x="{x+w-112:.0f}" y="{y}" width="112" height="{h}" fill="#1c2629"/></g>'
    g+=f'<text x="{x+26}" y="{y+53}" font-size="{fs}" font-weight="800" fill="#fff" letter-spacing="2">{name}</text><text x="{x+w-56:.0f}" y="{y+52}" font-size="34" font-weight="700" fill="#fff" text-anchor="middle" letter-spacing="1">{k}</text>'
    return g
tabs=''
tabs+=tab('ESK',120,1120, *P(-130.52,56.52))
tabs+=tab('TUD',1130,330)
tabs+=tab('SCOT',230,1700, *P(-129.98,56.05))
tabs+=tab('SKP',1640,1760, *P(-129.575,55.985))
tabs+=tab('GOT',760,3230, *P(-129.75,55.66))
tabs+=tab('DV',1520,3230, *P(-129.40,55.67))
# Stewart
sx,sy=P(-129.9910,55.9364)
ctx=f'<circle cx="{sx:.0f}" cy="{sy:.0f}" r="13" fill="#1c2629" stroke="#fff" stroke-width="5"/><text x="{sx-26:.0f}" y="{sy+12:.0f}" text-anchor="end" font-size="46" font-style="italic" font-weight="600" fill="#1c2629" stroke="#fff" stroke-width="10" paint-order="stroke">Stewart</text>'
# locator inset (BC + neighbours)
LW,LH=560,600; LX,LY=W-LW-110,560
lon0,lon1,lat0,lat1=-140.5,-113.5,47.5,62.5
def L(lon,lat):
    x=(lon-lon0)/(lon1-lon0)*LW; yy=math.log(math.tan(math.pi/4+math.radians(lat)/2)); y0_=math.log(math.tan(math.pi/4+math.radians(lat1)/2)); y1_=math.log(math.tan(math.pi/4+math.radians(lat0)/2)); y=(y0_-yy)/(y0_-y1_)*LH; return LX+x,LY+y
def poly(coords):
    out=''
    def ringd(r): return 'M'+' L'.join('%.1f,%.1f'%L(a,b) for a,b in r)+'Z'
    if isinstance(coords[0][0][0],(int,float)):
        out=''.join(ringd(r) for r in coords)
    else:
        out=''.join(ringd(r) for p in coords for r in p)
    return out
loc=f'<rect x="{LX-24}" y="{LY-24}" width="{LW+48}" height="{LH+96}" fill="#fff" filter="url(#sh2)"/>'
loc+=f'<clipPath id="lc"><rect x="{LX}" y="{LY}" width="{LW}" height="{LH}"/></clipPath><g clip-path="url(#lc)"><rect x="{LX}" y="{LY}" width="{LW}" height="{LH}" fill="#c9dce7"/>'
for r in reg:
    if r['id'] in ('CA-BC','CA-AB','CA-YT','CA-NT','US-AK','US-WA','US-ID','US-MT'):
        f='#f4d9c9' if r['id']=='CA-BC' else '#f6f4ee'
        loc+=f'<path d="{poly(r["coordinates"])}" fill="{f}" fill-opacity="1" stroke="{"#c65322" if r["id"]=="CA-BC" else "#b9bcb6"}" stroke-width="{3 if r["id"]=="CA-BC" else 1.5}"/>'
bx0,by0=L(W0:=-130.78,56.80); bx1,by1=L(-129.05,55.36)
loc+=f'<rect x="{bx0-6:.0f}" y="{by0-6:.0f}" width="{bx1-bx0+12:.0f}" height="{by1-by0+12:.0f}" fill="none" stroke="#1c2629" stroke-width="5"/></g>'
loc+=f'<text x="{LX}" y="{LY+LH+52}" font-size="32" font-weight="700" letter-spacing="5" fill="#5f6e72">BRITISH COLUMBIA</text>'
# title (floating, no box)
TX=W-110
title=f'<text x="{TX}" y="250" text-anchor="end" font-size="132" font-weight="800" fill="#1c2629" letter-spacing="-3">Stewart District</text>'
title+=f'<text x="{TX}" y="350" text-anchor="end" font-size="58" font-weight="600" fill="#c65322">Who holds the ground</text>'
title+=f'<rect x="{TX-220}" y="388" width="220" height="7" fill="#c65322"/>'
# legend (flat card)
GX,GY=100,1960
rows=[k for k in ['DV','GOT','SCOT','ESK','TUD','SKP']]
lg=f'<rect x="{GX}" y="{GY}" width="780" height="{150+len(rows)*86}" fill="#fff" fill-opacity=".94"/>'
lg+=f'<text x="{GX+40}" y="{GY+76}" font-size="34" font-weight="800" letter-spacing="4" fill="#1c2629">CLAIM HOLDERS</text>'
for i,k in enumerate(rows):
    yy=GY+130+i*86
    lg+=f'<rect x="{GX+40}" y="{yy-34}" width="64" height="46" fill="{COL[k]}" fill-opacity=".38" stroke="{COL[k]}" stroke-width="5"/>'
    lg+=f'<text x="{GX+128}" y="{yy}" font-size="38" font-weight="700" fill="#1c2629">{NAME[k]}</text><text x="{GX+740}" y="{yy}" text-anchor="end" font-size="32" fill="#5f6e72">{c[k]["n"]} claims</text>'
# scale + north (bottom-left)
km=20; mpp=m['mpp']; L20=km*1000/mpp
SX,SY=110,H-130
sc=f'<g><rect x="{SX}" y="{SY}" width="{L20/2:.0f}" height="16" fill="#1c2629"/><rect x="{SX+L20/2:.0f}" y="{SY}" width="{L20/2:.0f}" height="16" fill="#fff" stroke="#1c2629" stroke-width="3"/>'
sc+=f'<text x="{SX}" y="{SY-18}" font-size="34" font-weight="600" fill="#1c2629" stroke="#fff" stroke-width="8" paint-order="stroke">0</text><text x="{SX+L20/2:.0f}" y="{SY-18}" text-anchor="middle" font-size="34" font-weight="600" fill="#1c2629" stroke="#fff" stroke-width="8" paint-order="stroke">10</text><text x="{SX+L20:.0f}" y="{SY-18}" text-anchor="middle" font-size="34" font-weight="600" fill="#1c2629" stroke="#fff" stroke-width="8" paint-order="stroke">20 km</text></g>'
NX,NY=SX+40,SY-260
sc+=f'<path d="M{NX},{NY} L{NX+34},{NY+92} L{NX},{NY+72} L{NX-34},{NY+92} Z" fill="#1c2629"/><text x="{NX}" y="{NY-16}" text-anchor="middle" font-size="44" font-weight="800" fill="#1c2629" stroke="#fff" stroke-width="8" paint-order="stroke">N</text>'
src=f'<text x="{W-110}" y="{H-110}" text-anchor="end" font-size="30" fill="#5f6e72" stroke="#fff" stroke-width="7" paint-order="stroke">BC Mineral Titles, accessed Dec 2026 · Relief: AWS Terrain Tiles</text>'
defs='<defs><filter id="sh" x="-20%" y="-40%" width="140%" height="190%"><feDropShadow dx="0" dy="6" stdDeviation="7" flood-opacity=".28"/></filter><filter id="sh2" x="-10%" y="-10%" width="120%" height="125%"><feDropShadow dx="0" dy="8" stdDeviation="14" flood-opacity=".18"/></filter></defs>'
svg=f'<svg xmlns="http://www.w3.org/2000/svg" width="{W}" height="{H}" viewBox="0 0 {W} {H}" font-family="Inter, sans-serif">{defs}<image href="base.png" width="{W}" height="{H}"/>{paths}{ctx}{tabs}{title}{loc}{lg}{sc}{src}</svg>'
open('figA.svg','w').write(svg)
open('figA.html','w').write('<!doctype html><meta charset="utf-8"><body style="margin:0">'+svg+'</body>')
print(W,H)
