// The prompt shown once, after a visitor's first layer lands, that points at
// the Style step's map types ("pick one and the map is finished"). Whether to
// show it is decided here so the rules can be tested without the editor.

const KEY = 'em_map_type_nudge';

// What this browser session has already done with the prompt: 'shown' (it was
// offered, so it is not offered again) or 'dismissed'. Session storage, like
// the editor's other once-per-session funnel flags; if it is unavailable the
// prompt still appears at most once per page load because the caller only asks
// at the first-layer transition.
export function readNudgeState() {
  try { return sessionStorage.getItem(KEY) || null; } catch { return null; }
}

export function writeNudgeState(state) {
  try { sessionStorage.setItem(KEY, state); } catch { /* noop */ }
}

/**
 * @param {object} o
 * @param {boolean} o.firstAdd      the layer count went from 0 to more in the open project
 * @param {boolean} o.demo          the map came from a sample / ?demo= load
 * @param {string|null} o.projectId a saved project is open
 * @param {boolean} o.layoutChosen  a map style or theme was already picked
 * @param {boolean} o.phone         the phone viewer, which has no style step
 * @param {string|null} o.state     readNudgeState()
 */
export function shouldShowMapTypeNudge({ firstAdd, demo, projectId, layoutChosen, phone, state }) {
  if (!firstAdd || demo || projectId || layoutChosen || phone) return false;
  return !state;
}
