# QGIS plugin

The plugin lives in `qgis-plugin/` and is GPL-2.0-or-later, which plugins.qgis.org
requires. Everything it talks to stays in this repo's server code and is not
part of the GPL package: the API in `api/_lib/qgis/`, the claim data, and the
paid tiers.

It is in this repo, not its own, because the plugin and the API change
together: one pull request carries both sides of a contract change, and the
plugin's tests run against `scripts/qgis/dev-server.mjs`, which loads the real
handlers. The repo is public, so `qgis-plugin/` is a valid `repository` link for
the plugin listing.

## API

All seven routes are rewrites onto `api/agent.js` (the Hobby plan's 12-function
limit is already used), handled in `api/_lib/qgis/`.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/qgis/v1/companies?q=&province=` | none | Company, ticker and holder lookup from `directory.data.js`; also lists provinces and whether each is enabled. |
| `GET /api/qgis/v1/claims?province=&holder=\|ticker=\|bbox=&neighbours=&page=&page_size=` | none | GeoJSON claims with `role` (`subject`, `neighbour`, `extent`), `holder`, `claim_id`, `claim_name`, `hectares`, `good_to_date`, `expiry_flag`, `days_to_expiry`, `province`, `title_type`, `protected`. Paged; pages stay under 3 MB. |
| `GET /api/qgis/v1/key` | API key | Tier, whether exports carry the footer, renders left today. |
| `POST /api/qgis/v1/export` | API key | Renders the figure and returns `image/png` or `application/pdf`. |
| `POST /api/qgis/v1/open` | API key | Saves the loaded claims and layers as a map and returns the editor link. |
| `POST /api/qgis/v1/watch` | API key | Adds B.C. claims to the account's tenure monitor. |
| `POST /api/qgis/v1/connect` | session, then none | "Sign in with browser". See below. |

Claim searches go through the existing registry search (`runClaimsSearch`), so
there is no second ingestion path. The full result of a search is held in
memory for 15 minutes so later pages do not repeat the registry calls, and
responses carry `s-maxage=900` for the CDN.

`directory.data.js` is generated from `data/pseo/matches.csv` (published
companies only) and `public/holders/index.json`. Rebuild it with
`node scripts/qgis/build-directory.mjs` after a company page run; a test fails
when it is stale.

### Keys and tiers

The plugin uses the account API keys that already exist (`agent_api_keys`:
SHA-256 hash stored, shown once, revoked from Account → Agent Connections). No
new key system. The tier comes from `user_plans` on every request, so the
footer is decided on the server:

| Plan | Footer | Renders per 24 h |
| --- | --- | --- |
| Free | "Made with ExplorationMaps" | 20 |
| Pro, Company | none | 400 |

A PNG and a PDF of the same figure are two renders. Source and disclaimer text
stays on every figure, paid or not.

### Sign in with browser

`api/_lib/qgis/connect.js`, a loopback redirect with PKCE (RFC 8252, RFC 7636):

1. The plugin listens on `127.0.0.1:<random port>` and opens
   `/connect/qgis?port=&state=&challenge=&install=` (`QgisConnectPage.jsx`).
2. The signed-in user clicks Allow. The page posts the request to
   `/api/qgis/v1/connect` with the session token and gets back
   `http://127.0.0.1:<port>/callback?code=&state=`. The code is an HMAC-signed
   payload (account, challenge, five-minute expiry); nothing is stored and no
   key exists yet.
3. The plugin posts `{code, verifier}` to the same route without a session.
   If the signature, expiry and `sha256(verifier)` match, a key named
   `QGIS plugin <install prefix>` is created, replacing that install's earlier
   key, and returned once.

The signing secret is `QGIS_CONNECT_SECRET`, or is derived from the service
role key when that is not set. A code can be exchanged more than once inside
its five minutes, but only by whoever holds the verifier, and each exchange
revokes the key from the one before.

### Open in ExplorationMaps

`POST /api/qgis/v1/open` (`open.js`, scope `maps:create`). The plugin sends the
claims it loaded and the user's ticked layers; the handler renames the claim
attributes to the registry names the editor reads, builds the map with
`createAgentMapProject` and saves it with `create_agent_project_and_share`, so
the saved-map limit is the same as everywhere else (402 `PROJECT_LIMIT`).
Neighbouring claims are dropped with a warning when the map would pass the
2 MB save limit. The answer carries `editor_url` (`/?project=<id>`), which
opens the saved map for its signed-in owner.

### Watch these claims

`POST /api/qgis/v1/watch` (`watch.js`), British Columbia only because the
tenure monitor's registry copy is. It calls `qgis_watch_claims` (migration
`20261216100000_qgis_open_and_watch.sql`), which acts as the key's account for
one transaction and runs the monitor's own `create_monitored_portfolio` and
`add_portfolio_tenures`. Plan limits, the owner recipient and alert days are
therefore the monitor's. Claims are added soonest good-to date first.

### Usage log

`qgis_plugin_events` (migration `20261215180500_qgis_plugin_events.sql`) gets a
row per registry search, key check and render: install ID, plugin and QGIS
version, province, and for keyed requests the account, tier and email domain
(never the address). The export limit counts rows in this table; if the table
is unreachable the limit falls back to `check_rate_limit`. Cached claim pages
are served by the CDN and are not logged.

The admin dashboard's **QGIS plugin** tab reads this table through
`admin_get_qgis_funnel` (migration `20261216090000_admin_qgis_funnel.sql`):
installs, searched, connected, exported, paid.

Active installs in the last 30 days:

```sql
select count(distinct install_id) from qgis_plugin_events
where created_at > now() - interval '30 days';
```

## Figure renderer

`render.js` builds one SVG; `raster.js` turns it into a PNG with resvg (2640 px
wide for Letter) and a vector PDF with pdfkit. Inter is bundled in
`api/_lib/qgis/fonts/` (SIL OFL) so output does not depend on system fonts;
`vercel.json` lists the fonts in `includeFiles` for `api/agent.js`.

Claims of one holder that touch are outlined and labelled once. Labels are
placed in priority order (subject first, then neighbours by area) and one that
would overlap another label, the legend, the scale bar or the locator is moved
or dropped. A test asserts no overlaps on a dense district in all three layouts.

## Brand kit on exports

Pro and Company exports use the account's brand kit (`public.templates`): the
default kit, or the only kit when none is default; several kits with no default
means none. The kit's primary colour sets the header bar, its accent colour sets
the subject claims (kept stock if the accent is very light), and a PNG, JPEG,
WebP or GIF data-URI logo is drawn at the right of the header (up to 150 x 40).
SVG and https logos are ignored, and the font stays Inter. The Free tier never
gets a kit. Send `"brand": false` to skip it. A response with a kit carries
`X-EM-Brand-Kit` (URL-encoded kit name); any kit error gives an unbranded figure.

## Registry licences

Reviewed 2026-12-15 from the catalogue records and licence texts, updated
2026-12-17. This is not legal advice.

| Province | Source | Licence | Status |
| --- | --- | --- | --- |
| BC | DataBC `WHSE_MINERAL_TENURE.MTA_ACQUIRED_TENURE_SVW` | Open Government Licence – British Columbia | **Enabled.** Commercial use and redistribution allowed with attribution. |
| Ontario | MLAS operational map service | Catalogue record says "King's Printer for Ontario", not OGL-Ontario | **Disabled.** The copyright page allows non-commercial reproduction only; commercial use needs a licence from the King's Printer (Copyright@ontario.ca). Licence requested from Copyright@ontario.ca on 2026-12-16; no reply yet. |
| Quebec | GESTIM weekly shapefile (`qc_claims`) | GESTIM data agreement, plus written authorisation | **Enabled.** The Centre de services des mines (services.mines@mrnf.gouv.qc.ca) authorised the web app, the QGIS plugin and exported figures by email on 2026-12-17; the reply is in the hello@ inbox. Conditions: no redistribution of the raw, whole, unprocessed data; the line « Source : GESTIM, © Gouvernement du Québec »; a link to the data agreement; a notice on maps and figures that they are not the official map of Quebec mining titles. |
| Saskatchewan | `P_Mineral_Tenure_Crown_Dispositions` map service | Government of Saskatchewan Standard Unrestricted Use Data Licence v2.0, named in this service's own item info (checked 2026-12-16) | **Built, disabled.** The licence allows commercial use and redistribution with attribution. Open point, as for BC: it excludes "Personal Information", and some holders are individuals. |
| Yukon | GeoYukon `GY_Mining` quartz claims | Open Government Licence – Yukon, named on the open data records for "Quartz Claims - 50k" and "- 1M", which point at this service (federal catalogue, checked 2026-12-16) | **Built, disabled.** The licence text itself has not been read (open.yukon.ca refused the request). Asked geomatics.help@yukon.ca on 2026-12-16 to confirm commercial use and owner names; no reply yet. |

Quebec's conditions are met by the `qc` attribution in
`api/_lib/qgis/provinces.js`, which carries the source line, the notice and the
agreement link into the layer metadata and every figure footer (the footer
grows to a third line for it). Searches return only the claims that match, with
a cap per request.

Conditions that apply to BC and are implemented: the OGL-BC attribution line is
in the layer metadata and on every figure; figures and API responses say the
data is not an official record, legal survey or title opinion. Open point: the
OGL-BC excludes personal information, and holder names include individuals.
Those names are already public in Mineral Titles Online and on this site, but
it has not been confirmed with Mineral Titles.

To turn a province on once its terms are confirmed, set
`QGIS_ENABLED_PROVINCES` in Vercel, for example `bc,sk,yt`. No deploy of code is needed, and
the plugin greys out disabled provinces from the `provinces` list.

Checked on 2026-12-16 and not built: Newfoundland and Labrador and Manitoba
publish no licence statement on their claim services (ask each mines branch in
writing first; Manitoba's service has no holder names). The BLM's US claims are
public domain but carry claim names only, with no claimant, so a search by
company does not work there.

The same Ontario and Quebec data is already served by `/api/claims` to the web
editor. Ontario there predates this work and has not been reviewed; the same
terms apply to it.

### Quebec in the web app

Quebec's Centre de services des mines (services.mines@mrnf.gouv.qc.ca)
authorised use of GESTIM mining title data in the web app, the QGIS plugin and
exported figures by email on 2026-12-17. The conditions:

1. No redistribution of the data in raw, whole, unprocessed form.
2. The source shown as exactly « Source : GESTIM, © Gouvernement du Québec ».
3. A link to the data agreement:
   https://diffusion.mern.gouv.qc.ca/public/GESTIM/cartes_quebec_minier/entente.pdf
4. Maps and figures carry a notice that they are not the official map of
   Quebec mining titles.

Checked 2026-12-17. The text for 2 to 4 is written once, in
`shared/registryNotices.js`, and shown wherever Quebec claims are:

| Where | How |
| --- | --- |
| Registry search results | A line under the results (`RegistryNotice.jsx`). |
| Editor map, share page (`/map/<id>`) | The map's attribution control (`MapCanvas.jsx`); the share page repeats it in its bottom bar. |
| Embedded map (`/embed/map/<id>`) | The attribution strip. |
| PNG, SVG and PDF exports, from the editor, the share page and the dashboard's package export | Three credit lines at the foot of the map on a light plate (`creditLinesFor` in `src/export/renderScene.js`). |
| Nearby claims | Carry their province into the layers an export or share makes of them (`utils/nearbyClaims.js`). |
| Agent, MCP and QGIS "Open in ExplorationMaps" maps | The share page and its PNG, as above. The notice is also the jurisdiction caveat, so it is in every response's `warnings`, and in the MCP caption. |
| Phone claims viewer | The map's attribution and the claim's details. |
| `/api/claims?province=qc` | `meta.attribution`, `meta.notice`, `meta.licence_url`. |
| Layer data download (GeoJSON, CSV) | A top-level `attribution` member; a last `#` row. |
| 3D studio (`/3d`), its PNG, layers ZIP, share and embed pages | Drawn on the figure while the claims show. The usual pages and the block pages "clean", "full" and "side": three footer notes (`registryNotes` in `src/three-d/overlays.js`, through `autoNotes`). A standalone map: the Notes row of the legend card, the URL broken across lines (`mapuse.js`). The bare block page: three lines above the credits, on a light plate (`foot` in `block.js`). The section draws no claims and carries no notice. The Find claims panel shows it, with the link, when Quebec is chosen. |
| Web 3D export (`.zip`) | `attribution.claims` in `scene.json`, `attribution` in `claims.json`, `registry: "qc"` on each claim, and `preview.html` shows the three items above its status line (`docs/web3d-export.md`). |
| 3D tour (preview, downloaded HTML, `/tour/<id>`) | `config.notices` in the package, written by `studioInput.js` when the project's claims are Quebec's; the viewer heads its credits box with it, on screen in every view, with the labels off and when presenting. |

A layer counts as Quebec claims when its `provenance.province` or
`provenance.jurisdiction` is `qc`; a 3D overlay when its `province` is `qc`
(Find claims stamps it), or, on a figure saved before that, when its credit
starts "Claims: Quebec GESTIM". `e2e/quebec-registry-notice.spec.js` follows
a Quebec map from the search through the exports to its share and embed pages,
and `e2e/three-d-quebec-notice.spec.js` renders a 3D figure in every page mode
and size, a tour and a Web 3D export (`E2E_RENDER_DIR=<dir>` keeps the rendered
files); `tests/registry-notices.test.js` covers the rest.

The agreement link in 3D:

- A figure is a picture, so the link is its URL, printed in full.
- The hosted tour is served under `sandbox allow-scripts`, which lets a page
  open nothing in a new tab. Opened as the page, the link goes to the
  agreement in the same tab. Inside an `<iframe>` (an embed, the studio's
  preview) a click does nothing, and the URL is there to read and copy. Making
  it open from an embed means adding `allow-popups
  allow-popups-to-escape-sandbox` to the response's CSP, the embed snippet and
  the preview frame; not done, the sandbox being pinned by tests.
- A tour published before this carries no notice until it is republished.

Not done:

- **Condition 1 is not met.** `qc_claims` can be read whole with the public
  anon key: the table grants `select` to `anon` under a `using (true)` policy
  (confirmed in production 2026-12-17), and `qc_claims_in_bbox` is executable
  by `anon`. About 240,000 rows page out 1,000 at a time. Closing it means
  moving the Quebec reads in `api/claims.js` to a server-only key and then
  revoking `anon` and `authenticated`, in that order. No `/api` route returns
  the dataset in one response (10,000 features per owner search, 100 numbers
  per list, 2,000 per bounding box of at most 50 square degrees), but
  `/api/claims` has only a per-instance rate limit, so a caller can tile
  bounding boxes.

## Running it locally

```bash
node scripts/qgis/dev-server.mjs
```

That serves the real handlers on `http://127.0.0.1:8787` with Supabase faked
and prints a Free and a Pro test key. Point QGIS at it with
`EXPLORATIONMAPS_API_BASE=http://127.0.0.1:8787`. Claim searches still go to
the live public registries.

## Before the API goes live

1. Apply `supabase/migrations/20261215180500_qgis_plugin_events.sql`.
2. Deploy. Check `/api/qgis/v1/companies?q=GOT` and an export on the preview
   deployment: the PNG and PDF renderers load native and font files that only a
   real Vercel build proves are bundled.

## Release zip

`python3 qgis-plugin/build_zip.py` writes `qgis-plugin/dist/explorationmaps-<version>.zip` (gitignored).
The landing page serves a copy at `public/qgis/explorationmaps-<version>.zip`; after any plugin change,
rebuild and copy it there, and update the file name on `public/qgis/index.html` when the version changes.
