// Renders the homepage hero clip (public/landing/hero-3d.mp4 + poster) from scripts/hero-clip/hero-scene.js on real
// terrain: an alpine ridge in the Coast Mountains near Stewart, BC (AWS Terrain Tiles DEM, Esri World Imagery),
// with illustrative drill holes. Needs the Vite dev server on :5179 and ffmpeg.
//   npx vite --port 5179 &  then  node scripts/hero-clip/render.cjs [outDir] [frames: "all" | "2,5,8"]
const { chromium } = require('playwright');
const fs = require('fs'), path = require('path');
(async () => {
  const out = process.argv[2] || 'hero-frames', which = process.argv[3] || 'all', FPS = 30, N = FPS * 10;
  fs.mkdirSync(out, { recursive: true });
  const b = await chromium.launch({ args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'], executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH || undefined });
  const p = await b.newPage({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: Number(process.env.DPR || 1) });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await p.goto('http://127.0.0.1:5179/3d/?landing=0');
  await p.evaluate(async () => {
    document.body.innerHTML = '<canvas id="c" style="position:fixed;inset:0;width:100vw;height:100vh;background:#0b1517"></canvas>';
    const m = await import('/scripts/hero-clip/hero-scene.js');
    const dem = await (await fetch('/scripts/hero-clip/ridge-dem.json')).json();
    const raw = Uint8Array.from(atob(dem.data), (c) => c.charCodeAt(0)), i16 = new Int16Array(raw.buffer), data = new Float32Array(i16.length);
    for (let i = 0; i < i16.length; i++) data[i] = i16[i] / dem.q;
    const image = new Image(); image.src = '/scripts/hero-clip/ridge-sat.jpg'; await image.decode();
    m.setTerrain({ n: dem.n, data, image });
    window.__s = m.createLandingScene(document.getElementById('c'), { mode: 'clip', reduce: true });
  });
  const list = which === 'all' ? [...Array(N).keys()] : which.split(',').map((s) => Math.round(+s * FPS));
  for (const i of list) { await p.evaluate((x) => window.__s.seek(x), i / FPS); await p.screenshot({ path: path.join(out, `f${String(i).padStart(4, '0')}.png`) }); }
  await b.close();
})();
