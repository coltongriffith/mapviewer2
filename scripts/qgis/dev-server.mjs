// Local stand-in for the QGIS plugin API, for plugin development and QA.
//
//   node scripts/qgis/dev-server.mjs            # http://127.0.0.1:8787
//   EXPLORATIONMAPS_API_BASE=http://127.0.0.1:8787 qgis
//
// The real handlers run unchanged, so claim searches go to the live public
// registries. Only Supabase is faked (an in-process PostgREST lookalike), with
// two test keys printed at start: one on the Free plan, one on Pro. No
// production data or credentials are involved.
import http from 'node:http';
import { createHash, randomUUID } from 'node:crypto';

const API_PORT = Number(process.env.PORT || 8787);
const DB_PORT = API_PORT + 1;
export const TEST_KEYS = {
  free: 'em_live_devfree_0000000000000000000000000000',
  pro: 'em_live_devpro_00000000000000000000000000000',
};
const sha = (token) => createHash('sha256').update(token, 'utf8').digest('hex');
const KEYS = [
  { id: '00000000-0000-4000-8000-000000000001', user_id: '00000000-0000-4000-8000-0000000000f1', name: 'QGIS (dev, free)', scopes: ['maps:create', 'maps:read', 'claims:search'], token_hash: sha(TEST_KEYS.free), revoked_at: null, expires_at: null },
  { id: '00000000-0000-4000-8000-000000000002', user_id: '00000000-0000-4000-8000-0000000000f2', name: 'QGIS (dev, pro)', scopes: ['maps:create', 'maps:read', 'claims:search'], token_hash: sha(TEST_KEYS.pro), revoked_at: null, expires_at: null },
];
const PLANS = { [KEYS[1].user_id]: 'pro' };
const events = [];
const maps = [];
const watched = {};

function readBody(req) {
  return new Promise((resolve) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
  });
}

const db = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://db');
  const eq = (name) => String(url.searchParams.get(name) || '').replace(/^eq\./, '');
  const send = (status, body, headers = {}) => { res.writeHead(status, { 'Content-Type': 'application/json', ...headers }); res.end(body === undefined ? '' : JSON.stringify(body)); };
  const raw = await readBody(req);
  if (url.pathname === '/rest/v1/agent_api_keys') {
    const live = (k) => !k.revoked_at;
    if (req.method === 'POST') {
      // "Sign in with browser" mints a key for the dev sign-in user.
      const key = { id: randomUUID(), revoked_at: null, expires_at: null, ...JSON.parse(raw || '{}') };
      KEYS.push(key);
      return send(201, { id: key.id, name: key.name });
    }
    if (req.method === 'PATCH') {
      KEYS.filter((k) => live(k) && k.user_id === eq('user_id') && k.name === eq('name')).forEach((k) => Object.assign(k, JSON.parse(raw || '{}')));
      return send(204);
    }
    if (req.method === 'HEAD') return send(200, undefined, { 'Content-Range': `*/${KEYS.filter((k) => live(k) && k.user_id === eq('user_id')).length}` });
    return send(200, KEYS.filter((k) => live(k) && k.token_hash === eq('token_hash')));
  }
  // Any bearer passes as the dev sign-in user: `dev-pro` on Pro, anything else on Free.
  if (url.pathname === '/auth/v1/user') {
    const bearer = String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');
    return send(200, { id: bearer === 'dev-pro' ? KEYS[1].user_id : KEYS[0].user_id, email: 'geologist@example.com', aud: 'authenticated' });
  }
  if (url.pathname === '/rest/v1/user_plans') {
    const plan = PLANS[eq('user_id')];
    return send(200, plan ? [{ plan }] : []);
  }
  if (url.pathname === '/rest/v1/qgis_plugin_events') {
    if (req.method === 'POST') { events.push({ ...JSON.parse(raw || '{}'), created_at: new Date().toISOString() }); return send(201); }
    const used = events.filter((e) => e.user_id === eq('user_id') && e.event === 'export' && e.status === 'ok').length;
    return send(200, req.method === 'HEAD' ? undefined : [], { 'Content-Range': `*/${used}` });
  }
  if (url.pathname === '/rest/v1/rpc/check_rate_limit') return send(200, false);
  // Saved maps and the watchlist, kept in memory so the plugin's "Open in
  // ExplorationMaps" and "Watch these claims" can be tried end to end.
  if (url.pathname === '/rest/v1/rpc/create_agent_project_and_share') {
    const args = JSON.parse(raw || '{}');
    const count = maps.filter((m) => m.user_id === args.p_user_id).length;
    if (PLANS[args.p_user_id] !== 'pro' && count >= 2) return send(400, { code: 'P0001', message: 'PROJECT_LIMIT: free plan allows 2 cloud projects' });
    const map = { project_id: randomUUID(), share_id: randomUUID().replace(/-/g, ''), user_id: args.p_user_id, name: args.p_name, payload: args.p_payload };
    maps.push(map);
    return send(200, { project_id: map.project_id, share_id: map.share_id });
  }
  if (url.pathname === '/rest/v1/rpc/qgis_watch_claims') {
    const args = JSON.parse(raw || '{}');
    const max = PLANS[args.p_user] === 'pro' ? 50 : 3;
    const mine = watched[args.p_user] ||= new Set();
    let added = 0, already = 0, over = 0;
    for (const n of args.p_numbers) { if (mine.has(n)) already += 1; else if (mine.size < max) { mine.add(n); added += 1; } else over += 1; }
    return send(200, { added, already_present: already, skipped_over_limit: over, skipped_unknown: 0, not_in_registry: 0, current_total: mine.size, max_monitored_tenures: max, alert_offsets: max === 3 ? [90, 30, 1] : [90, 30, 7, 1], alerts_paused: false, has_recipient: true, portfolio_created: false });
  }
  if (url.pathname === '/__maps') return send(200, maps);
  if (url.pathname.startsWith('/auth/v1/admin/users/')) return send(200, { id: url.pathname.split('/').pop(), email: 'geologist@example.com' });
  if (url.pathname === '/__events') return send(200, events);
  return send(404, { message: 'not faked' });
});

process.env.SUPABASE_URL = `http://127.0.0.1:${DB_PORT}`;
process.env.SUPABASE_SERVICE_ROLE_KEY = 'dev-only-not-a-real-key';
process.env.QGIS_ENABLED_PROVINCES ||= 'bc';
const { default: agent } = await import('../../api/agent.js');

const api = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://api');
  if (url.pathname === '/__events') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(events)); }
  if (url.pathname === '/__maps') { res.writeHead(200, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(maps)); }
  // Stand-in for the /connect/qgis approval page: approves at once as the dev
  // user and sends the browser back to the plugin, as the real page does.
  if (url.pathname === '/connect/qgis') {
    const body = { port: Number(url.searchParams.get('port')), state: url.searchParams.get('state'), challenge: url.searchParams.get('challenge'), install: url.searchParams.get('install') || '' };
    const approved = await fetch(`http://127.0.0.1:${API_PORT}/api/qgis/v1/connect`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${url.searchParams.get('as') || 'dev-free'}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then((r) => r.json());
    if (!approved.redirect_url) { res.writeHead(400, { 'Content-Type': 'application/json' }); return res.end(JSON.stringify(approved)); }
    res.writeHead(302, { Location: approved.redirect_url });
    return res.end();
  }
  const match = url.pathname.match(/^\/api\/qgis\/v1\/(companies|claims|key|export|connect|open|watch)$/);
  if (!match) { res.writeHead(404, { 'Content-Type': 'application/json' }); return res.end('{"error":{"code":"NOT_FOUND","message":"Not found."}}'); }
  const raw = await readBody(req);
  let body;
  try { body = raw ? JSON.parse(raw) : undefined; } catch { body = raw; }
  const shim = {
    setHeader(name, value) { res.setHeader(name, value); return shim; },
    status(code) { res.statusCode = code; return shim; },
    json(value) { if (!res.getHeader('Content-Type')) res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(value)); return shim; },
    end(value) { res.end(value); return shim; },
  };
  const started = Date.now();
  try {
    await agent({
      method: req.method,
      url: req.url,
      headers: { ...req.headers, 'x-real-ip': req.socket.remoteAddress || '127.0.0.1' },
      query: { ...Object.fromEntries(url.searchParams), action: `qgis-${match[1]}` },
      body,
    }, shim);
  } catch (error) {
    console.error(error);
    if (!res.writableEnded) { res.statusCode = 500; res.end('{"error":{"code":"INTERNAL_ERROR","message":"Dev server error."}}'); }
  }
  console.log(`${req.method} ${req.url.slice(0, 90)} → ${res.statusCode} (${Date.now() - started} ms)`);
});

db.listen(DB_PORT, '127.0.0.1', () => api.listen(API_PORT, '127.0.0.1', () => {
  console.log(`QGIS plugin API on http://127.0.0.1:${API_PORT}  (provinces: ${process.env.QGIS_ENABLED_PROVINCES})`);
  console.log(`  free test key: ${TEST_KEYS.free}`);
  console.log(`  pro test key:  ${TEST_KEYS.pro}`);
}));
