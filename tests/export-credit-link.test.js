import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { renderSceneToSvg } from '../src/export/renderScene.js';
import { pdfPage } from '../src/export/exportPDF.js';
import { embedCode } from '../src/utils/embedCode.js';
import { CREDIT_TEXT, creditUrl } from '../src/export/creditLink.js';
import { getTemplate } from '../src/templates';

// SEO task 10: the optional "Map: ExplorationMaps" credit, off unless export settings turn it on.
const W = 800, H = 500;
const map = { latLngToContainerPoint: (ll) => ({ x: ll.lng, y: ll.lat }), getSize: () => ({ x: W, y: H }) };
function scene() {
  document.body.innerHTML = '<div class="map-stage"><div class="leaflet-container"><div class="leaflet-tile-pane"></div></div></div>';
  const el = document.querySelector('.map-stage');
  el.getBoundingClientRect = () => ({ left: 0, top: 0, right: W, bottom: H, width: W, height: H, x: 0, y: 0 });
  const layout = { basemap: 'blank', blankBg: '#f0f0f0', showTitle: true, title: 'Star Copper', showNorthArrow: false, showScaleBar: false, legendItems: [] };
  const project = { layers: [], callouts: [], markers: [], layout };
  return { width: W, height: H, layers: [], layout, map, container: el, project, template: getTemplate('technical_results_v2') };
}
const svg = (o) => renderSceneToSvg(scene(), { pixelRatio: 1, embedFonts: false, ...o });

describe('the export credit', () => {
  beforeEach(() => { vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null); });
  afterEach(() => { vi.restoreAllMocks(); });

  it('is off by default: the usual corner mark, no link', async () => {
    const out = await svg({ noWatermark: true });
    expect(out).toContain('>explorationmaps.com</text>');
    expect(out).not.toContain(CREDIT_TEXT);
    expect(out).not.toContain('<a ');
  });

  it('when on, replaces the corner mark with a linked credit, on paid exports too', async () => {
    for (const paidTier of [false, true]) {
      const out = await svg({ noWatermark: true, paidTier, creditLink: true });
      expect(out).toContain(`<a href="https://www.explorationmaps.com/?utm_source=figure&amp;utm_medium=credit"`);
      expect(out).toContain(`>${CREDIT_TEXT}</text></a>`);
      expect(out).not.toContain('>explorationmaps.com</text>');
    }
  });

  it('leaves the large pre-email watermark as it is', async () => {
    const out = await svg({ noWatermark: false, creditLink: true });
    expect(out).toContain('font-weight="bold"');
    expect(out).toContain('>explorationmaps.com</text>');
    expect(out).not.toContain(CREDIT_TEXT);
  });

  it('is clickable in the PDF over where the canvas drew it', () => {
    const calls = [];
    const pdf = { addImage() {}, link: (...a) => calls.push(a) };
    const canvas = { width: 1100, height: 850, toDataURL: () => 'data:', emCreditBox: { x: 1000, y: 830, w: 90, h: 18, url: creditUrl('figure') } };
    pdfPage(pdf, canvas, { w: 11, h: 8.5 });
    expect(calls).toEqual([[10, 8.3, 0.9, 0.18, { url: creditUrl('figure') }]]);
    calls.length = 0;
    pdfPage(pdf, { ...canvas, emCreditBox: undefined }, { w: 11, h: 8.5 });
    expect(calls).toEqual([]);
  });
});

describe('the embed credit', () => {
  it('is off by default and adds one linked line when asked', () => {
    expect(embedCode('abc123', { origin: 'https://x.test' })).not.toContain(CREDIT_TEXT);
    for (const responsive of [true, false]) {
      const code = embedCode('abc123', { origin: 'https://x.test', responsive, credit: true });
      expect(code.match(/Map: ExplorationMaps/g)).toHaveLength(1);
      expect(code).toContain('href="https://www.explorationmaps.com/?utm_source=embed&amp;utm_medium=credit" target="_blank" rel="noopener"');
    }
  });
});
