import { test, expect } from '@playwright/test';
import { createInitialProjectState } from '../shared/projectState.js';
const id='99ab8898-8888-4000-8000-888888888888';
const previous='Saved A', edited='Unsaved B';
const make=title=>({...createInitialProjectState(),layout:{...createInitialProjectState().layout,title}});
for(const full of [false,true]) test('restored draft survives unrelated direct link, quota '+full, async({page})=>{
 await page.route('**/*',r=>new URL(r.request().url()).hostname==='127.0.0.1'?r.continue():r.abort());
 let claims=0;
 await page.route('**/api/claims?*',r=>{claims++;return r.fulfill({json:{type:'FeatureCollection',features:[]}})});
 await page.addInitScript(({A,B,id,full})=>{
  localStorage.setItem('mapviewer.projects.v1',JSON.stringify([{id,name:'Saved A',payload:A}]));
  localStorage.setItem('mapviewer.draft.v1',JSON.stringify({schemaVersion:1,projectId:id,payload:B,projectName:'Saved A'}));
  if(full){const f=Storage.prototype.setItem;Storage.prototype.setItem=function(k,v){if(k==='mapviewer.projects.v1')throw new DOMException('test quota','QuotaExceededError');return f.call(this,k,v)}}
 },{A:make(previous),B:make(edited),id,full});
 await page.goto('/?intent=claims&region=ontario&mode=number&q=101511');
 await page.waitForFunction(()=>!!window.EMAP);
 if(full){
   await expect(page.getByText(/Could not preserve your current map/)).toBeVisible({timeout:4000});
   expect(await page.evaluate(()=>window.EMAP.getState().title.title)).toBe(edited);
   expect(claims).toBe(0);
 }else{
   const records=await page.evaluate(()=>window.EMAP.listProjects());
   const recovery=records.find(r=>r.name.includes('recovered'));
   expect(recovery?.id).toBeTruthy();
   await page.evaluate(recoveryId=>window.EMAP.openProject(recoveryId,{discard:true}),recovery.id);
   await expect.poll(()=>page.evaluate(()=>window.EMAP.getState().title.title)).toBe(edited);
   expect(records.some(r=>r.name==='Saved A')).toBe(true);
 }
});
