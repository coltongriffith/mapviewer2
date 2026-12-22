import { test, expect } from '@playwright/test';

test.skip(!process.env.E2E_ADMIN, 'Requires the configured client with isolated auth/RPC fixtures');
const uid = '00000000-0000-4000-8000-000000000081';
const cloudId = '00000000-0000-4000-8000-000000000082';
const user = { id: uid, email: 'save-test@example.test', role: 'authenticated', created_at: '2026-09-15T00:00:00Z', email_confirmed_at: '2026-09-15T00:00:00Z', user_metadata: {} };
const token = `${Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url')}.${Buffer.from(JSON.stringify({ sub: uid, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 86400 })).toString('base64url')}.test-signature`;
const session = { user, access_token: token, refresh_token: 'synthetic-refresh', expires_in: 86400, expires_at: Math.floor(Date.now() / 1000) + 86400, token_type: 'bearer' };

async function setup(page, { migrated = false, failCreate = false } = {}) {
  const calls = { creates: [], updates: [], otp: [] };
  calls.allowSave = () => { failCreate = false; };
  await page.route('**/api/track', route => route.fulfill({ status: 204 }));
  await page.route('https://example.supabase.co/**', route => {
    const url = new URL(route.request().url());
    const fn = url.pathname.split('/').at(-1);
    const reply = (json, status = 200) => route.fulfill({ status, json });
    if (fn === 'token') return reply(session);
    if (fn === 'user') return reply(user);
    if (fn === 'otp') { calls.otp.push(url.searchParams.get('redirect_to')); return reply({}); }
    if (fn === 'create_cloud_project') {
      calls.creates.push(route.request().postDataJSON());
      return failCreate ? reply({ message: 'Temporary save failure', code: '503' }, 503) : reply(cloudId);
    }
    if (fn === 'save_cloud_project') { calls.updates.push(route.request().postDataJSON()); return reply(2); }
    if (fn === 'user_plans') return reply({ plan: 'free', source: 'signup', status: 'active' });
    return reply([]);
  });
  if (migrated) await page.addInitScript(id => localStorage.setItem(`em_migration_v2_${id}`, JSON.stringify({ done: true, projects: {} })), uid);
  return calls;
}

async function requestSave(page, info) {
  await page.goto('/companies/got/');
  await page.getByRole('link', { name: /Open this company's claims map/ }).click();
  const mobile = info.project.name.includes('mobile');
  if (mobile) {
    // Phones open the claims viewer first; the editor is a choice from there.
    await page.getByRole('region', { name: 'Claims viewer' }).getByRole('button', { name: 'Edit on desktop' }).click();
    await page.getByRole('button', { name: 'Edit on this phone' }).click();
  }
  const save = mobile
    ? page.locator('.mobile-editor-banner').getByRole('button', { name: 'Save to an account' })
    : page.getByRole('button', { name: 'Save to a free account' });
  await save.click();
  await expect(page.getByRole('dialog', { name: 'Sign in', exact: true })).toBeVisible();
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('mapviewer.pendingAccountSave.v1')))).toBe(true);
}

for (const migrated of [false, true]) {
  test(`sign-in completes exactly one requested save (prior migration ${migrated})`, async ({ page }, info) => {
    const calls = await setup(page, { migrated });
    await requestSave(page, info);
    await page.getByRole('button', { name: 'Use a password instead' }).click();
    await page.getByLabel('Email', { exact: true }).fill(user.email);
    await page.getByLabel('Password', { exact: true }).fill('synthetic-test-password');
    await page.getByRole('button', { name: 'Sign in with password', exact: true }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(cloudId);
    await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.pendingAccountSave.v1'))).toBeNull();
    expect(calls.creates).toHaveLength(1);
    expect(calls.creates[0].p_payload.layers.length).toBeGreaterThan(0);
    // A subsequent save updates the created row; auth/reload must not insert again.
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
    await expect.poll(() => calls.updates.length).toBe(1);
    expect(calls.updates[0].p_id).toBe(cloudId);
    await page.goto('/?intent=resume');
    await expect(page.locator('.leaflet-container').first()).toBeVisible();
    expect(calls.creates).toHaveLength(1);
  });
}

test('email return restores and saves a pending new map after a reload', async ({ page }, info) => {
  const calls = await setup(page, { migrated: true });
  await requestSave(page, info);
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in link', exact: true }).click();
  await expect.poll(() => calls.otp.length).toBe(1);
  expect(calls.otp[0]).toMatch(/\/?\?intent=resume$/);
  expect(calls.creates).toHaveLength(0);
  // Simulate successful email authentication without sending any real email.
  await page.evaluate(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  await page.goto('/?intent=resume');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(cloudId);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.pendingAccountSave.v1'))).toBeNull();
  expect(calls.creates).toHaveLength(1);
});

test('a failed cloud save keeps the requested map recoverable', async ({ page }, info) => {
  const calls = await setup(page, { migrated: true, failCreate: true });
  await requestSave(page, info);
  await page.evaluate(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  await page.goto('/?intent=resume');
  await expect.poll(() => calls.creates.length).toBe(1);
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBeNull();
  expect(await page.evaluate(() => Boolean(localStorage.getItem('mapviewer.pendingAccountSave.v1')))).toBe(true);
  calls.allowSave();
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(cloudId);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.pendingAccountSave.v1'))).toBeNull();
  await page.goto('/?intent=resume');
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  expect(calls.creates).toHaveLength(2); // one failed attempt and one successful retry
});

test('signed-in dirty map holds an unrelated home lookup without replacing the figure', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const calls = await setup(page, { migrated: true });
  await page.addInitScript(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  let nearby = 0;
  await page.route('**/api/bc-claims?*', route => {
    nearby += 1;
    return route.fulfill({ json: { type: 'FeatureCollection', features: [] } });
  });
  await page.goto('/?demo=1');
  await page.waitForFunction(() => Boolean(window.EMAP?.ready));
  await page.evaluate(() => window.EMAP.ready());
  await expect(page.getByTitle(`${user.email} — open dashboard`)).toBeAttached();
  await page.evaluate(() => window.EMAP.setTitle({ title: 'Fixture: unsaved signed-in map' }));
  await expect.poll(() => page.evaluate(() => window.EMAP.getState().title.title)).toBe('Fixture: unsaved signed-in map');
  await page.getByRole('button', { name: 'Exploration Maps — back to the home page' }).click();
  await page.getByRole('searchbox', { name: 'Search mineral claims' }).fill('56.656111,-130.493333');
  await page.getByRole('button', { name: 'Map it', exact: true }).click();
  await expect(page.getByText(/Save your current map before starting a new home search/)).toBeVisible();
  expect(await page.evaluate(() => window.EMAP.getState().title.title)).toBe('Fixture: unsaved signed-in map');
  expect(nearby).toBe(0);
  expect(calls.creates).toHaveLength(0);
});

test('restored cloud draft survives auth hydration and failed save before unrelated lookup', async ({ page }) => {
  await page.route('**/*', route => new URL(route.request().url()).hostname === '127.0.0.1' ? route.continue() : route.abort());
  const calls = await setup(page, { migrated: true, failCreate: true });
  let releaseAuth;
  const authGate = new Promise(resolve => { releaseAuth = resolve; });
  let refreshRequests = 0;
  await page.route('https://example.supabase.co/auth/v1/token?grant_type=refresh_token', async route => {
    refreshRequests++;
    await authGate;
    return route.fulfill({ json: session });
  });
  let failedWrites = 0;
  await page.route('https://example.supabase.co/rest/v1/rpc/save_cloud_project', route => {
    failedWrites++;
    return route.fulfill({ status: 503, json: { message: 'Fixture write rejected', code: '503' } });
  });
  let nearby = 0;
  await page.route('**/api/bc-claims?*', route => {
    nearby++;
    return route.fulfill({ json: { type: 'FeatureCollection', features: [] } });
  });
  const { createInitialProjectState } = await import('../shared/projectState.js');
  const fresh = createInitialProjectState();
  const title = 'Recovered edited cloud fixture B';
  const draft = { schemaVersion: 1, payload: { ...fresh, layout: { ...fresh.layout, title } }, projectId: cloudId, projectName: 'Stored cloud fixture A' };
  await page.addInitScript(({ s, draft }) => {
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
    localStorage.setItem('mapviewer.draft.v1',JSON.stringify(draft));
  }, { s: { ...session, expires_at: 1 }, draft });
  try {
    await page.goto('/?intent=claims&region=bc&mode=area&q=56.656111,-130.493333');
    await expect.poll(() => refreshRequests).toBeGreaterThan(0);
    expect(nearby).toBe(0);
    expect(await page.evaluate(() => localStorage.getItem('mapviewer.projects.v1'))).toBeNull();
  } finally { releaseAuth(); }
  await expect(page.getByText(/Save your current map before starting a new home search/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.EMAP?.getState()?.title?.title)).toBe(title);
  expect(await page.evaluate(() => localStorage.getItem('mapviewer.projects.v1'))).toBeNull();
  expect(calls.creates).toHaveLength(0);
  expect(calls.updates).toHaveLength(0);
  expect(nearby).toBe(0);
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
  await expect.poll(() => failedWrites).toBeGreaterThan(0);
  await page.getByRole('button', { name: 'Exploration Maps — back to the home page' }).click();
  await page.getByRole('searchbox', { name: 'Search mineral claims' }).fill('56.656111,-130.493333');
  await page.getByRole('button', { name: 'Map it', exact: true }).click();
  await expect(page.getByText(/Save your current map before starting a new home search/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.EMAP?.getState()?.title?.title)).toBe(title);
  expect(nearby).toBe(0);
});
