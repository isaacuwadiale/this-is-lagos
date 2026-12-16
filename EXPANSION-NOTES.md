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
