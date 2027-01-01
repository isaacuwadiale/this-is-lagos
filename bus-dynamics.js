// THIS IS LAGOS - BRT bus obstacle response.
// A bus brakes and waits when its lane is blocked. If the adjacent lane is clear,
// it rolls forward while steering out, passes the obstruction, and steers back.
// It never shoves an obstruction, slides sideways while stopped, or reverses into traffic.

export const D = {
  WAIT_AROUND: 0.8,      // pause before attempting a safe pass
  RELEASE_GAP: 7,        // clear distance required before releasing a full stop
  RELEASE_T: 0.7,        // clear duration required before pulling away
  LAT: 11,               // adjacent-lane offset in bus model units
  LAT_PER_M: 0.24,       // lateral travel is coupled to forward wheel travel
  BRAKE: 2.8,            // controlled but decisive braking
  ACCEL: 0.55,           // smooth pull-away
  CATCHUP: 1.5,          // recovery speed after a delay
  CRAWL: 0.35,            // slow forward movement while steering out
  PASS: 0.52,             // careful speed while passing / returning
  CLEAR_AHEAD: 55,
  EARLY: 62,             // start moving over this far from a standing obstruction
  STOP_GAP: 3,
  SLOW_DIST: 30,
  SEE: 80,
  BREAKS: [0, 3, 6, 10, 16, 24, 34, 46, 62, 80]
};
export const STATE = { run: 0, brake: 1, around: 2, ret: 3, push: 4, layby: 5, catchup: 6 };

export function newDyn(uid = '') {
  return {
    delay: 0, lat: 0, latGoal: 0, rate: 1, blockT: 0, state: 'run', pushing: false,
    owner: true, uid, remoteAt: 0, tgtDelay: 0, tgtLat: 0, tgtRate: 1,
    phase: '', phaseT: 0, noBack: false, hold: false, wait: false, waitT: 0,
    freeT: 0, clearFor: 0, gapS: 99, lane: 0, brk: 0, yawOff: 0, stW: 0
  };
}
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
// DEADLOCK BREAKER. Two buses standing in each other's way would wait for ever. block = the bus that stops me: { key, v, first, tangled }
// (first = I have the right of way, tangled = crossing paths or bodies already overlapping; a normal queue is neither). After a short wait
// the bus with the right of way drives out; if it does not, the other one goes a little later.
export function unstick(d, dt, block) {
  if (d.passLeft > 0) { d.passLeft -= dt; return; }
  if (!block || !block.tangled || block.v > 0.5 || d.rate > 0.05) { d.stuck = 0; return; }
  d.stuck = (d.stuck || 0) + dt;
  if (d.stuck > (block.first ? 1.5 : 4)) { d.passKey = block.key; d.passLeft = 10; d.stuck = 0; }
}
export const isRest = d => !(d.passLeft > 0) && !d.hold && !d.wait && d.delay < 0.05 && Math.abs(d.lat) < 0.05 && d.latGoal === 0 && d.rate > 0.99 && d.blockT === 0 && !d.pushing && !d.phase && Math.abs(d.yawOff || 0) < 0.01 && d.gapS > D.SEE - 2;

// Track heading from the actual forward/lateral distance travelled. The steering
// angle is calculated from path curvature and the bus wheelbase, so the visible
// front tyres turn when the bus changes direction. With no forward travel, neither
// the bus nor its steering state is allowed to drift.
function steerHeading(d, dt, latStep, ds) {
  if (ds > 1e-4) {
    const old = d.yawOff || 0;
    const pathHeading = Math.atan2(latStep, ds);
    d.yawOff = old + (pathHeading - old) * Math.min(1, ds * 0.25 + dt * 0.5);
    const curvature = (d.yawOff - old) / ds;
    const steerTarget = clamp(Math.atan(8 * curvature), -0.5, 0.5);
    d.stW = (d.stW || 0) + (steerTarget - (d.stW || 0)) * Math.min(1, dt * 8);
  }
}

/** Moves the bus across the road ONLY by steering (never sideways). State: ry = rear axle offset from the lane line, yawOff = body
 *  angle to the road, lat = offset of the bus centre, stW = front wheel angle. ds = distance rolled (negative = reversing);
 *  wb = wheelbase, b = rear axle to bus centre. Nothing changes while ds is 0. Reversing keeps to straight back. */
export function steerStep(d, ds, goal, wb, b) {
  if (d.ry === undefined) { d.ry = d.lat; d.yawOff = 0; d.stW = 0; }
  const n = Math.ceil(Math.abs(ds));
  for (let i = 0; i < n; i++) {
    const h = ds / n;
    const curve = h > 0 ? (clamp(Math.atan((goal - d.ry) / 24), -0.42, 0.42) - d.yawOff) / 6 : d.yawOff / 12;
    d.stW = clamp(Math.atan(curve * wb), -0.55, 0.55);
    d.yawOff += h * Math.tan(d.stW) / wb;
    d.ry += h * Math.sin(d.yawOff);
  }
  d.lat = d.ry + b * Math.sin(d.yawOff);
}

export const rateForGap = gap => gap <= D.STOP_GAP ? 0 : Math.min(1, Math.sqrt((gap - D.STOP_GAP) / D.SLOW_DIST));

/**
 * env.scan(lane) -> {gap, bus}; env.laneClear() -> true when the bus can return;
 * env.vt is timetable speed in units/s. The bus only changes lane while rolling.
 */
export function stepDyn(d, dt, env) {
  if (!(dt > 0)) return d;
  d.pushing = false; // pushing through another vehicle is deliberately disabled
  const lane = d.latGoal || 0;
  const m = env.scan(lane);
  if (d.lane !== lane) { d.lane = lane; d.gapS = m.gap; }
  if (m.gap < d.gapS) d.gapS = m.gap;
  else d.gapS += (m.gap - d.gapS) * Math.min(1, dt * 2);

  if (d.gapS <= D.STOP_GAP + 0.6) { d.hold = true; d.freeT = 0; }
  else if (d.hold) {
    d.freeT = m.gap >= D.STOP_GAP + D.RELEASE_GAP ? d.freeT + dt : 0;
    if (d.freeT >= D.RELEASE_T) { d.hold = false; d.gapS = m.gap; }
  }

  // a standing obstruction seen well ahead: change lane early, while still rolling, so the move is a normal drive
  if (d.latGoal === 0 && m.gap < D.EARLY && m.still && !env.dwelling && d.rate > 0.4) {
    const side = env.scan(D.LAT);
    if (side.gap > D.CLEAR_AHEAD) { d.latGoal = D.LAT; d.lane = D.LAT; d.gapS = side.gap; d.hold = false; d.freeT = 0; }
  }
  let rateT = 1;
  const blocked = d.hold;
  if (blocked) {
    d.blockT += dt;
    d.state = 'brake';
    rateT = 0;
    // Do not reverse or push. Wait until a genuinely clear adjacent lane exists.
    if (d.latGoal === 0 && d.blockT >= D.WAIT_AROUND && !env.dwelling) {
      const side = env.scan(D.LAT);
      if (side.gap > D.CLEAR_AHEAD) {
        d.latGoal = D.LAT;
        d.lane = D.LAT;
        d.gapS = side.gap;
        d.hold = false;
        d.freeT = 0;
        d.state = 'around';
      } else {
        d.wait = true;
        d.state = 'brake';
      }
    }
  } else {
    d.blockT = 0;
    d.wait = false;
    if (d.latGoal !== 0) {
      d.state = 'around';
      rateT = d.lat >= d.latGoal - 0.5 ? D.CATCHUP : d.gapS > D.SLOW_DIST ? 1 : D.CRAWL;   // pull out, then pass at speed
      if (d.lat >= d.latGoal - 0.5 && env.laneClear()) {
        d.latGoal = 0;
        d.lane = 0;
        d.gapS = 99;
        d.state = 'ret';
      }
    } else if (d.lat > 0.3) {
      d.state = 'ret';
      rateT = 1;
    } else if (d.delay > 0.02) {
      d.state = 'catchup';
      rateT = D.CATCHUP;
    } else {
      d.state = 'run';
    }
    d.clearFor = d.gapS > D.SEE - 6 ? d.clearFor + dt : 0;
  }

  const err = rateT - d.rate;
  const lim = (err < 0 ? D.BRAKE : D.ACCEL) * dt;
  d.rate += clamp(err * Math.min(1, dt * 6), -lim, lim);
  if (Math.abs(rateT - d.rate) < 0.004) d.rate = rateT;
  if (rateT === 0 && d.rate < 0.015) d.rate = 0;
  d.brk = rateT < d.rate - 0.03 ? 0.35 : Math.max(0, (d.brk || 0) - dt);
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);

  const ds = (env.vt || 0) * d.rate * dt;
  const before = d.lat;
  const fwd = Math.max(0, ds);
  const ease = clamp(0.25 + Math.min(Math.abs(d.latGoal - d.lat), Math.abs(d.lat - (d.latGoal ? 0 : D.LAT))) / 4, 0.25, 1);   // gentle start and finish
  d.lat += clamp(d.latGoal - d.lat, -D.LAT_PER_M * ease * fwd, D.LAT_PER_M * ease * fwd);
  steerHeading(d, dt, d.lat - before, ds);
  return d;
}

/** Remote buses interpolate authoritative motion reports. */
export function stepRemote(d, dt, vt = 0) {
  d.tgtDelay = Math.max(0, d.tgtDelay + (1 - d.tgtRate) * dt);
  d.rate += (d.tgtRate - d.rate) * Math.min(1, dt * 6);
  if (d.tgtRate <= 0.01 && d.rate < 0.015) d.rate = 0;
  d.delay = Math.max(0, d.delay + (1 - d.rate) * dt);
  // While the authoritative bus is stopped, do not chase quantized network
  // delay updates: that correction makes a parked bus tremble by tiny amounts.
  if (d.tgtRate > 0.01) d.delay += (d.tgtDelay - d.delay) * Math.min(1, dt * 1.5);
  const ds = vt * d.rate * dt;
  const before = d.lat;
  // Remote lane changes obey the same tyre/forward-motion constraint as the owner.
  // This prevents a bus from drifting sideways while its wheels are stationary.
  const maxLat = D.LAT_PER_M * Math.max(0, ds);
  d.lat += clamp(d.tgtLat - d.lat, -maxLat, maxLat);
  steerHeading(d, dt, d.lat - before, ds);
  d.brk = d.tgtRate < d.rate - 0.03 ? 0.35 : Math.max(0, (d.brk || 0) - dt);
  return d;
}

// ---------------------------------------------------------------- distance to the next shelter stop
/** target = stop position on the loop, d.since = distance driven since the last stop was served, count = stops on the line.
 *  A line with ONE stop has that same shelter as its next stop: just served, it is a whole lap ahead, not here again. */
export function distToStop(d, target, L, count) {
  let a = (((target - d.s) % L) + L) % L; if (a > L / 2) a -= L;
  return count === 1 && d.since < L / 2 && a <= 0.3 ? a + L : a;
}

// ---------------------------------------------------------------- never more than MAX_SHELTER seconds at a shelter
export const MAX_SHELTER = 300;   // 5 minutes
/** Adds up the time a bus has stayed around one shelter (standing, creeping or reversing). true = its time is up.
 *  s = bus position on the loop, stops = [{ rel }], L = loop length, near = how close counts as "at the shelter". */
export function overstayed(d, dt, s, stops, L, near) {
  const dist = q => { const a = (((q.rel - s) % L) + L) % L; return Math.min(a, L - a); };
  if (d.shStop === undefined || !stops[d.shStop] || dist(stops[d.shStop]) > near) { d.shStop = stops.findIndex(q => dist(q) <= near); d.shT = 0; }
  if (d.shStop < 0) { d.shStop = undefined; return false; }
  d.shT += dt;
  return d.shT >= MAX_SHELTER;
}

// ---------------------------------------------------------------- live driving: the light and the traffic drive the bus
export const DRIVE = { ACC: 16, BRAKE: 18, CRUISE: 40, MIN: 28, MAX: 50, TURN: 16, KEEP: 4 };
/** one frame. env: stop (distance to the next stop point), turn (distance to the next corner, 0 = in it), light (distance to a
 *  stop line that says stop, or Infinity), gap (free road ahead of the nose), lag (distance behind the timetable). Returns distance moved. */
export function drive(d, dt, env) {
  const R = DRIVE, cap = x => Math.sqrt(2 * R.BRAKE * Math.max(x, 0));
  if (d.wait5 > 0) { d.wait5 -= dt; d.v = 0; return 0; }
  if (d.back > 0) {   // reversing out of a jam: slowly, and only while the road behind is clear
    d.v = 0; if (!env.rearClear) return 0;
    const b = Math.min(7 * dt, d.back); d.back -= b; if (d.back <= 0 && d.jammed) { d.pause = 15; d.jammed = false; }   // out of a standoff: wait 15 s, then go
    return -b;
  }
  if (d.pause > 0) { d.pause -= dt; d.v = 0; return 0; }   // let the other bus through first
  const want = clamp(R.CRUISE * (1 + env.lag / 300), R.MIN, R.MAX);
  const free = Math.min(env.stop, env.light, env.gap - R.KEEP);
  d.v = Math.max(0, Math.min(d.v + R.ACC * dt, want, cap(free), Math.sqrt(R.TURN * R.TURN + 2 * R.BRAKE * env.turn)));
  if (free > 0.5) d.v = Math.max(d.v, Math.min(3, free * 3));
  return Math.max(0, Math.min(d.v * dt, free));                     // never past a red line, a stop, or into what is ahead
}
