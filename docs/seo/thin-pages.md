# Programmatic / variant pages: inventory and proposal (task 1)

Status: **approved 30 Nov 2026 and done** (all four decisions as recommended):
1. `/companies/cse/`, `/companies/ontario/` and `/companies/tsxv/` now redirect permanently (Vercel 308) to the matching section of `/companies/` (`#cse`, `#ontario`, `#tsxv`), and are no longer generated or in `sitemap-companies.xml`.
2. `/companies/bc/` improved: an intro with BC totals, a table ranked by BC area (claims, hectares, earliest good-to date) and links to the BC guides.
3. Company template: a "Claims at a glance" summary computed from the claim list, a "Check these claims yourself" block (registry guide, company-name search, tenure monitoring), the claim table sorted by good-to date, and neighbours from all published companies. `/companies/` has one table of every company.
4. A company with fewer than three claims is `noindex,follow` and left out of the sitemap (`PAGES.minIndexableClaims`). That is `/companies/skp/` (285 words after the template change).

The pages were rebuilt from the committed claim geometry: `node scripts/pseo/07_generate_pages.mjs --from-assets --data-date=2026-09-01`. The original proposal follows.

Measured on a local production build (`npm run build`, then `node scripts/seo/audit-pages.mjs`). The word count is the visible body text without the header, nav and footer. On company pages most of those words are the claim table (IDs, names, areas and dates), so the prose itself is about 150 words of template copy.

## A. Region variants named in the GSC report: already retired

These families were generated from one template per map type, 28 regions each, with only the region name swapped. They were removed before this audit. Every URL already returns a permanent redirect in production (verified with `curl` on 30 Nov 2026: Vercel answers **308**, its permanent redirect, which Google treats like a 301). The rules live in `scripts/blog-data/redirects.json`, and the build writes them into `vercel.json`.

| URL family (GSC examples) | Words | In sitemap | Live status | Redirect target | Proposal |
|---|---|---|---|---|---|
| `/blog/mining-claims-map-{region}` (wyoming, idaho, south-africa, …: 21 unsupported regions) | n/a (no page) | No | 308 | `/blog/how-to-make-a-mining-claims-map/` | **No change.** In GSC, run "Validate fix". The URLs will move to "Page with redirect". |
| `/blog/mining-claims-map-{bc, ontario, quebec, saskatchewan, manitoba, newfoundland-labrador, yukon}` | n/a | No | 308 | the matching jurisdiction guide (BC goes to `/bc-mineral-claims-map/`) | No change |
| `/blog/drill-results-map-{region}` (new-mexico, northwest-territories, newfoundland-labrador, …: 28) | n/a | No | 308 | `/blog/how-to-make-a-drill-results-map/` | No change |
| `/blog/target-generation-map-{region}` (chile, …) | n/a | No | 308 | `/blog/how-to-create-target-generation-map/` | No change |
| `/blog/location-map-{region}`, `/blog/infrastructure-map-{region}` | n/a | No | 308 | the matching how-to guide | No change |

The audit's "crawled / discovered – not indexed" rows for these URLs are stale. Google will report them as redirects once it recrawls them, and "Validate fix" speeds that up.

## B. Company directory hubs (`/companies/*` list pages): still live

| URL | Words | In sitemap | What it is | Proposal |
|---|---|---|---|---|
| `/companies/cse/` | 32 | Yes | List of CSE issuers: **1 company** | **Merge**: 301 to `/companies/#cse`, and add an exchange section to the hub |
| `/companies/ontario/` | 36 | Yes | Ontario claim holders: **2 companies** | **Merge**: 301 to `/companies/#ontario` |
| `/companies/tsxv/` | 177 | Yes | List of 30 TSXV issuers. This repeats `/companies/` almost line for line | **Merge**: 301 to `/companies/#tsxv` |
| `/companies/bc/` | 182 | Yes | List of 32 BC claim holders | **Improve**: add an intro and a sortable table of claims, hectares and earliest good-to date from the pipeline data (all already in `data/pseo`), and link the BC guides. Alternatively merge it like the others. |
| `/companies/` | 185 | Yes | Directory hub | **Improve**: one table of every company with ticker, exchange, jurisdiction, claims and hectares, plus anchored exchange/jurisdiction sections to receive the merged hubs. Needs the pSEO generator change in `scripts/pseo/07_generate_pages.mjs`. |

## C. Company claim-map pages: real per-company registry data

Each page carries data that exists nowhere else on the site (the company's claim list, total area, good-to dates and neighbouring holders). The short pages are short because the company holds few claims, not because the content is duplicated. Noindexing them would remove legitimate long-tail landing pages for "[company] claims map" searches.

| URL | Words | In sitemap | Proposal |
|---|---|---|---|
| `/companies/skp/` (2 claims) | 232 | Yes | **Improve** through the template (below). If it is still under ~300 words after that, noindex,follow until it holds more claims. |
| `/companies/dbg/` | 307 | Yes | Improve (template) |
| `/companies/mts/` | 353 | Yes | Improve (template) |
| `/companies/tro/` | 399 | Yes | Improve (template) |
| `/companies/gspr/` | 405 | Yes | Improve (template) |
| `/companies/auen/`, `/pemc/`, `/awx/`, `/tbk/`, `/gstm/`, `/tud/` | 472–499 | Yes | Improve (template) |
| `/companies/stu/`, `/dec/`, `/got/`, `/tuo/`, `/kdk/`, `/pex/` | 515–915 | Yes | Keep; improve with the template |
| `/companies/ahr/`, `/bbb/`, `/cmd/`, `/coco/`, `/dv/`, `/endr/`, `/epl/`, `/esk/`, `/fyl/`, `/gldc/`, `/pjx/`, `/scot/`, `/surg/` | 1,081–2,384 | Yes | Keep as is |

The template improvement adds no new facts: it summarises data the page already holds.
- A two-sentence summary computed from the claim list: claims grouped by good-to year, the largest claim, and how many claims share a name block.
- The registry the data comes from, linked to the matching jurisdiction guide (`/blog/bc-mineral-titles-online-guide/` or `/blog/how-to-search-ontario-mining-claims/`).
- Links to `/mineral-tenure-monitoring/` and `/mining-claim-search-by-company-name/`.

## D. Blog category hubs

| URL | Words | In sitemap | Proposal |
|---|---|---|---|
| `/blog/comparisons/` | 190 | Yes | **Improve**: add a short intro on choosing a tool and a one-line summary per comparison. Keep it indexed. |
| `/blog/how-to/` | 988 | Yes | Keep |

## Decisions needed

1. Merge `/companies/cse/`, `/companies/ontario/` and `/companies/tsxv/` into `/companies/` with 301s: **approve / reject**
2. `/companies/bc/`: **improve** or **merge**?
3. Company template improvement (section C): **approve / reject**
4. Noindex `/companies/skp/` if it is still thin after the template change: **approve / reject**

Section A needs no repo change, only "Validate fix" in Search Console.
