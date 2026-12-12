// THIS IS LAGOS - what a BRT bus does when something is in its way (pure logic: no 3D, no network).
//
// A bus normally just follows the shared timetable. Its "dynamic state" is only a small correction on top of that timetable, so it is tiny to share:
//   delay : seconds the bus is behind its timetable (it drives the timetable at time  now - delay)
//   rate  : how fast it is driving through the timetable right now (1 = on time, 0 = stopped, 1.25 = catching up)
//   lat   : how far it has swung out sideways into the next lane (world units; 0 = in its own lane)
//
// The rules (the user's spec):
//   1. Something in the lane ahead -> brake hard at once (rate -> 0 in a fraction of a second), hazards on.
//   2. After WAIT_AROUND seconds, if the next lane is free: swing out, pass, and swing back into its own lane when the way is clear.
//   3. If it still cannot pass after PUSH_AFTER seconds of the obstacle not clearing: creep forward and push the obstacle aside
//      (every player's own game moves its own player / car out of the bus's solid box; the bus never ghosts through anything).
//   4. Lost time is worked back: a late bus drives faster (up to CATCHUP x) until it is back on the timetable, and the buses behind it on the
//      same line slow down (lay-by) so they do not run up its back (a follower keeps at least  front delay - FOLLOW_GAP  seconds of delay).
//   5. Doors open when the bus (on its own shifted timetable) arrives at the stop; boarding works because passengers are placed from the bus's pose.

export const D = {
  WAIT_AROUND: 1.5,      // s blocked before trying the next lane
  PUSH_AFTER: 8,       // s blocked before pushing the obstacle aside
  LAT: 11,             // how far the next lane is (world units)
  LAT_SPEED: 5.5,      // sideways speed (units/s)
  BRAKE: 2.2,          // rate lost per second when braking (1 -> 0 in ~0.45 s: firm but no jolt)
  ACCEL: 0.55,         // rate gained per second when pulling away (smooth start, no lurch)
  CLEAR_HOLD: 0.45,    // an obstacle must be gone this long before the bus lets go of the brake (stops brake/go/brake shaking)
  CATCHUP: 1.25,       // fastest a late bus drives through its timetable
  FOLLOW_GAP: 120,     // a follower keeps at least (front bus delay - this) seconds of delay: lay-by so buses do not bunch
  CRAWL: 0.12,         // rate while swinging out sideways
  PASS: 0.5,           // rate while passing / swinging back
  PUSH: 0.22,          // rate while pushing
};
export const STATE = { run: 0, brake: 1, around: 2, ret: 3, push: 4, layby: 5, catchup: 6 };

export function newDyn(uid = '') {
  return { delay: 0, lat: 0, latGoal: 0, rate: 1, blockT: 0, state: 'run', pushing: false, owner: true, uid, remoteAt: 0, tgtDelay: 0, tgtLat: 0, tgtRate: 1 };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const isRest = d => d.delay < 0.05 && Math.abs(d.lat) < 0.05 && d.latGoal === 0 && d.rate > 0.99 && d.blockT === 0 && !d.pushing;

/**
 * Advance one bus's dynamic state by dt seconds (the bus owner's game runs this).
 * env: {
 *   blockedAhead(lane): true when something is in the way ahead if the bus were `lane` units to the left of its lane,
 *   laneClear():        true when its own lane is free around the bus (so it can swing back),
 *   frontDelay:         delay (s) of the bus ahead on the same line, or null,
 *   dwelling:           the bus is standing at a stop on the timetable (never swing out or push from a stop)
 *   busAhead:           what blocks it is another bus: it queues behind it (never overtakes or pushes a bus)
 * }
 */
export function stepDyn(d, dt, env) {
  let rateT = 1;
  const lane = d.latGoal;
  const rawBlocked = env.blockedAhead(lane);
  // hysteresis: a blocked reading is trusted at once, a clear reading only after CLEAR_HOLD s - the bus never flickers between stop and go
  if (rawBlocked) d.clearT = 0; else d.clearT = (d.clearT || 0) + dt;
  const blocked = rawBlocked || (d.blockT > 0 && d.clearT < D.CLEAR_HOLD);
  if (blocked) {
    d.blockT += dt; rateT = 0; d.state = 'brake';
    if (d.latGoal === 0 && !env.dwelling && !env.busAhead && d.blockT >= D.WAIT_AROUND && !env.blockedAhead(D.LAT)) { d.latGoal = D.LAT; d.state = 'around'; }
    if (d.blockT >= D.PUSH_AFTER && !env.dwelling && !env.busAhead) { d.pushing = true; rateT = D.PUSH; d.state = 'push'; }
  } else {
    d.blockT = 0; d.pushing = false;
    if (d.latGoal !== 0) {
      d.state = 'around';
      rateT = d.lat < d.latGoal - 0.5 ? D.CRAWL : D.PASS;                    // slide out first, then drive past
      if (d.lat >= d.latGoal - 0.5 && env.laneClear()) { d.latGoal = 0; d.state = 'ret'; }
    } else if (d.lat > 0.3) { d.state = 'ret'; rateT = D.PASS; }
    else if (env.frontDelay != null && d.delay < env.frontDelay - D.FOLLOW_GAP) { d.state = 'layby'; rateT = 0.6; }   // lay-by: do not run up the late bus ahead
    else if (d.delay > 0.02) { d.state = 'catchup'; rateT = D.CATCHUP; }                                              // work the lost time back
    else d.state = 'run';
  }
  const err = rateT - d.rate, lim = (err < 0 ? D.BRAKE : D.ACCEL) * dt, k = Math.min(1, dt * 6);
  d.rate += clamp(err * k, -lim, lim);                                   // eased: slows its change as it nears the target, no jerk at start or end
  if (Math.abs(rateT - d.rate) < 0.004) d.rate = rateT;
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);
  d.lat += clamp(d.latGoal - d.lat, -D.LAT_SPEED * dt, D.LAT_SPEED * dt);
  return d;
}

/** a bus whose state comes from another player's game: follow the last report smoothly and keep moving between reports */
export function stepRemote(d, dt) {
  d.tgtDelay = Math.max(0, d.tgtDelay + (1 - d.tgtRate) * dt);
  const k = Math.min(1, dt * 8);
  d.delay += (d.tgtDelay - d.delay) * k; d.lat += (d.tgtLat - d.lat) * k; d.rate += (d.tgtRate - d.rate) * Math.min(1, dt * 12);
  return d;
}
