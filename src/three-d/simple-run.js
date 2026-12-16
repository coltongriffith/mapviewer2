// The simple editor (html.em3d-simple; public/3d/mode.js decides before paint). Three steps:
//   1 Add data  (the Data pane, unchanged)
//   2 Look      (the Brand pane, with the terrain palette moved to its top and a Fine-tune link to every Layout setting)
//   3 Publish   (the Export pane, opening with three cards: live tour, release PNG, cross-section)
// Nothing is removed or rewired: controls keep their ids and listeners, and "All settings" puts every one back where
// it was. Switching is remembered in localStorage (em3d.simple).
const html = document.documentElement;
const $ = (id) => document.getElementById(id);
const KEY = 'em3d.simple';

// [element, text in the full editor, text in the simple editor]
const label = (el) => [...el.childNodes].reverse().find((n) => n.nodeType === 3 && n.textContent.trim());
const TEXTS = () => [
  [label($('step-data')), 'Data', 'Add data'],
  [label($('step-brand')), 'Brand', 'Look'],
  [label($('step-export')), 'Export', 'Publish'],
  [$('step-export').querySelector('b'), '4', '3'],
  [$('pane-data').querySelector('.kicker'), 'Step 1 of 4', 'Step 1 of 3'],
  [$('pane-brand').querySelector('.kicker'), 'Step 2 of 4', 'Step 2 of 3'],
  [$('pane-brand').querySelector('.pane-head h2'), 'Brand it as your company', 'Pick a look'],
  [$('pane-export').querySelector('.kicker'), 'Step 4 of 4', 'Step 3 of 3'],
  [$('pane-export').querySelector('.pane-head h2'), 'Export', 'Publish'],
  [$('pane-export').querySelector('.pane-head p'), 'Pick a size. The preview frame shows exactly what will be exported.', 'Pick what to publish. The preview frame shows exactly what you get.'],
  [document.querySelector('#pane-data [data-goto="brand"]'), 'Next: Brand →', 'Next: Look →'],
  [document.querySelector('#pane-brand [data-goto]'), 'Next: Layout →', 'Next: Publish →'],
  // Plain words on the first path (step 6), with the technical term kept in brackets for geologists.
  ...[['collar', 'Collars · required', 'Drill holes (collars) · required'],
    ['assay', 'Assays · required', 'Assay results · required'],
    ['survey', 'Surveys · optional', 'Hole directions (surveys) · optional'],
    ['topo', 'Topography · optional', 'Ground surface (topography) · optional'],
    ['mesh', 'Model shapes · optional', '3D shapes from your model (OBJ) · optional'],
    ['litho', 'Lithology or alteration · optional', 'Rock types (lithology or alteration) · optional'],
  ].map(([r, full, simple]) => [$(`need-${r}`)?.querySelector('span'), full, simple]),
  [$('shell-on')?.closest('section')?.querySelector('h3'), 'Grade shell from assays', 'Higher-grade zone'],
  [$('shell-on') && label($('shell-on').closest('label')), 'Show an exploratory grade shell', 'Show the higher-grade zone (exploratory grade shell)'],
  [$('co-cut')?.previousElementSibling, 'Broad cut-off', 'Lowest grade in a callout'],
  [$('co-incl')?.previousElementSibling, '"incl." cut-off', 'Lowest grade for the "incl." line'],
  [$('co-min')?.previousElementSibling, 'Minimum length (m)', 'Shortest interval (m)'],
].filter(([el]) => el);

const terrain = document.querySelector('section[aria-labelledby="terrain-choices-title"]');
const terrainHome = terrain && document.createComment('terrain palette (full editor position)');
terrain?.before(terrainHome);
const brandNext = document.querySelector('#pane-brand [data-goto]');

// Fine-tune: the full Layout pane, reached from Look and back.
const fine = document.createElement('div');
fine.className = 'fine-tune';
fine.innerHTML = '<span>Camera, grades, callouts, labels, sections and more</span><button class="btn" type="button">Fine-tune →</button>';
fine.querySelector('button').addEventListener('click', () => $('step-layout').click());
brandNext?.before(fine);
const back = document.createElement('button');
back.type = 'button'; back.className = 'btn back-look'; back.textContent = '← Back to Look';
back.addEventListener('click', () => $('step-brand').click());
$('pane-layout').prepend(back);

// Publish keeps the cards and the size picker; the rest of Export is for All settings.
for (const el of $('pane-export').children) {
  if (el.classList.contains('pane-head') || el.id === 'publish-cards' || el.querySelector('#sizes')) continue;
  el.classList.add('em-adv');
}

function apply(on) {
  html.classList.toggle('em3d-simple', on);
  for (const [el, full, simple] of TEXTS()) el.textContent = on ? simple : full;
  if (brandNext) brandNext.dataset.goto = on ? 'export' : 'layout';
  if (terrain) {
    if (on) $('pane-brand').querySelector('.pane-head').after(terrain);
    else terrainHome.after(terrain);
  }
  const t = $('simple-toggle');
  t.textContent = on ? 'All settings' : 'Simple view';
  t.setAttribute('aria-pressed', String(!on));
  t.title = on ? 'Show every setting in four steps' : 'Back to three steps: Add data, Look, Publish';
}

$('simple-toggle').addEventListener('click', () => {
  const on = !html.classList.contains('em3d-simple');
  try { localStorage.setItem(KEY, on ? '1' : '0'); } catch { /* this visit only */ }
  apply(on);
});

// The cards press the editor's own buttons, so every export path stays the one the full editor uses.
const press = (id) => $(id)?.click();
const view = (section, then) => {
  const want = section ? 'view-section' : 'view-3d';
  if ($(want).getAttribute('aria-selected') === 'true') return then();
  press(want); setTimeout(then, 400); // let the view switch and draw before exporting
};
const ACTIONS = {
  tour: () => press('export-tour'),
  share: () => press('share-open'),
  png: () => view(false, () => press('export-current')),
  section: () => view(true, () => press('export-current')),
};
$('publish-cards').addEventListener('click', (e) => { const b = e.target.closest('[data-pub]'); if (b) ACTIONS[b.dataset.pub]?.(); });

apply(html.classList.contains('em3d-simple'));
