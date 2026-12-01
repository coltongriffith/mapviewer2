# Uranium mines — nuclear fuel cycle map dataset

Compiled 1 Dec 2026 by four parallel researchers (Kazakhstan/Uzbekistan, Canada/USA, Australia/Africa, Russia/China/rest of world). Every row has coordinates and a source URL. No coordinates were invented; low-confidence rows state the proxy used.

## File

`uranium-mines.csv` — columns: name, country, latitude, longitude, status, production_tU_per_year, operator, source_url, confidence, type, notes.

## Counts

- **Total rows: 170** (167 mines, 2 mills, 1 processing plant)
- **By status:** operating 78, closed 45, development 35, care-and-maintenance 12
  - Operating mines only: 75 (the 78 includes Key Lake Mill, White Mesa Mill and Hobson processing plant, all flagged type=mill/plant)
- **By confidence:** high 95, medium 25, low 50
- **Countries: 30**
- **Rows with a production figure: 94** (mostly 2024 WNA figures; some 2022, some nominal capacity, some EIA 2025)

## Counts by country

| Country | Total | Operating | Closed | Development | Care-and-maintenance |
|---|---|---|---|---|---|
| Uzbekistan | 23 | 22 | 0 | 1 | 0 |
| Kazakhstan | 22 | 17 | 1 | 3 | 1 |
| Canada | 22 | 4* | 12 | 5 | 1 |
| USA | 19 | 8* | 2 | 2 | 7 |
| Australia | 16 | 3 | 5 | 7 | 1 |
| China | 8 | 4 | 2 | 2 | 0 |
| Namibia | 7 | 3 | 0 | 3 | 1 |
| Niger | 6 | 1 | 1 | 3 | 1 |
| India | 5 | 5 | 0 | 0 | 0 |
| Russia | 4 | 3 | 0 | 1 | 0 |
| Czech Republic | 4 | 0 | 4 | 0 | 0 |
| Gabon | 3 | 0 | 3 | 0 | 0 |
| Ukraine | 3 | 2 | 0 | 1 | 0 |
| France | 3 | 0 | 3 | 0 | 0 |
| Brazil | 3 | 1 | 1 | 1 | 0 |
| Argentina | 3 | 0 | 2 | 1 | 0 |
| South Africa | 2 | 1 | 0 | 1 | 0 |
| Germany | 2 | 0 | 2 | 0 | 0 |
| Spain | 2 | 0 | 1 | 1 | 0 |
| Romania | 2 | 0 | 2 | 0 | 0 |
| Mongolia | 2 | 0 | 1 | 1 | 0 |
| Malawi | 1 | 1 | 0 | 0 | 0 |
| DR Congo | 1 | 0 | 1 | 0 | 0 |
| Portugal | 1 | 0 | 1 | 0 | 0 |
| Bulgaria | 1 | 0 | 1 | 0 | 0 |
| Finland | 1 | 1 | 0 | 0 | 0 |
| Iran | 1 | 1 | 0 | 0 | 0 |
| Pakistan | 1 | 1 | 0 | 0 | 0 |
| Tanzania | 1 | 0 | 0 | 1 | 0 |
| Botswana | 1 | 0 | 0 | 1 | 0 |

\* Canada operating includes Key Lake Mill; USA operating includes White Mesa Mill and Hobson plant. USA care-and-maintenance includes 4 standby ISR operations, 2 care-and-maintenance and 1 restoration (Crow Butte).

## Production context (WNA, 2024, world 60,213 tU)

Kazakhstan 23,270 tU; Canada 14,309; Namibia 7,333; Australia 4,598; Uzbekistan 5,200; Russia 2,738; China 1,600 (est.); India 500 (est.); Niger 962; Ukraine 288 (est.); USA 260; South Africa ~200 (est.); Brazil in "Others" 155.

## Sources used

- World Nuclear Association, World Uranium Mining Production (updated 23 Oct 2026): https://world-nuclear.org/information-library/nuclear-fuel-cycle/mining-of-uranium/world-uranium-mining-production
- WNA country profiles: Kazakhstan, Uzbekistan, Namibia, Niger, South Africa, Russia, Czech Republic, Spain, Mongolia, Uranium in Africa
- Wikipedia: List of uranium mines, List of uranium projects, List of mines in Saskatchewan, List of uranium mines in Canada, Uranium mining in Australia, Uranium mining in France, plus individual mine pages
- Mindat and PorterGeo locality pages (precise mine coordinates)
- USGS Mineral Commodity Summaries and Mineral Industry yearbooks (Brazil 2024)
- US Energy Information Administration, Domestic Uranium Production Report (annual/quarterly ISL table)
- Canadian Nuclear Safety Commission, Uranium mines and mills
- Company and technical-report sources: Kazatomprom, Cameco, Orano, Paladin, Boss Energy, Deep Yellow, Lotus Resources, Global Atomic, Energy Fuels, Ur-Energy, enCore Energy, NexGen, Denison, IsoEnergy, Navoiyuran, Terrafame, INB, CNEA (Argentina)
- WISE-Uranium country pages; NuclearChain facility pages (used for coordinates only at low confidence — 1-decimal rounded)
- Yellowcake Analytics US mines pages

## Gaps — mines verified as real but not located (do not plot)

About 39 named entries/groups. The biggest gaps are US ISR operations and Indian mines.

**Kazakhstan/Uzbekistan (8):** Grachev / Vostok / Zvezdnoye (RU-1, Stepnogorsk), Kazakhstan, closed 2015; Melovoye / Aktau (Mangyshlak), Kazakhstan, closed 1994; Jusandalinskoye / Ulytau, Kazakhstan, exploration; Qizilkok, Uzbekistan, operating (commercial production Apr 2026, 1,200 tU/yr capacity); South Djengeldi, Uzbekistan, development; North Djengeldi, Uzbekistan, exploration; Arnasay, Uzbekistan, newly identified deposit; Chauly (Krasnogorsk), Uzbekistan, formerly mined.

**Canada/USA (13):** Lance — Ross CPP, USA, operating ISR (suspended Nov 2026 after a cyber incident); Burke Hollow, USA, operating ISR (production began Apr 2026); Reno Creek, USA, permitted/licensed; Moore Ranch, USA, permitted/licensed; Sweetwater Mill / Sweetwater ISR, USA, standby; Shootaring Canyon Mill, USA, standby; Kingsville Dome, USA, reclamation; Palangana, USA, standby; Goliad, USA, permitted; Hansen / Taylor Ranch, USA, development; Rayrock (NWT), Canada, closed 1957–59; Elliot Lake minor mines (Buckles, Can-Met/Stanrock, Lacnor, Milliken, Spanish American, Agnew Lake), Canada, closed; Bancroft minor mines (Bicroft, Greyhawk, Dyno, Fission), Canada, closed.

**Australia/Africa (11):** Ezulwini / Cooke, South Africa, closed / care-and-maintenance; Palabora (Phalaborwa), South Africa, closed as uranium by-product; Samphire, Australia, development; Junction Dam, Australia, development; Gould's Dam / Jasons, Australia, development; Koongarra, Australia, development blocked; Manyingee, Oobagooma, Carley Bore, Australia, exploration/development; Omahola, Namibia, exploration/development; Koppies, Marenica, Tubas, Namibia, exploration/development. (Mkuju River, Tanzania and Letlhakane, Botswana were unlocated by the Africa researcher but located with coordinates by the rest-of-world researcher, so they are in the CSV. Madagascar has no uranium mine ever operated and is correctly excluded.)

**Russia/China/rest of world (7):** Bagjata, India, operating; Mohuldih, India, operating; Banduhurang, India, operating; Aprelskoye, Ukraine, development; 712 Uranium Mine and Chenxian, China, closed. (Nisa, Portugal is a resource, not a mine, and Laguna Salada, Argentina had no coordinate found; both excluded.)

## Caveats for the map

- **Do not sum the production column.** Figures mix years (mostly 2024 WNA, some 2022, some nominal capacity for China, some EIA 2025 lb U3O8 converted for the US). Combined figures (Akdala + South Inkai, Moinkum + Tortkuduk, South Moinkum + Kanzhugan, Beverley + Four Mile, McArthur River + Key Lake) appear once, on the combined row.
- **50 low-confidence rows.** Mostly Uzbekistan town proxies (many Directorate #5 and Southern directorate mines share identical town coordinates) and Kazakhstan ISL field proxies. Plot these as regional pins only, and consider collapsing the Uzbekistan town clusters into one pin per town with a count, since 8–10 rows share a single point.
- **Status disputes, re-check before publishing:** Sugraly (Uzbekistan) — WNA says closed, Navoiyuran lists operating; Semizbay (Kazakhstan) — WNA shows zero production since 2019, a 2026 Ministry list shows it mined; Smith Ranch-Highland (USA) — EIA says operating, Cameco says production suspended; Smolinskoye (Ukraine) — closure was planned for end-2023 but WNA's 2026 profile still lists it; Caetité (Brazil) — intermittent / care-and-maintenance in recent years.
- **US status is fluid.** Treat US status as of Q2–Q3 2026 and re-check before publishing.
- **Husab coordinates:** Wikipedia's infobox value (-22.7667, 14.5167) conflicts with every other source; PorterGeo's (-22.5611, 15.0572) is used.
- **Central/West Mynkuduk and Kharasan 2 (Kazakhstan):** NuclearChain 1-decimal coordinates sit ~100 km from where the ore fields are described; basin-level only.
- **Ordos ISL demo (China):** coordinates come from an Instagram post; treat as provisional.
- **Grants, NM / Colorado Plateau legacy mines:** only one representative point (Ambrosia Lake, Section 12). A complete legacy layer needs USGS MRDS bulk data, not individual web searches.
- **Inkai 3 vs Inkai sites 1–3:** separate blocks sharing one point; the development row is a distinct wholly-owned block.
- **Etango and Madaouela coordinates** are EIS-boundary centroid / approximate; flagged low.
- **Count note:** the Australia/Africa researcher reported 34 located rows, but their tables contain 36 rows (9 operating + 13 closed/care-and-maintenance + 14 development). The CSV count (36 for that region, 170 total) is authoritative; the file was validated by script (170 rows, all with coordinates, sources and status).
