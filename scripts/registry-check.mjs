#!/usr/bin/env node
// Hourly check that claims search works on the live site, for every registry.
// Emails REGISTRY_ALERT_TO when a registry goes down, falls back to a saved
// copy, or comes back; and once a week either way, so silence means a problem
// with this check rather than good news.
//
//   node scripts/registry-check.mjs            # check, email on a change
//   node scripts/registry-check.mjs --dry-run  # check and print only
//
// The last result is kept in REGISTRY_CHECK_STATE (a JSON file the workflow
// carries between runs in the Actions cache). Losing it costs one extra email.

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { send } from './tenure-alerts/send.mjs';

const SITE = 'https://www.explorationmaps.com';
const WEEK_MS = 7 * 86400000 - 3600000; // an hour early, so an hourly run never slips a day
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const claims = (province, params) => `/api/claims?${new URLSearchParams({ province, ...params })}`;
const holder = (province, q) => claims(province, { type: 'company', q });
const box = (province, bbox) => claims(province, { bbox });

// A holder search where the registry has holders, and a "claims nearby" box over
// staked ground. Each had claims on 2026-12-29 (Ontario's could not be tried:
// it was down), and an empty answer counts as a failure.
export const REGISTRIES = [
  { id: 'bc', name: 'British Columbia', paths: [holder('bc', 'Skeena'), '/api/bc-claims?bbox=-131.0,56.4,-130.8,56.5'] },
  { id: 'on', name: 'Ontario', paths: [holder('on', 'Agnico'), box('on', '-80.1,48.1,-80.0,48.2')] },
  { id: 'qc', name: 'Quebec', paths: [holder('qc', 'Wallbridge'), box('qc', '-78.1,48.2,-78.0,48.3')] },
  { id: 'sk', name: 'Saskatchewan', paths: [holder('sk', 'Cameco'), box('sk', '-105.3,57.6,-105.0,57.8')] },
  { id: 'mb', name: 'Manitoba', paths: [box('mb', '-98.0,55.6,-97.7,55.8')] },
  { id: 'nl', name: 'Newfoundland and Labrador', paths: [holder('nl', 'New Found Gold'), box('nl', '-55.0,48.9,-54.7,49.1')] },
  { id: 'yt', name: 'Yukon', paths: [holder('yt', 'Strategic Metals'), box('yt', '-139.0,63.9,-138.8,64.1')] },
  { id: 'us', name: 'United States (Nevada)', paths: [claims('us-nv', { type: 'name', q: 'chivo' }), box('us-nv', '-117.1,40.4,-117.0,40.5')] },
];

/** One request: { state: 'ok' | 'copy' | 'down', detail }. */
export async function probe(path, fetchImpl = fetch) {
  try {
    const r = await fetchImpl(SITE + path, { headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(65000) });
    const body = await r.json().catch(() => null);
    if (!r.ok) return { state: 'down', detail: body?.error || `HTTP ${r.status}` };
    if (!body?.features?.length) return { state: 'down', detail: 'The search ran but returned no claims.' };
    return body.meta?.mirrorStale ? { state: 'copy', detail: `Showing the saved copy of ${body.meta.mirrorRetrievedAt}.` } : { state: 'ok', detail: '' };
  } catch (e) {
    return { state: 'down', detail: e?.name === 'TimeoutError' ? 'No answer within 65 seconds.' : 'The site could not be reached.' };
  }
}

const RANK = { ok: 0, copy: 1, down: 2 };
/** A registry is as good as its worst search. A failure is tried again after a pause before it counts. */
export async function checkAll({ registries = REGISTRIES, fetchImpl = fetch, pause = sleep } = {}) {
  const once = async (reg) => {
    const answers = [];
    for (const path of reg.paths) answers.push(await probe(path, fetchImpl));
    return { id: reg.id, name: reg.name, ...answers.sort((a, b) => RANK[b.state] - RANK[a.state])[0] };
  };
  const results = await Promise.all(registries.map(once));
  if (results.every((r) => r.state === 'ok')) return results;
  await pause(60000);
  return Promise.all(results.map((r, i) => (r.state === 'ok' ? r : once(registries[i]))));
}

const LABEL = { ok: 'Working', copy: 'Saved copy', down: 'Down' };

/** The email to send, or null when nothing changed and the weekly one is not due. */
export function buildEmail(results, previous, now = Date.now()) {
  const before = previous?.states;
  const changed = before ? results.filter((r) => (before[r.id] || 'ok') !== r.state) : [];
  const weekly = !before || !(now - Date.parse(previous.emailedAt) < WEEK_MS);
  if (!changed.length && !weekly) return null;

  const bad = results.filter((r) => r.state !== 'ok');
  const names = (list) => list.map((r) => r.name).join(', ');
  const parts = [
    [changed.filter((r) => r.state === 'down'), 'down'],
    [changed.filter((r) => r.state === 'copy'), 'on saved copy'],
    [changed.filter((r) => r.state === 'ok'), 'working again'],
  ].filter(([list]) => list.length).map(([list, what]) => `${names(list)} ${what}`);
  const subject = parts.length ? `Claims search: ${parts.join('; ')}`
    : bad.length ? `Claims search weekly check: ${bad.length} of ${results.length} registries not working`
      : `Claims search weekly check: all ${results.length} registries working`;
  const lines = [...results].sort((a, b) => RANK[b.state] - RANK[a.state])
    .map((r) => `${r.name}: ${LABEL[r.state]}${r.detail ? `. ${r.detail}` : ''}`);
  const foot = 'Checked every hour on the live site. You get an email when something changes, and once a week either way.';
  const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  return {
    subject: subject.slice(0, 200),
    text: `${lines.join('\n')}\n\n${foot}\n`,
    html: `<ul>${lines.map((l) => `<li>${esc(l)}</li>`).join('')}</ul><p>${foot}</p>`,
  };
}

function readState(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return null; }
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const file = process.env.REGISTRY_CHECK_STATE || '.registry-check/state.json';
  const results = await checkAll(dryRun ? { pause: async () => {} } : {});
  for (const r of results) console.log(`${LABEL[r.state].padEnd(11)} ${r.name}${r.detail ? `: ${r.detail}` : ''}`);
  const previous = readState(file);
  const email = buildEmail(results, previous);
  if (dryRun) { console.log(email ? `\nWould send: ${email.subject}\n\n${email.text}` : '\nNo email due.'); return; }

  if (email) {
    const to = process.env.REGISTRY_ALERT_TO;
    if (!to) throw new Error('REGISTRY_ALERT_TO is required');
    const sent = await send(to, email);
    // State stays as it was, so the next run tries this email again.
    if (!sent.ok) throw new Error(`Alert email not sent: ${sent.error}`);
    console.log(`Sent: ${email.subject}`);
  }
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, JSON.stringify({
    states: Object.fromEntries(results.map((r) => [r.id, r.state])),
    emailedAt: email ? new Date().toISOString() : previous.emailedAt,
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((e) => { console.error(e.message); process.exitCode = 1; });
}
