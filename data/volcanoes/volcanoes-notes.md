# Volcanoes dataset notes

Fetched 2026-12-01 (UTC) from the Smithsonian Global Volcanism Program (GVP) GeoServer WFS, via curl through the agent proxy. All three requests returned HTTP 200.

## Source URLs (outputFormat=csv, WFS 2.0.0, GetFeature)
Base: `https://webservices.volcano.si.edu/geoserver/GVP-VOTW/ows?service=WFS&version=2.0.0&request=GetFeature&outputFormat=csv&typeName=`
- `GVP-VOTW:Smithsonian_VOTW_Holocene_Volcanoes` : 1,209 rows
- `GVP-VOTW:Smithsonian_VOTW_Pleistocene_Volcanoes` : 1,457 rows (only name, location, type, elevation; no last-eruption/tectonic/evidence fields)
- `GVP-VOTW:Smithsonian_VOTW_Holocene_Eruptions` : 11,109 eruption records (9,940 confirmed, 1,169 uncertain)
- Layer list: `...ows?service=WFS&version=2.0.0&request=GetCapabilities`
- Per-volcano page: `https://volcano.si.edu/volcano.cfm?vn=NUMBER`

Version: the WFS carries no version stamp. Web search snippets (secondary, not fetched from GVP) say the current release is VOTW v. 5.4.0, 7 Aug 2026 ("completed review of 2025 eruptions"; DOI 10.5479/si.GVP.VOTW5-2026.5.4). The WFS already holds 2026 eruption records (latest end date Nov 2026), so it is ahead of / more current than the v5.4.0 snapshot (likely weekly-report updates). Treat the 2026 entries as provisional. Pin the version as "WFS snapshot fetched 2026-12-01".

## Files
- `volcanoes.csv`: 2,666 rows = 1,209 Holocene + 1,457 Pleistocene (column `epoch`). The map's core set is the Holocene rows. Columns: gvp_number, name, country, region, subregion, latitude, longitude, elevation_m, primary_type (as GVP, e.g. "Stratovolcano(es)"), landform, tectonic_setting, epoch, last_eruption_year, last_eruption_era, evidence_category, eruptions_since_1900, eruptions_since_2000, max_vei_since_1900, max_vei_holocene, reported_active_nov2026, source_url.
  - last_eruption_year is GVP's value (negative = BCE). Blank + last_eruption_era=`unknown` means GVP gives no year (360 Holocene volcanoes). Pleistocene rows: `n/a`.
  - Eruption counts are derived by me from the eruptions layer: confirmed eruptions only, counting any eruption that started OR ended in the period (so long-running ones like Yasur are included). Pleistocene rows are blank for derived columns.
- `eruptions.csv`: 4,506 eruption records (confirmed + uncertain, `status` column) that started or ended in 1900 or later. Columns: gvp_number, volcano_name, eruption_number, status, vei, start/end year/month/day (0 = unknown day/month, blank end = no end date given).

## Counts (Holocene list, 1,209 volcanoes, 88 distinct country labels by GVP label)
By primary type (GVP labels merged for "(es)/(s)" plural forms): Stratovolcano 657, Volcanic field 135, Shield 110, Caldera 85, Complex 55, Fissure vent 52, Pyroclastic cone 39, Lava dome 30, Compound 11, Maar 10, others fewer. Raw GVP strings are kept in the CSV.
Top 10 countries: United States 165, Japan 105, Indonesia 101, Russia 95, Chile 66, Ethiopia 45, Papua New Guinea 39, Ecuador 35, Iceland 35, Mexico 29. (Shared volcanoes use labels like "Chile-Argentina"; they are not split.)
Evidence category: Eruption Observed 552, Eruption Dated 293, Evidence Credible 236, Evidence Uncertain 88, Unrest / Holocene 40.
- With a confirmed eruption since 1900: 439. Since 2000: 234. (Matches GVP last_eruption_year >= 1900 / >= 2000 exactly.)
- Currently erupting: 36 volcanoes have a confirmed eruption whose GVP end date is 2026-11 (the latest month in the data, snapshot 2026-12-01). GVP has no explicit "ongoing" flag in the WFS; this is my inference ("latest reported activity was this month"). It is NOT an official current-eruptions list. Names: Aira, Ambae, Ambrym, Bezymianny, Chillan, Dukono, Erebus, Fuego, Great Sitkin, Heard, Ibu, Karangetang, Kavachi, Kilauea, Krakatau, Lewotolok, Manam, Marapi, Masaya, Mayon, Merapi, Nyamulagira, Pelorus Reef, Popocatepetl, Purace, Reventador, Rincon de la Vieja, Sabancaya, Sangay, Santa Maria, Semeru, Sheveluch, Suwanosejima, Telica, Villarrica, Yasur. Some may have paused days after the cut-off. Some well-known ones (Etna, Stromboli, Piton de la Fournaise) ended in earlier months per GVP. The GVP weekly report / "current eruptions" web pages would be the citable source but could not be fetched (see caveats).
- Largest VEI since 1900 in the data: VEI 6 for Pinatubo, Novarupta, Santa Maria. Largest VEI in Holocene records: 7 (7 eruptions).
- Most eruptions since 1900 (records): Piton de la Fournaise 102, Asosan 75, Klyuchevskoy 74, Bezymianny 57, Ruapehu 55.
- Highest summit in list: Ojos del Salado 6,879 m. Elevation blank for 2 Holocene volcanoes (submarine/unknown values are negative numbers).

## Caveats
- volcano.si.edu website pages (terms, citation, FAQ, weekly report, VOTW info) returned HTTP 403 (Cloudflare challenge) from this machine, also via WebFetch. I did NOT bypass it. Citation/terms below come from web search result summaries and are NOT verified from the source; confirm on the live pages before publishing.
- Holocene = last ~11,700 years; "Holocene volcano" does not mean active. 360 have no known eruption year; 88 are "Evidence Uncertain" and 40 "Unrest".
- Pleistocene layer is much thinner and has no tectonic/last-eruption data.
- Counts are of GVP-listed volcanoes (some are fields/complexes with many vents), so "number of volcanoes" depends on GVP's lumping. Submarine volcanoes are included.
- Eruption VEI is blank for 2,690 eruptions overall (many recent ones not yet assigned). Max VEI columns ignore blanks.
- 2026 eruption data is preliminary; v5.4.0 per search snippets reviewed through 2025 only.
- Country is GVP's single label; Region/Subregion are GVP's geographic regions, not tectonic plates.

## Citation (per web-search summaries of GVP pages; verify)
Global Volcanism Program, 2026. [Database] Volcanoes of the World (v. 5.4.0; 7 Aug 2026). Distributed by Smithsonian Institution, compiled by Venzke, E. https://doi.org/10.5479/si.GVP.VOTW5-2026.5.4
(Earlier example form seen: v. 5.3.4; 30 Dec 2025, doi 10.5479/si.GVP.VOTW5-2025.5.3.) For a single volcano: "<Name> (<number>)" before the database reference. General credit: "Global Volcanism Program, Smithsonian Institution" linked to https://volcano.si.edu. Because our data is a later WFS snapshot than v5.4.0, say "retrieved from the GVP WFS 1 Dec 2026".

## Terms of use (unverified, from search summaries)
GVP content falls under the Smithsonian Terms of Use (https://www.si.edu/termsofuse; GVP page https://volcano.si.edu/gvp_termsofuse.cfm). Reported: non-commercial/educational use welcome, fair use OK, other uses (commercial, publication beyond fair use) need prior written permission from Smithsonian. GVP's terms reportedly have a separate item for the database compilation and weekly report under "Intellectual Property Rights in Content", which I could not read. No open licence (CC0/CC-BY) was found. A derived CSV/JSON on a public non-commercial kid-friendly page with citation looks likely acceptable, but redistributing the full downloadable raw dataset is not confirmed. Recommend reading the terms page or emailing GVP (volcano@si.edu) for written confirmation.
