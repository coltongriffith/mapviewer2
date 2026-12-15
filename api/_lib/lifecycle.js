// Lifecycle email sending, shared by /api/track (welcome a lead at once) and
// scripts/lifecycle-emails/run.mjs (everything on a schedule).
//
// Mail goes out through public.send_lifecycle_email, which keeps the Resend
// key in Vault, so neither Vercel nor the GitHub job holds it. pg_net sends
// after the call returns: a row is written as 'queued' with the request id,
// and the scheduled job reads the provider's reply back later.
//
// Idempotency is the unique (email, step) index on lifecycle_emails: a sender
// claims a step by inserting its row, and whoever loses the insert sends
// nothing. NOTHING HERE THROWS to its caller: a lead capture must succeed
// whether or not the welcome could be sent.

import {
  renderLifecycleEmail, normalizeEmail, FROM, REPLY_TO, MAX_ATTEMPTS,
} from '../../shared/lifecycleEmails.js';
import { LIFECYCLE_FACTS } from '../../shared/lifecycleFacts.js';

/** The address's preferences row, created on first use so it has a token. */
export async function ensurePreferences(sb, email) {
  const addr = normalizeEmail(email);
  await sb.from('email_preferences').upsert({ email: addr }, { onConflict: 'email', ignoreDuplicates: true });
  const { data, error } = await sb.from('email_preferences')
    .select('email, unsub_token, unsubscribed_at, bounced_at').eq('email', addr).maybeSingle();
  if (error) throw error;
  return data;
}

/**
 * Claim a step for an address. Returns the row to send against, or null when
 * another sender has it or it is already done.
 */
async function claim(sb, email, step, { retry = false } = {}) {
  if (retry) {
    const { data } = await sb.from('lifecycle_emails')
      .update({ status: 'sending', updated_at: new Date().toISOString() })
      .eq('email', email).eq('step', step).eq('status', 'failed').lt('attempts', MAX_ATTEMPTS)
      .select('id, attempts').maybeSingle();
    return data || null;
  }
  const { data, error } = await sb.from('lifecycle_emails')
    .insert({ email, step, status: 'sending' }).select('id, attempts').maybeSingle();
  // 23505: the unique index says someone else already has this step.
  if (error) { if (error.code === '23505') return null; throw error; }
  return data;
}

/**
 * Send one lifecycle step to one address.
 * @returns {Promise<{status: 'queued'|'skipped'|'taken'|'failed', reason?: string}>}
 */
export async function sendLifecycleStep(sb, { email, step, recipient = {}, mailingAddress = null, retry = false, dryRun = false }) {
  const addr = normalizeEmail(email);
  try {
    const prefs = await ensurePreferences(sb, addr);
    if (!prefs) return { status: 'failed', reason: 'no preferences row' };
    if (prefs.unsubscribed_at || prefs.bounced_at) return { status: 'skipped', reason: 'opted_out' };
    const mail = renderLifecycleEmail(step, recipient, LIFECYCLE_FACTS, { token: prefs.unsub_token, mailingAddress });
    if (dryRun) return { status: 'queued', dryRun: true, mail };

    const row = await claim(sb, addr, step, { retry });
    if (!row) return { status: 'taken' };
    const attempts = (row.attempts || 0) + 1;
    const { data: requestId, error } = await sb.rpc('send_lifecycle_email', {
      p_to: addr, p_subject: mail.subject, p_html: mail.html, p_text: mail.text,
      p_from: FROM, p_reply_to: REPLY_TO, p_headers: mail.headers,
    });
    const now = new Date().toISOString();
    if (error) {
      await sb.from('lifecycle_emails').update({ status: 'failed', attempts, error: String(error.message || error).slice(0, 500), updated_at: now }).eq('id', row.id);
      return { status: 'failed', reason: error.message };
    }
    await sb.from('lifecycle_emails').update({ status: 'queued', attempts, net_request_id: requestId, error: null, updated_at: now }).eq('id', row.id);
    return { status: 'queued', requestId };
  } catch (e) {
    return { status: 'failed', reason: String(e?.message || e) };
  }
}

/** Record a step as deliberately not sent, so it is never reconsidered. */
export async function skipLifecycleStep(sb, { email, step, reason }) {
  const { error } = await sb.from('lifecycle_emails')
    .upsert({ email: normalizeEmail(email), step, status: 'skipped', error: reason, updated_at: new Date().toISOString() }, { onConflict: 'email,step' });
  return !error;
}

/** Welcome someone who just left their address at the export gate. */
export async function welcomeLead(sb, email) {
  try {
    const addr = normalizeEmail(email);
    let hasAccount = false;
    try {
      const { data } = await sb.rpc('lifecycle_recipients', { p_since: '1970-01-01T00:00:00Z' }).eq('email', addr).maybeSingle();
      hasAccount = Boolean(data?.has_account);
    } catch { /* the welcome still goes, worded for someone without an account */ }
    const result = await sendLifecycleStep(sb, { email: addr, step: 'welcome', recipient: { has_account: hasAccount } });
    if (result.status === 'queued') {
      // Kept for the admin leads view, which reads leads.welcomed_at.
      await sb.from('leads').update({ welcomed_at: new Date().toISOString() }).eq('email', addr).is('welcomed_at', null);
    }
    return result;
  } catch (e) {
    return { status: 'failed', reason: String(e?.message || e) };
  }
}
