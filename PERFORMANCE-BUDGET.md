# Performance budget (owner's rule, applies to ALL future development)

**The game must use at most 300 MB of memory in the browser** (browser Task Manager, desktop and phone), with no skips or freezes.
This is a target that is NOT yet met (see Status). Do not merge a change that raises memory use.

## Rules
1. Measure memory before and after every change (browser Task Manager, same place, after all buses have loaded).
2. Textures: at most 512 x 512. Use the light character model. Dispose geometry / materials / textures when unloading.
3. No full-resolution per-bus or per-line tables kept in memory: use compactRoute() in bus-planner.js. Share materials.
4. No long calculations while playing: save results in a data file (like new-city-timetables.js) or spread them over frames.
5. New content streams in near the player and unloads when far (LOAD_RADIUS in game.js).

## Status (headless Chromium, software graphics, 1280x720, about 140 s after start)
| process | original upload | now |
|---|---|---|
| game tab | 471 MB | 362 MB (was 321 MB before the flyover, shelter and overtaking changes) |
| graphics | 417 MB | 220 MB |
Real graphics cards will give different numbers.
