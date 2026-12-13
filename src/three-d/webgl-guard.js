// The 3D studio needs WebGL. Some browsers have it switched off, blocked by policy, or can't create a
// context (GPU blocklist, too many tabs). Check before loading the studio, and say so plainly instead of
// leaving a blank page and an uncaught renderer error.

// The studio stops loading with this message when WebGL is missing; its error reporter skips it.
export const NO_WEBGL = 'EM3D: WebGL is not available';

export function webglAvailable(doc = document) {
  try {
    const c = doc.createElement('canvas');
    const gl = c.getContext('webgl2') || c.getContext('webgl') || c.getContext('experimental-webgl');
    if (!gl) return false;
    gl.getExtension('WEBGL_lose_context')?.loseContext(); // free the probe context
    return true;
  } catch {
    return false;
  }
}

export function showNoWebGL(stage) {
  if (!stage) return null;
  const box = stage.ownerDocument.createElement('div');
  box.className = 'no-webgl';
  box.setAttribute('role', 'alert');
  box.innerHTML = '<h2>3D needs WebGL</h2>'
    + '<p>This browser couldn’t start WebGL, so the 3D figure can’t be drawn here.</p>'
    + '<p>Turn on hardware acceleration in your browser settings, close a few tabs, or try another browser, then reload.</p>'
    + '<p><a href="/">Back to Exploration Maps</a></p>';
  stage.prepend(box);
  return box;
}
