// The /3d landing for first-time visitors. public/3d/mode.js decides before paint (html.em3d-landing); only then is
// the landing code loaded, so the editor's first JS stays the same size for everyone else.
if (document.documentElement.classList.contains('em3d-landing')) import('./landing-run.js');
