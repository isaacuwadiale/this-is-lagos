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
  PUSH_NO_REVERSE_T: 4,  // s: it can neither reverse (something behind it) nor use another lane: only THEN it pushes
  PUSH_AFTER: 40,        // s blocked before pushing even though it could reverse (a bus waits for a free lane, it does not shove people)
  RELEASE_GAP: 7,        // once stopped for something, the way ahead must be clear by STOP_GAP + this ...
  RELEASE_T: 0.6,        // ... for this long before the bus moves again: it HOLDS still, it does not creep and retry
  LAT: 11,               // how far the next lane is (world units)
  LAT_PER_M: 0.30,       // the bus can only move sideways WHILE ROLLING FORWARD (a real car steers: 0.30 = about 17 degrees of heading) - it never slides sideways
  BRAKE: 2.2,            // rate lost per second when braking
  ACCEL: 0.55,           // rate gained per second when pulling away (smooth start, no lurch)
  CATCHUP: 1.25,         // fastest a late bus drives through its timetable
  FOLLOW_GAP: 120,       // a follower keeps at least (front bus delay - this) seconds of delay: lay-by so buses do not bunch
  CRAWL: 0.35,           // rate while steering out round the obstacle (forward only, slowly)
  PASS: 0.5,             // rate while passing / steering back into its lane
  PUSH: 0.22,            // rate while pushing
  BACK_RATE: 0.3,        // reversing speed (rate is negative: the bus drives its timetable backwards = straight back along its own lane)
  BACK_MAX_T: 5,         // s: longest reverse
  CLEAR_AHEAD: 20,       // free road needed ahead of the nose before it steers out round something (a bus cannot swing out of a gap smaller than this)
  STOP_GAP: 3,           // the bus comes up to this close to what is ahead (nose to padded box) and stops: "very close"
  SLOW_DIST: 30,         // it starts easing off this far before that, like a driver: speed ~ sqrt(distance left), so the stop is gentle and exact
  SEE: 46,               // how far ahead it looks
  BREAKS: [0, 3, 6, 10, 16, 24, 34, 46]   // the look-ahead is cut into boxes at these distances from the nose: fine near, coarse far
};
export const STATE = { run: 0, brake: 1, around: 2, ret: 3, push: 4, layby: 5, catchup: 6 };

export function newDyn(uid = '') {
  return { delay: 0, lat: 0, latGoal: 0, rate: 1, blockT: 0, state: 'run', pushing: false, owner: true, uid, remoteAt: 0, tgtDelay: 0, tgtLat: 0, tgtRate: 1,
           phase: '', phaseT: 0, noBack: false, hold: false, wait: false, waitT: 0, freeT: 0, clearFor: 0, gapS: 99, lane: 0, brk: 0, yawOff: 0, stW: 0 };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
export const isRest = d => !d.hold && !d.wait && d.delay < 0.05 && Math.abs(d.lat) < 0.05 && d.latGoal === 0 && d.rate > 0.99 && d.blockT === 0 && !d.pushing && !d.phase && Math.abs(d.yawOff || 0) < 0.01 && d.gapS > D.SEE - 2;

// the heading a bus has while it steers sideways = atan(sideways step / forward step); it only changes while the bus rolls (never turns on the spot)
function steerHeading(d, dt, latStep, ds) {
  if (ds > 1e-4) {
    const target = clamp(Math.atan2(latStep, ds), -0.35, 0.35), old = d.yawOff || 0;
    d.yawOff = old + (target - old) * Math.min(1, ds * 0.25 + dt * 0.5);
    d.stW = (d.stW || 0) + (clamp((d.yawOff - old) / ds * 8, -0.5, 0.5) - (d.stW || 0)) * Math.min(1, dt * 8);   // front wheels turn while the heading changes
  } else d.stW = (d.stW || 0) * Math.max(0, 1 - dt * 4);
}
/** speed (0..1 of the timetable) a driver would keep with `gap` units of free road in front: v = sqrt(2 a s), so the bus stops exactly at STOP_GAP, gently */
export const rateForGap = gap => gap <= D.STOP_GAP ? 0 : Math.min(1, Math.sqrt((gap - D.STOP_GAP) / D.SLOW_DIST));

/**
 * Advance one bus's dynamic state by dt seconds (the bus owner's game runs this).
 * env: {
 *   scan(lane):   { gap, bus } distance from the nose to the first thing in the way if the bus drove `lane` units to the side of its lane (99 = clear),
 *                 bus = what it is is another bus (it queues behind a bus, never overtakes or pushes it),
 *   rearClear():  nothing right behind it (safe to reverse),     laneClear(): its own lane is free around the bus (so it can steer back),
 *   vt: speed the timetable asks for now (units/s; the real speed is vt * rate),   frontDelay: delay (s) of the bus ahead on the same line, or null,
 *   dwelling: standing at a stop on the timetable (never swing out or push from a stop)
 * }
 * The distance to the obstacle is measured once per frame and EASED (it shrinks at once, it grows slowly): a bus never flickers between stop and go -
 * it slows with the distance, comes very close, stops, and leaves smoothly when the way is free.
 */
export function stepDyn(d, dt, env) {
  let rateT = 1;
  const lane = d.latGoal, m = env.scan(lane);
  if (d.lane !== lane) { d.lane = lane; d.gapS = m.gap; }                            // new lane: forget the old reading
  if (m.gap < d.gapS) d.gapS = m.gap; else d.gapS += (m.gap - d.gapS) * Math.min(1, dt * 2);   // closer: believe it now. farther: open up slowly
  // HOLD: when the bus has stopped for something it stays stopped (rate 0, no creeping, no retrying) until the way ahead has been clearly free for a moment
  if (d.gapS <= D.STOP_GAP + 0.6) { d.hold = true; d.freeT = 0; }
  else if (d.hold) {
    d.freeT = m.gap >= D.STOP_GAP + D.RELEASE_GAP ? d.freeT + dt : 0;
    if (d.freeT >= D.RELEASE_T) { d.hold = false; d.gapS = m.gap; }
  }
  const blocked = d.hold, rateGap = rateForGap(d.gapS);
  if (d.phase === 'back') {                                                          // 1. stopped, then REVERSE straight back along its lane to make room (never sideways)
    d.phaseT += dt; d.state = 'around'; rateT = -D.BACK_RATE; d.blockT = Math.max(d.blockT, 0.01); d.gapS = m.gap; d.hold = false; d.freeT = 0;
    if (m.gap >= D.CLEAR_AHEAD || !env.rearClear() || env.dwelling || d.phaseT > D.BACK_MAX_T) {
      d.phase = ''; d.noBack = true; rateT = 0;
      if (env.scan(D.LAT).gap > D.CLEAR_AHEAD) { d.latGoal = D.LAT; d.state = 'around'; }          // 2. the other lane is free: steer out into it
      else { d.wait = true; d.waitT = 0; d.freeT = 0; }                                             //    not free yet: wait here, with room to move, until it is
    }
  } else if (d.wait) {                                                               // backed off: stand still (no creeping, no retrying) until a lane opens or the obstacle leaves
    d.state = 'brake'; rateT = 0; d.waitT += dt; d.hold = false; d.blockT = Math.max(d.blockT, 0.01);
    if (env.scan(D.LAT).gap > D.CLEAR_AHEAD) { d.wait = false; d.latGoal = D.LAT; d.state = 'around'; }
    else if (m.gap >= D.SEE - 2) { d.freeT += dt; if (d.freeT > 0.8) { d.wait = false; d.noBack = false; d.gapS = m.gap; } } else d.freeT = 0;
    if (d.waitT > D.PUSH_AFTER && !env.dwelling && !m.bus) { d.pushing = true; rateT = D.PUSH; d.state = 'push'; }
  } else if (blocked) {
    d.blockT += dt; rateT = 0; d.state = 'brake';
    if (d.latGoal === 0 && !env.dwelling && !m.bus && d.blockT >= D.WAIT_AROUND) {
      const rear = env.rearClear(), latClear = env.scan(D.LAT).gap > D.CLEAR_AHEAD;
      if (d.rate < 0.05 && !d.pushing) {
        if (!d.noBack && rear && m.gap < D.CLEAR_AHEAD) { d.phase = 'back'; d.phaseT = 0; d.state = 'around'; }   // 1. reverse first, to make room
        else if (latClear) { d.latGoal = D.LAT; d.state = 'around'; }                                              // 2. use the free lane, going forward
      }
      if ((!rear && !latClear && d.blockT >= D.WAIT_AROUND + D.PUSH_NO_REVERSE_T) || d.blockT >= D.PUSH_AFTER) { d.pushing = true; rateT = D.PUSH; d.state = 'push'; }   // 3. only if it cannot reverse: push
    }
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
    d.clearFor = d.gapS > D.SEE - 6 ? d.clearFor + dt : 0;                    // 'tried reversing already' is only forgotten once the road has been clear for a while
    if (d.latGoal === 0 && d.lat < 0.3 && d.clearFor > 2) d.noBack = false;
    rateT = Math.min(rateT, rateGap);                                        // eases off with the distance to what is ahead
  }
  const err = rateT - d.rate, lim = (err < 0 ? D.BRAKE : D.ACCEL) * dt, k = Math.min(1, dt * 6);
  d.rate += clamp(err * k, -lim, lim);                                   // eased: slows its change as it nears the target, no jerk at start or end
  if (Math.abs(rateT - d.rate) < 0.004) d.rate = rateT;
  // A queued/held bus must be genuinely stationary. Remove the tiny residual timetable
  // motion that otherwise causes visible micro-jitter while waiting for traffic to clear.
  if (d.hold || d.wait) d.rate = 0;
  d.brk = rateT < d.rate - 0.03 ? 0.35 : Math.max(0, (d.brk || 0) - dt);   // brake lights stay on a moment: they never flicker
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);
  const ds = (env.vt || 0) * d.rate * dt, fwd = Math.max(0, ds);            // distance rolled forward this frame
  const before = d.lat;
  d.lat += clamp(d.latGoal - d.lat, -D.LAT_PER_M * fwd, D.LAT_PER_M * fwd);   // sideways movement ONLY comes from rolling forward + steering
  steerHeading(d, dt, d.lat - before, ds > 0 ? ds : 0);
  return d;
}

/** a bus whose state comes from another player's game: it keeps driving by itself between the reports (dead reckoning) and is only nudged
 *  gently towards each new report - so it moves exactly as smoothly as on the owner's screen, with no 4-times-a-second jerk */
export function stepRemote(d, dt, vt = 0) {
  d.tgtDelay = Math.max(0, d.tgtDelay + (1 - d.tgtRate) * dt);
  const before = d.lat;
  d.rate += (d.tgtRate - d.rate) * Math.min(1, dt * 6);
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);
  d.delay += (d.tgtDelay - d.delay) * Math.min(1, dt * 1.5);
  d.lat += (d.tgtLat - d.lat) * Math.min(1, dt * 5);
  const ds = vt * d.rate * dt; steerHeading(d, dt, d.lat - before, ds > 0 ? ds : 0);
  d.brk = d.tgtRate < d.rate - 0.03 ? 0.35 : Math.max(0, (d.brk || 0) - dt);
  return d;
}
