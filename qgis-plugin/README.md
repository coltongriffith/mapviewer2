# ExplorationMaps Claims & Investor Figures (QGIS plugin)

Load mineral claim / tenure layers for **British Columbia, Ontario and Quebec** into QGIS by company name, holder or ticker, and export investor-ready figures (PNG / PDF) rendered by the [ExplorationMaps](https://www.explorationmaps.com/qgis) API.

> **v0.2.0.** Free plugin, licensed GPL-2.0-or-later.

![ExplorationMaps dock](docs/screenshot-dock.png)

## What it does (and does not)

- Search a company, holder or ticker (e.g. `Goliath Resources` or `GOT`), or search the claims inside the current map extent.
- **Load Claims** creates a layer group with a highlighted *Subject claims* layer and a muted *Neighbouring claims* layer. Claims whose good-to date is within 12 months get a red outline and hatch pattern. Each holder is labelled once, not on every cell.
- **Export Figure...** sends the layers you choose (and optionally your visible basemap as a backdrop) to the ExplorationMaps API and saves a PNG and/or PDF.
- **Open in ExplorationMaps** saves the loaded claims and the layers you tick as a map in your account and opens it in your browser for styling.
- **Watch claims** adds the loaded British Columbia claims to your tenure monitor, so you get emails before their good-to dates.
- **Not** included: drillhole import, sections, 3D/modelling, basemap loading. The Geoscience and OpenLog plugins cover drillhole logging, sections and modelling; this plugin only does claims / tenure layers and figure export.

![Claims loaded in QGIS](docs/screenshot-claims.png)

## Install

**From a zip file**

1. Download `explorationmaps-<version>.zip` (see *Development* to build it yourself).
2. QGIS: *Plugins > Manage and Install Plugins... > Install from ZIP*, pick the file, *Install Plugin*.

**From the QGIS plugin manager** (once published on plugins.qgis.org)

1. *Plugins > Manage and Install Plugins...*, search for "ExplorationMaps" under *All* and click *Install Plugin*.

Requires QGIS 3.34 LTR or newer (Qt5 and Qt6 / QGIS 4.x supported). Pure Python, no extra dependencies.

After installing, click the ExplorationMaps toolbar icon or use *Web > ExplorationMaps* to open the dock panel (right side).

## Usage / sample workflow

1. Open the dock. Choose the province (provinces not yet available are greyed out as "coming soon").
2. Type `Goliath Resources` (or the ticker `GOT`) and press Enter. Pick *Goliath Resources Limited* from the list. If a name is not in the directory, use the last row, `Search registry for holder "<text>"`.
3. Leave *Include neighbouring claims* ticked (default) and click **Load Claims**. The map zooms to the subject claims and a message reports the counts and how many claims expire within 12 months.
4. Optionally add a basemap layer and adjust the map extent.
5. Click **Export Figure...**, check the title and subtitle, choose the layers, layout (Letter, A4 or 16:9 slide), frame (the subject claims with a margin, or your current map view), format (PNG, PDF or both), whether to include the visible basemap as a backdrop, and the output folder. The file is saved and a message offers an **Open folder** button.

![Export dialog](docs/screenshot-export.png)

![Exported figure, free plan](docs/figure-example.png)

### Open in ExplorationMaps

Click **Open in ExplorationMaps** (needs a free account, see Settings below). A small dialog lets you edit the title, leave out the neighbouring claims, and tick which of your own visible vector layers to send (the first 6 are ticked; the limit is 6). The plugin saves a map in your ExplorationMaps account and opens the editor in your browser.

- Sent: the subject and neighbouring claims layers (claim number, holder, claim name, hectares, good-to date and title type) and every feature of the layers you tick (point, line or polygon, up to 16 attributes each), all in WGS84 with coordinates rounded to 6 decimals. Features are not clipped to the map view or simplified.
- Limits, checked before sending: 5000 features per layer, 6 of your own layers, 24 layers in all and 3.5 MB in total. Free accounts can save 2 maps; if that limit is reached the message says so.
- Hidden layers are not sent.

### Watch claims

Click **Watch claims** to add the loaded claims to your account's tenure monitor. The plugin uses the subject claims if there are any, otherwise all loaded claims (up to 1000), and asks you to confirm first. ExplorationMaps then emails you before their good-to dates. Free accounts watch 3 claims; Pro watches 50. Only the province code and the claim numbers are sent. Alerts cover British Columbia only for now. The result message has buttons to manage your alerts and, if some claims did not fit your plan, to upgrade.

### Brand kit on exports

For Pro and Company accounts the server applies your default brand kit (logo and colours) to exported figures. The export dialog has a **Use my brand kit (Pro and Company)** option, ticked by default and remembered. Unticking it sends `"brand": false` with the export; otherwise nothing extra is sent. When a kit was applied, the success message names it.

**Search current map extent** loads every claim in the current view (all holders) into a *Claims in extent* layer.

## Settings and API key

- Loading claims needs **no account**.
- Exporting, opening a map in ExplorationMaps and watching claims need a **free ExplorationMaps account**. The easiest way to connect: open **Settings...** and click **Sign in with browser**. Your browser opens explorationmaps.com; approve the connection (a free account works) and return to QGIS. The plugin receives an API key automatically and the dialog shows your plan and remaining exports. Click *Cancel* to stop waiting; the attempt also times out after 5 minutes.
- How it works: the plugin listens briefly on `127.0.0.1` (this computer only) on a random port, and the browser is redirected back to it with a one-time code. The code is exchanged for a key using a PKCE verifier that never leaves QGIS.
- **Alternative:** paste an API key. Get one at <https://www.explorationmaps.com/qgis#api-key>, paste it under *Or paste an API key* and click **Validate & Save**. *Remove key* deletes the key from QGIS settings.
- The key is stored in your QGIS profile settings (`explorationmaps/api_key`).
- Free exports carry an ExplorationMaps footer; Pro removes it.

Advanced / testing: the API base URL (default `https://www.explorationmaps.com`) can be overridden with the environment variable `EXPLORATIONMAPS_API_BASE` or the QGIS setting `explorationmaps/api_base`. Network requests use QGIS's network stack, so your QGIS proxy and authentication settings apply. Note that QGIS sets its own `User-Agent` on requests; the plugin identifies itself with the `X-EM-Plugin` / `X-EM-QGIS` headers.

## Privacy: what is sent

The plugin talks only to the explorationmaps.com web API:

- **Search / load claims:** your search terms (company, holder, ticker), the province, and, for extent searches, the map extent (bounding box).
- **Sign in with browser:** the plugin opens explorationmaps.com with a one-time challenge, a random state value, the local port, your install ID and plugin version, then sends the returned one-time code and PKCE verifier to the API.
- **Export:** the map extent, title and subtitle, and the layers you tick in the export dialog (their features inside the extent, simplified, plus a few attributes), plus an optional rendered basemap backdrop image if you tick that option.
- **Open in ExplorationMaps:** the title, the province code, the holder name, and the claims layers plus the layers you tick (every feature, its geometry, and the attributes described above). It is saved in your account.
- **Watch claims:** the province code and the claim numbers.
- **Every request:** plugin version, QGIS version and a random install ID (generated once and stored in your QGIS settings). Your API key is sent as a Bearer token when saved.

Nothing else from your project is uploaded.

Claims data comes from public provincial registries and is informational only; it is not a legal title opinion or survey.

## License

GPL-2.0-or-later. See [`explorationmaps/LICENSE`](explorationmaps/LICENSE). Copyright 2026 ExplorationMaps.

## Development

Layout:

```
qgis-plugin/
  explorationmaps/   the plugin package (this is what gets zipped)
                     (connect.py: browser sign-in; api.py: web API client)
  tests/             unit + integration tests (excluded from the zip)
  build_zip.py       builds and verifies dist/explorationmaps-<version>.zip
  make_icon.py       re-rasterises icon.png from the brand SVG
```

Run the tests (needs the QGIS Python bindings; offscreen, no display required):

```bash
QT_QPA_PLATFORM=offscreen /usr/bin/python3.12 -m unittest discover -s qgis-plugin/tests
```

The tests start a small mock of the ExplorationMaps API (`tests/helpers.py`), so no network or account is needed. They include an install smoke test that unzips the built package into a fresh QGIS profile and starts it through `qgis.utils`.

Build the zip (stdlib only):

```bash
python3 qgis-plugin/build_zip.py        # writes qgis-plugin/dist/explorationmaps-<version>.zip
```

`build_zip.py` verifies a single lowercase top-level folder, that `metadata.txt`, `LICENSE` and `__init__.py` are present, that there are no `.pyc`, `ui_*.py`, `resources_rc.py` or binaries, and that the zip is under 25 MB.

To try a working copy without zipping, symlink `explorationmaps/` into your profile's `python/plugins` folder and enable it in the plugin manager.

Source and issues: see the `repository` and `tracker` links in `explorationmaps/metadata.txt`.
