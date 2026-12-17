# This Is Lagos - EXPANSION (7x)

New files: expansion.js (assembly, terrain, rivers, bridges/flyovers, collision, map layer), expansion-data.js (road network, rivers, spans, lots, names),
expansion-roads.js (roads, junctions, signals, signs, bus stops), expansion-lots.js (buildings, parks, bush), expansion-tram.js (tram lines + trains),
expansion-gfx.js (mesh batcher + procedural textures), expansion-names.js (street names).
game.js changes are small hooks (search for `EXP.`): chunk streaming, world limits, ground height, collision, HUD district, night, map, search, pins.

Layout: 3x3 blocks of 10.5 km. Centre = the untouched original city. 7 new land blocks; the south-middle block is the Atlantic (beach + sea).
Everything is generated per 300-unit chunk from hashes and freed when you leave: nothing is stored or downloaded.
Counts: 100 flyovers, 60 road bridges (+ 4 tram bridges), 20 rivers, 50 bushland areas, 4 tram corridors (8 tracks, 8 trains).
Roads: skewed 70/110 degree grid (60% of the old density), 30% of ordinary roads 2-lane, highways 4/6/10 lanes. Gateway highways join the old avenues.
Tweak: expansion-data.js (SX, DZ, HW_STEP, TRAM). Tests used: node + three 0.160 (headless).

Tram lines: x or z = +-1680 (old-city avenues nearest to exact thirds: bands 3570 / 3360 / 3570). The 4 expansion highways that would lie on those lines are not built; the tram corridor takes their place.
Map: the expansion layer is batched and cached (expansion.js, map layer) so panning / zooming stays smooth; building footprints show from zoom 0.15.


Version 50 corrections: a dedicated perimeter collector road is generated around the old-city boundary, with feeders from live old-city avenues and gateway crossings into the expansion network. Expansion-map building footprints remain visible from a wider overview zoom, and the perimeter collector plus live old-city feeder links are drawn on the map. Junction sidewalks stop before perimeter crossings. New-city bus shelters now match the established old-city height and approximate footprint; entrances include vehicle driveway cuts through the roadside walkway.

Version 51: expansion roads are right-hand traffic like the old city, walkways/kerbs are gone, lots face roads or service lanes (see VERSION-51-CHANGELOG.md). Audit scripts: tools/expansion-audit/.
