import { describe, expect, it } from 'vitest';
import { filterNearbyRegistryClaims, nearbyRadiusMessage, nearbySearchBoxes } from '../src/utils/nearbyRadius.js';
import { validateBbox } from '../api/_lib/guard.js';
const rectangle=(w,s,e,n)=>[[w,s],[e,s],[e,n],[w,n],[w,s]];
const p=(id, outer, holes=[])=>({type:'Feature',properties:{TENURE_NUMBER_ID:id,OWNER_NAME:'Synthetic'},geometry:{type:'Polygon',coordinates:[outer,...holes]}});
const fc=(features, meta={})=>({type:'FeatureCollection',features,meta});
const ids=(answer)=>answer.features.map(f=>f.properties.TENURE_NUMBER_ID);
describe('nearby search geometry',()=>{
  it('excludes BBOX corner but includes a large polygon that only touches near its edge',()=>{
    const result=filterNearbyRegistryClaims([fc([p('corner',rectangle(.08,.08,.09,.09)),p('edge',rectangle(.08,-.02,.35,.02))])],0,0,10);
    expect(ids(result)).toEqual(['edge']);
    expect(result.features[0].properties.OWNER_NAME).toBe('Synthetic');
  });
  it('checks a WGS84 equatorial boundary without inflating the radius',()=>{
    const rad = 180 / Math.PI;
    const pt = (id,meters) => ({type:'Feature',properties:{TENURE_NUMBER_ID:id},geometry:{type:'Point',coordinates:[meters / 6378137 * rad,0]}});
    expect(ids(filterNearbyRegistryClaims([fc([pt('inside',9999.5),pt('outside',10000.5)])],0,0,10))).toEqual(['inside']);
  });
  it('counts inside polygon as zero but excludes a center inside a hole farther than the radius',()=>{
    const outer=rectangle(-.30,-.30,.30,.30), hole=rectangle(-.20,-.20,.20,.20).reverse();
    expect(ids(filterNearbyRegistryClaims([fc([p('shell',outer),p('hole',outer,[hole])])],0,0,10))).toEqual(['shell']);
    expect(ids(filterNearbyRegistryClaims([fc([p('hole edge',outer,[hole])])],0,.13,10))).toEqual(['hole edge']);
  });
  it('accepts any nearby multipolygon component and preserves its full legal geometry',()=>{
    const geometry={type:'MultiPolygon',coordinates:[[rectangle(.05,.05,.06,.06)],[rectangle(1,1,2,2)]]};
    const result=filterNearbyRegistryClaims([fc([{...p('split',[]),geometry}])],0,0,10);
    expect(ids(result)).toEqual(['split']);
    expect(result.features[0].geometry).toBe(geometry);
  });
  it('splits a wrapped pin into accepted API boxes; filters a dateline polygon and deduplicates it',()=>{
    const boxes=nearbySearchBoxes(52,179.98,10);
    expect(boxes).toHaveLength(2);
    for(const box of boxes) expect(validateBbox(box.join(',')).ok).toBe(true);
    const cross=p('cross',rectangle(179.99,51.99,-179.98,52.01));
    const far=p('far',rectangle(-179.85,52.03,-179.84,52.04));
    const result=filterNearbyRegistryClaims([fc([cross]),fc([cross,far])],52,179.98,10);
    expect(ids(result)).toEqual(['cross']);
    expect(nearbySearchBoxes(52,-180.02,10)).toEqual(boxes);
  });
  it('returns only one ordinary candidate window with conservative north/south/east/west bound',()=>{
    const boxes=nearbySearchBoxes(56.65606405,-130.49577542,10);
    expect(boxes).toHaveLength(1);
    const [w,s,e,n]=boxes[0];
    expect(w).toBeLessThan(-130.65920);
    expect(s).toBeLessThan(56.56624);
    expect(e).toBeGreaterThan(-130.33235);
    expect(n).toBeGreaterThan(56.74589);
    expect(() => nearbySearchBoxes(89.99,0,25)).toThrow(/pole/);
  });
  it('shows incomplete zero honestly; never uses candidate denominator as disk total',()=>{
    const result=filterNearbyRegistryClaims([fc([{type:'Feature',geometry:{type:'Polygon',coordinates:[[[3000,4800]]]}}],{truncated:true,totalKnown:2122})],0,0,10);
    expect(result).toEqual({features:[],truncated:true,skipped:1});
    const msg=nearbyRadiusMessage(0,10,{...result,origin:'pin'});
    expect(msg).toMatch(/No verified matches.*pin.*incomplete.*capped.*1 registry record/);
    expect(msg).not.toContain('2122');
  });
  it('rejects projected coordinates and accepts standard WGS84 CRS name',()=>{
    const sample=fc([p('wgs',rectangle(-.01,-.01,.01,.01))]);
    expect(()=>filterNearbyRegistryClaims([{...sample,crs:{properties:{name:'EPSG:3857'}}}],0,0,10)).toThrow(/coordinate/);
    expect(ids(filterNearbyRegistryClaims([{...sample,crs:{properties:{name:'urn:ogc:def:crs:EPSG::4326'}}}],0,0,10))).toEqual(['wgs']);
  });
});
