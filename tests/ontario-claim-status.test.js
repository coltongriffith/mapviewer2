import {afterEach, describe, expect, it, vi} from 'vitest';
import {claimSummary} from '../shared/claimData.js';
afterEach(()=>vi.unstubAllGlobals());
async function run(province, props) {
  vi.resetModules();
  vi.stubGlobal('fetch',vi.fn(async url=>{
    const u=new URL(url), path=u.pathname;
    const fields=[{name:'OBJECTID',type:'esriFieldTypeOID'},{name:'TENURE_NUMBER_ID',type:'esriFieldTypeString'},{name:'TENURE_STATUS_DESC',type:'esriFieldTypeString'}];
    const response=path.endsWith('/MapServer')?{layers:[{id:1,name:'Mining Claim'}]}:
      /MapServer\/\d+$/.test(path)?{fields,name:'Mining Claim',objectIdField:'OBJECTID',maxRecordCount:1000,advancedQueryCapabilities:{supportsPagination:true}}:
      u.searchParams.get('returnIdsOnly')==='true'?{objectIdFieldName:'OBJECTID',objectIds:[1]}:
      {type:'FeatureCollection',features:[{type:'Feature',id:1,properties:{OBJECTID:1,TENURE_NUMBER_ID:'101511',...props},geometry:{type:'Point',coordinates:[-93.6,51.1]}}]};
    return new Response(JSON.stringify(response),{headers:{'content-type':'application/json'}});
  }));
  const {runClaimsSearch}=await import('../api/_lib/claims-internal.js');
  const result=await runClaimsSearch({jurisdiction:province,query:'101511',type:'number',clientIp:'status-fixture'});
  expect(result.features).toHaveLength(1);
  return result.features[0];
}
describe('Ontario registry descriptive status',()=>{
  it('preserves the explicit MLAS description in raw and normalised output and connector summary',async()=>{
    const f=await run('on',{TENURE_STATUS_DESC:'Active',TENURE_STATUS_CODE:'A'});
    expect(f.properties).toMatchObject({TENURE_STATUS_DESC:'Active',TENURE_STATUS_CODE:'A',STATUS:'Active'});
    expect(claimSummary(f).status).toBe('Active');
  });
  it('never infers status from the code when MLAS description is blank or absent',async()=>{
    expect(claimSummary(await run('on',{TENURE_STATUS_CODE:'A',TENURE_STATUS_DESC:'  '})).status).toBeNull();
  });
  it('does not add this Ontario mapping to another province',async()=>{
    expect(claimSummary(await run('mb',{TENURE_STATUS_DESC:'Active'})).status).toBeNull();
  });
});
