import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { claimSummary } from '../shared/claimData.js';
import { resolveMapClaims } from '../api/_lib/map-claims.js';

const rows = {
  1: { OBJECTID:1, TENURE_NUMBER_ID:'1015110', CLAIM_NUMBER:'101511', HOLDER:'Fixture Prefix' },
  2: { OBJECTID:2, TENURE_NUMBER_ID:'101511', CLAIM_NUMBER:'LEG-11', HOLDER:'Fixture Intended' },
  3: { OBJECTID:3, TENURE_NUMBER_ID:'202511', CLAIM_NUMBER:'ALT-45', HOLDER:'Fixture Multi' },
};
let queries;
const response = (json) => new Response(JSON.stringify(json), { headers: { 'content-type': 'application/json' } });
const wrapped = (ids) => ({ type:'FeatureCollection', features:ids.map((id) => ({
  type:'Feature', id, properties:rows[id],
  geometry:{type:'Point', coordinates:[-82+id, 48]},
})) });
beforeEach(() => {
  queries = [];
  vi.resetModules();
  vi.stubGlobal('fetch', vi.fn(async (url) => {
    const u = new URL(url);
    if (u.pathname.endsWith('/MapServer')) return response({layers:[{id:1,name:'Mining Claim'}]});
    if (u.pathname.endsWith('/MapServer/1')) return response({
      fields:['OBJECTID','TENURE_NUMBER_ID','CLAIM_NUMBER','HOLDER'].map((name) => ({
        name,type:name==='OBJECTID'?'esriFieldTypeOID':'esriFieldTypeString',
      })), objectIdField:'OBJECTID', maxRecordCount:1000, advancedQueryCapabilities:{supportsPagination:true},
    });
    if (u.pathname.endsWith('/MapServer/8')) return response({objectIdField:'OBJECTID',fields:[]});
    if (u.pathname.endsWith('/MapServer/8/query')) return response(wrapped([]));
    if (!u.pathname.endsWith('/MapServer/1/query')) throw Error('unexpected upstream path '+u.pathname);
    const where = u.searchParams.get('where') || '';
    const ids = u.searchParams.get('objectIds');
    if (ids) return response(wrapped(ids.split(',').map(Number)));
    queries.push(where);
    const matched = Object.keys(rows).map(Number).filter((id) => Object.entries(rows[id]).some(([k,v]) => {
      if (!['TENURE_NUMBER_ID','CLAIM_NUMBER','HOLDER'].includes(k)) return false;
      const literal = String(v).toUpperCase();
      if (where.includes("UPPER("+k+") = '"+literal+"'")) return true;
      const inGroup=where.match(new RegExp("UPPER\\("+k+"\\) IN \\(([^)]+)\\)"));
      if (inGroup?.[1].split(',').includes("'"+literal+"'")) return true;
      const likes=Array.from(where.matchAll(new RegExp("UPPER\\("+k+"\\) LIKE UPPER\\('([^']+)'\\)","g")));
      return likes.some(([,p])=>new RegExp('^'+p.toUpperCase().replaceAll('%','.*')+'$').test(literal));
    }));
    if (u.searchParams.get('returnIdsOnly')==='true') return response({objectIdFieldName:'OBJECTID',objectIds:matched});
    return response(wrapped(matched));
  }));
});
afterEach(() => vi.unstubAllGlobals());
async function web(query, type='number') {
  const { runClaimsSearch } = await import('../api/_lib/claims-internal.js');
  return runClaimsSearch({jurisdiction:'on',query,type});
}
const ids = (fc) => fc.features.map((f) => f.properties.TENURE_NUMBER_ID);
describe('Ontario exact number before aliases or partial results', () => {
  it('one canonical result beats earlier prefix and a secondary exact identifier collision', async () => {
    const result = await web('101511');
    expect(ids(result)).toEqual(['101511']);
    expect(queries).toEqual(["UPPER(TENURE_NUMBER_ID) = '101511'"]);
    expect(result.meta.relaxedKind).toBeUndefined();
    expect(result.features[0].properties.TAG_NUMBER).toBe('101511');
  });
  it('handles # and bare company-box numbers, preserving a named alias’s canonical label', async () => {
    expect(ids(await web('#101511'))).toEqual(['101511']);
    expect(ids(await web('101511','company'))).toEqual(['101511']);
    const alias = await web('ALT-45');
    expect(ids(alias)).toEqual(['202511']);
    expect(alias.features[0].properties.TAG_NUMBER).toBe('202511');
    expect(alias.meta.relaxedKind).toBeUndefined();
  });
  it('marks deliberate partial results and leaves company and pasted-list results available', async () => {
    const partial = await web('10151');
    expect(ids(partial)).toEqual(['1015110','101511']);
    expect(partial.meta).toMatchObject({relaxedKind:'number',relaxedMatch:'prefix'});
    const list = await web('101511, 202511');
    expect(ids(list)).toContain('101511');
    expect(ids(list)).toContain('202511');
    expect(list.meta.numberList).toMatchObject({requested:2});
    expect(ids(await web('Fixture','company'))).toEqual(['1015110','101511','202511']);
  });
  it('passes only exact data through the connector resolution and limit-one projection', async () => {
    const { runClaimsSearch } = await import('../api/_lib/claims-internal.js');
    const result = await resolveMapClaims({jurisdiction:'on',search:{query:'101511',type:'number'},location:{},claim_numbers:[],neighbours:{show:false}},runClaimsSearch,'agent-fixture');
    expect(ids(result.primary)).toEqual(['101511']);
    const summaries = result.primary.features.slice(0,1).map(claimSummary);
    expect(JSON.stringify(summaries)).toContain('Fixture Intended');
    expect(JSON.stringify(summaries)).not.toContain('Fixture Prefix');
  });
});
