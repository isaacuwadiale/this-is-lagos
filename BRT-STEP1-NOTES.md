# BRT buses - step 1 (bus model + BUS 10 test route)

New files: `bus-planner.js` (route + timetable maths), `buses.js` (bus model + system).
Changed in `game.js` (search for "BRT" / "tilClock"):
1. import of `buses.js`
2. shared world clock `tilClock()` - traffic lights now use it, so all players see the same light phase
3. T-junction light cycle 28 s -> 30 s (green of the through road 8 s -> 10 s) so buses keep an exact 4-minute rhythm
4. `busSystem` created and updated in the frame loop (end of file)

Test in the browser console:
- `tilBuses.describe()`  route facts
- `tilBuses.go(10, 3)`   jump to stop number 3 of BUS 10 (a bus arrives every 4 min)

To undo everything: restore `game.js` from your previous copy and delete the two new files.

Not built yet: boarding / walking inside, map route lines, bus-vs-player-car collision, the other routes, player take-over.
