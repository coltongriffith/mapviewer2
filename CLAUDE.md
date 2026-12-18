# Exploration Maps

Merging to `main` deploys to production on Vercel, so a PR is the release. Leave the merge to the repo owner.

## Done means

- `bash scripts/check.sh` passes. It runs the fast half of CI: browser-bucket check, lint, unit tests, build, budgets. The Stop hook runs it in cloud sessions.
- For a user-visible change, follow the `verify` skill and put what you saw (output or a screenshot) in the PR.
- The Playwright suites run in CI only (6 shards). Run a single spec locally when you touch that area: `npm run build && npx playwright test e2e/<name>.spec.js`.

## Things the code doesn't tell you

- Production has drifted from the repo before (#500 recorded a trigger production already ran). Before assuming a table, policy or trigger exists or doesn't, check the migrations and say what you couldn't confirm.
- New database changes go in `supabase/migrations/` as `<14 digits>_<name>.sql`, with rollback SQL in the header. The owner applies them by hand through the "Apply migration" workflow, so code must still work before the migration is applied, or the PR must say it's deploy-coupled.
- The root `supabase-*.sql` files are historical setup scripts that document existing production state.
- The app runs anonymously without Supabase or Stripe settings, which is how the anonymous e2e suite and the `verify` skill run it. The admin suite builds with placeholder keys (see `.github/workflows/ci.yml`).
- Workflows that send email, post to social media or write to the production database are started by hand. Don't trigger them: the deny rules block it, because a sent email or applied migration can't be taken back.
- Root `AUDIT_*.md`, `BUG_UIUX_AUDIT.md` and `exp-fix-log.md` describe past states of the app. Check the code before acting on them.
