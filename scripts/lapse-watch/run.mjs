#!/usr/bin/env node
// Lapse watch: once a day, email the admin a contact list of companies that look like they let
// BC claims expire by mistake, so they can be told (by hand). Only lapses worth a message are
// included (see OPEN_MIN_HA / LOST_MIN_HA). Rows come from public.lapse_watch
// (supabase/migrations/20261202210000_lapse_watch.sql). Nothing is sent when there is nothing to say.
//
//   node scripts/lapse-watch/run.mjs              # yesterday (UTC), send if anything
//   node scripts/lapse-watch/run.mjs --dry-run    # print the email, send nothing
//   node scripts/lapse-watch/run.mjs --days 30    # look back further (e.g. a first run)
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY, LAPSE_WATCH_TO or TENURE_ADMIN_EMAIL,
// TENURE_ALERT_FROM (optional), SITE_URL (optional).

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { supabaseCredentials } from '../lib/env.mjs';
import { send } from '../tenure-alerts/send.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const fmt = (n) => (n == null ? '?' : Number(n).toLocaleString('en', { maximumFractionDigits: 0 }));

// [from, to): the previous UTC day by default.
export function windowFor(now = new Date(), days = 1) {
  const to = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return { from: new Date(to.getTime() - days * 864e5), to };
}

// Registry holder name → listed company (ticker, website) from the company-page data, when we have it.
export function loadContacts(root = ROOT) {
  const out = new Map();
  try {
    const [head, ...lines] = fs.readFileSync(path.join(root, 'data/pseo/matches.csv'), 'utf8').trim().split('\n');
    const cols = head.split(',');
    const facts = JSON.parse(fs.readFileSync(path.join(root, 'data/pseo/manual/company_facts.json'), 'utf8'));
    for (const line of lines) {
      const cells = line.match(/("([^"]|"")*"|[^,]*)(,|$)/g).map((c) => c.replace(/,$/, '').replace(/^"|"$/g, '').replace(/""/g, '"'));
      const r = Object.fromEntries(cols.map((c, i) => [c, cells[i]]));
      if (!r.owner_raw) continue;
      out.set(r.owner_raw.toUpperCase().trim(), { ticker: r.ticker, exchange: r.exchange, website: facts[r.ticker]?.website || null });
    }
  } catch { /* contacts are a convenience; the email works without them */ }
  return out;
}

// Worth a message: ground still open (they can re-stake it) of at least OPEN_MIN_HA, or at least
// LOST_MIN_HA lapsed in all. Smaller lapses are left out of the email.
export const OPEN_MIN_HA = 50;
export const LOST_MIN_HA = 200;

// One entry per company worth a message, claims still open first, then by area.
export function groupByCompany(rows, contacts = new Map()) {
  const by = new Map();
  for (const r of rows.filter((x) => x.likely_mistake)) {
    const key = r.company;
    if (!by.has(key)) by.set(key, { company: key, contact: contacts.get(String(key).toUpperCase().trim()) || null, active_claims: r.active_claims, active_ha: r.active_ha, own_claims_2km: 0, renewals_60d: r.renewals_60d, claims: [] });
    const c = by.get(key);
    c.own_claims_2km = Math.max(c.own_claims_2km, r.own_claims_2km || 0);
    c.claims.push({ ...r, open: !r.restaked_pct || r.restaked_pct < 50 });
  }
  const list = [...by.values()];
  for (const c of list) {
    c.claims.sort((a, b) => Number(b.open) - Number(a.open) || (b.area_ha || 0) - (a.area_ha || 0));
    c.open = c.claims.some((x) => x.open);
    c.ha = c.claims.reduce((s, x) => s + Number(x.area_ha || 0), 0);
    c.openHa = c.claims.filter((x) => x.open).reduce((s, x) => s + Number(x.area_ha || 0), 0);
  }
  return list.filter((c) => c.openHa >= OPEN_MIN_HA || c.ha >= LOST_MIN_HA).sort((a, b) => Number(b.open) - Number(a.open) || b.ha - a.ha);
}

function claimLine(x) {
  const name = x.tenure_name ? `${x.tenure_name} (${x.tenure_number})` : `Tenure ${x.tenure_number}`;
  const status = x.open
    ? `STILL OPEN${x.restaked_pct ? ` (${x.restaked_pct}% re-staked)` : ''}`
    : `re-staked ${x.restaked_pct}% by ${x.restaked_by} on ${x.restaked_on}`;
  return `${name}, ${fmt(x.area_ha)} ha ${String(x.tenure_type || '').toLowerCase()}, good to ${x.good_to_date}, gone ${x.gone_on}: ${status}`;
}

export function renderEmail(groups, { from, to, site = 'https://www.explorationmaps.com' }) {
  const day = (d) => d.toISOString().slice(0, 10);
  const span = to - from <= 864e5 ? day(from) : `${day(from)} to ${day(new Date(to - 1))}`;
  const open = groups.filter((g) => g.open).length;
  const subject = `Lapse watch: ${groups.length} compan${groups.length === 1 ? 'y' : 'ies'} may have let BC claims expire by mistake${open ? ` (${open} still open)` : ''}`;
  const why = (g) => [
    `${fmt(g.active_claims)} active claims (${fmt(g.active_ha)} ha)`,
    g.own_claims_2km ? `${g.own_claims_2km} of its own claims within 2 km` : null,
    g.renewals_60d ? `${g.renewals_60d} good-to dates extended in the last 60 days` : null,
  ].filter(Boolean).join('; ');
  const contact = (g) => (g.contact ? [g.contact.ticker && `${g.contact.exchange || ''}:${g.contact.ticker}`.replace(/^:/, ''), g.contact.website].filter(Boolean).join(' · ') : '');
  const text = [
    `Claims that ran out ${span} held by companies that still look active. "STILL OPEN" means no one has re-staked the ground yet, so a heads-up could let them recover it.`,
    '',
    ...groups.flatMap((g) => [
      `${g.company}${contact(g) ? ` (${contact(g)})` : ''}`,
      `  Why it looks like a mistake: ${why(g)}`,
      ...g.claims.map((x) => `  - ${claimLine(x)}`),
      '',
    ]),
    'Source: BC Mineral Titles Online, via the Exploration Maps tenure monitor. Re-stakes by private individuals are not named. Check the registry before contacting anyone: a re-stake by "an individual" can be the company\'s own agent.',
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F2040;max-width:720px">
<p>Claims that ran out <b>${esc(span)}</b>, held by companies that still look active. <b>Still open</b> means no one has re-staked the ground yet, so a heads-up could let them recover it.</p>
${groups.map((g) => `<h3 style="margin:22px 0 4px;font-size:16px">${esc(g.company)}${g.open ? ' <span style="background:#C81E1E;color:#fff;font-size:11px;padding:2px 6px;border-radius:4px;vertical-align:middle">STILL OPEN</span>' : ''}</h3>
${contact(g) ? `<div style="color:#5B6B85;margin-bottom:4px">${g.contact.website ? `<a href="${esc(g.contact.website)}">${esc(contact(g))}</a>` : esc(contact(g))}</div>` : ''}
<div style="color:#3B4A66">Why it looks like a mistake: ${esc(why(g))}</div>
<ul style="margin:6px 0 0;padding-left:18px">${g.claims.map((x) => `<li style="margin:3px 0${x.open ? ';font-weight:bold' : ''}">${esc(claimLine(x))}</li>`).join('')}</ul>`).join('\n')}
<p style="color:#5B6B85;font-size:12px;margin-top:24px">Source: BC Mineral Titles Online, via the Exploration Maps tenure monitor (<a href="${esc(site)}">${esc(site.replace(/^https:\/\//, ''))}</a>). Re-stakes by private individuals are not named. Check the registry before contacting anyone: a re-stake by "an individual" can be the company's own agent.</p></div>`;
  return { subject, text, html };
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const days = Number(args[args.indexOf('--days') + 1]) || 1;
  const { from, to } = windowFor(new Date(), args.includes('--days') ? days : 1);
  const { url, key } = supabaseCredentials();
  const sb = createClient(url, key, { auth: { persistSession: false } });
  const { data, error } = await sb.rpc('lapse_watch', { p_from: from.toISOString(), p_to: to.toISOString() });
  if (error) throw new Error(`lapse_watch failed: ${error.message}`);
  const groups = groupByCompany(data || [], loadContacts());
  console.log(`lapse watch ${from.toISOString()} → ${to.toISOString()}: ${data?.length || 0} lapsed company claims, ${groups.length} likely mistakes`);
  if (!groups.length) return;
  const mail = renderEmail(groups, { from, to, site: process.env.SITE_URL || undefined });
  if (dry) { console.log(`\nSubject: ${mail.subject}\n\n${mail.text}`); return; }
  const recipient = process.env.LAPSE_WATCH_TO || process.env.TENURE_ADMIN_EMAIL;
  if (!recipient) throw new Error('No recipient: set the LAPSE_WATCH_TO or TENURE_ADMIN_EMAIL secret');
  const res = await send(recipient, mail);
  if (!res.ok) throw new Error(`Email not sent: ${res.error}`);
  console.log(`sent (${res.id})`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e.message || e); process.exit(1); });
