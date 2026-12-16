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

All five routes are rewrites onto `api/agent.js` (the Hobby plan's 12-function
limit is already used), handled in `api/_lib/qgis/`.

| Route | Auth | What it does |
| --- | --- | --- |
| `GET /api/qgis/v1/companies?q=&province=` | none | Company, ticker and holder lookup from `directory.data.js`; also lists provinces and whether each is enabled. |
| `GET /api/qgis/v1/claims?province=&holder=\|ticker=\|bbox=&neighbours=&page=&page_size=` | none | GeoJSON claims with `role` (`subject`, `neighbour`, `extent`), `holder`, `claim_id`, `claim_name`, `hectares`, `good_to_date`, `expiry_flag`, `days_to_expiry`, `province`, `title_type`, `protected`. Paged; pages stay under 3 MB. |
| `GET /api/qgis/v1/key` | API key | Tier, whether exports carry the footer, renders left today. |
| `POST /api/qgis/v1/export` | API key | Renders the figure and returns `image/png` or `application/pdf`. |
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

## Registry licences

Reviewed 2026-12-15 from the catalogue records and licence texts. This is not
legal advice.

| Province | Source | Licence | Status |
| --- | --- | --- | --- |
| BC | DataBC `WHSE_MINERAL_TENURE.MTA_ACQUIRED_TENURE_SVW` | Open Government Licence – British Columbia | **Enabled.** Commercial use and redistribution allowed with attribution. |
| Ontario | MLAS operational map service | Catalogue record says "King's Printer for Ontario", not OGL-Ontario | **Disabled.** The copyright page allows non-commercial reproduction only; commercial use needs a licence from the King's Printer (Copyright@ontario.ca). |
| Quebec | GESTIM weekly shapefile (`qc_claims`) | GESTIM data agreement | **Disabled.** Clause 5 allows selling and distributing the data "à l'exception des données brutes, entières, sans traitement ou valeur ajoutée". An API that returns the raw layer probably falls under that exception. |

Conditions that apply to BC and are implemented: the OGL-BC attribution line is
in the layer metadata and on every figure; figures and API responses say the
data is not an official record, legal survey or title opinion. Open point: the
OGL-BC excludes personal information, and holder names include individuals.
Those names are already public in Mineral Titles Online and on this site, but
it has not been confirmed with Mineral Titles.

To turn a province on once its terms are confirmed, set
`QGIS_ENABLED_PROVINCES=bc,on,qc` in Vercel. No deploy of code is needed, and
the plugin greys out disabled provinces from the `provinces` list.

The same Ontario and Quebec data is already served by `/api/claims` to the web
editor. That predates this work and is outside its scope, but the same terms
apply to it.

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
