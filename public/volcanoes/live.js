// Written by scripts/viral/volcanoes/build.mjs (LIVE_JS).
(()=>{const L=document.querySelector('.live-layer'),p=JSON.parse(L.dataset.proj),note=document.querySelector('.live-note');
const ne=(lo,la)=>{const l=lo*Math.PI/180,f=la*Math.PI/180,f2=f*f,f4=f2*f2;return[p.tx+p.k*l*(0.8707-0.131979*f2+f4*(-0.013791+f4*(0.003971*f2-0.001529*f4))),p.ty-p.k*f*(1.007226+f2*(0.015085+f4*(-0.044475+0.028874*f2-0.005916*f4)))]};
const esc=(t)=>String(t).replace(/[&<>"]/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const day=(d)=>new Date(d+'T00:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
window.wmLive=fetch('live.json').then((r)=>r.ok?r.json():null).then((d)=>(d&&!d.stale&&d.volcanoes&&d.volcanoes.length&&Date.now()-Date.parse(d.fetched)<45*864e5?d:null)).catch(()=>null);
window.wmLive.then((d)=>{if(!d)return;
L.innerHTML=d.volcanoes.map((v)=>{const[x,y]=ne(v.lo,v.la);return y>p.yMax?'':'<span class="live-pin" style="left:'+(x/p.w*100).toFixed(2)+'%;top:'+(y/p.h*100).toFixed(2)+'%" title="'+esc(v.n)+': continuing eruption"><i></i><i></i><i></i></span>'}).join('');
note.innerHTML='<i></i><b>Continuing eruptions reported by Smithsonian GVP: '+d.volcanoes.length+'</b> · as of '+day(d.through)+' · can be intermittent';note.hidden=false;
const fly=document.querySelector('[data-fly]');if(fly){fly.dataset.fly='live';fly.textContent='Take me to a continuing eruption';}});})();
