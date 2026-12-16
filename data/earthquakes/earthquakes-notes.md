# Earthquakes dataset notes ("Every big earthquake on one map")

Fetch date: 2026-12-01 (UTC), from this machine via curl through the agent proxy. All data below was downloaded, not typed from memory.

## Files

- `earthquakes.csv` - 14,494 rows, every earthquake magnitude 6.0+ worldwide, 1900-01-01 to 2026-11-30 (UTC), oldest first. Columns: time (UTC ISO), latitude, longitude, depth_km, magnitude, mag_type, place, usgs_id, source_url, deaths, deaths_source. About 2.4 MB. Flags for M7+ and M8+ are not stored as columns; filter on `magnitude` (>=7, >=8). 1,621 rows are M7+, 100 are M8+.
- `plate-boundaries.geojson` - 241 LineString boundary segments (PB2002), 226 KB.
- `earthquakes-notes.md` - this file.

## Exact queries

USGS ComCat FDSN event API (split into four time slices to stay under the 20,000-row limit; every slice returned HTTP 200, rows de-duplicated by id, no duplicates found):

1. https://earthquake.usgs.gov/fdsnws/event/1/query?format=csv&minmagnitude=6&starttime=1900-01-01&endtime=1960-01-01&orderby=time-asc (5,337 rows)
2. same, starttime=1960-01-01&endtime=1990-01-01 (3,681 rows)
3. same, starttime=1990-01-01&endtime=2010-01-01 (3,120 rows)
4. same, starttime=2010-01-01&endtime=2026-12-01 (2,426 rows)

Cross-check: https://earthquake.usgs.gov/fdsnws/event/1/count?minmagnitude=6&starttime=1900-01-01&endtime=2026-12-01 returned 14564; the four slices sum to 14,564. Filtering to `type=earthquake` with a magnitude gives the 14,494 rows in the CSV (the 70 dropped rows are USGS-typed `nuclear explosion` (69) and `explosion` (1), which show up in a magnitude search and are not earthquakes).

NOAA NCEI Significant Earthquake Database (HazEL hazard-service API), used only for deaths:
https://www.ngdc.noaa.gov/hazel/hazard-service/api/v1/earthquakes?minYear=1900&itemsPerPage=200&page=1 ... page=21 (4,095 records; 1,670 have a death count and a usable date and location). The API caps itemsPerPage at 200.

Plate boundaries: https://raw.githubusercontent.com/fraxen/tectonicplates/master/GeoJSON/PB2002_boundaries.json (copied unchanged; md5 1defd337a168463218b5dff94cf25dcc). 241 segments: 65 tagged "subduction", the rest untyped. The properties give plate pair names (PlateA/PlateB). Plate polygons and orogens exist in the same repo but were not fetched.

## Row counts

By magnitude band (as reported by USGS, so a 5.95 listed as 6.0 stays in):

| Band | Rows |
|---|---|
| M6.0-6.9 | 12,873 |
| M7.0-7.9 | 1,521 |
| M8.0+ | 100 |
| Total | 14,494 |

By decade:

| Decade | M6-6.9 | M7-7.9 | M8+ | Total |
|---|---|---|---|---|
| 1900s | 202 | 141 | 7 | 350 |
| 1910s | 552 | 122 | 10 | 684 |
| 1920s | 859 | 101 | 6 | 966 |
| 1930s | 958 | 109 | 6 | 1073 |
| 1940s | 845 | 109 | 10 | 964 |
| 1950s | 1212 | 81 | 7 | 1300 |
| 1960s | 1141 | 116 | 10 | 1267 |
| 1970s | 972 | 115 | 6 | 1093 |
| 1980s | 1147 | 106 | 4 | 1257 |
| 1990s | 1376 | 148 | 6 | 1530 |
| 2000s | 1442 | 130 | 13 | 1585 |
| 2010s | 1333 | 149 | 11 | 1493 |
| 2020s (to 2026-11-30) | 834 | 94 | 4 | 932 |

## Largest 10 (by magnitude)

| # | Time (UTC) | Mag | Place (USGS wording) | Deaths (NOAA, if matched) | USGS id |
|---|---|---|---|---|---|
| 1 | 1960-05-22T19:11:20.000Z | 9.5 mw | 1960 Great Chilean Earthquake (Valdivia Earthquake) | 2226 | official19600522191120_30 |
| 2 | 1964-03-28T03:36:16.000Z | 9.2 mw | The 1964 Prince William Sound, Alaska Earthquake | 139 | official19640328033616_30 |
| 3 | 2004-12-26T00:58:53.450Z | 9.1 mw | 2004 Sumatra - Andaman Islands Earthquake | 227899 | official20041226005853450_30 |
| 4 | 2011-03-11T05:46:24.120Z | 9.1 mww | 2011 Great Tohoku Earthquake, Japan | 18423 | official20110311054624120_30 |
| 5 | 1952-11-04T16:58:30.000Z | 9 mw | 89 km ESE of Petropavlovsk-Kamchatsky, Russia | 10000 | official19521104165830_30 |
| 6 | 1906-01-31T15:36:10.000Z | 8.8 mw | 1906 Ecuador-Colombia Earthquake | 1000 | official19060131153610_30 |
| 7 | 2010-02-27T06:34:11.530Z | 8.8 mww | 2010 Maule, Chile Earthquake | 558 | official20100227063411530_30 |
| 8 | 2025-07-29T23:24:52.483Z | 8.8 mww | 2025 Kamchatka Peninsula, Russia Earthquake | 1 | us6000qw60 |
| 9 | 1965-02-04T05:01:22.000Z | 8.7 mw | 1965 Western Aleutian Islands (Hawadax/Rat Islands) Earthquake |  | official19650204050122_30 |
| 10 | 1946-04-01T12:29:01.000Z | 8.6 mw | The 1946 Unimak Island, Alaska Earthquake | 168 | official19460401122901_30 |

Note: M9.0 for Kamchatka 1952, M9.1 for Sumatra 2004 and Tohoku 2011 are USGS preferred values. Ties and near-ties (the 8.6s) are ordered arbitrarily by the sort.

## Deaths (joined from NOAA)

1023 of 14,494 rows carry a death figure, and the rest are blank. Blank means "not matched or not recorded", not "zero". Method: NOAA events with a death count were matched to USGS M6+ events only when exactly one USGS event fell within 20 minutes and 250 km of the NOAA origin time and place and within 1.0 magnitude units (for NOAA records with no hour, the same UTC day within 300 km). Where several USGS events qualified, the match was accepted only if one was within 3 minutes while the others were more than 10 minutes away, or if one candidate was within 0.3 of NOAA's magnitude and at least 0.5 higher than all other candidates. Each USGS event can take at most one NOAA record. The value used is NOAA `deathsTotal` (falls back to `deaths`), which includes deaths from secondary effects such as tsunamis, so 2004 Sumatra and 2011 Tohoku include tsunami deaths. NOAA gives estimates, some are rough or disputed, and the figures differ from other sources (for example 1960 Chile is 2,226 here but other sources give higher totals).

Deadliest matched quakes:

| Date | Mag | Place | Deaths (NOAA) |
|---|---|---|---|
| 2010-01-12 | 7 | 10 km SE of Léogâne, Haiti | 316,000 |
| 1976-07-27 | 7.5 | 17 km NE of Penguanzhuang, China | 242,769 |
| 1920-12-16 | 7.94 | 125 km E of Baiyin, China | 235,502 |
| 2004-12-26 | 9.1 | 2004 Sumatra - Andaman Islands Earthquake | 227,899 |
| 1948-10-05 | 7.15 | 14 km N of Ashgabat, Turkmenistan | 110,000 |
| 1923-09-01 | 7.96 | 5 km SSE of ?iso, Japan | 105,385 |
| 2008-05-12 | 7.9 | 58 km W of Tianpeng, China | 87,652 |
| 1908-12-28 | 7.09 | The 1908 Messina, Italy Earthquake and Tsunami | 80,000 |
| 2005-10-08 | 7.6 | 21 km NNE of Muzaffar?b?d, Pakistan | 76,213 |
| 1970-05-31 | 7.9 | 34 km SW of Chimbote, Peru | 66,794 |

Known gaps:
- 84 deadly NOAA events with magnitude 6 or more found no unique USGS match and were left out (mostly small, old events whose USGS magnitude is below 6.0 or whose location differs, e.g. Andizhan 1902, Malazgirt 1903, Taiwan 1935).
- Venezuela 2026-06-24: USGS lists two events 33 seconds apart (M7.2 and M7.5), NOAA lists one record with 6,509 deaths. It is ambiguous, so neither row carries the figure. If the page mentions it, say it was a doublet. I could not independently verify the NOAA figure.
- Deaths from earthquakes below M6.0 are not in this dataset at all (some are deadly).
- Totals across rows (about 2.49 million matched deaths) should not be presented as the all-time earthquake death toll.

## Region coverage

USGS `place` is free text, not a country field. Counting the text after the last comma (so "Alaska", "region" names and some ocean areas appear as their own entries) gives the top 30:

| Place suffix | Rows |
|---|---|
| Indonesia | 1281 |
| Japan | 1136 |
| Papua New Guinea | 989 |
| Russia | 790 |
| Alaska | 739 |
| Philippines | 622 |
| Vanuatu | 575 |
| Chile | 507 |
| Tonga | 485 |
| Solomon Islands | 393 |
| Mexico | 390 |
| China | 274 |
| New Zealand | 270 |
| Taiwan | 230 |
| Peru | 220 |
| South Sandwich Islands region | 203 |
| Kermadec Islands region | 168 |
| Japan region | 160 |
| south of the Fiji Islands | 139 |
| Greece | 133 |
| Fiji | 118 |
| Argentina | 117 |
| New Caledonia | 116 |
| Panama | 110 |
| India | 110 |
| Fiji region | 107 |
| Iran | 102 |
| central Mid-Atlantic Ridge | 100 |
| Canada | 99 |
| Afghanistan | 98 |

The pattern follows the Pacific Ring of Fire (Indonesia, Japan, Papua New Guinea, Russia/Kamchatka-Kurils, Alaska, Philippines, Vanuatu, Chile, Tonga, Solomon Islands, Mexico), with the Alpine-Himalayan belt (China, Greece, India and others) further down. Early records (pre-1960s) have place text such as "Southern Sumatra, Indonesia" or event names ("1906 Ecuador-Colombia Earthquake"). A proper country field was not requested and is not included; a page that needs one should do a point-in-polygon step against an open country boundary file.

## Caveats

- Completeness: the global catalogue is only reliably complete for M6.0+ from about the 1960s (before the worldwide seismograph network, 1963). Before about 1960 M6.0-6.9 events are under-counted, especially in remote ocean and southern hemisphere areas. The number of rows per year shows this: 1900: 13, 1901: 17, 1902: 12, 1903: 14, 1904: 21, 1905: 56, 1906: 78, 1907: 65, 1908: 30, 1909: 44 for 1900-1909, versus about 100 to 170 per year from the 1920s onward. M7+ is more complete but still not guaranteed before 1930, and the 1900 to 1904 drop is a catalogue effect, not a quiet period. Do not draw "earthquakes are increasing" conclusions from the decade table.
- Magnitude types are mixed: mw 8533, mww 2111, mwc 1590, mwb 924, ms 797, mb 413, mB 59, ml 34, uk 7, mh 5, md 5, mj 4, fa 4, mfa 3, mwr 3, Mw 1, mint 1. Mostly moment magnitude (mw, mww, mwc, mwb) after 1976; early records (ids starting `official`, `iscgem`, etc.) carry reconstructed magnitudes from historical catalogues, with uncertainty of a few tenths. A magnitude can differ between catalogues. Magnitudes in the CSV have up to two decimals, as published.
- Preferred values change: USGS "reviewed" events can be revised later. This is a snapshot of 2026-12-01. Events in the last weeks of November 2026 may still be updated.
- Early locations can be off by tens of kilometres; 103 rows have a blank depth (mostly old events).
- Aftershocks and doublets are separate rows (for example Haiti 2010-01-12 has an M7.0 and an M6.0 seven minutes later). A page that counts "big earthquakes" is counting events, not sequences.
- Some old `place` strings contain "?" where the source text had a non-ASCII character (e.g. "?iso", Japan). Fix by hand if shown on the page.
- `usgs_id` values for early events look like `official19600522191120_30`; the event pages still resolve via source_url.
- Tectonic plate data is a 2003 model (Bird, PB2002) converted by a third party; boundaries are approximate and the GeoJSON segments are split at the antimeridian.

## Licences

- USGS earthquake data: US Government work, public domain. Citation (requested, not required): U.S. Geological Survey, Earthquake Hazards Program, ComCat, https://earthquake.usgs.gov/data/comcat/ , retrieved 2026-12-01.
- NOAA NCEI Significant Earthquake Database: US Government data, open and free to use. Citation: National Geophysical Data Center / World Data Service (NGDC/WDS): NCEI/WDS Global Significant Earthquake Database. NOAA National Centers for Environmental Information. doi:10.7289/V5TD9V7K (DOI quoted from memory; verify it resolves). I did not find a separate licence statement through the API itself, so this rests on NOAA's general open-data policy; check https://www.ngdc.noaa.gov/hazard/ before publishing if strict wording matters.
- Plate boundaries: Peter Bird (2003), "An updated digital model of plate boundaries", Geochemistry Geophysics Geosystems 4(3), 1027, doi:10.1029/2001GC000252; GeoJSON conversion by Hugo Ahlenius (Nordpil) and csterling, repo https://github.com/fraxen/tectonicplates. Licence: Open Data Commons Attribution License (ODC-By) 1.0, https://opendatacommons.org/licenses/by/1.0/ (stated in the repo README.md and LICENSE.md). Redistribution is allowed with attribution, so the file is included; the page must credit Peter Bird, Hugo Ahlenius and Nordpil.
