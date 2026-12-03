// Email transport for the alert engine.
//
// Separated from run.mjs so it can be tested without importing the job — that
// module calls main() at load and would try to reach Supabase.
//
// The contract callers depend on: THIS FUNCTION NEVER THROWS. It is invoked
// after the dispatcher has already claimed an alert row out of 'pending', and
// an escaping exception leaves that row in 'sending' — a status nothing
// selects and nothing requeues, so the reminder is lost rather than retried.
// Every failure comes back as a value instead.

import { credential } from '../lib/env.mjs';

export async function send(to, { subject, html, text }) {
  const from = process.env.TENURE_ALERT_FROM
    || 'Exploration Maps <notifications@explorationmaps.com>';
  try {
    // Read inside the try: credential() throws on a key carrying a newline,
    // which is a configuration fault, not a bad address. It has to read as a
    // retryable delivery failure so the reminder survives to the next run.
    const apiKey = credential('RESEND_API_KEY');
    if (!apiKey) return await sendViaDatabase(to, { subject, html, text, from });
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from, to, subject, html, text }),
    });
    const body = await res.json().catch(() => ({}));
    if (res.ok) return { ok: true, id: body.id };
    // 422 from Resend means the address itself is unusable — retrying will
    // fail identically forever.
    return { ok: false, error: body.message || `resend ${res.status}`, hardBounce: res.status === 422 };
  } catch (e) {
    // hardBounce stays false: our configuration being wrong must never mark a
    // recipient's address as permanently bad and burn their future alerts.
    return { ok: false, error: String(e?.message || e), hardBounce: false };
  }
}

// No RESEND_API_KEY in the job's environment: have the database send it with the key it keeps in Vault
// (public.send_job_email, service role only; 20261203010000_job_email_via_database.sql). The key never
// leaves the database. pg_net sends after the call returns, so Resend's reply is read back by polling
// public.job_email_result. Same contract as send(): never throws, every failure is a value.
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export async function sendViaDatabase(to, { subject, html, text, from }, { waitMs = 30000, stepMs = 1500 } = {}) {
  try {
    const url = (process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL || '').trim().replace(/\/+$/, '');
    const key = credential('SUPABASE_SERVICE_ROLE_KEY');
    if (!url || !key) return { ok: false, error: 'RESEND_API_KEY not configured, and no Supabase service credentials to send via the database', hardBounce: false };
    const rpc = async (fn, args) => {
      const res = await fetch(`${url}/rest/v1/rpc/${fn}`, {
        method: 'POST',
        headers: { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(args),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok) throw new Error(`${fn}: ${body?.message || res.status}`);
      return body;
    };
    const id = await rpc('send_job_email', { p_to: to, p_subject: subject, p_html: html, p_text: text, p_from: from });
    for (let waited = 0; waited <= waitMs; waited += stepMs) {
      await sleep(stepMs);
      const [r] = (await rpc('job_email_result', { p_id: id })) || [];
      if (!r) continue;
      if (r.error) return { ok: false, error: `resend request failed: ${r.error}`, hardBounce: false };
      let body = {};
      try { body = JSON.parse(r.body || '{}'); } catch { /* not JSON */ }
      if (r.status_code >= 200 && r.status_code < 300) return { ok: true, id: body.id || `pgnet:${id}` };
      return { ok: false, error: body.message || `resend ${r.status_code}`, hardBounce: r.status_code === 422 };
    }
    // Queued but no reply seen yet: it will most likely still send, but report it so the job can retry
    // rather than record it as delivered.
    return { ok: false, error: `queued (pg_net request ${id}) but no reply from Resend within ${Math.round(waitMs / 1000)} s`, hardBounce: false };
  } catch (e) {
    return { ok: false, error: String(e?.message || e), hardBounce: false };
  }
}
