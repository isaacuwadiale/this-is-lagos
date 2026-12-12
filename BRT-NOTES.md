# BRT buses - Stage 3 (lines with a return trip)

Files added: `bus-planner.js` (route + timetable maths), `buses.js` (bus model, front board, system), `bus-routes-data.js` (the planned network),
`tools/` (offline planner + checker, not loaded by the game), `BRT-COVERAGE-REPORT.md`.
Changed in `game.js` (search "BRT" / "tilClock"): shared clock for traffic lights + buses, T-junction cycle 28 s -> 30 s, buses start-up, "buses are running" notice,
map "Bus lines" button / list / route lines.

What you get
* 122 lines (BUS 10 - BUS 134), 777 buses. Each line goes out on the right-hand lane, turns round inside its end junction and comes back on the opposite lane.
* A bus of a line reaches each stop of the line every 4 minutes (each direction) and waits 5 s with doors open.
* Front board (black, white letters): route number + start street / end street, switching every 6 s; on the return trip the streets are swapped.
* Colours: BUS 10-29 solid, 30-49 two-tone, later lines generated colours (the number always tells lines apart).
* Map -> "Bus lines": every line in its colour, pick a line to see it alone with its stops.
* 99.9 % of real stop locations have a bus line (1441 of 1442).

Trade-offs you may notice
* To keep buses apart at shelters, some buses wait a few extra seconds at a stop with the doors closed (the doors still open for 5 s).
* Buses wait up to a couple of minutes with doors closed at the START end of some short lines (terminal layover).
* Opposite shelters: buses arrive at least 6 s apart (the first lines at least 10 s).

Console helpers
* `tilBuses.describe()`  lines, colours, fleets, start / end streets      * `tilBuses.coverage()`  stops served / missing
* `tilBuses.toBus(20, 0)` stand behind bus 0 of BUS 20 facing it;  `tilBuses.toBus(20, 0, true, 40)` in front of it
* `tilBuses.go(20, 3)` jump to stop 3 of BUS 20      * `tilBuses.info()` show the notice      * `tilBuses.addressesAlong(20)` streets + house numbers

To undo: restore your previous `game.js` and delete the new files.
Not built yet: boarding / walking inside, bus-vs-player-car collision, journey planner.

## Lagos real time, solid buses, riding, journey planner (added)

**Game time = Lagos time (`lagos-time.js`).** The on-screen clock, traffic lights, bus timetable and every arrival time read the same instant
(`nowSec()`: device clock corrected by an internet time server, re-checked every 10 min). Day and night follow the real sun over Lagos
(computed from the date), so night only comes when it is night in Nigeria. There is no fast-forward any more.

**Same world for everyone.** A bus is a pure function of the shared clock: nothing one player does moves it. So:
- Buses are solid boxes (`collision.js`: `pushCircleSideways`, `obbMtv`). A bus that drives into a walker shoves him sideways clear of the lane; a driven car is separated and slowed.
- Passengers are stored in the bus's own frame and drawn from the bus's pose on every screen (`multiplayer.js` field `b`).
- Obstacle behaviour (`bus-dynamics.js`): a bus is the timetable plus three small numbers (delay, lane offset, rate). The game of whoever is near the bus steers it
  (brake hard, swing into the next lane after 3 s if free, push only after 20 s, speed up to work lost time back, followers lay by) and shares those numbers
  4x a second on the multiplayer channel (`bd` event), so every screen shows the same bus. Two games steering one bus: the lower user id wins. Buses queue behind
  buses (never overtake or push a bus). A bus nobody is near quietly rejoins the timetable.

**Boarding.** Doors are open about 5 s at each stop. Stand at the right-hand doors: BOARD (E). Walk about inside; GET OFF (E) only while stopped at a stop.

**Journey planner (`transit.js`).** Earliest-arrival search over (stop, buses boarded) on the real timetable, walk legs from the road graph, changes between lines,
`retime()` re-picks the bus you can still catch. Missed bus / left the route / wrong bus / wrong stop => new plan from where you are. Tested against brute force.

**Driver take-over (prepared).** `busSystem.setDriver(routeId, m, () => ({x,z,yaw,speed,stopped}))` replaces the timetable pose of one bus; `getBusPose` / boxes / riders follow it.
To finish: the driver's browser broadcasts that pose, everyone calls setDriver with a provider reading it, and on release the bus rejoins the timetable.

**Size / camera.** Buses are 1.2x the car scale. Inside a bus the camera is the passenger's eyes (first person) and the roof stays on. Collision uses a padded box (1.4 / 1.6 units) around the body: the imaginary solid line.

## Shorter bus, smoother corners, all camera views (latest change)
* **Length -20 %**: the bus model is still drawn at its original 12.84 m and squeezed to `BUS_LEN = 0.8` along its length (10.27 m, 39.4 world units). Wheels are kept round and
  moved closer together; side destination boards keep their letter proportions. `BUS_DOOR_Z`, `BUS_INTERIOR` and the solid box follow the new length automatically.
  The timetable (`bus-planner.js`, `BUS_LEN_HALF`) is untouched on purpose, so every arrival time is exactly as before (junction hold clearances are just slightly generous).
* **Corners**: the "something in the way" boxes now follow the curve of the road ahead (`pathBoxes` in `buses.js`) instead of one straight box out of the nose, so a bus no
  longer brakes / releases / brakes again for cars, walkers or buses standing on the OTHER road of a junction (that was the stopping + shaking).
* **Camera on a bus**: every view works (camera button: third person / first person / isometric). Boarding starts in the passenger's eyes (camera at the character's eye height,
  his body hidden so his head never fills the screen). Third person / isometric take the roof off the bus you ride (your screen only). Getting off restores your previous camera.

## Update: 5 % taller, roof always on, close-up driving
* Bus is 5 % taller (`BUS_H`); floor, boards and wheels adjusted. The roof now stays on in every camera view (third person / isometric see the roof; the eye view is from the character's eyes).
* Obstacle look-ahead is short (8 + 0.4 x speed units, path-following, only slightly wider than the bus) and the solid padding is 0.5 / 0.6, so a bus drives right up to a bus, car or person and passes close beside others without braking for them.
* Never block the road: swing out after 1.5 s, push after 8 s (was 3 / 20); a bus waits for another bus (e.g. one standing at the stop) for at most 6 s, then carries on. Pull-away acceleration doubled.

## Update: junction right of way + lane arrows
* `buses.js`: every bus knows the junction it is in / about to enter (within 46 units) and its movement there. When two buses' paths meet in the same junction, exactly one has the
  right of way (bus already inside > straight > right > left > U-turn > nearer the stop line > lower bus id); the other stops at the line and waits, and sees the other bus from 38+ units away.
  It depends only on timetable positions and ids, so every screen agrees. A bus never waits more than 3 s (junction) / 6 s (elsewhere) for another bus.
* `game.js`: painted white direction arrows on both approach lanes of every junction arm: kerb lane = straight + right turn, inner lane = straight + left turn (only where that road exists).
