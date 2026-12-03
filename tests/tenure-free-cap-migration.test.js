import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// Static contract for the free-plan cap change. The behavioural check runs the
// migration in tests/plan-resolution-sql.test.js.
const sql = readFileSync('supabase/migrations/20261203070000_tenure_free_cap_3.sql', 'utf8');

describe('20261203070000_tenure_free_cap_3', () => {
  it('sets free to 3 and keeps pro 50 and company 500', () => {
    expect(sql).toMatch(/'plan', 'free',\s*'max_monitored_tenures', 3,/);
    expect(sql).toMatch(/'plan', 'pro',\s*'max_monitored_tenures', 50,/);
    expect(sql).toMatch(/'plan', 'company',\s*'max_monitored_tenures', 500,/);
    expect(sql).not.toMatch(/'max_monitored_tenures', 10,/);
  });
  it('keeps the grants', () => {
    expect(sql).toContain('revoke all on function public.tenure_plan_limits_for(uuid) from public, anon, authenticated;');
    expect(sql).toContain('grant execute on function public.tenure_plan_limits_for(uuid) to service_role;');
  });
});
