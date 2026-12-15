import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  STEPS, MAX_LATE_DAYS, MAX_ATTEMPTS, nextAction, renderLifecycleEmail, unsubscribeUrl, normalizeEmail,
} from '../shared/lifecycleEmails.js';
import { LIFECYCLE_FACTS } from '../shared/lifecycleFacts.js';
import { PRICING } from '../src/utils/pricing';
import { ENTITLEMENTS, TIERS, FREE_MAX_EXPORT_PIXELS, PRO_MAX_EXPORT_PIXELS } from '../src/utils/entitlements';
import { sendLifecycleStep, welcomeLead } from '../api/_lib/lifecycle.js';
import unsubscribe from '../api/_lib/unsubscribe.js';
import { run, reconcile } from '../scripts/lifecycle-emails/run.mjs';

const DAY = 86_400_000;
const T0 = new Date('2026-12-20T12:00:00Z');
const at = (days) => new Date(T0.getTime() + days * DAY);
const person = (over = {}) => ({ email: 'geo@example.com', first_seen: T0.toISOString(), has_account: false, is_pro: false, has_project: false, ...over });
const sent = (step) => ({ step, status: 'sent', attempts: 1 });
const TOKEN = '11111111-2222-4333-8444-555555555555';

describe('the facts the emails quote', () => {
  it('match what pricing.js and entitlements.js enforce', () => {
    expect(LIFECYCLE_FACTS).toEqual({
      currency: PRICING.currency,
      monthly: PRICING.monthly,
      yearly: PRICING.yearly,
      freePixels: FREE_MAX_EXPORT_PIXELS,
      proPixels: PRO_MAX_EXPORT_PIXELS,
      freeProjects: ENTITLEMENTS[TIERS.FREE].max_cloud_projects,
      freeTenures: ENTITLEMENTS[TIERS.FREE].max_monitored_tenures,
    });
  });
  it('still describe Pro correctly', () => {
    const pro = ENTITLEMENTS[TIERS.PRO];
    expect(pro.clean_export).toBe(true);
    expect(pro.allowed_export_formats).toEqual(expect.arrayContaining(['svg', 'svg_ai', 'pdf']));
    expect(pro.max_cloud_projects).toBe(Infinity);
    expect(pro.max_brand_kits).toBe(Infinity);
  });
});

describe('nextAction — the schedule', () => {
  it('welcomes at once', () => {
    expect(nextAction(person(), [], null, { now: at(0) })).toEqual({ action: 'send', step: 'welcome' });
  });
  it('waits for each delay, in order', () => {
    expect(nextAction(person(), [sent('welcome')], null, { now: at(1.9) })).toEqual({ action: 'none' });
    expect(nextAction(person(), [sent('welcome')], null, { now: at(2) })).toEqual({ action: 'send', step: 'tips' });
    expect(nextAction(person(), [sent('welcome'), sent('tips')], null, { now: at(5) })).toEqual({ action: 'none' });
    expect(nextAction(person(), [sent('welcome'), sent('tips')], null, { now: at(6) })).toEqual({ action: 'send', step: 'pro' });
    expect(nextAction(person(), STEPS.map((s) => sent(s.step)), null, { now: at(30) })).toEqual({ action: 'none' });
  });
  it('never returns two steps for one run, even with a backlog', () => {
    expect(nextAction(person(), [], null, { now: at(6.5) })).toEqual({ action: 'send', step: 'welcome' });
  });
  it('lets nothing overtake a message still in flight', () => {
    for (const status of ['sending', 'queued']) {
      expect(nextAction(person(), [{ step: 'welcome', status }], null, { now: at(3) })).toEqual({ action: 'none' });
    }
  });
  it('retries a failure, then gives up and moves on', () => {
    expect(nextAction(person(), [{ step: 'welcome', status: 'failed', attempts: 1 }], null, { now: at(0) }))
      .toEqual({ action: 'send', step: 'welcome', retry: true });
    expect(nextAction(person(), [{ step: 'welcome', status: 'failed', attempts: MAX_ATTEMPTS }], null, { now: at(2) }))
      .toEqual({ action: 'send', step: 'tips' });
  });
  it('drops a follow-up that is too late rather than sending it out of season', () => {
    expect(nextAction(person(), [sent('welcome')], null, { now: at(2 + MAX_LATE_DAYS + 1) }))
      .toEqual({ action: 'skip', step: 'tips', reason: 'too_late' });
  });
});

describe('nextAction — who is left alone', () => {
  it('sends nothing to someone who unsubscribed or bounced', () => {
    expect(nextAction(person(), [sent('welcome')], { unsubscribed_at: at(1).toISOString() }, { now: at(2) }))
      .toEqual({ action: 'skip', step: 'tips', reason: 'unsubscribed' });
    expect(nextAction(person(), [], { bounced_at: at(0).toISOString() }, { now: at(0) }))
      .toEqual({ action: 'skip', step: 'welcome', reason: 'bounced' });
  });
  it('does not pitch Pro to someone already on it', () => {
    expect(nextAction(person({ is_pro: true }), [sent('welcome'), sent('tips')], null, { now: at(6) }))
      .toEqual({ action: 'skip', step: 'pro', reason: 'already_pro' });
  });
  it('holds follow-ups, but not the welcome, until there is a mailing address', () => {
    const off = { now: at(3), followUpsEnabled: false };
    expect(nextAction(person(), [], null, off)).toEqual({ action: 'send', step: 'welcome' });
    expect(nextAction(person(), [sent('welcome')], null, off)).toEqual({ action: 'hold', step: 'tips', reason: 'no_mailing_address' });
  });
});

describe('templates', () => {
  const ctx = { token: TOKEN, mailingAddress: '1 Example Street, Vancouver BC' };
  it.each(STEPS.map((s) => s.step))('%s carries an unsubscribe link, the address and a plain-text part', (step) => {
    const m = renderLifecycleEmail(step, person(), LIFECYCLE_FACTS, ctx);
    expect(m.subject.length).toBeGreaterThan(5);
    for (const part of [m.html, m.text]) {
      expect(part).toContain(`/api/unsubscribe?t=${TOKEN}`);
      expect(part).toContain('1 Example Street');
      expect(part).not.toMatch(/undefined|NaN|\[object/);
    }
    expect(m.headers['List-Unsubscribe']).toBe(`<${unsubscribeUrl(TOKEN)}>`);
    expect(m.headers['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(m.html).toMatch(/utm_source=email&amp;utm_medium=lifecycle/);
    expect(m.html).not.toContain('<script');
  });
  it('words the welcome for whether the account exists yet', () => {
    expect(renderLifecycleEmail('welcome', person({ has_account: false }), LIFECYCLE_FACTS, ctx).text).toContain('sign-in link is in a separate email');
    expect(renderLifecycleEmail('welcome', person({ has_account: true }), LIFECYCLE_FACTS, ctx).text).toContain('Your account is set up');
  });
  it('quotes the real price and limits', () => {
    const t = renderLifecycleEmail('pro', person(), LIFECYCLE_FACTS, ctx).text;
    expect(t).toContain('$29 a month or $290 a year (USD)');
    expect(t).toContain('12,000 px');
    expect(t).toContain('Free keeps 2');
    expect(renderLifecycleEmail('tips', person(), LIFECYCLE_FACTS, ctx).text).toContain('Free for 3 tenures');
  });
  it('refuses to render without an unsubscribe token', () => {
    expect(() => renderLifecycleEmail('welcome', person(), LIFECYCLE_FACTS, {})).toThrow(/unsubscribe token/);
    expect(() => renderLifecycleEmail('nope', person(), LIFECYCLE_FACTS, ctx)).toThrow(/unknown/);
  });
  it('normalizes addresses the way the database does', () => {
    expect(normalizeEmail('  Geo@Example.COM ')).toBe('geo@example.com');
  });
});

// ── A small in-memory stand-in for the Supabase client ──────────────────────
function fakeDb({ recipients = [], rows = [], prefs = [], replies = {}, rpcError = null, settings = [] } = {}) {
  const tables = { lifecycle_emails: rows, email_preferences: prefs, leads: [], lifecycle_settings: settings };
  const rpcCalls = [];
  let nextRequest = 100;
  const table = (name) => {
    const data = tables[name];
    const q = { filters: [], op: 'select', payload: null, opts: null };
    const match = (r) => q.filters.every((f) => f(r));
    const exec = () => {
      if (q.op === 'insert') {
        if (name === 'lifecycle_emails' && data.some((r) => r.email === q.payload.email && r.step === q.payload.step)) {
          return { data: null, error: { code: '23505', message: 'duplicate' } };
        }
        const row = { id: `id${data.length + 1}`, attempts: 0, ...q.payload };
        data.push(row);
        return { data: [row], error: null };
      }
      if (q.op === 'upsert') {
        const keys = (q.opts?.onConflict || 'id').split(',');
        const found = data.find((r) => keys.every((k) => r[k] === q.payload[k]));
        if (found) { if (!q.opts?.ignoreDuplicates) Object.assign(found, q.payload); return { data: [found], error: null }; }
        const row = name === 'email_preferences' ? { unsub_token: TOKEN, unsubscribed_at: null, bounced_at: null, ...q.payload } : { id: `id${data.length + 1}`, ...q.payload };
        data.push(row);
        return { data: [row], error: null };
      }
      const hit = data.filter(match);
      if (q.op === 'update') hit.forEach((r) => Object.assign(r, q.payload));
      return { data: hit, error: null };
    };
    const api = {
      select: () => api,
      insert: (p) => { q.op = 'insert'; q.payload = p; return api; },
      upsert: (p, o) => { q.op = 'upsert'; q.payload = p; q.opts = o; return api; },
      update: (p) => { q.op = 'update'; q.payload = p; return api; },
      eq: (k, v) => { q.filters.push((r) => r[k] === v); return api; },
      lt: (k, v) => { q.filters.push((r) => (r[k] || 0) < v); return api; },
      is: (k, v) => { q.filters.push((r) => (r[k] ?? null) === v); return api; },
      in: (k, v) => { q.filters.push((r) => v.includes(r[k])); return api; },
      limit: () => api,
      maybeSingle: async () => { const r = exec(); return { data: r.data?.[0] ?? null, error: r.error }; },
      then: (ok, bad) => Promise.resolve(exec()).then(ok, bad),
    };
    return api;
  };
  const sb = {
    from: table,
    rpc: (fn, args) => {
      rpcCalls.push({ fn, args });
      let result;
      if (fn === 'lifecycle_recipients') result = { data: recipients, error: null };
      else if (fn === 'send_lifecycle_email') result = rpcError ? { data: null, error: rpcError } : { data: nextRequest++, error: null };
      else if (fn === 'job_email_result') result = { data: replies[args.p_id] ? [replies[args.p_id]] : [], error: null };
      else result = { data: null, error: { message: `unknown rpc ${fn}` } };
      const filters = [];
      const api = {
        eq: (k, v) => { filters.push((r) => r[k] === v); return api; },
        maybeSingle: async () => ({ data: (result.data || []).filter((r) => filters.every((f) => f(r)))[0] ?? null, error: result.error }),
        then: (ok, bad) => Promise.resolve(result).then(ok, bad),
      };
      return api;
    },
  };
  return { sb, tables, rpcCalls, sends: () => rpcCalls.filter((c) => c.fn === 'send_lifecycle_email') };
}

describe('sendLifecycleStep', () => {
  it('queues the message with reply-to and one-click unsubscribe headers', async () => {
    const db = fakeDb();
    const r = await sendLifecycleStep(db.sb, { email: ' Geo@Example.com ', step: 'welcome' });
    expect(r.status).toBe('queued');
    const [call] = db.sends();
    expect(call.args.p_to).toBe('geo@example.com');
    expect(call.args.p_from).toMatch(/hello@explorationmaps\.com>$/);
    expect(call.args.p_reply_to).toBe('hello@explorationmaps.com');
    expect(call.args.p_headers['List-Unsubscribe']).toContain(TOKEN);
    expect(db.tables.lifecycle_emails[0]).toMatchObject({ email: 'geo@example.com', step: 'welcome', status: 'queued', attempts: 1, net_request_id: 100 });
  });
  it('sends a step once, however many times it is asked', async () => {
    const db = fakeDb();
    await sendLifecycleStep(db.sb, { email: 'geo@example.com', step: 'welcome' });
    expect((await sendLifecycleStep(db.sb, { email: 'geo@example.com', step: 'welcome' })).status).toBe('taken');
    expect(db.sends()).toHaveLength(1);
  });
  it('sends nothing to an unsubscribed address', async () => {
    const db = fakeDb({ prefs: [{ email: 'geo@example.com', unsub_token: TOKEN, unsubscribed_at: '2026-12-01T00:00:00Z', bounced_at: null }] });
    expect((await sendLifecycleStep(db.sb, { email: 'geo@example.com', step: 'tips' })).status).toBe('skipped');
    expect(db.sends()).toHaveLength(0);
  });
  it('records a failure instead of throwing', async () => {
    const db = fakeDb({ rpcError: { message: 'resend_api_key is not in Vault' } });
    const r = await sendLifecycleStep(db.sb, { email: 'geo@example.com', step: 'welcome' });
    expect(r.status).toBe('failed');
    expect(db.tables.lifecycle_emails[0]).toMatchObject({ status: 'failed', attempts: 1 });
  });
  it('welcomeLead never throws, even against a broken client', async () => {
    await expect(welcomeLead({ from: () => { throw new Error('down'); }, rpc: () => { throw new Error('down'); } }, 'geo@example.com'))
      .resolves.toMatchObject({ status: 'failed' });
  });
});

describe('the scheduled run', () => {
  const quiet = () => {};
  it('welcomes a new signup, then follows up on later runs', async () => {
    const db = fakeDb({ recipients: [person()] });
    const env = { LIFECYCLE_MAILING_ADDRESS: '1 Example Street' };
    expect((await run({ sb: db.sb, now: at(0), env, log: quiet })).queued).toBe(1);
    // Same hour again: the welcome is still awaiting its reply, so nothing new.
    expect((await run({ sb: db.sb, now: at(0.01), env, log: quiet })).queued).toBe(0);
    db.tables.lifecycle_emails[0].status = 'sent';
    expect((await run({ sb: db.sb, now: at(2.1), env, log: quiet })).queued).toBe(1);
    expect(db.sends().map((c) => c.args.p_subject)).toEqual(['Welcome to Exploration Maps', "Find a company's claims in one search"]);
    expect(db.sends()[1].args.p_html).toContain('1 Example Street');
  });
  it('holds follow-ups without a mailing address and sends nothing when paused', async () => {
    const db = fakeDb({ recipients: [person()], rows: [{ id: 'a', email: 'geo@example.com', step: 'welcome', status: 'sent', attempts: 1 }] });
    expect(await run({ sb: db.sb, now: at(3), env: {}, log: quiet })).toMatchObject({ queued: 0, held: 1 });
    expect(await run({ sb: db.sb, now: at(3), env: { LIFECYCLE_MAILING_ADDRESS: 'x', LIFECYCLE_EMAILS_PAUSED: '1' }, log: quiet })).toMatchObject({ queued: 0 });
    expect(db.sends()).toHaveLength(0);
  });
  it('takes the mailing address and the pause switch from the database', async () => {
    const welcomed = () => [{ id: 'a', email: 'geo@example.com', step: 'welcome', status: 'sent', attempts: 1 }];
    const on = fakeDb({ recipients: [person()], rows: welcomed(), settings: [{ mailing_address: '9 Database Road', paused: false }] });
    expect(await run({ sb: on.sb, now: at(3), env: {}, log: quiet })).toMatchObject({ queued: 1, held: 0 });
    expect(on.sends()[0].args.p_text).toContain('9 Database Road');
    const off = fakeDb({ recipients: [person()], rows: welcomed(), settings: [{ mailing_address: '9 Database Road', paused: true }] });
    expect(await run({ sb: off.sb, now: at(3), env: {}, log: quiet })).toMatchObject({ queued: 0 });
    expect(off.sends()).toHaveLength(0);
  });
  it('a dry run renders but changes nothing', async () => {
    const db = fakeDb({ recipients: [person()] });
    const log = vi.fn();
    await run({ sb: db.sb, now: at(0), dryRun: true, env: {}, log });
    expect(db.sends()).toHaveLength(0);
    expect(db.tables.lifecycle_emails).toHaveLength(0);
    expect(log.mock.calls.flat().join('\n')).toContain('Welcome to Exploration Maps');
  });
  it('keeps addresses out of the job log', async () => {
    const db = fakeDb({ recipients: [person()] });
    const log = vi.fn();
    await run({ sb: db.sb, now: at(0), env: {}, log });
    expect(log.mock.calls.flat().join('\n')).not.toContain('geo@example.com');
  });
  it('reads replies back: accepted, refused, and an unusable address', async () => {
    const rows = [
      { id: 'a', email: 'ok@example.com', step: 'welcome', status: 'queued', net_request_id: 1, updated_at: at(0).toISOString() },
      { id: 'b', email: 'bad@example.com', step: 'welcome', status: 'queued', net_request_id: 2, updated_at: at(0).toISOString() },
      { id: 'c', email: 'lost@example.com', step: 'welcome', status: 'queued', net_request_id: 3, updated_at: at(-1).toISOString() },
      { id: 'd', email: 'new@example.com', step: 'welcome', status: 'queued', net_request_id: 4, updated_at: at(0).toISOString() },
    ];
    const db = fakeDb({ rows, replies: { 1: { status_code: 200, body: '{"id":"re_1"}', error: null }, 2: { status_code: 422, body: '{"message":"invalid to"}', error: null } } });
    expect(await reconcile(db.sb, { now: at(0.01) })).toEqual({ sent: 2, failed: 1, bounced: 1, waiting: 1 });
    expect(rows[0]).toMatchObject({ status: 'sent', provider_id: 're_1' });
    expect(rows[1]).toMatchObject({ status: 'failed', error: 'invalid to' });
    expect(db.tables.email_preferences.find((p) => p.email === 'bad@example.com').bounced_at).toBeTruthy();
    expect(rows[2].status).toBe('sent');
    expect(rows[3].status).toBe('queued');
  });
});

describe('unsubscribe endpoint', () => {
  const call = async (method, t) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, send(b) { this.body = b; return this; } };
    await unsubscribe({ method, query: { t }, headers: {} }, res);
    return res;
  };
  it('a GET shows a confirm button and never unsubscribes by itself', async () => {
    const res = await call('GET', TOKEN);
    expect(res.code).toBe(200);
    expect(res.body).toContain(`<form method="post" action="/api/unsubscribe?t=${TOKEN}">`);
    expect(res.body).not.toContain('<script');
  });
  it('rejects a malformed token without echoing it', async () => {
    const res = await call('GET', '"><img src=x>');
    expect(res.code).toBe(400);
    expect(res.body).not.toContain('<img');
  });
  it('refuses other methods', async () => {
    expect((await call('DELETE', TOKEN)).code).toBe(405);
  });
});

describe('wiring', () => {
  const read = (p) => readFileSync(resolve(process.cwd(), p), 'utf8');
  it('routes /api/unsubscribe through the feedback function', () => {
    expect(JSON.parse(read('vercel.json')).rewrites).toContainEqual({ source: '/api/unsubscribe', destination: '/api/feedback?action=unsubscribe' });
    expect(read('api/feedback.js')).toContain("req.query?.action === 'unsubscribe'");
  });
  it('welcomes a lead when it is stored', () => {
    expect(read('api/track.js')).toContain('await welcomeLead(sb, email)');
  });
  it('keeps the mail tables and functions private to the service role', () => {
    const sql = read('supabase/migrations/20261215100000_lifecycle_emails.sql');
    expect(sql.match(/enable row level security/g)).toHaveLength(2);
    expect(read('supabase/migrations/20261215120000_lifecycle_settings.sql')).toMatch(/enable row level security/);
    expect(sql).not.toMatch(/create policy/i);
    expect(sql.match(/from public, anon, authenticated/g)).toHaveLength(2);
  });
});
