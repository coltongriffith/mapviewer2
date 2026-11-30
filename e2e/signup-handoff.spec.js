import { test, expect } from '@playwright/test';

test.skip(!process.env.E2E_ADMIN, 'Requires the configured client with isolated auth/RPC fixtures');
test.skip(({ isMobile }) => isMobile, 'The signed-out PNG export is a desktop flow');

const uid = '00000000-0000-4000-8000-0000000000a1';
const cloudId = '00000000-0000-4000-8000-0000000000a2';
const handoffToken = '00000000-0000-4000-8000-0000000000a3';
const user = {
  id: uid,
  email: 'handoff@example.test',
  role: 'authenticated',
  aud: 'authenticated',
  created_at: '2026-11-24T19:40:00Z',
  email_confirmed_at: '2026-11-24T19:40:00Z',
  user_metadata: {},
  app_metadata: {},
};
const jwt = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url')}.test-signature`;
const session = { user, access_token: jwt, refresh_token: 'synthetic-refresh', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, token_type: 'bearer' };

async function setup(page) {
  const calls = { otp: [], stashes: [], claims: [], creates: [] };
  await page.route('**/api/track', route => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', route => {
    const request = route.request();
    const url = new URL(request.url());
    const fn = url.pathname.split('/').at(-1);
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (fn === 'otp') {
      calls.otp.push({ body: request.postDataJSON(), redirect: url.searchParams.get('redirect_to') });
      return reply({});
    }
    if (fn === 'stash_signup_handoff') {
      calls.stashes.push(request.postDataJSON());
      return reply(handoffToken);
    }
    if (fn === 'claim_signup_handoff') {
      calls.claims.push(request.postDataJSON());
      return reply({ payload: calls.stashes[0].p_payload, project_name: 'Goliath claims', extras: null });
    }
    if (fn === 'create_cloud_project') {
      calls.creates.push(request.postDataJSON());
      return reply(cloudId);
    }
    if (fn === 'user_plans') return reply({ plan: 'free', source: 'signup', status: 'active' });
    if (fn === 'token') return reply(session);
    if (fn === 'user') return reply(user);
    return reply([]);
  });
  return calls;
}

test('an export sign-in link restores and saves the map in another browser', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/companies/got/');
  await page.getByRole('link', { name: /Open this company's claims map/ }).click();
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Export PNG', exact: true }).first().click();
  await page.getByLabel('Work email').fill(user.email);
  await page.getByRole('button', { name: 'Email sign-in link & download PNG' }).click();

  await expect.poll(() => calls.stashes.length).toBe(1);
  await expect.poll(() => calls.otp.length).toBe(1);
  expect(calls.stashes[0].p_email).toBe(user.email);
  expect(calls.stashes[0].p_payload.layers.length).toBeGreaterThan(0);
  expect(calls.otp[0].redirect).toContain(`/?intent=resume&handoff=${handoffToken}`);

  // A mail client may open the link in a different browser, with none of the
  // original tab's draft or sent-token storage. Authenticate it without
  // sending email, then open the exact redirect from the synthetic OTP call.
  await page.evaluate(s => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
  }, session);
  await page.goto(calls.otp[0].redirect);

  await expect.poll(() => calls.claims).toEqual([{ p_token: handoffToken }]);
  await expect.poll(() => calls.creates.length).toBe(1);
  expect(calls.creates[0].p_name).toBe('Goliath claims');
  expect(calls.creates[0].p_payload.layers).toEqual(calls.stashes[0].p_payload.layers);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(cloudId);
  await expect(page.getByText(/map from before you signed in is saved to your account/i)).toBeVisible();
});
