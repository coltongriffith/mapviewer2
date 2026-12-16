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

describe('sell-back opportunities', () => {
  const sb = (score, over = {}) => ({ score, company: 'TEUTON RESOURCES CORP.', reasons: ["touches 2 of the company's other claims", 'a lone claim running out, not a block drop'], ...over });

  it('puts company drops rated 8+ at the top whatever their size, with what to do and when', async () => {
    const { sellbackSection, ratingText } = await import('../scripts/lapse-watch/run.mjs');
    // 150 ha and the company's only other claim: not a heads-up on its own, but a sell-back candidate.
    const g = groupExpiring([
      expRow({ company: 'TEUTON RESOURCES CORP.', tenure_id: 's1', tenure_name: 'Treaty', area_ha: 150, active_claims: 1, days_left: 2, good_to_date: '2026-12-05', sellback: sb(8.5) }),
      expRow({ tenure_id: 's2', area_ha: 150, days_left: 2, sellback: sb(5) }),
    ]);
    expect(g.map((x) => x.company)).toEqual(['TEUTON RESOURCES CORP.']);
    const picks = sellbackSection(g);
    expect(picks).toHaveLength(1);
    expect(picks[0].head).toBe('8.5/10 TEUTON RESOURCES CORP.: Treaty (1114107), 150 ha, stake cost about $263');
    expect(picks[0].action).toBe('if it is not renewed, the ground opens 2026-12-06: be ready to stake it first thing that day');
    const m = renderEmail({ expiring: g });
    expect(m.subject).toMatch(/^Sell-back 8\.5\/10 \| Lapse watch: /);
    expect(m.text.indexOf('== SELL-BACK CANDIDATES')).toBeLessThan(m.text.indexOf('== Runs out within 3 days'));
    expect(ratingText(sb(8.5))).toBe('. Sell-back rating 8.5/10');
    expect(ratingText({ score: 0, company: null })).toBe('');
    expect(m.text).toContain("Research: pending (the company's news, presentations and maps are checked before the ground opens)");
  });

  it('keeps to the $1,000 budget unless research confirms a 9+ claim is actively explored', async () => {
    const { sellbackSection } = await import('../scripts/lapse-watch/run.mjs');
    const g = groupExpiring([
      expRow({ company: 'BIG CORP', tenure_id: 'b1', area_ha: 1200, active_claims: 5, days_left: 5, sellback: sb(8.5, { company: 'BIG CORP', in_budget: false }) }),
      expRow({ company: 'BIG CORP', tenure_id: 'b2', area_ha: 1300, active_claims: 5, days_left: 5, sellback: sb(9.5, { company: 'BIG CORP', in_budget: true, research: 'active', research_summary: '2025 drill targets on the claim (Nov 2025 presentation).' }) }),
    ]);
    const picks = sellbackSection(g);
    expect(picks.map((x) => x.head)).toEqual(['9.5/10 BIG CORP: McMurdo (1114107), 1,300 ha, stake cost about $2,275']);
    expect(picks[0].research).toBe('Research (active): 2025 drill targets on the claim (Nov 2025 presentation).');
  });

  it('a lapsed sell-back candidate counts only while the ground is still open', async () => {
    const { sellbackSection } = await import('../scripts/lapse-watch/run.mjs');
    const lapsed = groupByCompany([
      lapsedRow({ company: 'PENDRAGON EXPLORATION INC.', tenure_id: 'o1', area_ha: 30, likely_mistake: false, restaked_pct: null, restaked_by: null, sellback: sb(8.5) }),
      lapsedRow({ company: 'COAST COPPER CORP.', tenure_id: 'o2', area_ha: 30, likely_mistake: false, restaked_pct: 100, sellback: sb(9) }),
    ]);
    const picks = sellbackSection(lapsed);
    expect(picks.map((x) => x.action)).toEqual(['GROUND STILL OPEN: stake it now']);
    expect(lapsed.map((x) => x.company)).toEqual(['PENDRAGON EXPLORATION INC.']);
  });

  it('summarises the sim around sell-backs, without inventing sale prices', async () => {
    const { renderSimSummary, simSummaryDue, SELLBACK_BACKTEST } = await import('../scripts/lapse-watch/run.mjs');
    const pos = (over) => ({ tenure_number: '1', tenure_name: null, area_ha: 100, prior_holder: 'TEUTON RESOURCES CORP.', opened_on: '2026-11-01', sellback: { score: 7.5 }, stake_cost: 175, restaked_by: null, restaked_on: null, origin_back_days: null, buyer_signal: null, ...over });
    const m = renderSimSummary([
      pos({ tenure_number: '1', buyer_signal: 'origin wanted it back', restaked_by: 'the same company', origin_back_days: 3 }),
      pos({ tenure_number: '2', buyer_signal: 'origin beat us', restaked_by: 'the same company', origin_back_days: -1, stake_cost: 325 }),
      pos({ tenure_number: '3', buyer_signal: 'company took it', restaked_by: 'an individual; GRANBY GOLD INC.' }),
      pos({ tenure_number: '4', sellback: { score: 9 } }),
    ], { today: '2026-12-03' });
    expect(m.subject).toBe('Sell-back sim: 1 of 4 paper stakes won, 1 still open');
    expect(m.text).toContain('each of the 1 sell-back would need to fetch about $875 in cash or shares');
    expect(m.text).toContain('Still open (nobody has re-staked it; staking it now is still possible):\n  - 9.0/10 TEUTON RESOURCES CORP.: Tenure 4');
    expect(m.text).toContain('(3 days after it ran out)');
    expect(m.text).toContain('Another company staked it later (a different buyer) (GRANBY GOLD INC.)');
    expect(m.text).not.toMatch(/\(an individual\)|78%|25%/);
    expect(m.text).toContain(SELLBACK_BACKTEST);
    expect(renderSimSummary([]).text).toContain('No sell-back yet');
    expect(simSummaryDue(null)).toBe(true);
    expect(simSummaryDue('2026-11-26', new Date('2026-12-03T10:00:00Z'))).toBe(true);
    expect(simSummaryDue('2026-11-30', new Date('2026-12-03T10:00:00Z'))).toBe(false);
  });

  it('the SQL: companies only, rated before the lapse, a win only if the company came back after we staked', () => {
    const budget = readFileSync('supabase/migrations/20261203050000_sellback_budget_research.sql', 'utf8');
    expect(budget).toContain("select coalesce(p_cost, 0) < 1000 or (coalesce(p_score, 0) >= 9 and p_verdict = 'active')");
    expect(budget).toContain("(sb->>'in_budget')::boolean");
    expect(budget).toContain("verdict in ('active', 'some', 'none', 'unclear')");
    expect(budget).toContain('revoke all on table public.sellback_research, public.sellback_watch from public, anon, authenticated');
    const sql = readFileSync('supabase/migrations/20261203040000_sellback_rating.sql', 'utf8');
    expect(sql).toContain("'score', case when not is_co then 0");
    expect(sql).toContain('public.sellback_rating(t.id, (t.good_to_date - 1)::timestamptz)');
    expect(sql).toMatch(/when r\.back_days >= 2 then 'origin wanted it back'/);
    expect(sql).toMatch(/\(sb->>'score'\)::numeric >= 7/);
    for (const fn of ['sellback_rating(uuid, timestamptz)', 'sellback_ratings(uuid[])', 'claim_sim_step(integer)']) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated`);
    }
  });

  it('the rebuilt rating looks for mistakes and dates the come-back by issue date, not by when the sync saw it', async () => {
    const { SELLBACK_MIN } = await import('../scripts/lapse-watch/run.mjs');
    expect(SELLBACK_MIN).toBe(8);
    const sql = readFileSync('supabase/migrations/20261203060000_sellback_mistake_rating.sql', 'utf8');
    expect(sql).toContain('case when age_days is not null and age_days < 400 then 4 else 0 end as p_first_year');
    expect(sql).toContain('case when active_claims >= 50 then 2.5 when active_claims >= 20 then 1.5 else 0 end as p_busy');
    expect(sql).toContain("public.sellback_in_budget(score, cost, verdict)");
    expect(sql).toContain("(sb->>'score')::numeric >= 8 and (sb->>'in_budget')::boolean");
    expect(sql).toContain('nt.issue_date::date as taken_on');
    expect(sql).toMatch(/when r\.back_days >= 2 then 'origin wanted it back'/);
    expect(sql).not.toMatch(/n\.first_observed_at\)::date - s\.good_to_date/);
    for (const fn of ['sellback_rating(uuid, timestamptz)', 'claim_sim_step(integer)']) {
      expect(sql).toContain(`revoke all on function public.${fn} from public, anon, authenticated`);
    }
  });
});

describe('sell-back deal context', () => {
  const ctx = (over = {}) => ({
    finances: 'tight', finances_note: 'market cap about C$4.1M, C$3.1M debt',
    other_buyers: [{ company: 'STINGER RESOURCES INC.', live_claims: 29 }],
    staking_12mo: { companies: ['EAGLE PLAINS RESOURCES LTD.'], company_claims: 1, individual_claims: 24 },
    holder_next: { date: '2026-12-31', claims: 26, ha: 2237 },
    work_on_claim: 'one 2019 magnetic traverse', nearby_work: 'Big Chief drilling 0.45 km S', ...over,
  });

  it('prices holding a mineral cell at BC rates: stake, then cash in lieu at double the work requirement', async () => {
    const { holdCosts, holdCap } = await import('../scripts/lapse-watch/run.mjs');
    expect(holdCosts('Mineral', 20.9, 3).map((r) => [r.cost, r.total])).toEqual([[37, 37], [209, 246], [209, 455], [418, 873]]);
    expect(holdCap('Mineral', 20.9)).toBe(455);
    expect(holdCosts('Placer', 20.9)).toBeNull();
  });

  it('picks the deal route from the holder\'s money, whether it needs the ground, and other buyers', async () => {
    const { dealRoute } = await import('../scripts/lapse-watch/run.mjs');
    const sb = (score, over = {}) => ({ score, company: 'XIMEN MINING CORP', touching: 1, research: 'none', ...over });
    expect(dealRoute(sb(8.5), ctx({ finances: 'cash' })).tier).toBe('best');
    expect(dealRoute(sb(5.5), ctx({ finances: 'cash' })).tier).toBe('cash');
    const shares = dealRoute(sb(5.5), ctx());
    expect(shares.tier).toBe('shares');
    expect(shares.text).toContain('shares plus a 1-2% NSR');
    expect(shares.text).toContain('Second buyer: STINGER RESOURCES INC.');
    expect(dealRoute(sb(5.5, { touching: 0 }), ctx()).tier).toBe('second');
    expect(dealRoute(sb(5.5, { touching: 0 }), ctx({ other_buyers: [] })).tier).toBe('weak');
    expect(dealRoute(sb(5.5), ctx({ finances: 'unknown', other_buyers: [] })).tier).toBe('unknown');
  });

  it('lists cheap holds with a buyer route under the sell-back list, with costs and what to watch', async () => {
    const { sellbackSection } = await import('../scripts/lapse-watch/run.mjs');
    const linfred = lapsedRow({
      company: 'XIMEN MINING CORP', tenure_id: 'l1', tenure_number: '1032756', tenure_name: 'LINFRED1', area_ha: 20.9,
      good_to_date: '2026-12-02', restaked_pct: null, restaked_by: null, likely_mistake: false,
      sellback: { score: 5.5, company: 'XIMEN MINING CORP', touching: 1, research: 'none', in_budget: true, reasons: ['a lone claim running out, not a block drop'] },
      context: ctx(),
    });
    const g = groupByCompany([linfred]);
    expect(sellbackSection(g)).toHaveLength(0);
    const holds = sellbackSection(g, { holds: true });
    expect(holds).toHaveLength(1);
    expect(holds[0].context.join('\n')).toMatch(/Hold cost: stake \(first year\) \$37, year 2 \(cash in lieu\) \$209/);
    expect(holds[0].context.join('\n')).toContain('good to 2026-12-31');
    const m = renderEmail({ lapsed: g });
    expect(m.text).toContain('== HOLD CANDIDATES');
    expect(m.html).toContain('Hold candidates');
    // a claim rated under 5, or with no buyer route, is not a hold candidate
    expect(sellbackSection(groupByCompany([{ ...linfred, sellback: { ...linfred.sellback, score: 4 } }]), { holds: true })).toHaveLength(0);
    expect(sellbackSection(groupByCompany([{ ...linfred, context: ctx({ finances: 'unknown', other_buyers: [] }) }]), { holds: true })).toHaveLength(0);
  });
});
