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
  let row = null;
  const calls = { otp: [], stashes: [], claims: [], acks: [], creates: [], updates: [], tracks: [] };
  calls.cloudRow = () => row;
  calls.savedElsewhere = (payload) => { row = { id: cloudId, payload, name: 'Goliath claims', revision: 1 }; };
  await page.route('**/api/track', route => {
    calls.tracks.push(route.request().postDataJSON());
    return route.fulfill({ status: 204 });
  });
  await page.route('https://example.supabase.co/**', async route => {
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
    if (fn === 'peek_signup_handoff') {
      calls.claims.push(request.postDataJSON());
      await calls.beforePeek?.();
      return reply(calls.acks.length ? null : { payload: calls.stashes[0].p_payload, project_name: 'Goliath claims', extras: calls.stashes[0].p_extras });
    }
    if (fn === 'ack_signup_handoff') {
      calls.acks.push(request.postDataJSON());
      return reply(true);
    }
    if (fn === 'create_cloud_project') {
      const args = request.postDataJSON();
      calls.creates.push(args);
      row = { id: cloudId, payload: args.p_payload, name: args.p_name, revision: 1 };
      return reply(cloudId);
    }
    if (fn === 'save_cloud_project') {
      const args = request.postDataJSON();
      calls.updates.push(args);
      if (row?.id !== args.p_id || (args.p_expected_revision != null && args.p_expected_revision !== row.revision)) {
        return reply({ message: 'SAVE_CONFLICT', code: 'P0001' }, 409);
      }
      row = { ...row, payload: args.p_payload, name: args.p_name, revision: row.revision + 1 };
      return reply(row.revision);
    }
    if (fn === 'projects' && url.searchParams.get('id') === 'eq.' + cloudId) return row ? reply(row) : reply({ code: 'PGRST116' }, 406);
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
  // Deleted from the server only after the account save landed.
  await expect.poll(() => calls.acks).toEqual([{ p_token: handoffToken }]);
});

test('an export sign-in link saves a map held in the same browser exactly once', async ({ page }) => {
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

  // Keep the anonymous draft/local map, as a magic-link opened by the same
  // browser would. Its presence must not substitute for the promised account
  // save, or acknowledge the server copy before cloud persistence succeeds.
  await page.evaluate(s => {
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
  }, session);
  await page.goto(calls.otp[0].redirect);

  await expect.poll(() => calls.creates.length).toBe(1);
  await expect.poll(() => calls.acks).toEqual([{ p_token: handoffToken }]);
  await expect.poll(() => calls.tracks.filter((x) => x?.event === 'project_saved').length).toBe(1);
  await page.reload();
  await page.waitForTimeout(300);
  expect(calls.creates).toHaveLength(1);
});

test('a map the account cannot save stays on the server for a retry', async ({ page }) => {
  const calls = await setup(page);
  // The account refuses the save (e.g. the plan's map limit).
  await page.route('https://example.supabase.co/rest/v1/rpc/create_cloud_project', route => {
    calls.creates.push(route.request().postDataJSON());
    return route.fulfill({ status: 400, json: { message: 'Map limit reached' } });
  });
  await page.goto('/companies/got/');
  await page.getByRole('link', { name: /Open this company's claims map/ }).click();
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Export PNG', exact: true }).first().click();
  await page.getByLabel('Work email').fill(user.email);
  await page.getByRole('button', { name: 'Email sign-in link & download PNG' }).click();
  await expect.poll(() => calls.otp.length).toBe(1);

  await page.evaluate(s => {
    localStorage.clear();
    sessionStorage.clear();
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
  }, session);
  await page.goto(calls.otp[0].redirect);

  await expect.poll(() => calls.creates.length).toBeGreaterThan(0);
  // Opened unsaved in the editor.
  await expect(page.getByText('Goliath claims', { exact: true }).first()).toBeVisible();
  // Not deleted from the server, and the token is kept for the next visit.
  expect(calls.acks).toEqual([]);
  expect(await page.evaluate(() => localStorage.getItem('em_signup_handoff'))).toBe(handoffToken);
});

async function exportWithEmail(page) {
  await page.goto('/companies/got/');
  await page.getByRole('link', { name: /Open this company's claims map/ }).click();
  await expect(page.locator('.leaflet-container').first()).toBeVisible();
  await page.getByRole('tab', { name: 'Export', exact: true }).click();
  await page.getByRole('button', { name: 'Export PNG', exact: true }).first().click();
  await page.getByLabel('Work email').fill(user.email);
  await page.getByRole('button', { name: 'Email sign-in link & download PNG' }).click();
}

const save = async (page) => {
  await page.getByRole('button', { name: 'Project', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Save', exact: true }).click();
};

test('Save after an export sign-in link updates the map it made', async ({ page }) => {
  const calls = await setup(page);
  await exportWithEmail(page);
  await expect.poll(() => calls.otp.length).toBe(1);
  await page.evaluate(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  await page.goto(calls.otp[0].redirect);
  await expect.poll(() => calls.acks.length).toBe(1);
  await expect(page.getByText(/map from before you signed in is saved to your account/i)).toBeVisible();
  await save(page);
  await expect.poll(() => calls.updates.length).toBe(1);
  expect(calls.updates[0].p_id).toBe(cloudId);
  expect(calls.creates).toHaveLength(1);
});

test('a queued account save and the export link make one map', async ({ page }) => {
  const calls = await setup(page);
  await exportWithEmail(page);
  await expect.poll(() => calls.otp.length).toBe(1);
  await page.getByRole('button', { name: 'Save to a free account' }).click();
  await expect.poll(() => page.evaluate(() => Boolean(localStorage.getItem('mapviewer.pendingAccountSave.v1')))).toBe(true);
  await page.evaluate(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  await page.goto(calls.otp[0].redirect);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.pendingAccountSave.v1'))).toBeNull();
  await expect.poll(() => calls.acks.length).toBe(1);
  await page.waitForTimeout(500);
  expect(calls.creates).toHaveLength(1);
});

test('the tab left open verifies and reuses the exact map already saved by the link', async ({ page }) => {
  const calls = await setup(page);
  await exportWithEmail(page);
  await expect.poll(() => calls.otp.length).toBe(1);
  // The link opened in another tab and saved this exact fixture payload.
  calls.savedElsewhere(calls.stashes[0].p_payload);
  await page.evaluate(({ uid, cloudId, layers }) => localStorage.setItem('em_account_maps', JSON.stringify([
    { userId: uid, source: 'draft', layers, cloudId, revision: 1 },
  ])), { uid, cloudId, layers: calls.stashes[0].p_payload.layers.map((l) => l.id) });
  await page.getByRole('button', { name: 'Save to a free account' }).click();
  await page.getByRole('button', { name: 'Use a password instead' }).click();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByLabel('Password', { exact: true }).fill('synthetic-test-password');
  await page.getByRole('button', { name: 'Sign in with password', exact: true }).click();
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(cloudId);
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.pendingAccountSave.v1'))).toBeNull();
  expect(calls.updates).toHaveLength(0);
  expect(calls.creates).toHaveLength(0);
  expect(calls.cloudRow()).toEqual({ id: cloudId, payload: calls.stashes[0].p_payload, name: 'Goliath claims', revision: 1 });
});

test('"Save to account" sends a link that carries the map', async ({ page }) => {
  const calls = await setup(page);
  await page.goto('/companies/got/');
  await page.getByRole('link', { name: /Open this company's claims map/ }).click();
  await page.getByRole('button', { name: 'Save to a free account' }).click();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in link', exact: true }).click();
  await expect(page.getByText(/Open it on any device and your map will be there/)).toBeVisible();
  expect(calls.otp[0].redirect).toContain(`handoff=${handoffToken}`);
});

test('an expired sign-in link says so and offers a new one that keeps the map', async ({ page }) => {
  const calls = await setup(page);
  await page.goto(`/?intent=resume&handoff=${handoffToken}#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired`);
  await expect(page.getByText(/sign-in link has expired or was already used/)).toBeVisible();
  await page.getByLabel('Email', { exact: true }).fill(user.email);
  await page.getByRole('button', { name: 'Email me a sign-in link', exact: true }).click();
  await expect.poll(() => calls.otp.length).toBe(1);
  expect(calls.otp[0].redirect).toContain(`handoff=${handoffToken}`);
  // From the home page, with no map on the link, it is not silent either.
  await page.evaluate(() => localStorage.clear());
  await page.goto('about:blank');
  await page.goto('/#error=access_denied&error_code=otp_expired');
  await expect(page.getByText(/sign-in link has expired or was already used/)).toBeVisible();
});


test('a delayed handoff does not replace another workspace opened while it waits', async ({ page }) => {
  const calls = await setup(page);
  await exportWithEmail(page);
  await expect.poll(() => calls.otp.length).toBe(1);
  let release;
  calls.beforePeek = () => new Promise(resolve => { release = resolve; });
  await page.evaluate(s => localStorage.setItem('sb-example-auth-token', JSON.stringify(s)), session);
  await page.goto(calls.otp[0].redirect);
  await expect.poll(() => calls.claims.length).toBe(1);
  try {
    await page.getByRole('button', { name: 'Project', exact: true }).click();
    await page.getByRole('menuitem', { name: 'New map', exact: false }).click();
    await page.waitForFunction(() => !!window.EMAP?.ready);
    await page.evaluate(() => window.EMAP.setTitle({ title: 'Separate edited map' }));
  } finally { release?.(); }
  await expect.poll(() => calls.acks.length).toBe(1);
  await expect.poll(() => page.evaluate(() => window.EMAP?.getState()?.title?.title)).toBe('Separate edited map');
  expect(await page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).not.toBe(cloudId);
  expect(calls.creates).toHaveLength(1);
  expect(calls.updates).toHaveLength(0);
});

test('handoff leaves a distinct saved map with identical content attached to its original ID', async ({ page }) => {
  const calls = await setup(page);
  await exportWithEmail(page);
  await expect.poll(() => calls.otp.length).toBe(1);
  const duplicateId = '00000000-0000-4000-8000-0000000000b6';
  await page.evaluate(({ s, payload, duplicateId }) => {
    localStorage.setItem('sb-example-auth-token', JSON.stringify(s));
    localStorage.setItem('mapviewer.lastProjectId.v1', duplicateId);
    localStorage.setItem('mapviewer.draft.v1', JSON.stringify({
      schemaVersion: 1, projectId: duplicateId, projectName: 'Separate saved copy', payload, baseRevision: 1,
    }));
  }, { s: session, payload: calls.stashes[0].p_payload, duplicateId });
  await page.goto(calls.otp[0].redirect);
  await expect.poll(() => calls.acks.length).toBe(1);
  await expect(page.getByText(/Open it from your maps/)).toBeVisible();
  await expect(page.locator('.ed-doc-name')).toHaveText('Separate saved copy');
  await expect.poll(() => page.evaluate(() => localStorage.getItem('mapviewer.lastProjectId.v1'))).toBe(duplicateId);
  expect(calls.creates).toHaveLength(1);
  expect(calls.updates).toHaveLength(0);
});
