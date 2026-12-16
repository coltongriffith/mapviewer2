# Midstream leg: nuclear fuel cycle map (enrichment, conversion, mills)

Compiled Dec 1, 2026. Data file: `midstream.csv` (76 rows). Coordinates are WGS-84 decimal degrees. `coord_confidence` is high (site/facility-level coordinates from Wikipedia, Mindat, EPA/NRC documents or technical reports), medium (nearest-town or district-level proxy), or low (rounded, county-level or proxy coordinates; treat the pin as approximate).

## Counts

### By facility type
| Type | Rows |
|---|---|
| Enrichment | 26 |
| Conversion | 12 |
| Mill (incl. ISL/ISR plants) | 38 |
| **Total** | **76** |

### By status
| Status | Enrichment | Conversion | Mill | Total |
|---|---|---|---|---|
| Operating | 15 | 9 | 25 | 49 |
| Closed | 7 | 2 | 8 | 17 |
| Suspended (care and maintenance / standby) | 0 | 0 | 5 | 5 |
| Planned | 2 | 0 | 0 | 2 |
| Uncertain | 2 | 1 | 0 | 3 |

### By country
| Country | Enrichment | Conversion | Mill | Total |
|---|---|---|---|---|
| United States | 7 | 2 | 11 | 20 |
| Russia | 4 | 2 | 3 | 9 |
| China | 3 | 3 | 1 | 7 |
| Canada | 0 | 1 | 4 | 5 |
| France | 2 | 2 | 0 | 4 |
| Australia | 0 | 0 | 4 | 4 |
| India | 0 | 0 | 3 | 3 |
| Namibia | 0 | 0 | 3 | 3 |
| Iran | 2 | 1 | 0 | 3 |
| United Kingdom | 2 | 1 | 0 | 3 |
| Brazil | 1 | 0 | 1 | 2 |
| Kazakhstan | 0 | 0 | 2 | 2 |
| Niger | 0 | 0 | 2 | 2 |
| Argentina | 1 | 0 | 1 | 2 |
| Netherlands | 1 | 0 | 0 | 1 |
| Germany | 1 | 0 | 0 | 1 |
| Japan | 1 | 0 | 0 | 1 |
| South Africa | 1 | 0 | 0 | 1 |
| Ukraine | 0 | 0 | 1 | 1 |
| Malawi | 0 | 0 | 1 | 1 |
| Czech Republic | 0 | 0 | 1 | 1 |

## Sources used
- World Nuclear Association, "Uranium Enrichment" (world-nuclear.org, updated Dec 1, 2026): the enrichment facility list and most SWU capacities.
- World Nuclear Association, "Conversion and Deconversion" (updated Oct 23, 2026): the conversion facility list and capacities.
- World Nuclear Association, "World Uranium Mining" and country profiles: mill list and verified capacities (Key Lake 11,350 t U3O8/yr licensed, McClean Lake 10,900 t U3O8/yr licensed, Yining 920 tU/yr).
- NuclearChain (nuclearchain.net/fuel/enrichment, /fuel/conversion, facility pages): cross-check of facility lists; coordinates for Dalur (56.0, 63.0, rounded), Tortkuduk-Moinkum (43.8, 69.1, rounded), Yining (43.9, 81.3, rounded, superseded by Mindat deposit coords).
- Wikipedia (individual mine/plant articles): site coordinates for Tricastin, Paducah, Portsmouth, K-25, Valindaba, Fordow, Springfields, Key Lake, McClean Lake, Rossing, Langer Heinrich, Tummalapalle, Kayelekera, Beverley, Honeymoon, Smith Ranch-Highland, Rabbit Lake, Inkai.
- Mindat.org: Khiagda deposit (53.6564, 112.7017), Yining/Kuji'ertai deposit (43.5933, 80.9936), Husab (used over the Wikipedia infobox, see flags).
- US EPA / NRC documents: Sweetwater Mill (42.0522, -107.912) and Irigaray/Christensen Ranch (43.8042, -106.0353) coordinates.
- Ur-Energy technical reports / SEC filings: Lost Creek ISR centre (42.1343, -107.8617) and 2.0 Mlbs U3O8/yr licensed capacity.
- US EIA Domestic Uranium Production Report (Q1 2026): Nichols Ranch ISR standby status and 2.0 Mlbs/yr capacity; Irigaray/Willow Creek operating.
- Boss Energy disclosures via Yellowcake Analytics / ASX (Aug 2026): Honeymoon restarted April 2024, first production 2024, commercial production Jan 1 2025, FY2026 1.407 Mlbs drummed, nameplate 3.3 Mlbs U3O8/yr (~1,270 tU).
- Nuclear Atlas (nuclearatlas.ch): Tortkuduk-Moinkum licensed capacity 4,000 tU/yr, first production 2005.
- TopoQuest: Nichols Ranch locale (43.6914, -106.0278).
- Geocoder (HERE/Zenrin) for nearest-town proxies where no published site coordinates exist: Alta Mesa, Hobson, Lance (Moorcroft proxy), Arlit, Rozna, San Rafael, Canon City, Elliot Lake, Oak Ridge, Shootaring Canyon, Ranger.

## Scope decisions
- Mills = conventional uranium mills PLUS major in-situ leach / in-situ recovery (ISL/ISR) central processing plants, labelled ISL/ISR in the name. Kazakhstan ISL is represented by the two largest operations only (Inkai, Tortkuduk-Moinkum); the other Kazakh ISL plants (Karatau/Budenovskoye, Akbastau, Zarechnoye, Kharasan, etc.) are a known gap, see below.
- Excluded: Blind River Refinery (Cameco; refines U3O8 to UO3, not a mill or a conversion plant). Deconversion plants (Orano Tricastin, Portsmouth/Paducah DUF6, Urenco Capenhurst ChemPlants, Zelenogorsk W-ECP) are a possible add-on, not in this file.
- Military-only enrichment excluded (Kahuta, Pakistan; Rattehalli, India).
- Natanz, Fordow and Isfahan are marked "uncertain": their status after the June 2025 strikes is unresolved in public sources, and Natanz/Fordow nominal capacities (60 / 18 tSWU/yr) are pre-strike figures.
- Centrus American Centrifuge Plant (Piketon) is listed as operating with no SWU capacity: it is a HALEU demonstration cascade (16 centrifuges), not a commercial-scale plant.

## Flags and discrepancies
- Conversion capacity conflict: WNA's 2025 table gives Lanzhou + Hengyang a combined 15,000 tU/yr licensed capacity, conflicting with the older split figures used here (Lanzhou 5,000; Hengyang 3,000). Flag for a re-check.
- Enrichment capacity ranges: Lanzhou 4,100-4,600 tSWU/yr (file uses 4,600); Emeishan 3,700-4,200 (file uses 4,200); Natanz 48-60 (file uses 60); Fordow 11-18 (file uses 18).
- Husab coordinates: Wikipedia's infobox (-22.76667, 14.51667) conflicts with Mindat (-22.57769, 15.05325) and PorterGeo ("7 km south of Rossing"). File uses Mindat, medium confidence.
- SOMAIR (Arlit) and COMINAK (Akouta) share the Arlit town pin (18.73646, 7.38531). Akouta is about 10 km south of Arlit; the COMINAK pin needs a site-level fix and currently overlaps SOMAIR on the map.
- Jaduguda and Turamdih pins are Jamshedpur-area geocoder matches (low confidence); both need site-level verification.
- Lance ISR pin is the nearest town (Moorcroft, WY), low confidence.
- Alta Mesa pin is the Brooks County centroid, low confidence.
- Dalur and Tortkuduk-Moinkum pins are rounded to 0.1 degrees (nuclearchain), low confidence.
- Diwopu (Plant 404) pin is Jiuquan city, low confidence; the plant is at Diwopu, some distance from Jiuquan.
- Kayelekera is marked suspended; Lotus Resources has a restart underway (ministerial site visit Nov 2026). Re-check status before publishing.
- Lance (Peninsula Energy) is marked operating on the basis of its 2024-25 restart; the exact restart/production date was not verified in this pass.
- Honeymoon status corrected from the stale "care and maintenance" in Wikipedia-derived sources: Boss Energy restarted it in April 2024 and it is producing.
- Beverley is marked suspended per Wikipedia's Australian uranium mining table; note the Beverley plant also processes ore from the Four Mile deposit.
- Sweetwater Mill never operated commercially; a 2026 BLM plan of operations proposes an ISR project co-located with the mill.
- Most mill capacities are left blank: only Key Lake (9,600 tU), McClean Lake (9,240 tU), White Mesa (3,100 tU), Honeymoon (1,270 tU), Lost Creek (770 tU), Nichols Ranch (770 tU), Khiagda (1,000 tU), Dalur (800 tU), Tortkuduk-Moinkum (4,000 tU) and Yining (920 tU) have sourced figures. Commonly quoted figures for Rossing (~2,500), Husab (~3,400), Langer Heinrich (~2,000), Olympic Dam (~4,500) and Smith Ranch (~2,100) were NOT verified and were left blank rather than guessed.

## Biggest gaps (for a v2 pass)
1. Kazakhstan ISL: only 2 of ~10 operating ISL plants are in the file. Missing: Karatau (Budenovskoye 2), Akbastau (Budenovskoye 1, 3, 4), Kharasan 1 and 2, Zarechnoye, Akdal, Tortkuduk is covered via KATCO, plus Inkai 3 (under construction). Kazatomprom annual reports are the source.
2. Uzbekistan ISL (Navoi Mining and Metallurgy Combinat): several ISL operations (Uchkuduk, Kendyktyube, etc.) not covered at all; coordinates are scarce.
3. China: additional ISL operations beyond Yining (e.g. Shihongtan, Nalinggou/Daying in Inner Mongolia) are poorly documented in English sources.
4. Mill capacities: ~28 of 38 mill rows have no capacity. WNA country pages and company technical reports would fill most of these.
5. Niger: SOMAIR/COMINAK pins need site-level coordinates; SOMAIR's post-nationalisation status (operator TSUMCO SA, created May 2026) needs a re-check.
6. Deconversion plants and the Blind River refinery are a natural add-on layer if the map wants the full "yellowcake to UF6" chain shown.
7. Iran: Natanz/Fordow/Isfahan status and capacity after June 2025 is genuinely unresolved in open sources; keep the "uncertain" flag rather than picking a side.
