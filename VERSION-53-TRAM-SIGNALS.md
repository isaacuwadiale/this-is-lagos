# Version 53 - tram signals off the road
- The short blue tram signals at level crossings never stand on a road any more (expansion-tram.js, `offRoad`).
- Each signal tries spots from the rail outward (and back from the crossing) until it finds roadside / grass that is clear of
  new-city roads, service lanes, the ring road, old-city avenues and the carriageway of any other crossing. They stay before the junction.
- If no clear spot exists, no signal is built there rather than one on the tarmac.
