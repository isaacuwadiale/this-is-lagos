# Version 80 – bus flyover height and route-layer correction

## Reported issues
- The blue BRT bus could leave the elevated deck around Main Junction, the Lagos–Ibadan Express flyover and Ligali Road.
- Some routes were assigned ground-level height on stretches where an elevated road runs above them in the same direction.

## Change
- Bus-to-flyover matching now checks the portion of the deck actually travelled by the route, rather than requiring the route to cover the entire bridge/flyover span.
- Matching is limited to a continuous route segment on the deck corridor and uses a tighter lateral tolerance. This reduces false matches to nearby parallel roads beneath a flyover.
- Bus alignment tolerance is slightly more forgiving to avoid dropping the bus to ground height during small steering/heading variations.
- Existing route geometry, stop locations, timetables, road geometry and bridge meshes are unchanged.

## Validation
- JavaScript syntax checked for all project `.js` files.
- This is a targeted route/deck height correction; in-game verification at the named junctions is still required because the browser game cannot be launched in this build environment.
