import template from './tour-template.html?raw';
import three from '../../../node_modules/three/build/three.min.js?raw';
import {packageFromModel} from './packageFromModel';
import { exportTourHtml, downloadTour } from './export';
import { tourSetup, unitOf } from './studioInput';
import { cleanName } from './build';
import {mountTourSharing} from './sharingUI';
import './studio.css';
export {modelSnapshot} from './modelSnapshot';

export function makeTour(snapshot, options = {}) {
  const pkg = packageFromModel(snapshot,options);
  return { html: exportTourHtml(pkg, template, three), package: pkg };
}

export function openTour(getSnapshot) {
  document.getElementById('tour3d-dialog')?.close();
  const dialog = document.createElement('dialog');
  dialog.id = 'tour3d-dialog'; dialog.className = 'acct-dialog tour3d-dialog';
  dialog.setAttribute('aria-labelledby','tour3d-title');
  // All values from the project are assigned through DOM properties below.
  dialog.innerHTML = '<h2 id="tour3d-title">3D Tour</h2><p class="tour3d-notice" role="alert" hidden></p><button class="btn tour3d-data" type="button" hidden>Go to Data to finish setup</button><div class="tour3d-grid"><form><label>Title<input name="title" maxlength="160" required></label><fieldset><legend>Show in the tour</legend><label><span><input name="areas" type="checkbox" checked> Dotted outline around drilled areas</span></label><label><span><input name="envelopes" type="checkbox"> Include model envelopes below the surface</span></label><p class="tour3d-envelope-note muted"></p><button class="btn tour3d-layout" type="button">Add or edit envelopes in Layout</button><label><span><input name="drillReveal" type="checkbox" checked> Drill the holes down during the tour</span></label><label><span><input name="resultTags" type="checkbox" checked> Tag the best results below the surface</span></label></fieldset><fieldset class="tour3d-labels"><legend>Labels</legend><p class="muted">Edit the text shown in the tour. Clear a box to hide that label.</p><label>Over the drilling<input name="mainLabel" maxlength="100"></label><div class="tour3d-envlabels"></div><div class="tour3d-holelabels"></div><button class="btn tour3d-addlabel" type="button">+ Label a hole</button><label>Claims in the legend<input name="legend" maxlength="120"></label><label>Drill traces in the legend<input name="holesName" maxlength="120" placeholder="Drill traces"></label><label>Grade in the legend<input name="gradeName" maxlength="120"></label></fieldset><fieldset><legend>Grade colours</legend><label>Grade field<select name="field"></select></label><label>Grade unit<input name="unit" maxlength="20"></label><label>Grade bins (comma separated)<input name="bins" required></label></fieldset><details><summary>More options</summary><label>Target<select name="target"></select></label><label>Look<select name="theme"><option value="light">Light</option><option value="night">Night</option></select></label><label><span><input name="footprint" type="checkbox"> Include generalized footprint</span></label><p class="muted">The footprint is an illustrative outline of selected intercepts, not a geological boundary or resource estimate.</p><label>Footprint threshold<input name="threshold" type="number" step="any"></label></details><p class="muted">Includes all loaded project claims and holes, including items hidden in the figure. The preview updates as you edit.</p><button class="btn" type="submit">Update preview</button><p class="muted">Terrain and imagery load online. If unavailable, the tour shows an approximate surface. Downloads include the viewer and project data; they still need a connection for terrain and imagery.</p></form><div><p class="tour3d-placeholder">Your tour will appear here after the required project setup is complete.</p><iframe hidden title="3D Tour preview" sandbox="allow-scripts"></iframe><p class="tour3d-status" role="status"></p><ul class="tour3d-warnings"></ul><button class="btn primary tour3d-download" type="button" disabled>Download tour (HTML)</button><button class="btn tour3d-close" type="button">Close</button></div></div>';
  const form = dialog.querySelector('form'), el = name => form.elements.namedItem(name);
  const status = dialog.querySelector('[role=status]'), frame = dialog.querySelector('iframe');
  const download = dialog.querySelector('.tour3d-download');
  const notice=dialog.querySelector('[role=alert]'), dataButton=dialog.querySelector('.tour3d-data'), placeholder=dialog.querySelector('.tour3d-placeholder');
  dataButton.onclick=()=>{dialog.close();window.EM3D?.showStep('data');};
  let result = null, sourceSignature = null, holeIds = [];
  const envBox=dialog.querySelector('.tour3d-envlabels'),holeBox=dialog.querySelector('.tour3d-holelabels');
  // One editable row per hole label: pick the hole, type the text, remove it with ×.
  const addHoleLabel=(id='',text='')=>{const row=document.createElement('div');row.className='tour3d-holelabel';const sel=document.createElement('select');sel.setAttribute('aria-label','Hole');for(const h of holeIds)sel.add(new Option(h,h));if(id)sel.value=id;const inp=document.createElement('input');inp.maxLength=100;inp.placeholder='Label text';inp.setAttribute('aria-label','Label for hole');inp.value=text;const x=document.createElement('button');x.type='button';x.className='btn';x.textContent='×';x.title='Remove this label';x.setAttribute('aria-label','Remove this label');x.onclick=()=>{row.remove();schedule();};row.append(sel,inp,x);holeBox.append(row);return inp;};
  const shareHost=document.createElement('section');shareHost.className='tour3d-sharing';download.after(shareHost);
  const sharing=mountTourSharing(shareHost,{getPackage:()=>{try{return result&&getSnapshot().signature===sourceSignature?result.package:null;}catch{return null;}}});
  const fail = error => { notice.textContent=error.message || 'The tour could not be built.';notice.hidden=false;dataButton.hidden=false;frame.hidden=true;placeholder.hidden=false;status.textContent='Preview not created yet.';result=null;download.disabled=true;sharing.refresh(); };
  try {
    const snapshot=getSnapshot(),input = tourSetup(snapshot);
    const count=snapshot.envelopeSources?.length||0;el('envelopes').checked=count>0;el('envelopes').disabled=!count;
    dialog.querySelector('.tour3d-envelope-note').textContent=count?count+' model shape(s) shown in your 3D model, with their colours. No new estimate is made.':'Switch on a grade envelope or load a model mesh in the 3D model first. No envelope will be invented.';
    for (const src of snapshot.envelopeSources||[]) { const l=document.createElement('label');l.textContent=cleanName(src.name)+' (envelope)';const i=document.createElement('input');i.maxLength=100;i.value=cleanName(src.name);i.dataset.env=src.name;l.append(i);envBox.append(l); }
    holeIds=(snapshot.project?.holes||[]).map(h=>h.id);dialog.querySelector('.tour3d-addlabel').hidden=!holeIds.length;
    dialog.querySelector('.tour3d-addlabel').onclick=()=>addHoleLabel(holeIds[0]).focus();
    el('title').value = input.title; el('legend').value = 'Project claims'; el('mainLabel').value = 'Drilling';
    for (const field of input.fields) el('field').add(new Option(field,field));
    if (!input.fields.length) el('field').add(new Option('No mapped grade fields',''));
    el('field').value = input.fields.includes(input.grade.field) ? input.grade.field : input.fields[0];
    el('unit').value = el('field').value===input.grade.field?input.grade.unit:unitOf(el('field').value);
    el('bins').value = el('field').value === input.grade.field ? input.grade.bins.join(', ') : '';
    el('threshold').value = input.grade.bins[1] ?? input.grade.bins[0];
    el('target').add(new Option('All drilling',''));
    for (const target of input.targets) el('target').add(new Option(target,target));
    el('gradeName').placeholder=(el('field').value+' '+el('unit').value).trim();
  } catch (e) { fail(e); }
  const update = () => {
    try {
      const snapshot = getSnapshot();
      const known=new Set((snapshot.project?.holes||[]).map(h=>h.id));
      const labels = [...holeBox.querySelectorAll('.tour3d-holelabel')].map(r=>({holeId:r.querySelector('select').value,text:r.querySelector('input').value.trim().slice(0,100)})).filter(l=>l.text&&known.has(l.holeId));
      const envelopeLabels = Object.fromEntries([...envBox.querySelectorAll('input')].map(i=>[i.dataset.env,i.value]));
      const bins = el('bins').value.split(',').map(v=>v.trim() === '' ? NaN : Number(v));
      result = makeTour(snapshot,{ title: el('title').value.trim(), grade: {field:el('field').value,unit:el('unit').value.trim(),bins},
        includeEnvelopes:el('envelopes').checked,mainTarget: el('target').value, claimsLegend: el('legend').value.trim(), labels, envelopeLabels, mainLabel: el('mainLabel').value,
        legendNames: { holes: el('holesName').value, grade: el('gradeName').value },
        look: { theme: el('theme').value === 'night' ? 'night' : 'light', drillReveal: el('drillReveal').checked },
        resultTags: el('resultTags').checked ? 4 : 0, areasEnabled: el('areas').checked, footprintEnabled: el('footprint').checked, footprintThreshold: el('threshold').value === '' ? undefined : Number(el('threshold').value) });
      sourceSignature = snapshot.signature;
      frame.srcdoc = result.html;frame.hidden=false;placeholder.hidden=true;notice.hidden=true;dataButton.hidden=true;
      const list = dialog.querySelector('.tour3d-warnings'); list.replaceChildren();
      for (const warning of result.package.meta.warnings) { const li = document.createElement('li'); li.textContent = warning; list.append(li); }
      status.textContent = result.package.holes.length+' holes Â· '+result.package.runs.length+' grade runs. Preview updated.';
      download.disabled = false;
      sharing.refresh();
    } catch (e) { fail(e); }
  };
  form.addEventListener('submit', e=>{e.preventDefault();update();});
  // The preview follows the form: rebuilt a moment after the last edit.
  let timer=0;
  function schedule(){result=null;download.disabled=true;sharing.refresh();status.textContent='Updating preview…';clearTimeout(timer);timer=setTimeout(update,700);}
  form.addEventListener('input', schedule);
  el('field').addEventListener('change',()=>{const setup=tourSetup(getSnapshot()),g=setup.grade,same=el('field').value===g.field;el('unit').value=setup.units[el('field').value]??(same?g.unit:unitOf(el('field').value));el('bins').value=same?g.bins.join(', '):'';el('gradeName').placeholder=(el('field').value+' '+el('unit').value).trim();});
  el('target').addEventListener('change',()=>{el('mainLabel').value=el('target').value||'Drilling';});
  download.addEventListener('click',()=>{
    if (getSnapshot().signature !== sourceSignature) { changed(); return; }
    if(result) downloadTour(result.html,(el('title').value.replace(/[^a-z0-9]+/gi,'-').replace(/^-|-$/g,'').toLowerCase()||'project')+'-3d-tour.html');
  });
  dialog.querySelector('.tour3d-layout').onclick=()=>{dialog.close();window.EM3D?.showStep('layout');};
  dialog.querySelector('.tour3d-close').onclick = ()=>dialog.close();
  const changed = ()=>{
    if (!result || getSnapshot().signature === sourceSignature) return;
    result=null;download.disabled=true;sharing.refresh();status.textContent='Project data changed. Update the preview before downloading.';
  };
  window.addEventListener('em3d:change',changed);
  dialog.addEventListener('close',()=>{clearTimeout(timer);sharing.close();window.removeEventListener('em3d:change',changed);frame.srcdoc='';dialog.remove();},{once:true});
  document.body.append(dialog);dialog.showModal();
  update();
  return dialog;
}
