#!/usr/bin/env node
// Lifecycle emails — welcome, then two follow-ups.
//
//   node scripts/lifecycle-emails/run.mjs            reconcile, then send what is due
//   node scripts/lifecycle-emails/run.mjs --dry-run  print what would be sent; change nothing
//
// Scheduled by .github/workflows/lifecycle-emails.yml. Safe to re-run at any
// time: a step is claimed by inserting its (email, step) row, which the
// database allows once, so two overlapping runs cannot both send it.
//
// The schedule and the copy live in shared/lifecycleEmails.js (pure, tested).
// A lead is welcomed on the spot by /api/track; this job welcomes people who
// created an account without passing the export gate, retries failures, sends
// the follow-ups, and reads back the provider's replies to earlier sends.
//
// Environment:
//   SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY   required
//   LIFECYCLE_START             only addresses first seen on or after this are
//                               emailed (default below), so switching the
//                               sequence on never mails people from months ago
//   LIFECYCLE_MAILING_ADDRESS   the sender's postal address, shown in the
//                               footer. The two follow-ups are commercial
//                               messages and are HELD until this is set.
//   LIFECYCLE_EMAILS_PAUSED=1   send nothing (reconcile still runs)
// Both can instead be set in the database, in public.lifecycle_settings.

import { pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '../lib/env.mjs';
import { nextAction } from '../../shared/lifecycleEmails.js';
import { sendLifecycleStep, skipLifecycleStep } from '../../api/_lib/lifecycle.js';

export const DEFAULT_START = '2026-12-15T00:00:00Z';
// A queued row whose reply never shows up (pg_net keeps replies for a few
// hours) is assumed delivered rather than sent a second time.
const ASSUME_SENT_AFTER_MS = 6 * 3600_000;
const MAX_PER_RUN = 200;

function client() {
  const { url, key } = supabaseCredentials();
  return createClient(url, key, { auth: { persistSession: false } });
}

/** Read back Resend's answer for rows handed to pg_net by an earlier send. */
export async function reconcile(sb, { now = new Date() } = {}) {
  const out = { sent: 0, failed: 0, bounced: 0, waiting: 0 };
  const { data: rows, error } = await sb.from('lifecycle_emails')
    .select('id, email, step, net_request_id, updated_at').eq('status', 'queued').limit(1000);
  if (error) throw error;
  for (const row of rows || []) {
    const stamp = new Date().toISOString();
    let reply = null;
    if (row.net_request_id != null) {
      const { data } = await sb.rpc('job_email_result', { p_id: row.net_request_id });
      reply = (data || [])[0] || null;
    }
    if (!reply) {
      if (now.getTime() - new Date(row.updated_at).getTime() > ASSUME_SENT_AFTER_MS) {
        await sb.from('lifecycle_emails').update({ status: 'sent', sent_at: row.updated_at, updated_at: stamp }).eq('id', row.id);
        out.sent += 1;
      } else out.waiting += 1;
      continue;
    }
    let body = {};
    try { body = JSON.parse(reply.body || '{}'); } catch { /* not JSON */ }
    if (!reply.error && reply.status_code >= 200 && reply.status_code < 300) {
      await sb.from('lifecycle_emails').update({ status: 'sent', provider_id: body.id || null, sent_at: row.updated_at, updated_at: stamp }).eq('id', row.id);
      out.sent += 1;
      continue;
    }
    const message = String(reply.error || body.message || `resend ${reply.status_code}`).slice(0, 500);
    await sb.from('lifecycle_emails').update({ status: 'failed', error: message, updated_at: stamp }).eq('id', row.id);
    out.failed += 1;
    // 422: the address itself is unusable. Stop writing to it.
    if (reply.status_code === 422) {
      await sb.from('email_preferences').upsert({ email: row.email, bounced_at: stamp }, { onConflict: 'email' });
      out.bounced += 1;
    }
  }
  return out;
}

export async function run({ sb, now = new Date(), dryRun = false, env = process.env, log = console.log } = {}) {
  const since = env.LIFECYCLE_START || DEFAULT_START;
  // Settings live in the database (public.lifecycle_settings); the job's own
  // variables win when set.
  const { data: settings } = await sb.from('lifecycle_settings').select('mailing_address, paused').maybeSingle();
  const mailingAddress = (env.LIFECYCLE_MAILING_ADDRESS || settings?.mailing_address || '').trim() || null;
  const paused = env.LIFECYCLE_EMAILS_PAUSED === '1' || Boolean(settings?.paused);

  if (!dryRun) {
    const r = await reconcile(sb, { now });
    log(`[lifecycle] replies read back: ${r.sent} sent, ${r.failed} failed (${r.bounced} bad address), ${r.waiting} still waiting.`);
  }

  const { data: recipients, error } = await sb.rpc('lifecycle_recipients', { p_since: since });
  if (error) throw error;
  const emails = (recipients || []).map((r) => r.email);
  const [{ data: logRows, error: e1 }, { data: prefRows, error: e2 }] = emails.length
    ? await Promise.all([
      sb.from('lifecycle_emails').select('email, step, status, attempts').in('email', emails),
      sb.from('email_preferences').select('email, unsubscribed_at, bounced_at').in('email', emails),
    ])
    : [{ data: [] }, { data: [] }];
  if (e1) throw e1;
  if (e2) throw e2;
  const logByEmail = new Map();
  for (const row of logRows || []) logByEmail.set(row.email, [...(logByEmail.get(row.email) || []), row]);
  const prefsByEmail = new Map((prefRows || []).map((p) => [p.email, p]));

  const tally = { queued: 0, skipped: 0, held: 0, failed: 0, taken: 0 };
  log(`[lifecycle] ${emails.length} address(es) first seen since ${since}.`
    + `${mailingAddress ? '' : ' No LIFECYCLE_MAILING_ADDRESS: follow-ups are held.'}${paused ? ' PAUSED.' : ''}`);

  for (const r of recipients || []) {
    if (tally.queued >= MAX_PER_RUN) { log(`[lifecycle] stopping at ${MAX_PER_RUN} sends; the rest go next run.`); break; }
    const next = nextAction(r, logByEmail.get(r.email), prefsByEmail.get(r.email), { now, followUpsEnabled: Boolean(mailingAddress) });
    if (next.action === 'none') continue;
    // Addresses are not written to the job log, which is readable by anyone
    // with access to the repository's Actions tab.
    const who = `${r.email.slice(0, 2)}…@${r.email.split('@')[1]}`;
    if (next.action === 'hold') { tally.held += 1; continue; }
    if (next.action === 'skip') {
      tally.skipped += 1;
      log(`[lifecycle] skip ${next.step} for ${who}: ${next.reason}`);
      if (!dryRun) await skipLifecycleStep(sb, { email: r.email, step: next.step, reason: next.reason });
      continue;
    }
    if (paused) continue;
    const result = await sendLifecycleStep(sb, { email: r.email, step: next.step, recipient: r, mailingAddress, retry: Boolean(next.retry), dryRun });
    tally[result.status] = (tally[result.status] || 0) + 1;
    log(`[lifecycle] ${dryRun ? 'would send' : result.status} ${next.step} to ${who}${result.reason ? `: ${result.reason}` : ''}`);
    if (dryRun && result.mail) log(`\n--- ${result.mail.subject} ---\n${result.mail.text}\n`);
    if (!dryRun && result.status === 'queued' && next.step === 'welcome') {
      await sb.from('leads').update({ welcomed_at: now.toISOString() }).eq('email', r.email).is('welcomed_at', null);
    }
  }
  log(`[lifecycle] ${dryRun ? 'dry run: ' : ''}${tally.queued} sent to the provider, ${tally.skipped} skipped, ${tally.held} held, ${tally.failed} failed.`);
  return tally;
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const dryRun = process.argv.includes('--dry-run');
  run({ sb: client(), dryRun }).then((t) => {
    // A failed send is retried next run; only a run that could not work at all exits non-zero.
    if (t.failed > 0) console.log('[lifecycle] some sends failed and will be retried.');
  }, (e) => { console.error(`[lifecycle] failed: ${e?.message || e}`); process.exit(1); });
}
