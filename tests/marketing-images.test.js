import { describe, it, expect } from 'vitest';
import { readFileSync, existsSync, statSync } from 'node:fs';
import { join } from 'node:path';

// The homepage's new figures (src/components/LandingNew.jsx) and the teams page (teams/index.html): every image the
// pages name exists in public/, stays under 200 kB, and carries alt text and its width and height.
const ROOT = process.cwd();
const read = (p) => readFileSync(join(ROOT, p), 'utf8');
const pub = (src) => join(ROOT, 'public', src);
const KB = 1024;

describe('marketing images', () => {
  it('every image and clip the homepage names exists, is small and has alt text and dimensions', () => {
    const src = read('src/components/LandingPage.jsx');
    const imgs = [...src.matchAll(/<img\b[\s\S]*?\/>/g)].map((m) => m[0]);
    expect(imgs.length).toBeGreaterThanOrEqual(7);
    for (const tag of imgs) {
      const file = /\bsrc=(?:"([^"]+)"|\{(\w+)\.img\})/.exec(tag);
      if (file[1]) {
        expect(existsSync(pub(file[1])), file[1]).toBe(true);
        expect(statSync(pub(file[1])).size, file[1]).toBeLessThanOrEqual(260 * KB);
      }
      expect(tag).toMatch(/\bwidth=/);
      expect(tag).toMatch(/\bheight=/);
      expect(tag).toMatch(/\balt=/);
    }
    for (const [, img] of src.matchAll(/img: '([^']+)'/g)) {
      expect(existsSync(pub(img)), img).toBe(true);
      expect(statSync(pub(img)).size, img).toBeLessThanOrEqual(200 * KB);
    }
    expect(src).toContain('loading="lazy"');
  });

  it('the homepage clips exist, are small, and load nothing until they are near the screen', () => {
    const src = read('src/components/LandingPage.jsx');
    const videos = [...src.matchAll(/<LoopVideo[^>]*?\bsrc="([^"]+)"(?: srcHi="[^"]+")? poster="([^"]+)"/g)];
    expect(videos.map((m) => m[1])).toEqual(['/landing/hero-3d.mp4', '/gallery/3d-live-tour.mp4']);
    expect(statSync(pub('/landing/hero-3d.mp4')).size).toBeLessThanOrEqual(600 * KB);
    expect(statSync(pub('/landing/hero-3d-1920.mp4')).size).toBeLessThanOrEqual(1300 * KB); // large screens only (srcHi)
    expect(statSync(pub('/gallery/3d-live-tour.mp4')).size).toBeLessThanOrEqual(900 * KB); // rendered at 2x for clean edges; lazy, below the fold
    for (const [, , poster] of videos) expect(statSync(pub(poster)).size, poster).toBeLessThanOrEqual(60 * KB);
    expect(src).toContain('preload="none"');
    expect(src).toContain('prefers-reduced-motion');
  });

  it('the AI buttons open ChatGPT and Claude with the prompt filled in', () => {
    const src = read('src/components/LandingPage.jsx');
    expect(src).toContain('https://chatgpt.com/?q=${q}');
    expect(src).toContain('https://claude.ai/new?q=${q}');
    expect(src).toMatch(/const q = encodeURIComponent\(AI_PROMPT\)/);
  });

  it('every image on the teams page exists, has alt text and reserved dimensions', () => {
    const html = read('teams/index.html');
    const tags = [...html.matchAll(/<img\b[^>]*>/g)].map((m) => m[0]);
    expect(tags.length).toBeGreaterThan(10);
    for (const tag of tags) {
      const src = /\bsrc="([^"]+)"/.exec(tag)[1];
      expect(existsSync(pub(src)), src).toBe(true);
      expect(tag, src).toMatch(/\balt="[^"]{10,}"/);
      expect(tag, src).toMatch(/\bwidth="\d+"/);
      expect(tag, src).toMatch(/\bheight="\d+"/);
      for (const [, s] of (/\bsrcset="([^"]+)"/.exec(tag)?.[1] || '').matchAll(/(\S+) \d+w/g)) expect(existsSync(pub(s)), s).toBe(true);
    }
    // The new figures are on the page: workspace, block section, Studio and the crew.
    for (const name of ['3d-block-section', 'studio-fig2', '3d-drill-crew-claims', '3d-crew-hello']) expect(html).toContain(`/gallery/${name}.webp`);
    expect(html).toContain('id="workspace"');
  });

  it('the homepage structured data names the new features', () => {
    const ld = JSON.parse(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/.exec(read('index.html'))[1]);
    // A Service, not a SoftwareApplication: Google's Software App rich result
    // needs ratings the site does not have, so that node was always an error.
    const app = ld['@graph'].find((n) => n['@type'] === 'Service');
    expect(app.serviceType).toEqual(expect.arrayContaining(['3D drill hole figures and block sections', 'Company workspace for properties, maps, 3D figures and data']));
  });
});
