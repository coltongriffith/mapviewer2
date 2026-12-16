import { test, expect } from '@playwright/test';

// A PageSpeed run scored the landing page 76, and one file explained most of
// it: /gallery/ba-after.png was 2,695 KiB — 78% of the whole 3,472 KiB page —
// and it was the LCP element, shipped at 1448px into an 870px box, as PNG,
// with no dimensions and no priority hint.
//
// These guard the delivery, not the score. A score moves for reasons outside
// this repo; "the hero is a right-sized WebP the browser can find early" is
// ours and is exactly what regresses when someone drops in a new screenshot.

test('the hero background is a right-sized WebP, not a multi-megabyte PNG', async ({ page }) => {
  const heroAssets = [];
  page.on('response', (r) => {
    if (/\/landing\/hero-/.test(r.url())) heroAssets.push(r.url().split('/').pop());
  });

  await page.goto('/', { waitUntil: 'load', timeout: 60_000 });
  await page.waitForTimeout(1500);

  const hero = await page.evaluate(() => {
    const img = document.querySelector('.lm2-hero-bg img');
    if (!img) return null;
    return {
      src: img.currentSrc.split('/').pop(),
      width: img.getAttribute('width'),
      height: img.getAttribute('height'),
      fetchPriority: img.getAttribute('fetchpriority'),
      loading: img.getAttribute('loading'),
    };
  });

  expect(hero, 'the hero image is gone').toBeTruthy();
  expect(hero.src, 'the browser did not choose the WebP').toMatch(/\.webp$/);
  expect(heroAssets.includes('hero-valley.jpg'), 'the JPG fallback was downloaded as well').toBe(false);
  // Dimensions reserve the space, so nothing below jumps when it lands.
  expect(hero.width).toBeTruthy();
  expect(hero.height).toBeTruthy();
  // It is the LCP candidate: prioritised, never lazy.
  expect(hero.fetchPriority).toBe('high');
  expect(hero.loading, 'the LCP element must not be lazy-loaded').not.toBe('lazy');
});

test('phones get the hero 3D clip: poster first, no video bytes before load', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/', { waitUntil: 'load', timeout: 60_000 });
  const v = page.locator('video.lm2-hero-video');
  await expect(v).toHaveAttribute('poster', '/landing/hero-3d.webp');
  await expect(v).toHaveAttribute('preload', 'none');
  expect(await v.evaluate((el) => el.muted && el.loop && el.playsInline)).toBe(true);
});

test('desktop shows the hero 3D tour after the poster: live, or the clip in automated browsers and slow devices', async ({ page }) => {
  const clips = [];
  page.on('request', (r) => { if (/\/landing\/hero-3d[^/]*\.mp4/.test(r.url())) clips.push(r.url()); });
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('/', { waitUntil: 'load', timeout: 60_000 });
  // The poster paints first; the canvas takes over once WebGL draws (or the video, where WebGL is unavailable).
  await expect(page.locator('img.lm2-hero-poster[src="/landing/hero-3d.webp"], video.lm2-hero-video[poster="/landing/hero-3d.webp"]').first()).toBeAttached();
  await expect.poll(async () => (await page.locator('.lm2-hero-canvas.is-live').count()) + (await page.locator('video.lm2-hero-video').count()), { timeout: 30_000 }).toBeGreaterThan(0);
  if (await page.locator('.lm2-hero-canvas.is-live').count()) expect(clips).toEqual([]);
});

test('below-the-fold images stay lazy and sized', async ({ page }) => {
  await page.goto('/', { waitUntil: 'load', timeout: 60_000 });
  const shots = await page.evaluate(() => [...document.querySelectorAll('#map-types img, #three-d img, #companies img, #ai img, [data-section="before-after"] img')].map((img) => ({
    src: img.getAttribute('src'),
    lazy: img.getAttribute('loading'),
    width: img.getAttribute('width'),
  })));
  expect(shots.length).toBeGreaterThanOrEqual(8);
  shots.forEach((s) => {
    expect(s.lazy, `${s.src} is loading eagerly`).toBe('lazy');
    expect(s.width, `${s.src} has no reserved size`).toBeTruthy();
  });
});

test('analytics config does not block the first paint', async ({ page }) => {
  // gtag-init.js was a plain <script> in <head>: 240 ms of blocked render and a
  // 72 ms long task, for code that only queues an analytics config.
  await page.goto('/', { waitUntil: 'domcontentloaded', timeout: 60_000 });
  const blocking = await page.evaluate(() => [...document.querySelectorAll('head script[src]')]
    // type="module" is deferred by definition, but its `defer` IDL property
    // still reads false — checking that alone reports the app bundle as
    // render-blocking when it is not.
    .filter((s) => s.type !== 'module' && !s.defer && !s.async)
    .map((s) => s.getAttribute('src')));
  expect(blocking, `render-blocking scripts in <head>: ${blocking.join(', ')}`).toEqual([]);
});
