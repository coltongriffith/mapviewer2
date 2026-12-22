// QGIS plugin: "Open in ExplorationMaps" (POST /api/qgis/v1/open) and
// "Watch these claims" (POST /api/qgis/v1/watch).
import { beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import { MAP_BUDGET_BYTES, MAX_FEATURES_PER_LAYER, createOpenHandler, planMap, validateOpenRequest } from '../api/_lib/qgis/open.js';
import { createWatchHandler, watchSummary } from '../api/_lib/qgis/watch.js';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';
import { claimHolder, claimNumber, claimSummary } from '../shared/claimData.js';

const square = (x, y, d = 0.01) => ({ type: 'Polygon', coordinates: [[[x, y], [x + d, y], [x + d, y + d], [x, y + d], [x, y]]] });
const claim = (id, holder = 'Goliath Resources Ltd.', x = -129.8, y = 55.8) => ({
  type: 'Feature', geometry: square(x, y),
  properties: { claim_id: id, holder, claim_name: `GOLD ${id}`, hectares: 420.5, good_to_date: '2027-03-01', title_type: 'Mineral claim', role: 'subject', junk: { nested: true } },
});
const layer = (role, features, name = role) => ({ name, role, features: { type: 'FeatureCollection', features } });
const collars = layer('other', [{ type: 'Feature', geometry: { type: 'Point', coordinates: [-129.79, 55.81] }, properties: { hole: 'GD-24-01', depth: 312.4, obj: { a: 1 } } }], 'Drill collars');
const goodBody = () => ({
  province: 'bc', title: 'Goliath Resources Ltd. – Mineral Claims', holder: 'Goliath Resources Ltd.',
  layers: [layer('subject', [claim('1001'), claim('1002')]), layer('neighbour', [claim('2001', 'Dolly Varden Silver Corporation', -129.7)]), collars],
});

function fakeSupabase({ rpc = {} } = {}) {
  const calls = [];
  const events = [];
  const table = (name) => {
    const api = {
      select() { return api; }, eq() { return api; }, is() { return api; }, gte() { return api; },
      insert(row) { if (name === 'qgis_plugin_events') events.push(row); return api; },
      maybeSingle() { return Promise.resolve({ data: null, error: null }); },
      single() { return Promise.resolve({ data: null, error: null }); },
      then(resolve, reject) { return Promise.resolve({ data: null, count: 0, error: null }).then(resolve, reject); },
    };
    return api;
  };
  return {
    calls, events, from: table,
    rpc(name, args) {
      calls.push({ name, args });
      if (name === 'check_rate_limit') return Promise.resolve({ data: false, error: null });
      const answer = rpc[name];
      return Promise.resolve(typeof answer === 'function' ? answer(args) : (answer || { data: null, error: null }));
    },
    auth: { admin: { getUserById: () => Promise.resolve({ data: { user: { email: 'geo@junior.ca' } } }) } },
  };
}

let ip = 0;
function call(handler, { method = 'POST', body } = {}) {
  ip += 1;
  const out = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(name, value) { out.headers[name.toLowerCase()] = value; return res; },
    status(code) { out.status = code; return res; },
    json(value) { out.body = value; return value; },
    end(value) { out.body = value ?? out.body; return value; },
  };
  const req = { method, query: {}, body, url: '/api/qgis/v1/x', headers: { 'x-real-ip': `198.51.100.${ip % 250}`, 'x-em-install': 'install-1', 'x-em-plugin': '0.2.0' } };
  return Promise.resolve(handler(req, res)).then(() => out);
}
const authed = async () => ({ ok: true, apiKey: { id: 'key-1', userId: 'u1', name: 'QGIS plugin', scopes: ['maps:create'] } });

describe('open request', () => {
  it('accepts claims and the user\'s own layers, and drops features without usable geometry', () => {
    const body = goodBody();
    body.layers[0].features.features.push({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [[[999, 999]]] }, properties: {} });
    const checked = validateOpenRequest(body);
    expect(checked.ok).toBe(true);
    expect(checked.value.groups.subject[0].features).toHaveLength(2);
    expect(checked.value.groups.other[0].name).toBe('Drill collars');
  });

  it('refuses what it cannot map', () => {
    const bad = (change) => { const body = goodBody(); change(body); return validateOpenRequest(body).ok; };
    expect(bad((b) => { b.province = 'zz'; })).toBe(false);
    expect(bad((b) => { b.title = '  '; })).toBe(false);
    expect(bad((b) => { b.layers = []; })).toBe(false);
    expect(bad((b) => { b.layers[0].role = 'boss'; })).toBe(false);
    expect(bad((b) => { b.layers[0].features.features.push({ type: 'Feature', geometry: { type: 'Point', coordinates: [-129, 55] }, properties: {} }); })).toBe(false);
    expect(bad((b) => { b.layers = Array.from({ length: 8 }, () => collars); })).toBe(false);
    expect(bad((b) => { b.layers[0].features.features = Array.from({ length: MAX_FEATURES_PER_LAYER + 1 }, (_, i) => claim(String(i))); })).toBe(false);
  });

  it('hands claims to the editor under the names it reads, without the plugin\'s extras', () => {
    const plan = planMap(validateOpenRequest(goodBody()).value);
    const first = plan.primary.features[0];
    expect(claimNumber(first)).toBe('1001');
    expect(claimHolder(first)).toBe('Goliath Resources Ltd.');
    expect(claimSummary(first)).toMatchObject({ claim_name: 'GOLD 1001', good_to_date: '2027-03-01', area_hectares: 420.5 });
    expect(first.properties).not.toHaveProperty('junk');
    expect(first.properties).not.toHaveProperty('role');
    expect(plan.neighbours.features).toHaveLength(1);
    expect(plan.extraLayers[0].geojson.features[0].properties).toEqual({ hole: 'GD-24-01', depth: 312.4 });
  });

  it('makes every claim the map when an extent search has no subject', () => {
    const body = goodBody();
    body.layers = [layer('neighbour', [claim('2001', 'A'), claim('2002', 'B')])];
    const plan = planMap(validateOpenRequest(body).value);
    expect(plan.primary.features).toHaveLength(2);
    expect(plan.neighbours).toBeNull();
  });

  it('leaves neighbours out, with a note, when they would push the map over the save limit', () => {
    const body = goodBody();
    const ring = Array.from({ length: 400 }, (_, i) => [-129.7 + Math.cos(i / 63.6) * 0.01, 55.8 + Math.sin(i / 63.6) * 0.01]);
    ring.push(ring[0]);
    body.layers[1].features.features = Array.from({ length: 300 }, (_, i) => ({ ...claim(`n${i}`, 'Other holder'), geometry: { type: 'Polygon', coordinates: [ring] } }));
    const plan = planMap(validateOpenRequest(body).value);
    expect(JSON.stringify(body.layers[1]).length).toBeGreaterThan(MAP_BUDGET_BYTES);
    expect(plan.neighbours).toBeNull();
    expect(plan.tooLarge).toBe(false);
    expect(plan.warnings[0]).toMatch(/Neighbouring claims were left out/);
  });
});

describe('map builder with extra layers', () => {
  it('adds the user\'s layers after the claims without changing a map that has none', () => {
    const input = { map_type: 'claims', title: 'T', jurisdiction: 'bc', include: [], company: { name: 'Goliath' }, search: { query: 'Goliath' } };
    const featureCollection = { type: 'FeatureCollection', features: [claim('1')] };
    const plain = createAgentMapProject(input, { featureCollection });
    const withExtra = createAgentMapProject(input, { featureCollection, extraLayers: [{ name: 'Drill collars', geojson: collars.features }, { name: 'Empty', geojson: { type: 'FeatureCollection', features: [] } }] });
    expect(plain.layers).toHaveLength(1);
    expect(withExtra.layers.map((l) => l.name)).toEqual(['Goliath', 'Drill collars']);
    expect(withExtra.layers[1]).toMatchObject({ type: 'points', role: 'drillholes', dataSource: 'upload', focus: false });
    expect(withExtra.layout.primaryLayerId).toBe(withExtra.layers[0].id);
  });
});

describe('open endpoint', () => {
  let sb;
  const created = { data: { project_id: '3f0c6f0e-58a5-4c0c-9d53-0f5d4b9f1a11', share_id: 'abc123' }, error: null };
  beforeEach(() => { sb = fakeSupabase({ rpc: { create_agent_project_and_share: created } }); });
  const handler = (auth = authed) => createOpenHandler({ supabase: () => sb, authenticate: auth });

  it('saves the map in the account and answers with the editor link', async () => {
    const out = await call(handler(), { body: goodBody() });
    expect(out.status).toBe(201);
    expect(out.body).toMatchObject({ id: created.data.project_id, claims: 2, layers: 1, neighbours: 1, warnings: [] });
    expect(out.body.editor_url).toMatch(/\/\?project=3f0c6f0e-58a5-4c0c-9d53-0f5d4b9f1a11&utm_source=qgis$/);
    expect(out.body.share_url).toMatch(/\/map\/abc123$/);
    const save = sb.calls.find((c) => c.name === 'create_agent_project_and_share').args;
    expect(save).toMatchObject({ p_user_id: 'u1', p_api_key_id: 'key-1', p_name: 'Goliath Resources Ltd. – Mineral Claims' });
    expect(save.p_payload.layers.map((l) => l.name)).toEqual(['Neighbouring claims', 'Goliath Resources Ltd.', 'Drill collars']);
    expect(save.p_payload.layout).toMatchObject({ title: 'Goliath Resources Ltd.', basemap: 'light_grey', insetMode: 'province_state' });
    expect(save.p_payload.callouts[0]).toMatchObject({ text: 'Goliath Resources Ltd.', subtext: '2 claims · 841 ha' });
    expect(save.p_payload.agent.request).toMatchObject({ map_type: 'claims', claim_numbers: ['1001', '1002'] });
    expect(save.p_payload.layers[1].provenance.source).toBe('BC Mineral Titles Online');
    expect(sb.events.at(-1)).toMatchObject({ event: 'open_map', status: 'ok', user_id: 'u1', province: 'bc', email_domain: 'junior.ca' });
  });

  it('uses the account\'s only brand kit', async () => {
    const from = sb.from;
    const kit = { id: 'k', name: 'Goliath', is_default: false, config: { accentColor: '#112233', logo: 'data:image/png;base64,AA==' } };
    sb.from = (name) => {
      if (name !== 'templates') return from(name);
      const api = { select: () => api, eq: () => api, maybeSingle: async () => ({ data: kit }), then: (ok) => Promise.resolve({ data: [kit], error: null }).then(ok) };
      return api;
    };
    await call(handler(), { body: goodBody() });
    const map = sb.calls.find((c) => c.name === 'create_agent_project_and_share').args.p_payload;
    expect(map.layout).toMatchObject({ accentColor: '#112233', logo: kit.config.logo, title: 'Goliath Resources Ltd.' });
    expect(map.layers[1].style.fill).toBe('#112233');
  });

  it('explains the saved-map limit instead of failing silently', async () => {
    sb = fakeSupabase({ rpc: { create_agent_project_and_share: { data: null, error: { message: 'PROJECT_LIMIT: free plan allows 2 cloud projects' } } } });
    const out = await call(handler(), { body: goodBody() });
    expect(out.status).toBe(402);
    expect(out.body.error.code).toBe('PROJECT_LIMIT');
    expect(out.body.error.message).toMatch(/Delete one|upgrade/);
    expect(sb.events.at(-1)).toMatchObject({ event: 'open_map', status: 'project_limit' });
  });

  it('needs a key, a valid body and an enabled province', async () => {
    const noKey = await call(handler(async () => ({ ok: false, status: 401, code: 'UNAUTHORIZED', message: 'x' })), { body: goodBody() });
    expect(noKey.status).toBe(401);
    expect(noKey.body.error.message).toMatch(/Sign in from the plugin settings/);
    expect((await call(handler(), { body: { province: 'bc' } })).status).toBe(400);
    expect((await call(handler(), { body: { ...goodBody(), province: 'on' } })).body.error.code).toBe('PROVINCE_DISABLED');
    expect((await call(handler(), { method: 'GET' })).status).toBe(405);
    expect(sb.calls.some((c) => c.name === 'create_agent_project_and_share')).toBe(false);
  });
});

describe('watch endpoint', () => {
  const result = { added: 3, already_present: 0, skipped_over_limit: 2, skipped_unknown: 0, not_in_registry: 1, current_total: 3, max_monitored_tenures: 3, alert_offsets: [1, 90, 30], alerts_paused: false, has_recipient: true };
  let sb;
  beforeEach(() => { sb = fakeSupabase({ rpc: { qgis_watch_claims: { data: result, error: null } } }); });
  const handler = (auth = authed) => createWatchHandler({ supabase: () => sb, authenticate: auth });

  it('adds the claims for the account behind the key and says what happened', async () => {
    const out = await call(handler(), { body: { province: 'BC', claim_ids: ['1001', '1002', '1002', 1003, '1004', '1005', '9999'] } });
    expect(out.status).toBe(200);
    expect(sb.calls.find((c) => c.name === 'qgis_watch_claims').args).toEqual({ p_user: 'u1', p_numbers: ['1001', '1002', '1003', '1004', '1005', '9999'] });
    expect(out.body).toMatchObject({ added: 3, over_limit: 2, not_in_registry: 1, plan_limit: 3, alert_days: [1, 90, 30] });
    expect(out.body.message).toMatch(/Watching 3 more claims\./);
    expect(out.body.message).toMatch(/2 not added: your plan watches 3 claims/);
    expect(out.body.message).toMatch(/90, 30, 1 days before/);
    expect(out.body.manage_url).toMatch(/\/tenure-monitor/);
    expect(sb.events.at(-1)).toMatchObject({ event: 'watch', status: 'capped', user_id: 'u1' });
  });

  it('covers British Columbia only and checks the claim numbers', async () => {
    expect((await call(handler(), { body: { province: 'on', claim_ids: ['1'] } })).body.error.code).toBe('PROVINCE_UNSUPPORTED');
    expect((await call(handler(), { body: { province: 'bc', claim_ids: [] } })).status).toBe(400);
    expect((await call(handler(), { body: { province: 'bc', claim_ids: ['1; drop table'] } })).status).toBe(400);
    expect((await call(handler(), { body: { province: 'bc', claim_ids: Array.from({ length: 1001 }, (_, i) => String(i)) } })).status).toBe(400);
    expect(sb.calls.some((c) => c.name === 'qgis_watch_claims')).toBe(false);
  });

  it('reports the monitor being unavailable rather than pretending', async () => {
    sb = fakeSupabase({ rpc: { qgis_watch_claims: { data: null, error: { message: 'function does not exist' } } } });
    const out = await call(handler(), { body: { province: 'bc', claim_ids: ['1001'] } });
    expect(out.status).toBe(503);
    expect(sb.events.at(-1)).toMatchObject({ event: 'watch', status: 'failed' });
  });

  it('words the outcome for each case', () => {
    const s = (over) => watchSummary({ ...result, skipped_over_limit: 0, not_in_registry: 0, ...over }, 'M', 'U');
    expect(s({ added: 1 })).toBe('Watching 1 more claim. Emails go out 90, 30, 1 days before a good-to date. Manage at M');
    expect(s({ added: 0, already_present: 4 })).toMatch(/^4 were already on your watchlist\./);
    expect(s({ added: 0 })).toMatch(/^None of these claims could be added\./);
    expect(s({ alerts_paused: true })).toMatch(/Alerts are paused/);
    expect(s({ has_recipient: false })).toMatch(/No email address is set/);
  });
});

describe('wiring and migration', () => {
  it('routes both through the existing function', () => {
    const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    for (const name of ['open', 'watch']) {
      expect(config.rewrites.find((r) => r.source === `/api/qgis/v1/${name}`).destination).toBe(`/api/agent?action=qgis-${name}`);
      expect(fs.readFileSync('api/agent.js', 'utf8')).toContain(`'qgis-${name}'`);
    }
  });

  it('keeps the watch function to the service role and scoped to one transaction', () => {
    const sql = fs.readFileSync('supabase/migrations/20261216100000_qgis_open_and_watch.sql', 'utf8');
    expect(sql).toMatch(/revoke all on function public\.qgis_watch_claims\(uuid, text\[\]\) from public, anon, authenticated;/);
    expect(sql).toMatch(/grant execute on function public\.qgis_watch_claims\(uuid, text\[\]\) to service_role;/);
    // is_local = true on every identity setting: nothing outlives the call.
    const settings = sql.match(/set_config\([^;]+;/g);
    expect(settings).toHaveLength(3);
    for (const line of settings) expect(line).toMatch(/, true\);$/);
    expect(sql).toMatch(/'open_map', 'watch'/);
  });
});
