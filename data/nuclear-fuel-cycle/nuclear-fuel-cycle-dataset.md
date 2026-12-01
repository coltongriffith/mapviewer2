# Nuclear fuel cycle dataset (Dec 1, 2026)

Viral map: the full nuclear fuel cycle, mine to reactor to waste, on one map. Four agents gathered the data in parallel; every row verified by script to have valid coordinates and a source.

## Totals: 1,029 mappable points

| Leg | Rows | File |
|---|---|---|
| Uranium mines | 170 (78 operating, 45 closed, 35 development, 12 care-and-maintenance) across 30 countries | uranium-mines.csv |
| Reactors | 739 (440 operating, 76 under construction, 223 permanently shut down) across 38 countries, 309 sites | reactors.csv |
| Midstream (enrichment, conversion, mills) | 76 (26 enrichment, 12 conversion, 38 mills; 49 operating, 17 closed, 5 suspended, 2 planned, 3 uncertain) | midstream.csv |
| Waste (repositories + interim storage) | 44 (20 geological repositories, 24 interim storage; 27 operating, 4 under construction, 3 planned, 3 proposed, 5 cancelled, 2 closed) across 20 countries | waste.csv |

Supporting files: site_coordinates.csv (309 reactor sites), reactors_pris_raw.json (verbatim PRIS dump), plus a notes file per leg (uranium-mines-notes.md, reactors-notes.md, midstream-notes.md, waste-notes.md).

## Sources
- Reactors: IAEA PRIS (portal API, reverse-engineered; cross-checked against PRIS world statistics, exact match 419/76/21), coordinates from Wikidata (250 sites) and Wikipedia (59 sites). PRIS publishes no coordinates.
- Mines: WNA production tables and country profiles, Wikipedia, Mindat/PorterGeo, USGS, US EIA, CNSC, company disclosures (Kazatomprom, Cameco, Orano, Paladin, Boss, Deep Yellow, Lotus, Energy Fuels, Ur-Energy, enCore, NexGen, Denison, Navoiyuran).
- Midstream: WNA enrichment/conversion/world-mining pages, NuclearChain, Wikipedia, Mindat, US EPA/NRC, US EIA, company disclosures.
- Waste: Wikipedia, WNA country profiles, national agencies (Posiva, SKB, Andra, NWMO, Nagra, US DOE, BGE/BGZ, Orano, NDA, COVRA, JNFL, Energoatom, Enresa), IAEA/INIS/NRC documents, World Nuclear News.

## Headline facts (kept honest)
- No commercial spent-fuel/high-level-waste repository in the world is routinely emplacing waste yet. Onkalo (Finland) got the world's first operating licence on 22 Oct 2026 but first disposal had not begun.
- Reactors: 440 operating, 76 under construction, 223 shut down. Cross-checked exactly against PRIS world statistics.

## Biggest gaps (v2 work)
- Mines: about 39 verified-but-unlocated entries (US ISR operations, India Bagjata/Mohuldih/Banduhurang, Uzbekistan Qizilkok/South Djengeldi, legacy Grants NM district). 50 low-confidence rows are town/field proxies, mostly Uzbekistan clusters sharing town coordinates; consider collapsing to one pin per town.
- Midstream: Kazakhstan ISL thin (only Inkai and Tortkuduk-Moinkum; ~8 more operating ISL plants missing); Uzbekistan ISL entirely absent; 28 of 38 mill rows have no verified capacity; SOMAIR/COMINAK share the Arlit town pin; Iran (Natanz/Fordow/Isfahan) genuinely unresolved after June 2025, flagged uncertain.
- Reactors: coordinates are site-level not unit-level; Taiwan's 6 units listed under China in PRIS; North Korea absent; research/test reactors excluded; names use PRIS spelling (CHORNOBYL, RIVNE, ZAPORIZHZHIA) and want display cleanup.
- Waste: no site selected yet for UK, Japan, South Korea, Germany, Czech Republic, Spain, Belgium HLW, India, Ukraine, Netherlands; on-site interim storage at individual reactors out of scope by design; three rows are underground research labs not repositories (Beishan, Yeniseisky, HADES), flagged in notes.

## Caveats for the map
- Do not sum the mines production column (mixed years and bases; combined figures appear once).
- Do not sum midstream capacities across types.
- Waste: label operating vs planned vs proposed honestly; the map's honest headline is that no HLW repository is emplacing yet.
- Uranium mines: status disputes on Sugraly, Semizbay, Smith Ranch-Highland, Smolinskoye; Husab Wikipedia coordinates were wrong, PorterGeo used instead; Ordos ISL demo coordinates come from an Instagram post, provisional.

## Next step
Build the map from these four CSVs in ExplorationMaps. Suggested framing: "The full nuclear fuel cycle, every mine, reactor, enrichment plant and waste site on one map" with the chain as the story.
