#!/usr/bin/env node
// Helper for 06b_render_company_maps.py: screenshot each composed map page (1600x1000, or the job's own w and h) with Chromium.
//   node scripts/pseo/06b_rasterise.mjs jobs.json     # jobs.json = [{ "html": "...", "png": "..." }, ...]
// CHROMIUM_PATH overrides the browser (default /opt/pw-browsers/chromium, else Playwright's own install).
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const jobs = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const exe = process.env.CHROMIUM_PATH || (fs.existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch(exe ? { executablePath: exe } : {});
try {
  const ctx = await browser.newContext({ viewport: { width: 1600, height: 1000 }, deviceScaleFactor: 1 });
  const page = await ctx.newPage();
  for (const j of jobs) {
    const width = j.w || 1600, height = j.h || 1000;
    await page.setViewportSize({ width, height });
    await page.goto(pathToFileURL(j.html).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const ok = await page.evaluate(() => document.fonts.check("700 20px 'Source Sans 3'"));
    if (!ok) console.warn(`  ! ${j.html}: 'Source Sans 3' did not load, using the fallback font`);
    await page.screenshot({ path: j.png, clip: { x: 0, y: 0, width, height } });
  }
} finally {
  await browser.close();
}
