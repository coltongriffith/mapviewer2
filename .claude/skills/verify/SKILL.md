---
name: verify
description: Run the built app in a headless browser and check a change works the way a visitor would see it. Use after any user-visible change (editor, exports, 3D, landing or company pages, routes, headers) before saying the work is done.
---

# Verify a change in the running app

Works from a fresh clone with no screen and no secrets. The app runs anonymously without Supabase or Stripe settings, so account-only features (saving to an account, billing, admin) can't be exercised here. Say so in the PR rather than guessing.

## 1. Build and serve

```bash
[ -d node_modules ] || npm ci
npm run build
node scripts/serve-like-vercel.mjs &   # http://127.0.0.1:4173, applies vercel.json rewrites and headers
```

Use the production build, not `npm run dev`: the dev server hides CSP, rewrite and bundling problems. Rebuild after every code change.

## 2. Exercise the change

Write a short throwaway Playwright script in your scratchpad, not in `e2e/`. Chromium is preinstalled: `require('playwright')` works and `chromium.launch()` needs no options.

- Open the page the change affects and do what a user would do to reach it.
- Try one thing that should fail or be refused (bad input, empty state, wrong file type) and check the message.
- Collect `pageerror` and console errors. Tile servers, Supabase, Stripe and `/_vercel` errors are expected here; anything else is a finding.
- Take a screenshot of the result at `deviceScaleFactor: 1` and look at it.

Test data: the e2e specs build small files inline and upload them with `setInputFiles` (see `e2e/editor-steps.spec.js`, `e2e/drill-plan.spec.js`); copy that pattern. Don't call live registries or production APIs to get data.

If an existing spec covers the area, run it as well: `npx playwright test e2e/<name>.spec.js` (it reuses the server on port 4173).

## 3. Report

In your reply and the PR: what you did, what you saw, the screenshot or output, and anything you couldn't check here. Stop the server when you're done.
