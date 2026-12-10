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
