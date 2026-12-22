import { describe,expect,it } from 'vitest';
import { locatorJurisdiction, lookupNeedsRecovery, nearbyIdentityMismatch } from '../src/utils/lookupWorkspace';
import { sameLookupPayload } from '../src/utils/verifyLookupDraft';
import { layersWithNearbyClaims } from '../src/utils/nearbyClaims';
import { exportCreditLines } from '../src/utils/claimProvenance';
const us={abbrev:'NV',country:'US'};
const ca={abbrev:'BC',country:'CA'};
const area={province:'bc',visible:true,features:[{properties:{holder:'fixture'},geometry:{type:'Polygon',coordinates:[]}}],ownerField:'holder',provenance:{dataSource:'British Columbia — Mineral Titles Online',retrievedAt:'2026-12-22'}};
describe('Lookup isolation identity',()=>{
 it('retains an unsaved nonblank project even when autosave baseline is unchanged',()=>{
  expect(lookupNeedsRecovery({layers:[{}]},null,'match','match')).toBe(true);
  expect(lookupNeedsRecovery({layout:{title:'Old figure'}},null,'match','match')).toBe(true);
  expect(lookupNeedsRecovery({layers:[{}]},'saved','match','match')).toBe(false);
  expect(lookupNeedsRecovery({},'saved','modified','match')).toBe(true);
  expect(lookupNeedsRecovery({},null,'match','match')).toBe(false);
 });
 it('tracks the material registry context and rejects divergent locators',()=>{
  expect(locatorJurisdiction(us)).toBe('us-nv');
  expect(nearbyIdentityMismatch({layout:{autoInsetRegion:us},layers:[{role:'claims',provenance:{province:'us-nv'}}],areaClaims:area})).toBe(true);
  expect(nearbyIdentityMismatch({layout:{autoInsetRegion:us},areaClaims:{...area,standalone:true}})).toBe(true);
  expect(nearbyIdentityMismatch({layout:{autoInsetRegion:ca},areaClaims:{...area,standalone:true}})).toBe(false);
  expect(nearbyIdentityMismatch({layout:{autoInsetRegion:us},areaClaims:{...area,visible:false}})).toBe(false);
 });
 it('carries nearby source into export credits',()=>{
  expect(exportCreditLines(layersWithNearbyClaims({areaClaims:area}))).toEqual(['Source: British Columbia — Mineral Titles Online · retrieved 2026-12-22']);
 });
});

it('verifies restored JSON against JSONB key order while preserving actual changes',()=>{
  expect(sameLookupPayload({title:'Tower',coords:[[1,2]],layer:{a:1,b:2}},{layer:{b:2,a:1},coords:[[1,2]],title:'Tower'})).toBe(true);
  expect(sameLookupPayload({title:'Edited'}, {title:'Tower'})).toBe(false);
  expect(sameLookupPayload({coords:[[1,2]]}, {coords:[[2,1]]})).toBe(false);
  expect(sameLookupPayload([1], {'0':1})).toBe(false);
});
