// Performance budgets (audit P1-22, P1-23).
//
// Bundle size and hero imagery regress silently — nobody notices 40 kB at a
// time until the editor takes eight seconds on a field connection. This fails
// the build when a budget is exceeded, so growth is a deliberate decision
// rather than an accident.
//
// Budgets are set slightly above today's measured values: the point is to stop
// regression, not to force an immediate rewrite. Lower them as work lands.

import { readdir, stat, readFile } from 'node:fs/promises';
import { join, extname, resolve } from 'node:path';
import { gzipSync } from 'node:zlib';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const DIST = process.argv[2] ? resolve(process.argv[2]) : fileURLToPath(new URL('../dist', import.meta.url));
const PUBLIC = fileURLToPath(new URL('../public', import.meta.url));

const KB = 1024;

const BUDGETS = {
  // Largest chunk is now the editor (~124 KiB); tighten the old 191.
  // 135 → 136 (Sept 2026 review): the configured editor chunk was 20 bytes
  // under 135 and the data-loss fixes that landed in it — save-conflict
  // revisions surviving a reload, re-pointing the open map after sign-in
  // migration, pans kept out of undo, title/subtitle resync — add ~0.3 KiB.
  // 136 → 139 (Sept 2026 point-size / export-agreement work): the size
  // precedence controls (base size, class/point override notes, scale-all),
  // Zoom to layer, and callout obstacle handling add ~2.1 KiB to the editor
  // chunk; the shared symbol geometry replaced the old icon builder.
  // 139 → 141: placed logo/image markers (upload, width, opacity, backing,
  // replace) and the main logo's opacity control live in the editor chunk.
  // 141 → 143: fixed-size scaled stage, per-ratio view persistence, legend
  // heading rename / move-to-group / drag reorder (Sept 2026).
  // 143 → 144: the free full-resolution export offered when a PNG hits the
  // pixel cap (Oct 2026); its dialog is lazy, the export wiring is not.
  // 144 → 146: company workspaces (Oct 2026). The pages are a lazy chunk; the
  // editor keeps the routes, the property chip and view-only save guard for
  // company maps, and the personal / company switcher in the account menu.
  // 146 → 147: hatch/cross/dot legend swatches (Oct 2026). The shared pattern
  // description (shared/fillPattern.js), the patterned area swatch and the
  // pattern-spacing control land in the editor chunk; ~0.6 KiB.
  // 147 → 148: callout leader routing (Oct 2026). The scorer is a lazy chunk
  // (loaded only for scored-layout projects, Auto-arrange and export); the
  // editor keeps the shared leader geometry the overlay must draw (elbow,
  // curve, anchor mark), the Auto-arrange action, the overlap list and the
  // leader/anchor-mark controls; ~1.0 KiB.
  // 148 → 148.3 (Oct 2026, measured 147.99 configured): hole-ID labels at their collar (#307) pass the layout
  // version and callout font to the lazy scorer and draw a pushed label's leader (~+0.07 kB in App), which left
  // 6 B of the ±20 B chunk-hash churn.
  // 148.3 → 148.6 (Oct 2026, export options, measured 148.32 configured, ~+0.33 kB): legend height and note-in-legend
  // sizing must stay in App because the editor's live legend box uses the same template code as the exporter, plus
  // the lazy ExportBackground hook (owner-requested 2D transparent/standalone).
  // 148.6 → 148.9 (Oct 2026, 2D bugs B1–B4, measured 148.63 configured, +0.31 kB over main's 148.32): the UTM frame
  // ticks solved per edge (coordinateFrame.js, drawn live by the editor's overlay, so not lazy; ~+0.1 kB), and the one
  // map name (utils/mapName.js) in the header, saves and Duplicate, Save As's dialog hook (the dialog is a lazy
  // NameDialog chunk) and the dashboard/home searches that start a new map (~+0.2 kB).
  // 148.9 → 149.1 (review fix, measured 148.82): no UTM ticks on a frame wider than a zone (a world view produced
  // ~140 000 crossings in ~1.6 s), the interval picked from each edge's projected range, and at most 50 crossings per
  // edge (~+0.19 kB; the live overlay needs it, so not lazy).
  // 149.1 → 150.6 (Oct 2026, 2D Studio style merged over B1–B4, measured 150.29 configured, +1.47 kB over 148.82): what the editor
  // must know synchronously to place Studio's cards — their zone sizes (utils/studioLayout.js: the title card's rows,
  // the scale-north card, ~0.55 kB), the Studio theme tokens and picker entry (~0.15 kB), the two new north arrow
  // styles (rose, split; ~0.2 kB, offered in every theme's picker) — and the hand-off to the lazy StudioCard and
  // StudioControls chunks in the stage and inspector (~0.35 kB), the frame ticks' Studio mono font and each
  // callout's colour as a CSS variable for Studio's card opacity (~0.2 kB). The cards' layout and painting are lazy.
  // 150.6 → 150.7 (Oct 2026, 3D figures in the account and maps from property data merged over Studio, measured
  // 150.40 configured, +0.11 kB over main's 150.29): the editor takes a file handed over by a property page ("Start a map from a file", "Use in map")
  // and imports it once the new property map is open. It has to run in App, where the import lives; the
  // property page and the dashboard's 3D section are lazy chunks.
  // 150.7 → 151.4 (Oct 2026, 2D drill plan, measured 151.11 configured, +0.62 kB over main's 150.49): what the editor
  // must hold synchronously for an opt-in drill plan (project.drillPlan) — the Drill plan section in the Annotate tab
  // and its hand-off to the lazy DrillPlanControls, the stage's hand-off to the lazy DrillPlanOverlay, the plan's
  // update/remove setters and the hook that loads its legend rows (utils/useDrillLegend.js). Reading the files,
  // laying out the plan, its legend rows and its painting are all lazy.
  // 151.4 → 151.8 (Oct 2026, import a company figure merged over the 2D drill plan, measured 151.45 configured, +0.33 kB over
  // main's 151.12): the editor's hand-offs only: the Data step's "Import a company figure…" link, the dialog and the
  // inspector's credit row (lazy FigureImport and FigureLayerControls chunks), "georeference it by points instead" from
  // the image placement dialog, and no "Re-place image…" for a figure placed by its corners. The fit, the tracer and
  // the layers are lazy.
  // 151.8 → 152.5 (Oct 2026, claim-search intent, measured 152.13 configured, ~+0.6 kB over main's 151.5): the
  // registry deep link's q= and mode=company|number (the tab to open the lazy search in) and mode=area, which opens
  // Nearby Claims at a lat,lng (or a province view to pick a point from) and runs the 25 km search once the map exists.
  // It has to live in App, where the intent links are read and the nearby search runs; the search itself is lazy.
  // 152.5 → 152.7 (Oct 2026, 2D labels and geology styling merged over claim-search intent, measured 152.42 configured,
  // +0.29 kB over main's 152.13; on its own branch 151.8 → 152.1, measured 151.77, +0.32 kB over 151.45): the
  // editor's hand-offs only: the inspector's "Geology & labels" section and the Style tab's basemap wash (lazy
  // GeoStyleControls and WashControls chunks), the stage's zones and legend rows passed to the map for label
  // placement, and each legend row's style (lazy FxSwatch chunk for a styled row). The styling, its layout and its
  // painting are lazy.
  // Unchanged by the 2D export package (Tower v3 items 38/40/42; measured 152.5 configured, as on main): its
  // editor hand-offs (the band's default and options, the "layers" export, the lazy ExportExtras chunk) are paid for
  // by the nearby-claims export preparation moving out of App into utils/nearbyClaims.js (one copy for the export,
  // the share and the package instead of two inline).
  // 152.7 to 153.8 (Oct 2026): 2D agent API bridge and accessible editor controls; measured 153.5 configured.
  // API review fixes: explicit project-action outcomes and PNG aspect-ratio validation in App,
  // plus rejection handling/help in the lazy API. Measured +0.6 kB total / +0.3 kB editor;
  // configured App 153.8, editor 342.6, claims 355.3, total 1040.6; plain editor 274.6,
  // total 972.0. Related limits below retain about 0.3 kB headroom; homepage unchanged.
  // Numeric classification on current main: configured App measured 154.2; retain 0.3 KiB headroom.
  maxJsChunkGzipKb: 154.5,
  initialJsGzipKb: 75,
  initialAuthJsGzipKb: 135,
  // The former configured check omitted VITE_ADMIN_EMAIL, which pruned the
  // live dashboard: real baseline total was 824.8, not 796.8 KiB. Server-side
  // role checks now include all admin code in both builds. Growth reports and
  // split modules add ~12 KiB overall; first-load graphs below shrink sharply.
  // Figure-parity work (Sept 2026): attribute classification, the coordinate
  // frame on every template, legend headings and ordering, per-shape styling,
  // drill traces and raster overlays. All of it lives in the editor chunk and
  // the shared export renderer, so the totals and the editor route carry it;
  // the homepage and admin budgets are unchanged.
  // 870 → 875: the same, plus SVG font embedding and shared export label
  // geometry in the export renderer.
  // 875 → 876: the locator inset detects its province/state when a map arrives
  // without one (MCP connector maps), and the Inset Style control reflects
  // map-tile locators (Oct 2026).
  // 876 → 877: the lazy /oauth/consent page for MCP account sign-in.
  // 877 → 878: Download PNG on shared maps (the MCP png_download_url).
  // 878 → 879: patterned legend swatches (shared/fillPattern.js) and the property data library client.
  // 879 → 884 (measured 883.2): 2D callout leader routing (#291, lazy scored layout + shared leader geometry) and Add Published Results (lazy reader + button).
  // 884 → 891 (measured 890.4): the opt-in publication check (F3 part 1). All of it is lazy and loads only when
  // the check is ticked: export/preflight.js (~4.2 kB), the findings dialog (0.8 kB) and shared/figureDiagnostics.js
  // (0.8 kB); the export renderer gains the per-export context and structured findings (~1 kB). The editor chunk
  // keeps only the toggle and the hand-off (~0.4 kB).
  // 891 → 891.0 (Oct 2026, after the /3d trim; measured 890.7): lowered to what ships, plus 0.3.
  // 891.0 → 894.0 (Oct 2026, measured 893.7): the shared figure style (shared/figureStyle.js: versioned spec and
  // its validation) and the brand kit's style-only / full-template apply with the 2D and 3D adapters
  // (shared/brandKit.js), one 2.5 kB chunk shared by the editor and /3d's lazy typography adapter.
  // 894.0 → 894.1 (Oct 2026, measured 894.06): the stale-chunk guard in the entry (src/utils/preloadGuard.js:
  // reload once after a deploy, or with unsaved work a notice and lazyGuarded parts that render a note
  // instead of unmounting the editor), ~0.35 kB in the main chunk; App itself shrank ~10 B.
  // 894.1 → 904.5 (Oct 2026, drill database 2A, measured 904.14 after merging round 5C): the property page's Drill data tab, one lazy
  // chunk (DrillPanel.jsx + utils/drillDb.js, ~9.8 kB: CSV mapping with saved templates, the import checks, the
  // dry-run diff, commit and the import history with Roll back), fetched only when the tab opens; the
  // workspace chunk gains the tab and its lazy hook (~0.3 kB). App and the homepage are unchanged.
  // 904.5 → 905.2 (Oct 2026, measured 904.87): the drill CSV reader refuses broken files (an unclosed quote, a
  // row that does not match the header) naming the line, keeps each row's file line, and lists every column as
  // an element to tick (~0.7 kB, all in the lazy drill chunk).
  // 905.2 → 914.3 (Oct 2026, drill database 2C, measured 914.00): the Drill data tab's Results section, one lazy chunk
  // (ResultsPanel.jsx with shared/drillResults.js and its own copy of the intercept and metal-equivalent maths,
  // ~8.9 kB: the recipe form, the release table with composites split where dilution would take them below the
  // cut-off, copies, CSV and the published-results export), fetched only when
  // "Show results" is pressed; the drill tab chunk gains the section and its lazy hook (~0.34 kB). App, the homepage
  // and /3d are unchanged (App +7 B and /3d page +0.05 kB of chunk-hash churn and the shared run finder).
  // 914.3 → 914.5 (measured 914.16): components averaged over the equivalent's own samples, the reload on import
  // and roll-back, and the cut-off tolerance (review fixes, all in the lazy results chunk).
  // 914.5 → 915.6 (Oct 2026, measured 915.31 configured / 848.21 plain on top of drill database 2C): 2D hole-ID
  // labels at their own collar (layoutAlgorithm 3, #307). The rules are in the lazy scorer (utils/calloutScorer.js,
  // ~+0.9 kB: ID labels measured in the callout font and sized to it, tried beside their collar, a leader when pushed
  // out, the ambiguity check, the crowded-first retry, and placed labels kept clear of intercept cards); the editor
  // chunk only passes the layout version and font and draws a pushed label's leader (~+0.07 kB).
  // 915.6 → 917.1 (Oct 2026, export options merged over drill database 2B and #307, measured 916.80): /3d's
  // transparent background, drop shadow toggle and Map use (+0.6 kB on the page, mapuse.js lazy; see threeDJsGzipKb)
  // and the 2D export options: the footer note always exported (its wrapping and the free-strip fallback in the lazy
  // renderScene chunk), Standalone's note in the legend, the fitted legend for new maps, the blank-basemap transparent
  // toggle (a lazy ExportBackground chunk) and the Map use and Fit controls (the lazy LegendEditor chunk).
  // 917.1 → 918.3 (Oct 2026, 2D bugs B1–B4, measured 917.98, +1.2 kB): the App code in maxJsChunkGzipKb above, the
  // lazy NameDialog chunk (0.65 kB: Save As and the legend's new heading, in place of window.prompt), and the
  // dashboard's Duplicate naming and opening the copy and the legend editor's dialog hook (~0.07 kB each).
  // 918.3 → 918.5 (measured 918.2): the tick bounds in maxJsChunkGzipKb above.
  // 918.5 → 933.5 (Oct 2026, 2D Studio style merged over B1–B4, measured 933.1, +14.9 kB): utils/studioCards.js (the Studio cards as primitives
  // and their canvas/SVG painters, a 6.5 kB chunk shared by the exporter and the stage), the lazy StudioCard (2.9 kB)
  // and StudioControls (1.9 kB) chunks, the renderer's Studio branches, legend/callout shells, label halo and font
  // weights (+1.5 kB in the lazy renderScene chunk), and App +1.47 kB as maxJsChunkGzipKb above.
  // 933.5 → 938.8 (Oct 2026, 3D figures in the account merged over Studio and round 5E, measured 938.48, +5.4 kB
  // over main's 933.1): all of it lazy. The dashboard's
  // 3D figures section (FiguresSection.jsx, 2.8 kB: tiles, search and sort, rename dialog, duplicate, move to a
  // property, delete) and its client (utils/figures.js, 1.7 kB: list, rename, soft delete, duplicate with the
  // files copied, the editable properties) load with the dashboard, never with the editor; the account page's 3D
  // count (+0.2 kB), the property page's "Start a map from a file" and "Use in map" (+0.2 kB), /3d's dashboard link
  // and ?property= first save (+0.1 kB in the lazy account client) and the editor hand-off in App (+0.16 kB).
  // 938.8 → 943.8 (Oct 2026, admin 3D usage merged over the account's 3D figures and the drill crew, measured 943.46,
  // +4.98 kB over main's 938.48): the admin "3D & sharing" tab (a lazy ThreeDTab chunk, ~3.1 kB), its metric help
  // and helpers in admin/metrics.js (~0.9 kB, read by the Overview too), the 3D block in the Users drawer, and /3d's
  // usage events (track.js, ~0.5 kB, lazy). The app's /api/track sender moved to utils/trackCore.js so /3d shares it
  // without supabase-js; as its own chunk it costs ~0.3 kB of chunk overhead in the homepage and editor routes (see
  // editorAuthJsGzipKb).
  // 943.8 → 945.0 (Oct 2026, production errors merged over admin 3D usage, measured 944.7, 943.5 on main): the stale-chunk
  // recovery (shared/chunkErrors.js, the retry, the update page and the unhandled-rejection path in the entry, +0.9 kB on
  // the homepage), the Leaflet renderer fixes (in vendor-leaflet) and /3d's error reporting (threeDJsGzipKb).
  // 945.0 → 946.4 (Oct 2026, marketing refresh merged over the production-error fixes, measured 946.0, +1.3 kB over main's
  // 944.7): the homepage's "New in Exploration Maps" section (3D figures, Studio, sharing, workspace) in its own lazy
  // LandingNew chunk (~1.2 kB with its alt texts and copy), so the homepage's initial JS and its budget are unchanged
  // (+0.1 kB measured for the section heading and the guarded lazy hand-off); the editor route is unchanged.
  // 946.4 → 969.9 (Oct 2026, 2D drill plan, measured 969.6, +23.6 kB over main's 946.0): all of it lazy but App's
  // +0.6 kB (maxJsChunkGzipKb above). The plan's layout and primitives (utils/drillPlan.js, 7.0 kB, loaded by the
  // stage and the exporter only for a map with a plan), its controls and file reader (DrillPlanControls with
  // utils/drillPlanData.js, 8.9 kB), the stage overlay (1.9 kB), its colours and legend rows (1.5 kB), the
  // exporter's hook (+0.5 kB in renderScene) and the polyline/rotation painters (+0.3 kB in studioCards and
  // StudioCard); drillDb (6.7 kB), desurvey (0.6 kB) and sectionGeometry (1.0 kB) are now chunks shared with the
  // drill panel and /3d's lazy sections and min-curvature rather than copies inside them (-7.3 kB there).
  // 969.9 → 971.5 (Oct 2026, drill plan review: Fit to plan, the panel's hidden list, section ends kept clear of the
  // panels, the larger pad tag, assay tables merged; measured 971.2): all in the lazy drillPlan and controls chunks.
  // 971.5 → 973.0 (Oct 2026, 3D round 5G merged over the 2D drill plan (5a7e0dbf), measured 972.7, 971.2 on main; on its
  // own branch 946.4 → 947.8, measured 947.5 over 946.0): the watermark band (src/export/watermarkBand.js,
  // ~1.5 kB: the Exploration Maps mark, wordmark, review status and "Prepared for" line under an export), shared so the
  // 2D exporter can use it later; /3d imports it only for an export that asks for the band, so it counts here, not in
  // the /3d page. Nothing else moves.
  // 973.0 → 990.8 (Oct 2026, import a company figure merged over the drill plan and round 5G, measured 990.5, +17.8 kB over
  // main's 972.7): all of it lazy. The dialog (FigureImport.jsx with utils/georef.js, utils/figureImport.js and
  // utils/figureMargins.js, 12.6 kB: the image kept as a JPEG, or WebP/PNG with alpha once its blank margins or a crop
  // are hidden; points and grid labels fitted as a similarity or affine with residuals in metres; the satellite map for
  // picking and previewing; colour samples; the credit; a re-fit reconciled with the layers traced before) and the
  // tracer's Web Worker (figureTrace.worker.js, 2.9 kB, fetched on the first Trace) load only when the dialog opens;
  // the turned-image overlay (figureOverlay.js, 0.7 kB) only for a map with a placed figure; the inspector's credit
  // row (0.7 kB) only for a layer made from one. App as maxJsChunkGzipKb above, MapCanvas +0.19 kB (the lazy overlay
  // hook), renderScene +0.17 kB (a figure drawn by its corners in PNG and SVG, its credit line) and
  // RasterPlacementModal +0.1 kB (the link to the points dialog).
  // 990.8 → 992.6 (Oct 2026, claim-search intent, measured 992.3, 990.6 on main): App as maxJsChunkGzipKb above, and
  // in the lazy registry chunk the Claim # box read as people use it (shared/claimNumbers.js: "#", pasted lists,
  // company names typed into the wrong tab), the found/missing summary for a list and the GESTIM/MLAS/MTO links.
  // 992.6 → 1008.7 (Oct 2026, 2D labels and geology styling merged over claim-search intent, measured 1008.4, +16.1 kB over
  // main's 992.3; on its own branch 990.8 → 1006.9, measured 1006.6 over 990.5): all of it lazy and
  // loaded only for a map that uses it. utils/geoStyle.js (9.1 kB: labels along lines and printed into units with the
  // largest-box fit, feathered and plume fills, glow, casing and the line types, the wash, legend swatches, collisions
  // and the canvas and SVG painters), utils/fxLayers.js (1.6 kB: the editor's three Leaflet canvases), the inspector
  // controls (GeoStyleControls 2.6 kB, WashControls 0.7 kB) and the legend swatch (FxSwatch 0.4 kB). App as
  // maxJsChunkGzipKb above, MapCanvas +0.31 kB (unseen paths for a styled layer, the lazy hook), renderScene +0.85 kB (the
  // styled layers, labels, wash and swatches in PNG and SVG, label overlap warnings) and preflight +0.17 kB (panels over
  // one another, label overlaps in the publication check).
  // 992.6 → 993.2 (Oct 2026, measured 992.9): dompurify 3.4.14 → 3.4.17 (jspdf's dependency) for the critical
  // advisories GHSA-p98j-92pf-mc4p and related; the fixed release is ~0.3 kB larger.
  // 993.2 → 1009.4 (measured 1009.1): 2D labels and geology styling (above, measured 1008.4) merged over the dompurify
  // update.
  // 1009.4 → 1018.1 (Oct 2026, 2D export package, measured 1017.8, 1009.2 on main): all lazy. PackageExport (3.3 kB:
  // the dashboard's package dialog, drawing each saved map off screen, the PDF and the ZIP), exportLayers (1.2 kB: the
  // designer layers ZIP), the band as SVG, its font wait and the draft mark across the figure (canvas, sampled ink or
  // cream, and the SVG pattern) in the shared watermarkBand chunk (+2.3 kB), ExportExtras (0.65 kB: the band and draft
  // mark toggles, "Prepared for" and the layers button), utils/svg split into its own 0.26 kB chunk (now
  // shared by three lazy exporters), renderScene's map / annotations layers (+0.1 kB), exportPNG/SVG/PDF's band hooks
  // and the PDF page helper and white backing (+0.42 kB), ReadOnlyMapStage's renderCanvas and nearby claims
  // (+0.17 kB) and the dashboard's button (+0.11 kB). App is unchanged (see maxJsChunkGzipKb above).
  // 1018.1 to 1040.4 (Oct 2026): 2D agent API and sectional help (~21 kB lazy), plus editor bridge and names; measured 1040.1 configured.
  // 1009.4 → 1021.8 (Oct 2026, import a company figure: lines and points, measured 1021.5, +12.3 kB over main's 1009.2):
  // all lazy, loaded only when the figure dialog opens and on the first Detect. The tracer's worker gains the line and
  // symbol detector (utils/figureMarks.js, +8.35 kB in figureTrace.worker: Lab colour mask, Zhang–Suen skeleton cut at
  // junctions, dash and dot chaining, dashes read along a line, the lettering and frame filters, shape by the outline's
  // harmonics); the FigureImport chunk gains the "Lines & points" step with its review (FigureMarks.jsx, the line and
  // point layers, the accepted finds on the preview map, tracing from the upload's own colours; +3.97 kB). App, the
  // editor's initial JS and the exporters are unchanged.
  // Combined Tower acceptance: export/API plus figure import; measured 1053.0 configured.
  // Combined Tower + Phase 2 release: fonts, XLSX, recipes, cursors and HTML tables;
  // measured 1073.4 configured. Feature costs/reasons are retained below.
  // Excel results export: lazy writer/table snapshot adds ~16 KiB; measured 1089.4 configured.
  // PNG/PDF results pages add ~2.9 KiB lazily; existing jsPDF/ZIP reused, startup unchanged.
  // GA4 (Oct 2026, measured 1073.9): public/gtag-init.js gains the GA4 config and its one-time-code filter
  // (+0.25 kB gzip; it is served to every page, so its explanation lives in tests/site-analytics-tags.test.js).
  // Combined Excel + page exports + GA4 budget; all changes retained when integrating main.
  // Source CRS selection and same-datum preview add ~2.2 KiB to the lazy
  // drill import UI. Proj4 is reused lazily; editor/startup limits unchanged.
  // Lab certificate links/retractions in the lazy Drill tab (+2.4 KiB); initial routes unchanged.
  // Lazy QA/QC mapper, import/register/history UI (+~9.5 KiB); initial routes unchanged.
  // Explicitly opened duplicate comparison: bounded historical loader, shared
  // statistics, SVG charts and accessible table (~8.4 KiB lazy); measured 1110.8.
  // No new dependency and no startup-route budget changes.
  // Explicitly opened CRM comparison: scoped historical definitions, supplied-SD
  // statistics, native SVG and raw evidence table (~7.0 KiB lazy); measured1117.8.
  // No added dependency; all startup-route budgets remain unchanged.
  // Native QA/QC chart PNG capture, scoped provenance and cancellation (~2.7 KiB
  // lazy); measured 1120.5 configured. No dependencies or initial-route changes.
  // Selected-comparison PDF adapter, measured layout, capture and guarded lazy
  // renderer (~6 KiB). Reuses jsPDF; startup-route limits remain unchanged.
  // Alteration interval mapping/text intensity and stale-preview/template guards
  // add ~0.8 KiB in the existing lazy drill tab; measured 1103.3 configured.
  // Phase 2 release (CRS, certificates, QA/QC, alteration combined): measured 1131.8.
  // P2-6 datum conversion (lazy converter + drill tab UI; grids are public/ files): measured 1135.7.
  // Datum conversion + structure import kind combined: measured 1136.4.
  // Lazy QA/QC blank comparison and CRM Shewhart rules (~7.5 KiB); measured 1139.4 configured.
  // P2-2 vendor import presets and assay quirks, lazy drill tab only: measured 1133.1.
  // With blanks (#365) and vendor presets (#366): measured 1140.6.
  // Datum conversion and structure import with all of the above: measured 1145.0.
  // Phase 5 disclosure checks and QP sign-off, lazy (Export step, publication check, figureSignoffs.js): measured 1150.6.
  // Optional sign-off failure/retry handling stays lazy; keep 0.3 KiB of additional
  // total-bundle allowance for it and the CI commit-stamp/chunk-hash variation.
  // Lazy release pack tab (staleness, approvals, package preset): measured 1151.8 configured; review fixes 1152.4.
  // Complete release source reads, captured-map export guards and fail-closed retries: measured 1153.4.
  // Optional assay-import certificate completion step: measured 1145.5; startup routes unchanged.
  // Structural GeoJSON-only storage precision preserves assay/text values; stamped build 1145.9 KiB.
  // Versioned numeric classification and excluded-value/rebuild controls add ~0.8 KiB; startup budgets unchanged.
  // Release packs plus main's certificate completion, stamped build: measured 1153.7; add 0.3 KiB for commit/chunk variation.
  // Combined release/certificate/disclosure/sign-off integration, final stamped build: measured 1159.2; retain 0.3 KiB headroom.
  // Numeric classification integrated with current main: stamped total measured 1159.6.
  // Combined storage/classification/current main: stamped total 1159.8; retain 0.4 KiB for commit/chunk variation.
  // Optional read-only Point-column inspector: new lazy panel/summary, measured
  // 1162.8 configured (+3.0 KiB). Initial route limits remain unchanged.
  // Company + workspace receipt integration (5dc1e071 stamped): configured total
  // rounds to1163.2 but exceeds that cap; retain0.3 KiB commit/chunk hash headroom.
  // Live web map (/embed/map): its page and the modules it shares with the editor split out of App; measured 1155.8 with main;
  // with its callouts and drill-plan overlay, 1156.5.
  // Live-map availability/retry and stale-response guards (89622a70 stamped): measured 1157.1 configured.
  // Live web map merged with main (Point inspector, numeric classification): measured 1174.8.
  // Saved-map CSV/GeoJSON downloads: lazy dialog/serializer, measured 1177.9 (+3.0 KiB).
  // Property & Neighbours recipe + free-stage preview tile refresh: measured
  // 1179.5 configured / 1110.6 plain; retain ~0.4 KiB stamp/hash headroom.
  // Compact claim key: explicit source/snapshot validation, lazy controls and
  // shared table/label composition. Stamped configured measurement 1185.4 KiB;
  // allow 0.5 KiB for commit/chunk stamps. No new dependencies.
  // Location & Access with released keys: measured 1186.1 configured / 1117.2 plain.
  // Total caps retain 0.5 KiB stamp headroom; shared route graph grows ~0.7 KiB.
  // Exploration/Drill integrated with Location + keys: measured 1118.3/1187.2 total,
  // editor 284.2/352.3, claims 297.0/365.2, embed 178.3/244.7 (plain/configured).
  // Totals retain 0.5 KiB stamp margin, shared routes 0.4 KiB. No dependency changes.
  // Technical Report integrated with released templates/keys: measured totals1120.4/1189.3,
  // editor285.7/353.8, claims298.4/366.7, embed179.2/245.6 KiB plain/configured.
  // Preserve 0.5 KiB total and 0.4 KiB route stamp margins; no dependency changes.
  // Property locator on released templates/keys: measured total1121.1/1190.0,
  // editor286.5/354.6, claims299.2/367.5 KiB plain/configured.
  // Retain 0.5 KiB total and 0.4 KiB route stamp margins; all other caps unchanged.
  // Local recovery downloads: lazy contextual controls and lossless raw-copy
  // checks; measured 1122.2 plain / 1191.0 configured. Retain 0.4 KiB total
  // stamp/hash margin only; initial-route/other caps and dependencies unchanged.
  // On-demand report content search: lazy reader/card with bounded private reads,
  // literal snippets and current-version guards; measured 1124.7/1193.6 KiB
  // plain/configured. Only total caps grow; initial routes and dependencies unchanged.
  // Report search integrated with released strict-geophysics and local recovery:
  // measured 1125.7/1194.7 KiB plain/configured, 0.4 KiB stamp margin.
  // Only totals change; all initial-route, 3D, CSS and dependency caps remain.
  // Property boundary integrated with released geophysics/recovery/report search:
  // measured 1130.1/1199.1 KiB plain/configured, retaining 0.5 KiB stamp margin.
  // Original geometry guards/cache and shared painters add ~4.4 KiB; all
  // current route, 3D, CSS, vendor and dependency caps remain unchanged.
  // Terminal audit remediation: transactional figure checkpoints, stale-operation
  // guards and the sequential 2D import queue. Measured 1131.3/1200.2 KiB
  // plain/configured; retain 0.4 KiB stamp margin. These app totals exclude the
  // separately capped standalone 3D graphs. Editor/claims share the same queue;
  // their increases are not additional copies. Dependencies are unchanged.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 1201.3.
  // Place-shaped claim searches + lookup card (#429), as totalJsGzipKb: measured 1205.3.
  // Signed-out map carried across the sign-in link (lazy utils/signupHandoff.js), the export cap
  // tolerance and the holder spelling notice (#430): measured 1206.7.
  // Handoff follow-ups: retryable claim, held-locally check, workspace guard: measured 1207.4.
  // SEO: same lazy claim-guide chunk: measured 1208.0.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 1209.0.
  // Optional "Map: ExplorationMaps" export/embed credit, as totalJsGzipKb: measured 1209.6.
  // /3d landing lazy chunks (landing-run.js + landing-scene.js, loaded only when the landing shows): CI measured 1210.3.
  // Simple editor runner (simple-run.js, 1.3 kB lazy): 1210.3 + 1.3.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 1213.8.
  // Editor map-type prompt and export-sizes line (lazy; first-layer effect in App): measured 1215.2.
  // Tenure Monitor deadline timeline, basemap switch and Pro benefits list, as totalJsGzipKb: measured 1218.2.
  // Registry search progress line, undo baseline and dompurify 3.5.1, as totalJsGzipKb: measured 1219.6 (Dec 2026).
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 1224.0 locally (Dec 2026).
  // Dec 2026, homepage "Example maps" drawer (lazy chunk): +1.4; CI measured 1226.4+.
  // Dec 2026, admin Sessions tab and sign-in link relay fallback, as totalJsGzipKb: +1.6.
  // Dec 2026, workspace "Download drill data (.xlsx)" (lazy drillExport chunk), as totalJsGzipKb: CI measured 1231.8.
  // Dec 2026, email capture on the lookup card, empty search and phone banner: measured 1235.0 in CI.
  // Dec 2026, the lazy /connect/qgis approval page and admin QGIS plugin tab, as totalJsGzipKb: measured 1239.1.
  // Dec 2026, one free SVG/PDF per account at the vector gate (gate in App, lazy FreeVectorOfferModal): +2.0.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, live-error fixes in App (unsaved map kept apart, handoff size check, cached serialization) and the Tenure Monitor dialogs: measured 1245.5 in CI.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 1246.7.
  // Dec 2026, audit batch 3 (saved local map kept once in browser storage, offline-aware cloud auth errors, truncation notice from the server flag): measured 1247.3.
  totalAuthJsGzipKb: 1248.0,

  // 1009.4 → 1026.3 (measured 1026.0): lazy XLSX reader (~13.8 KiB), sheet/header preview
  // (~1.1 KiB), import wiring and numeric-format handling. Shared fflate adds ~1.2 KiB
  // for async ZIP workers; it remains one copy with the existing draft compression.
  // 1009.4 → 1012.0 (P2-8, measured 1011.7): opt-in property recipe snapshots.
  // The shared loader (~1.0 kB) and staged 2D recipe picker (~1.3 kB added) are
  // lazy; 3D-only picker/update code is counted separately below. Initial
  // homepage, editor and claims route budgets stay unchanged.
  // 1012.0 → 1012.9 (P2-7 HTML table, measured 1012.6): escaped standalone
  // table, provenance/notes and rich clipboard support in the lazy ResultsPanel.
  // No initial-route or 3D budget change; no additional dependency.
  // 805 → 808: placed and callout logos, SVG font embedding (Sept 2026).
  // 808 → 809: shared-map viewer opens at the saved view on the fixed stage.
  // 809 → 810: the lazy /oauth/consent page for MCP account sign-in.
  // 810 → 812: Download PNG on shared maps (the MCP png_download_url).
  // 812 → 813: patterned legend swatches (shared/fillPattern.js) and the property data library client.
  // 813 → 819 (measured 817.8): callout leader routing and "Add Published Results", as totalAuthJsGzipKb above.
  // 819 → 826 (measured 824.8): the publication check, as totalAuthJsGzipKb above.
  // 826 → 825.5 (Oct 2026, after the /3d trim below; measured 825.2): lowered to what ships, plus 0.3.
  // 825.5 → 828.5 (measured 828.2): the figure style and brand kit style apply, as totalAuthJsGzipKb above.
  // 828.5 → 828.8 (measured 828.5 in CI): the stale-chunk reload guard and lazyGuarded wrapper in the main entry
  // (~0.3 kB); chunk-hash churn alone moves this total by about ±20 B, so 828.5 left no room.
  // 828.8 → 838.0 (Oct 2026, measured 837.65 after merging round 5C, plus 0.3): the drill database tab, as totalAuthJsGzipKb above (lazy chunk
  // ~8.8 kB in this build, workspace chunk +0.3 kB); nothing in App or on the homepage.
  // 838.0 → 838.7 (Oct 2026, measured 838.32): the drill CSV reader's structure checks, as totalAuthJsGzipKb above.
  // 838.7 → 847.2 (Oct 2026, measured 846.93): the drill results section, as totalAuthJsGzipKb above.
  // 847.2 → 847.4 (measured 847.05): the results review fixes, as totalAuthJsGzipKb above.
  // 847.4 → 848.5 (measured 848.21): hole-ID labels at their collar, as totalAuthJsGzipKb above.
  // 848.5 → 850.0 (measured 849.70): the export options, as totalAuthJsGzipKb above.
  // 850.0 → 851.1 (measured 850.8): 2D bugs B1–B4, as totalAuthJsGzipKb above.
  // 851.1 → 851.4 (measured 851.1): the tick bounds, as maxJsChunkGzipKb above.
  // 851.4 → 866.3 (measured 865.9): the 2D Studio style, as totalAuthJsGzipKb above.
  // 866.3 → 871.5 (measured 871.22): 3D figures in the account, as totalAuthJsGzipKb above.
  // 871.5 → 876.5 (measured 876.14, +4.92 kB over main's 871.22): the admin 3D usage tab, as totalAuthJsGzipKb above.
  // 876.5 → 877.8 (Oct 2026, production errors, measured 877.5, 876.1 on main): as totalAuthJsGzipKb above.
  // 877.8 → 879.1 (measured 878.8, 877.5 on main): the homepage's lazy LandingNew chunk, as totalAuthJsGzipKb above.
  // 879.1 → 901.7 (measured 901.4, 878.8 on main): the 2D drill plan, as totalAuthJsGzipKb above.
  // 901.7 → 903.4 (measured 903.1): the drill plan review fixes, as totalAuthJsGzipKb above.
  // 903.4 → 904.8 (measured 904.5, 903.1 on main; on its own branch 879.1 → 880.6): the shared watermark band, as
  // totalAuthJsGzipKb above.
  // 904.8 → 922.6 (measured 922.3, 904.5 on main): import a company figure, as totalAuthJsGzipKb above.
  // 922.6 → 924.4 (measured 924.1, 922.3 on main): claim-search intent, as totalAuthJsGzipKb above.
  // 924.4 → 940.3 (measured 940.0, 924.1 on main; on its own branch 922.6 → 938.5, measured 938.2 over 922.3): 2D labels
  // and geology styling, as totalAuthJsGzipKb above.
  // 924.4 → 924.9 (measured 924.6): dompurify 3.4.17 security update, as totalAuthJsGzipKb above.
  // 924.9 → 940.9 (measured 940.6): 2D labels and geology styling (above, measured 940.0) merged over the dompurify
  // update.
  // 940.9 → 949.7 (measured 949.4, 940.8 on main): 2D export package, as totalAuthJsGzipKb above.
  // 949.7 to 971.8 (Oct 2026): 2D agent API/help and accessible controls, as configured above; measured 971.5 plain.
  // 940.9 → 953.4 (Oct 2026, measured 953.1, +12.3 kB over main's 940.8): import a company figure, lines and points, as
  // totalAuthJsGzipKb above.
  // Combined Tower acceptance: same lazy features together; measured 984.6 plain.
  // Same combined release, measured 1006.3 plain; mostly lazy feature chunks.
  // Same lazy Excel results writer; measured 1022.2 plain.
  // Same paginated table export (~2.9 KiB lazy); editor/homepage/3D startup budgets unchanged.
  // GA4 (measured 1006.6): as totalAuthJsGzipKb above.
  // Combined Excel + page exports + GA4, as configured above.
  // Source coordinate review: matching lazy-only increase.
  // Same lazy certificate controls; measured 1027.9 KiB.
  // Same lazy QA/QC controls; measured 1035.0 KiB plain.
  // Same lazy duplicate comparison; measured 1043.4 KiB plain.
  // Same lazy CRM comparison; measured1050.5 KiB plain.
  // Same lazy QA/QC PNG feature; measured 1053.3 plain.
  // Same selected-comparison PDF feature; measured ~1059.3 before final polish.
  // Same lazy alteration import/lifetime correction; measured 1035.9 plain.
  // Phase 2 release combined: measured 1064.6 plain.
  // P2-6 datum conversion, as totalAuthJsGzipKb above: measured 1068.5 plain.
  // Datum conversion + structure import kind combined: measured 1069.1 plain.
  // Same lazy blank comparison and CRM rules; measured 1072.1 plain.
  // P2-2 vendor import presets, as totalAuthJsGzipKb above: measured 1065.8.
  // With blanks, presets, datum and structure: measured 1077.7.
  // Phase 5 disclosure checks and QP sign-off, as totalAuthJsGzipKb above: measured 1083.1.
  // Sign-off recovery: CI's stamped plain build rounds to 1083.4 KiB but exceeds
  // that exact threshold. Add 0.3 KiB here as for the configured total above.
  // Lazy release pack tab (staleness, approvals, package preset): measured 1083.9; review fixes 1084.3.
  // Same lazy release source verification; measured 1084.9 plain. Startup limits unchanged.
  // Same optional certificate completion step: measured 1078.2 plain.
  // Same storage fix: stamped plain build 1078.6 KiB, with 0.3 KiB hash headroom.
  // Same numeric classification policy and lazy UI add ~0.8 KiB.
  // Same stamped integration: measured 1085.2 plain (fractionally over that limit); keep 0.3 KiB allowance.
  // Same combined integration: measured 1090.7 plain; retain 0.3 KiB headroom.
  // Same numeric integration: stamped plain total measured 1091.3.
  // Same combined integration: stamped plain total 1091.6; retain 0.3 KiB headroom.
  // Same lazy Point-column inspector: measured 1094.4 plain (+2.8 KiB).
  // Live web map, as totalAuthJsGzipKb above: measured 1088.3 plain with main; 1089.1 with the embed's callouts and drill plan.
  // Same guarded dialog/RPC path: measured 1089.5 plain; retain 0.4 KiB commit/chunk headroom.
  // Live web map merged with main (Point inspector, numeric classification): measured 1106.1.
  // Saved-map data downloads, as above: measured 1109.1; route caps unchanged.
  // Same opt-in key graph: stamped plain 1116.5 KiB, +0.5 KiB stamp allowance.
  // Same lazy local-recovery copy controls: measured 1122.2 plain; 0.4 KiB
  // total stamp margin. No startup, other budget or dependency allowance change.
  // Same combined property-boundary integration: measured 1130.1 KiB plain;
  // preserve the existing 0.5 KiB stamp margin and all non-total allowances.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 1132.0.
  // Place-shaped claim searches + lookup card for article visitors (#429): measured 1136.0.
  // Sign-in map handoff (lazy helper), export cap tolerance, spelling notice (#430): measured 1136.6.
  // SEO: homepage claim-guide links as their own lazy chunk (LandingClaimGuides): measured 1137.6.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 1138.5.
  // Optional "Map: ExplorationMaps" export/embed credit (export/creditLink.js and its toggles): measured 1139.2.
  // Dec 2026, /3d landing lazy chunks: measured 1139.8.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 1143.3.
  // Editor map-type prompt and export-sizes line (both lazy; the first-layer effect lives in App): measured 1144.6.
  // Tenure Monitor deadline timeline, basemap switch and Pro benefits list (lazy tenure chunk): measured 1147.7.
  // Dec 2026, registry search progress line (RegistrySearch) and dompurify 3.4.17 -> 3.5.1 for a high-severity advisory: measured 1149.0.
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 1153.5 locally, 1154.3 in CI (Dec 2026).
  // Dec 2026, homepage "Example maps" drawer (lazy LandingExamples chunk, 1.4 kB gzip; homepage initial JS unchanged): +1.4.
  // Dec 2026, admin Sessions tab (lazy admin chunk) and the sign-in link relay fallback: measured 1156.4 locally; CI runs ~0.6 higher.
  // Dec 2026, workspace "Download drill data (.xlsx)" (lazy drillExport chunk, loaded on click): measured 1159.9 locally; CI runs ~0.6 higher.
  // Dec 2026, email capture on the lookup card, empty search and phone banner (EmailMapLink, ClaimRequestForm open by default): measured 1164.0 in CI.
  // Dec 2026, the lazy /connect/qgis sign-in approval page and the admin QGIS plugin tab: measured 1167.2.
  // Dec 2026, one free SVG/PDF per account at the vector gate (gate in App, lazy FreeVectorOfferModal): measured 1170.1 locally; CI runs ~0.6 higher.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, live-error fixes in App (keep an unsaved map apart on a search link, size checks on the sign-in
  // map handoff, cached project serialization for pans) and the Tenure Monitor dialogs, with main's Quebec GESTIM
  // notice: measured 1174.1.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 1175.3.
  totalJsGzipKb: 1175.8,
  // Web 3D export: encoder worker + lazy export chunks, measured 272 kB gzip (Dec 2026).
  web3dExportJsGzipKb: 285,
  // World map series pages: Leaflet (~42 kB) + topojson-client + the page's map script, all lazy.
  worldMapPageJsGzipKb: 60,

  // 940.9 → 957.8 (measured 957.5): Excel import, as totalAuthJsGzipKb above.
  // 940.9 → 944.8 (P2-8, measured 944.6): the same lazy property recipe path
  // in the unconfigured build. Its initial route budgets also stay unchanged.
  // 944.8 → 945.9 (P2-7 HTML table, measured 945.6): same lazy results export.
  // Standalone pages (/3d, /teams) are separate Vite entries that never share
  // the app's chunks, so they are budgeted on their own instead of in the
  // totals above. /3d carries three.js (~109 kB gzip) and its editor.
  // 140 → 160: pro figures (intercept bars, real terrain and satellite drape,
  // solid block, text and wall labels, designer layers, design-desk form) plus
  // account save; proj4 and fflate stay lazy.
  // 160 → 164 (Oct 2026): the grade shell's controls and composites (its estimate and marching cubes
  // run in the lazy worker below), the metal-equivalent builder, the display cut-off and the data
  // checks panel add ~9.6 kB to the page; they are needed as soon as data loads, so stay eager.
  // 164 → 168 (Oct 2026): geology on the block faces, geophysics curtains and hole tags. Their logic is
  // in lazy chunks (geology.js, geophys.js, tags.js, budgeted below); the page keeps the file-role
  // detection for lithology logs and Geosoft XYZ (roles.js, needed the moment a file is added), the
  // hook points, the settings defaults saved with a figure, and the EM3D methods (~4.6 kB).
  // 168 → 169 (Oct 2026, round 4): the click-versus-drag gate and Lock view, the one layout pass, legend
  // cards that dock and drag, the imagery tone, the shell seen through the terrain, and the history hooks
  // (Ctrl/Cmd+Z needs them from the first change). The API notes, the design desk and the logo colour
  // picker moved out of the page to pay for most of it; what remains is under 0.1 kB over.
  // 169 → 170 (Oct 2026): figure design versions (design-version.js: earlier figures keep their look) and
  // gap-aware intercepts (intercepts.js) with the warning on earlier figures, ~0.9 kB. Both run as a figure
  // opens and on every restyle, so they stay in the page.
  // 170 → 172 (Oct 2026, round 5A): the sun's soft terrain shadows (traced into the terrain image), the darker
  // hollows and the light/dark presentation palette are on from the first frame, as are the orthographic
  // projection's hooks and the section markers kept off labels; three.js gains the matcap, edge and fog
  // classes they use (0.6 kB, in the shared vendor chunk). The shells' drawing and checks, the orthographic
  // framing, the haze and the scene checks went to look.js, the leaders and pills to leaders.js, and the
  // metal-equivalent form and the data checks list to panels.js (1.1 kB), to keep the rest out of the page.
  // 172 → 174 (Oct 2026): holes chosen for the section (section-geometry.js: the fitted line, projection
  // and cutting traces at the slab edges) and the cleaner section drawing (IDs in a row on leaders, callouts
  // level with their holes), ~2.1 kB. The section is drawn and exported synchronously, so it stays in the
  // page; the panel list, collar clicks and EM3D.setSection are lazy (section.js, below).
  // 174 → 174.1 (Oct 2026, with published results, measured 174.0): the callout-source hooks that must run as
  // a figure draws (computeCallouts by mode, callouts keyed per result, ribbons sized to the callouts); their
  // logic, the callout editor and groupCallouts are already lazy.
  // 174.1 → 168.5 (Oct 2026, trim; measured 168.2 in both builds): code that never runs as a figure is first
  // drawn left the page, with no change to the figure, its exports or the API. Real terrain (the coordinate
  // systems, proj4 and the DEM and imagery mosaics) is in terrain.js; the designer layers ZIP in desk.js; ZIP
  // reading in unzip.js; the file list, the Layout step's controls, the figure sizes and the label lists in
  // panels.js (fetched with the first data, like the checks); the account API notes in the page's HTML.
  // Collars in latitude/longitude, the credits and everything drawn or exported synchronously stay here.
  // 168.5 kept (Oct 2026, figure style, measured 168.34, configured 168.36): the typography hook fits — the brand style
  // saved with a figure, the wait for its fonts as a figure settles, EM3D.setFigureStyle and the lazy chunk's
  // entry. The adapter and the font loading are lazy (typography.js, below).
  // 168.5 → 169.3 (Oct 2026, round 5B, measured 168.98, configured 169.0): the hooks for map overlays and shapes
  // (~0.64 kB): GeoJSON and KML files taken as overlays when added (and kept beside the sample), the overlay areas
  // painted with the terrain, the draw and section hooks, the legend rows, the saved settings, getState and the six
  // EM3D methods. Their parsing, placing, drawing and panels are lazy (overlays.js, shapes.js, below).
  // 169.3 → 169.7 (Oct 2026, round 5C, measured 169.33, configured 169.36): the hooks for named sections and fences
  // (~0.36 kB): the saved settings (sections, secActive), the section ends lettered B, B′ on the figure and the
  // section, a named section's heading, exportPNG({ section }) (drawn synchronously, so the section is swapped in
  // here), the fence lines painted with the terrain, getState and the four EM3D methods. The tabs, the API, the
  // fences and their letters are lazy (sections.js, below).
  // 169.7 → 170.1 (Oct 2026, drill database 2A on top of round 5C, measured 169.73, configured 169.75): no new code on the page. The
  // column matcher (ALIASES, matchCols, roleOf) moved from studio.js into roles.js so the property drill importer
  // detects columns exactly as /3d does; roles.js is now a chunk the page shares with the app's lazy drill tab,
  // and a separate chunk compresses ~0.4 kB worse than the same code inside the page.
  // 169.7 → 170.1 (Oct 2026, round 5D, measured 169.95, configured 169.98; +0.60 kB over main): the hooks for plan
  // views (the grid setting, the plan.js calls for its grid, bars, IDs and "Plan view", the tubes hidden), section IDs
  // by pad and by grade (section.js), long legend names wrapped, claims outlined in the plan inset, and the version
  // check (version-check.js: an open page offers a newly deployed version; a stale chunk with work on screen says so
  // instead of reloading). The Display checkboxes and terrain selects now use the generic data-ext binding (-0.16 kB).
  // 170.1 → 170.6 (Oct 2026, round 5D merged over drill database 2A, measured 170.33, configured 170.36): the two
  // entries above add up; neither adds the other's code.
  // 170.6 → 170.9 (Oct 2026, drill database 2B, measured 170.56, configured 170.57): the drillSource hooks and the
  // hole-path switch (+0.18 kB); 170.6 left ~30 B, inside chunk-hash churn.
  // 170.9 → 170.95 (Oct 2026, published figure versions 5A merged over 2B, measured 170.62, configured 170.63, + ~0.3):
  // the four EM3D.account version names and the gap note skipped over a published version (+0.03 kB); the rest is lazy.
  // 170.95 → 171.6 (Oct 2026, export options, measured 171.21, configured 171.24, merged over figure versions 5A): a transparent background for exportPNG and the
  // layers ZIP (no scene colour, section paper or footer band; drawn synchronously, so in the page), the drop shadow
  // setting and its export override, the Export step's Background select, exports that wait for the layers they
  // need (pending setMapUse and module loads), and the hooks for Map use (the footer's notes and credits moved out,
  // the details atop the legend card, EM3D.setMapUse, the saved settings). The standalone block is lazy (mapuse.js).
  // 171.6 → 171.7 (Oct 2026, claim map inset merged over export options, measured 171.40, configured 171.42, + ~0.3):
  // the hooks for Find claims (the lazy import, EM3D.findClaims and the panel button), insetStyle "claims" and the
  // claims' registry credit in the footer (+0.12 kB); the rest is lazy (claims.js, tags.js).
  // 171.7 → 172.2 (Oct 2026, round 5E block section merged over the claim map inset, measured 171.92, configured 171.94, + ~0.3; +0.52 kB over the inset's 171.40): the block section's
  // hooks (+0.48 kB on its own branch): the holes shown (holeOn on the traces, tubes, collars, callouts, pending tags and
  // section), the block.js entry in drawOverlay (its traces; the logo, title block, legend cards, scale bar, elevation
  // ticks, compass and footer it takes over on a bare block section), no section letters or line on a block section, the
  // "heading" wall label handed to block.js, the bar palette's legend rows, the settings and the three EM3D methods. A
  // standalone map on a block section keeps its details in a card of their own when the legend is on the side face.
  // 172.2 → 172.8 (Oct 2026, admin 3D usage merged over round 5E and the drill crew, measured 172.44, configured 172.45, +0.33 kB over
  // main): the usage hooks (the lazy import of track.js, three_d_opened a moment after start, data added per kind in
  // addUserFiles and real terrain, exports counted in exportPNG and exportLayers). The sender itself is lazy
  // (track.js, below); the page view comes from /acquisition.js in public/, outside these budgets.
  // 172.8 → 173.3 (Oct 2026, production errors merged over admin 3D usage, measured 173.0, configured 173.0, 172.4 on
  // main): uncaught errors and rejections reported to error_events like the 2D app's, and stale chunks recovered from a
  // bare import() too (studio.js plus its copy of shared/chunkErrors.js).
  // 173.3 → 173.6 (Oct 2026, round 5F merged over main bebbd02b, measured 173.2, configured 173.3, +0.2 kB over main's 173.0, + 0.3): the
  // hooks only: the section view repainted by every geology setter (B5), the callouts left off a drawing and why
  // (getState().layout, kept out of the unsaved-work signature, B6), a callout's domain heading in setCallout, the unit wall label's hook in
  // placeWallLabel and its name from the legend, and setMapUse waiting for the block to be framed again. The rest is lazy.
  // 173.6 → 174.6 (Oct 2026, 3D round 5G merged over round 5F and the 2D drill plan (5a7e0dbf), measured 174.2, configured
  // 174.3, 173.2 and 173.3 on 940ea04e, + 0.3; on its own branch 173.3 → 174.3, measured 173.9 over 173.0): the hooks for the
  // round's opt-in features, all of whose work is lazy: the export's pixel size (width or scale, checked against the
  // browser's graphics limit) and the watermark band's lazy import for exportPNG, exportLayers and the Export step's
  // controls; setLogo's removeBackground and the Brand step's offer (logo-bg.js); setFaceImage's fit and fitFaceImage;
  // the block's side title in place of the title block, and its heading label hidden under it (~0.9 kB in all).
  // 174.6 -> 174.9: the anonymous unsaved-figure indicator and unload guard must run before
  // account features load. Configured build measures 174.7 kB; Supabase remains lazy.
  // Tour launch button and snapshot hook: measured 175.0; viewer remains lazy.
  // Layout disclosures: shell enablement sync and warning-driven expansion of
  // its callout/parent groups. Configured measured175.319KiB (+~50B of logic);
  // native HTML/CSS handles the groups, preserving a narrowly bounded startup.
  // Terrain palette chooser: existing terrain styles with synchronized button
  // state. Final stamped page measures175.4KiB; allow <0.2KiB for this UI,
  // retaining the lazy renderer/exports and existing dependency versions.
  // Loaded-project editing: revision/camera-driven preview and a trace-only
  // visibility refresh replace continuous idle painting/full scene rebuilds.
  // Measured175.6KiB; bound this scheduling logic to another0.2KiB.
  // Explicit Fit model / Pick focus controls and bounded geometry ray picking.
  // Current measured entry176.1KiB; keep a narrow0.2KiB stamp allowance.
  // Lazy brand-kit action and async style context guards: measured176.4KiB.
  // Kit/account reads remain lazy; bound the entry to another0.3KiB.
  // Strict new geophysics imports: measured 176.9 KiB plain/configured entry
  // after keeping row scans/diagnostic wording lazy. Eager policy/metadata
  // guards preserve legacy restore and safe save/share/version roundtrips.
  // Small stamp margin only; no dependencies or other route/total caps change.
  // Local project backup: immutable restore boot + lazy menu entry/account guards.
  // Both frozen graphs measure177.9KiB; allow0.3KiB for stamps. Codec/UI stay lazy.
  // Native checkpoint/rollback, async-source invalidation and unchanged-buffer
  // caches: measured180.7KiB. Loader coordination itself remains first-use lazy.
  // Simpler editor steps 4-6 (Dec 2026): click a callout on the preview to reword it in place (editCalloutAt and
  // its guards in studio.js) and getState().layout.calloutBoxes; measured 181.6.
  // Dec 2026: Show menu to hide legends, labels and callouts while viewing (studio.js) + landing idle pause: measured 182.3.
  // Dec 2026: callout card "tab" grammar shared with the legend, leader ends kept apart and off the block rim,
  // side title size (studio.js, block.js): measured 182.9.
  // Dec 2026: WebGL check at the top of studio.js and its plain message (webgl-guard.js): measured 183.5.
  // Dec 2026, crypto.randomUUID fallback so Save and Share work on Safari before 15.4: measured 183.7.
  threeDJsGzipKb: 183.9,
  // /3d's own modules fetched on first use (the geology, geophysics and tag layers, the account
  // client). They never load with the page or the app, so they sit outside the page and app totals.
  // 32 → 34 (Oct 2026, round 4): per-hole tags, grouped pending tags, callouts beside or bracketed on their
  // hole, the lithology legend file, and the design desk moved out of the page into desk.js (1.8 kB) to
  // keep the page inside its budget.
  // 34 → 36 (Oct 2026): company workspaces (#282) add the property picker to the account client.
  // 36 → 39 (Oct 2026, round 4 group C): undo/redo and the History panel (history.js, 1.9 kB), key-hole
  // emphasis and highlighted holes (tags.js), and the logo colour picker moved out of the page
  // (logo-colours.js) to keep the page inside its budget; the save-conflict check in the account client.
  // 39 → 40: the configured (Supabase) build of the account client is ~0.3 kB larger than the plain one.
  // 40 → 47 (Oct 2026): share links (share.js: the Share dialog, EM3D.share and the read-only viewer for
  // /3d/share/<id> and /3d/embed/<id>, ~6.5 kB). Loaded on the first click on Share, or at once on a shared
  // figure; the page itself only gains the hook in account.js.
  // 47 → 48 (Oct 2026): the property data library picker and newer-data notice (library.js, ~1.4 kB),
  // fetched by account-core.js only for a figure in a company property. Counted here now that the
  // walk follows lazy imports of lazy modules; before, it would have landed in the app's totals.
  // 48 → 57 (Oct 2026, round 5A): look.js (solid outlined and nested grade shells, their checks, the
  // orthographic framing, haze, the scene checks; ~3.6 kB); leaders.js (arrows routed around cards, labels
  // moved where theirs would detour, and the pill placement moved out of the page's layout.js; ~1.9 kB, now
  // counted here as a chunk shared by lazy modules); contact lines, cleaned faces and unit names placed clear
  // of the holes in geology.js (~1.8 kB); and the metal-equivalent form and the data checks list moved out of
  // the page (panels.js, 1.1 kB).
  // 57 → 64 (measured 62.9, configured 63.1): round 5A's chunks above with published results
  // (published-results.js, ~3.9 kB: release-table records, checks and the callouts drawn from them) and the
  // callout editor moved out of the page (callout-editor.js, ~2 kB, fetched when the Layout step first shows).
  // 64 → 67 (Oct 2026, measured 65.8, configured 66.0): section.js, the "Chosen holes" list, collar clicks
  // and EM3D.setSection (~2.5 kB), fetched when a figure first chooses holes for its section.
  // 67 → 73.3 (Oct 2026, measured 72.7, configured 73.0): the page trim above moved ~5.8 kB here (terrain.js
  // 3.2, panels.js +2.6, desk.js +0.6, unzip.js 0.5; split chunks compress a little less well together).
  // 73.3 → 74.4 (Oct 2026, measured 73.9, configured 74.15): typography.js (~1.2 kB), the brand fonts and
  // EM3D.setFigureStyle, fetched only for a figure with a brand style.
  // 74.4 → 89.7 (Oct 2026, round 5B, measured 89.2, configured 89.4): map overlays (overlays.js, ~7.8 kB: GeoJSON,
  // KML and CSV points read, placed with the figure's coordinate system, areas painted on the terrain, lines and
  // points draped and hidden behind ridges, legend rows and the Layout list), shapes (shapes.js, ~4.9 kB: ellipses,
  // dimension lines and arrows on the figure and section, and their list), the draping maths both share
  // (drape.js, 0.9 kB) and zipped shapefiles read in unzip.js (shp.js, +1.1 kB). Fetched only for a figure with
  // an overlay or a shape, or a ZIP.
  // 89.7 → 94.4 (Oct 2026, round 5C, measured 93.9, configured 94.1): named sections and fences (sections.js with
  // shared/sectionGeometry.js, ~4.6 kB: addSection / updateSection / removeSection / setActiveSection, the section
  // tabs, the old single section kept as A–A′, each section swapped in for its export, and the fences built as
  // painted slabs with their letters). Fetched only for a figure with named sections.
  // 94.4 → 100.45 (Oct 2026, F3 part 2, measured 99.92, configured 100.15): editable annotations for the layers ZIP
  // (annotations-svg.js with drawlist.js, one ~5.7 kB chunk: the Canvas draw-command recorder, the SVG writer with
  // live text, and the font embedding), plus ~0.4 kB in desk.js. Fetched only when "Include editable annotations
  // (SVG)" is ticked or EM3D.exportLayers({ svg: true }) is called. The page gains only the recorder's hand-off in
  // figureCanvas and the checkbox (+0.015 kB, inside its budget).
  // 100.45 → 104.5 (Oct 2026, round 5D, measured 103.94, configured 104.18, + 0.3): plan.js (~2.8 kB: the plan view's
  // interval bars, each on its own stretch of a surveyed trace, grid with its eastings and northings, and hole IDs
  // placed on short leaders; fetched for figures of
  // design version 5 or with the grid on), section.js +0.55 (pad-merged and staggered section IDs, grade-ranked holes),
  // overlays.js +0.3 (claims outlined in the inset), shapes.js +0.2 (views: both, 3D or section), the callout editor's
  // second published line with its own depths and stale-wording note (+0.2) and the location inset's outline hook in tags.js.
  // 104.5 → 109.0 (Oct 2026, drill database 2B on top of round 5D, measured 108.5, configured 108.7): figures that take their holes
  // from a property's drill database (property-data.js, ~3.7 kB: the property picker, the current rows read 1,000 at a
  // time and written as the files an upload would be, the snapshot the figure records, the newer-imports notice and
  // Update) and minimum-curvature paths for their surveyed holes (min-curvature.js with shared/desurvey.js, 0.64 kB);
  // account-core.js gains the button, the hook and the check on open (+0.15 kB). Fetched only on "From property drill
  // database" or for a figure that used it. The page gains the hooks (drillSource, the path switch; +0.18 kB, inside
  // its budget); App and the totals are unchanged.
  // 109.0 → 109.3 (review fixes, measured 108.79, configured 109.02): the newer-data notice is cleared when another figure
  // opens and Update checks it still belongs to the figure on screen; collars in more than one coordinate system are
  // refused with their counts (~0.2 kB in property-data.js, account-core.js +0.02).
  // 109.3 → 114.6 (Oct 2026, published figure versions 5A merged over drill database 2B, measured 114.04, configured
  // 114.27, + 0.3; +5.25 kB over 2B's 109.02): versions.js (~4.7 kB: Publish version with its label and release date, the
  // Versions list, a version opened read-only with its banner, Download PNG, "Start a new figure from this version" and
  // "Back to the current figure" (left out when the live figure is gone or out of reach), the plain-words refusals),
  // fetched only from "Versions…" in My 3D maps, the EM3D.account version methods or a ?version= link that reads the
  // version on its own; and its hooks in account-core.js (~0.55 kB: saveProject refusing while a version is open, the
  // change notices ignored, the lazy loader, the menu button, the ?version= boot, and opening a version clearing 2B's
  // drill notice and pending Update, with no drill check while it is shown). Neither adds the other's code.
  // 114.6 → 115.7 (Oct 2026, export options, measured 115.19, configured 115.42, merged over figure versions 5A): mapuse.js (~1 kB: a standalone map's details, sources
  // and notes as the top section of the legend card), fetched only for a standalone figure; desk.js passes the
  // background to every layer.
  // 115.7 → 121.7 (Oct 2026, claim map inset merged over export options, measured 121.13, configured 121.36, + 0.3;
  // +5.9 kB over export options' 115.42, as on its own branch where it took 104.5 → 110.5): claims.js (~4.45 kB with
  // shared/claimSearch.js: "Find claims" by holder, numbers or name and "Claims around the model" through the 2D
  // app's /api/claims and /api/bc-claims, added as area overlays with role "claims" and the registry's credit;
  // fetched only on the first click on Find claims or EM3D.findClaims), tags.js +1.4 (insetStyle "claims": the claim
  // map fitted to the block and the project's claims, tenure labels where they fit, the north arrow and scale bar
  // shared with the location inset) and overlays.js +0.15 (role, group and credit; the footer credit). The page
  // gains only the hooks (+0.12 kB, inside its budget).
  // 121.7 → 133.7 (Oct 2026, round 5E block section merged over the claim map inset, measured 133.22, configured 133.44, + ~0.3;
  // +12.1 kB over the inset's 121.13, as on its own branch): block.js (~7.6 kB: the preset, holes shown, the furniture drawn in the side face's perspective, the
  // heading, the bare page and the hole picker), softer geology faces and names in capitals on the front face
  // (geology.js +1.6), grade spikes or bars in the face's plane with the orange palette and plain brackets and IDs
  // (tags.js +1.6), the thin arrow with text (shapes.js +0.35), and the plan view's sync keeping the tubes hidden. Fetched
  // only for a figure with holes hidden, a block look or a heading on the block, or on "Block section".
  // 133.7 → 139.7 (Oct 2026, drill crew merged over round 5E, measured 139.18, configured 139.39, + 0.3; +5.96 kB over
  // 5E's 133.22): crew.js (~5.9 kB: a cartoon drill rig and crew of rounded boxes, capsules, balls and domes generated
  // in the module, so three.js gains no classes; an ink outline and contact shadows; a cleared gravel pad ramping to
  // the ground at the collar; "auto" choosing the collar with room on screen; collar rings under the pad giving way;
  // the idle motion and EM3D.setCrew), fetched only for a figure that turns the crew on. The page gains the hooks
  // (+0.18 kB, inside its budget); the totals are unchanged.
  // 139.7 → 143.8 (Oct 2026, drill crew life, measured 143.22, configured 143.44, + 0.3; +3.95 kB over main's 139.27):
  // crew-life.js (~3.4 kB: the crew's routines on the pad with walking legs and arms, the rod and mug, speech bubbles
  // as page elements over the figure, the line pools and noticing a viewer who points or taps), loaded by crew.js only
  // when the crew is on with life or chatter; crew.js +0.5 kB (putting every part back before an export, chatter and
  // life settings, each one's place for the bubbles). The page and the totals are unchanged.
  // 143.8 → 144.8 (Oct 2026, admin 3D usage merged over drill crew life, measured 144.21, configured 144.42, + 0.3; +0.84 kB
  // over main): track.js (the 3D events' allowlist, the stored token, once per tab, nothing but views and copies on a
  // shared figure) with the app's shared /api/track sender (utils/trackCore.js and utils/session.js), fetched a moment
  // after the editor opens, and the calls in account-core.js, share.js and versions.js (Google tag calls kept).
  // 144.8 → 150.2 (Oct 2026, round 5F merged over main bebbd02b, measured 149.7, configured 149.9, with the review fixes; +5.5 kB over main's 144.2, + 0.3): block.js
  // +3.7 kB (wall labels by unit: the band search and its placement; the see-through terrain that keeps its colours,
  // a stencil and a second pass for what lies under it; the fade at the bottom; the standalone framing; the Layout
  // controls), tags.js +1.5 kB (the bracket callout with its heading, chip, leader and alternate sides; brackets kept
  // out of group cards; bracket text kept inside the frame), geology.js +0.15 kB (a face's class grid for block.js;
  // no painted name where the unit has its own wall label), mapuse.js +0.04 kB. All fetched only for a block section.
  // 150.2 → 149.0 (Oct 2026, the 2D drill plan merged over round 5F, measured 148.4, configured 148.7, −1.2 kB from main's
  // 149.9): /3d's lazy sections and min-curvature now share shared/sectionGeometry.js and shared/desurvey.js as chunks with
  // the 2D drill plan instead of each carrying a copy; nothing in /3d changed.
  // 149.0 → 154.9 (Oct 2026, 3D round 5G merged over the 2D drill plan (5a7e0dbf), measured 154.4, configured 154.6,
  // 148.4 and 148.7 on main, + 0.3; over round 5F alone 150.2 → 156.1, on its own branch 144.8 → 150.4): image-fit.js (~2.3 kB,
  // the picker that fits a section image to a face by known points, fetched on its button), logo-bg.js with the shared
  // src/utils/logoBackground.js (~1.5 kB, fetched with the first logo added in the Brand step or a removal asked for),
  // geology.js +1.4 (the fit by known points, the A–A′ plane, getState().layout.imageFits, a fit whose hole has left the
  // data shown stretched), block.js +0.6 (the side title) and tags.js +0.1 (several "incl." results joined with " & ").
  // 154.9 → 156.5 (Oct 2026, drill crew at true scale, measured 155.95, configured 156.17, 154.38 and 154.59 on main
  // 99f75f6d, + 0.3; +1.6 kB): crew.js only, fetched only for a figure with the crew on: the "True scale" size (real
  // dimensions in the scene's metres, heights with the vertical exaggeration, the mast's lean kept on the trace), its
  // leader and label placed clear of the callouts, Zoom to crew and the closer zoom range while the camera looks at the
  // crew. The page grows 0.04 kB (the setCamera, settle, overlay and zoomToCrew hooks) and stays inside threeDJsGzipKb.
  // 154.9 → 159.2 on its own branch (Oct 2026, 3D round 5H merged over the 2D figure import (ca93dfcf), measured 158.7, configured 158.9,
  // 154.4 and 154.6 on main, + 0.3): block.js +3.7 (the block section's opt-in release look: a colour per hole on its
  // trace, a common pad's pill, the release legend card, elevation ticks on the block's edge, A and A′ at the section's
  // ends, the flat scale bar with its note, getState().layout.block, their checks and Layout controls) and tags.js +0.6
  // (thick bars in the release palette, the pad pill and hole colours on the collar IDs and callout chips, incl. lines
  // without "from"). The /3d page gains only the hooks (+0.05 kB, within its limit).
  // 159.2 → 159.6 (review fixes, measured 159.1, configured 159.3): thick bars one per run of assays in one class
  // (tags.js classRuns) at a width set in figure px (hist.width and its slider), and colours for holes no longer in the
  // data dropped rather than refused (+0.4 kB).
  // 156.5 → 161.2 (round 5H merged over the true-scale crew (b55edc19), measured 160.7, configured 160.9, + 0.3):
  // round 5H's +4.7 kB above on top of the crew's +1.6 kB; the two touch different chunks (block.js and tags.js; crew.js).
  // 161.2 → 161.3: the existing configured bundle is 161.187 KiB; XLSX shared-import
  // hash churn moves it to 161.194 locally and 161.201 with CI's commit stamp. Keep 0.1 KiB
  // of headroom for those hashes; no new /3d module or XLSX reader enters this graph.
  // Recipe/cursor composition plus result-ownership guard: 162.5 plain / 162.7 configured.
  // Explicit property geology source and selected-table paging: 163.3 plain / 163.5 configured.
  // Picker, source/legend ownership and missing-alteration handling remain lazy; startup is unchanged.
  // Optional sign-off lookup recovery and explicit unknown-status notice: 164.0 configured.
  // These controls stay in the lazy versions dialog; 3D startup is unchanged.
  // Hosted sharing introduces a dynamic path from Tour to account-core. The
  // reachability walker now attributes ~23 KiB of existing account code to
  // Tour instead of this bucket. Tighten here to keep that transfer bounded.
  // Measured 141.0 plain/configured; initial maker load remains 175.3 KiB.
  // Owned read/apply picker + verified-user boundary: measured143.2KiB.
  // Reuses the existing account client and style adapters, no new dependency.
  // Same versioned geophysics parser/disclosure: measured 143.8 KiB lazy,
  // retaining a small stamp margin. Strict row checks remain on first use.
  // Local JSON backup/isolated restore adds bounded grammar, scientific/image
  // preflight and one-shot transport on demand. Frozen graphs measure156.1KiB.
  // No new dependency, total/other-route allowance or validation guard removal.
  // Guarded account/library/version operations and lazy transaction coordinator:
  // measured157.7KiB; retain0.3KiB. No new parser/vendor or guard removal.
  // Dec 2026, /3d landing (landing-run.js 1.4 + landing-scene.js 5.3), loaded only when the landing shows: measured 165.3.
  // Dec 2026, simple editor runner (simple-run.js, after the page): measured 166.6.
  // Dec 2026: the landing's real terrain (setTerrain/loadTerrain and the satellite shader in landing-scene.js) and
  // the simple editor's plain labels (simple-run.js); measured 167.7.
  // Dec 2026: landing idle pause (pauses the hero tour after 3 min without input): measured 167.9+.
  threeDLazyJsGzipKb: 168.2,
  // Self-contained 3D Tour export: separate lazy Three global source plus
  // template/builder/dialog: measured 173.4. Not part of the maker's initial load.
  // Model palette/derived-field handoff, existing envelope geometry and layer toggles: ~176.2 KiB.
  // Hosted publish/revoke UI + session guards: ~2.5 KiB new lazy code, plus
  // the existing account-code transfer above (loaded only on availability
  // check). Measured 201.9 plain / 202.1 configured, not eager startup growth.
  // Combined lazy+Tour caps rise only 3.1 KiB (340.8 -> 343.9).
  // Shared account restore-context guards:202.2plain/202.6configured;0.3KiB margin.
  // Shared account safety hooks also reach the lazy Tour graph (205.8KiB).
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 206.1+.
  // Dec 2026, tour drill-down reveal + night look (tour-template.html, export-only chunk): CI measured 208.3.
  // Dec 2026, legend swatches follow drawn claim/trace colours + per-colour claim rows (export-only): 208.9 -> 209.3 configured.
  // Dec 2026, click-to-zoom on bodies + dotted drilled-area outlines (export-only): CI measured 210.2.
  // Dec 2026, auto result tags, side-column leaders, envelope labels and the Labels section (export-only): measured 212.9.
  // + below-surface trace fade and accent tab (export-only): CI measured 213.4.
  // + Layers menu, cased leaders, depth grid, point-fitted model view and notes in the legend (export-only): measured 214.5.
  // + model-centred below-surface view, feathered depth grid, attribution beside Play (export-only): CI measured 215.1.
  threeDTourJsGzipKb: 215.6,
  // 161.2 → 162.7 (P2-8, measured 162.2 plain / 162.4 configured): explicit
  // recipe selection, snapshot ownership, collision/edited-wording guards and
  // recipe-only update notices in property-data. No eager 3D page growth.
  // 161.2 → 161.7 (measured configured 161.4 + 0.3): property cursor filters,
  // quoted hole IDs and repeated-page guard; initial routes and total budgets unchanged.
  // The /3d grade-shell worker (composites estimate and marching cubes) is its own chunk, fetched only
  // when a shell is turned on. Vite emits workers outside the manifest graph, so it is found from the
  // page's chunks (see below) and budgeted here rather than in the page or the app totals.
  threeDWorkerJsGzipKb: 6,
  teamsJsGzipKb: 10,
  adminAuthJsGzipKb: 150,
  adminJsGzipKb: 85,
  // 335 → 335.3 (Oct 2026, measured 334.98): the same ~0.07 kB in App, as maxJsChunkGzipKb above.
  // 335.3 → 335.6 (Oct 2026, export options, measured 335.30): the same App code as maxJsChunkGzipKb above.
  // 335.6 → 335.9 (Oct 2026, 2D bugs B1–B4, measured 335.6): the same App code as maxJsChunkGzipKb above.
  // 335.9 → 336.1 (measured 335.8): the tick bounds, as maxJsChunkGzipKb above.
  // 336.1 → 337.6 (Oct 2026, 2D Studio style merged over B1–B4, measured 337.3): the same App code as maxJsChunkGzipKb above.
  // 337.6 → 337.7 (measured 337.39): the property file hand-off in App, as maxJsChunkGzipKb above.
  // 337.7 → 338.1 (Oct 2026, admin 3D usage, measured 337.75, +0.36 kB over main's 337.39): the app's /api/track sender
  // and tab session id (utils/trackCore.js, utils/session.js) are now one chunk shared with /3d's lazy track.js; the
  // code is unchanged, the extra chunk's overhead is what is new.
  // 338.1 → 339.0 (Oct 2026, production errors, measured 338.7, 337.8 on main): the stale-chunk recovery in the entry and
  // the Canvas redraw fix in vendor-leaflet, as totalAuthJsGzipKb above.
  // 339.0 → 339.7 (Oct 2026, 2D drill plan, measured 339.4, 338.8 on main): the App code as maxJsChunkGzipKb above.
  // 339.7 → 340.2 (Oct 2026, import a company figure merged over the drill plan, measured 339.9, 339.4 on main): App as
  // maxJsChunkGzipKb above and MapCanvas +0.19 kB (the lazy hook for a figure placed by its corners).
  // 340.2 → 340.9 (Oct 2026, claim-search intent, measured 340.6, 339.9 on main): App as maxJsChunkGzipKb above.
  // 340.9 → 341.5 (Oct 2026, 2D labels and geology styling merged over claim-search intent, measured 341.2, 340.6 on main;
  // on its own branch 340.2 → 340.9, measured 340.6 over 339.9): App as maxJsChunkGzipKb above
  // and MapCanvas +0.31 kB (a styled layer's paths kept unseen for clicks, and the lazy hook to its canvases).
  // Unchanged by the 2D export package (measured 341.3, as on main): App as maxJsChunkGzipKb above.
  // 341.5 to 342.6 (Oct 2026): 2D API bridge and accessible control names; API/help load after editor startup; measured 342.3 configured.
  // Combined API bridge + shared XLSX compression support, measured 343.8 configured.
  // XLSX writing uses shared fflate async zip support (+~0.5 KiB); writer remains lazy. Measured 344.3.
  // Same integration: measured 344.6 configured.
  // Combined storage/classification graph: measured configured editor 344.9.
  // Live web map: modules shared with /embed/map leave App as four chunks of their own; measured 347.6.
  // Narrow missing-RPC messages in shared cloud storage: measured 347.9 configured.
  // Live web map merged with main (Point inspector, numeric classification): measured 348.6.
  // Same explicit template recipe: measured 350.3 configured / 282.1 plain.
  // Context-safe sequential uploads survive the Data-to-Style transition;
  // measured355.7configured/287.6plain,0.3KiB margin. Other routes unchanged.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 356.5.
  // Place-search and lookup-card wiring (#429), as editorJsGzipKb: measured 357.1.
  // Sign-in map handoff claim/stash wiring in App, helper lazy (#430): measured 357.7.
  // SEO: the lazy import and Suspense for the claim-guide chunk in LandingPage: measured 358.1.
  // Export-settings credit toggle and the credit in renderScene/exportPDF: measured 358.6.
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 359.6.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 360.1.
  // Editor map-type prompt and export-sizes line (lazy; first-layer effect in App): measured 360.8.
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 362.8 locally (Dec 2026).
  // Opening a saved map by link (/?project=<id>, the QGIS plugin's "Open in ExplorationMaps"): measured 363.7.
  // Dec 2026, the free SVG/PDF gate in App (freeVectorExport.js), as editorJsGzipKb: +0.8.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, live-error fixes in App (unsaved map kept apart, handoff size check, cached serialization) and the Tenure Monitor dialogs: measured 366.4.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 367.4.
  // Dec 2026, audit batch 3 (saved local map kept once in browser storage, offline-aware cloud auth errors, truncation notice from the server flag): measured 367.9.
  editorAuthJsGzipKb: 368.6,
  // Excel import: shared fflate's async ZIP worker support adds ~1.2 KiB (342.5 measured).
  // The XLSX parser and sheet picker remain lazy; the homepage does not load compression.
  // 270 → 271.0 (Oct 2026, production errors, measured 270.7, 269.6 on main): the same as editorAuthJsGzipKb above.
  // 271.0 → 271.7 (Oct 2026, 2D drill plan, measured 271.4, 270.8 on main): the same as editorAuthJsGzipKb above.
  // 271.7 → 272.2 (measured 271.9, 271.4 on main): import a company figure, as editorAuthJsGzipKb above.
  // 272.2 → 272.8 (measured 272.5, 271.9 on main): claim-search intent, as editorAuthJsGzipKb above.
  // 272.8 → 273.4 (measured 273.1, 272.5 on main; on its own branch 272.2 → 272.8, measured 272.5 over 271.9): 2D labels
  // and geology styling, as editorAuthJsGzipKb above.
  // Unchanged by the 2D export package (measured 273.2, 273.2 on main): as editorAuthJsGzipKb above.
  // 273.4 to 274.5 (Oct 2026): Same bridge and control names; measured 274.2 plain.
  // Same combined bridge/compression support, measured 275.7 plain.
  // Same shared async zip support; measured 276.3 plain.
  // Numeric classification on current main: measured 276.6 plain; retain 0.3 KiB headroom.
  // Same combined graph: measured plain editor 276.9.
  // Same chunk split for the live web map; measured 279.5 plain.
  // Same shared error helper: measured 279.8 plain, fractionally over the former cap.
  // Live web map merged with main (Point inspector, numeric classification): measured 280.5.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 288.2.
  // Place-search and lookup-card wiring in App (#429; the card itself is lazy): measured 288.9.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 289.4.
  // Gallery demos can name a layer's GeoJSON by url (the homepage's Stewart District demo): CI measured 289.9.
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 290.7.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 291.2.
  // Editor map-type prompt and export-sizes line (lazy chunks; first-layer effect in App): measured 291.8.
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 293.8 (Dec 2026).
  // Opening a saved map by link (/?project=<id>), as editorAuthJsGzipKb: measured 294.4.
  // Dec 2026, the free SVG/PDF gate in App (freeVectorExport.js): 294.4 -> measured 295.1.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, live-error fixes in App (unsaved map kept apart, handoff size check, cached serialization) with main's
  // Quebec GESTIM notice: measured 297.1.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 298.1.
  editorJsGzipKb: 298.6,
  // 355 to 355.3 (Oct 2026): claims shares the editor API bridge/control names; measured 355.0 in CI.
  // Same shared compression increase as above (274.4 measured).
  // Claims also restores drafts through shared compression (355.3 measured).
  // Claims shares that editor/compression graph, measured 356.5 configured.
  // Same shared async zip support; measured 357.0 configured.
  // Same integration: measured 357.4 configured.
  // Same combined graph: measured configured claims 357.6.
  // Same chunk split for the live web map; measured 360.4 configured, 292.2 plain.
  // Same measured shared helper graph: 360.7 configured / 292.5 plain.
  // Live web map merged with main (Point inspector, numeric classification): measured 361.4.
  // Claims shares that editor graph: measured 363.1 configured / 294.8 plain.
  // Claims shares the upload queue and existing accessible Dialog primitive;
  // measured368.9configured/300.6plain,0.3KiB margin.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 369.6.
  // Registry search reads place-shaped queries (#429), as claimsJsGzipKb: measured 371.8.
  // Same handoff wiring and the spelling notice (#430): measured 372.5.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 373.1.
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 374.4.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 374.9.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 375.4.
  // Editor map-type prompt and export-sizes line (lazy; first-layer effect in App): measured 375.8.
  // Registry search progress line and undo baseline, as claimsJsGzipKb: measured 376.5 (Dec 2026).
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 378.2 locally (Dec 2026).
  // Email capture on the lookup card, empty search and phone banner: measured 379.5 in CI (Dec 2026).
  // Dec 2026, the free SVG/PDF gate in App (freeVectorExport.js), as claimsJsGzipKb: +0.8.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, Quebec GESTIM licence notice (source line, not-official notice, agreement link) in MapCanvas, RegistrySearch, the share/embed pages and export credits: measured 381.7.
  // Dec 2026, live-error fixes in App (unsaved map kept apart, handoff size check, cached serialization) and the Tenure Monitor dialogs: measured 382.7 in CI.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 383.7.
  // Dec 2026, audit batch 3 (saved local map kept once in browser storage, offline-aware cloud auth errors, truncation notice from the server flag): measured 384.2.
  claimsAuthJsGzipKb: 384.9,
  // Live web map merged with main (Point inspector, numeric classification): measured 293.2.
  // Nov 2026, state-machine fixes merged with main (docs/state-machines.md): measured 301.3.
  // Claims opens the registry search, which now reads place-shaped queries
  // (coordinates, map sheets, cell IDs) before searching (#429): measured 303.5.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 304.0.
  // Homepage rebuild (Dec 2026): the shared index.html entry carries the homepage; CI measured 304.41 (cap 304.4).
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 305.3.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 305.8.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 306.3.
  // Editor map-type prompt (claims shares App): measured 306.9.
  // Registry search progress line (RegistrySearch) and the undo baseline fix in App: measured 307.3+ (Dec 2026).
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 309.1 (Dec 2026).
  // Email capture on the lookup card, empty search and phone banner (EmailMapLink + the open request form; claims shares App): measured 310.2 in CI (Dec 2026).
  // Dec 2026, the free SVG/PDF gate in App (freeVectorExport.js): 310.5 -> measured 311.2.
  // Dec 2026, Export → Web 3D menu item and dashboard tile button (lazy dialog; the export itself is its own budget): +0.7.
  // Dec 2026, Quebec GESTIM licence notice (source line, not-official notice, agreement link) in MapCanvas, RegistrySearch, the share/embed pages and export credits: measured 312.3.
  // Dec 2026, live-error fixes in App (unsaved map kept apart, handoff size check, cached serialization): measured 313.2.
  // Dec 2026, audit batch 2 (draft kept on tab close and storage-full notice, cloud autosave retry, two-tab warning, CSV import limits): measured 314.3.
  claimsJsGzipKb: 314.8,
  // Live investor web map (/embed/map/<id>): map, legend, layer list, drill-result callouts and the drill plan
  // (its overlay loaded only when published with one), no editor; measured 243.9 configured, 177.5 plain with main.
  // MapCanvas opt-in key/annotation hand-off: measured 244.2 configured;
  // rendering/validation remains in lazy fx modules. Other route caps unchanged.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 246.2.
  // Homepage rebuild (Dec 2026): the embed counts the shared index.html entry, which carries the homepage
  // (clips, before/after, AI prompt buttons); measured 247.0 (main 246.4). Total JS fell 2 kB with LandingNew gone.
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 247.9.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 248.4.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 248.6.
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 250.1 locally (Dec 2026).
  // Dec 2026, Quebec GESTIM licence notice (source line, not-official notice, agreement link) in MapCanvas, RegistrySearch, the share/embed pages and export credits: measured 251.3.
  // Dec 2026, audit batch 3 (saved local map kept once in browser storage, offline-aware cloud auth errors, truncation notice from the server flag): measured 251.8.
  embedAuthJsGzipKb: 252.3,
  // Same opt-in MapCanvas hand-off: hosted plain measured 177.8 at the exact
  // threshold; retain 0.4 KiB stamp/hash allowance as on the configured route.
  // GA4 key events (sign_up, map_export, map_saved, claim_search) mapped in utils/track.js, which every app bundle carries: measured 179.7.
  // Homepage rebuild (Dec 2026), as above: measured 180.6.
  // Homepage live 3D tour loader, real before/after and map-type demos (Dec 2026; the shared entry carries the homepage): measured 181.4.
  // Live hero 3D tour on desktop (HeroTour, the scene itself lazy): measured 181.9.
  // Holder-name suggestions in company search (lazy HolderSuggest chunk ~2.9 kB + the RegistrySearch hook): measured 182.1.
  // Atlas theme (lockup, legend strips, badge north, plate scale, tag callout, pills; App, studio cards and renderScene): measured 183.6 (Dec 2026).
  // Dec 2026, Quebec GESTIM licence notice (source line, not-official notice, agreement link) in MapCanvas, RegistrySearch, the share/embed pages and export credits: measured 184.5.
  // Dec 2026, audit batch 3 (saved local map kept once in browser storage, offline-aware cloud auth errors, truncation notice from the server flag): measured 185.1.
  embedJsGzipKb: 185.6,
  // Stylesheet, gzipped. Today ~29 kB.
  maxCssGzipKb: 40,
  // Any single image shipped from public/, including legacy PNG downloads.
  // The homepage serves responsive WebP; browser tests guard its LCP image.
  maxImageKb: 2900,
};

async function walk(dir) {
  const out = [];
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch {
    return out;
  }
  for (const e of entries) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...await walk(p));
    else out.push(p);
  }
  return out;
}

// Sum exact sizes before rounding; per-chunk rounding penalises code splitting.
const gzipKb = async (file) => gzipSync(await readFile(file)).length / KB;
const rawKb = async (file) => Math.round((await stat(file)).size / KB);

const failures = [];
const report = [];

const distFiles = await walk(DIST);
if (distFiles.length === 0) {
  console.error('check-budgets: dist/ is empty — run `npm run build` first.');
  process.exit(1);
}

// ── JavaScript ──
const manifest = JSON.parse(await readFile(join(DIST, '.vite/manifest.json'), 'utf8'));
function reachable(key, files = new Set()) {
  const chunk = manifest[key];
  if (!chunk || files.has(chunk.file)) return files;
  files.add(chunk.file);
  for (const imported of chunk.imports || []) reachable(imported, files);
  return files;
}
const appReach = reachable('index.html');
const STANDALONE = [['3d', '3d/index.html', BUDGETS.threeDJsGzipKb], ['teams', 'teams/index.html', BUDGETS.teamsJsGzipKb]];
const standaloneOnly = new Set();
for (const [name, entry, limit] of STANDALONE) {
  if (!manifest[entry]) throw new Error(`Missing standalone entry: ${entry}`);
  const files = reachable(entry);
  if ([...files].some((file) => /\/(App-|vendor-leaflet-|vendor-export-)/.test(`/${file}`))) failures.push(`${name} page loads the editor`);
  let size = 0;
  for (const file of files) {
    size += await gzipKb(join(DIST, file));
    if (!appReach.has(file)) standaloneOnly.add(join(DIST, file));
  }
  report.push(`${name} page JS: ${size.toFixed(1)} kB gzip across ${files.size} chunks`);
  if (size > limit) failures.push(`${name} page JS ${size.toFixed(1)} kB exceeds ${limit} kB`);
  // Workers: new Worker(new URL("/assets/x.js", import.meta.url)) in a page chunk, absent from the manifest.
  for (const file of files) {
    for (const [, w] of (await readFile(join(DIST, file), 'utf8')).matchAll(/new Worker\(new URL\("\/?(assets\/[\w.-]+\.js)"/g)) {
      const kb = await gzipKb(join(DIST, w)); standaloneOnly.add(join(DIST, w));
      report.push(`${name} worker ${w}: ${kb.toFixed(1)} kB gzip (lazy)`);
      if (kb > BUDGETS.threeDWorkerJsGzipKb) failures.push(`${name} worker ${w} ${kb.toFixed(1)} kB exceeds ${BUDGETS.threeDWorkerJsGzipKb} kB`);
    }
  }
  // Lazy chunks: the page's own modules (src/three-d/) it imports on first use. Shared vendors it
  // imports lazily (proj4, fflate, Supabase) stay in the app totals, as before.
  // Followed through those modules' own lazy imports (account-core.js fetches library.js) and the chunks
  // they share among themselves (leaders.js, imported by tags.js and look.js).
  if (name === '3d') {
    const lazy = new Set(), tour = new Set(), seen = new Set();
    const walkLazy = (from, statics = false, inTour = false) => {
      for (const key of [...(manifest[from].dynamicImports || []), ...(statics ? manifest[from].imports || [] : [])]) {
        const isTour = inTour || key.startsWith('src/features/tour3d/') || manifest[key].name === 'tour-three-source';
        const ours = key.startsWith('src/three-d/') || key.startsWith('src/features/tour3d/') || manifest[key].name === 'tour-three-source' || (key.startsWith('_') && existsSync(fileURLToPath(new URL(`../src/three-d/${manifest[key].name}.js`, import.meta.url))));
        if (!ours || seen.has(key)) continue;
        seen.add(key);
        if (!appReach.has(manifest[key].file) && !files.has(manifest[key].file)) (isTour ? tour : lazy).add(manifest[key].file);
        walkLazy(key, true, isTour);
      }
    };
    walkLazy(entry);
    let lz = 0; for (const file of lazy) { lz += await gzipKb(join(DIST, file)); standaloneOnly.add(join(DIST, file)); }
    report.push(`${name} lazy JS: ${lz.toFixed(1)} kB gzip across ${lazy.size} chunks (loaded on first use)`);
    if (lz > BUDGETS.threeDLazyJsGzipKb) failures.push(`${name} lazy JS ${lz.toFixed(1)} kB exceeds ${BUDGETS.threeDLazyJsGzipKb} kB`);
    let tz = 0; for (const file of tour) { tz += await gzipKb(join(DIST,file)); standaloneOnly.add(join(DIST,file)); }
    report.push(`3d tour export JS: ${tz.toFixed(1)} kB gzip across ${tour.size} chunks (loaded on export)`);
    if (tz > BUDGETS.threeDTourJsGzipKb) failures.push(`3d tour export JS ${tz.toFixed(1)} kB exceeds ${BUDGETS.threeDTourJsGzipKb} kB`);
  }
}

// World map series pages (scripts/viral): static pages that self-host Leaflet, topojson-client and
// the explorer, loaded only when the map section scrolls into view. Their own budget; not app JS.
// Also the CuEq calculator script (public/cueq-calculator/, used on the CuEq guide) and its copied maths.
for (const slug of ['nuclear-fuel-cycle', 'earthquakes', 'volcanoes', 'copper-deposits', 'ring-of-fire', 'cueq-calculator']) {
  const pageFiles = distFiles.filter((f) => f.startsWith(join(DIST, slug) + '/') && extname(f) === '.js');
  if (!pageFiles.length) continue;
  let kb = 0;
  for (const f of pageFiles) { kb += await gzipKb(f); standaloneOnly.add(f); }
  report.push(`/${slug}/ page JS: ${kb.toFixed(1)} kB gzip across ${pageFiles.length} files (static page script, own budget)`);
  if (kb > BUDGETS.worldMapPageJsGzipKb) failures.push(`/${slug}/ page JS ${kb.toFixed(1)} kB exceeds ${BUDGETS.worldMapPageJsGzipKb} kB`);
}

// Web 3D export (src/webexport/, Dec 2026): the Draco encoder (public/vendor/draco/, asm.js, ~247 kB gzip) runs
// only in the export's worker, and the export and its dialog are lazy chunks loaded when "Export → Web 3D" is
// pressed. Their own budget; not app JS.
{
  const files = distFiles.filter((f) => extname(f) === '.js' && (f.startsWith(join(DIST, 'vendor', 'draco') + '/') || /\/assets\/(exportWeb3d|Web3DExport)-[\w-]+\.js$/.test(f)));
  let kb = 0;
  for (const f of files) { kb += await gzipKb(f); standaloneOnly.add(f); }
  report.push(`web 3d export JS: ${kb.toFixed(1)} kB gzip across ${files.length} files (export worker and lazy chunks, own budget)`);
  if (kb > BUDGETS.web3dExportJsGzipKb) failures.push(`web 3d export JS ${kb.toFixed(1)} kB exceeds ${BUDGETS.web3dExportJsGzipKb} kB`);
}

// The app's totals leave out chunks only a standalone page loads.
const jsFiles = distFiles.filter((f) => extname(f) === '.js' && !standaloneOnly.has(f));
let totalJs = 0;
let biggestJs = { file: '', kb: 0 };
for (const f of jsFiles) {
  const kb = await gzipKb(f);
  totalJs += kb;
  if (kb > biggestJs.kb) biggestJs = { file: f.replace(DIST, ''), kb };
}
report.push(`js: ${jsFiles.length} chunks, ${totalJs.toFixed(1)} kB gzip total, largest ${biggestJs.kb.toFixed(1)} kB (${biggestJs.file})`);
if (biggestJs.kb > BUDGETS.maxJsChunkGzipKb) {
  failures.push(`largest JS chunk ${biggestJs.kb} kB gzip exceeds ${BUDGETS.maxJsChunkGzipKb} kB (${biggestJs.file})`);
}

const initialFiles = new Set();
function collectInitial(key, files = initialFiles) {
  const chunk = manifest[key];
  if (!chunk || files.has(chunk.file)) return;
  files.add(chunk.file);
  for (const imported of chunk.imports || []) collectInitial(imported, files);
}
if (!manifest['index.html']) throw new Error('Missing homepage entry in build manifest');
collectInitial('index.html');
const authConfigured = [...initialFiles].some((file) => file.includes('vendor-supabase-'));
const totalBudget = authConfigured ? BUDGETS.totalAuthJsGzipKb : BUDGETS.totalJsGzipKb;
const initialBudget = authConfigured ? BUDGETS.initialAuthJsGzipKb : BUDGETS.initialJsGzipKb;
if (totalJs > totalBudget) failures.push(`total JS ${totalJs.toFixed(1)} kB gzip exceeds ${totalBudget} kB`);
let initialJs = 0;
for (const file of initialFiles) initialJs += await gzipKb(join(DIST, file));
report.push(`homepage JS: ${initialJs.toFixed(1)} kB gzip across ${initialFiles.size} initial chunks`);
if (initialJs > initialBudget) {
  failures.push(`homepage JS ${initialJs.toFixed(1)} kB gzip exceeds ${initialBudget} kB`);
}

// Route budgets include the common entry and every static dependency needed
// for the first usable screen. Total bytes alone hide accidental eager loads.
const appKey = Object.keys(manifest).find(key => manifest[key].name === 'App');
if (!appKey) throw new Error('Missing editor chunk in build manifest');
for (const [name, entries, limit, forbidden] of [
  ['admin', ['index.html', 'src/components/AdminPage.jsx', 'src/components/admin/SummaryTab.jsx'],
    authConfigured ? BUDGETS.adminAuthJsGzipKb : BUDGETS.adminJsGzipKb, /\/(App-|MapCanvas-|vendor-leaflet-|vendor-export-|regionsNA-)/],
  ['editor', ['index.html', appKey, 'src/components/MapCanvas.jsx'],
    authConfigured ? BUDGETS.editorAuthJsGzipKb : BUDGETS.editorJsGzipKb, /\/vendor-export-/],
  ['claims', ['index.html', appKey, 'src/components/MapCanvas.jsx', 'src/components/AddClaimsModal.jsx'],
    authConfigured ? BUDGETS.claimsAuthJsGzipKb : BUDGETS.claimsJsGzipKb, /\/(vendor-export-|vendor-geo-|vendor-zip-)/],
  ['embed', ['index.html', 'src/components/EmbedMapPage.jsx', 'src/components/MapCanvas.jsx'],
    authConfigured ? BUDGETS.embedAuthJsGzipKb : BUDGETS.embedJsGzipKb, /\/(App-|vendor-export-|vendor-geo-|vendor-zip-)/],
]) {
  const files = new Set();
  for (const entry of entries) {
    if (!manifest[entry]) throw new Error(`Missing ${name} entry: ${entry}`);
    collectInitial(entry, files);
  }
  let size = 0;
  for (const file of files) size += await gzipKb(join(DIST, file));
  report.push(`${name} initial JS: ${size.toFixed(1)} kB gzip across ${files.size} chunks`);
  if (size > limit) failures.push(`${name} initial JS ${size.toFixed(1)} kB exceeds ${limit} kB`);
  if ([...files].some(file => forbidden.test(file))) failures.push(`${name} eagerly loads an unrelated engine`);
}

// ── CSS ──
const cssFiles = distFiles.filter((f) => extname(f) === '.css');
let biggestCss = { file: '', kb: 0 };
for (const f of cssFiles) {
  const kb = await gzipKb(f);
  if (kb > biggestCss.kb) biggestCss = { file: f.replace(DIST, ''), kb };
}
report.push(`css: largest ${biggestCss.kb.toFixed(1)} kB gzip (${biggestCss.file})`);
if (biggestCss.kb > BUDGETS.maxCssGzipKb) {
  failures.push(`largest CSS ${biggestCss.kb} kB gzip exceeds ${BUDGETS.maxCssGzipKb} kB (${biggestCss.file})`);
}

// ── Images ──
const IMAGE_EXT = new Set(['.png', '.jpg', '.jpeg', '.webp', '.avif', '.gif']);
const images = (await walk(PUBLIC)).filter((f) => IMAGE_EXT.has(extname(f).toLowerCase()));
const oversized = [];
for (const f of images) {
  const kb = await rawKb(f);
  if (kb > BUDGETS.maxImageKb) oversized.push(`${f.replace(PUBLIC, '')} ${kb} kB`);
}
report.push(`images: ${images.length} in public/, ${oversized.length} over ${BUDGETS.maxImageKb} kB`);
for (const o of oversized) failures.push(`image over budget: ${o}`);

console.log('Performance budgets');
for (const line of report) console.log(`  ${line}`);

if (failures.length) {
  console.error('\nBudget exceeded:');
  for (const f of failures) console.error(`  ✗ ${f}`);
  console.error('\nEither optimise, or raise the budget in scripts/check-budgets.mjs with a reason.');
  process.exit(1);
}
console.log('\nAll budgets within limits.');
