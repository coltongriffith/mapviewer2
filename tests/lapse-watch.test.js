// Lapse watch: the daily window, grouping (still-open ground first), the email (no individual
// named, contact details when known), and the SQL rules in its migration.
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { windowFor, groupByCompany, renderEmail, loadContacts } from '../scripts/lapse-watch/run.mjs';

const row = (over = {}) => ({
  company: 'GOLIATH RESOURCES LTD', tenure_number: '1115472', tenure_name: 'GD5', tenure_type: 'Mineral', area_ha: 1819,
  good_to_date: '2026-10-31', gone_on: '2026-11-03', active_claims: 92, active_ha: 88278, own_claims_2km: 2, renewals_60d: 0,
  restaked_pct: 91, restaked_by: 'an individual', restaked_on: '2026-11-02', likely_mistake: true, ...over,
});

describe('lapse watch', () => {
  it('looks at the previous UTC day, or further back on request', () => {
    const { from, to } = windowFor(new Date('2026-12-03T14:41:00Z'));
    expect([from.toISOString(), to.toISOString()]).toEqual(['2026-12-02T00:00:00.000Z', '2026-12-03T00:00:00.000Z']);
    expect(windowFor(new Date('2026-12-03T14:41:00Z'), 30).from.toISOString()).toBe('2026-11-03T00:00:00.000Z');
  });

  it('keeps likely mistakes only, one entry per company, ground still open first', () => {
    const g = groupByCompany([
      row(),
      row({ company: 'GRANBY GOLD INC.', tenure_name: null, tenure_number: '1120649', area_ha: 73, restaked_pct: null, restaked_by: null }),
      row({ company: 'SCOTTIE RESOURCES CORP.', area_ha: 18, restaked_pct: 100 }), // too small to message about
      row({ company: 'TINY OPEN LTD', area_ha: 30, restaked_pct: null, restaked_by: null }), // open but too small
      row({ company: 'EAGLE PLAINS RESOURCES LTD.', likely_mistake: false }),
      row({ tenure_number: '1115473', area_ha: 582, restaked_pct: 100 }),
    ]);
    expect(g.map((x) => x.company)).toEqual(['GRANBY GOLD INC.', 'GOLIATH RESOURCES LTD']);
    expect(g[0].open).toBe(true);
    expect(g[1].claims).toHaveLength(2);
  });

  it('writes a contact list: what lapsed, whether it is open, why it looks like a mistake', () => {
    const contacts = new Map([['GOLIATH RESOURCES LTD', { ticker: 'GOT', exchange: 'TSXV', website: 'https://goliathresourcesltd.com/' }]]);
    const groups = groupByCompany([row(), row({ company: 'GRANBY GOLD INC.', tenure_name: 'AAN', restaked_pct: null, restaked_by: null })], contacts);
    const m = renderEmail(groups, { from: new Date('2026-12-02T00:00:00Z'), to: new Date('2026-12-03T00:00:00Z') });
    expect(m.subject).toBe('Lapse watch: 2 companies may have let BC claims expire by mistake (1 still open)');
    expect(m.text).toContain('GOLIATH RESOURCES LTD (TSXV:GOT · https://goliathresourcesltd.com/)');
    expect(m.text).toContain('GD5 (1115472), 1,819 ha mineral, good to 2026-10-31, gone 2026-11-03: re-staked 91% by an individual on 2026-11-02');
    expect(m.text).toContain('AAN (1115472), 1,819 ha mineral, good to 2026-10-31, gone 2026-11-03: STILL OPEN');
    expect(m.text).toContain('92 active claims (88,278 ha); 2 of its own claims within 2 km');
    expect(m.html).toContain('STILL OPEN');
    expect(m.html).not.toMatch(/<script/);
  });

  it('finds listed companies from the company-page data', () => {
    const c = loadContacts();
    expect(c.size).toBeGreaterThan(20);
  });

  it('the SQL reports recent lapses by companies only, to the service role only', () => {
    const sql = readFileSync('supabase/migrations/20261202210000_lapse_watch.sql', 'utf8');
    expect(sql).toMatch(/t\.good_to_date <= g\.detected_at::date \+ 3/);
    expect(sql).toMatch(/t\.good_to_date >= g\.detected_at::date - 30/);
    expect(sql).toMatch(/public\.lapse_watch_is_company\(o\.owner_name\)/);
    expect(sql).toMatch(/else 'an individual' end/);
    expect(sql).toMatch(/revoke all on function public\.lapse_watch\(timestamptz, timestamptz\) from public, anon, authenticated/);
    expect(sql.indexOf('function public.lapse_watch_is_company')).toBeLessThan(sql.indexOf('function public.lapse_watch(p_from'));
  });
});
