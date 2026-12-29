// New-city bus lines. Same buses and timetable engine as the old city; only the road geometry differs.
import { COVER, LINE_PATHS } from './new-city-lines-data.js';
import { EXTRA_PATHS } from './extra-lines-data.js';
import { FIXED, MORE_PATHS } from './flyover-fixes.js';
import * as D from './expansion-data.js';
import { shelterStops, approachLight } from './expansion-roads.js';
import { scheduleSteps, lightInfo, HOLD_BACK, BUS_LEN_HALF, quarter } from './bus-planner.js';

// end points [x1, z1, x2, z2] (both in the new city), colour name, colour
const LINES = [
  [-15000, -840, 15000, -840, 'Green', 0x1e8e3e], [-15000, -3360, 15000, -3360, 'Light Green', 0x8bd66b],
  [-15000, 3360, 15000, 3360, 'Blue', 0x1a53c6], [0, -15000, -13440, 6720, 'Light Blue', 0x6ec6f5],
  [3360, -15000, 13759, 6720, 'Very Dark Green', 0x0b3d20], [-3360, -15000, -10080, 10080, 'Navy', 0x0d1f5c],
  [-15000, -10080, 15000, -10080, 'Teal', 0x0f8b8d], [-10080, -15000, -10080, 13440, 'Mint', 0x66e0b0],
  [10080, -15000, 10080, 13440, 'Sky Blue', 0x35a7ff], [-15000, -6720, 15000, -6720, 'Lime', 0xb5e61d],
  [-15000, -13440, 15000, -13440, 'Royal Blue', 0x4361ee], [-6720, -15000, -6720, 13440, 'Forest Green', 0x2d6a4f]
];
const DIR = t => D.lineDir(t);
function colourFor(i) {   // every line its own colour, right round the colour wheel
  const h = (i * 0.618034) % 1, l = [0.3, 0.45, 0.62][i % 3], a = 0.75 * Math.min(l, 1 - l);
  const c = n => Math.round(255 * (l - a * Math.max(-1, Math.min((n + h * 12) % 12 - 3, 9 - (n + h * 12) % 12, 1))));
  const hue = ['Red', 'Orange', 'Yellow', 'Lime', 'Green', 'Mint', 'Cyan', 'Sky Blue', 'Blue', 'Violet', 'Purple', 'Pink'][Math.floor(h * 12)];
  return [['Dark ', '', 'Light '][i % 3] + hue + ' ' + (i + 1), (c(0) << 16) | (c(8) << 8) | c(4)];
}
const wait = () => new Promise(r => setTimeout(r, 15));
// v63: the lines are worked out while you play, so the work is done in small slices: at most SLICE ms, then the game gets time to draw
const SLICE = 6;
let sliceFrom = 0;
async function pace() { if (performance.now() - sliceFrom > SLICE) { await new Promise(r => setTimeout(r, 12)); sliceFrom = performance.now(); } }
// where a traffic light stands depends only on the road, not on the line: work it out once per junction arm
const LIGHT_AT = new WeakMap();
const lightAt = (j, a) => { let g = LIGHT_AT.get(a); if (g === undefined) LIGHT_AT.set(a, g = approachLight(j, a)); return g; };
// distance from (x, z) to a line's path, to decide which line to build next
function pathDist(p, x, z) {
  let best = Infinity;
  for (let i = 1; i < p.length; i++) {
    const [ax, az] = p[i - 1], dx = p[i][0] - ax, dz = p[i][1] - az, u = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, (x - ax - dx * u) ** 2 + (z - az - dz * u) ** 2);
  }
  return best;
}

// ---------------------------------------------------------------- straight, direct paths
const dist = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1]);
const offLine = (p, a, b) => { const l = dist(a, b) || 1; return Math.abs((p[0] - a[0]) * (b[1] - a[1]) - (p[1] - a[1]) * (b[0] - a[0])) / l; };
const ASPHALT = new Map();
const onAsphalt = (x, z) => {
  const key = Math.round(x / 4) * 100003 + Math.round(z / 4); let v = ASPHALT.get(key);
  if (v === undefined) ASPHALT.set(key, v = asphaltAt(x, z));
  return v;
};
const asphaltAt = (x, z) => {
  if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF) return Math.abs(x - Math.round(x / 210) * 210) < 20 || Math.abs(z - Math.round(z / 210) * 210) < 20;
  return D.onRoad(x, z, -5);
};
function paved(a, b) {   // is the whole straight line a -> b on asphalt?
  const n = Math.max(1, Math.ceil(dist(a, b) / 8));
  for (let k = 0; k <= n; k++) if (!onAsphalt(a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n)) return false;
  return true;
}
/** Remove the zigzags from a centre-line path: no doubling back, no detours through every node of a big junction - one road straight into the next. */
export function cleanPath(path) {
  const p = [];
  for (const q of path) if (!p.length || dist(p[p.length - 1], q) > 1) p.push([q[0], q[1]]);
  for (let changed = true, guard = 0; changed && guard < 60; guard++) {
    changed = false;
    // 1. out-and-back loops: the path comes back to where it was a moment ago
    for (let i = 0; i < p.length - 2; i++) {
      let run = dist(p[i], p[i + 1]), cut = 0;
      for (let j = i + 2; j < p.length && run < 340; j++) { run += dist(p[j - 1], p[j]); if (dist(p[i], p[j]) < 16 && run > 2 * dist(p[i], p[j])) cut = j; }
      if (cut && cut < p.length - 1) { p.splice(i + 1, cut - i); changed = true; }
    }
    // 2. points in the middle of a straight road, and spikes that reverse on it
    for (let i = 1; i < p.length - 1; i++) {
      const a = p[i - 1], b = p[i], c = p[i + 1];
      if (offLine(b, a, c) < 1.5 && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) >= 0) { p.splice(i, 1); changed = true; i--; continue; }
      if ((offLine(c, a, b) < 6 || offLine(a, b, c) < 6) && (b[0] - a[0]) * (c[0] - b[0]) + (b[1] - a[1]) * (c[1] - b[1]) < 0 && Math.min(dist(a, b), dist(b, c)) < 150 && paved(a, c)) { p.splice(i, 1); changed = true; i--; }
    }
    // 3. a short hop inside a junction cluster: join the road before straight to the road after
    for (let i = 1; i < p.length - 2; i++) {
      for (let hop = 1; hop <= 3 && i + hop < p.length - 1; hop++) {
        const a = p[i - 1], b = p[i], c = p[i + hop], d = p[i + hop + 1];
        let len = 0; for (let k = i; k < i + hop; k++) len += dist(p[k], p[k + 1]);
        if (len > 150) break;
        const ux = b[0] - a[0], uz = b[1] - a[1], vx = d[0] - c[0], vz = d[1] - c[1], cr = ux * vz - uz * vx, sin = cr / (Math.hypot(ux, uz) * Math.hypot(vx, vz) || 1);
        if (Math.abs(sin) > 0.3) {   // the two roads cross: turn once, where they meet
          const t = ((c[0] - a[0]) * vz - (c[1] - a[1]) * vx) / cr, X = [a[0] + ux * t, a[1] + uz * t];
          if (t > 0.05 && (d[0] - X[0]) * vx + (d[1] - X[1]) * vz > 0 && dist(X, b) < 190 && dist(X, c) < 190 && paved(a, X) && paved(X, d)) { p.splice(i, hop + 1, X); changed = true; break; }
        } else if (ux * vx + uz * vz > 0 && offLine(c, a, b) < 30 && paved(a, d)) { p.splice(i, hop + 1); changed = true; break; }
      }
    }
    // 4. any other wiggle that a straight piece of asphalt replaces
    for (let i = 0; i < p.length - 2; i++) {
      for (let j = Math.min(p.length - 1, i + 6); j > i + 1; j--) {
        const direct = dist(p[i], p[j]); if (direct > 260) continue;
        let run = 0; for (let k = i; k < j; k++) run += dist(p[k], p[k + 1]);
        if (run > direct * 1.12 && paved(p[i], p[j])) { p.splice(i + 1, j - i - 1); changed = true; break; }
      }
    }
  }
  return p;
}
function roadHalfAt(ctx, cache, a, b) {   // half width of the road under the middle of a -> b that runs the same way
  const x = (a[0] + b[0]) / 2, z = (a[1] + b[1]) / 2, l = dist(a, b) || 1, hx = (b[0] - a[0]) / l, hz = (b[1] - a[1]) / l;
  if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF) return ctx.halfAt(x, z);
  if (Math.abs(Math.max(Math.abs(x), Math.abs(z)) - D.RING) < 2) return D.RING_HALF;
  let best = null, bd = 1e9;
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (const s of netAt(cache, Math.floor(x / D.CS) + i, Math.floor(z / D.CS) + j).segs) {
    if (Math.abs(hx * s.dx + hz * s.dz) < 0.97) continue;
    const u = Math.max(0, Math.min(s.len, (x - s.ax) * s.dx + (z - s.az) * s.dz)), d = Math.hypot(x - s.ax - s.dx * u, z - s.az - s.dz * u);
    if (d < bd) { bd = d; best = s; }
  }
  return best && bd < best.info.hw ? best.info.hw : 24;
}
function netAt(cache, i, j) { const k = 'n' + i + ',' + j; let n = cache.get(k); if (!n) cache.set(k, n = D.network(i, j)); return n; }

// read the road map around a long path a few squares at a time, so no single step has to read all of it at once
async function warm(road, cache) {
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1], b = road[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (D.CS / 2)) || 1;
    for (let k = 0; k <= n; k++) {
      const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n;
      if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF) continue;
      for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) { netAt(cache, Math.floor(x / D.CS) + p, Math.floor(z / D.CS) + q); await pace(); }
    }
  }
}

// ---------------------------------------------------------------- the stop lines this line has to obey
function lightsFor(ctx, rs, L, s0, cache, ring) {
  const { X, Z, N, ds } = rs, found = [], grid = new Map(), seen = new Set();
  const env = ctx.env || {};
  const heading = k => { const a = (k - 2 + N) % N, b = (k + 2) % N, dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz) || 1; return [dx / l, dz / l]; };
  const junctions = [];
  for (let k = 0; k < N; k += 8) {
    if (Math.max(Math.abs(X[k]), Math.abs(Z[k])) <= D.OLD_HALF) continue;
    const ci = Math.floor(X[k] / D.CS), cj = Math.floor(Z[k] / D.CS);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) { const key = (ci + i) + ',' + (cj + j); if (seen.has(key)) continue; seen.add(key); junctions.push(...netAt(cache, ci + i, cj + j).junctions.filter(q => q.arms.length >= 3)); }
  }
  for (let k = 0; k < N; k++) { const key = Math.floor(X[k] / 200) + ',' + Math.floor(Z[k] / 200); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(k); }
  const samplesNear = (x, z) => { const out = []; for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) out.push(...(grid.get((Math.floor(x / 200) + i) + ',' + (Math.floor(z / 200) + j)) || [])); return out; };
  const turnOf = (a, b) => { const cr = a[0] * b[1] - a[1] * b[0], dot = a[0] * b[0] + a[1] * b[1]; return dot < -0.7 ? 'U' : cr > 0.45 ? 'R' : cr < -0.45 ? 'L' : 'S'; };
  for (const j of junctions.concat(ring)) {
    const near = samplesNear(j.x, j.z); if (!near.length) continue;
    for (const a of j.arms) {
      const g = lightAt(j, a); if (!g) continue;                       // no gantry on this approach = no light to obey
      const back = g.clear + HOLD_BACK - 3, hw = a.info.hw;
      for (const k of near) {
        const rx = X[k] - j.x, rz = Z[k] - j.z, t = rx * a.dx + rz * a.dz, o = -rx * a.dz + rz * a.dx;
        if (Math.abs(t - back) > ds / 2 + 0.01 || o > 0 || o < -hw) continue;
        const h = heading(k); if (h[0] * a.dx + h[1] * a.dz > -0.9) continue;                   // must be driving INTO the junction on this arm
        const after = heading((k + Math.ceil((back + g.clear + 45) / ds)) % N);
        found.push({ s: k * ds, span: back + g.clear + BUS_LEN_HALF, clear: Math.min(130, back + g.clear + BUS_LEN_HALF), turn: turnOf(h, after), free: D.unsignalled(j, a), ph: D.sigPhase, per: D.SIG_CYCLE, off: D.sigOffset(j.x, j.z), grp: D.sigGroup(j.arms, a) });
      }
    }
  }
  if (env.armOpen) for (let k = 0; k < N; k++) {                              // old-city junctions (30 s lights)
    const x = X[k], z = Z[k]; if (Math.max(Math.abs(x), Math.abs(z)) > D.OLD_HALF) continue;
    const h = heading(k), ax = Math.abs(h[0]) > 0.99, az = Math.abs(h[1]) > 0.99; if (!ax && !az) continue;
    const i = Math.round(x / 210), j = Math.round(z / 210), ahead = (i * 210 - x) * h[0] + (j * 210 - z) * h[1], half = ctx.halfAt(i * 210, j * 210), back = half + HOLD_BACK;
    if (Math.abs(ahead - back) > ds / 2 + 0.01 || Math.abs(ax ? z - j * 210 : x - i * 210) > half) continue;
    const after = heading((k + Math.ceil((back + half + 45) / ds)) % N), dirOf = v => Math.abs(v[0]) > Math.abs(v[1]) ? (v[0] > 0 ? 1 : 3) : (v[1] > 0 ? 0 : 2);
    const li = lightInfo(env, { i, j, dIn: dirOf(h), dOut: dirOf(after), turn: turnOf(h, after) });
    if (li) found.push({ jx: i * 210, jz: j * 210, s: k * ds, span: back + half + BUS_LEN_HALF, clear: Math.min(130, back + half + BUS_LEN_HALF), ...li });
  }
  const holds = found.map(h => ({ ...h, rel: (h.s - s0 + L * 2) % L })).sort((a, b) => a.rel - b.rel), out = [];
  for (const h of holds) { const prev = out[out.length - 1]; if (!prev || h.rel - prev.rel > prev.span) out.push(h); }   // junction clusters: one stop line, never a second one inside the crossing
  return out;
}

function laneOf(pts, hw, lanes) {   // points are [x, z, same-direction lanes of the stretch ending there]; right-hand lane of a road, with a smooth imaginary lane through every junction turn
  const seg = [];
  for (let i = 1; i < pts.length; i++) {
    const [ax, az] = pts[i - 1], [bx, bz] = pts[i], len = Math.hypot(bx - ax, bz - az); if (len < 1) continue;
    const dx = (bx - ax) / len, dz = (bz - az) / len, off = hw[i - 1] - 6, n = lanes[i - 1];
    seg.push({ dx, dz, len, n, a: [ax - dz * off, az + dx * off], b: [bx - dz * off, bz + dx * off] });
  }
  const out = [[...seg[0].a, seg[0].n]];
  for (let i = 1; i < seg.length; i++) {
    const p = seg[i - 1], q = seg[i], cross = p.dx * q.dz - p.dz * q.dx, both = Math.min(p.n, q.n);
    if (p.dx * q.dx + p.dz * q.dz < -0.5 && Math.abs(cross) < 0.5) { out.push([...p.b, p.n], [...q.a, both]); continue; }   // turning round at the end of a spur
    if (Math.abs(cross) < 0.15) {   // straight on: a change of road width is taken as a long gentle taper, not a sideways jerk
      const t = Math.min(40, p.len * 0.45, q.len * 0.45);
      out.push([p.b[0] - p.dx * t, p.b[1] - p.dz * t, p.n], [q.a[0] + q.dx * t, q.a[1] + q.dz * t, both]); continue;
    }
    const u = ((q.a[0] - p.b[0]) * q.dz - (q.a[1] - p.b[1]) * q.dx) / cross, c = [p.b[0] + p.dx * u, p.b[1] + p.dz * u];   // where the two lanes meet
    const r = Math.max(1, Math.min(60, p.len * 0.4, q.len * 0.4)), s = [c[0] - p.dx * r, c[1] - p.dz * r], e = [c[0] + q.dx * r, c[1] + q.dz * r];
    for (let k = 0; k <= 8; k++) { const f = k / 8, g = 1 - f; out.push([g * g * s[0] + 2 * g * f * c[0] + f * f * e[0], g * g * s[1] + 2 * g * f * c[1] + f * f * e[1], k ? both : p.n]); }
  }
  out.push([...seg[seg.length - 1].b, seg[seg.length - 1].n]);
  return out;
}
export function offRoad(road, cache) {   // share of a path (new-city part) that is not on a built road piece
  let all = 0, off = 0;
  for (let i = 1; i < road.length; i++) {
    const a = road[i - 1], b = road[i], n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 40));
    for (let k = 0; k < n; k++) {
      const x = a[0] + (b[0] - a[0]) * k / n, z = a[1] + (b[1] - a[1]) * k / n; if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF + 200) continue;
      const heading = [b[0] - a[0], b[1] - a[1]], hl = Math.hypot(...heading) || 1;
      if ((D.decksAt(x, z) || []).some(d => d.y > 0.02 && d.y < 6.5 && !(Math.abs((heading[0] * d.sp.dx + heading[1] * d.sp.dz) / hl) > 0.99 && Math.abs(d.o) < (d.sp.info?.hw ?? 12) + 2))) off += 1000;   // under a deck too low for a bus
      all++; let ok = false;
      for (let ci = -1; ci <= 1 && !ok; ci++) for (let cj = -1; cj <= 1 && !ok; cj++) {
        const key = 'r' + (Math.floor(x / D.CS) + ci) + ',' + (Math.floor(z / D.CS) + cj); let segs = cache.get(key); if (!segs) cache.set(key, segs = D.network(Math.floor(x / D.CS) + ci, Math.floor(z / D.CS) + cj).segs);
        ok = segs.some(s => { const u = Math.max(0, Math.min(s.len, (x - s.ax) * s.dx + (z - s.az) * s.dz)); return Math.hypot(x - s.ax - s.dx * u, z - s.az - s.dz * u) < s.info.hw + 6; });
      }
      if (!ok) off++;
    }
  }
  return all ? off / all : 0;
}
export function geometry(ctx, road, cache) {   // out on the right-hand lane, turn round, back on the other side
  const dense = [];
  for (let i = 1; i < road.length; i++) { const a = road[i - 1], b = road[i], n = Math.ceil(dist(a, b) / 20); for (let k = 0; k < n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  dense.push(road[road.length - 1]);
  const hw = road.slice(1).map((p, i) => roadHalfAt(ctx, cache, road[i], p));
  // lanes each way: new-city roads have 12 per lane (plus a highway median); old-city avenues always have 2 (the tram strip is not a lane)
  const lanes = hw.map((h, i) => Math.max(Math.abs(road[i][0] + road[i + 1][0]), Math.abs(road[i][1] + road[i + 1][1])) / 2 <= D.OLD_HALF ? 2 : Math.max(1, Math.floor(h / 12)));
  const loop = laneOf(road, hw, lanes).concat(laneOf(road.slice().reverse(), hw.slice().reverse(), lanes.slice().reverse())); loop.push(loop[0]);
  const cum = [0]; for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]));
  const L = cum[cum.length - 1], N = Math.round(L / 4), ds = L / N, X = new Float32Array(N), Z = new Float32Array(N), LN = new Uint8Array(N);
  for (let k = 0, p = 0; k < N; k++) { const s = k * ds; while (p < cum.length - 2 && cum[p + 1] < s) p++; const f = (s - cum[p]) / (cum[p + 1] - cum[p] || 1); X[k] = loop[p][0] + (loop[p + 1][0] - loop[p][0]) * f; Z[k] = loop[p][1] + (loop[p + 1][1] - loop[p][1]) * f; LN[k] = loop[p + 1][2]; }
  return { rs: { X, Z, N, ds }, L, dense, lanes: LN };
}

export async function shelters(ctx, dense, cache) {
  const out = [], keys = new Set();
  for (const [x, z] of dense) {
    if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF) { const s = ctx.oldStop(x, z); if (s) out.push(s); continue; }
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) keys.add((Math.floor(x / D.CS) + i) + ',' + (Math.floor(z / D.CS) + j));
  }
  let n = 0;
  for (const k of keys) {
    if (!cache.has(k)) { if (++n % 8 === 0) await wait(); const found = []; for (const s of D.network(...k.split(',').map(Number)).segs) for (const q of shelterStops(s)) { const x = s.ax + s.dx * q.shel, z = s.az + s.dz * q.shel; found.push({ x, z, dx: s.dx, dz: s.dz, axis: 'n', gi: Math.round(x), c: Math.round(z) }); } cache.set(k, found); }
    out.push(...cache.get(k));
  }
  return out;
}

export function stopsOnLoop({ rs: { X, Z, N, ds }, L }, list) {
  const stops = [], grid = new Map();
  for (let k = 0; k < N; k++) { const key = Math.floor(X[k] / 100) + ',' + Math.floor(Z[k] / 100); let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(k); }
  for (const q of list) for (const dir of [0, 1]) {
    let best = -1, bd = 70; const cx = Math.floor(q.x / 100), cz = Math.floor(q.z / 100), near = [];
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) near.push(...(grid.get((cx + i) + ',' + (cz + j)) || []));
    for (const k of near) { if ((k >= N >> 1) !== !!dir) continue; const d = Math.hypot(X[k] - q.x, Z[k] - q.z); if (d < bd) { const j = (k + 1) % N; if (Math.abs((X[j] - X[k]) * q.dx + (Z[j] - Z[k]) * q.dz) > 0.9 * ds) { bd = d; best = k; } } }
    if (best >= 0) stops.push({ rel: best * ds, axis: q.axis, gi: q.gi, c: q.c, dir });
  }
  stops.sort((a, b) => a.rel - b.rel);
  const kept = stops.filter((s, i) => !i || s.rel - stops[i - 1].rel > 60), s0 = kept[0]?.rel;
  for (const s of kept) { s.rel -= s0; s.s = s.rel; }
  return { stops: kept, s0, L };
}

export async function buildNewCityLines(bus, ctx) {
  const cache = new Map();
  const ring = ctx.ringSignals ? ctx.ringSignals() : [], env = ctx.env || {};
  const jobs = COVER.concat(LINES.map((l, i) => ({ ends: l, p: LINE_PATHS[i] })), EXTRA_PATHS.map(p => ({ p, extra: true })), MORE_PATHS.map(p => ({ p, extra: true })));
  // every line's number is fixed before anything is built, so it is the same for every player whatever order the lines are built in
  const todo = [];
  let plain = 500, extra = 2000, done = 0;
  for (let [n, job] of jobs.entries()) {
    if (n in FIXED) { if (!FIXED[n]) continue; job = { ...job, p: FIXED[n] }; }
    const e = job.ends;
    todo.push({ n, job, id: job.extra ? extra++ : plain++, path: job.p || [[e[0], e[1]], [e[2], e[3]]] });
  }
  // nearest to the player first (measured again when the player has moved far)
  let fromX = Infinity, fromZ = Infinity;
  while (todo.length) {
    const at = ctx.playerPos ? ctx.playerPos() : { x: 0, z: 0 };
    if (Math.hypot(at.x - fromX, at.z - fromZ) > 600) { fromX = at.x; fromZ = at.z; for (const t of todo) t.d = pathDist(t.path, fromX, fromZ); todo.sort((a, b) => b.d - a.d || b.n - a.n); }
    const { n, job, id } = todo.pop();
    await pace();
    const [colorName, color] = colourFor(n);
    try {
      const raw = job.p || ctx.path(...job.ends.slice(0, 4)); if (!raw) { console.warn('[NEW BUS] no road', colorName); continue; }
      const road = cleanPath(raw); if (road.length < 2) continue;
      if (!job.p && offRoad(road, cache) > 0.03) { console.warn('[NEW BUS] ' + colorName + ' skipped: its path leaves the built roads'); continue; }
      await warm(road, cache);
      const g = geometry(ctx, road, cache), list = await shelters(ctx, g.dense, cache);   // stops are always at the REAL shelters beside the road
      await pace();
      const { stops, s0 } = stopsOnLoop(g, list);
      if (!stops.length) continue;
      const { X, Z, N, ds } = g.rs, ind = new Uint8Array(N), turns = [];
      for (let k = 0; k < N; k++) {   // corners: slow down and signal
        const h = j => Math.atan2(X[(k + j + 1 + N) % N] - X[(k + j + N) % N], Z[(k + j + 1 + N) % N] - Z[(k + j + N) % N]);
        const a = Math.atan2(Math.sin(h(6) - h(-6)), Math.cos(h(6) - h(-6))); if (Math.abs(a) < 0.5) continue;
        ind[k] = a > 0 ? 1 : 2; const rel = (k * ds - s0 + g.L) % g.L; turns.push({ rE: rel, rX: rel + ds, turn: a > 0 ? 'L' : 'R', v: Math.abs(a) > 2 ? 11 : 16 });
      }
      await pace();
      const P = { rs: g.rs, s0, L: g.L, stops, holds: lightsFor(ctx, g.rs, g.L, s0, cache, ring), passes: [], ind, turns };
      await pace();
      const timetable = async () => { const it = scheduleSteps(env, P, id); for (;;) { const q = it.next(); if (q.done) return q.value; await pace(); } };
      let s = await timetable();
      if (!s) { console.warn('[NEW BUS] a light never opens', colorName); P.holds = []; s = await timetable(); }
      if (!s) { console.warn('[NEW BUS] no timetable fits', colorName); continue; }
      if (s.fleet > 60) { console.warn('[NEW BUS] too long', colorName, s.fleet); continue; }
      const r = s.sim, route = { id, name: 'BUS ' + id, color, fleet: s.fleet, H: s.H, phase: s.phase, T: s.T, L: g.L, ...g.rs, lanes: g.lanes, s0, stops, holds: P.holds, turns, passes: [], ind, dt: 0.4, S: quarter(r.S, Float32Array), V: quarter(r.V, Float32Array), F: quarter(r.F, Uint8Array), D: quarter(r.D, Float32Array), arr: r.arr };
      const names = [stops[0], stops.filter(s => !s.dir).pop() || stops[0]].map(s => { const k = Math.floor(((s.rel + s0) % g.L) / ds) % N; return ctx.streetAt(X[k], Z[k]); });
      Object.assign(route, { newCity: true, turnRel: g.L / 2 - s0, farStop: -1, ends: names });
      await pace();
      bus.addRoute(route, { colorName, color, color2: color });
      if (++done % 20 === 0) ctx.onAdded();
    } catch (e) { console.error('[NEW BUS]', colorName, e); }
  }
  ctx.onDone?.();
}
