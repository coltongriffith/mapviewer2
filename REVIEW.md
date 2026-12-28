# Review rules

Merging to `main` deploys to production. Review against that.

## Important

Mark a finding Important when it would, after merge:
- break the app for anonymous visitors (blank page, runtime error, broken route, CSP block)
- lose or corrupt a user's saved map, project or 3D work, or leak one user's data to another
- weaken RLS, auth, rate limits or the admin check, or expose a server-only key to the client
- charge, email or notify a user wrongly, or change plan limits away from what the pricing copy says
- need a migration that isn't in `supabase/migrations/`, or rely on one without saying the PR is deploy-coupled
- export a figure (PNG, SVG, PDF, 3D) with wrong coordinates, scale, datum or claim boundaries

## How to report

- Every claim about behaviour cites a file and line.
- When a bug follows a pattern, say so and list every place it occurs, so all of them get fixed in one round.
- After changes to `api/`, `supabase/migrations/` or `vercel.json`, check the callers and headers those touch.

## Skip

- `package-lock.json`, generated files under `public/` (blog, company pages, sitemaps), `data/pseo/`
- What CI already checks: lint, unit tests, build, bundle budgets, browser suites

## Style

Style findings are Nit. Report five at most, and only ones a reader would trip on.
