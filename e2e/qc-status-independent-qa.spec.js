import { test, expect } from '@playwright/test';
import { createInitialProjectState } from '../shared/projectState.js';
const tags = ['2588331', '2588332'];
const square = (x,y) => ({type:'Polygon',coordinates:[[[x,y],[x+.01,y],[x+.01,y+.01],[x,y+.01],[x,y]]]});
const features = (dates=['2026-12-22','2026-12-22'], province='qc') => tags.map((tag,i)=>({
  type:'Feature',
  geometry:square(province==='qc'?-74.4+i*.011:-123.4+i*.011,province==='qc'?49.9:54.9),
  properties:{ TAG_NUMBER:tag,TENURE_NUMBER_ID:tag,OWNER_NAME:'Example Holder inc.',STATUS:'Active',GOOD_TO_DATE:'2026-11-21',AREA_IN_HECTARES:48.2,TITLE_TYPE_DESCRIPTION:'CDC',...(dates[i]?{SOURCE_ARCHIVE_RETRIEVED:dates[i]}:{}) }
}));
async function fixture(page, f) {
  await page.route('**/*', (route) => {
    const u = new URL(route.request().url());
    if (u.hostname !== '127.0.0.1') return route.abort();
    if (u.pathname === '/api/claims') return route.fulfill({json:{type:'FeatureCollection',features:f,meta:{}}});
    if (u.pathname.startsWith('/api/')) return route.fulfill({status:204});
    return route.continue();
  });
  await page.addInitScript((blank) => {
    localStorage.setItem('mapviewer.draft.v1',JSON.stringify({schemaVersion:1,payload:blank,projectId:null,projectName:'QC QA'}));
  }, {...createInitialProjectState(),layout:{...createInitialProjectState().layout,title:'QC QA',basemap:'blank',insetEnabled:false}});
}
for(const width of [1440,390]) {
  test('QC company group and details, '+width,async({page})=>{
    await page.setViewportSize({width,height:900});
    await fixture(page,features());
    await page.goto('/?intent=claims&region=quebec&mode=company&q=Example%20Holder');
    const d=page.getByRole('dialog');
    await expect(d.locator('.claims-group-meta')).toContainText('2 with past dates or conflicting archive rows; verify status in GESTIM');
    await expect(d.locator('.claims-group-meta')).not.toContainText('expired');
    await expect(d).toContainText('Weekly archive fetched 2026-12-22 (not a live status check)');
    await d.getByTitle('Expand claims').click();
    await expect(d.locator('.claims-subrow')).toHaveCount(2);
    for (const row of await d.locator('.claims-subrow').all()){
      await expect(row).toContainText('archive status: Active');
      await expect(row).toContainText('recorded expiry date: 2026-11-21 (verify current status)');
    }
    await expect(d.getByRole('link',{name:'current GESTIM record'})).toHaveAttribute('href','https://gestim.mines.gouv.qc.ca/');
    await expect(d).toContainText('a recorded date alone does not establish present status');
    await expect(d.getByRole('link',{name:'GESTIM data agreement'})).toBeVisible();
  });
}
for (const dates of [['2026-12-22','2026-12-21'],[undefined,'2026-12-22']]) {
  test('QC number search caveats and unknown/mixed dates '+dates,async({page})=>{
    await fixture(page,features(dates));
    await page.goto('/?intent=claims&region=quebec&mode=number&q=2588331+2588332');
    const d=page.getByRole('dialog');
    await expect(d.locator('.claims-result-row')).toHaveCount(2);
    for(const row of await d.locator('.claims-result-row').all()) {
      await expect(row).toContainText('archive status: Active');
      await expect(row).toContainText('recorded expiry date: 2026-11-21 (verify current status)');
      await expect(row).not.toContainText('expired');
    }
    await expect(d).toContainText('Weekly archive (retrieval date unavailable or mixed; not a live status check)');
  });
}
test('QC imported layer and PNG preserve archival qualification',async({page})=>{
  await fixture(page,features());
  await page.goto('/?intent=claims&region=quebec&mode=company&q=Example%20Holder');
  await page.getByRole('button',{name:'Add all 2 claims to map'}).click();
  await page.waitForFunction(()=>window.EMAP);
  await page.evaluate(()=>window.EMAP.ready());
  const source=await page.evaluate(()=>window.EMAP.getProject().layers.find(l=>l.provenance?.province==='qc')?.provenance?.dataSource);
  expect(source).toContain('Weekly archive fetched 2026-12-22 (not a live status check)');
  await page.evaluate(()=>{
    window.__qcLines=[];
    const base=CanvasRenderingContext2D.prototype.fillText;
    CanvasRenderingContext2D.prototype.fillText=function(t,x,...args){const w=this.measureText(String(t)).width;window.__qcLines.push({text:String(t),x,w,canvasWidth:this.canvas.width});return base.call(this,t,x,...args)};
  });
  const png=await page.evaluate(async()=> (await window.EMAP.exportPNG({as:'dataUrl',band:true,draft:false,pixelRatio:1})).data);
  expect(Buffer.from(png.split(',')[1],'base64').subarray(0,8).toString('hex')).toBe('89504e470d0a1a0a');
  const lines=await page.evaluate(()=>window.__qcLines.filter(l=>l.text.includes('Weekly archive fetched 2026-12-22')));
  expect(lines.length).toBeGreaterThan(0);
  for(const line of lines) expect(line.x+line.w).toBeLessThanOrEqual(line.canvasWidth);
});
test('BC group expiry presentation unchanged',async({page})=>{
  await fixture(page,features([], 'bc'));
  await page.goto('/?intent=claims&region=bc&mode=company&q=Example%20Holder');
  const d=page.getByRole('dialog');
  await expect(d.locator('.claims-group-meta')).toContainText('2 expired');
  await expect(d).not.toContainText('Weekly archive');
  await expect(d).not.toContainText('verify status in GESTIM');
});

test('conflicting co-owner observations stay visibly qualified',async({page})=>{
  const f=features([undefined,'2026-12-22']);
  delete f[0].properties.STATUS;
  delete f[0].properties.GOOD_TO_DATE;
  f[0].properties.QC_ARCHIVE_STATUSES=['Active','Inactive'];
  f[0].properties.QC_RECORDED_DATES=['2026-11-21',null];
  await fixture(page,f);
  await page.goto('/?intent=claims&region=quebec&mode=company&q=Example%20Holder');
  const d=page.getByRole('dialog');
  await expect(d.locator('.claims-group-meta')).toContainText('2 with past dates or conflicting archive rows; verify status in GESTIM');
  await expect(d.locator('.claims-group-meta')).not.toContainText('expired');
  await d.getByTitle('Expand claims').click();
  await expect(d.locator('.claims-subrow').first()).toContainText('archive status: Active / Inactive (conflicting archive rows; verify current status)');
  await expect(d.locator('.claims-subrow').first()).toContainText('recorded expiry dates: 2026-11-21 / unavailable (conflicting archive rows; verify current status)');
  await expect(d).toContainText('retrieval date unavailable or mixed');
});
