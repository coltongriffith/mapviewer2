# Nuclear reactors leg — notes

Collected Dec 1, 2026. File: `reactors.csv` (739 rows, one per power reactor), plus
`site_coordinates.csv` (309 sites) and `reactors_pris_raw.json` (raw PRIS records, for provenance).

## What this is

Every civilian power reactor in the IAEA PRIS database: operating, under construction,
permanently shut down, suspended, and decommissioning-completed. Coordinates are
site-level (all units at one plant share the plant's coordinates), sourced from
Wikidata and Wikipedia as described below. No coordinates were invented.

## Counts by status

| Status (map) | Rows | PRIS raw status |
|---|---|---|
| operating | 440 | Operational 419 + Suspended Operation 21 |
| under construction | 76 | Under Construction 76 |
| permanently shut down | 223 | Permanent Shutdown 220 + Decommissioning Completed 3 |
| **Total** | **739** | |

Cross-check: PRIS's own world-statistics endpoint returns exactly 419 in operation,
76 under construction, 21 in suspended operation. The file matches.

Suspended Operation (21) is folded into "operating" in the `status` column (the page and map split it out via `pris_status`: 419 operating + 21 suspended) because
the units are licensed and idled, not permanently shut down: 19 in Japan (post-Fukushima
idled units at Hamaoka, Higashidori, Kashiwazaki Kariwa, Onagawa, Shika, Tokai, Tomari,
Tsuruga) and 2 in India (Madras, Rajasthan). The raw PRIS status is kept in `pris_status`,
so the map can split them out if wanted.

Total net capacity: operating 400,609 MWe (includes the 19,387 MWe suspended),
under construction 79,738 MWe, permanently shut down 110,952 MWe.
The under-construction capacity matches PRIS world statistics exactly (79,738 MW).

## Counts by country (38 countries)

| Country | Reactors | Country | Reactors |
|---|---|---|---|
| United States of America | 135 | Spain | 10 |
| China | 103 | Slovakia | 9 |
| France | 71 | Belgium | 8 |
| Japan | 62 | Pakistan | 8 |
| Russian Federation | 53 | Bulgaria | 6 |
| United Kingdom | 47 | Czech Republic | 6 |
| Germany | 36 | Switzerland | 6 |
| India | 33 | Finland | 5 |
| Korea, Republic of | 32 | Hungary | 5 |
| Canada | 26 | Argentina | 4 |
| Ukraine | 21 | Egypt | 4 |
| Sweden | 13 | Italy | 4 |
| | | Türkiye | 4 |
| | | United Arab Emirates | 4 |
| | | Brazil | 3 |
| | | Iran, Islamic Republic of | 3 |
| | | Armenia | 2 |
| | | Bangladesh | 2 |
| | | Belarus | 2 |
| | | Lithuania | 2 |
| | | Mexico | 2 |
| | | Netherlands, Kingdom of the | 2 |
| | | Romania | 2 |
| | | South Africa | 2 |
| | | Kazakhstan | 1 |
| | | Slovenia | 1 |

## Counts by reactor type

PWR 454, BWR 118, PHWR 63, GCR 52, LWGR 24, FBR 14, HTGR 5, HWGCR 4,
HWLWR 2, SGHWR 1, SGR 1, OMR 1.

## Sources used

1. **IAEA PRIS (primary, all reactor fields).** The public portal moved to
   https://pris-stats.iaea.org/ (pris.iaea.org redirects there). The site is an
   Angular app whose API is same-origin; reactor records were pulled from the
   `reactor/reactors-by-code/{countryCode}` endpoint for all 38 countries in the
   `country/countries/` list. The IAEA open-data CKAN platform (data.iaea.org)
   does NOT carry PRIS data (37 packages, none PRIS), so the portal API was used
   instead. Each row's `source_url` points at its PRIS API record
   (`reactor/reactor-by-id/{id}`). `reactors_pris_raw.json` is the verbatim dump.
2. **Wikidata (coordinates, 250 of 309 sites).** SPARQL query for instances of
   nuclear power plant (Q134447) with coordinates; matched to PRIS sites by
   normalized name (diacritics folded, number words to digits, stop-words
   dropped), with fuzzy matching at 0.85 and manual review of every fuzzy hit.
3. **Wikipedia (coordinates, 59 of 309 sites).** For sites Wikidata missed
   (prototype/research reactors, plants under construction, renamed sites):
   targeted page searches plus `prop=coordinates`, with the page title recorded
   in `coord_ref`. Every match was checked against the PRIS unit names at that
   site (e.g. PRIS site "NEBRASKA" is the Hallam plant, not Fort Calhoun;
   "GUANGDONG" is Daya Bay, not Taishan; "Changtable island" is Xiapu).

## Fields

`reactor_name` (PRIS unit name), `plant_name` (PRIS site name), `country`,
`country_code`, `latitude`, `longitude`, `status` (operating / under construction /
permanently shut down), `pris_status` (raw PRIS status), `capacity_mwe` (net
electrical capacity, MWe), `reactor_type` (PRIS type code), `grid_year` (year of
first grid connection), `pris_id`, `site_id`, `coord_source` (wikidata/wikipedia),
`coord_ref` (matched plant name or page title), `source_url`.

## Gaps and caveats

- **Coordinates are site-level, not unit-level.** PRIS publishes no coordinates
  at all; every coordinate comes from Wikidata/Wikipedia. Units at one plant
  share one point. This is standard for this kind of map but worth one line on
  the map ("points are plant locations").
- **Coordinate precision varies.** Most are the plant's published coordinates.
  A few are approximate by necessity: KNK II and MZFR (Karlsruhe research
  centre, exact building coords from Wikidata), JPDR (Tokai site, exact item
  coords from Wikidata), and the floating plant Akademik Lomonosov at Pevek
  (berth coordinates). The KIT campus coords were NOT used for KNK/MZFR (they
  are ~10 km off); exact building coords were used instead.
- **Taiwan's 6 units are listed under China** in PRIS (unit names carry
  "(Taiwan, China)"). They are counted under China above. If the map labels
  Taiwan separately, split on `reactor_name` containing "Taiwan".
- **North Korea is absent.** PRIS covers civilian power reactors only; the
  Yongbyon reactor is not in PRIS and is not in this file.
- **grid_year is blank for 71 rows**, all under construction (no grid connection
  yet). Five under-construction rows carry planned future grid years as recorded
  by PRIS (Angra-3 2033, Kursk 2-2 2028, Kursk 2-3 2031, Leningrad 2-3 2030,
  Leningrad 2-4 2032). These are PRIS's planned dates, not actual connections.
- **Mochovce-4** is listed by PRIS as Operational with a grid date of
  2026-10-15. That is PRIS's own record as pulled Dec 1, 2026; verify before
  publishing if it matters.
- **No research/test reactors.** PRIS is power reactors only. Research reactors
  (e.g. university TRIGAs) are a different dataset and are not in this file.
- **Names use PRIS spelling.** E.g. "CHORNOBYL" (not Chernobyl), "RIVNE"
  (not Rovno), "ZAPORIZHZHIA". The map may want display-name cleanup.
- **Freshness.** PRIS updates continually; counts are as of Dec 1, 2026.
  Re-pull `reactor/reactors-by-code/{cc}` per country to refresh.
