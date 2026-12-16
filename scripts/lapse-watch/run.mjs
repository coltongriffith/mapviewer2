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
// A sell-back candidate: a company drop rated this high on public.sellback_rating (20261203060000_sellback_mistake_rating.sql)
// is sent whatever its size, at the top of the email.
export const SELLBACK_MIN = 8;
// Within budget: under $1,000 to stake, or rated 9+ with research confirming active exploration (public.sellback_in_budget).
export const STAKE_BUDGET = 1000;
export const strongSellback = (x) => Number(x?.sellback?.score) >= SELLBACK_MIN && x.sellback.in_budget !== false;
export const isSellback = (x) => strongSellback(x) && (x.kind !== 'lapsed' || x.open !== false);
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
  for (const r of rows.filter((x) => x.likely_mistake || strongSellback(x) || isHoldCandidate({ ...x, kind: 'lapsed' }))) {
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
  return list.filter((c) => c.openHa >= WORTH.OPEN_MIN_HA || c.ha >= WORTH.LOST_MIN_HA || c.claims.some(isSellback) || c.claims.some(isHoldCandidate))
    .sort((a, b) => Number(b.open) - Number(a.open) || b.ha - a.ha);
}

// Expiring claims: one entry per company and stage worth a message (company holds other claims too).
export function groupExpiring(rows, contacts = new Map()) {
  const by = new Map();
  for (const r of rows) {
    if ((r.active_claims || 0) < 2 && !strongSellback(r) && !isHoldCandidate(r)) continue; // its only claim: nothing suggests it means to keep going
    const kind = stageFor(r.days_left);
    const k = `${kind}|${r.company}`;
    if (!by.has(k)) by.set(k, { kind, company: r.company, contact: contacts.get(keyOf(r.company)) || null, active_claims: r.active_claims, active_ha: r.active_ha, renewals_60d: r.renewals_60d, claims: [] });
    by.get(k).claims.push({ ...r, kind });
  }
  const order = { expiring_0: 0, expiring_3: 1, expiring_14: 2 };
  return [...by.values()]
    .map((g) => ({ ...g, ha: g.claims.reduce((s, x) => s + Number(x.area_ha || 0), 0) }))
    .filter((g) => g.ha >= WORTH.EXPIRING_MIN_HA || g.claims.some(isSellback) || g.claims.some(isHoldCandidate))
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
    return `${name}, ${fmt(x.area_ha)} ha ${typeWord(x)}, good to ${x.good_to_date}: ${when}, not yet renewed (${cost})${ratingText(x.sellback)}`;
  }
  const status = x.open
    ? `STILL OPEN${x.restaked_pct ? ` (${x.restaked_pct}% re-staked)` : ''}`
    : `re-staked ${x.restaked_pct}% by ${x.restaked_by} on ${x.restaked_on}`;
  return `${name}, ${fmt(x.area_ha)} ha ${typeWord(x)}, good to ${x.good_to_date}, gone ${x.gone_on}: ${status} (${cost})${ratingText(x.sellback)}`;
}

// The 0-10 sell-back rating (public.sellback_rating): how likely the company dropped it by mistake and would buy it back.
export function ratingText(r) {
  if (!r || r.score == null || !r.company) return '';
  return `. Sell-back rating ${Number(r.score).toFixed(1)}/10`;
}

// BC upkeep for a mineral cell claim (Mineral Tenure Act Regulation s.8): work per hectare by anniversary year, and cash
// in lieu at double. Cash in lieu only moves the good-to date one year at a time, so cash-only holding is paid yearly.
export const WORK_PER_HA = [5, 5, 10, 10, 15, 15, 20];
export function holdCosts(type, ha, years = 4) {
  if (/placer/i.test(type || '')) return null; // placer upkeep differs; not modelled
  const stake = Number(ha || 0) * STAKE_FEE_PER_HA.mineral;
  let total = stake;
  const rows = [{ label: 'stake (first year)', cost: Math.round(stake), total: Math.round(total) }];
  for (let y = 1; y <= years; y++) {
    const cost = Number(ha || 0) * WORK_PER_HA[Math.min(y, WORK_PER_HA.length) - 1] * 2;
    total += cost;
    rows.push({ label: `year ${y + 1} (cash in lieu)`, cost: Math.round(cost), total: Math.round(total) });
  }
  return rows;
}
// Hold cap: stake plus two years of cash in lieu. Past that, stop paying unless a buyer has answered.
export const holdCap = (type, ha) => holdCosts(type, ha, 2)?.at(-1)?.total ?? null;

// How the ground would be sold back, from the holder's money (researched) and who else touches it.
//   best   - looks like a mistake (8+) and the holder has cash: a cash buy-back
//   cash   - the holder has cash but the drop may be deliberate: a small cash ask
//   shares - the holder needs the ground (touches its claims or it explores there) but is short of cash: shares + NSR
//   second - another company's claims touch it: pitch them instead
//   weak   - no clear buyer yet
export function dealRoute(sellback, context) {
  const score = Number(sellback?.score) || 0;
  const fin = context?.finances || 'unknown';
  const needs = Number(sellback?.touching) > 0 || ['active', 'some'].includes(sellback?.research);
  const others = (context?.other_buyers || []).map((b) => b.company);
  const second = others.length ? ` Second buyer: ${others.join(', ')} (claims touching it).` : '';
  if (fin === 'cash' && score >= SELLBACK_MIN) return { tier: 'best', text: `Best case: looks like a mistake and ${sellback?.company || 'the company'} has cash. Ask for a cash buy-back.${second}` };
  if (fin === 'cash') return { tier: 'cash', text: `Has cash, but the drop may be deliberate: keep the cash ask small.${second}` };
  if (fin === 'tight' && needs) return { tier: 'shares', text: `Needs the ground but is short of cash: offer it for shares plus a 1-2% NSR.${second}` };
  if (others.length) return { tier: 'second', text: `The holder may not pay.${second}` };
  if (fin === 'unknown') return { tier: 'unknown', text: 'Holder\'s finances not researched yet.' };
  return { tier: 'weak', text: 'No clear buyer yet: hold only while it is cheap.' };
}

// Cheap holds that are not likely mistakes but have a buyer route: shown under the sell-back list.
export const HOLD_MIN = 5;
export const isHoldCandidate = (x) => !isSellback(x) && Number(x?.sellback?.score) >= HOLD_MIN && !!x.sellback?.company
  && (x.kind !== 'lapsed' || x.open !== false) && stakeCost(x.tenure_type, x.area_ha) <= 200
  && ['best', 'cash', 'shares', 'second'].includes(dealRoute(x.sellback, x.context).tier);

// The context lines under a candidate: deal route, buyers, staking, decision date, work, hold costs.
export function contextLines(x) {
  const c = x.context;
  if (!c) return [];
  const st = c.staking_12mo || {};
  const next = c.holder_next;
  const hold = holdCosts(x.tenure_type, x.area_ha, 3);
  return [
    `Deal: ${dealRoute(x.sellback, c).text}${c.finances_note ? ` (${c.finances_note})` : ''}`,
    (st.company_claims || st.individual_claims) ? `Staking within ~5 km, last 12 months: ${st.company_claims || 0} company claims${st.companies?.length ? ` (${st.companies.join(', ')})` : ''}, ${st.individual_claims || 0} by individuals` : null,
    next ? `Watch: ${x.sellback?.company || 'the holder'} has ${next.claims} claims nearby (${fmt(next.ha)} ha) good to ${next.date}. Renewed means it is still a buyer; dropped means more ground opens` : null,
    c.work_on_claim ? `Work on the claim: ${c.work_on_claim}` : null,
    c.nearby_work ? `Nearby work: ${c.nearby_work}` : null,
    hold ? `Hold cost: ${hold.map((r) => `${r.label} ${money(r.cost)}`).join(', ')}; ${money(hold.at(-1).total)} total. Cap about ${money(holdCap(x.tenure_type, x.area_ha))} (2 years) unless a buyer answers` : null,
  ].filter(Boolean);
}

// The top of the email: company drops worth staking ourselves to sell back, best first, with what to do and when.
export function sellbackSection(groups, { holds = false } = {}) {
  const pick = holds ? isHoldCandidate : isSellback;
  const items = groups.flatMap((g) => g.claims.filter(pick).map((x) => ({ ...x, company: g.company, contact: g.contact })))
    .sort((a, b) => b.sellback.score - a.sellback.score);
  const seen = new Set();
  return items.filter((x) => !seen.has(x.tenure_id) && seen.add(x.tenure_id)).map((x) => {
    const opens = new Date(Date.parse(`${x.good_to_date}T00:00:00Z`) + 864e5).toISOString().slice(0, 10);
    const action = x.kind === 'lapsed'
      ? 'GROUND STILL OPEN: stake it now'
      : `if it is not renewed, the ground opens ${opens}: be ready to stake it first thing that day`;
    const name = x.tenure_name ? `${x.tenure_name} (${x.tenure_number})` : `Tenure ${x.tenure_number}`;
    return {
      score: x.sellback.score,
      head: `${Number(x.sellback.score).toFixed(1)}/10 ${x.company}: ${name}, ${fmt(x.area_ha)} ha, stake cost about ${money(stakeCost(x.tenure_type, x.area_ha))}`,
      action,
      why: (x.sellback.reasons || []).join('; '),
      research: x.sellback.research_summary
        ? `Research (${x.sellback.research}): ${x.sellback.research_summary}`
        : 'Research: pending (the company\'s news, presentations and maps are checked before the ground opens)',
      context: contextLines(x),
    };
  });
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
  const picks = sellbackSection(groups);
  const holds = sellbackSection(groups, { holds: true });
  const subject = `${picks.length ? `Sell-back ${Number(picks[0].score).toFixed(1)}/10${picks.length > 1 ? ` (+${picks.length - 1} more)` : ''} | ` : ''}Lapse watch: ${parts.join(', ')}`;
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
    ...(picks.length ? [
      '== SELL-BACK CANDIDATES: stake these ourselves to sell back ==',
      ...picks.flatMap((x) => [x.head, `  ${x.action}`, `  Why: ${x.why}`, `  ${x.research}`, ...x.context.map((l) => `  ${l}`), '']),
    ] : []),
    ...(holds.length ? [
      '== HOLD CANDIDATES: cheap to hold, a buyer route but probably not a mistake ==',
      ...holds.flatMap((x) => [x.head, `  ${x.action}`, `  Why: ${x.why}`, `  ${x.research}`, ...x.context.map((l) => `  ${l}`), '']),
    ] : []),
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
${picks.length ? `<div style="border:2px solid #C81E1E;border-radius:6px;padding:10px 14px;margin:14px 0"><h2 style="font-size:17px;margin:0 0 6px;color:#C81E1E">Sell-back candidates: stake these ourselves to sell back</h2>${picks.map((x) => `<div style="margin:10px 0"><b>${esc(x.head)}</b><div>${esc(x.action)}</div><div style="color:#5B6B85">Why: ${esc(x.why)}</div><div style="color:#5B6B85">${esc(x.research)}</div>${x.context.map((l) => `<div style="color:#3B4A66">${esc(l)}</div>`).join('')}</div>`).join('')}</div>` : ''}
${holds.length ? `<div style="border:2px solid #B7791F;border-radius:6px;padding:10px 14px;margin:14px 0"><h2 style="font-size:17px;margin:0 0 6px;color:#B7791F">Hold candidates: cheap to hold, a buyer route but probably not a mistake</h2>${holds.map((x) => `<div style="margin:10px 0"><b>${esc(x.head)}</b><div>${esc(x.action)}</div><div style="color:#5B6B85">Why: ${esc(x.why)}</div><div style="color:#5B6B85">${esc(x.research)}</div>${x.context.map((l) => `<div style="color:#3B4A66">${esc(l)}</div>`).join('')}</div>`).join('')}</div>` : ''}
${sections.map(([kind, gs]) => `<h2 style="font-size:17px;margin:26px 0 6px;color:${kind === 'expiring_0' ? '#C81E1E' : '#0F2040'}">${esc(SECTION[kind])}</h2>
${gs.map((g) => `<h3 style="margin:16px 0 4px;font-size:15px">${esc(g.company)}${g.open ? ' <span style="background:#C81E1E;color:#fff;font-size:11px;padding:2px 6px;border-radius:4px;vertical-align:middle">STILL OPEN</span>' : ''}</h3>
${contact(g) ? `<div style="color:#5B6B85;margin-bottom:4px">${g.contact.website ? `<a href="${esc(g.contact.website)}">${esc(contact(g))}</a>` : esc(contact(g))}</div>` : ''}
<div style="color:#3B4A66">Still active: ${esc(why(g))}</div>
<ul style="margin:6px 0 2px;padding-left:18px">${g.claims.map((x) => `<li style="margin:3px 0${x.open || x.kind === 'expiring_0' ? ';font-weight:bold' : ''}">${esc(claimLine(x))}</li>`).join('')}</ul>
<div style="color:#5B6B85">Cost to stake all of the above: about ${esc(total(g))}</div>`).join('\n')}`).join('\n')}
<p style="color:#5B6B85;font-size:12px;margin-top:24px">${esc(note)} Source: BC Mineral Titles Online, via the Exploration Maps tenure monitor (<a href="${esc(site)}">${esc(site.replace(/^https:\/\//, ''))}</a>).</p></div>`;
  return { subject, text, html };
}

// Weekly simulation summary. The paper trade: every company drop rated 8+ on the sell-back rating is "staked" the
// day its ground opens, at the BC fee. It pays if the company then comes back for the ground 2+ days after it opened,
// dated by the new claim's issue date (it would have had to buy it from us). No sale prices are invented: it gives the cost and what each sell-back would need to fetch.
export const SELLBACK_WIN = 'origin wanted it back';
const SIGNAL_ORDER = [SELLBACK_WIN, 'origin beat us', 'taken the day it opened', 'company took it', 'origin staked nearby', 'rivals active nearby', 'individual took it', null];
const SIGNAL_LABEL = {
  [SELLBACK_WIN]: 'WIN: the company re-took the ground 2+ days after it opened, a mistake it noticed (a sell-back)',
  'origin beat us': 'The company re-staked it on or before the day it opened (a planned reset: we would be racing it)',
  'taken the day it opened': 'Someone else staked it the day it opened (we would have had to be first)',
  'company took it': 'Another company staked it later (a different buyer)',
  'origin staked nearby': 'The company staked next door (interested, not yet back)',
  'rivals active nearby': 'Other companies staked next door',
  'individual took it': 'An individual staked it later',
  null: 'Nothing yet: ground still open',
};
// Sep-Nov 2026 backtest of the rating (rated the day before each claim ran out).
export const SELLBACK_BACKTEST = 'Backtest, Sep-Nov 2026, dated by issue date: of 177 company drops, 6 (3%) were mistakes the company came back for 2-62 days after the ground opened, and 29 were planned re-stakes on or before opening day. Of the 9 rated 8+ and under $1,000, 4 were mistakes, 1 a planned re-stake and 4 were taken by someone else. The rating was fitted on those 6 mistakes, so expect it to do worse on new claims.';

// The companies among a position's re-stakers (not the dropping company, never an individual).
const companiesIn = (by) => String(by || '').split('; ').filter((x) => x && x !== 'the same company' && x !== 'an individual').join(', ');

export function renderSimSummary(positions, { today = new Date().toISOString().slice(0, 10) } = {}) {
  const n = positions.length;
  const cost = positions.reduce((s, p) => s + Number(p.stake_cost || 0), 0);
  const count = (sig) => positions.filter((p) => (p.buyer_signal ?? null) === sig).length;
  const wins = count(SELLBACK_WIN);
  const open = positions.filter((p) => !p.restaked_by);
  const fmc = 25;
  const subject = `Sell-back sim: ${wins} of ${n} paper stake${n === 1 ? '' : 's'} won, ${open.length} still open`;
  const name = (p) => (p.tenure_name ? `${p.tenure_name} (${p.tenure_number})` : `Tenure ${p.tenure_number}`);
  const score = (p) => Number((p.sellback || p.rating)?.score || 0).toFixed(1);
  const line = (p) => `  - ${score(p)}/10 ${p.prior_holder}: ${name(p)}, ${fmt(p.area_ha)} ha, opened ${p.opened_on}, cost ${money(p.stake_cost)}. ${SIGNAL_LABEL[p.buyer_signal ?? null]}${p.origin_back_days != null ? ` (${p.origin_back_days} days after it ran out)` : ''}${companiesIn(p.restaked_by) ? ` (${companiesIn(p.restaked_by)})` : ''}.`;
  const lines = [
    `Sell-back sim, ${today}. Each BC claim a company let run out, rated 8/10 or more for sell-back and within budget, is staked on paper the day its ground opens (at the BC fee) and watched for the company coming back for it.`,
    '',
    `Paper stakes: ${n}, costing ${money(cost)} in registration fees, plus ${money(fmc)} for a year's individual Free Miner Certificate.`,
    ...SIGNAL_ORDER.map((sig) => `  ${SIGNAL_LABEL[sig]}: ${count(sig)}`),
    wins
      ? `To break even, each of the ${wins} sell-back${wins === 1 ? '' : 's'} would need to fetch about ${money(Math.ceil((cost + fmc) / wins))} in cash or shares (all ${n} stakes spread over them), before yearly upkeep ($5-20/ha in work, or double in cash).`
      : 'No sell-back yet, so no break-even price yet.',
    '',
    ...(open.length ? ['Still open (nobody has re-staked it; staking it now is still possible):', ...open.sort((a, b) => score(b) - score(a)).map(line), ''] : []),
    'All paper stakes:',
    ...[...positions].sort((a, b) => score(b) - score(a)).map(line),
    '',
    `The rating (0-10, as known the day before the claim runs out) looks for a mistake, not a planned reset: a first-anniversary lapse, the first renewal being the one companies forget (+4), a lone claim running out rather than a batch (+2; 3-4 the same day +0.5; 5+ is -2, a deliberate drop or reset), a busy holder (+2.5 at 50+ live claims, +1.5 at 20+), touching the company's other claims (+0.5), and research on the company's news, maps and BC assessment reports (actively explored +1, some +0.5, none -1). Companies only. Budget: under ${money(STAKE_BUDGET)} to stake, or rated 9+ with research confirming active exploration. ${SELLBACK_BACKTEST}`,
  ];
  const text = lines.join('\n');
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;color:#0F2040;max-width:720px">${lines.map((l) => (l ? `<div style="margin:${l.startsWith('  ') ? '2px 0 2px 16px' : '8px 0'}${l.includes('WIN:') && !l.endsWith(': 0') ? ';font-weight:bold' : ''}">${esc(l.trim())}</div>` : '')).join('')}</div>`;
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
  // The sell-back rating of every claim at a stage not yet sent (in batches; a failure only drops the ratings).
  const due = [...(exp.data || []).map((r) => ({ r, kind: stageFor(r.days_left) })), ...(lap.data || []).map((r) => ({ r, kind: 'lapsed' }))]
    .filter(({ r, kind }) => !sent.has(`${r.tenure_id}|${kind}`)).map(({ r }) => r);
  const dueIds = [...new Set(due.map((r) => r.tenure_id))];
  const ratings = new Map();
  await Promise.all(Array.from({ length: Math.ceil(dueIds.length / 15) }, (_, i) => dueIds.slice(i * 15, i * 15 + 15)).map(async (chunk) => {
    const res = await sb.rpc('sellback_ratings', { p_ids: chunk });
    if (res.error) console.error(`sellback_ratings failed: ${res.error.message}`);
    for (const x of res.data || []) ratings.set(x.tenure_id, x.rating);
  }));
  for (const r of [...(exp.data || []), ...(lap.data || [])]) r.sellback = ratings.get(r.tenure_id) || null;
  // Deal context (buyers, staking, the holder's next good-to date, researched finances) for claims rated 5+.
  const ctxIds = dueIds.filter((id) => Number(ratings.get(id)?.score) >= HOLD_MIN);
  const contexts = new Map();
  for (let i = 0; i < ctxIds.length; i += 15) {
    const res = await sb.rpc('sellback_contexts', { p_ids: ctxIds.slice(i, i + 15) });
    if (res.error) { console.error(`sellback_contexts failed: ${res.error.message}`); break; }
    for (const x of res.data || []) contexts.set(x.tenure_id, x.context);
  }
  for (const r of [...(exp.data || []), ...(lap.data || [])]) r.context = contexts.get(r.tenure_id) || null;

  // Queue in-budget candidates for research (public.sellback_watch), whether or not this run emails them.
  const watch = [...(exp.data || []), ...(lap.data || [])].filter((r) => strongSellback(r) || isHoldCandidate({ ...r, kind: 'lapsed' })).map((r) => ({
    tenure_id: r.tenure_id, tenure_number: r.tenure_number, tenure_name: r.tenure_name, tenure_type: r.tenure_type,
    company: r.company, website: contacts.get(keyOf(r.company))?.website || null, area_ha: r.area_ha, good_to_date: r.good_to_date,
    stake_cost: stakeCost(r.tenure_type, r.area_ha), score: r.sellback.score, rating: r.sellback, updated_at: new Date().toISOString(),
  }));
  if (watch.length && !dry) {
    const { error: we } = await sb.from('sellback_watch').upsert(watch, { onConflict: 'tenure_id' });
    if (we) console.error(`sellback_watch upsert failed: ${we.message}`);
  }

  const expiring = unsent(groupExpiring(exp.data || [], contacts), sent);
  const lapsed = unsent(groupByCompany(lap.data || [], contacts), sent);
  const picks = sellbackSection([...expiring, ...lapsed]).length;
  console.log(`lapse watch: ${exp.data?.length || 0} company claims expiring in 14 days, ${lap.data?.length || 0} lapsed in ${days} days; to send: ${expiring.length} expiring, ${lapsed.length} lapsed, ${picks} sell-back candidates`);
  const recipient = process.env.LAPSE_WATCH_TO || process.env.TENURE_ADMIN_EMAIL || await settingsRecipient(sb);
  await runSim(sb, { dry, recipient });
  if (process.env.LAPSE_WATCH_DIGEST_EMAIL === '0' && !dry) {
    console.log('Legacy lapse-watch digest email disabled; no email stages recorded.');
    return;
  }
  if (!expiring.length && !lapsed.length) return;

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
