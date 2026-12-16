# Homepage audit and redesign (Dec 2026)

Mock-up: `docs/mockups/home/index.html` (yellow notes show the data behind each section).

## What visitors do (last 60 days, product_events / page_views / search_events)

Internal sessions are excluded. For the funnel figures, Singapore (774 sessions) and China (181) are also excluded; they behave like crawlers.

| Signal | Number | What it means |
|---|---|---|
| Sessions (all) | 1,794 | 81% desktop, 19% mobile |
| Top entry pages | blog 695 · home 555 · company pages 215 · /bc-mineral-claims-map 36 · /3d 32 | The blog brings most people in; company pages are third |
| Referrers | direct 1,455 · Google 162 · Bing 93 · DuckDuckGo 24 · claude.ai 3 · gemini 4 | AI assistants already send a trickle |
| Claim searches | ~390 | The single most-used action |
| Company searches that return nothing | ~35% (BC 26/47, ON 25/51, QC 13/47) | Biggest fixable leak |
| Editor opens → exports | 478 → 11 | People add a layer and stop |
| Real homepage sessions (CA/US/other) | 264 → 83 open the editor → 62 add a layer → 4 export → 1 signs up | Home converts to editor well, then drops |
| Home → next page | /contact 25 · company pages 25 · /teams 10 · /3d 6 | |
| 3D | 61 opens → 12 added data → 9 exported | Higher completion than 2D, low awareness |

## What the homepage promotes vs. what the app does

From the code audit (`src/components/LandingPage.jsx`, `LandingNew.jsx`):

- **Promoted well:** claim search (hero), company pages, Studio 2D maps, pricing.
- **Under-promoted:** map type presets (Investor, Property & Neighbours, Exploration & Drill, Location & Access, Technical Report) are never named; live investor map embeds (`/embed/map/<id>`); technical-report tooling (QP sign-off, disclosure check, release packs); layer downloads.
- **Missing:**
  - the Claude / ChatGPT / Gemini connector (only a footer link called "Claude connector");
  - the 3D landing tour and the simple editor;
  - the Tenure Monitor (no description);
  - the before/after gallery pair.
- **Stale:**
  - "3D drill figures (beta)" on the homepage, the footer, `/3d` and `/teams`;
  - "Studio" naming does not match the in-app preset names;
  - the hero says "without GIS software" but leaves out 3D, AI and embeds.

## Recommended homepage (mock-up order)

1. **Hero = the search people already use**, answered by a real map. Add holder suggestions as you type, from the registry's own holder names, to recover the ~35% of empty company searches. Keep "Upload your data" as the secondary path.
2. **Map types gallery**: four finished examples (Investor, Exploration & drill, Technical report, 3D tour), each opening as a ready preset. Aimed at the editor → export drop-off.
3. **Before/after slider** (`ba-before` / `ba-after`, currently unused).
4. **3D band**: the landing clip and "Put investors inside your drill program", linking to `/3d`. Drop "beta".
5. **Company directory strip**, the third-biggest entry.
6. **Claude / ChatGPT / Gemini connector** with a real example: the hero map was made this way.
7. Closing CTA and pricing link.

## Example maps made for this (saved to the account)

Made with the ExplorationMaps connector from public BC Mineral Titles claims (fetched 2026-12-01):

| Map | Type | Claims | Link |
|---|---|---|---|
| Dolly Varden Silver · Kitsault Valley | Investor (satellite) | 29 + 113 neighbouring | https://explorationmaps.com/map/20465342019845c0a808c36f90853a7a |
| Goliath Resources · Golddigger | Claims and neighbours (hillshade) | 33 + 111 neighbouring | https://explorationmaps.com/map/354c3c4ad76249c1b7e45d5a7d34e4b0 |
| Scottie Resources · Location and access | Infrastructure | 13 + 120 neighbouring | https://explorationmaps.com/map/822b01a6925c4c5e99c3693b07e7a3b5 |

Only the investor map is good enough for the homepage as is. Connector output issues found while making them, which are worth fixing in the product:

- The claims map's geology overlay floods the frame pink.
- Legends list "Railway Network" and "Reference Labels" even when no rail is visible.
- The project callout repeats the title.
- On the access map, the callout points at a small outlying group of claims, and the company's other claims show as a "neighbour".

Using a named listed company on the homepage matches what the public company pages already do (public registry data). Keep the "public registry, not a title opinion" line, and avoid adding project facts the company hasn't published.

## Product fixes the data points to (outside the homepage)

1. Company search: suggest holder names as you type, and on an empty result offer the closest holder names and the company directory.
2. Editor → export: after the first layer is added, nudge "Pick a map type" (presets), and show the export sizes earlier.
3. Blog (the top entry): add a "Make this map" CTA on each guide that opens the matching preset.
4. Remove "beta" from 3D across the site.
