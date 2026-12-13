// THIS IS LAGOS - what a BRT bus does when something is in its way (pure logic: no 3D, no network).
//
// A bus normally just follows the shared timetable. Its "dynamic state" is only a small correction on top of that timetable, so it is tiny to share:
//   delay : seconds the bus is behind its timetable (it drives the timetable at time  now - delay)
//   rate  : how fast it is driving through the timetable right now (1 = on time, 0 = stopped, 1.25 = catching up)
//   lat   : how far it has steered out into the next lane (world units; 0 = in its own lane). It only changes while the bus rolls forward and its heading follows it (no sliding).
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
  WAIT_AROUND: 2.0,      // s stopped behind an obstacle before the bus decides to drive round it
  PUSH_AFTER: 8,         // s blocked before pushing the obstacle aside
  LAT: 11,               // how far the next lane is (world units)
  LAT_PER_M: 0.30,       // the bus can only move sideways WHILE ROLLING FORWARD (a real car steers: 0.30 = about 17 degrees of heading) - it never slides sideways
  BRAKE: 2.2,            // rate lost per second when braking (1 -> 0 in ~0.45 s: firm but no jolt)
  ACCEL: 0.55,           // rate gained per second when pulling away (smooth start, no lurch)
  CLEAR_HOLD: 0.45,      // an obstacle must be gone this long before the bus lets go of the brake
  CATCHUP: 1.25,         // fastest a late bus drives through its timetable
  FOLLOW_GAP: 120,       // a follower keeps at least (front bus delay - this) seconds of delay: lay-by so buses do not bunch
  CRAWL: 0.35,           // rate while steering out round the obstacle (forward only, slowly)
  PASS: 0.5,             // rate while passing / steering back into its lane
  PUSH: 0.22,            // rate while pushing
  BACK_RATE: 0.3,        // reversing speed (rate is negative: the bus drives its timetable backwards = straight back along its own lane)
  BACK_MAX_T: 5,         // s: longest reverse
  CLEAR_AHEAD: 26,       // free road needed ahead of the nose before it steers out round something (a bus cannot swing out of a gap smaller than this)
  GRADED: [[12, 0.2], [24, 0.45], [38, 0.75]]   // [extra distance ahead of the stop line, speed rate]: the bus eases off smoothly as something gets nearer
};
export const STATE = { run: 0, brake: 1, around: 2, ret: 3, push: 4, layby: 5, catchup: 6 };

export function newDyn(uid = '') {
  return { delay: 0, lat: 0, latGoal: 0, rate: 1, blockT: 0, state: 'run', pushing: false, owner: true, uid, remoteAt: 0, tgtDelay: 0, tgtLat: 0, tgtRate: 1,
           phase: '', phaseT: 0, noBack: false, gr: 1, yawOff: 0, stW: 0 };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const isRest = d => d.delay < 0.05 && Math.abs(d.lat) < 0.05 && d.latGoal === 0 && d.rate > 0.99 && d.blockT === 0 && !d.pushing && !d.phase && Math.abs(d.yawOff || 0) < 0.01 && (d.gr ?? 1) > 0.99;

// the heading a bus has while it steers sideways = atan(sideways step / forward step); it only changes while the bus rolls (never turns on the spot)
function steerHeading(d, dt, latStep, ds) {
  if (ds > 1e-4) {
    const target = clamp(Math.atan2(latStep, ds), -0.35, 0.35), old = d.yawOff || 0;
    d.yawOff = old + (target - old) * Math.min(1, ds * 0.25 + dt * 0.5);
    d.stW = (d.stW || 0) + (clamp((d.yawOff - old) / ds * 8, -0.5, 0.5) - (d.stW || 0)) * Math.min(1, dt * 8);   // front wheels turn while the heading changes
  } else d.stW = (d.stW || 0) * Math.max(0, 1 - dt * 4);
}

/**
 * Advance one bus's dynamic state by dt seconds (the bus owner's game runs this).
 * env: {
 *   blockedAhead(lane): true when something is in the way ahead if the bus were `lane` units to the left of its lane,
 *   graded(lane):       0..1 speed the bus should keep because of what is ahead (1 = nothing near): it slows smoothly instead of stop/go,
 *   farBlocked():       something within CLEAR_AHEAD in its own lane,   rearClear(): nothing right behind it (safe to reverse),
 *   laneClear():        true when its own lane is free around the bus (so it can steer back),
 *   vt:                 speed the timetable asks for now (units/s) - the real speed is vt * rate,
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
  const g = env.graded ? env.graded(lane) : 1;
  d.gr += (g - d.gr) * Math.min(1, dt * 3);                                  // eases in and out: no sudden speed changes
  if (d.phase === 'back') {                                                    // 1. stopped, then REVERSE straight back along its lane to make room (never sideways)
    d.phaseT += dt; d.state = 'around'; rateT = -D.BACK_RATE; d.blockT = Math.max(d.blockT, 0.01);
    if (!env.farBlocked() || !env.rearClear() || env.dwelling || d.phaseT > D.BACK_MAX_T) {
      d.phase = ''; d.noBack = true; rateT = 0;
      if (!env.blockedAhead(D.LAT)) { d.latGoal = D.LAT; d.state = 'around'; }
    }
  } else if (blocked) {
    d.blockT += dt; rateT = 0; d.state = 'brake';
    if (d.latGoal === 0 && !env.dwelling && !env.busAhead && d.blockT >= D.WAIT_AROUND && !env.blockedAhead(D.LAT)) {
      if (!d.noBack && env.farBlocked() && env.rearClear() && d.rate < 0.05) { d.phase = 'back'; d.phaseT = 0; d.state = 'around'; }   // not enough room to steer out: back up first
      else { d.latGoal = D.LAT; d.state = 'around'; }                                                                              // 2. steer out and drive round, going forward
    }
    if (d.blockT >= D.PUSH_AFTER && !env.dwelling && !env.busAhead) { d.pushing = true; rateT = D.PUSH; d.state = 'push'; }
  } else {
    d.blockT = 0; d.pushing = false;
    if (d.latGoal !== 0) {
      d.state = 'around';
      rateT = d.lat < d.latGoal - 0.5 ? D.CRAWL : D.PASS;                    // steer out first (slowly), then drive past
      if (d.lat >= d.latGoal - 0.5 && env.laneClear()) { d.latGoal = 0; d.state = 'ret'; }   // 3. past it: steer back into its own lane, going forward
    } else if (d.lat > 0.3) { d.state = 'ret'; rateT = D.PASS; }
    else if (env.frontDelay != null && d.delay < env.frontDelay - D.FOLLOW_GAP) { d.state = 'layby'; rateT = 0.6; }   // lay-by: do not run up the late bus ahead
    else if (d.delay > 0.02) { d.state = 'catchup'; rateT = D.CATCHUP; }                                              // work the lost time back
    else d.state = 'run';
    if (d.latGoal === 0 && d.lat < 0.3) d.noBack = false;
    rateT = Math.min(rateT, d.gr);                                           // slow down smoothly behind whatever is ahead
  }
  const err = rateT - d.rate, lim = (err < 0 ? D.BRAKE : D.ACCEL) * dt, k = Math.min(1, dt * 6);
  d.rate += clamp(err * k, -lim, lim);                                   // eased: slows its change as it nears the target, no jerk at start or end
  if (Math.abs(rateT - d.rate) < 0.004) d.rate = rateT;
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);
  const ds = (env.vt || 0) * d.rate * dt, fwd = Math.max(0, ds);            // distance rolled forward this frame
  const before = d.lat;
  d.lat += clamp(d.latGoal - d.lat, -D.LAT_PER_M * fwd, D.LAT_PER_M * fwd);   // sideways movement ONLY comes from rolling forward + steering
  steerHeading(d, dt, d.lat - before, ds > 0 ? ds : 0);
  return d;
}

/** a bus whose state comes from another player's game: follow the last report smoothly and keep moving between reports */
export function stepRemote(d, dt, vt = 0) {
  d.tgtDelay = Math.max(0, d.tgtDelay + (1 - d.tgtRate) * dt);
  const k = Math.min(1, dt * 8), before = d.lat;
  d.delay += (d.tgtDelay - d.delay) * k; d.lat += (d.tgtLat - d.lat) * k; d.rate += (d.tgtRate - d.rate) * Math.min(1, dt * 12);
  const ds = vt * d.rate * dt; steerHeading(d, dt, d.lat - before, ds > 0 ? ds : 0);
  return d;
}
