// Unsubscribe from lifecycle emails, served by api/feedback.js at
// /api/unsubscribe (vercel.json rewrite): the Hobby plan allows 12 functions.
//
//   GET  ?t=<token>   a page with one button. A GET never unsubscribes, because
//                     mail scanners and link previewers follow every link in a
//                     message and would opt people out without their knowing.
//   POST ?t=<token>   unsubscribes. This is also what a mail client's own
//                     "Unsubscribe" button sends (RFC 8058 one-click).
//
// The token is a random UUID stored per address, so the link carries no email
// address and cannot be guessed for someone else.

import { createClient } from '@supabase/supabase-js';
import { rateLimited } from './guard.js';

const SUPABASE_URL = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const SERVICE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function page(title, body) {
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="robots" content="noindex"><title>${title} | Exploration Maps</title><link rel="stylesheet" href="/unsubscribe.css"></head><body><main><p class="brand">Exploration Maps</p><h1>${title}</h1>${body}<p class="home"><a href="/">Back to Exploration Maps</a></p></main></body></html>`;
}

export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('X-Robots-Tag', 'noindex');
  const method = req.method || 'GET';
  if (method !== 'GET' && method !== 'POST') {
    res.setHeader('Allow', 'GET, POST');
    return res.status(405).send(page('Method not allowed', ''));
  }
  const token = String(req.query?.t || '').trim();
  if (!UUID_RE.test(token)) {
    return res.status(400).send(page('This link is not valid', '<p>Reply to any email from us and we will take you off the list.</p>'));
  }
  if (method === 'GET') {
    return res.status(200).send(page('Unsubscribe', `<p>Stop tips and product emails from Exploration Maps? Sign-in links and alerts you set up yourself still arrive.</p><form method="post" action="/api/unsubscribe?t=${token}"><button type="submit">Unsubscribe</button></form>`));
  }
  if (rateLimited(req, { max: 20, windowMs: 10 * 60_000, bucket: 'unsubscribe' })) {
    return res.status(429).send(page('Too many requests', '<p>Please try again in a few minutes.</p>'));
  }
  if (!SUPABASE_URL || !SERVICE_KEY) {
    return res.status(503).send(page('Something went wrong', '<p>Reply to any email from us and we will take you off the list.</p>'));
  }
  try {
    const sb = createClient(SUPABASE_URL, SERVICE_KEY, { auth: { persistSession: false } });
    const { error } = await sb.from('email_preferences')
      .update({ unsubscribed_at: new Date().toISOString() }).eq('unsub_token', token).is('unsubscribed_at', null);
    if (error) throw error;
    // The same answer whether or not the token matched a row: the page must not
    // confirm which tokens exist.
    return res.status(200).send(page('You are unsubscribed', '<p>You will not get any more tips or product emails from us.</p>'));
  } catch {
    return res.status(500).send(page('Something went wrong', '<p>Reply to any email from us and we will take you off the list.</p>'));
  }
}
