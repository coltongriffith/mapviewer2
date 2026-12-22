import { describe, expect, it } from 'vitest';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';
import { claimGroups } from '../shared/claimData.js';

const fc = {
  type: 'FeatureCollection',
  features: [
    {
      type: 'Feature',
      properties: { OWNER_NAME: 'Example Mining Corp', TAG_NUMBER: '123456' },
      geometry: {
        type: 'Polygon',
        coordinates: [[[-120, 50], [-119.9, 50], [-119.9, 50.1], [-120, 50.1], [-120, 50]]],
      },
    },
  ],
  meta: { provider: 'fixture' },
};

const claimAt = (id, holder, lng, lat, d = 0.02) => ({ type: 'Feature', properties: { TENURE_NUMBER_ID: id, OWNER_NAME: holder, AREA_IN_HECTARES: 100 }, geometry: { type: 'Polygon', coordinates: [[[lng, lat], [lng + d, lat], [lng + d, lat + d], [lng, lat + d], [lng, lat]]] } });
const collect = (...features) => ({ type: 'FeatureCollection', features });
const claimsInput = (extra) => ({ map_type: 'claims', title: 'Star', jurisdiction: 'bc', search: { query: 'Star' }, include: ['claims'], basemap: 'light_grey', neighbours: { label_holders: true, max_holders: 4 }, ...extra });

describe('claim areas', () => {
  it('measures distance the same way north to south as east to west', () => {
    // 11 km apart on one meridian is one area; 40 km apart is two.
    expect(claimGroups([claimAt('a', 'S', -130, 57), claimAt('b', 'S', -130, 57.1)])).toHaveLength(1);
    expect(claimGroups([claimAt('a', 'S', -130, 57), claimAt('b', 'S', -130, 57.36)])).toHaveLength(2);
    expect(claimGroups([claimAt('a', 'S', -130, 57), claimAt('b', 'S', -130.25, 57)])).toHaveLength(1);
    expect(claimGroups([claimAt('a', 'S', -130, 57), claimAt('b', 'S', -130.7, 57)])).toHaveLength(2);
  });
});

describe('house style', () => {
  it('frames the largest of several areas and keeps the rest on the map', () => {
    const featureCollection = collect(claimAt('far', 'Star', -120, 50), claimAt('a', 'Star', -130, 57), claimAt('b', 'Star', -130.02, 57));
    const map = createAgentMapProject(claimsInput(), { featureCollection, focusMainArea: true });
    expect(map.layers.map((l) => [l.focus, l.geojson.features.length])).toEqual([[false, 1], [undefined, 2]]);
    expect(map.layout.primaryLayerId).toBe(map.layers[1].id);
    expect(map.callouts[0]).toMatchObject({ text: 'Star', subtext: '2 claims · 200 ha' });
    // Asked for by number, or by the caller's choice: all of it is the subject.
    expect(createAgentMapProject(claimsInput(), { featureCollection }).layers).toHaveLength(1);
  });

  it('names neighbours on their own ground, companies first, and reads their names normally', () => {
    const neighbours = collect(
      claimAt('n1', 'GREIG, CHARLES JAMES', -130.1, 57.05), claimAt('n2', 'GREIG, CHARLES JAMES', -130.12, 57.05),
      claimAt('n3', 'KSM MINING ULC', -129.9, 57), claimAt('n4', 'PRETIUM RESOURCES LTD.', -130, 57.1), claimAt('n5', 'ON TOP INC.', -130.001, 57.001),
    );
    const map = createAgentMapProject(claimsInput({ neighbours: { label_holders: true, max_holders: 2 } }), { featureCollection: collect(claimAt('a', 'Star', -130, 57)), neighbours });
    expect(map.callouts.slice(1).map((c) => c.text)).toEqual(['KSM Mining ULC', 'Pretium Resources Ltd.']);
  });

  it('lists the property first in the legend and keeps disclaimers off the figure', () => {
    const map = createAgentMapProject(claimsInput(), { featureCollection: collect(claimAt('a', 'Star', -130, 57)), neighbours: collect(claimAt('n', 'B Ltd.', -129.9, 57)), source: 'BC Mineral Titles' });
    expect(map.layout.legendOrder).toEqual([map.layers[1].id, map.layers[0].id]);
    expect(map.layout.footerText).toMatch(/^Data: BC Mineral Titles · \d{4}-\d\d-\d\d$/);
  });
});

describe('agent map builder', () => {
  it('creates a normal ExplorationMaps project payload', () => {
    const project = createAgentMapProject({
      map_type: 'claims',
      title: 'Copper Creek Project',
      subtitle: null,
      jurisdiction: 'bc',
      search: { type: 'company', query: 'Example Mining Corp' },
      location: { bbox: null },
      include: ['claims', 'roads', 'settlements', 'rail'],
      style: 'investor_clean',
      company: { name: 'Example Mining Corp' },
    }, {
      featureCollection: fc,
      source: 'BC Mineral Titles',
    });

    expect(project.layout.title).toBe('Copper Creek Project');
    expect(project.layout.mode).toBe('regional_claims');
    expect(project.layout.themeId).toBe('investor_clean');
    expect(project.layout.referenceOverlays.context).toBe(true);
    expect(project.layout.referenceOverlays.rail).toBe(true);
    expect(project.layers).toHaveLength(1);
    expect(project.layers[0].role).toBe('claims');
    expect(project.layers[0].geojson.features).toHaveLength(1);
    expect(project.layers[0].provenance.source).toBe('BC Mineral Titles');
    expect(project.layout.primaryLayerId).toBe(project.layers[0].id);
  });

  it('styles drill input as a drillhole layer', () => {
    const drill = {
      type: 'FeatureCollection',
      features: [{ type: 'Feature', properties: { hole: 'DDH-01' }, geometry: { type: 'Point', coordinates: [-120, 50] } }],
    };
    const project = createAgentMapProject({
      map_type: 'drill',
      title: 'Drill Results',
      jurisdiction: 'bc',
      search: { type: 'company', query: null },
      location: { bbox: null },
      include: ['roads'],
      style: 'technical_sharp',
      company: { name: null },
      data: { role: 'drillholes', source_name: 'Company drill collars', geojson: drill },
    }, { featureCollection: drill, source: 'Company drill collars' });

    expect(project.layout.mode).toBe('drill_plan');
    expect(project.layers[0].role).toBe('drillholes');
    expect(project.layers[0].type).toBe('points');
  });

  it('applies the existing infrastructure template/mode', () => {
    const project = createAgentMapProject({
      map_type: 'infrastructure',
      title: 'Access Map',
      jurisdiction: 'bc',
      search: { type: 'company', query: 'Example Mining Corp' },
      location: { bbox: null },
      include: ['claims', 'roads', 'settlements', 'geology'],
      style: 'investor_clean',
      company: { name: null },
    }, { featureCollection: fc });

    expect(project.layout.mode).toBe('access_location');
    expect(project.layout.referenceOverlays.context).toBe(true);
    expect(project.layout.referenceOverlays.geology).toBe(true);
  });
});
