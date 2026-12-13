import { webglAvailable, showNoWebGL } from './webgl-guard.js';

// account.js wires itself to the studio's window.EM3D, so it loads after the studio, as the two script tags
// did before. Without WebGL there is no figure to save or share, so neither loads.
if (webglAvailable()) import('./studio.js').then(() => import('./account.js'));
else showNoWebGL(document.getElementById('stage'));
