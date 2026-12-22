import { test, expect } from '@playwright/test';

// SVG and PDF are Pro formats, but every account gets one free: an anonymous
// exporter gets it for an email (the sign-in link creates the account), and
// the link brings them back to download it. After that, the Pro prompt.
test.skip(!process.env.E2E_ADMIN, 'Requires the configured client with isolated auth fixtures');
test.skip(({ isMobile }) => isMobile, 'Exports are a desktop flow');
test.use({ viewport: { width: 1400, height: 900 } });

const uid = '00000000-0000-4000-8000-000000000092';
const baseUser = { id: uid, email: 'vector@example.test', role: 'authenticated', created_at: '2026-12-16T00:00:00Z', email_confirmed_at: '2026-12-16T00:00:00Z' };
const token = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url')}.test-signature`;
const sessionFor = (user) => ({ user, access_token: token, refresh_token: 'synthetic-refresh', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, token_type: 'bearer' });

async function setup(page, metadata = {}) {
  const calls = { otp: [], userUpdates: [] };
  let user = { ...baseUser, user_metadata: metadata };
  await page.route('**/api/track', (route) => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', (route) => {
    const request = route.request();
    const fn = new URL(request.url()).pathname.split('/').at(-1);
    const reply = (json) => route.fulfill({ status: 200, json });
    if (fn === 'otp') { calls.otp.push(new URL(request.url()).searchParams.get('redirect_to')); return reply({}); }
    if (fn === 'user' && request.method() === 'PUT') {
      const body = request.postDataJSON();
      calls.userUpdates.push(body);
      user = { ...user, user_metadata: { ...user.user_metadata, ...body.data } };
      return reply(user);
    }
    if (fn === 'user') return reply(user);
    if (fn === 'token') return reply(sessionFor(user));
    if (fn === 'user_plans') return reply({ plan: 'free', source: 'signup', status: 'active' });
    return reply([]);
  });
  return { calls, signIn: () => page.evaluate((s) => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), sessionFor(user)) };
}

async function openDemo(page) {
  await page.goto('/');
  await page.locator('#map-types').getByRole('button', { name: /Exploration & drill/ }).click();
  await expect(page.getByRole('heading', { name: 'Cedar Ridge Project', exact: true })).toBeVisible();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
}

test('an email buys one free SVG, downloaded after the sign-in link', async ({ page }) => {
  const { calls, signIn } = await setup(page);
  await openDemo(page);
  await page.getByRole('button', { name: 'Export SVG', exact: true }).first().click();
  const offer = page.getByRole('dialog', { name: 'Get this map as SVG, free' });
  await expect(offer).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Upgrade to Pro' })).toHaveCount(0);
  await offer.getByLabel('Work email').fill(baseUser.email);
  await offer.getByRole('button', { name: 'Email me the link' }).click();
  await expect(page.getByRole('dialog', { name: 'Check your email' })).toContainText(baseUser.email);
  expect(calls.otp).toHaveLength(1);

  await signIn();
  await page.goto('/?intent=resume');
  const ready = page.getByRole('dialog', { name: 'Your SVG is ready' });
  await expect(ready).toBeVisible({ timeout: 30_000 });
  const download = page.waitForEvent('download', { timeout: 60_000 });
  await ready.getByRole('button', { name: 'Download SVG' }).click();
  expect((await download).suggestedFilename()).toMatch(/\.svg$/);
  await expect.poll(() => calls.userUpdates.length).toBe(1);
  expect(calls.userUpdates[0].data.em_free_vector_export_at).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  await expect(page.getByText(/your free vector export/)).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('mapviewer.pendingFreeVectorExport.v1'))).toBeNull();
});

test('an account that has used its free vector export gets the Pro prompt', async ({ page }) => {
  const { signIn } = await setup(page, { em_free_vector_export_at: '2026-12-01T00:00:00.000Z' });
  await openDemo(page);
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('mapviewer.draft.v1')))).toBe(true);
  await signIn();
  await page.goto('/?intent=resume');
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Export SVG', exact: true }).first().click();
  await expect(page.getByRole('heading', { name: 'Upgrade to Pro' })).toBeVisible();
  await expect(page.getByRole('dialog', { name: /SVG/ })).toHaveCount(0);
});

test('the anonymous PNG gate offers the free PDF and carries the typed email', async ({ page }) => {
  const { calls } = await setup(page);
  await openDemo(page);
  await page.getByRole('button', { name: 'Export PNG', exact: true }).first().click();
  const gate = page.getByRole('dialog', { name: /Export PNG/ });
  await expect(gate).toBeVisible();
  await gate.getByLabel('Work email').fill(baseUser.email);
  await gate.getByRole('button', { name: 'Get this map as a PDF' }).click();
  await expect(gate).toHaveCount(0);
  const offer = page.getByRole('dialog', { name: 'Get this map as PDF, free' });
  await expect(offer).toBeVisible();
  await expect(offer.getByLabel('Work email')).toHaveValue(baseUser.email);
  await offer.getByRole('button', { name: 'Email me the link' }).click();
  await expect(page.getByRole('dialog', { name: 'Check your email' })).toContainText(baseUser.email);
  expect(calls.otp).toHaveLength(1);
  expect(await page.evaluate(() => JSON.parse(localStorage.getItem('mapviewer.pendingFreeVectorExport.v1')).format)).toBe('pdf');
});
