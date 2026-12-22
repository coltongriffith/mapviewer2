import { afterEach, beforeEach, expect, it, vi } from 'vitest';
let urls;
const res = () => ({body:null,statusCode:null,setHeader(){},status(n){this.statusCode=n;return this;},json(b){this.body=b;return this;},end(){return this;}});
beforeEach(()=>{
  vi.stubEnv('SUPABASE_URL','https://fixture.invalid');
  vi.stubEnv('SUPABASE_SERVICE_ROLE_KEY','fixture');
  urls=[];
  vi.resetModules();
  vi.stubGlobal('fetch',vi.fn(async(url)=>{
    urls.push(new URL(url));
    if (!String(url).includes('/rest/v1/qc_claims?')) throw new Error('unexpected outbound request');
    const rows = [{tag_number:'2588331',owner_name:'Holder A',status:'Active',good_to_date:'2026-11-21',source_updated_at:'2026-12-22',geometry:null},
    {tag_number:'2588331',owner_name:'Holder B',status:'Active',good_to_date:'2026-11-21',source_updated_at:'2026-12-21',geometry:null},
    {tag_number:'2588332',owner_name:'Holder A',status:'Active',good_to_date:'2026-11-21',source_updated_at:'2026-12-22',geometry:null}];
    return {ok:true,headers:new Map([['content-type','application/json']]),json:async()=>rows,text:async()=>JSON.stringify(rows)};
  }));
});
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs()});
it('requests and orders QC retrieval date, preserves uniform known date and drops ambiguity on co-owner merge',async()=>{
  const {default:handler}=await import('../api/claims.js');
  const q={q:'Holder A',province:'qc',type:'company'}, r=res();
  await handler({method:'GET',query:q,url:'/api/claims?'+new URLSearchParams(q),headers:{'x-forwarded-for':'10.88.0.1'}},r);
  expect(r.statusCode).toBe(200);
  expect(urls[0].searchParams.get('select')).toContain('source_updated_at');
  expect(urls[0].searchParams.get('order')).toContain('source_updated_at');
  const [a,b]=r.body.features;
  expect(a.properties.SOURCE_ARCHIVE_RETRIEVED).toBeUndefined();
  expect(a.properties.STATUS).toBe('Active');
  expect(b.properties.SOURCE_ARCHIVE_RETRIEVED).toBe('2026-12-22');
});
