import { test, expect } from '@playwright/test';

// The homepage's "New in Exploration Maps" figures and the teams page's workspace and gallery figures: each image
// is served (HTTP 200), decodes, has alt text and reserved dimensions, and below the fold it is lazy.

const NEW = ['3d-block-section', 'studio-fig2', '3d-crew-hello', '3d-drill-crew-claims'];

async function checkImages(page, selector, { lazy = true } = {}) {
  const imgs = page.locator(selector);
  const n = await imgs.count();
  expect(n, selector).toBeGreaterThan(0);
  for (let i = 0; i < n; i += 1) {
    const img = imgs.nth(i);
    await img.scrollIntoViewIfNeeded();
    await expect.poll(() => img.evaluate((el) => el.complete && el.naturalWidth > 0), { timeout: 15_000 }).toBe(true);
    const a = await img.evaluate((el) => ({ alt: el.getAttribute('alt'), w: el.getAttribute('width'), h: el.getAttribute('height'), loading: el.getAttribute('loading'), src: el.currentSrc }));
    expect(a.alt?.trim().length, `${a.src} has alt text`).toBeGreaterThan(10);
    expect(a.w, `${a.src} width`).toMatch(/^\d+$/);
    expect(a.h, `${a.src} height`).toMatch(/^\d+$/);
    if (lazy) expect(a.loading, `${a.src} is lazy`).toBe('lazy');
  }
}

test('homepage: the map types, 3D, companies and AI figures load, with alt text, dimensions and lazy loading', async ({ page }) => {
  const bad = [];
  page.on('response', (r) => { if (/\/(gallery|landing|3d)\/.*\.(webp|jpg|png)$/.test(r.url()) && r.status() !== 200) bad.push(`${r.url()} ${r.status()}`); });
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto('/');
  const types = page.locator('#map-types');
  await types.scrollIntoViewIfNeeded();
  await expect(types.locator('.lm2-tile b')).toHaveText(['3D drill tour', 'Exploration & drill', 'Property & neighbours', 'Investor map', 'Technical report']);
  for (const sel of ['#map-types img', '[data-section="before-after"] img', '#three-d img', '#companies img', '#ai img']) await checkImages(page, sel);
  expect(bad).toEqual([]);
  // The big tile is the 3D clip: muted, looping, with a poster, fetched only near the screen.
  const big = types.locator('.lm2-tile-big');
  await expect(big).toHaveAttribute('href', '/3d?landing=1');
  const video = big.locator('video');
  await expect(video).toHaveAttribute('poster', '/gallery/3d-live-tour.jpg');
  await expect(video).toHaveAttribute('preload', 'none');
  expect(await video.evaluate((v) => v.muted && v.loop)).toBe(true);
  expect((await page.request.get('/gallery/3d-live-tour.mp4')).status()).toBe(200);
  expect((await page.request.get('/landing/hero-3d.mp4')).status()).toBe(200);
  // The AI buttons carry the prompt.
  const chatgpt = page.locator('#ai').getByRole('link', { name: 'Open in ChatGPT' });
  const href = await chatgpt.getAttribute('href');
  expect(decodeURIComponent(href.split('?q=')[1])).toContain('Exploration Maps connector');
});

test('teams page: workspace and gallery figures load, with alt text and dimensions', async ({ page }) => {
  await page.route('**/api/track', (r) => r.fulfill({ status: 204 }));
  await page.goto('/teams/');
  await expect(page.locator('#workspace h2')).toHaveText(/Every property's figures and data in one place/);
  for (const t of ['Properties', '3D figures in the workspace', 'Data files and drill data', 'Published versions', 'Sharing and embeds']) await expect(page.locator('#workspace dt', { hasText: t })).toHaveCount(1);
  await checkImages(page, '#workspace img');
  await checkImages(page, '#examples .gallery img');
  await checkImages(page, '.hero-art img', { lazy: false });
});

test('the new image files are served as images', async ({ request }) => {
  for (const name of NEW) {
    for (const file of [`${name}.webp`, `${name}@2x.webp`, `${name}.jpg`]) {
      const r = await request.get(`/gallery/${file}`);
      expect(r.status(), file).toBe(200);
      expect(r.headers()['content-type'], file).toMatch(/^image\/(webp|jpeg)/);
    }
  }
});
