#!/usr/bin/env node
// Lapse watch: email the admin about BC company claims worth a heads-up, so the company can be told by
// hand before (or right after) the ground is lost. Runs after every tenure sync and on a backup schedule
// (.github/workflows/lapse-watch.yml); public.lapse_watch_sent makes each claim go out once per stage:
//
//   expiring_14  runs out within 14 days        expiring_0  runs out at the end of today
//   expiring_3   runs out within 3 days         lapsed      gone from the registry (open or re-staked)
//
// Re-stakers usually take lapsed ground within a day, often before the registry shows the old claim gone,
// so the warnings before and on the good-to date are what make a heads-up useful. Only claims worth a
// message are sent (see WORTH). Each claim carries what it would cost to stake at BC's rates and a 0-10
// stake rating (should we stake it ourselves to sell or explore). Each run also steps a paper-trading
// simulation of that idea (public.claim_sim_step) and emails a summary of it once a week.
//
//   node scripts/lapse-watch/run.mjs              # send what is due
//   node scripts/lapse-watch/run.mjs --dry-run    # print the email, send and record nothing
//   node scripts/lapse-watch/run.mjs --days 30    # look back further for lapses (e.g. a first run)
//
// Env: SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, RESEND_API_KEY; recipient from LAPSE_WATCH_TO or
// TENURE_ADMIN_EMAIL, else public.lapse_watch_settings.recipient;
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
const money = (n) => `$${Number(n).toLocaleString('en', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;

// Worth a message: expiring ground of at least EXPIRING_MIN_HA for a company that holds other claims;
// lapsed ground still open of at least OPEN_MIN_HA, or at least LOST_MIN_HA lapsed in all.
export const WORTH = { EXPIRING_MIN_HA: 200, OPEN_MIN_HA: 50, LOST_MIN_HA: 200 };
export const OPEN_MIN_HA = WORTH.OPEN_MIN_HA;
export const LOST_MIN_HA = WORTH.LOST_MIN_HA;

// BC Mineral Titles Online registration fees (gov.bc.ca, "Mineral and placer title fees"): mineral cell
// claims $1.75/ha, placer $5.00/ha; staking needs a Free Miner Certificate ($500/yr company, $25 individual).
export const STAKE_FEE_PER_HA = { mineral: 1.75, placer: 5 };
export const stakeCost = (type, ha) => Math.round(Number(ha || 0) * (/placer/i.test(type || '') ? STAKE_FEE_PER_HA.placer : STAKE_FEE_PER_HA.mineral));

export function stageFor(daysLeft) {
  return daysLeft <= 0 ? 'expiring_0' : daysLeft <= 3 ? 'expiring_3' : 'expiring_14';
}

// [from, to): the last `days` days ending now, or the previous UTC day by default (kept for the tests).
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

const keyOf = (name) => String(name || '').toUpperCase().trim();

// Lapsed claims: one entry per company worth a message, ground still open first.
export function groupByCompany(rows, contacts = new Map()) {
  const by = new Map();
  for (const r of rows.filter((x) => x.likely_mistake)) {
    if (!by.has(r.company)) by.set(r.company, { company: r.company, contact: contacts.get(keyOf(r.company)) || null, active_claims: r.active_claims, active_ha: r.active_ha, own_claims_2km: 0, renewals_60d: r.renewals_60d, claims: [] });
    const c = by.get(r.company);
    c.own_claims_2km = Math.max(c.own_claims_2km, r.own_claims_2km || 0);
    c.claims.push({ ...r, kind: 'lapsed', open: !r.restaked_pct || r.restaked_pct < 50 });
  }
  const list = [...by.values()];
  for (const c of list) {
    c.claims.sort((a, b) => Number(b.open) - Number(a.open) || (b.area_ha || 0) - (a.area_ha || 0));
    c.open = c.claims.some((x) => x.open);
    c.ha = c.claims.reduce((s, x) => s + Number(x.area_ha || 0), 0);
    c.openHa = c.claims.filter((x) => x.open).reduce((s, x) => s + Number(x.area_ha || 0), 0);
  }
  return list.filter((c) => c.openHa >= WORTH.OPEN_MIN_HA || c.ha >= WORTH.LOST_MIN_HA)
    .sort((a, b) => Number(b.open) - Number(a.open) || b.ha - a.ha);
}

// Expiring claims: one entry per company and stage worth a message (company holds other claims too).
export function groupExpiring(rows, contacts = new Map()) {
  const by = new Map();
  for (const r of rows) {
    if ((r.active_claims || 0) < 2) continue; // its only claim: nothing suggests it means to keep going
    const kind = stageFor(r.days_left);
    const k = `${kind}|${r.company}`;
    if (!by.has(k)) by.set(k, { kind, company: r.company, contact: contacts.get(keyOf(r.company)) || null, active_claims: r.active_claims, active_ha: r.active_ha, renewals_60d: r.renewals_60d, claims: [] });
    by.get(k).claims.push({ ...r, kind });
  }
  const order = { expiring_0: 0, expiring_3: 1, expiring_14: 2 };
  return [...by.values()]
    .map((g) => ({ ...g, ha: g.claims.reduce((s, x) => s + Number(x.area_ha || 0), 0) }))
    .filter((g) => g.ha >= WORTH.EXPIRING_MIN_HA)
    .sort((a, b) => order[a.kind] - order[b.kind] || b.ha - a.ha);
}

// Drop claims already sent at that stage; drop companies left with nothing.
export function unsent(groups, sent) {
  return groups
    .map((g) => ({ ...g, claims: g.claims.filter((x) => !sent.has(`${x.tenure_id}|${x.kind}`)) }))
    .filter((g) => g.claims.length);
}

const typeWord = (x) => String(x.tenure_type || '').toLowerCase();
function claimLine(x) {
  const name = x.tenure_name ? `${x.tenure_name} (${x.tenure_number})` : `Tenure ${x.tenure_number}`;
  const cost = `to stake: about ${money(stakeCost(x.tenure_type, x.area_ha))}`;
  if (x.kind !== 'lapsed') {
    const when = x.days_left <= 0 ? 'runs out at the END OF TODAY' : `runs out in ${x.days_left} day${x.days_left === 1 ? '' : 's'}`;
    return `${name}, ${fmt(x.area_ha)} ha ${typeWord(x)}, good to ${x.good_to_date}: ${when}, not yet renewed (${cost})${ratingText(x.rating)}`;
  }
  const status = x.open
    ? `STILL OPEN${x.restaked_pct ? ` (${x.restaked_pct}% re-staked)` : ''}`
    : `re-staked ${x.restaked_pct}% by ${x.restaked_by} on ${x.restaked_on}`;
  return `${name}, ${fmt(x.area_ha)} ha ${typeWord(x)}, good to ${x.good_to_date}, gone ${x.gone_on}: ${status} (${cost})${ratingText(x.rating)}`;
}

// The 0-10 stake rating from public.claim_rating (20261203020000_claim_opportunities.sql): should we stake it
// ourselves if it lapses, and then sell it (to the company that dropped it or a neighbour) or explore it.
export function ratingText(r) {
  if (!r || r.score == null) return '';
  const play = r.play === 'sell'
    ? `sell${r.top_buyers?.length ? ` (likely buyers: ${r.top_buyers.join(', ')})` : ''}`
    : r.play === 'explore' ? `explore (${r.work_events} work filings on it)` : 'pass';
  return `. Stake rating ${Number(r.score).toFixed(1)}/10: ${play}`;
}

const SECTION = {
  expiring_0: 'Runs out at the end of today: tell them now',
  expiring_3: 'Runs out within 3 days',
  expiring_14: 'Runs out within 14 days',
  lapsed: 'Already lapsed',
};

export function renderEmail({ expiring = [], lapsed = [] }, { site = 'https://www.explorationmaps.com', syncedAt = null } = {}) {
  const groups = [...expiring, ...lapsed];
  const today = expiring.filter((g) => g.kind === 'expiring_0').length;
  const open = lapsed.filter((g) => g.open).length;
  const parts = [
    today && `${today} expiring today`,
    expiring.length - today && `${expiring.length - today} expiring soon`,
    lapsed.length && `${lapsed.length} lapsed${open ? ` (${open} still open)` : ''}`,
  ].filter(Boolean);
  const subject = `Lapse watch: ${parts.join(', ')}`;
  const contact = (g) => (g.contact ? [g.contact.ticker && `${g.contact.exchange || ''}:${g.contact.ticker}`.replace(/^:/, ''), g.contact.website].filter(Boolean).join(' · ') : '');
  const why = (g) => [
    `${fmt(g.active_claims)} active claims (${fmt(g.active_ha)} ha)`,
    g.own_claims_2km ? `${g.own_claims_2km} of its own claims within 2 km` : null,
    g.renewals_60d ? `${g.renewals_60d} good-to dates extended in the last 60 days` : null,
  ].filter(Boolean).join('; ');
  const total = (g) => money(g.claims.reduce((s, x) => s + stakeCost(x.tenure_type, x.area_ha), 0));
  const sections = Object.keys(SECTION).map((kind) => [kind, groups.filter((g) => (g.kind || 'lapsed') === kind)]).filter(([, gs]) => gs.length);
  const note = 'Stake cost is the BC Mineral Titles Online registration fee only ($1.75/ha mineral, $5.00/ha placer) and needs a Free Miner Certificate ($500/yr company, $25 individual); yearly upkeep after that is extra. Companies only: re-stakes by private individuals are not named. Check the registry before contacting anyone.';
  const synced = syncedAt ? ` Registry last synced ${syncedAt}.` : '';
  const text = [
    `BC company claims worth a heads-up.${synced}`,
    '',
    ...sections.flatMap(([kind, gs]) => [
      `== ${SECTION[kind]} ==`,
      ...gs.flatMap((g) => [
        `${g.company}${contact(g) ? ` (${contact(g)})` : ''}`,
        `  Still active: ${why(g)}`,
        ...g.claims.map((x) => `  - ${claimLine(x)}`),
        `  Cost to stake all of the above: about ${total(g)}`,
        '',
      ]),
    ]),
    note,
  ].join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F2040;max-width:720px">
<p>BC company claims worth a heads-up.${esc(synced)}</p>
${sections.map(([kind, gs]) => `<h2 style="font-size:17px;margin:26px 0 6px;color:${kind === 'expiring_0' ? '#C81E1E' : '#0F2040'}">${esc(SECTION[kind])}</h2>
${gs.map((g) => `<h3 style="margin:16px 0 4px;font-size:15px">${esc(g.company)}${g.open ? ' <span style="background:#C81E1E;color:#fff;font-size:11px;padding:2px 6px;border-radius:4px;vertical-align:middle">STILL OPEN</span>' : ''}</h3>
${contact(g) ? `<div style="color:#5B6B85;margin-bottom:4px">${g.contact.website ? `<a href="${esc(g.contact.website)}">${esc(contact(g))}</a>` : esc(contact(g))}</div>` : ''}
<div style="color:#3B4A66">Still active: ${esc(why(g))}</div>
<ul style="margin:6px 0 2px;padding-left:18px">${g.claims.map((x) => `<li style="margin:3px 0${x.open || x.kind === 'expiring_0' ? ';font-weight:bold' : ''}">${esc(claimLine(x))}</li>`).join('')}</ul>
<div style="color:#5B6B85">Cost to stake all of the above: about ${esc(total(g))}</div>`).join('\n')}`).join('\n')}
<p style="color:#5B6B85;font-size:12px;margin-top:24px">${esc(note)} Source: BC Mineral Titles Online, via the Exploration Maps tenure monitor (<a href="${esc(site)}">${esc(site.replace(/^https:\/\//, ''))}</a>).</p></div>`;
  return { subject, text, html };
}

// Weekly simulation summary: paper positions in claims rated 7+ that ran out (staked the day the ground
// opened, at the BC fee), and what happened next, which shows whether staking dropped ground to sell would pay.
// No sale prices are invented: it gives the cost and the price each strong-signal claim would need to fetch.
export const STRONG_SIGNALS = ['origin wanted it back', 'company took it'];
const SIGNAL_ORDER = ['origin wanted it back', 'company took it', 'origin staked nearby', 'rivals active nearby', 'individual took it', null];
const SIGNAL_LABEL = {
  'origin wanted it back': 'The company that dropped it re-staked it (a sell-back buyer)',
  'company took it': 'Another company staked it (a buyer)',
  'origin staked nearby': 'The company that dropped it staked next door',
  'rivals active nearby': 'Other companies staked next door',
  'individual took it': 'Only an individual re-staked it',
  null: 'Nothing yet',
};

// The companies among a position's re-stakers (not the dropping company, never an individual).
const companiesIn = (by) => String(by || '').split('; ').filter((x) => x && x !== 'the same company' && x !== 'an individual').join(', ');

export function renderSimSummary(positions, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const n = positions.length;
  const cost = positions.reduce((s, p) => s + Number(p.stake_cost || 0), 0);
  const count = (sig) => positions.filter((p) => (p.buyer_signal ?? null) === sig).length;
  const strong = positions.filter((p) => STRONG_SIGNALS.includes(p.buyer_signal)).length;
  const raced = positions.filter((p) => p.restaked_on && p.restaked_on <= p.opened_on).length;
  const fmc = 500;
  const breakEven = strong ? Math.ceil((cost + fmc) / strong) : null;
  const subject = `Claim sim: ${n} paper position${n === 1 ? '' : 's'}, ${money(cost)} to stake, ${strong} with a buyer`;
  const lines = [
    `Claim sim, ${today}. Every BC claim rated 7/10 or more that ran out since August is "staked" on paper the day its ground opened, at the BC fee, then watched.`,
    '',
    `Positions: ${n}. Paper cost: ${money(cost)} in registration fees, plus ${money(fmc)} for a year's company Free Miner Certificate.`,
    ...SIGNAL_ORDER.map((sig) => `  ${SIGNAL_LABEL[sig]}: ${count(sig)}`),
    `Taken the day the ground opened (we would have had to stake first, right after midnight): ${raced} of ${n}.`,
    breakEven
      ? `To break even, each of the ${strong} claims with a company buyer would need to sell for about ${money(breakEven)} (the cost of all ${n} positions spread over them), before yearly upkeep ($5-20/ha in work, or double in cash).`
      : 'No claim has a company buyer yet, so there is no break-even price yet.',
    '',
    'Top positions:',
    ...[...positions].sort((a, b) => Number(b.rating?.score || 0) - Number(a.rating?.score || 0)).slice(0, 15).map((p) =>
      `  - ${p.tenure_name ? `${p.tenure_name} (${p.tenure_number})` : `Tenure ${p.tenure_number}`}, ${fmt(p.area_ha)} ha, dropped by ${p.prior_holder}, opened ${p.opened_on}: rated ${Number(p.rating?.score || 0).toFixed(1)}, ${p.rating?.play || 'pass'}, cost ${money(p.stake_cost)}. ${SIGNAL_LABEL[p.buyer_signal ?? null]}${companiesIn(p.restaked_by) ? ` (${companiesIn(p.restaked_by)})` : ''}.`),
    '',
    'Rating (0-10, as known on the day the claim lapsed): work filed on it, whether a company with 10+ claims dropped it, companies holding ground within ~5 km, past transfers, new staking nearby in the last 90 days, size. Backtest Aug-Oct 2026: claims rated 7+ were re-staked within 30 days 78% of the time (17% by another company), against 37% (3%) for those under 3. Individuals are never named.',
  ];
  const text = lines.join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F2040;max-width:720px">${lines.map((l) => (l ? `<div style="margin:${l.startsWith('  ') ? '2px 0 2px 16px' : '8px 0'}">${esc(l.trim())}</div>` : '')).join('')}</div>`;
  return { subject, text, html };
}

export const simSummaryDue = (last, today = new Date()) => !last || (today - new Date(`${last}T00:00:00Z`)) / 864e5 >= 7;

async function runSim(sb, { dry, recipient }) {
  const step = await sb.rpc('claim_sim_step', { p_days: 7 });
  if (step.error) { console.error(`claim_sim_step failed: ${step.error.message}`); return; }
  console.log(`claim sim: ${JSON.stringify(step.data)}`);
  const { data: st } = await sb.from('lapse_watch_settings').select('id,last_sim_summary').limit(1);
  if (!dry && !simSummaryDue(st?.[0]?.last_sim_summary)) return;
  const { data: positions, error } = await sb.from('claim_sim_positions').select('*');
  if (error) { console.error(`claim_sim_positions read failed: ${error.message}`); return; }
  const mail = renderSimSummary(positions || []);
  if (dry) { console.log(`\nSubject: ${mail.subject}\n\n${mail.text}`); return; }
  if (!recipient) return;
  const res = await send(recipient, mail);
  if (!res.ok) { console.error(`sim summary not sent: ${res.error}`); return; }
  await sb.from('lapse_watch_settings').update({ last_sim_summary: new Date().toISOString().slice(0, 10) }).eq('id', st?.[0]?.id ?? true);
  console.log(`sim summary sent (${res.id})`);
}

// The recipient stored in the database (20261203000000_lapse_watch_recipient.sql), when no secret is set.
export async function settingsRecipient(sb) {
  const { data, error } = await sb.from('lapse_watch_settings').select('recipient').limit(1);
  if (error) return null;
  return data?.[0]?.recipient || null;
}

async function main() {
  const args = process.argv.slice(2);
  const dry = args.includes('--dry-run');
  const days = args.includes('--days') ? Number(args[args.indexOf('--days') + 1]) || 7 : 7;
  const now = new Date();
  const { url, key } = supabaseCredentials();
  const sb = createClient(url, key, { auth: { persistSession: false } });

  const [lap, exp, synced] = await Promise.all([
    sb.rpc('lapse_watch', { p_from: new Date(now - days * 864e5).toISOString(), p_to: now.toISOString() }),
    sb.rpc('lapse_watch_expiring', { p_days: 14 }),
    sb.from('tenures').select('last_synced_at').order('last_synced_at', { ascending: false }).limit(1),
  ]);
  if (lap.error) throw new Error(`lapse_watch failed: ${lap.error.message}`);
  if (exp.error) throw new Error(`lapse_watch_expiring failed: ${exp.error.message}`);
  const contacts = loadContacts();
  const ids = [...new Set([...(lap.data || []), ...(exp.data || [])].map((r) => r.tenure_id))];
  const sent = new Set();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await sb.from('lapse_watch_sent').select('tenure_id,kind').in('tenure_id', ids.slice(i, i + 200));
    if (error) throw new Error(`lapse_watch_sent read failed: ${error.message}`);
    for (const r of data || []) sent.add(`${r.tenure_id}|${r.kind}`);
  }
  const expiring = unsent(groupExpiring(exp.data || [], contacts), sent);
  const lapsed = unsent(groupByCompany(lap.data || [], contacts), sent);
  console.log(`lapse watch: ${exp.data?.length || 0} company claims expiring in 14 days, ${lap.data?.length || 0} lapsed in ${days} days; to send: ${expiring.length} expiring, ${lapsed.length} lapsed`);
  const recipient = process.env.LAPSE_WATCH_TO || process.env.TENURE_ADMIN_EMAIL || await settingsRecipient(sb);
  await runSim(sb, { dry, recipient });
  if (!expiring.length && !lapsed.length) return;

  // A stake rating on every claim in the email (a failure here only drops the ratings).
  const claims = [...expiring, ...lapsed].flatMap((g) => g.claims);
  const rated = await sb.rpc('claim_ratings', { p_ids: [...new Set(claims.map((x) => x.tenure_id))] });
  if (rated.error) console.error(`claim_ratings failed: ${rated.error.message}`);
  const byId = new Map((rated.data || []).map((r) => [r.tenure_id, r.rating]));
  for (const x of claims) x.rating = byId.get(x.tenure_id) || null;

  const syncedAt = synced.data?.[0]?.last_synced_at ? new Date(synced.data[0].last_synced_at).toISOString().replace('T', ' ').slice(0, 16) + ' UTC' : null;
  const mail = renderEmail({ expiring, lapsed }, { site: process.env.SITE_URL || undefined, syncedAt });
  if (dry) { console.log(`\nSubject: ${mail.subject}\n\n${mail.text}`); return; }
  if (!recipient) throw new Error('No recipient: set the LAPSE_WATCH_TO secret or public.lapse_watch_settings.recipient');
  const res = await send(recipient, mail);
  if (!res.ok) throw new Error(`Email not sent: ${res.error}`);
  const rows = [...expiring, ...lapsed].flatMap((g) => g.claims.map((x) => ({ tenure_id: x.tenure_id, kind: x.kind })));
  const { error } = await sb.from('lapse_watch_sent').upsert(rows, { onConflict: 'tenure_id,kind', ignoreDuplicates: true });
  if (error) console.error(`sent, but not recorded (may repeat next run): ${error.message}`);
  console.log(`sent (${res.id}), ${rows.length} claim stages recorded`);
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) main().catch((e) => { console.error(e.message || e); process.exit(1); });
