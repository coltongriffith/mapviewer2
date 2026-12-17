// First-party error sink (audit P1-12).
//
// Before this, a failure in billing, export, import, sharing or the registry
// surfaced only in the user's console — we found out when a customer told us.
// The client posts here; rows land in public.error_events and are grouped by
// fingerprint so one broken deploy reads as one entry rather than thousands.
//
// Deliberately permissive about failing: telemetry must never break the app,
// so every error path answers 204 and drops the report.

import { createClient } from '@supabase/supabase-js';
import crypto from 'node:crypto';
import { applyCors, handleMethods, rateLimited } from './_lib/guard.js';
import { redact } from './_lib/redact.js';
import { isChunkLoadError } from '../shared/chunkErrors.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;

const MAX_MESSAGE = 500;
const MAX_STACK = 4000;
// Whole-report ceiling. message + stack are capped individually below, but the
// body also carries free-form `context`, and without a total bound a caller
// could write megabyte rows into error_events at the rate limit.
const MAX_BODY_BYTES = 16 * 1024;
const MAX_CONTEXT_BYTES = 2 * 1024;

// 'stale_chunk': a lazy chunk a deploy removed (the page reloads or offers to), so Admin can tell it
// from a crash. 'warning': degraded, not broken (a third-party tile source that fails). Tabs opened
// before this shipped send their chunk failures as crashes and their tile failures as 'tile_error';
// both are classified here too.
const KINDS = ['error', 'unhandledrejection', 'react', 'api', 'stale_chunk', 'warning'];
export function classifyKind(kind, message) {
  if (kind === 'tile_error') return 'warning';
  const known = KINDS.includes(kind) ? kind : 'error';
  return known !== 'warning' && known !== 'api' && isChunkLoadError(message) ? 'stale_chunk' : known;
}
// What error_events held before those two kinds. error_events has no check on kind today, but should one
// be added, an insert it rejects is written under the old kind rather than dropped.
const LEGACY_KIND = { stale_chunk: 'error', warning: 'error' };

// Free-form client context is stored as-is, so it is the one field a caller
// could use to smuggle arbitrary large blobs into the table. Cap it.
function boundedContext(value) {
  if (!value || typeof value !== 'object') return null;
  try {
    return JSON.stringify(value).length <= MAX_CONTEXT_BYTES ? value : { truncated: true };
  } catch {
    return null;
  }
}

// Group identical faults: same kind + normalized message + top stack frame.
// Numbers, hashes and urls are stripped so "chunk-a1b2.js" and "chunk-c3d4.js"
// do not look like different bugs.
function fingerprint({ kind, message, stack, path }) {
  const norm = (s) => String(s || '')
    .replace(/https?:\/\/[^\s)]+/g, '')
    .replace(/[0-9a-f]{8,}/gi, '')
    .replace(/\d+/g, '')
    .slice(0, 200);
  const topFrame = String(stack || '').split('\n').find((l) => /at |@/.test(l)) || '';
  return crypto.createHash('sha256')
    .update([kind, norm(message), norm(topFrame), norm(path)].join('|'))
    .digest('hex')
    .slice(0, 32);
}

export default async function handler(req, res) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleMethods(req, res, ['POST'])) return;

  // A page in a crash loop must not become a self-inflicted DoS.
  if (rateLimited(req, { max: 20, windowMs: 60_000, bucket: 'client-error' })) {
    return res.status(204).end();
  }
  if (!SUPABASE_URL || !SERVICE_KEY) return res.status(204).end();

  try {
    const raw = req.body;
    if (typeof raw === 'string' && raw.length > MAX_BODY_BYTES) return res.status(204).end();
    const body = typeof raw === 'string' ? JSON.parse(raw) : (raw || {});
    if (JSON.stringify(body).length > MAX_BODY_BYTES) return res.status(204).end();
    const message = redact(String(body.message ?? '').slice(0, MAX_MESSAGE));
    if (!message) return res.status(204).end();
    const kind = classifyKind(body.kind, message);

    const stack = redact(String(body.stack ?? '').slice(0, MAX_STACK)) || null;
    const path = String(body.path || '').slice(0, 300) || null;
    const release = String(body.release || '').slice(0, 60) || null;
    const sessionId = String(body.sessionId || '').slice(0, 100) || null;

    // Identity comes from a verified token, never from the request body.
    const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
    let userId = null;
    const auth = req.headers?.authorization || '';
    if (auth.startsWith('Bearer ')) {
      const { data } = await sb.auth.getUser(auth.slice(7)).catch(() => ({ data: null }));
      userId = data?.user?.id || null;
    }

    const fp = fingerprint({ kind, message, stack, path });

    // Collapse a tab's repeats within a 10-minute window instead of writing a
    // row per occurrence — a render loop can emit thousands per minute. Each
    // tab keeps its own row, so the dashboard can count how many people saw
    // an error rather than folding everyone into the first reporter.
    const since = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    let repeat = sb.from('error_events')
      .select('id, seen_count')
      .eq('fingerprint', fp)
      .gte('occurred_at', since);
    repeat = sessionId ? repeat.eq('session_id', sessionId) : repeat.is('session_id', null);
    const { data: existing } = await repeat
      .order('occurred_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (existing) {
      await sb.from('error_events')
        .update({ seen_count: (existing.seen_count || 1) + 1 })
        .eq('id', existing.id);
    } else {
      const row = {
        source: 'client',
        kind,
        message,
        stack,
        path,
        release,
        session_id: sessionId,
        user_id: userId,
        user_agent: String(req.headers?.['user-agent'] || '').slice(0, 300),
        context: boundedContext(body.context),
        fingerprint: fp,
      };
      const { error } = (await sb.from('error_events').insert(row)) || {};
      if (error && LEGACY_KIND[kind]) {
        await sb.from('error_events').insert({ ...row, kind: LEGACY_KIND[kind], context: { ...(row.context || {}), kind } });
      }
    }
    return res.status(204).end();
  } catch {
    // Never surface telemetry failures to the app.
    return res.status(204).end();
  }
}
