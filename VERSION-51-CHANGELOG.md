# This Is Lagos - Version 51 (expansion roads: right-hand traffic, clear roads, open car parks)

Baseline: version 50. The old city is untouched; it is the reference. Changes are in the expansion city.

## 1. Right-hand traffic everywhere in the expansion
The expansion was built LEFT-hand even though its comments said right-hand (only the highway lane lamps were right). With n = (-dz, dx) the right of +d, everything now follows the old city:
- Painted direction arrows: +d traffic on the +n half, -d on the -n half.
- Stop lines across the inbound (right-hand) lanes at every signalised end.
- Traffic-signal poles, beams and heads moved to the right-hand (inbound) side of every approach, over the inbound lanes.
- Speed-limit signs just after a junction and junction / pedestrian warnings just before the junction, all on the right kerb of the traffic they address and facing it. Bus-stop signs stand at the upstream end of the shelter, facing their traffic.
- Trams run on the right (forward trains on the +n track).

## 2. Things that must not be on the road were removed
- Bus stops had an invisible 24 x 24 collider reaching ~7 units into the carriageway. It is replaced by a thin collider that follows the real shelter (back wall, bench, posts).
- Lamps, trees, signs, name-board poles and signal poles are no longer placed on another road's carriageway (new `onRoad` test).
- Dead-end stubs whose barrier posts would sit inside another road's lanes (side road crossing a highway at a shallow angle) are dropped.
- Buildings, parks and markets built across the perimeter collector (and its old-city feeder roads) are no longer generated.
- Signal gantries slide upstream if their pole would land on another road; clear zones are capped so the gantry always fits its segment.

## 3. Walkways removed, car parks open
- No raised walkway or kerb along expansion roads, at corners or at junctions (acute corners used to let a walkway run straight across the other road). Bridges / flyovers keep a flat deck shoulder inside the parapet.
- Every lot front faces a road or a SERVICE LANE (two lanes, joins the north-south roads at both ends, drawn with centre and edge lines). Stacked blocks used to face each other 8 units apart.
- Driveways are 24 wide, flush with the road (they were 14 wide and 0.2 above it, covering lane markings), and run exactly to the road edge.
- House compound gates line up with the car park; bus-stop bays start directly at the road edge.
- A lot that cannot be reached by car is not built.

## Measured (headless, area cx 20..29, cz -6..5)
| check | v50 | v51 |
|---|---|---|
| lane samples blocked by something | 390 | 0 |
| arrows on the right-hand side (correct/total) | 1/174 | 178/178 |
| signs on the right-hand kerb | 9/520 | 510/511 |
| signal heads over the right-hand inbound lanes | 3/462 | 506/506 |
| car parks reachable by car | walled / facing buildings | 59/59 |
| lots on the perimeter collector | 12 of 68 | 0 |
Not covered: a real browser/WebGL session. Roughly 7% of signalised approaches (short link stubs between two close junctions) have no gantry of their own.
