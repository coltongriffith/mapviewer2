// The /3d landing scene: a looping block model of the fictional "Example Ridge" deposit (illustrative data, no
// client data). Terrain with contours and a claim grid, drill holes that drill down from their collars, an
// exploratory grade shell and three intercept callouts. Built procedurally, so it needs no network and no data
// files. Loaded by landing.js after the headline paints.
//
// mode 'hero': the 23 s landing loop (district > drilling > below surface), drag to look around.
// mode 'clip': the 6 s homepage card clip, rendered frame by frame with seek() (scripts/render-3d-landing-clip.mjs).
import * as THREE from 'three';

const HALF = 600, BOTTOM = -650, SEG = 140, D = Math.PI / 180;
const C = new THREE.Vector3(40, -290, -10), R = [270, 150, 190], TH = 0.5, PH = 0.22;
const BINS = [[0.5, 0xe24bd0], [0.2, 0xe2452f], [0.1, 0xf0962e], [0.05, 0xd9cf4a], [-1, 0x56656a]];

// Keyframes: [t, pitch°, distance, target y, surface alpha, shell, holes drilled 0..1, claim glow]
// The drilling starts 2.5 s in and is done by 5.5 s, so visitors see it before they read the headline.
export const HERO = { loop: 23, callouts: [7.5, 18.5], keys: [
  [0, 34, 3300, -180, 1, 0, 0, 1], [2, 30, 3000, -185, 1, 0, 0, 0.8], [2.5, 28, 2850, -195, 0.9, 0, 0.02, 0.6],
  [5.5, 18, 2350, -245, 0.42, 0.5, 1, 0.2], [7, 15, 2550, -260, 0.36, 0.8, 1, 0.15], [18, 17, 2450, -260, 0.36, 0.8, 1, 0.15],
  [21, 30, 3000, -190, 1, 0, 1, 1], [23, 34, 3300, -180, 1, 0, 0, 1]] };
// The card clip gets to the drilling fast: holes start at 0.8 s and are all down by 2.6 s.
const CLIP = { loop: 6, keys: [
  [0, 80, 3700, -130, 1, 0, 0, 1], [0.8, 52, 3100, -160, 0.7, 0, 0.02, 0.7], [2.6, 24, 2450, -240, 0.42, 0.45, 1, 0.2],
  [4.2, 16, 2300, -260, 0.36, 0.85, 1, 0.15], [6, 15, 2250, -260, 0.36, 0.85, 1, 0.15]] };
// The homepage hero, live: a 10 s seamless loop (the ground turns to glass, the holes drill down, back to the
// surface) with the camera swinging gently, the same moves as public/landing/hero-3d.mp4.
const LOOP = { loop: 10, keys: [
  [0, 30, 3050, -185, 1, 0, 0, 1], [1.4, 27, 2850, -195, 0.9, 0, 0.02, 0.8], [4, 18, 2500, -240, 0.42, 0.5, 1, 0.25],
  [7.6, 16, 2450, -255, 0.36, 0.85, 1, 0.2], [9.2, 28, 2950, -188, 1, 0, 1, 0.9], [10, 30, 3050, -185, 1, 0, 0, 1]] };
export const CHAPTERS = [0, 2.5, 6];

const ease = (x) => x * x * (3 - 2 * x);
export function pose(keys, t) {
  let i = 0; while (i < keys.length - 2 && t > keys[i + 1][0]) i++;
  const a = keys[i], b = keys[i + 1], u = ease(Math.min(1, Math.max(0, (t - a[0]) / (b[0] - a[0]))));
  return a.map((v, j) => v + (b[j] - v) * u);
}

const proc = (x, z) => 0.62 * (55 * Math.sin(x * 0.004 + 1) * Math.cos(z * 0.0032) + 32 * Math.sin(x * 0.011 + z * 0.007)
  + 12 * Math.sin(x * 0.027 - z * 0.019) + 90 * Math.exp(-(((x * 0.6 + z * 0.8 - 120) / 260) ** 2)));
// Real terrain (setTerrain, before createLandingScene): heights in scene units on an n x n grid, row 0 north, and a
// satellite image draped over them. Without it the surface above is used (no network, or the data failed to load).
let DEM = null;
export function setTerrain(t) { DEM = t; }
// The illustrative ridge (an alpine ridge near Stewart, BC: AWS Terrain Tiles heights, Esri World Imagery), in
// public/3d/. Heights are int16 quarter-units, base64, so the file stays small.
export async function loadTerrain(base = '/3d/') {
  const [dem, image] = await Promise.all([
    fetch(`${base}ridge-dem.json`).then((r) => { if (!r.ok) throw new Error('ridge heights'); return r.json(); }),
    new Promise((ok, no) => { const im = new Image(); im.onload = () => ok(im); im.onerror = no; im.src = `${base}ridge-sat.webp`; }),
  ]);
  const raw = Uint8Array.from(atob(dem.data), (c) => c.charCodeAt(0)), q = new Int16Array(raw.buffer), data = new Float32Array(q.length);
  for (let i = 0; i < q.length; i++) data[i] = q[i] / dem.q;
  setTerrain({ n: dem.n, data, image });
}
const h = (x, z) => {
  if (!DEM) return proc(x, z);
  const n = DEM.n, d = DEM.data, fx = Math.min(n - 1.001, Math.max(0, (x / HALF * 0.5 + 0.5) * (n - 1))), fz = Math.min(n - 1.001, Math.max(0, (z / HALF * 0.5 + 0.5) * (n - 1)));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j;
  return d[j * n + i] * (1 - u) * (1 - v) + d[j * n + i + 1] * u * (1 - v) + d[(j + 1) * n + i] * (1 - u) * v + d[(j + 1) * n + i + 1] * u * v;
};
const Y = new THREE.Vector3(0, 1, 0), Z = new THREE.Vector3(0, 0, 1);
function grade(p, n) {
  const v = p.clone().sub(C).applyAxisAngle(Y, -TH).applyAxisAngle(Z, -PH);
  const d2 = (v.x / R[0]) ** 2 + (v.y / R[1]) ** 2 + (v.z / R[2]) ** 2, c2 = ((v.x + 40) / 110) ** 2 + ((v.y - 10) / 60) ** 2 + (v.z / 80) ** 2;
  return Math.max(0, 0.42 * Math.exp(-1.6 * d2) + 0.55 * Math.exp(-2.2 * c2) + 0.012 + n);
}
const binColor = (g) => new THREE.Color(BINS.find((b) => g >= b[0])[1]);

// Hand-built shapes: the editor never uses Three's tube, ring, sphere or grid helper classes, and every Three class
// the build sees goes into the shared vendor-three chunk that each /3d visit loads. These keep that chunk unchanged.
function geometry(pos, idx, extra) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  if (extra) for (const [k, v, n] of extra) g.setAttribute(k, new THREE.Float32BufferAttribute(v, n));
  if (idx) g.setIndex(idx); return g;
}
// A tube of `sides` faces around a polyline; ring i sits at pts[i], so setDrawRange(0, i * sides * 6) shows the
// first i segments (the drill-down).
function tube(pts, radius, colors, sides = 6) {
  const pos = [], col = [], idx = [], up = new THREE.Vector3(0, 1, 0), a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3();
  pts.forEach((p, i) => {
    t.subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
    a.crossVectors(t, Math.abs(t.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : up).normalize(); b.crossVectors(t, a).normalize();
    for (let j = 0; j < sides; j++) {
      const q = (j / sides) * Math.PI * 2, c = Math.cos(q) * radius, s2 = Math.sin(q) * radius;
      pos.push(p.x + a.x * c + b.x * s2, p.y + a.y * c + b.y * s2, p.z + a.z * c + b.z * s2); col.push(colors[i].r, colors[i].g, colors[i].b);
    }
  });
  for (let i = 0; i < pts.length - 1; i++) for (let j = 0; j < sides; j++) {
    const k = i * sides, n = (j + 1) % sides; idx.push(k + j, k + sides + j, k + n, k + n, k + sides + j, k + sides + n);
  }
  return geometry(pos, idx, [['color', col, 3]]);
}
function ring(inner, outer, n = 28) {
  const pos = [], idx = [];
  for (let i = 0; i < n; i++) { const q = (i / n) * Math.PI * 2, c = Math.cos(q), s2 = Math.sin(q); pos.push(c * inner, 0, s2 * inner, c * outer, 0, s2 * outer); const k = i * 2, m = ((i + 1) % n) * 2; idx.push(k, k + 1, m, m, k + 1, m + 1); }
  return geometry(pos, idx);
}
function sphere(w = 96, hgt = 64) {
  const pos = [], idx = [];
  for (let y = 0; y <= hgt; y++) for (let x = 0; x <= w; x++) { const u = x / w * Math.PI * 2, v = y / hgt * Math.PI; pos.push(-Math.cos(u) * Math.sin(v), Math.cos(v), Math.sin(u) * Math.sin(v)); }
  for (let y = 0; y < hgt; y++) for (let x = 0; x < w; x++) { const a = y * (w + 1) + x, b = a + w + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  return geometry(pos, idx);
}
function grid(size, n, c1, c2) {
  const pos = [], col = [], h2 = size / 2, step = size / n, A = new THREE.Color(c1), B = new THREE.Color(c2);
  for (let i = 0; i <= n; i++) { const k = -h2 + i * step, c = i === n / 2 ? A : B; pos.push(-h2, 0, k, h2, 0, k, k, 0, -h2, k, 0, h2); for (let j = 0; j < 4; j++) col.push(c.r, c.g, c.b); }
  return geometry(pos, null, [['color', col, 3]]);
}

function buildWorld(scene) {
  let seed = 20261201; const rnd = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const disposables = [];
  const keep = (o) => { disposables.push(o); return o; };

  // terrain top: contours, claim grid, hillshade
  const tg = keep(new THREE.PlaneGeometry(HALF * 2, HALF * 2, DEM ? 255 : 180, DEM ? 255 : 180)); tg.rotateX(-Math.PI / 2);
  const tp = tg.attributes.position; for (let i = 0; i < tp.count; i++) tp.setY(i, h(tp.getX(i), tp.getZ(i))); tg.computeVertexNormals();
  const tmat = keep(new THREE.ShaderMaterial({
    transparent: true, extensions: { derivatives: true },
    uniforms: { uA: { value: 1 }, uClaim: { value: 1 }, uReal: { value: DEM ? 1 : 0 }, uMap: { value: DEM ? keep(Object.assign(new THREE.Texture(DEM.image), { needsUpdate: true, anisotropy: 8, encoding: THREE.sRGBEncoding })) : null } },
    vertexShader: 'varying vec3 vP;varying vec3 vN;varying vec2 vUv;void main(){vP=position;vN=normal;vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform float uA;uniform float uClaim;uniform float uReal;uniform sampler2D uMap;varying vec3 vP;varying vec3 vN;varying vec2 vUv;
    float gridLine(float v,float s){float d=abs(fract(v/s+.5)-.5)*s;return 1.-smoothstep(0.,fwidth(v)*1.4,d);}
    void main(){vec3 L=normalize(vec3(-.55,.75,.35));float sh=clamp(dot(normalize(vN),L),0.,1.);
    float e=clamp((vP.y+90.)/290.,0.,1.);vec3 c=mix(vec3(.07,.12,.11),vec3(.33,.34,.27),e)*(.3+.95*sh);
    float f=vP.y/10.;float cl=1.-min(abs(fract(f-.5)-.5)/fwidth(f),1.);float f5=vP.y/50.;float ci=1.-min(abs(fract(f5-.5)-.5)/fwidth(f5),1.);
    c+=vec3(.85,.72,.55)*(cl*.07+ci*.16)*(1.-uReal);
    if(uReal>.5){vec3 s=texture2D(uMap,vUv).rgb;c=s*(.62+.55*sh)*vec3(.92,.96,1.)+vec3(.85,.72,.55)*ci*.06;}
    float inR=step(abs(vP.x+30.),330.)*step(abs(vP.z-20.),330.);
    float cg=max(gridLine(vP.x+30.+330.,220.),gridLine(vP.z-20.+330.,220.))*inR;
    c=mix(c,vec3(.98,.52,.27),cg*(.85-.3*uReal)*uClaim);c+=vec3(.78,.33,.13)*inR*.05*uClaim;
    gl_FragColor=vec4(c,uA);}`,
  }));
  const terrain = new THREE.Mesh(tg, tmat); terrain.renderOrder = 5; scene.add(terrain);

  // block walls and edges
  const wallPos = [], wallCol = [], edgeTop = [], top = new THREE.Color(0x2a3a36), bot = new THREE.Color(0x0b1416);
  for (const [ax, az, bx, bz] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
    const N = 90, at = (k) => { const t = k / N, x = HALF * (ax + (bx - ax) * t), z = HALF * (az + (bz - az) * t); return [x, z, h(x, z)]; };
    for (let i = 0; i < N; i++) {
      const [x0, z0, y0] = at(i), [x1, z1, y1] = at(i + 1);
      wallPos.push(x0, y0, z0, x0, BOTTOM, z0, x1, y1, z1, x1, y1, z1, x0, BOTTOM, z0, x1, BOTTOM, z1);
      for (const c of [top, bot, top, top, bot, bot]) wallCol.push(c.r, c.g, c.b);
      edgeTop.push(new THREE.Vector3(x0, y0 + 0.5, z0));
    }
  }
  const wg = keep(new THREE.BufferGeometry()); wg.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3)); wg.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3));
  scene.add(new THREE.Mesh(wg, keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.42, side: THREE.DoubleSide, depthWrite: false }))));
  edgeTop.push(edgeTop[0].clone());
  scene.add(new THREE.Line(keep(new THREE.BufferGeometry().setFromPoints(edgeTop)), keep(new THREE.LineBasicMaterial({ color: 0xe9dcc6, transparent: true, opacity: 0.5 }))));
  const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => [a * HALF, b * HALF]), vl = [], rl = [];
  for (const [x, z] of corners) vl.push(x, h(x, z), z, x, BOTTOM, z);
  corners.forEach(([x, z], i) => { const [x2, z2] = corners[(i + 1) % 4]; vl.push(x, BOTTOM, z, x2, BOTTOM, z2); for (let y = -100; y > BOTTOM; y -= 100) rl.push(x, y, z, x2, y, z2); });
  for (const [arr, op] of [[vl, 0.22], [rl, 0.06]]) {
    const g = keep(new THREE.BufferGeometry()); g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    scene.add(new THREE.LineSegments(g, keep(new THREE.LineBasicMaterial({ color: 0xe9dcc6, transparent: true, opacity: op }))));
  }

  // floor grid and soft shadow
  const floor = new THREE.LineSegments(keep(grid(9000, 90, 0x2d4a50, 0x1a2d31)), keep(new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.35 })));
  floor.position.y = BOTTOM - 40; scene.add(floor);
  const sc = document.createElement('canvas'); sc.width = sc.height = 256; const sx = sc.getContext('2d');
  const gr = sx.createRadialGradient(128, 128, 10, 128, 128, 128); gr.addColorStop(0, 'rgba(0,0,0,.75)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); sx.fillStyle = gr; sx.fillRect(0, 0, 256, 256);
  const shadow = new THREE.Mesh(keep(new THREE.PlaneGeometry(3400, 3400)), keep(new THREE.MeshBasicMaterial({ map: keep(new THREE.CanvasTexture(sc)), transparent: true, depthWrite: false })));
  shadow.rotation.x = -Math.PI / 2; shadow.position.y = BOTTOM - 39; scene.add(shadow);

  // exploratory grade shell (fresnel glow)
  const sg = keep(sphere()), sp = sg.attributes.position;
  for (let i = 0; i < sp.count; i++) { const x = sp.getX(i), y = sp.getY(i), z = sp.getZ(i), k = 1 + 0.13 * Math.sin(3 * x + 1) * Math.sin(2.6 * y) * Math.cos(2.1 * z + 0.5) + 0.06 * Math.sin(7 * x + 4 * z); sp.setXYZ(i, x * R[0] * k, y * R[1] * k, z * R[2] * k); }
  sg.computeVertexNormals();
  const smat = keep(new THREE.ShaderMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, uniforms: { uO: { value: 0 } },
    vertexShader: 'varying vec3 vN;varying vec3 vV;void main(){vec4 mv=modelViewMatrix*vec4(position,1.);vN=normalize(normalMatrix*normal);vV=normalize(-mv.xyz);gl_Position=projectionMatrix*mv;}',
    fragmentShader: 'uniform float uO;varying vec3 vN;varying vec3 vV;void main(){float f=pow(1.-abs(dot(vN,vV)),2.4);gl_FragColor=vec4(vec3(.98,.5,.2)*(.012+.5*f)*uO,1.);}',
  }));
  const shell = new THREE.Mesh(sg, smat); shell.position.copy(C); shell.rotation.order = 'YZX'; shell.rotation.set(0, TH, PH); shell.renderOrder = 3; scene.add(shell);

  // drill holes with grade-coloured traces and a soft additive halo
  const holes = [], collars = new THREE.Group(); scene.add(collars);
  const ringGeo = keep(ring(7, 11));
  const ringMat = keep(new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.95, side: THREE.DoubleSide, depthTest: false }));
  const coreMat = keep(new THREE.MeshBasicMaterial({ vertexColors: true, toneMapped: false }));
  const haloMat = keep(new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.1, blending: THREE.AdditiveBlending, depthWrite: false }));
  for (let k = 0; k < 26; k++) {
    const a = rnd() * Math.PI * 2, r = 90 + rnd() * 330, x = C.x + Math.cos(a) * r - 40, z = C.z + Math.sin(a) * r * 0.85 + 30, y = h(x, z);
    const toC = new THREE.Vector3(C.x - x, 0, C.z - z).normalize(), dip = (55 + rnd() * 25) * D, len = 480 + rnd() * 300;
    const dir = new THREE.Vector3(toC.x * Math.cos(dip), -Math.sin(dip), toC.z * Math.cos(dip)).normalize();
    // A gently bending hole, sampled SEG times along its length.
    const bend = new THREE.Vector3(rnd() - 0.5, 0.05, rnd() - 0.5).multiplyScalar(0.25), ph = rnd() * 10, pts = [], gs = [];
    for (let i = 0; i <= SEG; i++) { const t = i / SEG; pts.push(new THREE.Vector3(x, y, z).add(dir.clone().add(bend.clone().multiplyScalar(t)).normalize().multiplyScalar(len * t))); }
    pts.forEach((p, i) => gs.push(grade(p, 0.035 * Math.sin(i * 0.9 + ph) * Math.sin(i * 0.23 + k))));
    const cols = gs.map(binColor), geo = keep(tube(pts, 2.6, cols)), halo = keep(tube(pts, 7, cols));
    const mesh = new THREE.Mesh(geo, coreMat), glow = new THREE.Mesh(halo, haloMat); scene.add(mesh, glow);
    const ring = new THREE.Mesh(ringGeo, ringMat); ring.position.set(x, y + 3, z); ring.renderOrder = 9; collars.add(ring);
    let best = null, s = -1; // longest run at or above 0.2 % Cu
    for (let i = 0; i <= SEG + 1; i++) { const on = i <= SEG && gs[i] >= 0.2; if (on && s < 0) s = i; if (!on && s >= 0) { if (!best || i - s > best[1] - best[0]) best = [s, i]; s = -1; } }
    const step = len / SEG, hole = { id: 'EX-' + String(k + 1).padStart(3, '0'), mesh, glow, best, m: 0, g: 0, from: 0 };
    if (best) { hole.m = (best[1] - best[0]) * step; hole.g = gs.slice(best[0], best[1]).reduce((A, B) => A + B, 0) / (best[1] - best[0]); hole.from = best[0] * step; hole.anchor = pts[Math.round((best[0] + best[1]) / 2)].clone(); }
    holes.push(hole);
  }
  const picks = [];
  for (const o of holes.filter((o) => o.best && o.m >= 120).sort((a, b) => b.m * b.g - a.m * a.g)) if (picks.length < 3 && picks.every((q) => q.anchor.distanceTo(o.anchor) > 80)) picks.push(o);
  picks.sort((a, b) => b.anchor.y - a.anchor.y);
  return { tmat, smat, holes, collars, picks, disposables };
}

/** Intercepts for the callouts, e.g. { id: 'EX-002', text: '204.8 m @ 0.52% Cu', from: 'from 254 m' }. */
export function calloutText(p) { return { id: p.id, text: `${p.m.toFixed(1)} m @ ${p.g.toFixed(2)}% Cu`, from: `from ${p.from.toFixed(0)} m` }; }

// speed: tour time per second (the homepage plays it faster); offset: false keeps the model centred (no room for a
// headline); zoom > 1 brings the camera closer (a small box).
export function createLandingScene(canvas, { mode = 'hero', reduce = false, onFrame, speed = 1, offset = true, zoom = 1 } = {}) {
  const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'high-performance', preserveDrawingBuffer: mode === 'clip' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, matchMedia('(max-width: 760px)').matches ? 1.5 : 2));
  renderer.setClearColor(0x000000, 0);
  const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(30, 1, 10, 20000);
  const W0 = buildWorld(scene), plan = mode === 'clip' ? CLIP : mode === 'loop' ? LOOP : HERO;
  let t = reduce ? 12 : 0, yaw = 0.7, offYaw = 0, offPitch = 0, lastInput = -1e9, last = performance.now(), W = 1, H = 1, raf = 0, playing = !reduce && (mode === 'hero' || mode === 'loop'), visible = true;

  function resize() {
    const r = canvas.getBoundingClientRect(); W = Math.max(1, r.width); H = Math.max(1, r.height);
    renderer.setSize(W, H, false); camera.aspect = W / H;
    const wide = mode === 'hero' && offset && W > 760;
    camera.setViewOffset(W, H, wide ? -W * 0.1 : 0, mode === 'loop' ? H * 0.02 : wide ? H * 0.04 : 0, W, H); camera.updateProjectionMatrix();
  }
  function render(now) {
    const [, pitch, dist0, ty, surf, sh, rev, claim] = pose(plan.keys, t);
    const dist = dist0 / zoom * (W / H < 1 ? 1 + (1 - W / H) * 0.9 : 1), p = pitch * D + offPitch, y = mode === 'clip' ? 0.4 + t * 0.12 : mode === 'loop' ? 0.75 + 0.32 * Math.sin(t / LOOP.loop * Math.PI * 2) : yaw + offYaw;
    camera.position.set(Math.sin(y) * Math.cos(p) * dist, ty + Math.sin(p) * dist, Math.cos(y) * Math.cos(p) * dist); camera.lookAt(0, ty, 0);
    W0.tmat.uniforms.uA.value = surf; W0.tmat.depthWrite = surf > 0.9; W0.tmat.uniforms.uClaim.value = claim;
    W0.smat.uniforms.uO.value = sh * (0.85 + 0.15 * Math.sin(now / 900));
    const n = Math.floor(SEG * 6 * 6 * rev) || 1; // 6 sides x 6 indices per segment
    for (const o of W0.holes) { o.mesh.geometry.setDrawRange(0, n); o.glow.geometry.setDrawRange(0, n); o.mesh.visible = o.glow.visible = rev > 0.001; }
    const pulse = mode === 'hero' && t > 1.5 && t < 6 ? 1 + 0.35 * Math.sin(now / 160) ** 2 : 1; W0.collars.children.forEach((c) => c.scale.setScalar(pulse));
    renderer.render(scene, camera);
    onFrame?.({ t, chapter: t < CHAPTERS[1] ? 0 : t < CHAPTERS[2] ? 1 : 2, project: (v) => v.clone().project(camera), size: [W, H] });
  }
  function frame(now) {
    raf = 0;
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    if (playing && !drag) { t = (t + dt * speed) % plan.loop; yaw += dt * speed * (Math.PI * 2 / 90); if (now - lastInput > 3000) { const k = Math.exp(-dt * 1.2); offYaw *= k; offPitch *= k; } }
    render(now);
    if (playing && visible && !document.hidden) raf = requestAnimationFrame(frame);
  }
  const kick = () => { if (!raf) { last = performance.now(); raf = requestAnimationFrame(frame); } };

  let drag = null;
  const down = (e) => { drag = { x: e.clientX, y: e.clientY }; canvas.setPointerCapture?.(e.pointerId); onDrag?.(); };
  const move = (e) => {
    if (!drag) return; offYaw -= (e.clientX - drag.x) * 0.005; offPitch = Math.max(-0.25, Math.min(0.4, offPitch + (e.clientY - drag.y) * 0.003));
    drag = { x: e.clientX, y: e.clientY }; lastInput = performance.now(); if (!playing) kick();
  };
  const up = () => { drag = null; };
  let onDrag = null;
  if (mode === 'hero') { canvas.addEventListener('pointerdown', down); canvas.addEventListener('pointermove', move); canvas.addEventListener('pointerup', up); canvas.addEventListener('pointercancel', up); }
  const ro = new ResizeObserver(() => { resize(); if (!raf) render(performance.now()); }); ro.observe(canvas);
  const io = new IntersectionObserver((es) => { visible = es[0].isIntersecting; if (visible && playing) kick(); }); io.observe(canvas);
  const vis = () => { if (!document.hidden && playing) kick(); }; document.addEventListener('visibilitychange', vis);
  resize(); render(performance.now()); if (playing) kick();

  return {
    picks: W0.picks.map(calloutText), anchors: W0.picks.map((p) => p.anchor),
    get playing() { return playing; },
    setPlaying(p) { playing = !!p; if (playing) kick(); },
    seek(x) { t = Math.max(0, Math.min(plan.loop, x)); render(performance.now()); },
    onDrag(fn) { onDrag = fn; },
    dispose() {
      playing = false; if (raf) cancelAnimationFrame(raf); ro.disconnect(); io.disconnect(); document.removeEventListener('visibilitychange', vis);
      for (const o of W0.disposables) o.dispose?.();
      renderer.dispose(); renderer.forceContextLoss?.();
    },
  };
}
