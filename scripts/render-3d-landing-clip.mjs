// Renders the /3d landing poster and the homepage "Live 3D tour" card clip from the landing scene
// (src/three-d/landing-scene.js, the fictional Example Ridge drilled into a real ridge's terrain), frame by frame so the result does not depend on
// the machine's frame rate. Needs the Vite dev server (it imports the scene module directly) and ffmpeg.
//
//   npx vite --port 5179 &
//   BASE=http://127.0.0.1:5179 node scripts/render-3d-landing-clip.mjs
//
// Writes public/3d/landing-poster.webp (the 'below the surface' frame, 1600x1000, used on the homepage and a guide),
// public/3d/landing-hero.webp and landing-hero-m.webp (the hero's FIRST tour frame, desktop and phone: the live
// scene fades in over exactly this picture, so nothing doubles or jumps), public/gallery/3d-live-tour.mp4 (6 s,
// 1080x720, holes drilling by 1 s and down by 2.6 s) and its poster public/gallery/3d-live-tour.jpg (frame 0, the
// frame the clip starts on). ONLY=posters skips re-encoding the clip.
import { chromium } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.env.BASE || 'http://127.0.0.1:5179';
const REPO = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'landing-clip-'));
const FPS = 25, SECONDS = 6;

const browser = await chromium.launch({
  args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--no-sandbox'],
  ...(process.env.PLAYWRIGHT_CHROMIUM_PATH ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_PATH } : {}),
});

async function stage(width, height, mode) {
  const page = await browser.newPage({ viewport: { width, height }, deviceScaleFactor: mode === 'clip' ? 2 : 1 }); // the clip renders at 2x and is scaled down: anti-aliased holes and a clean grade shell
  page.on('pageerror', (e) => console.log('pageerror', e.message));
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto(`${BASE}/3d?landing=0`);
  await page.evaluate(async ({ mode }) => {
    document.body.innerHTML = '<canvas id="c" style="position:fixed;inset:0;width:100vw;height:100vh;background:radial-gradient(120% 90% at 55% 40%,#13262b 0%,#0a1315 55%,#070d0f 100%)"></canvas>';
    const m = await import('/src/three-d/landing-scene.js');
    await m.loadTerrain('/3d/'); // the real ridge, as the live landing shows it
    window.__scene = m.createLandingScene(document.getElementById('c'), { mode, reduce: true });
  }, { mode });
  return page;
}

// Poster: the "below the surface" moment of the landing loop.
{
  const page = await stage(1600, 1000, 'hero');
  await page.evaluate(() => window.__scene.seek(12));
  const png = path.join(TMP, 'poster.png');
  await page.screenshot({ path: png });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '72', path.join(REPO, 'public/3d/landing-poster.webp')]);
  await page.close();
}

// Hero posters: the tour's first frame (t = 0), at the hero's desktop shape and the phone stage's shape.
for (const [w, h, name] of [[1600, 950, 'landing-hero'], [780, 1046, 'landing-hero-m']]) {
  const page = await stage(w, h, 'hero');
  await page.evaluate(() => window.__scene.seek(0));
  const png = path.join(TMP, `${name}.png`);
  await page.screenshot({ path: png });
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', png, '-c:v', 'libwebp', '-quality', '72', path.join(REPO, `public/3d/${name}.webp`)]);
  await page.close();
}

// Card clip.
if (process.env.ONLY === 'posters') {
  const page = await stage(1080, 720, 'clip');
  await page.evaluate(() => window.__scene.seek(0));
  await page.screenshot({ path: path.join(TMP, 'f0000.png') });
  await page.close();
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(TMP, 'f0000.png'), '-vf', 'scale=1080:-2:flags=lanczos', '-q:v', '4', path.join(REPO, 'public/gallery/3d-live-tour.jpg')]);
} else {
  const page = await stage(1080, 720, 'clip'); // the homepage's big tile is up to ~950px wide
  for (let i = 0; i < FPS * SECONDS; i++) {
    await page.evaluate((x) => window.__scene.seek(x), i / FPS);
    await page.screenshot({ path: path.join(TMP, `f${String(i).padStart(4, '0')}.png`) });
  }
  await page.close();
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-framerate', String(FPS), '-i', path.join(TMP, 'f%04d.png'), '-vf', 'scale=1080:-2:flags=lanczos', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '23', '-tune', 'animation', '-x264-params', 'aq-mode=3', '-preset', 'slow', '-movflags', '+faststart', '-an', path.join(REPO, 'public/gallery/3d-live-tour.mp4')]);
  execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-i', path.join(TMP, 'f0000.png'), '-vf', 'scale=1080:-2:flags=lanczos', '-q:v', '4', path.join(REPO, 'public/gallery/3d-live-tour.jpg')]);
}
await browser.close();
console.log('wrote public/3d/landing-poster.webp, landing-hero.webp, landing-hero-m.webp, public/gallery/3d-live-tour.mp4, public/gallery/3d-live-tour.jpg');
