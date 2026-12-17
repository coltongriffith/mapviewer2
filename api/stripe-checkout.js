// Create a Stripe Checkout session for the Pro subscription.
// POST { interval: 'month' | 'year' } with a Supabase bearer token.
// Returns { url } — the client redirects there; Stripe hosts the payment
// page, so no card data ever touches this app.

import { createHash } from 'node:crypto';
import { createClient } from '@supabase/supabase-js';
import { applyCors, handleMethods, rateLimited, rateLimitedShared } from './_lib/guard.js';
import { stripeRequest, stripeConfigured } from './_lib/stripe.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const SITE_URL = process.env.SITE_URL || 'https://www.explorationmaps.com';

// Stripe subscription states that still bill, or can still be paid back into
// service. `unpaid` counts: it is stored as canceled but the subscription
// exists and can resume when the invoice is paid.
const LIVE_SUBSCRIPTION = new Set(['active', 'trialing', 'past_due', 'unpaid', 'paused']);

async function resolveUser(req, sb) {
  const auth = req.headers?.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
  if (!token || token.length > 4096) return null;
  try {
    const { data, error } = await sb.auth.getUser(token);
    if (error) return null;
    return data?.user || null;
  } catch {
    return null;
  }
}

export default async function handler(req, res) {
  applyCors(req, res);
  res.setHeader('Cache-Control', 'no-store');
  if (handleMethods(req, res, ['POST'])) return;
  if (rateLimited(req, { max: 10, windowMs: 60_000, bucket: 'stripe-checkout' })) {
    return res.status(429).json({ error: 'rate limited — slow down and try again' });
  }
  if (!stripeConfigured() || !SUPABASE_URL || !SERVICE_KEY) {
    return res.status(503).json({ error: 'Billing is not configured yet.' });
  }

  // Explicit enum — an unrecognised interval is a client bug, not a reason to
  // silently start the monthly plan the user did not choose.
  const interval = req.body?.interval;
  if (interval !== 'month' && interval !== 'year') {
    return res.status(400).json({ error: "interval must be 'month' or 'year'." });
  }
  const priceId = interval === 'year'
    ? process.env.STRIPE_PRICE_YEARLY_ID
    : process.env.STRIPE_PRICE_MONTHLY_ID;
  if (!priceId) return res.status(503).json({ error: 'Billing is not configured yet.' });

  const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
  const user = await resolveUser(req, sb);
  if (!user) return res.status(401).json({ error: 'Sign in to upgrade.' });

  // Cross-instance limit keyed on the ACCOUNT, not the IP: the in-memory
  // limiter above does not hold across serverless instances (audit P1-10).
  if (await rateLimitedShared(sb, req, { bucket: 'stripe-checkout', subject: user.id, max: 10, windowSeconds: 300 })) {
    return res.status(429).json({ error: 'Too many checkout attempts — please wait a few minutes.' });
  }

  try {
    // Reuse the user's Stripe customer if they have one; create + persist
    // otherwise so future portal/checkout calls hit the same customer.
    const { data: planRow, error: planErr } = await sb
      .from('user_plans')
      .select('stripe_customer_id, plan, source, status, stripe_subscription_id')
      .eq('user_id', user.id).maybeSingle();
    // A failed plan lookup must not be treated as "no subscription" — that is
    // how duplicate subscriptions get created.
    if (planErr) return res.status(503).json({ error: 'Billing is temporarily unavailable. Please try again.' });

    // Already paying? Send them to the portal instead of selling a second
    // subscription. Covers double-clicks, two tabs, and stale UI.
    if (['active', 'trialing', 'past_due'].includes(planRow?.status) && planRow?.stripe_subscription_id) {
      return res.status(409).json({
        error: 'You already have an active subscription. Manage it in the billing portal.',
        code: 'ALREADY_SUBSCRIBED',
      });
    }

    let customerId = planRow?.stripe_customer_id || null;
    if (!customerId) {
      // Deterministic key: concurrent requests for the same user replay one
      // customer rather than creating several.
      const customer = await stripeRequest('/customers', {
        email: user.email,
        metadata: { supabase_user_id: user.id },
      }, { idempotencyKey: `customer:${user.id}` });
      customerId = customer.id;
      const { error: upsertErr } = await sb.from('user_plans').upsert(
        { user_id: user.id, stripe_customer_id: customerId, updated_at: new Date().toISOString() },
        { onConflict: 'user_id' },
      );
      if (upsertErr) {
        // The customer exists in Stripe but we could not record it. Failing
        // here (rather than proceeding) keeps the next attempt idempotent —
        // the same key returns the same customer.
        console.error(JSON.stringify({
          at: 'stripe-checkout', outcome: 'customer_persist_failed',
          user_id: user.id, message: String(upsertErr.message).slice(0, 200),
        }));
        return res.status(503).json({ error: 'Billing is temporarily unavailable. Please try again.' });
      }
    }

    // Our row can lag Stripe (a webhook still retrying), and a subscription
    // that went `unpaid` is stored as canceled while it still exists. Ask
    // Stripe directly, so a second subscription is never sold (BILL-2b).
    let reusable = null;
    const expiredIds = [];
    if (planRow?.stripe_customer_id) {
      const subs = await stripeRequest(`/subscriptions?customer=${encodeURIComponent(customerId)}&status=all&limit=20`, null, { method: 'GET' });
      if ((subs?.data || []).some((sub) => LIVE_SUBSCRIPTION.has(sub.status))) {
        return res.status(409).json({
          error: 'You already have an active subscription. Manage it in the billing portal.',
          code: 'ALREADY_SUBSCRIBED',
        });
      }
      // Only one checkout stays payable: a monthly tab and a yearly tab, or
      // two attempts in different 10-minute windows, otherwise leave two open
      // sessions that could both be paid. An open session for the very same
      // price is reused, not expired: Upgrade -> back out of Stripe -> Upgrade
      // again would otherwise expire the session and then (same idempotency
      // key) get the expired session's URL replayed back.
      const open = await stripeRequest(`/checkout/sessions?customer=${encodeURIComponent(customerId)}&status=open&limit=20`, null, { method: 'GET' });
      for (const stale of open?.data || []) {
        if (stale.mode !== 'subscription') continue;
        if (!reusable && stale.url && stale.metadata?.price_id === priceId) { reusable = stale; continue; }
        expiredIds.push(stale.id);
        try {
          await stripeRequest(`/checkout/sessions/${encodeURIComponent(stale.id)}/expire`, null, { idempotencyKey: `expire:${stale.id}` });
        } catch { /* already completed or expired: nothing left to pay */ }
      }
      if (reusable) return res.status(200).json({ url: reusable.url });
    }

    const session = await stripeRequest('/checkout/sessions', {
      mode: 'subscription',
      customer: customerId,
      client_reference_id: user.id,
      line_items: [{ price: priceId, quantity: 1 }],
      // Lets a later click find this session and reuse it (see above).
      metadata: { price_id: priceId, interval },
      subscription_data: { metadata: { supabase_user_id: user.id } },
      allow_promotion_codes: 'true',
      // The session id lets the client verify completion server-side instead
      // of trusting ?billing=success (see /api/stripe-session).
      success_url: `${SITE_URL}/?billing=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${SITE_URL}/?billing=cancelled`,
    }, {
      // Bucketed by a 10-minute window: still collapses double-clicks/duplicate
      // tabs into one session, but a genuine retry after a failure (a config
      // fix, a transient error) gets a fresh key instead of Stripe replaying a
      // stale cached error for up to 24 hours (confirmed via Stripe's own docs
      // — POST results, including 4xx errors, are cached per idempotency key).
      // The ids of sessions we just expired are part of the key: a replay of a
      // create that predates the expiry would hand back a session we have since
      // expired. With them, the key only repeats while the same sessions were
      // expired, i.e. when the cached session is still the open one. Hashed:
      // Stripe keys stop at 255 characters and there can be 20 ids.
      idempotencyKey: `checkout:${user.id}:${interval}:${priceId}:${Math.floor(Date.now() / 600_000)}${expiredIds.length ? `:${createHash('sha256').update(expiredIds.sort().join(',')).digest('hex').slice(0, 16)}` : ''}`,
    });
    return res.status(200).json({ url: session.url });
  } catch (e) {
    console.error(JSON.stringify({
      at: 'stripe-checkout', outcome: 'failed',
      user_id: user.id, message: String(e?.message || e).slice(0, 200),
    }));
    return res.status(502).json({ error: 'Could not start checkout. Please try again.' });
  }
}
