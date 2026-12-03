// Lapse watch: stages (14 days, 3 days, the good-to date, lapsed), what is worth a message, one email per
// claim per stage, the cost to stake, the email itself (no individual named), and the SQL rules.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { groupByCompany, groupExpiring, unsent, renderEmail, loadContacts, stageFor, stakeCost, settingsRecipient } from '../scripts/lapse-watch/run.mjs';

const lapsedRow = (over = {}) => ({
  company: 'GOLIATH RESOURCES LTD', tenure_id: 't1', tenure_number: '1115472', tenure_name: 'GD5', tenure_type: 'Mineral', area_ha: 1819,
  good_to_date: '2026-10-31', gone_on: '2026-11-03', active_claims: 92, active_ha: 88278, own_claims_2km: 2, renewals_60d: 0,
  restaked_pct: 91, restaked_by: 'an individual', restaked_on: '2026-11-02', likely_mistake: true, ...over,
});
const expRow = (over = {}) => ({
  company: 'TRAILBREAKER RESOURCES LTD.', tenure_id: 'e1', tenure_number: '1114107', tenure_name: 'McMurdo', tenure_type: 'Mineral', area_ha: 1748,
  good_to_date: '2026-12-15', days_left: 13, active_claims: 57, active_ha: 39222, renewals_60d: 8, ...over,
});

describe('lapse watch', () => {
  it('stages a claim by days left, and prices staking at BC rates', () => {
    expect([stageFor(0), stageFor(1), stageFor(3), stageFor(4), stageFor(14)]).toEqual(['expiring_0', 'expiring_3', 'expiring_3', 'expiring_14', 'expiring_14']);
    expect(stakeCost('Mineral', 1000)).toBe(1750);
    expect(stakeCost('Placer', 100)).toBe(500);
  });

  it('lapsed: likely mistakes worth a message only, ground still open first', () => {
    const g = groupByCompany([
      lapsedRow(),
      lapsedRow({ company: 'GRANBY GOLD INC.', tenure_id: 't2', area_ha: 73, restaked_pct: null, restaked_by: null }),
      lapsedRow({ company: 'SCOTTIE RESOURCES CORP.', tenure_id: 't3', area_ha: 18, restaked_pct: 100 }), // too small
      lapsedRow({ company: 'TINY OPEN LTD', tenure_id: 't4', area_ha: 30, restaked_pct: null, restaked_by: null }), // open but too small
      lapsedRow({ company: 'EAGLE PLAINS RESOURCES LTD.', tenure_id: 't5', likely_mistake: false }),
    ]);
    expect(g.map((x) => x.company)).toEqual(['GRANBY GOLD INC.', 'GOLIATH RESOURCES LTD']);
  });

  it('expiring: today first, big enough, and only companies that hold other claims', () => {
    const g = groupExpiring([
      expRow(),
      expRow({ company: 'GOLIATH RESOURCES LTD', tenure_id: 'e2', area_ha: 600, days_left: 0, active_claims: 92 }),
      expRow({ company: 'SMALL CORP', tenure_id: 'e3', area_ha: 50, days_left: 2 }),          // under 200 ha
      expRow({ company: 'ONE CLAIM LTD', tenure_id: 'e4', area_ha: 900, active_claims: 1 }),  // its only claim
    ]);
    expect(g.map((x) => [x.kind, x.company])).toEqual([['expiring_0', 'GOLIATH RESOURCES LTD'], ['expiring_14', 'TRAILBREAKER RESOURCES LTD.']]);
  });

  it('sends each claim once per stage', () => {
    const g = groupExpiring([expRow(), expRow({ tenure_id: 'e5', area_ha: 300 })]);
    const left = unsent(g, new Set(['e1|expiring_14']));
    expect(left[0].claims.map((x) => x.tenure_id)).toEqual(['e5']);
    expect(unsent(g, new Set(['e1|expiring_14', 'e5|expiring_14']))).toEqual([]);
    // A new stage of the same claim is new news.
    expect(unsent(groupExpiring([expRow({ days_left: 2 })]), new Set(['e1|expiring_14']))).toHaveLength(1);
  });

  it('writes a contact list with the cost to stake, naming no individual', () => {
    const contacts = new Map([['GOLIATH RESOURCES LTD', { ticker: 'GOT', exchange: 'TSXV', website: 'https://goliathresourcesltd.com/' }]]);
    const expiring = groupExpiring([expRow({ company: 'GOLIATH RESOURCES LTD', days_left: 0 })], contacts);
    const lapsed = groupByCompany([lapsedRow({ company: 'GRANBY GOLD INC.', tenure_id: 't9', tenure_name: 'AAN', area_ha: 73, restaked_pct: null, restaked_by: null })]);
    const m = renderEmail({ expiring, lapsed }, { syncedAt: '2026-12-02 12:56 UTC' });
    expect(m.subject).toBe('Lapse watch: 1 expiring today, 1 lapsed (1 still open)');
    expect(m.text).toContain('== Runs out at the end of today: tell them now ==');
    expect(m.text).toContain('GOLIATH RESOURCES LTD (TSXV:GOT · https://goliathresourcesltd.com/)');
    expect(m.text).toContain('McMurdo (1114107), 1,748 ha mineral, good to 2026-12-15: runs out at the END OF TODAY, not yet renewed (to stake: about $3,059)');
    expect(m.text).toContain('AAN (1115472), 73 ha mineral, good to 2026-10-31, gone 2026-11-03: STILL OPEN (to stake: about $128)');
    expect(m.text).toContain('Registry last synced 2026-12-02 12:56 UTC.');
    expect(m.html).not.toMatch(/<script/);
  });

  it('reads the recipient from the settings table when no secret is set, and keeps it out of the repo', async () => {
    const sb = (rows, error = null) => ({ from: () => ({ select: () => ({ limit: async () => ({ data: rows, error }) }) }) });
    expect(await settingsRecipient(sb([{ recipient: 'a@example.com' }]))).toBe('a@example.com');
    expect(await settingsRecipient(sb([]))).toBeNull();
    expect(await settingsRecipient(sb(null, { message: 'no table' }))).toBeNull();
    const sql = readFileSync('supabase/migrations/20261203000000_lapse_watch_recipient.sql', 'utf8');
    expect(sql).toContain('revoke all on table public.lapse_watch_settings from public, anon, authenticated');
    expect(sql).not.toMatch(/@(?!example\.com|\[)[a-z0-9-]+\.[a-z]/i);
  });

  it('finds listed companies from the company-page data', () => {
    expect(loadContacts().size).toBeGreaterThan(20);
  });

  it('the SQL: recent lapses, expiring claims, companies only, a sent log, service role only', () => {
    const sql = readFileSync('supabase/migrations/20261202210000_lapse_watch.sql', 'utf8');
    expect(sql).toMatch(/t\.good_to_date <= g\.detected_at::date \+ 3/);
    expect(sql).toMatch(/t\.good_to_date >= g\.detected_at::date - 30/);
    expect(sql).toMatch(/t\.good_to_date between current_date and current_date \+/);
    expect(sql).toMatch(/else 'an individual' end/);
    expect(sql).toMatch(/kind in \('lapsed', 'expiring_14', 'expiring_3', 'expiring_0'\)/);
    expect(sql).toMatch(/primary key \(tenure_id, kind\)/);
    for (const fn of ['lapse_watch(timestamptz, timestamptz)', 'lapse_watch_expiring(integer)', 'lapse_watch_is_company(text)']) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated`);
    }
    expect(sql.indexOf('function public.lapse_watch_is_company')).toBeLessThan(sql.indexOf('function public.lapse_watch(p_from'));
    const wf = readFileSync('.github/workflows/lapse-watch.yml', 'utf8');
    expect(wf).toContain("workflows: ['Tenure Monitor — B.C. tenure sync']");
  });
});
