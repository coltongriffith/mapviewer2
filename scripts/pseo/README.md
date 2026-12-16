# pSEO pipeline — /companies/[ticker] claim-map pages

Generates one static, indexable page per TSXV/CSE mining issuer showing its
mineral claims (map + claim table + stats). Same static-HTML pattern as
`scripts/generate-blog.js` — no framework needed; pages land in
`public/companies/` on the main domain and deploy through your existing
Vercel-on-push setup.

## Run it on GitHub (recommended — no local machine needed)

Two workflows live in `.github/workflows/`, both manual (Actions tab → select
workflow → **Run workflow**):

1. **pSEO — Discover registry schema** — read-only, changes nothing. Run this
   first to get the current Ontario MLAS claims-layer id (BC needs no id;
   government endpoints move without notice, so re-run this whenever a later
   step starts failing).
2. **pSEO — Generate company pages** — runs the full pipeline and opens a
   **Pull Request** with the result (it never pushes straight to `main`).
   Vercel auto-builds a preview deploy for that PR, so you can click through
   real company pages before anything goes live. Merging the PR is the actual
   publish step.

**First time:**
1. Add your issuer list. The exchanges block automated downloads (TSX returns
   HTTP 403 from a runner), so the reliable source is a hand-maintained CSV:
   copy `data/pseo/manual/issuers.example.csv` → `data/pseo/manual/issuers.csv`,
   fill in your batch (columns `ticker,exchange,company`), and commit it
   (GitHub's web "Add file" button works — no local setup needed). Step 01
   auto-detects that file; you don't touch any input.
2. Add a handful of tickers to `data/pseo/publish_batch.txt` (small PR, review
   as normal — only tickers listed there ever get a live page).
3. Run *Generate*. The Ontario claims-layer id is hardcoded (`layer 1`); leave
   `on_layer` blank unless a *Discover* run shows LIO renumbered the service.
4. On the opened PR: check `data/pseo/review_queue.csv` for real matches
   (confirmed ones go in `data/pseo/aliases.csv` for next run), hand-verify the
   top ~300 tickers by market cap in `data/pseo/matches.csv`, click through the
   Vercel preview, then merge.

Re-run *Generate* any time to refresh data (claim status, good-to dates) —
each run's PR shows exactly what changed.

## Daily growth job (one company page a day)

`.github/workflows/pseo-daily.yml` runs at 13:17 UTC every day (and on manual
dispatch, input `count` 1 or 2). It takes the next `status=queued` tickers from
`data/pseo/queue.csv` and opens **one PR**. It never merges; a person checks the
Vercel preview and merges.

Queue file `data/pseo/queue.csv` (tracked): `ticker,province,reason,status`.
The job takes `queued` rows in file order. Other statuses: `published` (set by
the job), `hold` (needs a human: JV or alias review, e.g. LBC, AMK, JUGR),
`later` (Ontario holders, mixed-province or noindex-size companies), `skip`.
To add a company: add its owner string to `matches.csv` through the normal
04/aliases loop, then add a `queued` row. Order the rows by priority (area,
then neighbours of live pages, then companies people search for).

What a run does, for just those tickers (no full registry pull; 05 queries the
registry per owner string from `matches.csv`):

1. `05 --ticker T` (geometry, stamped with today's `data_date`), copy the geojson
   to `public/companies-assets/`, `06 --ticker T --skip-og`
2. `06b_render_company_maps.py T` (relief map webp at 1600 and 800 px, the
   1200x630 share image `T-og.jpg`, and the neighbours drawn on the map in
   `data/pseo/map_neighbours.json`; needs Python with pillow, numpy, scipy,
   shapely and Playwright Chromium)
3. `09_daily_queue.mjs gate`: fails the job, with no PR, if any gate fails:
   under 3 claims, under 5 claims and under 1,000 ha, missing geometry, missing
   webp, owner match score under 100 (no alias), another ticker with the same
   owner string, or a page that already exists
4. add the tickers to `publish_batch.txt`, `07 --from-assets` (existing pages
   keep their own data date), mark `published` in the queue, open the PR

A failed gate keeps the ticker at the front of the queue; set it to `hold` once
you have looked. On the schedule the job skips while an earlier `pseo-daily` PR
is still open, so there is one review at a time. PRs opened with the default
`GITHUB_TOKEN` do not start other workflows; set the repo secret
`PSEO_PR_TOKEN` (PAT or app token) to run CI on them. Create the `pseo` and
`pseo-daily` labels once.

Each page stamps the real registry read date (`data_date` in the geometry file)
into the page, the Dataset `dateModified` and the sitemap `lastmod`. The monthly
`pseo-generate.yml` now also runs 06b so a refresh keeps the relief maps.

## Run it locally (alternative)

```
node scripts/pseo/01_fetch_issuers.mjs                 # issuers.csv (uses data/pseo/manual/issuers.csv if present)
node scripts/pseo/02_fetch_claims_bc.mjs --discover    # verify field names, then:
node scripts/pseo/02_fetch_claims_bc.mjs               # claims_bc.csv (full pull)
node scripts/pseo/03_fetch_claims_on.mjs --discover    # find claims layer id, then:
node scripts/pseo/03_fetch_claims_on.mjs --layer N     # claims_on.csv
node scripts/pseo/04_match_owners.mjs                  # matches.csv + review_queue.csv
node scripts/pseo/05_fetch_geometry.mjs --layer N      # data/pseo/geo/[TICKER].geojson
node scripts/pseo/06_render_maps.mjs --skip-og         # SVG map per ticker (see OG images below)
node scripts/pseo/06b_render_company_maps.py [TICKER ...]  # relief map webp (needs the geojson in public/companies-assets/)
node scripts/pseo/07_generate_pages.mjs                # pages for tickers in publish_batch.txt
```

Then review the same way (`review_queue.csv`, `matches.csv`, `npx vite
preview`) and commit/push yourself when ready.

**End-to-end demo without network** (fictional companies; pages come out
`noindex` and nothing is sitemapped):

```
npm run pseo:fixture
npx vite preview   # → http://localhost:4173/companies/
```

## The review loop (owner matching)

`04` writes two files:
- `matches.csv` — score ≥ 92 (auto). `verified` column is blank; **hand-verify
  the top-300 by market cap and set `verified=yes` before those pages are
  trusted.**
- `review_queue.csv` — scores 80–91. Confirm each row, append confirmed pairs
  to `data/pseo/aliases.csv` (`owner_raw,ticker`), re-run `04`.

Variants scoring below 80 are dropped silently — that's what aliases are for.
Real example from the fixtures: `CEDAR RIDGE RES. INC.` scores ~70 against
"Cedar Ridge Resources Inc." (abbreviated token), so it only matches once an
alias row exists. Numbered companies (`0987654 B.C. LTD.`) always need
aliases; hunt them through SEDAR+ subsidiary disclosures for the top-300.

Both `aliases.csv` and `publish_batch.txt` are small, human-curated, and
**tracked in git** (edit them via normal PRs) — they're the only pipeline
inputs that need to persist between runs. Everything else regenerates fresh
each time.

## Rollout batching

`07` only publishes tickers listed in `data/pseo/publish_batch.txt` (one per
line, `#` comments). Batch 1 = the ~100 outreach targets; verify indexing in
Search Console 1–2 weeks; then extend the file (batch 2 ≈ next 400, then the
rest). `--all` exists (local runs only, not exposed in the GitHub workflow) but
**never bulk-publish all 1,250 on day one.** `sitemap-companies.xml`
regenerates on every publish run — submit it in Search Console alongside the
existing `sitemap.xml`.

Delistings: remove the ticker from `publish_batch.txt`, delete
`public/companies/<ticker>/`, and serve a 410 (or redirect on name change) —
TSXV churns constantly, so run this prune monthly.

## OG images (optional, off by default)

`06_render_maps.mjs` defaults to `--skip-og` because rendering the 1200×630
`og:image` needs Playwright + a Chromium binary, which isn't installed by
default (keeps the GitHub Action fast and dependency-light for launch). Pages
without a rendered OG image fall back to the site's default `og-image.png`
automatically — nothing breaks. To turn OG images on later: `npm i -D
playwright`, add a `npx playwright install --with-deps chromium` step to
`pseo-generate.yml` before the render step, and drop `--skip-og`.

## Notes & risks

- **ToS**: BC/ON registry layers are OGL-style open data, but confirm MTO's
  terms specifically before launch. The disclaimer + "Report an error" link
  renders on every page; keep `PAGES.correctionEmail` current.
- **Endpoints move**: `--discover` fails loudly by design rather than
  publishing on stale/wrong data.
- **Maps are tile-free vector plats** — no basemap-tile licensing questions on
  1,250 static pages; the "Open interactive version" link carries visitors
  into the app for the full basemap experience.
- **Pricing copy** is off (`PAGES.showPricing=false`) until the C$179/C$149
  SKUs are actually purchasable; pages say "free during early access" instead.
- Large raw registry pulls (`claims_bc.csv`, `claims_on.csv`) and the
  per-ticker geometry cache (`geo/`) are gitignored — they're multi-MB and
  fully reproducible from a fresh pipeline run, so there's no reason to store
  them. Everything that actually needs to persist or deploy (`aliases.csv`,
  `publish_batch.txt`, `matches.csv`, `review_queue.csv`, `issuers.csv`, and
  the generated `public/companies*` output) is tracked in git.

## Map images: names, alt text, share image

`07` gives each company's images descriptive names and writes everything that
refers to them, so a new company inherits all of it:

- Files: `{company}-{ticker}-claims-map-{province}.webp`, `…-800.webp` and
  `…-og.jpg` (for example `dolly-varden-silver-dv-claims-map-bc.webp`). `06b`
  still writes `T-map.webp`, `T-map-800.webp` and `T-og.jpg`; `07` renames them
  on its next run. The name logic is `scripts/pseo/companyImages.mjs`.
- Alt text and the visible caption under the map: company, ticker, province,
  company-reported projects (from `company_facts.json`) and the neighbouring
  holders `06b` drew on that image. Nothing is named that is not on the map.
- `og:image` / `twitter:image`: the company's `…-og.jpg` with width, height and
  alt. The site default is used only if the file is missing.
- `sitemap-companies.xml` lists each page's map as an image entry.
- Old `T-map.webp` addresses that were live are redirected through
  `scripts/blog-data/company-asset-redirects.json`, which `generate-blog.js`
  writes into `vercel.json`.

After a template change, rebuild every page without a registry pull:

    python3 scripts/pseo/06b_render_company_maps.py     # only if the images must change
    node scripts/pseo/07_generate_pages.mjs --from-assets --data-date=2026-09-01
    node scripts/generate-blog.js                        # refreshes the redirects in vercel.json
