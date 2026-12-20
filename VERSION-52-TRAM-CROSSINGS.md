# Version 52 - tram level crossings

- Trees, palms, bushes, flowers (and in the old city grass tufts / rocks) are removed from the whole tram corridor (rails, ballast, platforms, wire poles). Collision boxes go with them.
- Every same-level crossing (new-city roads, the perimeter road, and every open old-city avenue) is found once per line: expansion-data.js `tramCrossings(L)`.
- Wire poles: none stands in a crossing road any more. One pole on each side, just outside the carriageway, arm over both tracks. Regular poles keep clear of crossings.
- Rails are buried in the crossing: ballast / sleepers are cut, the ends ramp down to road level, asphalt runs unbroken across, only the flat top strip of each rail shows.
- Tram priority: road lights go RED 6 s before a tram reaches the crossing and stay red until the last car has cleared it (`crossingActive`, expansion-tram.js).
  - Crossing next to a signalled junction (3+ roads, and every old-city junction on the line): all approaches of that junction show red.
  - Crossing in the middle of a road section: a new two-lamp road light (red / green) for each direction, on the right-hand roadside before the rails. Green when no tram is near or after it has passed.
- Short BLUE tram signal beside each track at every crossing, facing the oncoming tram; blue while the tram is approaching / passing, dark otherwise.
- Trams stop only at stations. Stations are now placed in crossing-free stretches (`tramStations`), and each train stops centred on its platform, so no tram ever stands on a crossing.
