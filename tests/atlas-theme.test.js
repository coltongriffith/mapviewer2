import { describe, it, expect } from 'vitest';
import { THEME_TOKENS, getThemeTokens } from '../src/utils/themeTokens.js';
import { TEMPLATE_THEMES, CALLOUT_TYPES, DEFAULT_THEME_ID, createInitialProjectState, mapTypeOf, MAP_TYPES } from '../shared/projectState.js';
import { studioOn, atlasOn, atlasLockupLogo, studioZoneSizes, atlasTitleRows } from '../src/utils/studioLayout.js';
import { atlasTitlePrims, titleCardPrims, scaleCardPrims, studioNorthStyle, labelHalo, paintSvg, atlasPalette } from '../src/utils/studioCards.js';
import { northArrowShapes } from '../src/utils/northArrowGeometry.js';
import { tagBoxSize, tagCalloutPrims, TAG_INK } from '../src/utils/tagCallout.js';
import { estimateBox } from '../src/utils/calloutLayout.js';
import { legendGroupedOf, groupLegendItems } from '../src/utils/legendCustomization.js';
import { renderLegendSvg } from '../src/export/renderScene.js';
import { fxScene, pillsFor } from '../src/utils/geoStyle.js';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';

// Atlas: the default 2D look for new maps and MCP previews. A title lockup (logo badge, dark company tab, accent
// project pill, spaced subtitle), tinted legend group strips, a round badge north arrow, a segmented plate scale
// bar, "tag" result callouts and claim names as pills. It draws with the Studio card primitives, so the stage and
// every exporter share one layout.

const atlas = (extra = {}) => ({
  ...createInitialProjectState().layout, themeId: 'atlas', legendItems: [],
  title: 'Kestrel Project', subtitle: 'District claims', studio: { kicker: 'Demo Uranium' }, ...extra,
});
const LOGO = 'data:image/png;base64,iVBORw0KGgo=';
const inside = (b, x, y, pad = 0.5) => x >= b.x - pad && x <= b.x + b.w + pad && y >= b.y - pad && y <= b.y + b.h + pad;

describe('Atlas theme registration and defaults', () => {
  it('is the first theme offered, with a full token set', () => {
    expect(Object.keys(TEMPLATE_THEMES)[0]).toBe('atlas');
    expect(getThemeTokens('atlas')).toBe(THEME_TOKENS.atlas);
    expect(Object.keys(THEME_TOKENS.atlas).sort()).toEqual(Object.keys(THEME_TOKENS.investor_clean).sort());
    expect(THEME_TOKENS.atlas.panelShadow).toBe('none');
  });

  it('new maps start in Atlas; saved maps in the old theme keep their map type', () => {
    expect(DEFAULT_THEME_ID).toBe('atlas');
    expect(createInitialProjectState().layout.themeId).toBe('atlas');
    const claims = MAP_TYPES.claims;
    expect(mapTypeOf({ templateId: claims.templateId, mode: claims.mode, themeId: 'atlas' })).toBe('claims');
    expect(mapTypeOf({ templateId: claims.templateId, mode: claims.mode, themeId: 'investor_clean' })).toBe('claims');
  });

  it('runs on the Studio card system on the standard template only', () => {
    expect(studioOn(atlas())).toBe(true);
    expect(atlasOn(atlas())).toBe(true);
    expect(atlasOn(atlas({ templateId: 'side_panel' }))).toBe(false);
    expect(atlasOn({ ...atlas(), themeId: 'studio' })).toBe(false);
    expect(labelHalo(atlas())).toBeTruthy();
  });

  it('groups the legend by default; a map that chose otherwise keeps its choice', () => {
    expect(legendGroupedOf(atlas())).toBe(true);
    expect(legendGroupedOf(atlas({ legendGrouped: false }))).toBe(false);
    expect(legendGroupedOf({ themeId: 'investor_clean' })).toBe(false);
    const items = [{ id: 'a', label: 'Own', role: 'claims' }, { id: 'b', label: 'Fault', role: 'faults_structures' }];
    expect(groupLegendItems(items, atlas()).every((g) => g.heading)).toBe(true);
  });
});

describe('Atlas title lockup', () => {
  const box = (l) => ({ x: 20, y: 20, w: atlasTitleRows(l).width, h: atlasTitleRows(l).height });

  it('puts the company in the tab, the project in the pill and the subtitle in spaced caps, all in the card', () => {
    const l = atlas();
    const b = box(l);
    const prims = titleCardPrims(l, b);
    expect(prims).toEqual(atlasTitlePrims(l, b));
    const role = (r) => prims.find((p) => p.role === r);
    expect(role('kicker').s).toBe('DEMO URANIUM');
    expect(role('kicker').fill).toBe('#ffffff');
    // "PROJECT" is set light after the bold project name.
    expect(role('title').s).toBe('KESTREL');
    expect(role('title-suffix').s).toBe('PROJECT');
    expect(role('title-suffix').x).toBeGreaterThan(role('title').x);
    expect(role('subtitle').s).toBe('DISTRICT CLAIMS');
    expect(role('subtitle').fill).toBe(atlasPalette(l).deep);
    for (const p of prims.filter((q) => q.t === 'text')) expect(inside(b, p.x, p.y)).toBe(true);
    // No logo: a badge in the tab colour with a mark, and no image.
    expect(prims.some((p) => p.t === 'image')).toBe(false);
  });

  it('carries the logo in the round badge (contained, clipped to the circle) and drops the logo zone', () => {
    const l = atlas({ logo: LOGO });
    expect(atlasLockupLogo(l)).toBe(true);
    const img = atlasTitlePrims(l, box(l)).find((p) => p.t === 'image');
    expect(img).toMatchObject({ href: LOGO, fit: 'contain', role: 'logo' });
    expect(img.r).toBeGreaterThan(0);
    expect(studioZoneSizes(l, 600).logo).toEqual([0, 0]);
    expect(studioZoneSizes(atlas(), 600).logo).toBeUndefined();
    expect(atlasLockupLogo(atlas({ logo: LOGO, showTitle: false }))).toBe(false);
  });

  it('sizes the title zone to the lockup, never wider than the template gives', () => {
    const l = atlas();
    const [w, h] = studioZoneSizes(l, 900).title;
    expect(h).toBe(atlasTitleRows(l).height);
    expect(w).toBeLessThanOrEqual(900);
    expect(studioZoneSizes(l, 300).title[0]).toBe(300);
  });
});

describe('Atlas scale bar and north arrow', () => {
  it('draws a four-segment dark/white bar labelled 0, half and the end with its unit', () => {
    const prims = scaleCardPrims(atlas(), { x: 0, y: 0, w: 220, h: 48 }, { metresPerPx: 50 });
    const segs = prims.filter((p) => p.t === 'rect' && p.h === 6 && p.fill);
    expect(segs).toHaveLength(4);
    expect(segs.map((s) => s.fill)).toEqual([TAG_INK, '#ffffff', TAG_INK, '#ffffff']);
    const labels = prims.filter((p) => p.role === 'scale-label').map((p) => p.s);
    expect(labels[0]).toBe('0');
    expect(labels[2]).toMatch(/ k?m$/);
    // The plate hugs the bar rather than filling the zone.
    expect(prims[0].w).toBeLessThanOrEqual(220);
  });

  it('defaults the north arrow to the round badge', () => {
    expect(studioNorthStyle(atlas())).toBe('badge');
    expect(studioNorthStyle(atlas({ northArrowStyle: 'rose' }))).toBe('rose');
    expect(studioNorthStyle({ themeId: 'studio' })).toBe('rose');
    const shapes = northArrowShapes('badge', 90, 100);
    expect(shapes.some((s) => s.kind === 'circle')).toBe(true);
    expect(shapes.find((s) => s.kind === 'text')?.value).toBe('N');
  });
});

describe('Atlas legend', () => {
  it('sets each group heading on a tinted strip in the export, as the editor draws it', () => {
    const items = [{ id: 'a', label: 'Demo Uranium', group: 'Property' }, { id: 'b', label: 'Trend', group: 'Reference' }];
    const scene = (layout) => ({ width: 1600, height: 1000, template: { id: 'technical_results_v2' }, project: { layout, layers: [] } });
    const svg = renderLegendSvg(scene(atlas({ legendItems: items })), 1, []);
    const strip = 'width="280" height="18" rx="3" fill="#2f8f95" fill-opacity="0.26"';
    expect(svg).toContain(strip);
    expect((svg.match(/fill="#2f8f95" fill-opacity="0.26"/g) || []).length).toBe(2);
    expect(svg).toContain('>PROPERTY</text>');
    expect(svg).toContain('>REFERENCE</text>');
    const plain = renderLegendSvg(scene({ ...atlas({ legendItems: items }), themeId: 'investor_clean' }), 1, []);
    expect(plain).not.toContain('fill="#2f8f95" fill-opacity="0.26"');
  });
});

describe('Tag callout', () => {
  const c = { type: 'tag', text: '5.38% U₃O₈', subtext: 'ks-1070\nsecond line', style: {} };

  it('is offered as a callout type and sizes its card from the result', () => {
    expect(CALLOUT_TYPES.tag).toBeTruthy();
    const size = tagBoxSize(c);
    expect(estimateBox(c)).toMatchObject(size);
    expect(tagBoxSize({ ...c, text: '5.38% U₃O₈ over 4.2 m' }).width).toBeGreaterThan(size.width);
  });

  it('draws a cased elbow leader with a dot, the bold result and the ID tag over the top edge', () => {
    const { width, height } = tagBoxSize(c);
    const placed = { ...c, left: 200, top: 100, width, height, anchorPx: { x: 120, y: 260 } };
    const { leader, card } = tagCalloutPrims(placed, {});
    expect(leader[0]).toMatchObject({ t: 'pline', stroke: '#ffffff' });
    expect(leader[1]).toMatchObject({ t: 'pline', stroke: TAG_INK });
    expect(leader[0].pts).toHaveLength(3);
    expect(leader[2]).toMatchObject({ t: 'circle', cx: 120, cy: 260 });
    expect(card[0]).toMatchObject({ t: 'rect', fill: '#ffffff', stroke: TAG_INK });
    expect(card.find((p) => p.role === 'tag-value')).toMatchObject({ s: '5.38% U₃O₈', weight: 800 });
    const id = card.find((p) => p.role === 'tag-id');
    expect(id.s).toBe('KS-1070');
    const tagRect = card[2];
    expect(tagRect.y).toBeLessThan(placed.top);
    expect(tagRect.y + tagRect.h).toBeGreaterThan(placed.top);
    // Straight leader on request.
    expect(tagCalloutPrims({ ...placed, style: { leaderShape: 'straight' } }).leader[0].pts).toHaveLength(2);
    // It paints to SVG without errors.
    expect(paintSvg([...leader, ...card], 1, [])).toContain('KS-1070');
  });
});

describe('Area-label pills', () => {
  const view = (extra = {}) => ({ pt: (lng, lat) => [lng * 10, -lat * 10], world: (lng, lat) => [lng, -lat], k: 10, W: 1000, H: 800, obstacles: [], family: 'Inter', ...extra });
  const claim = (id, label = {}) => ({
    id, name: 'Neighbour A', role: 'claims',
    geojson: { features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[0, 0], [40, 0], [40, -20], [0, -20], [0, 0]]] } }] },
    style: { fill: '#c9b48f', stroke: '#8c7550' }, fx: { label: { on: true, ...label } },
  });
  const entry = (layer) => ({ layer, features: layer.geojson.features, styleOf: () => layer.style });
  const pillOf = (out) => out.labels.find((p) => p.t === 'pill');

  it('Atlas draws neighbour claim names as pills in the stroke colour; the primary claims stay plain', () => {
    const pills = pillsFor({ themeId: 'atlas', primaryLayerId: 'own' });
    expect(pillsFor({ themeId: 'investor_clean' })).toBe(null);
    const out = fxScene([entry(claim('nA'))], view({ pills }));
    expect(pillOf(out)).toMatchObject({ fill: '#8c7550', stroke: '#ffffff' });
    expect(out.labels.find((p) => p.t === 'glyphs' && p.role === 'area-label').fill).toBe('#ffffff');
    expect(pillOf(fxScene([entry(claim('own'))], view({ pills })))).toBeUndefined();
  });

  it('a layer label can turn the pill on or off whatever the theme', () => {
    expect(pillOf(fxScene([entry(claim('x', { pill: true }))], view()))).toBeTruthy();
    const pills = pillsFor({ themeId: 'atlas', primaryLayerId: 'own' });
    expect(pillOf(fxScene([entry(claim('nA', { pill: false }))], view({ pills })))).toBeUndefined();
  });
});

describe('Agent and MCP maps in Atlas', () => {
  const fc = { type: 'FeatureCollection', features: [{ type: 'Feature', properties: {}, geometry: { type: 'Polygon', coordinates: [[[-121, 50.6], [-120.95, 50.6], [-120.95, 50.63], [-121, 50.6]]] } }] };
  const input = (extra = {}) => ({
    map_type: 'claims', title: 'Kestrel Project', subtitle: null, jurisdiction: 'bc',
    search: { type: 'company', query: 'Demo Uranium' }, location: { bbox: null }, include: ['claims'],
    company: { name: 'Demo Uranium' }, ...extra,
  });

  it('uses Atlas with the company in the kicker tab and the project as the title', () => {
    const { layout } = createAgentMapProject(input(), { featureCollection: fc, source: 'BC Mineral Titles' });
    expect(layout.themeId).toBe('atlas');
    expect(layout.studio.kicker).toBe('Demo Uranium');
    expect(layout.title).toBe('Kestrel Project');
    expect(layout.subtitle).toMatch(/British Columbia/);
  });

  it('keeps another named style as it was', () => {
    const { layout } = createAgentMapProject(input({ style: 'investor_clean' }), { featureCollection: fc, source: 'BC Mineral Titles' });
    expect(layout.themeId).toBe('investor_clean');
    expect(layout.studio?.kicker).toBeUndefined();
  });
});
