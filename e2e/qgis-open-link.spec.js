import { test, expect } from '@playwright/test';
import { createAgentMapProject } from '../shared/agentMapBuilder.js';

// "Open in ExplorationMaps" in the QGIS plugin opens /?project=<id> in the
// system browser. A signed-out visitor is asked to sign in, and the emailed
// link must open the map in whichever browser the mail client picks, so the
// link itself carries the map id (not only this browser's storage).
test.skip(!process.env.E2E_ADMIN, 'Requires the configured client with isolated auth fixtures');
test.skip(({ isMobile }) => isMobile, 'QGIS hands maps to a desktop browser');

const uid = '00000000-0000-4000-8000-0000000000c1';
const projectId = '00000000-0000-4000-8000-0000000000c2';
const user = { id: uid, email: 'qgis@example.test', role: 'authenticated', aud: 'authenticated', created_at: '2026-12-21T00:00:00Z', email_confirmed_at: '2026-12-21T00:00:00Z', user_metadata: {}, app_metadata: {} };
const jwt = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url')}.test-signature`;
const session = { user, access_token: jwt, refresh_token: 'synthetic-refresh', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, token_type: 'bearer' };
const payload = createAgentMapProject({ map_type: 'claims', jurisdiction: 'bc', title: 'Claims in extent' }, {
  featureCollection: { type: 'FeatureCollection', features: [{ type: 'Feature', properties: { tenure_number: '1000001', owner_name: 'Example Holder' }, geometry: { type: 'Polygon', coordinates: [[[-120.5, 50.5], [-120.4, 50.5], [-120.4, 50.6], [-120.5, 50.6], [-120.5, 50.5]]] } }] },
});

async function setup(page) {
  const calls = { otp: [], signups: [], resets: [], projectReads: 0, failReads: 0 };
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const fn = url.pathname.split('/').at(-1);
    const reply = (json) => route.fulfill({ status: 200, json });
    if (fn === 'otp') { calls.otp.push(url.searchParams.get('redirect_to')); return reply({}); }
    if (fn === 'projects' && url.searchParams.get('id') === `eq.${projectId}`) {
      calls.projectReads += 1;
      if (calls.failReads-- > 0) return route.fulfill({ status: 400, json: { code: 'XX000', message: 'temporary' } });
      return reply({ id: projectId, user_id: uid, name: 'Claims in extent – Mineral Claims', payload, revision: 1, created_at: '2026-12-21T00:00:00Z', updated_at: '2026-12-21T00:00:00Z' });
    }
    if (fn === 'signup') { calls.signups.push(url.searchParams.get('redirect_to')); return reply(user); }
    if (fn === 'recover') { calls.resets.push(url.searchParams.get('redirect_to')); return reply({}); }
    if (fn === 'user_plans') return reply({ plan: 'free', source: 'signup', status: 'active' });
    if (fn === 'token') return reply(session);
    if (fn === 'user') return reply(user);
    return reply([]);
  });
  return calls;
}

test('a map sent from QGIS opens from the sign-in link in another browser', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/?project=${projectId}&utm_source=qgis`);
  const dialog = page.getByRole('dialog').filter({ hasText: 'Sign in to open the map you sent from QGIS' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('textbox', { name: /email/i }).first().fill(user.email);
  await dialog.getByRole('button', { name: /link/i }).first().click();
  await expect(page.getByText(/your QGIS map opens in the editor/)).toBeVisible();
  expect(calls.otp).toHaveLength(1);
  expect(new URL(calls.otp[0]).search).toContain(`project=${projectId}`);

  // The mail client opens the link in a different browser: none of this one's storage.
  await page.evaluate((s) => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
  }, session);
  await page.goto(calls.otp[0]);
  await expect(page.getByText('Opened project: Claims in extent – Mineral Claims')).toBeVisible({ timeout: 30_000 });
  expect(calls.projectReads).toBe(1);
});

const qgisDialog = (page) => page.getByRole('dialog').filter({ hasText: 'Sign in to open the map you sent from QGIS' });

test('password sign-up and reset emails carry the QGIS map too', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/?project=${projectId}`);
  const dialog = qgisDialog(page);
  await dialog.getByRole('button', { name: /password instead/i }).click();
  await dialog.getByRole('button', { name: /forgot/i }).click();
  await dialog.getByRole('textbox', { name: /email/i }).first().fill(user.email);
  await dialog.locator('button[type=submit]').click();
  await expect.poll(() => calls.resets.length).toBe(1);
  expect(calls.resets[0]).toContain(`project=${projectId}`);

  await page.goto(`/?project=${projectId}`);
  await dialog.getByRole('button', { name: /password instead/i }).click();
  await dialog.getByRole('button', { name: /create (an )?account|sign up/i }).first().click();
  await dialog.getByRole('textbox', { name: /email/i }).first().fill(user.email);
  for (const field of await dialog.locator('input[type=password]').all()) await field.fill('synthetic-pass-1');
  await dialog.locator('button[type=submit]').click();
  await expect.poll(() => calls.signups.length).toBe(1);
  expect(calls.signups[0]).toContain(`project=${projectId}`);
});

test('a dismissed QGIS prompt does not take over a later save', async ({ page }) => {
  await setup(page);
  await page.goto(`/?project=${projectId}`);
  await expect(qgisDialog(page)).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(qgisDialog(page)).toHaveCount(0);
  await page.getByRole('button', { name: /Save to (a free )?account/i }).first().click();
  await expect(page.getByRole('dialog').filter({ hasText: 'Sign in on this device to save your map' })).toBeVisible();
  await expect(qgisDialog(page)).toHaveCount(0);
  expect(await page.evaluate(() => localStorage.getItem('em_pending_project'))).toBeNull();
});

test('a QGIS map load is retried once, then leaves nothing pending', async ({ page }) => {
  const calls = await setup(page);
  await page.addInitScript((s) => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  calls.failReads = 1;
  await page.goto(`/?project=${projectId}`);
  await expect(page.getByText('Opened project: Claims in extent – Mineral Claims')).toBeVisible({ timeout: 30_000 });

  calls.failReads = 2;
  await page.goto(`/?project=${projectId}`);
  await expect(page.getByText(/could not be loaded. It is saved in your account/)).toBeVisible({ timeout: 30_000 });
  expect(await page.evaluate(() => localStorage.getItem('em_pending_project'))).toBeNull();
});
