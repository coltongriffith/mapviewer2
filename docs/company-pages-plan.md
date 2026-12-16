# Company claim pages: SEO, AEO and daily growth plan

Data as of 2026-12-01. Demand numbers come from the production Supabase project (`search_events`, `page_views`), last 90 days. "Not verified" marks anything I could not check.

## What exists now

- 30 live pages in `public/companies/<ticker>/`, plus the hub, `/companies/bc/` and `sitemap-companies.xml`. `skp` has 2 claims and is `noindex,follow` (rule: under 3 claims, `PAGES.minIndexableClaims`, tested in `tests/pseo-company-pages.test.js`).
- Pipeline `scripts/pseo/01..07`. The generator publishes only tickers in `data/pseo/publish_batch.txt` (73 tickers listed). Only 30 have pages.
- Pages are rebuilt from committed geometry (`public/companies-assets/*.geojson`) with `07 --from-assets --data-date=...`. `data/pseo/geo/` and the raw claim CSVs are gitignored, so a fresh run must re-fetch the registries.
- Data snapshot on the pages is 2026-09-01, so it is three months old.
- `pseo-generate.yml` runs on the 1st of each month and on manual dispatch. It does a full BC and Ontario pull, then 04, 05, 06 (SVG only) and 07, and opens one rolling PR on branch `pseo-refresh`. It needs no secrets, only the default `GITHUB_TOKEN`. It does not run `06b` (the relief webp maps), so the workflow does not produce today's page quality.
- Backlog: `matches.csv` has 76 rows, `issuers.csv` 98 rows, `review_queue.csv` 36 rows (score 80-91). 42 matched tickers have no page. Of those, 19 are BC with at least 5 claims, and the rest are Ontario holders. Ontario area is 0 in `matches.csv`, because the area is unknown.
- Candidate list is hand-built from `data/pseo/manual/company_notes.md`. Auto-fetching issuers is blocked (TSX returns 403).
- Quality gates today: owner-name match score of at least 92 is automatic, 80-91 goes to review, and the top 300 should be hand-verified (`verified` column, all blank). There is also the 3-claim noindex rule.

## What people want (demand data)

- `search_events` (90 days): 413 searches, 218 of them company-name searches. 118 of the company searches returned zero results, 54%. These are mostly non-mining names (SpaceX, Musk, Titan) or other provinces.
- Searches that map to our batch: Goliath 7, Juggernaut (JUGR) 4 with 0 results (misspelt "explortion", so it needs an alias), Brixton 1. Volume is tiny, so there is no keyword-volume signal to rank by.
- `page_views` on `/companies/*`: 518 views, 3,567 sitewide. Top pages: hub 69, BBB 62, SCOT 54, ESK 38, GOT 36, DV 21, PEX 19.
- Referrers are empty for all 518 views, so I cannot split Google, Bing and AI sources. Roughly 7 views carry a Google referrer, 1 Bing and 0 AI. This is a data gap: the tracker is not capturing referrers on these pages, or they are being stripped.
- No internal-traffic flag exists in `page_views`, so these counts are not cleaned. Traffic is mostly the owner's outreach, not organic search.
- Not verified: Search Console impressions, clicks and indexed counts. This is the real demand source and it needs checking.
- Inferred intent (from page structure and the tools we sell, not from query data): where the claims are, how big, who holds neighbouring ground, when they expire, and a map to download.

## SEO changes

Current page: title `Dolly Varden Silver Corporation (TSXV: DV) Claims Map`. The meta description is one sentence with claim count and hectares. The H2s are Claims at a glance, Claim list, Neighbouring claim holders and Check these claims yourself. JSON-LD is Corporation, Dataset and Organization. There is no FAQ. Canonical, alt text and `srcset` are good.

1. Title: `[Company] ([EXCH: TICKER]) mineral claims: [N] claims, [ha] ha in [Province]` (under 65 characters, truncate the name if needed). Keep "claims map" in the H1.
2. Meta description: add the earliest good-to date and "from [registry], updated [date]". Example: "275 claims, 92,665 ha, BC. Earliest good-to date 2026-10-15. Source: BC Mineral Titles Online, updated 2026-09-01."
3. H2s phrased as the questions people ask: "Where are [Company]'s claims?", "How many claims and how much area?", "When do the claims expire?", "Who holds neighbouring claims?". Keep one H1.
4. Internal links: neighbours already link out. Add links to the matching cluster hub (Golden Triangle, Toodoggone, etc., as new BC district sections on `/companies/bc/`) and a back-link from the hub to each page. Link each page to `/bc-mineral-claims-map/` or the Ontario guide (already present).
5. Freshness: `dateModified` and the sitemap `lastmod` must equal the real data date, not the build date. The sitemap currently stamps every URL 2026-12-01 while the data says 2026-09-01, so this looks dishonest. Fix it.
6. Images: keep the `[TICKER]-map.webp` files but rename them to descriptive slugs such as `dolly-varden-silver-claims-map.webp`. Alt text is already descriptive. Add `ImageObject` to the JSON-LD.
7. Unique prose: add a computed "recent change" line only when the data supports it (claims added or dropped since the last snapshot, using the previous committed geojson). This is the only new fact a page can gain over time, and it needs snapshot diffs stored.

## AEO changes

1. A direct answer paragraph under the H1, 40-60 words, built only from registry fields: "Dolly Varden Silver Corporation holds 275 mineral claims covering 92,665 ha in British Columbia, per BC Mineral Titles Online on 2026-09-01. The earliest good-to date is 2026-10-15."
2. A "Key facts" table with stable labels (registered owner string, claims, hectares, province, earliest and latest good-to date, nearest holder and distance, data date, source). Stable labels are easy for answer engines to quote.
3. FAQ section of 4 questions with `FAQPage` JSON-LD, answers generated from the same fields (how many claims, how big, when do they expire, where). Do not add questions about minerals, grades or ownership of projects: the registry does not hold them.
4. Schema: keep Dataset (add `temporalCoverage`, `spatialCoverage` as a GeoShape bounding box, and `license` only once the registry licence is confirmed). Mark the Corporation as `about`, not as an author or endorser.
5. `public/llms.txt` exists and does not mention `/companies/`. Add a section describing the directory and the key-facts format.
6. Cite the registry with a link on every fact line (already linked in the sub-heading, add to the table).
7. Not verified: whether AI crawlers can fetch these pages. Check `robots.txt` and Vercel firewall rules for GPTBot, PerplexityBot and Google-Extended.

## Daily growth plan (1-2 companies per day)

**Mechanism:** a new workflow `pseo-daily.yml`, cron once a day, that takes the next 1-2 tickers from a ranked queue file (`data/pseo/queue.csv`, tracked), runs the pipeline for just those tickers, gates them and opens **one PR per day**. Do not auto-merge. A human skims the preview and merges, which also matches the review step the README demands. A direct commit to `main` is not recommended: name-match errors are the main risk and they are hard to retract once indexed.

**What it runs:** `04` on the existing claim pulls, `05 --ticker X`, `06`, `06b` for those tickers, then `07` with the batch file extended by those tickers only. A full BC and Ontario pull per day is wasteful, so step 02/03 should be cached (a weekly artifact) or replaced by per-owner queries (`05` already queries by owner).

**Needs:**
- Secrets: none for the registries (public WFS and ArcGIS). `GITHUB_TOKEN` with `contents` and `pull-requests` write (as today). Note that PRs opened by `GITHUB_TOKEN` do not trigger other workflows, so use a PAT or GitHub App if CI tests must run on the PR.
- Network: BC WFS, Ontario LIO ArcGIS, AWS terrain tiles, Google Fonts (for the map text).
- Runner: Python with PIL, numpy, scipy, shapely; Node with Playwright and Chromium. None of this is installed in the current workflow. Estimate 5-10 minutes per run. Cost and rate limits not measured.

**Ranking (what to add first):**
1. Owner score 100 and `verified` set after a manual check, or an alias confirmed from `review_queue.csv`.
2. BC with at least 5 claims and at least 1,000 ha. These are the 19 BC backlog tickers. By area: XIM 99,640 ha, OMM 69,968, DLP 54,903, EGM 27,998, LBC 27,098 (pulled for JV review), TWR 26,927, RKR 20,947, IZN 19,920, QZM 15,149, NIM 13,354, CONE 13,191, FEX 9,505.
3. Adjacent to an existing live page (cross-link value). Check with the neighbour calculation already in `07`.
4. Any company that appears in `search_events` (JUGR, Brixton-style name searches). Add `JUGR` aliases first.
5. Ontario holders after that, once area is computed from geometry (the 0 ha in `matches.csv` would make a weak page).

At 1-2 per day the BC backlog is done in about 2 weeks, the whole backlog in about 4-6 weeks. After that, refill `issuers.csv` by hand.

**Thin and duplicate gates (fail the job, do not publish):** at least 3 claims for indexing, at least 5 claims or 1,000 ha for the daily queue; owner score of 100 or a recorded alias; not delisted or acquired (check the company site or SEDAR+ by hand, since `MTB` was missed this way); geometry present and map webp rendered; no other ticker already shares the same owner string (e.g. `CASC` appears twice with different provinces and must be merged on one page); the page differs from all others by at least the claim table and key facts.

## Measurement (weekly)

- Search Console: indexed count versus published count, impressions and clicks for `/companies/`, top queries containing a company name, "crawled, not indexed" count.
- `page_views`: views per `/companies/*` page, fix referrer capture first. Track the AI-referrer share (chatgpt.com, perplexity.ai).
- `search_events`: zero-result company searches that name a TSXV/CSE company, as the add list.
- Manual AEO check: ask ChatGPT, Perplexity and Google "how many claims does [company] hold" for 10 sampled companies and note whether we are cited.
- Correction emails received and owner-match errors found.

## Risks

- **Thin pages:** pages with 3-5 claims have mostly template text. Hold the quality gates and keep noindex for under 3.
- **Scaled content policy:** adding 1-2 pages a day of registry-derived facts with real maps is defensible, but do not add generated filler prose. Keep the growth slow and watch indexing after each week.
- **Name-match errors:** fuzzy matches can attribute another holder's claims. Hand-verify before merge, and keep the correction link.
- **Stale data:** the pages say 2026-09-01. Daily publishing must stamp the true fetch date, and the monthly refresh must actually run (check that it did).
- **Endorsement:** pages must never imply the company supplied or approved the data. The disclaimer is present; keep the "Claim this page" CTA clearly about our tool.
- **Registry terms:** the README says to confirm MTO's licence terms before launch. Not verified.

## Implementation status (2026-12-01)

Done: SEO changes 1, 2, 3 (question H2s, with "Claims at a glance" and "Claim list" kept for tests), 5; AEO changes 1 to 5 and 6 (source link in the table); `llms.txt` section; `queue.csv`; `pseo-daily.yml`; `06b` in the monthly workflow. Not done: district hubs (SEO 4), image file rename (SEO 6), `license` (needs the registry licence confirmed). `robots.txt` has no AI crawler blocks (`User-agent: *`, `Allow: /`); the Vercel firewall was not checked.

Added 2026-12-01:
- **Company facts** (`data/pseo/manual/company_facts.json`): website, up to 3 BC project names and commodities, each checked on the company's own site with a source URL and date. Shown as Key facts rows, a one-line "On its website, …" paragraph (it never ties claims to projects), and `url`/`sameAs` on the Corporation JSON-LD. Status changes found in that check (DV merged into Contango, CMD acquired by Enduro, STU renamed EraNova, SKP lists only Nevada projects) show as a "Company update" notice; the merged company's site is labelled "Successor company website" and left out of `sameAs`. The daily PR checklist asks for an entry per new ticker.
- **Recent change line (SEO 7)**: `data/pseo/snapshots.json` keeps the claim IDs for the current and previous registry snapshot per ticker. A newer data date moves the current one to previous; a same-date template rebuild keeps it. The line ("Since the 2026-09-01 registry snapshot: 4 claims added and 2 dropped (net +310 ha).") appears from the first refresh after 2026-09-01.
- **Logo**: every page has an "Add your logo and project links to this page" email link. A `logo` in the facts file renders only with a `logo_permission` note. No logos are on the pages yet.
- **Review**: DV, CMD and STU are no longer listed under those tickers. Decide whether to keep their pages (registry owner names still show them), redirect them, or move them to the successor company.
