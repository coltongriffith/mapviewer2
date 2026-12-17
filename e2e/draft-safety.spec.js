/* global EMAP */
import { test, expect } from '@playwright/test';
import { inflateSync, strFromU8 } from 'fflate';
import { createInitialProjectState } from '../shared/projectState.js';

// The browser keeps one unsaved draft per site. These cover the ways it used
// to lose work without saying so: a write that failed for lack of storage, the
// last edits before a tab closed, and two tabs sharing the one draft.

const read = (stored) => {
  if (!stored) return null;
  const text = stored.startsWith('gz1:') ? strFromU8(inflateSync(Buffer.from(stored.slice(4), 'base64'))) : stored;
  return JSON.parse(text);
};

const seedProject = (title) => {
  const project = createInitialProjectState();
  project.layout = { ...project.layout, basemap: 'blank', title, insetEnabled: false };
  return project;
};

async function stub(page) {
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => route.fulfill({ contentType: 'application/json', body: '[]' }));
}

async function openEditor(page, url = '/?intent=resume') {
  await page.goto(url);
  await page.waitForFunction(() => !!window.EMAP);
  await page.evaluate(() => EMAP.ready());
}

test('a draft that fell behind after storage filled up is restored with a notice', async ({ page }) => {
  await stub(page);
  await page.addInitScript((payload) => {
    if (sessionStorage.getItem('seeded')) return;
    sessionStorage.setItem('seeded', '1');
    localStorage.setItem('mapviewer.draft.v1', JSON.stringify({ schemaVersion: 1, payload, projectId: null, projectName: 'Old', updatedAt: '2026-12-01T10:00:00.000Z' }));
    localStorage.setItem('mapviewer.draft.stale.v1', '2026-12-01T10:05:00.000Z');
  }, seedProject('Old version'));
  await openEditor(page);
  await expect(page.getByText(/ran out of storage while you were editing/)).toBeVisible();
  expect(await page.evaluate(() => EMAP.getProject().layout.title)).toBe('Old version');
});

test('an edit made just before the tab hides is written to the draft', async ({ page }) => {
  await stub(page);
  await openEditor(page);
  // Hide straight after the edit renders, inside the 250 ms debounce.
  const before = await page.evaluate(async () => {
    await EMAP.setTitle({ title: 'Written on hide' });
    await new Promise((r) => requestAnimationFrame(() => r()));
    const raw = localStorage.getItem('mapviewer.draft.v1') || '';
    window.dispatchEvent(new Event('pagehide'));
    return raw;
  });
  expect(read(before)?.payload?.layout?.title).not.toBe('Written on hide');
  const draft = read(await page.evaluate(() => localStorage.getItem('mapviewer.draft.v1')));
  expect(draft.payload.layout.title).toBe('Written on hide');
});

test('a tab is told when another tab takes over the unsaved draft', async ({ context }) => {
  const a = await context.newPage();
  const b = await context.newPage();
  await stub(a); await stub(b);
  await openEditor(a);
  await openEditor(b);
  await b.evaluate(() => EMAP.setTitle({ title: 'Edited in tab B' }));
  await expect(a.getByText(/editing a map in another tab too/)).toBeVisible();
  await expect(b.getByText(/editing a map in another tab too/)).toHaveCount(0);
});

test('a map saved in this browser is stored once, and reopens from the saved copy', async ({ page }) => {
  const errors = []; page.on('pageerror', (e) => errors.push(e.message));
  await stub(page);
  await openEditor(page);
  await page.evaluate(async () => {
    await EMAP.setTitle({ title: 'Kept once' });
    await EMAP.saveAs('Kept once');
  });
  await page.waitForTimeout(600); // past the draft debounce
  const raw = await page.evaluate(() => localStorage.getItem('mapviewer.draft.v1'));
  const draft = read(raw);
  expect(draft.payload).toBeNull();
  expect(draft.localRef).toBeTruthy();

  await openEditor(page);
  expect(await page.evaluate(() => EMAP.getProject().layout.title)).toBe('Kept once');

  // The next edit keeps a full draft again.
  await page.evaluate(() => EMAP.setTitle({ title: 'Edited after save' }));
  await page.waitForTimeout(600);
  expect(read(await page.evaluate(() => localStorage.getItem('mapviewer.draft.v1'))).payload.layout.title).toBe('Edited after save');
  expect(errors).toEqual([]);
});
