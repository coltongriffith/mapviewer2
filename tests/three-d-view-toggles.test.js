import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const studio = readFileSync('src/three-d/studio.js', 'utf8');
const page = readFileSync('3d/index.html', 'utf8');
const pass = studio.slice(studio.indexOf('function drawOverlayPass('), studio.indexOf('function figureCanvas('));

describe('3D Show menu (view-only overlay switches)', () => {
  it('has a Show button and popover in the toolbar, next to Lock view', () => {
    expect(page).toMatch(/id="show-btn"[^>]*aria-haspopup/);
    expect(page).toMatch(/id="show-menu"[^>]*hidden/);
    expect(page.indexOf('id="lock-view"')).toBeLessThan(page.indexOf('id="show-btn"'));
    ['Title &amp; logo', 'Legend', 'Labels &amp; hole IDs', 'Callouts', 'Inset map', 'Compass &amp; scale'].forEach((t) => expect(page).toContain(t));
    ['title', 'legend', 'labels', 'callouts', 'inset', 'compass'].forEach((k) => expect(page).toContain(`id="show-${k}"`));
    expect(page).toContain('Press H to hide or show all');
    expect(page).toContain('Only changes your view. Saved figures and exports keep everything.');
  });

  it('is not hidden by the share viewer CSS', () => {
    const viewerHides = page.match(/html\.em3d-viewer[^{]*\{[^}]*display:\s*none[^}]*\}/g) || [];
    viewerHides.forEach((rule) => { expect(rule).not.toMatch(/show-wrap|show-btn|\.toolbar\s*\{/); });
  });

  it('keeps VIEW out of S, saved state, history and undo', () => {
    expect(studio).toMatch(/const VIEW = \{ title: true, legend: true, labels: true, callouts: true, inset: true, compass: true \}/);
    expect(studio).not.toMatch(/\bS\.VIEW|S\[['"]VIEW/);
    expect(studio).not.toMatch(/setStyle\(\{[^}]*\bVIEW\b/);
    expect(studio).not.toMatch(/(JSON\.stringify|structuredClone|localStorage\.\w+Item)\([^)]*\bVIEW\b/);
    expect(studio).not.toMatch(/\b(getState|getProject)\b[^\n]*\bVIEW\b/);
    const setView = studio.slice(studio.indexOf('function setShow('), studio.indexOf('function toggleAllView('));
    expect(setView).not.toMatch(/\bS\b|schedulePublish|history|setStyle/);
  });

  it('gates every overlay draw on forExport || VIEW so exports ignore it', () => {
    expect(pass).toContain('const vis = (key) => forExport || VIEW[key]');
    ['title', 'legend', 'labels', 'callouts', 'inset', 'compass'].forEach((k) => expect(pass).toContain(`'${k}'`));
    expect(pass).toMatch(/veil\('title', \(\) => drawLogo/);
    expect(pass).toMatch(/veil\('title', \(\) => drawHeader/);
    expect(pass).toMatch(/veil\('title', \(\) => drawFooter/);
    expect(pass).toMatch(/veil\('legend', \(\) => drawCard/);
    expect(pass).toMatch(/veil\('compass', \(\) => drawScaleBar/);
    expect(pass).toMatch(/veil\('compass', \(\) => drawElevTicks/);
    expect(pass).toMatch(/veil\('labels', \(\) => drawLabels/);
    expect(pass).toMatch(/veil\('callouts', \(\) => EXT\.tags\.drawFree/);
    expect(pass).toMatch(/veil\('inset', /);
    // VIEW is only ever read through vis(), never directly in the pass.
    expect(pass.replace('const vis = (key) => forExport || VIEW[key]', '')).not.toMatch(/VIEW\[|VIEW\./);
  });

  it('registers no hit boxes for hidden legends and callouts', () => {
    expect(pass).toMatch(/if \(vis\('legend'\)\) hits\.push\(\{ kind: 'legend'/);
    expect(pass).toMatch(/vis\('callouts'\)\) hits\.push\(\{ kind: 'callout'/);
    expect(studio).toMatch(/labelHits = VIEW\.labels \? hits : \[\]/);
  });

  it('saves thumbnails with everything shown, then restores the view', () => {
    const thumb = studio.slice(studio.indexOf('function getThumbnail('), studio.indexOf('window.EM3D = Object.freeze({ ...window.EM3D, getProject'));
    expect(thumb).toMatch(/Object\.assign\(VIEW, Object\.fromEntries\(VIEW_KEYS\.map\(\(key\) => \[key, true\]\)\)\)/);
    expect(thumb).toMatch(/finally \{ if \(hidden\) \{ Object\.assign\(VIEW, was\)/);
  });

  it('H toggles hide-all but ignores typing, selects and modifiers', () => {
    const at = studio.indexOf("(e.key || '').toLowerCase() !== 'h'"); // a keydown with no key (autofill) must not throw
    expect(at).toBeGreaterThan(0);
    const h = studio.slice(at - 60, at + 520);
    expect(h).toMatch(/e\.ctrlKey \|\| e\.metaKey \|\| e\.altKey/);
    expect(h).toMatch(/closest\?\.\('input, textarea, select, \[contenteditable\]'\)/);
    expect(h.indexOf('closest')).toBeLessThan(h.indexOf('toggleAllView()'));
  });

  it('closes on Escape and outside click, and shows a state when something is hidden', () => {
    expect(studio).toMatch(/SHOW_MENU\.addEventListener\('keydown', \(e\) => \{ if \(e\.key === 'Escape'\)/);
    expect(studio).toMatch(/!e\.target\.closest\('#show-wrap'\)\) showMenu\(false\)/);
    expect(studio).toContain("SHOW_BTN.setAttribute('aria-pressed', String(hiddenAny))");
  });
});
