# Version 82 — LagTaxi phone and initial fleet build

Based on `this-is-lagos-main (81).zip`.

## Added
- In-game phone icon and wide-screen phone shell.
- Message app with Player ID addressing, persistent inbox rows and realtime recipient refresh.
- LagTaxi app with current pickup location, city address search, road-route preview, flat ₦50 wallet payment and booking reference.
- Initial 35-zone / 140-taxi fleet simulator, nearest available taxi dispatch, road-graph path following, pickup/boarding/destination/exit/return state flow and shared live position snapshots.
- Existing Mercedes GLE factory reused for white LagTaxi vehicles with yellow side lettering.
- Supabase migration for private phone messages, wallet debit and taxi booking records.

## Known follow-up work before production
- Traffic-light stop/go decisions are not yet wired into autonomous taxi routing.
- Overtaking and obstacle bypass are not yet fully integrated with the game's vehicle collision and lane systems.
- Bus-lane use is not yet a dedicated pickup/obstacle manoeuvre planner; current route following uses a regular-road lane offset.
- Fleet host migration retains the last broadcast state in connected clients, but long-duration database-backed fleet persistence and server-authoritative dispatch still require further hardening.
- Test all road segments, bridge heights, new-city routes, passenger camera behaviour and multiple simultaneous bookings before live release.
