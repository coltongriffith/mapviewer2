import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { INSET_MODES } from '../src/projectState.js';
import { insetStylePatch } from '../src/utils/insetStyle.js';
import { locatorBounds } from '../src/utils/locatorBounds.js';
import { featureKey } from '../src/utils/featureIdentity.js';

// The component and the exporter are coupled by one string — the container's
// class name. If either side is renamed, the inset renders perfectly on screen
// and comes out BLANK in the exported PDF, with nothing to indicate why. That
// is the same silent-divergence shape as the feature key in featureIdentity,
// and the same reason it is pinned here.

const component = readFileSync('src/components/SatelliteInset.jsx', 'utf8');
const exporter = readFileSync('src/export/renderScene.js', 'utf8');
const app = readFileSync('src/App.jsx', 'utf8');

describe('the satellite locator is reachable', () => {
  it('is offered as an inset mode', () => {
    expect(INSET_MODES.satellite_locator).toBeTruthy();
  });

  it('has a control that can select it', () => {
    expect(app).toMatch(/f-inset-mode/);
    expect(app).toMatch(/insetStylePatch\(e\.target\.value\)/);
    expect(insetStylePatch('satellite_locator').insetMode).toBe('satellite_locator');
  });

  it('renders inside the locator card rather than replacing it', () => {
    // As a bare full-bleed map it lost the frame, the header and the footer —
    // and the exporter still drew a title the editor was not showing, so the
    // preview and the artefact disagreed.
    const locator = readFileSync('src/components/LocatorInset.jsx', 'utf8');
    expect(locator).toMatch(/showSatellite/);
    expect(locator).toMatch(/inset-satellite-wrap/);
    expect(app, 'App still swaps the card out').not.toMatch(/<SatelliteInset/);
  });

  it('gives the map slot a real height', () => {
    // .inset-card is a block, so `flex: 1` silently collapsed the map to zero
    // height while it still reported tiles and paths.
    const css = readFileSync('src/styles.css', 'utf8');
    const start = css.indexOf('.inset-satellite-wrap {');
    const rule = css.slice(start, css.indexOf('}', start)).replace(/\/\*[\s\S]*?\*\//g, '');
    expect(rule).toMatch(/height: calc\(100% - \d+px\)/);
    expect(rule, 'flex does nothing inside .inset-card, which is a block').not.toMatch(/flex:\s*1/);
  });

  it('offers exactly two styles', () => {
    // The old list had province / country / regional / secondary zoom, which
    // all render the same generic backdrop at different zoom factors —
    // indistinguishable in the panel, so the extra entries read as broken
    // rather than as choices. An MCP map-tile locator is listed as a third,
    // current-state-only entry so Satellite can be chosen over it; it cannot be
    // picked from any other state.
    const block = app.slice(app.indexOf('f-inset-mode'), app.indexOf('</select>', app.indexOf('f-inset-mode')));
    const options = [...block.matchAll(/<option value="([^"]+)">([^<]+)</g)].filter((m) => m[1] !== 'tiles').map((m) => m[2]);
    expect(options).toEqual(['Standard', 'Satellite']);
    expect(block).toMatch(/insetStyle\(project\.layout\) === 'tiles' && \(/);
  });

  it('does not offer a basemap picker', () => {
    // The editor still offers the simple Standard/Satellite choice. Remote
    // MCP previews can set an inset basemap without adding a new editor control.
    expect(app).not.toMatch(/f-inset-basemap/);
  });
});

describe('the screen and the export agree on where the tiles are', () => {
  it('uses the same container class on both sides', () => {
    const cls = /SATELLITE_INSET_CLASS = '([^']+)'/.exec(component)?.[1];
    expect(cls, 'the component no longer names its container').toBeTruthy();
    expect(
      exporter.includes(cls),
      `export/renderScene.js does not look for "${cls}" — the inset would export blank`,
    ).toBe(true);
  });

  it('captures tiles rather than re-fetching them', () => {
    // One pipeline, not two. A second tile fetch in the exporter would
    // eventually disagree with what the editor showed.
    expect(exporter).toMatch(/getTileImages\(container\)/);
  });

  it('falls back to the vector locator when there is nothing to capture', () => {
    // Better a province outline than an empty white panel in a client's deck.
    expect(exporter).toMatch(/drawSatelliteInsetCanvas/);
    expect(exporter).toMatch(/Fall through to the vector locator/);
  });

  it('captures the whole overlay pane, not individual shapes', () => {
    // The e2e pixel test proves the SERIALISE-AND-DRAW mechanism works in a
    // browser; this pins that the exporter actually uses it.
    //
    // The previous version took the FIRST path in the pane and drew a rectangle
    // around its bounding box. Correct while the only overlay was one extent
    // rectangle — and silently wrong the moment the jurisdiction outline and
    // marker ring were added, at which point it drew a box around the
    // province's bbox and dropped both of the things worth showing. Every test
    // still passed.
    //
    // Reproducing shapes one at a time invites exactly that, so the rule is:
    // the exporter must not know what the overlays ARE.
    expect(exporter).toMatch(/leaflet-overlay-pane svg/);
    expect(exporter).toMatch(/XMLSerializer/);
    expect(
      /querySelector\('\.leaflet-overlay-pane path'\)/.test(exporter),
      'the exporter is singling out one overlay path again',
    ).toBe(false);
    expect(
      /strokeRect\(/.test(exporter.slice(exporter.indexOf('drawSatelliteInsetCanvas'), exporter.indexOf('async function drawInsetCanvas'))),
      'the inset exporter is approximating an overlay with a rectangle again',
    ).toBe(false);
  });

  it('labels the export the way the preview labels it', () => {
    // A preview reading "British Columbia" exported as "Satellite locator".
    expect(exporter).toMatch(/insetLabel \|\| autoInsetRegion\?\.name \|\| 'Satellite locator'/);
  });
});

describe('the inset shows what is on the map', () => {
  it('measures visible geometry, not trimmed geometry', () => {
    // Same rule as framing and the legend: a removed block must not stretch
    // the locator over ground the user deleted.
    const polygon = (id, x) => ({ type: 'Feature', id, properties: {}, geometry: {
      type: 'Polygon', coordinates: [[[x, 50], [x + .02, 50], [x + .02, 50.02], [x, 50]]],
    } });
    const retained = polygon('retained', -120), removed = polygon('removed', -100);
    const source = { id: 'claims', geojson: { type: 'FeatureCollection', features: [retained, removed] },
      featureOverrides: { [featureKey(removed)]: { hidden: true } } };
    const result = locatorBounds([source]);
    expect(result.contextBounds).toMatchObject({ minLng: -120, maxLng: -119.98 });
    expect(result.markerBounds).toEqual(result.contextBounds);
    expect(source.geojson.features).toHaveLength(2);
  });

  it('keeps tiles as <img> so the exporter can read them', () => {
    // preferCanvas would render tiles the capture cannot find.
    expect(component).toMatch(/preferCanvas: false/);
  });

  it('requests tiles with CORS, or the export canvas is tainted', () => {
    expect(component).toMatch(/crossOrigin: true/);
  });

  it('draws the jurisdiction outline, which is the whole point', () => {
    // Imagery alone cannot say WHERE — one patch of forest looks like any
    // other. The outline supplies the place; the imagery supplies the terrain.
    expect(component).toMatch(/coordinates/);
    expect(component).toMatch(/L\.polyline/);
    // Frames to the jurisdiction, not the claims, or there is nothing to see.
    expect(component).toMatch(/activeRegion\?\.bbox/);
  });

  it('always sets a view, even with no layers', () => {
    // A Leaflet map with no view is not empty, it is unusable, and later calls
    // against it throw.
    expect(component).toMatch(/map\.setView\(/);
  });

  it('reports a failing tile source like every other overlay', () => {
    expect(component).toMatch(/tileerror/);
    expect(component).toMatch(/reportError\(/);
  });
});

describe('the satellite locator survives unmount', () => {
  it('writes the marker to the map container, not the React ref', () => {
    // A resize between React clearing elRef and the cleanup disconnecting the ResizeObserver
    // threw "Cannot read properties of null (reading 'dataset')" on the homepage (Dec 2026).
    expect(component).not.toMatch(/elRef\.current\.dataset/);
    expect(component).toMatch(/map\.getContainer\(\)\.dataset\.marker/);
  });
});
