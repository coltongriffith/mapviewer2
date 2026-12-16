// QGIS plugin "Sign in with browser": POST /api/qgis/v1/connect.
import { beforeEach, describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { CODE_TTL_SECONDS, MAX_ACTIVE_KEYS, createConnectHandler, issueCode, keyNameFor, redeemCode } from '../api/_lib/qgis/connect.js';
import { readConnectRequest } from '../src/components/QgisConnectPage.jsx';
import { funnelSteps } from '../src/components/admin/QgisTab.jsx';

const SECRET = 'test-signing-secret';
const VERIFIER = 'v'.repeat(64);
const CHALLENGE = createHash('sha256').update(VERIFIER, 'ascii').digest('base64url');
const INSTALL = '0b0e7c2e-6f6f-4d53-9f43-0d5b0d4f1a11';
const T0 = Date.parse('2026-12-16T12:00:00Z');
const sessionJwt = (claims = {}) => `h.${Buffer.from(JSON.stringify({ sub: 'u1', ...claims })).toString('base64url')}.s`;

function fakeSupabase({ existing = [], plan = null } = {}) {
  const keys = existing.map((k, i) => ({ id: `old-${i}`, revoked_at: null, ...k }));
  const events = [];
  const from = (table) => {
    const filters = {};
    let mode = 'select';
    let head = false;
    let patch = null;
    let row = null;
    const match = (k) => Object.entries(filters).every(([col, v]) => (v === null ? k[col] == null : k[col] === v));
    const run = () => {
      if (table === 'user_plans') return { data: plan ? { plan } : null, error: null };
      if (table === 'qgis_plugin_events') {
        if (mode === 'insert') events.push(row);
        return { data: null, count: 0, error: null };
      }
      if (table !== 'agent_api_keys') return { data: null, error: null };
      if (mode === 'update') { keys.filter(match).forEach((k) => Object.assign(k, patch)); return { data: null, error: null }; }
      if (mode === 'insert') { const made = { id: `new-${keys.length}`, revoked_at: null, ...row }; keys.push(made); return { data: made, error: null }; }
      if (head) return { data: null, count: keys.filter(match).length, error: null };
      return { data: keys.find(match) || null, error: null };
    };
    const api = {
      select(_c, options) { if (options?.head) head = true; return api; },
      insert(value) { mode = 'insert'; row = value; return api; },
      update(value) { mode = 'update'; patch = value; return api; },
      eq(col, v) { filters[col] = v; return api; },
      is(col, v) { filters[col] = v; return api; },
      gte() { return api; },
      single() { return Promise.resolve(run()); },
      maybeSingle() { return Promise.resolve(run()); },
      then(resolve, reject) { return Promise.resolve(run()).then(resolve, reject); },
    };
    return api;
  };
  return { keys, events, from, auth: { admin: { getUserById: () => Promise.resolve({ data: { user: { email: 'geo@junior.ca' } } }) } } };
}

let ip = 0;
function call(handler, { method = 'POST', headers = {}, body } = {}) {
  ip += 1;
  const out = { status: 200, headers: {}, body: undefined };
  const res = {
    setHeader(name, value) { out.headers[name.toLowerCase()] = value; return res; },
    status(code) { out.status = code; return res; },
    json(value) { out.body = value; return value; },
    end(value) { out.body = value ?? out.body; return value; },
  };
  const req = { method, query: {}, body, url: '/api/qgis/v1/connect', headers: { 'x-real-ip': `203.0.113.${ip % 250}`, 'x-em-install': INSTALL, 'x-em-plugin': '0.2.0', 'x-em-qgis': '3.34.4', ...headers } };
  return Promise.resolve(handler(req, res)).then(() => out);
}

describe('sign-in code', () => {
  it('redeems only with the verifier it was issued for, and only until it expires', () => {
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, install: INSTALL, now: T0 }, SECRET);
    expect(redeemCode(code, VERIFIER, { now: T0 + 1000 }, SECRET)).toEqual({ ok: true, userId: 'u1', install: INSTALL });
    expect(redeemCode(code, 'w'.repeat(64), { now: T0 }, SECRET)).toMatchObject({ ok: false, code: 'INVALID_REQUEST' });
    expect(redeemCode(code, VERIFIER, { now: T0 + (CODE_TTL_SECONDS + 1) * 1000 }, SECRET)).toMatchObject({ ok: false, code: 'CODE_EXPIRED' });
  });

  it('rejects a code that was altered or signed with another secret', () => {
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, now: T0 }, SECRET);
    const [payload, mac] = code.split('.');
    const forged = Buffer.from(JSON.stringify({ u: 'u2', c: CHALLENGE, i: null, e: Math.floor(T0 / 1000) + 60 })).toString('base64url');
    expect(redeemCode(`${forged}.${mac}`, VERIFIER, { now: T0 }, SECRET).ok).toBe(false);
    expect(redeemCode(`${payload}.${mac}x`, VERIFIER, { now: T0 }, SECRET).ok).toBe(false);
    expect(redeemCode(code, VERIFIER, { now: T0 }, 'another-secret').ok).toBe(false);
    for (const junk of ['', 'abc', 'a.b.c', null, undefined]) expect(redeemCode(junk, VERIFIER, { now: T0 }, SECRET).ok).toBe(false);
  });
});

describe('connect endpoint', () => {
  let sb;
  let handler;
  const user = { ok: true, user: { id: 'u1' } };
  beforeEach(() => {
    process.env.QGIS_CONNECT_SECRET = SECRET;
    sb = fakeSupabase();
    handler = createConnectHandler({ supabase: () => sb, authenticateUser: async () => user, now: () => T0 });
  });

  const approve = (body, headers = { authorization: `Bearer ${sessionJwt()}` }) => call(handler, { headers, body });
  const goodApproval = { port: 49152, state: 'state-1234', challenge: CHALLENGE, install: INSTALL };

  it('approves from a signed-in browser with a loopback redirect and creates nothing yet', async () => {
    const out = await approve(goodApproval);
    expect(out.status).toBe(200);
    const url = new URL(out.body.redirect_url);
    expect(`${url.protocol}//${url.host}${url.pathname}`).toBe('http://127.0.0.1:49152/callback');
    expect(url.searchParams.get('state')).toBe('state-1234');
    expect(url.searchParams.get('code')).toBeTruthy();
    expect(out.headers['cache-control']).toBe('no-store');
    expect(sb.keys).toHaveLength(0);
  });

  it('refuses an incomplete or out-of-range approval', async () => {
    for (const bad of [{ ...goodApproval, port: 80 }, { ...goodApproval, port: 70000 }, { ...goodApproval, port: '49152x' },
      { ...goodApproval, challenge: 'short' }, { ...goodApproval, state: '' }, {}]) {
      expect((await approve(bad)).status).toBe(400);
    }
  });

  it('refuses a session that is not valid, and a connected app acting for the user', async () => {
    const denied = createConnectHandler({ supabase: () => sb, authenticateUser: async () => ({ ok: false, status: 401, message: 'Session is not valid.' }), now: () => T0 });
    expect((await call(denied, { headers: { authorization: 'Bearer nope' }, body: goodApproval })).status).toBe(401);
    const viaApp = await approve(goodApproval, { authorization: `Bearer ${sessionJwt({ client_id: 'mcp-client' })}` });
    expect(viaApp.status).toBe(403);
  });

  it('exchanges the code for a new key once the verifier matches, and logs the sign-in', async () => {
    const { body } = await approve(goodApproval);
    const code = new URL(body.redirect_url).searchParams.get('code');
    const out = await call(handler, { body: { code, verifier: VERIFIER } });
    expect(out.status).toBe(200);
    expect(out.body.api_key).toMatch(/^em_live_[A-Za-z0-9_-]{40,}$/);
    expect(out.body).toMatchObject({ key_name: keyNameFor(INSTALL), tier: 'free', footer: true, exports: { limit: 20, window_hours: 24 } });
    expect(sb.keys).toHaveLength(1);
    // Stored hashed, never in the clear.
    expect(sb.keys[0].token_hash).toBe(createHash('sha256').update(out.body.api_key, 'utf8').digest('hex'));
    expect(JSON.stringify(sb.keys)).not.toContain(out.body.api_key);
    expect(sb.events.at(-1)).toMatchObject({ event: 'key_check', status: 'connected', user_id: 'u1', email_domain: 'junior.ca', install_id: INSTALL });
  });

  it('gives a paid account a clean entitlement', async () => {
    sb = fakeSupabase({ plan: 'pro' });
    handler = createConnectHandler({ supabase: () => sb, authenticateUser: async () => user, now: () => T0 });
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, install: INSTALL, now: T0 }, SECRET);
    const out = await call(handler, { body: { code, verifier: VERIFIER } });
    expect(out.body).toMatchObject({ tier: 'pro', footer: false, exports: { limit: 400 } });
  });

  it('replaces the same install\'s earlier key instead of piling up keys', async () => {
    sb = fakeSupabase({ existing: [{ user_id: 'u1', name: keyNameFor(INSTALL) }, { user_id: 'u1', name: 'Muse' }] });
    handler = createConnectHandler({ supabase: () => sb, authenticateUser: async () => user, now: () => T0 });
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, install: INSTALL, now: T0 }, SECRET);
    expect((await call(handler, { body: { code, verifier: VERIFIER } })).status).toBe(200);
    expect(sb.keys.find((k) => k.id === 'old-0').revoked_at).toBeTruthy();
    expect(sb.keys.find((k) => k.name === 'Muse').revoked_at).toBeNull();
    expect(sb.keys.filter((k) => !k.revoked_at)).toHaveLength(2);
  });

  it('stops at the account key limit with a way out', async () => {
    sb = fakeSupabase({ existing: Array.from({ length: MAX_ACTIVE_KEYS }, (_, i) => ({ user_id: 'u1', name: `agent ${i}` })) });
    handler = createConnectHandler({ supabase: () => sb, authenticateUser: async () => user, now: () => T0 });
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, install: INSTALL, now: T0 }, SECRET);
    const out = await call(handler, { body: { code, verifier: VERIFIER } });
    expect(out.status).toBe(409);
    expect(out.body.error).toMatchObject({ code: 'KEY_LIMIT' });
    expect(out.body.error.message).toMatch(/Agent Connections/);
    expect(sb.keys).toHaveLength(MAX_ACTIVE_KEYS);
  });

  it('rejects a wrong verifier, an expired code and a missing body without creating a key', async () => {
    const code = issueCode({ userId: 'u1', challenge: CHALLENGE, now: T0 - (CODE_TTL_SECONDS + 5) * 1000 }, SECRET);
    expect((await call(handler, { body: { code, verifier: VERIFIER } })).body.error.code).toBe('CODE_EXPIRED');
    const fresh = issueCode({ userId: 'u1', challenge: CHALLENGE, now: T0 }, SECRET);
    expect((await call(handler, { body: { code: fresh, verifier: 'x'.repeat(64) } })).status).toBe(400);
    expect((await call(handler, { body: {} })).status).toBe(400);
    expect((await call(handler, { method: 'GET' })).status).toBe(405);
    expect(sb.keys).toHaveLength(0);
  });
});

describe('approval page and wiring', () => {
  it('reads a complete request from the address and nothing else', () => {
    expect(readConnectRequest(`?port=49152&state=state-1234&challenge=${CHALLENGE}&install=${INSTALL}&v=0.2.0`))
      .toEqual({ port: 49152, state: 'state-1234', challenge: CHALLENGE, install: INSTALL });
    for (const bad of ['', '?port=80&state=state-1234&challenge=' + CHALLENGE, `?port=49152&state=s&challenge=${CHALLENGE}`, '?port=49152&state=state-1234&challenge=nope']) {
      expect(readConnectRequest(bad)).toBeNull();
    }
  });

  it('is routed without adding a serverless function', () => {
    const config = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
    expect(config.rewrites.find((r) => r.source === '/api/qgis/v1/connect')).toEqual({ source: '/api/qgis/v1/connect', destination: '/api/agent?action=qgis-connect' });
    expect(config.rewrites.find((r) => r.source === '/connect/qgis').destination).toBe('/index.html');
    expect(fs.readdirSync('api').filter((f) => f.endsWith('.js')).length).toBeLessThanOrEqual(12);
    expect(fs.readFileSync('api/agent.js', 'utf8')).toContain("'qgis-connect'");
  });

  it('labels each funnel step with its share of the step before', () => {
    const steps = funnelSteps({ installs: 200, searched: 120, connected: 30, exported: 15, paid: 3 });
    expect(steps.map((s) => s.value)).toEqual([200, 120, 30, 15, 3]);
    expect(steps[1].detail).toBe('60% of the step before');
    expect(steps[4].detail).toBe('20% of the step before');
    expect(funnelSteps({ installs: 0, searched: 0, connected: 0, exported: 0, paid: 0 })[1].detail).toMatch(/No one/);
  });
});
