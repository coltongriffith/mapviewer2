import { webglAvailable, showNoWebGL } from './webgl-guard.js';

if (webglAvailable()) import('./studio.js');
else showNoWebGL(document.getElementById('stage'));
