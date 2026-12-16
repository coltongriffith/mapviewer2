import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

// The Tenure Monitor paywall must never block a paying user, and must count
// the same thing the server counts (every live claim across the user's portfolios).
const page = readFileSync('src/components/tenure/TenureMonitorPage.jsx', 'utf8');
const app = readFileSync('src/App.jsx', 'utf8');
const modal = readFileSync('src/components/UpgradeModal.jsx', 'utf8');
const plan = readFileSync('scripts/tenure-alerts/plan.mjs', 'utf8');

describe('Tenure Monitor payment gate (client)', () => {
  it('only blocks Add claims once the plan has loaded', () => {
    expect(page).toMatch(/if \(planReady && !canMonitorMoreTenures\(entitlements, used\)\)/);
  });
  it('counts claims across all portfolios, as add_portfolio_tenures does', () => {
    expect(page).toMatch(/userMonitoredCount\(user\?\.id\)/);
    expect(page).toMatch(/const used = usedTotal \?\? rows\.length/);
  });
  it('never offers the Pro upgrade to a Pro or Company user', () => {
    expect(page).toMatch(/const isFreeTier = tier !== 'pro' && tier !== 'company'/);
    expect(page).toMatch(/onUpgrade && isFreeTier \?/);
    expect(page).toMatch(/tier === 'company' \? 'Company'/);
  });
  it('tells an over-cap user which claims keep their reminders', () => {
    expect(page).toMatch(/Reminders keep going for your \{capMax\} oldest claims only/);
  });
  it('returns to the Tenure Monitor after a checkout started there', () => {
    expect(modal).toMatch(/em_checkout_origin/);
    expect(app).toMatch(/setScreen\(checkoutOrigin\)/);
    expect(app).toMatch(/monitor up to 50 claims/);
  });
  it('has no free-plan alert floor above the cap', () => {
    expect(plan).not.toMatch(/GRANDFATHER/);
  });
});
