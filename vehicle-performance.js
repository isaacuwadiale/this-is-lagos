// THIS IS LAGOS - vehicle performance model.
// ONE source of truth used by BOTH the game (game.js) and the Admin Portal preview, so the numbers the admin sees are
// exactly how the car drives. Only these admin-set values change a car's performance:
//   top_speed (km/h), acceleration (1-100), braking (1-100), power_hp (engine power).
// Everything else - steering lock, turning angle, steering rate, wheel turn, cornering limit, reverse speed - is the
// Mercedes-Benz GLE 53 AMG Coupe's, defined in game.js, and is the same for every present and future car.

export const KMH_PER_UNIT = 1.125;        // the speedometer shows world units/s x 1.125 = km/h
export const METRES_PER_UNIT = 0.3125;    // 1 world unit = 0.3125 m (1.125 km/h = 0.3125 m/s)
export const REVERSE_MAX = 18;            // reverse top speed (units/s), unchanged
export const DEFAULT_SPECS = { top_speed: 124, acceleration: 50, braking: 50, power_hp: 110 };   // the GLE's original feel

const clamp = (x, a, b) => Math.max(a, Math.min(b, x));

export function perfFromSpecs(specs) {
  const s = specs || {};
  const num = (v, d) => { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; };
  const top = clamp(num(s.top_speed, DEFAULT_SPECS.top_speed), 20, 300);
  const A = clamp(num(s.acceleration, DEFAULT_SPECS.acceleration), 1, 100);
  const B = clamp(num(s.braking, DEFAULT_SPECS.braking), 1, 100);
  const hp = clamp(num(s.power_hp, DEFAULT_SPECS.power_hp), 1, 3000);
  return {
    topKmh: top,
    vMax: top / KMH_PER_UNIT,        // top speed in world units/s: the car really reaches and holds exactly this
    a0: 4 + A * 0.47,                // pull from standstill (units/s^2), from the acceleration rating
    p: Math.min(6, 1 + hp / 150),    // engine power: higher = keeps pulling hard closer to the top speed
    floor: 0.04,                     // the pull never fades to nothing, so the top speed is actually reached
    brake: 5 + B * 1.8               // braking force (units/s^2), from the braking rating (handbrake is x1.47)
  };
}

// One step of the car's speed. The game calls this every frame; the Admin Portal calls the same function to preview.
export function advanceSpeed(P, v, throttle, braking, handbrake, dt) {
  if (braking) {
    const dec = Math.min(Math.abs(v), (handbrake ? P.brake * 1.47 : P.brake) * dt);
    v -= Math.sign(v) * dec;
  } else if (throttle > 0) {
    v += P.a0 * Math.max(P.floor, 1 - Math.pow(Math.max(0, v) / P.vMax, P.p)) * dt;
  } else if (throttle < 0) {
    v += throttle * P.a0 * dt;       // reverse
  }
  if (throttle === 0) v *= Math.exp(-0.2 * dt);   // coasting drag
  return Math.max(-REVERSE_MAX, Math.min(P.vMax, v));
}

// What the numbers mean in real terms (used by the Admin Portal preview).
export function simulate(specs) {
  const P = perfFromSpecs(specs), dt = 0.005;
  const out = { topKmh: P.topKmh, zeroTo100: null, timeToTop: null, brakeFrom100Metres: null, brakeFrom100Seconds: null };
  let v = 0, t = 0;
  const v100 = 100 / KMH_PER_UNIT;
  while (t < 120) {
    v = advanceSpeed(P, v, 1, false, false, dt); t += dt;
    if (out.zeroTo100 === null && v * KMH_PER_UNIT >= 100 - 1e-6) out.zeroTo100 = t;
    if (v >= P.vMax - 1e-6) { out.timeToTop = t; break; }
  }
  if (P.topKmh >= 100) {
    v = v100; t = 0; let d = 0;
    while (v > 0.001 && t < 60) { const nv = advanceSpeed(P, v, -1, true, false, dt); d += (v + nv) / 2 * dt; v = nv; t += dt; }   // -1 = S key braking while moving forward
    out.brakeFrom100Metres = d * METRES_PER_UNIT; out.brakeFrom100Seconds = t;
  }
  return out;
}
