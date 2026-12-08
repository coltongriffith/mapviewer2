// The /3d landing, loaded by landing.js only when public/3d/mode.js chose it (html.em3d-landing). Starts the 3D scene after the headline
// has painted, drives the chapter rail and intercept callouts, and on "Create your 3D map" reveals the editor that
// loaded underneath, remembering the visitor so the editor opens straight away next time.
// Loaded on first use, as the editor does, so the page's first JS does not grow.
const track = (...args) => import('./track.js').then((m) => m.track(...args)).catch(() => false);

const html = document.documentElement;
const $ = (id) => document.getElementById(id);
const KEY = 'em3d.landing.v1';
let scene = null;

function close(action) {
  track('three_d_landing', { action });
  try { localStorage.setItem(KEY, '1'); } catch { /* the landing shows again next time */ }
  html.classList.remove('em3d-landing');
  scene?.dispose(); scene = null;
  $('em-landing')?.remove();
  if (location.hash === '#start') history.replaceState(null, '', location.pathname + location.search.replace(/[?&]landing=1/, '').replace(/^&/, '?'));
  window.dispatchEvent(new Event('resize'));
  document.querySelector('.drop button, .drop input, .pane button')?.focus({ preventScroll: true });
}

async function startScene() {
  const canvas = $('eml-canvas'), reduce = matchMedia('(prefers-reduced-motion: reduce)').matches;
  let mod;
  try { mod = await import('./landing-scene.js'); } catch { return; } // the poster stays
  // Real terrain when it arrives within a few seconds; otherwise the stylised surface (the poster shows meanwhile).
  await Promise.race([mod.loadTerrain().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
  if (!html.classList.contains('em3d-landing')) return;
  const callouts = $('eml-callouts'), lead = $('eml-lead'), chs = [...document.querySelectorAll('.eml-ch')], pp = $('eml-pp');
  const bounds = [...mod.CHAPTERS, mod.HERO.loop], [c0, c1] = mod.HERO.callouts;
  let coEls = [];
  const onFrame = ({ t, chapter, project, size }) => {
    chs.forEach((b, i) => { b.setAttribute('aria-current', String(i === chapter)); b.querySelector('i').style.width = (i < chapter ? 100 : i > chapter ? 0 : 100 * (t - bounds[i]) / (bounds[i + 1] - bounds[i])) + '%'; });
    const show = t > c0 && t < c1 && callouts.offsetParent !== null;
    let svg = '';
    const cr = canvas.getBoundingClientRect();
    coEls.forEach((el, i) => {
      const on = show && t > c0 + i * 0.8; el.classList.toggle('on', on);
      if (!on) return;
      const v = project(scene.anchors[i]), ax = (v.x + 1) / 2 * size[0], ay = (1 - v.y) / 2 * size[1], r = el.getBoundingClientRect();
      const bx = r.right - cr.left, by = r.top - cr.top + r.height / 2;
      svg += `<path d="M${bx.toFixed(1)} ${by.toFixed(1)}H${(bx + 28).toFixed(1)}L${ax.toFixed(1)} ${ay.toFixed(1)}" fill="none" stroke="#f4f1ea" stroke-opacity=".7" stroke-width="1.2"/><circle cx="${ax.toFixed(1)}" cy="${ay.toFixed(1)}" r="4.5" fill="#070d0f" stroke="#f4f1ea" stroke-width="1.6"/>`;
    });
    lead.innerHTML = svg;
  };
  try { scene = mod.createLandingScene(canvas, { mode: 'hero', reduce, onFrame }); } catch { return; } // no WebGL: the poster stays
  // Callout text is computed from the fictional sample, so it is set with textContent.
  coEls = scene.picks.map((p) => {
    const el = document.createElement('div'); el.className = 'eml-co';
    const b = document.createElement('b'); b.textContent = p.text;
    const s = document.createElement('small'), a = document.createElement('span'), f = document.createElement('span'); a.textContent = p.id; f.textContent = p.from;
    s.append(a, f); el.append(b, s); callouts.append(el); return el;
  });
  // Fade in on the tour's first frame, which the poster underneath shows too, and start the tour only once the
  // scene is fully visible: starting it during the fade made the picture double and then jump.
  let pausedByUser = false;
  if (!reduce) { scene.setPlaying(false); scene.seek(0); }
  canvas.classList.add('on');
  setTimeout(() => {
    $('em-landing')?.classList.add('live');
    if (!reduce && scene && !pausedByUser) { scene.setPlaying(true); label(); }
  }, reduce ? 0 : 850);
  const hint = $('eml-hint'); hint.hidden = false; setTimeout(() => { hint.style.opacity = 0; }, 6000);
  let dragged = false;
  scene.onDrag(() => { hint.style.opacity = 0; if (!dragged) { dragged = true; track('three_d_landing', { action: 'drag' }); } });
  const label = () => { pp.textContent = scene.playing ? 'Pause' : 'Play'; pp.setAttribute('aria-pressed', String(!scene.playing)); };
  pp.onclick = () => { pausedByUser = scene.playing; scene.setPlaying(!scene.playing); label(); };
  // Idle guard: after 3 minutes with no input the tour pauses (it stops drawing), and any input resumes it.
  // A tab left open on the landing otherwise renders forever, which weak GPUs can run out of memory on.
  let idleT = 0, idlePaused = false;
  const wake = () => {
    clearTimeout(idleT);
    if (idlePaused && !pausedByUser) { idlePaused = false; scene.setPlaying(true); label(); }
    idleT = setTimeout(() => { if (scene.playing) { idlePaused = true; scene.setPlaying(false); label(); } }, 180000);
  };
  for (const ev of ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart']) window.addEventListener(ev, wake, { passive: true });
  wake();
  chs.forEach((b, i) => { b.onclick = () => { scene.seek(mod.CHAPTERS[i] + 0.01); track('three_d_landing', { action: 'chapter', chapter: i }); }; });
  label();
}

function init() {
  track('three_d_landing', { action: 'viewed' }, 'tab');
  for (const a of document.querySelectorAll('[data-landing-start]')) a.addEventListener('click', (e) => { e.preventDefault(); close(a.dataset.landingStart); });
  // The card clip plays only while on screen, and not for reduced motion.
  const video = document.querySelector('.eml-media video');
  if (video && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
    new IntersectionObserver(([e]) => { if (e.isIntersecting) video.play().catch(() => {}); else video.pause(); }, { root: $('em-landing'), threshold: 0.3 }).observe(video);
  }
  const go = () => startScene();
  if ('requestIdleCallback' in window) requestIdleCallback(go, { timeout: 1200 }); else setTimeout(go, 200);
}

init();
