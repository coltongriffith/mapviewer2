# Nuclear waste leg — deep geological repositories + major interim storage

Data for the viral "full nuclear fuel cycle" map (mine to reactor to waste). Compiled 1 Dec 2026.
File: `waste.csv` (44 rows, 20 countries). Every row has coordinates, a status, an operator, and a source URL.
Confidence: high = published facility coordinate; medium = plant/site coordinate; low = geocoded from the nearest town, lake, or plant site (good enough for a world-map pin, not for navigation).

## Counts

### By type
- Geological repository: 20
- Interim storage: 24

### By status
| Status | Geological repository | Interim storage | Total |
|---|---|---|---|
| Operating | 7 | 20 | 27 |
| Under construction | 4 | 0 | 4 |
| Planned | 3 | 0 | 3 |
| Proposed | 2 | 1 | 3 |
| Cancelled | 2 | 3 | 5 |
| Closed | 2 | 0 | 2 |
| **Total** | **20** | **24** | **44** |

### By confidence
- High: 9, Medium: 13, Low: 22. Half the pins are low confidence (town-level). Fine at world scale; do not zoom to street level on those.

### By country (top)
- Germany 7 (4 repositories incl. 2 closed, 3 interim), United States 6 (2 repositories, 4 interim), Finland 3, Sweden 3, France 3, Russia 3, Japan 2, Ukraine 2, Belgium 2, China 2. Single entries: Canada, UK, Switzerland, Hungary, South Korea, Argentina, Netherlands, India, Lithuania, Spain.

## The headline fact (do not overstate it)
No commercial spent-fuel / high-level-waste repository in the world is routinely emplacing waste yet. Onkalo (Finland) received the world's first operating licence on 22 Oct 2026, but first disposal had not begun at Dec 2026. The other six operating repositories take low/intermediate waste or transuranic (defence) waste only: Olkiluoto VLJ, Loviisa VLJ, SFR Forsmark, WIPP, Bataapati, Gyeongju. That gap is the story of the map: the world has 440+ reactors and nowhere finished to put the fuel.

## Sources used
- Wikipedia: "Deep geological repository", Onkalo, WIPP, Yucca Mountain, Cigeo, Gorleben, Marcoule, Morris Operation.
- World Nuclear Association country profiles: China nuclear fuel cycle, Russia nuclear fuel cycle, Lithuania, Spain.
- National agencies / operators: Posiva (Finland), SKB (Sweden), Andra (France), NWMO (Canada), Nagra (Switzerland), US DOE, BGE / BGZ (Germany), Orano, NDA / Sellafield Ltd (UK), COVRA (Netherlands), JNFL (Japan), Energoatom (Ukraine), Enresa (Spain).
- IAEA publications (Germany country profile), INIS records (Belgoprocess), US NRC documents (Private Fuel Storage licence), World Nuclear News (MCC Zheleznogorsk, Ukraine CSFSF).
- Cross-checks: NuclearChain facility pages (note: its coordinates are often rounded to 4 decimals and sometimes town-level), Mapcarta / OpenStreetMap for site coordinates (Gorleben TBL, Zwilag, Morris).
- Spot verification done 1 Dec 2026 via reverse geocoding: Onkalo (61.2351, 21.4821) resolves to Olkiluodontie, Eurajoki; WIPP (32.3717, -103.7936) resolves to CR-802, Loving, NM; Yucca Mountain (36.9402, -116.485) resolves to Yucca Mountain, Beatty, NV. All three confirmed.

## Status decisions (honesty notes)
- Onkalo has status `licensed` (shown as "Licensed — first disposal pending"): it holds an operating licence (22 Oct 2026) but Posiva says STUK must still verify operational readiness before spent fuel handling starts (https://www.posiva.fi/en/index/responsibility/faq.html).
- Beishan (China), Yeniseisky (Russia), and HADES (Belgium) are underground research laboratories, not repositories. They are the designated precursors to future repositories, and the notes column says so. Do not label them as repositories on the map without the "research lab" qualifier.
- Yucca Mountain is "proposed" (designated, licensed application filed, funding withdrawn 2010, never received waste). Gorleben salt dome and Sierra del Medio (Gastre, Argentina) are "cancelled" (explored then ruled out / stopped). Morsleben and Asse II are "closed" (waste in place, Asse II waste now slated for retrieval).
- Holtec HI-STORE (New Mexico) is "cancelled" (licensed May 2023, project withdrawn Oct 2025). Private Fuel Storage (Utah) and Spain's ATC are "cancelled" (licensed/selected, never built). ISP Texas is "proposed" (licensed 2021, not built, Texas law against it).
- Rokkasho is listed as operating because its spent-fuel storage has operated since 1999; the reprocessing plant itself is still in testing (completion targeted FY2026). The notes column says so.

## Gaps and exclusions
- No site selected yet, so no pin (do not plot): UK Geological Disposal Facility (community process, no site), Japan HLW repository (NUMO, literature-survey stage only), South Korea HLW repository (siting process created by the Feb 2025 Special Act, no site), Germany new HLW site search (Gorleben abandoned 2020, blank-map search), Czech Republic HLW repository (four candidate areas, no site), Spain HLW repository (site selection not due until ~2029), Belgium HLW repository (policy decided 2022, no site), India, Ukraine, Netherlands, Slovakia, Lithuania, Slovenia, Brazil, Australia.
- Near-surface disposal excluded (not deep geological): El Cabril (Spain), Centre de l'Aube and Centre de la Manche (France), Drigg and Dounreay (UK), Rokkasho LLW (Japan), Dukovany (Czech Republic), Richard and Bratrstvi (Czech Republic, shallow underground), Puspokszilagy (Hungary). OPG's proposed Kincardine/Bruce DGR (Canada) was cancelled in 2020, not plotted.
- On-site interim storage excluded by scope: spent-fuel pools and dry-cask pads at individual reactor sites number in the hundreds and are not mapped here. Three borderline plant-specific rows were kept and flagged in the notes column: Tarapur AFR (India), ISF-2 Chernobyl (Ukraine), Ignalina ISFSF (Lithuania). Canada has no centralized interim storage at all (on-site only); South Korea also has none yet.
- Unverified, not plotted: Kalpakkam KARP / Centralized Waste Management Facility (India, co-located with Madras reactors, no separate storage coordinates verified), Seversk / Siberian Chemical Combine (Russia, no separate centralized storage coordinates verified).
- Weakest pins (low confidence, town-level): NWMO Revell Site (coordinates are Revell Lake), Beishan (rounded region near Jiuquan), Yeniseisky (Zheleznogorsk town), Nordlich Lagern (rounded Stadel/Haberstal area), Gyeongju (site area), Lanzhou (conflicting published coordinates), CSFSF Chernobyl (approximate), HABOG (town-level), Belgoprocess (Dessel town), Mutsu (town-level), Holtec HI-STORE (Laguna Gatuna lake), PFS Utah (tribal address), ATC Spain (town-level), Tarapur, Mayak, MCC (closed cities / town coordinates).

## Map suggestions
- Colour by status, not by type: operating (green), under construction (amber), planned (blue), proposed (grey), cancelled/closed (dark grey or excluded from the main view). The story is how little is actually operating for spent fuel.
- Callouts: Onkalo (first licensed), WIPP (only operating deep repository for defence TRU, since 1999), Yucca Mountain (the famous stalled one), Gorleben (explored 40 years, ruled out), CLAB (the model interim store, since 1985).
