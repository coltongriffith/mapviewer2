import { beforeEach, describe, expect, it, vi } from 'vitest';
import { shareIdFrom, recoverRequest, review, finish, firstMap, storedRequest, improvePromptMessages } from '../shared/mcpImprove.js';

const db = vi.hoisted(() => ({ saved: [], stored: null, rpcCalls: [] }));

vi.mock('../api/_lib/supabase-server.js', () => ({
  serverSupabase: () => ({
    from: () => {
      const query = { select: () => query, eq: () => query, gt: () => query, order: () => Promise.resolve({ data: [], error: null }) };
      return query;
    },
    rpc: (name, args) => {
      db.rpcCalls.push(name);
      if (name === 'create_shared_map') { db.saved.push(args.p_state); return Promise.resolve({ data: `${'a'.repeat(31)}${db.saved.length}`, error: null }); }
      if (name === 'get_shared_map') return Promise.resolve({ data: args.share_id === db.stored?.id ? db.stored.state : null, error: null });
      return Promise.resolve({ data: false, error: null });
    },
  }),
}));

vi.mock('../api/_lib/map-claims.js', () => ({
  resolveMapClaims: async () => ({
    primary: {
      type: 'FeatureCollection',
      features: ['71071', '71072'].map((n) => ({
        type: 'Feature',
        properties: { TENURE_NUMBER_ID: n, OWNER_NAME: 'Star Copper', FEATURE_AREA_SQM: 10000 },
        geometry: { type: 'Polygon', coordinates: [[[-130, 55], [-129.99, 55], [-129.99, 55.01], [-130, 55.01], [-130, 55]]] },
      })),
    },
    neighbours: { type: 'FeatureCollection', features: [] },
  }),
}));

const { default: handler } = await import('../api/mcp.js');

async function rpc(method, params) {
  const res = {
    statusCode: 200, headers: {},
    setHeader(name, value) { this.headers[String(name).toLowerCase()] = value; return this; },
    status(code) { this.statusCode = code; return this; },
    json(value) { this.body = value; return this; },
    end(value) { this.body = value; return this; },
  };
  await handler({ method: 'POST', url: '/mcp', query: {}, headers: { 'x-forwarded-for': '203.0.113.7', 'mcp-session-id': 'session-improve-abcdefgh' }, body: { jsonrpc: '2.0', id: 1, method, params } }, res);
  return res.body;
}
const call = (name, args) => rpc('tools/call', { name, arguments: args }).then((b) => b.result.structuredContent);

describe('MCP improve this map', () => {
  beforeEach(() => Object.assign(db, { saved: [], stored: null, rpcCalls: [] }));

  it('saves the request with each preview and returns a review that offers an improvement', async () => {
    const out = await call('preview_exploration_map', { search: { query: 'Star Copper' }, jurisdiction: 'bc' });
    expect(db.saved[0].agent.request).toMatchObject({ search: { query: 'Star Copper' }, claim_numbers: ['71071', '71072'] });
    expect(out.review.score).toBeLessThan(7);
    // The first map already follows the house rules; only facts and branding are left.
    expect(out.review.passed).toEqual(expect.arrayContaining(['quiet_basemap', 'inset', 'neighbours_subdued']));
    expect(db.saved[0].layout).toMatchObject({ basemap: 'light_grey', insetMode: 'province_state', title: 'Star Copper' });
    expect(out.review.to_fix.map((c) => c.id)).toEqual(expect.arrayContaining(['title_set', 'facts', 'website']));
    expect(out.review.improve).toMatch(/improve_exploration_map/);
  });

  it('reviews a stored map without making a new one', async () => {
    await call('preview_exploration_map', { claim_numbers: ['71071', '71072'], jurisdiction: 'bc' });
    db.stored = { id: 'b'.repeat(32), state: db.saved[0] };
    const out = await call('improve_exploration_map', { map: `https://www.explorationmaps.com/map/${'b'.repeat(32)}`, review_only: true });
    expect(out.status).toBe('review');
    expect(out.settings.claim_numbers).toEqual(['71071', '71072']);
    expect(out.claims_mapped).toBe(2);
    expect(db.rpcCalls.filter((n) => n === 'create_shared_map')).toHaveLength(1);
  });

  it('rebuilds with the caller\'s facts on the same claims and applies the house fixes', async () => {
    await call('preview_exploration_map', { claim_numbers: ['71071', '71072'], jurisdiction: 'bc', neighbours: { show: false } });
    db.stored = { id: 'c'.repeat(32), state: db.saved[0] };
    const out = await call('improve_exploration_map', {
      map: 'c'.repeat(32),
      title: 'Star Project',
      subtitle: 'Mineral claims, Golden Triangle, British Columbia',
      company: { name: 'Star Copper Corp.' },
      facts_panel: { project: 'Star Project', commodity: 'Copper', claims: 3 },
    });
    const state = db.saved[1];
    expect(state.layout.title).toBe('Star Project');
    expect(state.agent.request.claim_numbers).toEqual(['71071', '71072']);
    expect(state.agent.request.facts_panel.claims).toBe(2);
    expect(state.agent.request.basemap).toBe('light_grey');
    expect(state.agent.request.neighbours.show).toBe(true);
    expect(out.score_before).toBeLessThan(out.review.score);
    expect(out.applied.join(' ')).toMatch(/2 mapped claims/);
    expect(out.improved_from).toMatch(/\/map\/c{32}$/);
  });

  it('says when a map is gone', async () => {
    const body = await rpc('tools/call', { name: 'improve_exploration_map', arguments: { map: 'd'.repeat(32) } });
    expect(body.result.isError).toBe(true);
    expect(body.result.structuredContent.error.code).toBe('MAP_NOT_FOUND');
  });

  it('serves the improve prompt', async () => {
    const list = await rpc('prompts/list', {});
    expect(list.result.prompts[0].name).toBe('improve_exploration_map');
    const got = await rpc('prompts/get', { name: 'improve_exploration_map', arguments: { map: 'https://www.explorationmaps.com/map/x' } });
    expect(got.result.messages[0].content.text).toMatch(/Never invent facts[\s\S]*Map to improve: https:/);
    expect((await rpc('prompts/get', { name: 'nope' })).error.code).toBe(-32602);
  });
});

describe('first map', () => {
  it('fills in the house style and changes nothing that was asked for', () => {
    expect(firstMap({ search: { query: 'x' } })).toMatchObject({ map_type: 'claims', basemap: 'light_grey', include: ['claims', 'roads', 'settlements'], inset: { basemap: 'white' }, neighbours: { max_holders: 4 } });
    expect(firstMap({ map_type: 'investor', include: 'all' })).toMatchObject({ basemap: 'terrain', include: ['claims', 'labels'] });
    const asked = { map_type: 'investor', basemap: 'satellite', basemap_opacity: 1, include: ['claims', 'rail'], inset: { show: false, basemap: 'dark' }, neighbours: { show: false, max_holders: 8 } };
    expect(firstMap(asked)).toEqual(asked);
    expect(firstMap({ basemap: 'satellite' }).basemap_opacity).toBe(0.8);
    expect(firstMap(null)).toBeNull();
  });
});

describe('improve helpers', () => {
  it('reads a share id from a link or a bare id', () => {
    expect(shareIdFrom(`https://www.explorationmaps.com/map/${'A1'.repeat(16)}?download=png`)).toBe('a1'.repeat(16));
    expect(shareIdFrom('e'.repeat(32))).toBe('e'.repeat(32));
    expect(shareIdFrom('https://example.com/other')).toBeNull();
  });

  it('recovers a request from a map saved before requests were stored', () => {
    const state = {
      layout: { title: 'Old Map', primaryLayerId: 'p', companyName: 'Acme', basemap: 'white', insetEnabled: true },
      layers: [{ id: 'p', provenance: { jurisdiction: 'bc' }, geojson: { features: [{ properties: { TENURE_NUMBER_ID: 5 } }] } }],
    };
    expect(recoverRequest(state)).toMatchObject({ title: 'Old Map', jurisdiction: 'bc', claim_numbers: ['5'], company: { name: 'Acme' } });
  });

  it('scores a finished request highly and keeps unverified numbers off the map', () => {
    const good = {
      map_type: 'claims', basemap: 'white', title: 'Star Project', subtitle: 'Mineral claims, Golden Triangle, BC', company: { name: 'Star' },
      branding: { website: 'https://star.example' }, facts_panel: { project: 'Star Project', commodity: 'Copper' }, neighbours: { max_holders: 4 },
    };
    expect(review(good, { logo: true }).score).toBe(10);
    expect(review({ ...good, claims_callout: { fields: { grade: '2.1 g/t Au' } } }).to_fix.map((c) => c.id)).toContain('no_unverified_numbers');
  });

  it('fixes only what needs no new facts', () => {
    const { request, applied } = finish({ map_type: 'claims', basemap: 'satellite', inset: { show: false }, include: ['claims', 'geology'] });
    expect(request).toMatchObject({ basemap: 'light_grey', inset: { show: true }, include: ['claims'] });
    // Left out, so an account's brand kit keeps its own theme.
    expect(request.style).toBeUndefined();
    expect(applied.length).toBeGreaterThan(2);
    expect(request.title).toBeUndefined();
  });

  it('keeps a search\'s claims and drops empty arguments', () => {
    const req = storedRequest({ search: { query: 'x' }, title: undefined }, { features: [{ properties: { TENURE_NUMBER_ID: 1 } }] });
    expect(req).toEqual({ search: { query: 'x' }, claim_numbers: ['1'] });
    expect(improvePromptMessages({}).messages[0].content.text).toMatch(/ask the user/);
  });
});

describe('MCP map card', () => {
  it('serves the map card and links it from the map-making tools', async () => {
    const list = await rpc('resources/list', {});
    const uri = list.result.resources[0].uri;
    expect(uri).toBe('ui://explorationmaps/map-card.html');
    const read = await rpc('resources/read', { uri });
    expect(read.result.contents[0].mimeType).toBe('text/html;profile=mcp-app');
    expect(read.result.contents[0].text).toMatch(/Improve this map/);
    const tools = (await rpc('tools/list', {})).result.tools;
    for (const name of ['preview_exploration_map', 'improve_exploration_map']) {
      expect(tools.find((t) => t.name === name)._meta.ui.resourceUri).toBe(uri);
    }
    expect((await rpc('resources/read', { uri: 'ui://nope' })).error.code).toBe(-32602);
  });
});
