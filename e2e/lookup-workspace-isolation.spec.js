import { test, expect } from '@playwright/test';
const shape=(lng,lat)=>({type:'Polygon',coordinates:[[[lng,lat],[lng+.015,lat],[lng+.015,lat+.014],[lng,lat+.014],[lng,lat]]]});
const us={type:'Feature',properties:{CSE_NR:'NV105216280',CLAIM_NUMBER:'NV105216280',CLAIM_NAME:'WR 195',STATUS:'Active',DISPOSITION:'Active'},geometry:shape(-117.22,39.0)};
const useUS=process.env.E2E_P0_US_CLAIMS==='1';
const firstRegion=useUS?'Nevada':'Ontario';
const firstTitle=`${firstRegion} previous figure`;
const firstNumber=useUS?'NV105216280':'101511';
const firstFeature=useUS?us:{type:'Feature',properties:{TENURE_NUMBER_ID:'101511',TAG_NUMBER:'101511',OWNER_NAME:'Fixture Ontario Holder'},geometry:shape(-82,48)};
const bc={type:'Feature',properties:{TENURE_NUMBER_ID:1000001,OWNER_NAME:'Fixture BC Holder',TITLE_TYPE_DESCRIPTION:'Mineral Claim',GOOD_TO_DATE:'2028-06-10'},geometry:shape(-130.49,56.65)};
const at=(id,lng,lat)=>({...bc,properties:{...bc.properties,TENURE_NUMBER_ID:id},geometry:shape(lng,lat)});
const middle=at(1000002,-130.49,56.785), corner=at(1000003,-130.11,56.85);
const reply=(features,meta={})=>({type:'FeatureCollection',features,meta});
async function fixtures(page){
 const calls=[];
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.route('**/api/track',r=>r.fulfill({status:204}));
 await page.route('**/api/claims?*',r=>{const p=new URL(r.request().url()).searchParams;calls.push(Object.fromEntries(p));return r.fulfill({json:reply([firstFeature],useUS?{provider:'blm-mlrs',scopingMethod:'geo_state',returned:1}:{returned:1})})});
 await page.route('**/api/bc-claims?*',r=>{calls.push(Object.fromEntries(new URL(r.request().url()).searchParams));return r.fulfill({json:reply([bc,middle,corner])})});
 return calls;
}
async function openPrevious(page){
 await page.goto(`/?intent=claims&region=${firstRegion.toLowerCase()}&mode=number&q=${firstNumber}`);
 await expect(page.getByText(useUS?/WR 195/:/Fixture Ontario Holder/).first()).toBeVisible();
 await page.getByRole('button',{name:/Add .* to map/}).first().click();
 await page.waitForFunction(()=>Boolean(window.EMAP?.ready));
 await page.evaluate(()=>window.EMAP.ready());
 await expect.poll(()=>page.evaluate(()=>window.EMAP.getState().layers.length)).toBe(1);
 await page.evaluate(title=>window.EMAP.setTitle({title}),firstTitle);
 await expect.poll(()=>page.evaluate(()=>window.EMAP.getState().inset.region)).toBe(firstRegion);
}
for(const width of [1440,390]){
 test('independent home coordinate search isolates previous unsaved export '+width,async({page})=>{
  test.setTimeout(95000);
  await page.setViewportSize({width,height:900});
  const calls=await fixtures(page);
  await openPrevious(page);
  const before=await page.evaluate(async()=>({file:(await window.EMAP.exportPNG({pixelRatio:1})).data?.slice?.(0,22),state:window.EMAP.getState()}));
  expect(before.state.title.title).toBe(firstTitle);
  await page.getByRole('button',{name:'Exploration Maps — back to the home page'}).click();
  await page.getByRole('searchbox',{name:'Search mineral claims'}).fill('56.656111,-130.493333');
  await page.getByRole('button',{name:'Map it',exact:true}).click();
  await page.getByRole('button',{name:'Show claims within 25 km'}).click();
  await expect.poll(()=>page.evaluate(()=>window.EMAP?.getProject()?.areaClaims?.features?.length??0)).toBe(2);
  const observed=await page.evaluate(()=>({state:window.EMAP.getState(),project:window.EMAP.getProject(),projects:window.EMAP.listProjects()}));
  expect(calls.some(x=>x.bbox&&Math.abs((Number(x.bbox.split(',')[0])+Number(x.bbox.split(',')[2]))/2+130.493333)<.01)).toBe(true);
  expect(observed.project.areaClaims.features.map(x=>x.properties.TENURE_NUMBER_ID)).toEqual([1000001,1000002]);
  expect(observed.state.layers.length).toBe(0);
  expect(observed.state.title.title).toBe('British Columbia Nearby Claims');
  expect(observed.state.inset.region).toBe('British Columbia');
  expect(observed.state.export.filename).toBe('British Columbia Nearby Claims');
  expect(observed.state.legend.items).toEqual(expect.arrayContaining([expect.objectContaining({label:'Fixture BC Holder'})]));
  expect(observed.project.areaClaims.provenance.dataSource).toBe('British Columbia — Mineral Titles Online');
  const recovery=observed.projects.find(x=>x.name.includes(firstTitle)&&x.name.includes('recovered'));
  expect(recovery?.id).toBeTruthy();
  const download=page.waitForEvent('download');
  const after=await page.evaluate(async()=>{const r=await window.EMAP.exportPNG({pixelRatio:1,download:true});return r.data.slice(0,22)});
  expect(after).toBe('data:image/png;base64,');
  expect((await download).suggestedFilename()).toBe('British Columbia Nearby Claims.png');
  await page.evaluate(id=>window.EMAP.openProject(id,{discard:true}),recovery.id);
  const restored=await page.evaluate(()=>window.EMAP.getState());
  expect(restored.title.title).toBe(firstTitle);
  expect(restored.inset.region).toBe(firstRegion);
  expect(restored.layers).toHaveLength(1);
 });
}
test('failed recovery storage retains existing figure without starting a new query',async({page})=>{
 const calls=await fixtures(page);await openPrevious(page);
 await page.evaluate(()=>{const old=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='mapviewer.projects.v1')throw new DOMException('fixture storage full','QuotaExceededError');return old.call(this,k,v)}});
 await page.getByRole('button',{name:'Exploration Maps — back to the home page'}).click();
 await page.getByRole('searchbox',{name:'Search mineral claims'}).fill('56.656111,-130.493333');
 await page.getByRole('button',{name:'Map it',exact:true}).click();
 await expect(page.getByText(/Could not preserve your current map/)).toBeVisible();
 expect(await page.evaluate(()=>window.EMAP.getState().title.title)).toBe(firstTitle);
 expect(calls.some(x=>x.bbox)).toBe(false);
});

test('changing 25 km to 10 km filters geometry and refreshes figure metadata', async({page})=>{
 await fixtures(page);
 await page.goto('/');
 await page.getByRole('searchbox',{name:'Search mineral claims'}).fill('56.656111,-130.493333');
 await page.getByRole('button',{name:'Map it',exact:true}).click();
 await page.getByRole('button',{name:'Show claims within 25 km'}).click();
 await expect.poll(()=>page.evaluate(()=>window.EMAP?.getProject()?.areaClaims?.features?.length)).toBe(2);
 await page.getByLabel('Search Radius').selectOption('10');
 await page.getByRole('button',{name:'Load Claims',exact:true}).click();
 await expect.poll(()=>page.evaluate(()=>window.EMAP?.getProject()?.areaClaims?.features?.map(f=>f.properties.TENURE_NUMBER_ID))).toEqual([1000001]);
 const project=await page.evaluate(()=>window.EMAP.getProject());
 expect(project.layout.title).toBe('British Columbia Nearby Claims');
 expect(project.layout.subtitle).toBe('10 km from search point');
 expect(project.areaClaims.message).toContain('within 10 km of the pin');
});
test('Ontario exact canonical number and provenance in claims UI',async({page})=>{
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 await page.route('**/api/claims?*',route=>{
  const params=new URL(route.request().url()).searchParams;
  expect(params.get('province')).toBe('on');
  expect(params.get('q')).toBe('101511');
  return route.fulfill({json:reply([{...bc,geometry:shape(-83,48),properties:{...bc.properties,OWNER_NAME:'Fixture Exact Holder',TAG_NUMBER:'101511',TENURE_NUMBER_ID:'101511'}}])});
 });
 await page.goto('/?intent=claims&region=ontario&mode=number&q=101511');
 const results=page.locator('.claims-result-row');
 await expect(results).toHaveCount(1);
 await expect(results).toContainText('101511');
 await expect(results).toContainText('Fixture Exact Holder');
});
