// Lifecycle emails: who gets which message, when, and what it says.
//
// PURE. No network, no database, no environment reads: every function takes
// data and returns data, so the schedule and the copy are testable and the
// same module serves the Vercel function that welcomes a lead on the spot
// (api/_lib/lifecycle.js) and the scheduled job that sends everything else
// (scripts/lifecycle-emails/run.mjs).
//
// The sequence, counted from the moment an address first reached us:
//   welcome   at once     what the tool does and where to start
//   tips      day 2       how to find a company's claims; Tenure Monitor
//   pro       day 6       what Pro adds, and the done-for-you option
//
// Every number in the copy comes from src/utils/pricing.js and
// src/utils/entitlements.js through the `facts` argument, so the email cannot
// drift from what the product enforces.

export const STEPS = [
  { step: 'welcome', afterDays: 0 },
  { step: 'tips', afterDays: 2 },
  { step: 'pro', afterDays: 6 },
];

// A follow-up that could not go out in time is dropped rather than sent late:
// a "day 2" tip arriving in week three reads as a mistake, and a backlog must
// never turn into a burst.
export const MAX_LATE_DAYS = 7;
export const MAX_ATTEMPTS = 3;

const DAY = 86_400_000;
const SITE = 'https://www.explorationmaps.com';
export const FROM = 'Exploration Maps <hello@explorationmaps.com>';
export const REPLY_TO = 'hello@explorationmaps.com';

export function normalizeEmail(raw) {
  return String(raw || '').trim().toLowerCase();
}

/**
 * What to do for one recipient right now. At most one action per call, so a
 * recipient never receives two messages from a single run.
 *
 * @param {object} r      { email, first_seen, has_account, is_pro, has_project }
 * @param {object[]} log  that address's lifecycle_emails rows
 * @param {object} prefs  that address's email_preferences row, or null
 * @param {object} opts   { now: Date, followUpsEnabled: boolean }
 * @returns {{action: 'send'|'skip'|'hold'|'none', step?: string, reason?: string}}
 */
export function nextAction(r, log, prefs, { now = new Date(), followUpsEnabled = true } = {}) {
  const firstSeen = new Date(r.first_seen).getTime();
  if (!Number.isFinite(firstSeen)) return { action: 'none' };
  const byStep = new Map((log || []).map((row) => [row.step, row]));
  const optedOut = Boolean(prefs?.unsubscribed_at || prefs?.bounced_at);

  for (const { step, afterDays } of STEPS) {
    const row = byStep.get(step);
    if (row) {
      if (row.status === 'sent' || row.status === 'skipped') continue;
      // In flight, or waiting for its reply to be read back: nothing later
      // may overtake it.
      if (row.status === 'sending' || row.status === 'queued') return { action: 'none' };
      if (row.status === 'failed') {
        if ((row.attempts || 0) >= MAX_ATTEMPTS) continue;
        if (optedOut) return { action: 'skip', step, reason: 'opted_out' };
        return { action: 'send', step, retry: true };
      }
    }
    const dueAt = firstSeen + afterDays * DAY;
    if (now.getTime() < dueAt) return { action: 'none' };
    if (optedOut) return { action: 'skip', step, reason: prefs.bounced_at ? 'bounced' : 'unsubscribed' };
    if (now.getTime() - dueAt > MAX_LATE_DAYS * DAY) return { action: 'skip', step, reason: 'too_late' };
    if (step === 'pro' && r.is_pro) return { action: 'skip', step, reason: 'already_pro' };
    // The welcome answers something the person just did. The follow-ups are
    // marketing, which must carry a postal address; without one they wait.
    if (step !== 'welcome' && !followUpsEnabled) return { action: 'hold', step, reason: 'no_mailing_address' };
    return { action: 'send', step };
  }
  return { action: 'none' };
}

// ── Templates ────────────────────────────────────────────────────────────────

function esc(s) {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;')
    .replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function link(path, step) {
  const u = new URL(path, SITE);
  u.searchParams.set('utm_source', 'email');
  u.searchParams.set('utm_medium', 'lifecycle');
  u.searchParams.set('utm_campaign', step);
  return u.href;
}

export function unsubscribeUrl(token) {
  return `${SITE}/api/unsubscribe?t=${encodeURIComponent(token)}`;
}

/** RFC 8058 one-click unsubscribe, which Gmail and Yahoo require of senders. */
export function unsubscribeHeaders(token) {
  return {
    'List-Unsubscribe': `<${unsubscribeUrl(token)}>`,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  };
}

const P = (html) => `<p style="margin:0 0 14px">${html}</p>`;
const BUTTON = (href, label) => `<p style="margin:18px 0"><a href="${esc(href)}" style="display:inline-block;background:#2563eb;color:#ffffff;padding:10px 18px;border-radius:8px;text-decoration:none;font-weight:600;font-size:14px">${esc(label)}</a></p>`;
const LIST = (items) => `<ul style="margin:0 0 14px;padding-left:20px">${items.map((i) => `<li style="margin:0 0 8px">${i}</li>`).join('')}</ul>`;

function wrap(inner, { why, token, mailingAddress }) {
  const address = mailingAddress ? `<br/>${esc(mailingAddress)}` : '';
  return `<div style="font-family:Arial,Helvetica,sans-serif;max-width:540px;margin:0 auto;color:#1e293b;font-size:15px;line-height:1.6">
${inner}
<hr style="border:none;border-top:1px solid #e2e8f0;margin:22px 0 12px"/>
<p style="font-size:12px;color:#64748b;margin:0">${esc(why)} <a href="${esc(unsubscribeUrl(token))}" style="color:#64748b">Unsubscribe</a>.<br/>Exploration Maps${address}</p>
</div>`;
}

function textFooter({ why, token, mailingAddress }) {
  return ['', '--', why, `Unsubscribe: ${unsubscribeUrl(token)}`, 'Exploration Maps', mailingAddress || null]
    .filter((l) => l !== null).join('\n');
}

const WHY = 'You are getting this because you entered your email at explorationmaps.com.';

function welcome(r, facts, ctx) {
  const open = link('/?intent=claims', 'welcome');
  const account = r.has_account
    ? 'Your account is set up. Maps you save are there when you sign in.'
    : 'Your sign-in link is in a separate email. Open it on the same computer and the map you were working on is saved to your account.';
  const points = [
    ['Search by company.', 'Type a company name and get the claims it holds in that registry. Covers B.C., Ontario, Quebec, Saskatchewan, Manitoba, Newfoundland and Labrador, Yukon, and U.S. federal claims in 11 western states.'],
    ['Add your own data.', 'Drop drill collars from a CSV onto the same map and style them.'],
    ['Export a figure.', `Scale bar, north arrow and legend included. PNG is free up to ${facts.freePixels.toLocaleString('en-US')} px.`],
  ];
  const subject = 'Welcome to Exploration Maps';
  const html = wrap([
    P('Thanks for trying Exploration Maps.'),
    P(esc(account)),
    P('Three things worth knowing:'),
    LIST(points.map(([b, t]) => `<strong>${esc(b)}</strong> ${esc(t)}`)),
    BUTTON(open, 'Open Exploration Maps'),
    P('Stuck, or can\'t find a claim? Reply to this email and we\'ll look.'),
  ].join('\n'), { why: WHY, ...ctx });
  const text = [
    'Thanks for trying Exploration Maps.', '', account, '',
    'Three things worth knowing:',
    ...points.map(([b, t]) => `- ${b} ${t}`), '',
    `Open Exploration Maps: ${open}`, '',
    'Stuck, or can\'t find a claim? Reply to this email and we\'ll look.',
    textFooter({ why: WHY, ...ctx }),
  ].join('\n');
  return { subject, html, text };
}

function tips(r, facts, ctx) {
  const search = link('/?intent=claims', 'tips');
  const monitor = link('/tenure-monitor', 'tips');
  const steps = [
    'Pick the province or state, then choose Company.',
    'Type the name as the registry holds it. If nothing comes up, try the legal name of the holder, or a claim number.',
    'Use Nearby Claims to see who holds the ground around a point.',
  ];
  const subject = 'Find a company\'s claims in one search';
  const monitorLine = `Holding claims in B.C.? Tenure Monitor emails you before a good-to date. Free for ${facts.freeTenures} tenures.`;
  const html = wrap([
    P('The fastest way to a claims map is to search by company:'),
    `<ol style="margin:0 0 14px;padding-left:20px">${steps.map((s) => `<li style="margin:0 0 8px">${esc(s)}</li>`).join('')}</ol>`,
    BUTTON(search, 'Search claims'),
    P(`${esc(monitorLine)} <a href="${esc(monitor)}" style="color:#2563eb">Set it up</a>.`),
    P('If a search comes back empty and you think it shouldn\'t, reply with the company and we\'ll find it.'),
  ].join('\n'), { why: WHY, ...ctx });
  const text = [
    'The fastest way to a claims map is to search by company:', '',
    ...steps.map((s, i) => `${i + 1}. ${s}`), '',
    `Search claims: ${search}`, '',
    `${monitorLine} ${monitor}`, '',
    'If a search comes back empty and you think it shouldn\'t, reply with the company and we\'ll find it.',
    textFooter({ why: WHY, ...ctx }),
  ].join('\n');
  return { subject, html, text };
}

function pro(r, facts, ctx) {
  const pricing = link('/#pricing', 'pro');
  const teams = link('/teams/', 'pro');
  const px = (n) => n.toLocaleString('en-US');
  const adds = [
    'Exports with no Exploration Maps credit.',
    `Up to ${px(facts.proPixels)} px, against ${px(facts.freePixels)} px on Free.`,
    'SVG, Illustrator-ready SVG and PDF as well as PNG.',
    `Unlimited saved projects. Free keeps ${facts.freeProjects}.`,
    'Brand kits, so every figure carries your colours and logo.',
  ];
  const price = `Pro is $${facts.monthly} a month or $${facts.yearly} a year (${facts.currency}).`;
  const subject = 'What Pro adds to your maps';
  const html = wrap([
    P('Free covers searching claims and exporting a PNG. Pro is for figures that go into a release or a deck:'),
    LIST(adds.map(esc)),
    P(esc(price)),
    BUTTON(pricing, 'See plans'),
    P(`Would rather hand it off? We also build and maintain figures for exploration teams. <a href="${esc(teams)}" style="color:#2563eb">See Teams</a>.`),
  ].join('\n'), { why: WHY, ...ctx });
  const text = [
    'Free covers searching claims and exporting a PNG. Pro is for figures that go into a release or a deck:', '',
    ...adds.map((a) => `- ${a}`), '',
    price, `See plans: ${pricing}`, '',
    `Would rather hand it off? We also build and maintain figures for exploration teams: ${teams}`,
    textFooter({ why: WHY, ...ctx }),
  ].join('\n');
  return { subject, html, text };
}

const TEMPLATES = { welcome, tips, pro };

/**
 * @param {string} step
 * @param {object} recipient       a lifecycle_recipients row
 * @param {object} facts           { monthly, yearly, currency, freePixels, proPixels, freeProjects, freeTenures }
 * @param {object} ctx             { token, mailingAddress }
 * @returns {{subject: string, html: string, text: string, headers: object}}
 */
export function renderLifecycleEmail(step, recipient, facts, ctx) {
  const template = TEMPLATES[step];
  if (!template) throw new Error(`unknown lifecycle step: ${step}`);
  if (!ctx?.token) throw new Error('lifecycle email needs an unsubscribe token');
  return { ...template(recipient || {}, facts, ctx), headers: unsubscribeHeaders(ctx.token) };
}
