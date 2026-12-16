# This Is Lagos — Version 50

Starting baseline: `this-is-lagos-main (49).zip`.

## Expansion city corrections
- Added a dedicated perimeter collector road around the old-city boundary. Live old-city avenue exits are fed into the collector; it meets the expansion network at boundary crossings to improve continuity between both cities.
- Kept the original city road network and its traffic-side convention untouched. Added clear directional lane arrows to expansion roads, with each direction marked on the correct right-hand carriageway.
- Made expansion-map building footprints visible at a wider overview zoom, kept ordinary expansion roads visible at more map scales, and drew the perimeter collector plus old-city feeder links on the map. Grouped drawing and a bounded chunk-count guard remain in place.
- Raised expansion bus shelters to the established old-city height (18.33 units) and matched their footprint more closely to the old-city shelter dimensions.
- Added vehicle driveway aprons from building/parking entrances through the roadside walkway to the road edge, removing the pedestrian strip that previously blocked car access.
- Removed pedestrian walkway fan geometry from junction interiors, and stop expansion sidewalks before perimeter-road crossings so no raised walkway spans those junctions.
- Increased park and bushland vegetation density moderately while avoiding the much heavier density increase that would undermine performance.
- Purged unfinished chunk-build jobs when a chunk unloads, preventing stale queued closures from retaining unloaded chunk builders and memory.

## Validation
- All JavaScript files pass Node.js module syntax checks.
- Expansion road-network generation was smoke-tested at representative boundary chunks.
- A full interactive browser/WebGL session and long-duration crash test still need to be run in the target browser/device; static checks cannot certify runtime stability or visual alignment.
