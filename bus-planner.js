// THIS IS LAGOS - BRT bus planner (pure maths, no 3D, no network).
//
// What it does
//  * Builds a winding closed loop for a bus route on the junction grid (only fully open road stretches are used).
//  * Simulates ONE lap of a bus: it accelerates, brakes for every bus stop, waits DWELL seconds there (doors open),
//    obeys the traffic lights (they run on the shared clock, so the lap is the same every time) and takes corners slowly.
//  * v62: each line has its own fixed interval H (see scheduleLine below). With `fleet` buses spaced H seconds apart, a bus of this
//    route arrives at every stop at the same clock times every day.
//  * The result is a timetable (position along the route for every 0.1 s of the lap). Every player's game computes the same
//    positions from the shared clock, so everybody sees the same buses without any network traffic.
//
// Conventions (same as game.js): junction (i, j) is at x = i*S, z = j*S.  Directions: 0 = +z, 1 = +x, 2 = -z, 3 = -x.
// Right-hand traffic: the right of travel (dx, dz) is (-dz, dx).  Road (axis 'x', i) runs along z at x = i*S, road (axis 'z', j)
// runs along x at z = j*S; block c of a road is the stretch between junction c and c + 1.

export const HEADWAY = 240;   // seconds between two buses of one route = arrival interval at every stop
export const DWELL = 5;       // seconds a bus stands at a stop with its doors open
export const DT = 0.1;        // timetable resolution (seconds)
export const BUS_SHARE = 0.4;    // share of each line's buses that is put on the road (0.4 = 60% fewer, so that they do not hold up the traffic)
// Take buses off a line. The ones that stay keep their own timetable places (evenly picked), so they still meet the same traffic lights.
export function thinLine(route, share = BUS_SHARE) {
  if (route.slots) return route;
  const all = route.fleet, keep = Math.max(1, Math.round(all * share));
  route.slots = Array.from({ length: keep }, (_, m) => Math.round(m * all / keep)); route.fleet = keep;
  return route;
}
export const DS = 2;          // route polyline resolution (world units)

const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const BUS_LEN_HALF = 24.6;    // half the bus length in world units (12.84 m / 0.3125, times 1.2: the buses are 20 % bigger)
const HOLD_BACK = 35;         // bus centre stops this far before the junction edge, so its nose is just behind the stop line
const ACC = 7, BRAKE_STOP = 8, BRAKE_LOOK = 7, TURN_V = 16, MAX_V = 52, MIN_V = 18;   // world units / s, / s^2

const blk = (i, j, d) => d === 0 ? ['x', i, j] : d === 2 ? ['x', i, j - 1] : d === 1 ? ['z', j, i] : ['z', j, i - 1];
const step = (i, j, d) => [i + DIRS[d][0] * (d % 2 === 1 ? 1 : 0), j + DIRS[d][1] * (d % 2 === 0 ? 1 : 0)];

// ---------------------------------------------------------------- the loop on the grid
// A "comb" loop that visits every junction of a W x H rectangle once (H even): rows snake east / west, a spine closes the loop.
function combCycle(i0, j0, W, H) {
  const out = [], i1 = i0 + W - 1;
  for (let k = 0; k < H; k++) {
    const j = j0 + k;
    if (k % 2 === 0) for (let i = k === 0 ? i0 : i0 + 1; i <= i1; i++) out.push([i, j]);
    else for (let i = i1; i >= i0 + 1; i--) out.push([i, j]);
  }
  for (let j = j0 + H - 1; j >= j0 + 1; j--) out.push([i0, j]);
  return out;
}
const dirOf = (a, b) => b[0] > a[0] ? 1 : b[0] < a[0] ? 3 : b[1] > a[1] ? 0 : 2;

// Make the loop by joining the comb corners; where a stretch is closed, find a detour (shortest open way, no U-turn, no directed
// stretch used twice). Returns the list of junctions of the closed loop, or null.
function buildLoop(env, comb) {
  const LIM = env.limit, inb = (i, j) => Math.abs(i) <= LIM && Math.abs(j) <= LIM;
  const open = (i, j, d) => { const [a, g, c] = blk(i, j, d); const [ni, nj] = step(i, j, d); return inb(ni, nj) && env.blockOpen(a, g, c); };
  const used = new Set(), key = (i, j, d) => i + ',' + j + ',' + d;
  const reserved = new Set();                                  // the comb's own stretches are kept free for later legs
  for (let k = 0; k < comb.length; k++) { const a = comb[k], b = comb[(k + 1) % comb.length]; if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) === 1) reserved.add(key(a[0], a[1], dirOf(a, b))); }
  const cyc = [comb[0]];
  let prevD = -1;
  for (let k = 0; k < comb.length; k++) {
    const a = comb[k], b = comb[(k + 1) % comb.length], dd = Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]);
    let path = null;
    if (dd === 1) { const d = dirOf(a, b); if (open(a[0], a[1], d) && (prevD < 0 || d !== (prevD + 2) % 4)) path = [[b[0], b[1], d]]; }
    if (!path) {                                               // detour: breadth-first search over (junction, heading)
      const q = [[a[0], a[1], prevD]], seen = new Map(); seen.set(a[0] + ',' + a[1] + ',' + prevD, null);
      let hit = null;
      for (let h = 0; h < q.length && !hit && q.length < 5000; h++) {
        const [i, j, pd] = q[h];
        for (let d = 0; d < 4; d++) {
          if (pd >= 0 && d === (pd + 2) % 4) continue;
          const kk = key(i, j, d);
          if (used.has(kk) || reserved.has(kk) || !open(i, j, d)) continue;
          const [ni, nj] = step(i, j, d), sk = ni + ',' + nj + ',' + d;
          if (seen.has(sk)) continue;
          seen.set(sk, [i + ',' + j + ',' + pd, d]);
          q.push([ni, nj, d]);
          if (ni === b[0] && nj === b[1]) { hit = sk; break; }
        }
      }
      if (!hit) return null;
      path = []; let cur = hit;
      while (cur && seen.get(cur)) { const [prev, d] = seen.get(cur); const [ci, cj] = cur.split(',').map(Number); path.push([ci, cj, d]); cur = prev; }
      path.reverse();
    }
    let ci = a[0], cj = a[1];
    for (const [ni, nj, d] of path) { used.add(key(ci, cj, d)); reserved.delete(key(ci, cj, d)); prevD = d; ci = ni; cj = nj; cyc.push([ni, nj]); }
  }
  if (cyc.length > 1 && cyc[cyc.length - 1][0] === cyc[0][0] && cyc[cyc.length - 1][1] === cyc[0][1]) cyc.pop();
  // verify: no U-turn anywhere, no directed stretch twice, every stretch open
  const n = cyc.length, seenE = new Set();
  for (let k = 0; k < n; k++) {
    const a = cyc[k], b = cyc[(k + 1) % n], c = cyc[(k + 2) % n];
    if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return null;
    const d1 = dirOf(a, b), d2 = dirOf(b, c);
    if (d2 === (d1 + 2) % 4 || !open(a[0], a[1], d1)) return null;
    const ek = key(a[0], a[1], d1); if (seenE.has(ek)) return null; seenE.add(ek);
  }
  return cyc;
}

// ---------------------------------------------------------------- geometry of the loop
// v57: tram avenues are wider (tram strip in the middle): the half-width of the road whose centre line is at coordinate g comes from env.hAt
const roadHalf = (env, g) => env.hAt ? env.hAt(g) : env.HALF;
function laneOf(env, C, d) { const [dx] = DIRS[d]; return roadHalf(env, dx ? C[1] : C[0]) - 6; }     // lane centre of the road the bus drives along (the road's own half-width - 6)
function juncHalf(env, C, d) { const [dx] = DIRS[d]; return roadHalf(env, dx ? C[0] : C[1]); }        // extent of the junction square along the direction of travel = half-width of the CROSSING road
function lanePoint(env, C, dIn, dOut, which) {   // where the bus lane enters / leaves a junction square
  const d = which === 'in' ? dIn : dOut, [dx, dz] = DIRS[d], rx = -dz, rz = dx, HALF = juncHalf(env, C, d), LANE = laneOf(env, C, d);
  return which === 'in' ? [C[0] - dx * HALF + rx * LANE, C[1] - dz * HALF + rz * LANE] : [C[0] + dx * HALF + rx * LANE, C[1] + dz * HALF + rz * LANE];
}

function buildGeometry(env, cyc) {
  const { S } = env, n = cyc.length, pts = [], cum = [0];
  const add = (x, z) => { const l = pts[pts.length - 1]; if (l) cum.push(cum[cum.length - 1] + Math.hypot(x - l[0], z - l[1])); pts.push([x, z]); };
  const nodes = [];
  for (let k = 0; k < n; k++) {
    const a = cyc[(k + n - 1) % n], b = cyc[k], c = cyc[(k + 1) % n], dIn = dirOf(a, b), dOut = dirOf(b, c);
    const C = [b[0] * S, b[1] * S], E = lanePoint(env, C, dIn, dOut, 'in'), X = lanePoint(env, C, dIn, dOut, 'out');
    const cr = DIRS[dIn][0] * DIRS[dOut][1] - DIRS[dIn][1] * DIRS[dOut][0];       // <0 left turn, >0 right turn, 0 straight
    const isU = DIRS[dIn][0] * DIRS[dOut][0] + DIRS[dIn][1] * DIRS[dOut][1] === -1;   // turning round (only at the two ends of a line)
    const sE0 = cum[cum.length - 1] + (pts.length ? Math.hypot(E[0] - pts[pts.length - 1][0], E[1] - pts[pts.length - 1][1]) : 0);
    add(E[0], E[1]);
    const sE = cum[cum.length - 1];
    if (isU) {                                           // end of a line: turn round inside the junction (wide semicircle, left-turn style)
      const d = DIRS[dIn], K = 50;
      for (let m = 1; m <= 24; m++) { const t = m / 24, u = 1 - t, p1x = E[0] + d[0] * K, p1z = E[1] + d[1] * K, p2x = X[0] + d[0] * K, p2z = X[1] + d[1] * K;
        add(u * u * u * E[0] + 3 * u * u * t * p1x + 3 * u * t * t * p2x + t * t * t * X[0], u * u * u * E[1] + 3 * u * u * t * p1z + 3 * u * t * t * p2z + t * t * t * X[1]); }
    } else if (cr === 0) add(X[0], X[1]);
    else {
      const rIn = [-DIRS[dIn][1], DIRS[dIn][0]], rOut = [-DIRS[dOut][1], DIRS[dOut][0]];
      const LIn = laneOf(env, C, dIn), LOut = laneOf(env, C, dOut), P = [C[0] + rIn[0] * LIn + rOut[0] * LOut, C[1] + rIn[1] * LIn + rOut[1] * LOut];   // where the two lane lines cross
      for (let m = 1; m <= 18; m++) { const t = m / 18, u = 1 - t; add(u * u * E[0] + 2 * u * t * P[0] + t * t * X[0], u * u * E[1] + 2 * u * t * P[1] + t * t * X[1]); }
    }
    nodes.push({ i: b[0], j: b[1], hOut: juncHalf(env, C, dOut), dIn, dOut, turn: isU ? 'U' : cr < 0 ? 'L' : cr > 0 ? 'R' : 'S', sE, sX: cum[cum.length - 1], C, E, X });
  }
  // close the loop: from the last exit back to the first entry
  add(nodes[0].E[0], nodes[0].E[1]);
  const L = cum[cum.length - 1];
  return { pts, cum, nodes, L };
}

function resample(geo) {   // uniform DS spacing, cyclic
  const { pts, cum, L } = geo, N = Math.round(L / DS), ds = L / N, X = new Float32Array(N), Z = new Float32Array(N);
  let p = 0;
  for (let k = 0; k < N; k++) {
    const s = k * ds; while (p < cum.length - 2 && cum[p + 1] < s) p++;
    const span = cum[p + 1] - cum[p] || 1, f = (s - cum[p]) / span;
    X[k] = pts[p][0] + (pts[p + 1][0] - pts[p][0]) * f; Z[k] = pts[p][1] + (pts[p + 1][1] - pts[p][1]) * f;
  }
  return { X, Z, N, ds };
}

// ---------------------------------------------------------------- planning one route
function lightInfo(env, node) {   // traffic light at this junction? which group is the bus in? what is it doing?
  const { i, j, dIn, dOut } = node;
  const aN = env.armOpen('x', i, j, -1), aS = env.armOpen('x', i, j, 1), aW = env.armOpen('z', j, i, -1), aE = env.armOpen('z', j, i, 1);
  const nOpen = (aN ? 1 : 0) + (aS ? 1 : 0) + (aW ? 1 : 0) + (aE ? 1 : 0);
  if (nOpen < 3) return null;
  const tH = nOpen === 3 && (!aN || !aS), tV = nOpen === 3 && (!aW || !aE), jType = nOpen === 4 ? 0 : 1;
  const hdx = DIRS[dIn][0], hdz = DIRS[dIn][1], isStem = (tH && hdx === 0) || (tV && hdz === 0);
  return { jType, grp: jType === 0 ? (hdx ? 1 : 0) : (isStem ? 1 : 0), turn: node.turn };
}
// The lights are a pure 30-second cycle, so everything the planner needs is precomputed once per quarter-second of that cycle.
let LT = null;
function ltab(env) {
  if (LT && LT.env === env) return LT;
  const own = [[[], []], [[], []]], go = [[[], []], [[], []]], other = [[[], []], [[], []]];   // go[jType][grp] = [{S,R,L} per bin],  other[jType][grp][bin] = does the crossing group have green or an arrow?
  for (let jt = 0; jt < 2; jt++) for (let g = 0; g < 2; g++) for (let k = 0; k < 320; k++) {
    const st = env.tl(k * 0.25 + 0.01)[jt], o = 1 - g;   // st = [g0 main, g0 left bulb, g0 right bulb, g1 main, g1 left, g1 right, stage]; 2 = green
    const main = st[g * 3] === 2, left = st[g * 3 + 1] === 2, right = st[g * 3 + 2] === 2;
    go[jt][g][k] = { S: main, R: right, L: left, U: left }; other[jt][g][k] = st[o * 3] === 2 || st[o * 3 + 1] === 2 || st[o * 3 + 2] === 2; own[jt][g][k] = main;
  }
  return (LT = { env, go, other, own });
}
// New-city lights carry their own timing: h.ph(seconds) -> [[main, left, right] per group], h.per = cycle, h.off = offset, h.grp = my group.
const OWN = new Map();
function ownTab(h) {
  let tab = OWN.get(h.ph);
  if (!tab) { tab = Array.from({ length: h.per * 4 }, (_, k) => h.ph(k * 0.25 + 0.01)); OWN.set(h.ph, tab); }
  return tab;
}
const ownBin = (h, t) => Math.floor((((t + h.off) % h.per) + h.per) % h.per * 4);
function goAt(env, h, t) {   // may a bus make this movement at absolute time t (seconds)?  straight: main green. right: right bulb green. left / U-turn: left bulb green only
  if (h.free) return true;                                       // no light on this approach (the bus still keeps the junction clear)
  if (h.ph) return ownTab(h)[ownBin(h, t)][h.grp][h.turn === 'S' ? 0 : h.turn === 'R' ? 2 : 1] === 2;
  const tm = ((t % 80) + 80) % 80; return ltab(env).go[h.jType][h.grp][Math.floor(tm * 4)][h.turn];
}
// Permission is not enough: the bus must also be out of the junction before the crossing road gets a green or an arrow.
function deadline(env, h, t) {   // the moment the crossing road gets a green or an arrow
  if (h.ph) { const tab = ownTab(h), n = tab.length, k0 = ownBin(h, t), tm = (((t + h.off) % h.per) + h.per) % h.per;
    for (let k = 0; k < n; k++) if (tab[(k0 + k) % n][1 - h.grp].some(v => v === 2) || ((h.turn === 'L' || h.turn === 'U') && tab[(k0 + k) % n][h.grp][0] === 2)) return k === 0 ? t : t - (tm - k0 * 0.25) + k * 0.25;
    return t + h.per; }
  const T = ltab(env).other[h.jType][h.grp], O = h.turn === 'L' || h.turn === 'U' ? ltab(env).own[h.jType][h.grp] : null, tm = ((t % 80) + 80) % 80, k0 = Math.floor(tm * 4);
  for (let k = 0; k < 324; k++) if (T[(k0 + k) % 320] || (O && O[(k0 + k) % 320])) return k === 0 ? t : t - (tm - k0 * 0.25) + k * 0.25;
  return t + 81;
}
function canGo(env, h, t, tc) { return h.free || (goAt(env, h, t) && deadline(env, h, t) - t >= tc); }
const restTime = h => Math.max(Math.sqrt(2 * h.clear / 16), h.turn === 'S' ? 0 : h.clear / TURN_V) + 0.5;   // 16 = live pull-away
const passTime = (h, v) => h.clear / (h.turn === 'S' ? Math.max(v, 6) : Math.min(Math.max(v, 6), TURN_V)) + 0.3;

/** live check for a bus that is running late (off its timetable): may it still cross this stop line now, at speed v? */
export function lightOpen(env, h, t, v) { return canGo(env, h, t, v > 2 ? passTime(h, v) : restTime(h)); }

function prepare(env, cyc) {
  const geo = buildGeometry(env, cyc), rs = resample(geo), { S } = env, nodes = geo.nodes, n = nodes.length, L = geo.L;
  const stops = [], holds = [];
  for (let k = 0; k < n; k++) {
    const nd = nodes[k], nx = nodes[(k + 1) % n];
    const [axis, gi, c] = blk(nd.i, nd.j, nd.dOut), q = env.stopAt(axis, gi, c);
    const sigma = nd.dOut < 2 ? 1 : -1, cn = (axis === 'x' ? nd.j : nd.i) * S;
    const sNextE = k + 1 < n ? nx.sE : L + nodes[0].sE;
    if (q !== null && q !== undefined) {
      let sc = nd.sX + sigma * (q - cn) - nd.hOut;
      sc = Math.min(sc, sNextE - HOLD_BACK);
      if (sc >= nd.sX + BUS_LEN_HALF + 2) stops.push({ s: sc, axis, gi, c, q, dir: nd.dOut });
    }
    const li = lightInfo(env, nd);
    if (li) holds.push({ s: nd.sE - HOLD_BACK, ...li, jx: nd.i * S, jz: nd.j * S, k, clear: (nd.sX - nd.sE) + HOLD_BACK + BUS_LEN_HALF + 2 });
  }
  if (!stops.length) return null;
  for (const nd of nodes) if (nd.turn === 'U') {                       // the last shelter before a turn-round is where the bus lays over
    let bi = -1, bd = 1e12; stops.forEach((st, i) => { const d = ((nd.sE - st.s) % L + L) % L; if (d < bd) { bd = d; bi = i; } });
    if (bi >= 0) stops[bi].term = true;
  }
  const s0 = stops[0].s;
  const rel = s => ((s - s0) % L + L) % L;
  for (const s of stops) s.rel = rel(s.s);
  for (const h of holds) { h.rel = rel(h.s); }
  stops.sort((a, b) => a.rel - b.rel); holds.sort((a, b) => a.rel - b.rel);
  const turns = nodes.map(nd => ({ rE: rel(nd.sE), rX: rel(nd.sX), turn: nd.turn, v: nd.turn === 'U' ? 11 : TURN_V })).filter(t => t.turn !== 'S');
  // indicator code per route sample: 0 none, 1 left, 2 right (on from 90 units before the corner until it is made)
  const ind = new Uint8Array(rs.N);
  for (const t of turns) {
    const len = ((t.rX - t.rE + L) % L) + 90, sp0 = (t.rE - 90 + s0 + L * 4) % L;
    for (let u = 0, m = Math.ceil(len / rs.ds); u <= m; u++) ind[(Math.floor(sp0 / rs.ds) + u) % rs.N] = t.turn === 'R' ? 2 : 1;
  }
  const passes = nodes.map(nd => { const li = lightInfo(env, nd); return { rE: rel(nd.sE), rX: rel(nd.sX), i: nd.i, j: nd.j, turn: nd.turn, jType: li ? li.jType : -1, grp: li ? li.grp : -1 }; });
  return { geo, rs, nodes, stops, holds, turns, ind, s0, L, passes };
}

function simulate(env, P, vc, T, phase, store, hold = 0, term = 0, holdArr = null, slowFrom = Infinity, slowV = vc) {
  const { L, stops, holds } = P, dt = DT;
  // speed cap along the route (1-unit steps): corners are slow, and the bus starts slowing down before them
  const NC = Math.ceil(L) + 2, cap = new Float32Array(NC).fill(vc);
  for (const t of P.turns) { const a = Math.floor(t.rE - 6), b = Math.ceil(((t.rX - t.rE + L) % L) + t.rE + 6); for (let s = a; s <= b; s++) { const k = ((s % NC) + NC) % NC; cap[k] = Math.min(cap[k], t.v); } }
  for (let k = Math.ceil(Math.min(slowFrom, NC)); k < NC; k++) cap[k] = Math.min(cap[k], slowV);
  for (let pass = 0; pass < 2; pass++) for (let k = NC - 1; k >= 0; k--) { const nx = cap[(k + 1) % NC]; cap[k] = Math.min(cap[k], Math.sqrt(nx * nx + 2 * BRAKE_LOOK * 1)); }
  const maxSamples = Math.ceil(T / dt) + 2;
  let S, V, F, D; if (store) { S = new Float32Array(maxSamples); V = new Float32Array(maxSamples); F = new Uint8Array(maxSamples); D = new Float32Array(maxSamples); }
  let n = 0; const arr = [0];                                              // arr[i] = second of the lap at which the bus reaches stop i
  const rec = (s, v, f, d) => { if (store && n < maxSamples) { S[n] = s; V[n] = v; F[n] = f; D[n] = d; } n++; };
  let t = 0, s = 0, v = 0, ns = 1, nh = 0, commit = 0, dsFor = i => Math.round((DWELL + hold + (stops[i].term ? term : 0) + (holdArr ? holdArr[i] : 0)) / dt), ds0 = dsFor(0), dwellSteps = ds0, waitHold = null;
  while (nh < holds.length && holds[nh].rel < 0.5) { waitHold = holds[nh]; nh++; }     // a stop line right at the first stop: wait for it after the doors close
  const absT = tt => phase + tt;
  for (let guard = 0; guard < maxSamples * 3; guard++) {
    if (dwellSteps > 0) { rec(s, 0, 1, (ds0 - dwellSteps) * dt); dwellSteps--; t += dt; if (t > T + 60) return { L: Infinity }; continue; }
    if (waitHold) { if (canGo(env, waitHold, absT(t), restTime(waitHold))) waitHold = null; else { rec(s, 0, 2, 0); t += dt; if (t > T + 60) return { L: Infinity }; continue; } }
    const sStop = ns < stops.length ? stops[ns].rel : L, dStop = sStop - s;
    let vT = Math.min(cap[Math.min(NC - 1, Math.floor(s))], Math.sqrt(2 * BRAKE_STOP * Math.max(dStop - 0.2, 0)));
    let lh = nh < holds.length ? holds[nh] : null;
    while (lh && lh.rel - s < -1e-6) { nh++; commit = 0; lh = nh < holds.length ? holds[nh] : null; }
    let atLine = false;
    if (lh && lh.rel < sStop - 0.01) {                                    // a stop line comes before the next stop
      const d = lh.rel - s;
      if (commit === 0) { const bd = v * v / (2 * BRAKE_LOOK) + 1; if (d <= bd + 2) commit = (goAt(env, lh, absT(t)) && canGo(env, lh, absT(t + d / Math.max(v, 3)), passTime(lh, v))) ? 1 : 2; }
      if (commit === 2) { vT = Math.min(vT, Math.sqrt(2 * BRAKE_STOP * Math.max(d - 0.2, 0))); if (d <= 0.25) atLine = true; }
    }
    if (atLine) { s = lh.rel; v = 0; if (canGo(env, lh, absT(t), restTime(lh))) { commit = 1; } else { rec(s, 0, 2, 0); t += dt; if (t > T + 60) return { L: Infinity }; continue; } }
    v = Math.min(v + ACC * dt, vT); if (v < 0) v = 0;
    let sn = s + v * dt;
    if (commit === 2 && lh && sn > lh.rel) sn = lh.rel;
    s = sn;
    if (sStop - s <= 0.25) {                                              // arrived at a stop
      s = sStop; rec(s, 0, 1, 0); if (ns < stops.length) arr.push(t); t += dt;
      if (ns >= stops.length) return finish(store, S, V, F, D, n, t, T, L, vc, arr);
      ds0 = dsFor(ns); ns++; dwellSteps = ds0 - 1;
      while (nh < holds.length && holds[nh].rel <= s + 0.3 && holds[nh].rel >= s - 0.3) { waitHold = holds[nh]; nh++; commit = 0; }
      continue;
    }
    rec(s, v, 0, 0); t += dt;
    if (t > T + 60) return { L: Infinity };
  }
  return { L: Infinity };
}
function finish(store, S, V, F, D, n, t, T, L, vc, arr) {
  if (!store) return { L: t, arr };
  const total = Math.round(T / DT);
  // spare seconds never become standing time: they are spread as slightly slower driving over a long last part of the lap
  // (speed stays at about 2/3 or more). Recorded red-light waits in that part are dropped: the live bus obeys the real lights.
  let spare = total - n, moving = 0, a = n - 1;
  if (spare > 0) {
    while (a > 0 && moving < 2 * spare) { a--; if (F[a] === 0) moving++; else if (F[a] === 2) spare++; }
    if (moving) {
      const s0 = S.slice(a, n), v0 = V.slice(a, n), f0 = F.slice(a, n), d0 = D.slice(a, n), k = (moving + spare) / moving, at = new Int32Array(n - a);
      let out = a, acc = 0, done = 0;
      for (let i = 0; i < n - a; i++) {
        at[i] = out;
        if (f0[i] === 2) continue;
        let c = 1; if (f0[i] === 0) { acc += k; c = Math.round(acc) - done; done += c; }
        for (let q = 0; q < c && out < total; q++, out++) {
          S[out] = f0[i] === 0 ? s0[i] + (s0[Math.min(i + 1, n - a - 1)] - s0[i]) * q / c : s0[i];
          V[out] = f0[i] === 0 ? v0[i] / k : v0[i]; F[out] = f0[i]; D[out] = d0[i];
        }
      }
      for (; out < total; out++) { S[out] = L; V[out] = 0; F[out] = 1; D[out] = 0; }
      for (let j = 0; j < arr.length; j++) { const i = Math.round(arr[j] / DT) - a; if (i > 0 && i < n - a) arr[j] = at[i] * DT; }
    } else for (let q = n; q < total; q++) { S[q] = L; V[q] = 0; F[q] = 3; D[q] = 0; }
  }
  return { L: t, S: S.subarray(0, total), V: V.subarray(0, total), F: F.subarray(0, total), D: D.subarray(0, total), vc, layover: T - t, arr };
}

// Do any two buses of this route ever touch?  (oriented boxes 12.8 m x 2.6 m, checked every 0.5 s of one headway)
function boxAt(route, s, o) {
  const a = {}, b = {}; pointAt(route, s + 10, a); pointAt(route, s - 10, b);
  const l = Math.hypot(a.x - b.x, a.z - b.z) || 1; o.cx = (a.x + b.x) / 2; o.cz = (a.z + b.z) / 2; o.ux = (a.x - b.x) / l; o.uz = (a.z - b.z) / l; return o;
}
function boxesTouch(A, B) {
  const hl = 24.6, hw = 5.0 * 1.06, ax = [[A.ux, A.uz], [-A.uz, A.ux], [B.ux, B.uz], [-B.uz, B.ux]];
  for (const [x, z] of ax) {
    const d = Math.abs((B.cx - A.cx) * x + (B.cz - A.cz) * z);
    if (d > hl * Math.abs(A.ux * x + A.uz * z) + hw * Math.abs(-A.uz * x + A.ux * z) + hl * Math.abs(B.ux * x + B.uz * z) + hw * Math.abs(-B.uz * x + B.ux * z)) return false;
  }
  return true;
}
export function countTouches(route) {
  const n = route.fleet, boxes = Array.from({ length: n }, () => ({})); let hits = 0;
  for (let t = 0; t < HEADWAY; t += 0.5) {
    for (let m = 0; m < n; m++) boxAt(route, stateAt(route, m, route.phase + t).s, boxes[m]);
    for (let a = 0; a < n; a++) for (let b = a + 1; b < n; b++) { const dx = boxes[a].cx - boxes[b].cx, dz = boxes[a].cz - boxes[b].cz; if (dx * dx + dz * dz < 2700 && boxesTouch(boxes[a], boxes[b])) hits++; }
  }
  return hits;
}

// Plan a whole route (generator: yields now and then so the game can spread the work over many frames).
// spec: { id, name, color, fleet, phase, anchor: {i, j}, flip, reverse, sizes, variants }
export function* planRouteSteps(spec, env) {
  const T = spec.fleet * HEADWAY, phase = spec.phase || 0, tried = []; let best = null, okCount = 0;
  const sizes = spec.sizes || (() => { const o = []; for (let W = 6; W <= 24; W++) for (let H = 4; H <= 16; H += 2) if (W * H >= 40 && W * H <= 340 && W / H <= 3 && H / W <= 3) o.push([W, H]); return o.sort((x, y) => y[0] * y[1] - x[0] * x[1] || x[0] - y[0]); })();
  const variants = spec.variants || (() => { const o = []; for (let dy = -3; dy <= 3; dy++) for (let dx = -3; dx <= 3; dx++) o.push({ dx, dy, k: Math.abs(dx) + Math.abs(dy) }); return o.sort((x, y) => x.k - y.k); })();
  function* attempts() {
    if (spec.hint) yield { W: spec.hint.W, H: spec.hint.H, v: { dx: spec.hint.dx, dy: spec.hint.dy } };   // the loop that worked last time (the roads never change)
    for (const [W, H] of sizes) for (const v of variants) yield { W, H, v };
  }
  for (const at of attempts()) {
    {
      const { W, H, v } = at;
      yield;
      let comb = combCycle(0, 0, spec.flip ? H : W, spec.flip ? W : H).map(([a, b]) => spec.flip ? [b, a] : [a, b]);
      if (spec.reverse) comb.reverse();
      comb = comb.map(([a, b]) => [a + spec.anchor.i + v.dx, b + spec.anchor.j + v.dy]);
      const cyc = buildLoop(env, comb);
      if (!cyc) continue;
      const P = prepare(env, cyc);
      if (!P) continue;
      const fast = simulate(env, P, MAX_V, T, phase, false).L;
      tried.push({ W, H, edges: cyc.length, fast: Math.round(fast) });
      if (fast > T - 20) continue;                                        // does not fit in fleet x 4 minutes: try a smaller loop
      yield;
      let lo = MIN_V, hi = MAX_V, vc;                                     // slowest cruise speed that still finishes the lap inside T
      if (simulate(env, P, lo, T, phase, false).L <= T) vc = lo;
      else { for (let it = 0; it < 24; it++) { const mid = (lo + hi) / 2; if (simulate(env, P, mid, T, phase, false).L <= T) hi = mid; else lo = mid; if (it % 6 === 5) yield; } vc = hi; }
      // spare seconds left over? hand them out as tiny extra holds at the stops (doors already closed) instead of one long wait
      let h0 = 0, hl = 0, hh = 12;
      for (let it = 0; it < 12; it++) { const mid = (hl + hh) / 2; if (simulate(env, P, vc, T, phase, false, mid).L <= T) hl = mid; else hh = mid; }
      h0 = hl;
      const r = simulate(env, P, vc, T, phase, true, h0);
      if (!r.S) continue;
      const route = { winner: { W, H, dx: v.dx, dy: v.dy }, id: spec.id, name: spec.name, color: spec.color, fleet: spec.fleet, phase, T, L: P.L, X: P.rs.X, Z: P.rs.Z, N: P.rs.N, ds: P.rs.ds, s0: P.s0,
        stops: P.stops, holds: P.holds, passes: P.passes, ind: P.ind, S: r.S, V: r.V, F: r.F, D: r.D, vc, extraHold: h0, layover: r.layover, cycle: cyc, edges: cyc.length, tried };
      yield;
      route.touches = countTouches(route);
      tried[tried.length - 1].touches = route.touches;
      if (route.touches === 0) { if (route.layover <= 8) return route; if (!best || route.layover < best.layover) best = route; if (++okCount >= 12) return best; }   // buses never touch
    }
  }
  return best || { error: 'no loop fits', tried };
}
export function planRoute(spec, env) { const g = planRouteSteps(spec, env); for (;;) { const r = g.next(); if (r.done) return r.value; } }

// ---------------------------------------------------------------- lines with a return trip
// A line is a path of junctions n0..nk. The bus drives it out on the right-hand lane, turns round inside the end junction nk, comes back on the
// opposite lane of the same roads, and turns round inside n0. As a closed cycle that is  n0..nk, n(k-1)..n1  (the wrap n1 -> n0 closes it).
export function pathToCycle(path) { return path.concat(path.slice(1, path.length - 1).reverse()); }

// ---- the "two opposite shelters" rule: at one stop location the buses of ALL lines (both shelters, both directions) must arrive at least
// SHELTER_MARGIN seconds apart. The picture of arrivals repeats every HEADWAY seconds, so arrival times are compared modulo HEADWAY.
export const SHELTER_MARGIN = 6;       // opposite shelters: lines planned first keep 10 s, the last lines at least 6 s (doors are open for 5 s)
export const SHELTER_SAME = 6;
const need = (d1, d2) => d1 === d2 ? SHELTER_SAME : SHELTER_MARGIN;
const circ = (a, b) => { const d = Math.abs(a - b) % HEADWAY; return Math.min(d, HEADWAY - d); };
export function shelterList(route, phase = route.phase) {
  return route.stops.map((st, i) => ({ loc: st.axis + ',' + st.gi + ',' + st.c, dir: st.dir, res: (((route.arr[i] + phase) % HEADWAY) + HEADWAY) % HEADWAY }));
}
export function ownShelterClashes(list) {
  const by = new Map(); let n = 0;
  for (const e of list) { let a = by.get(e.loc); if (!a) by.set(e.loc, a = []); for (const o of a) if (circ(e.res, o[0]) < need(e.dir, o[1])) n++; a.push([e.res, e.dir]); }
  return n;
}
export function shelterClashes(list, registry) {
  let n = 0; for (const e of list) { const r = registry.get(e.loc); if (r) for (const o of r) if (circ(e.res, o[0]) < need(e.dir, o[1])) n++; } return n;
}
export function addShelters(registry, list) { for (const e of list) { let a = registry.get(e.loc); if (!a) registry.set(e.loc, a = []); a.push([e.res, e.dir]); } }

// ---------------------------------------------------------------- planning helpers used by the offline network planner and by the game
export { combCycle, buildLoop, prepare, simulate, lightInfo, MAX_V, MIN_V, HOLD_BACK, BUS_LEN_HALF };
export function quarter(a, Type) { const o = new Type(Math.ceil(a.length / 4)); for (let k = 0; k < o.length; k++) o[k] = a[k * 4]; return o; }
function packRoute(spec, P, r, cyc, vc, h0, tm = 0) {
  const us = P.turns.filter(t => t.turn === 'U').map(t => t.rE).sort((a, b) => a - b);
  const farStop = us.length ? P.stops.reduce((bi, st, i) => st.rel < us[0] && (bi < 0 || st.rel > P.stops[bi].rel) ? i : bi, -1) : -1;
  return { dt: DT * 4, arr: r.arr, termHold: tm, turnRel: us.length ? us[0] : null, farStop, id: spec.id, name: spec.name, color: spec.color, fleet: spec.fleet, phase: spec.phase || 0, T: spec.fleet * HEADWAY, L: P.L, X: P.rs.X, Z: P.rs.Z, N: P.rs.N, ds: P.rs.ds, s0: P.s0,
    stops: P.stops, holds: P.holds, turns: P.turns, passes: P.passes, ind: P.ind, S: quarter(r.S, Float32Array), V: quarter(r.V, Float32Array), F: quarter(r.F, Uint8Array), D: quarter(r.D, Float32Array), vc, extraHold: h0, layover: r.layover, cycle: cyc, edges: cyc.length };
}
// Fit one loop into fleet x 4 minutes: slowest cruise speed that finishes in time, then tiny extra holds to use up the spare seconds.
export function fitRoute(spec, env, cyc, P) {
  const T = spec.fleet * HEADWAY, phase = spec.phase || 0;
  P = P || prepare(env, cyc); if (!P) return null;
  const Lap = (vc, h, tm) => simulate(env, P, vc, T, phase, false, h, tm).L;
  if (Lap(MAX_V, 0, 0) > T - 20) return null;
  const VP = 40, hasTerm = P.stops.some(x => x.term);
  let vc = VP, h = 0, tm = 0;
  if (Lap(VP, 0, 0) > T) { let lo = VP, hi = MAX_V; for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (Lap(mid, 0, 0) <= T) hi = mid; else lo = mid; } vc = hi; }
  else {
    // the lap is shorter than fleet x 4 min: hand the spare seconds out - a little at every stop (doors already closed), the rest as layover at the two ends
    let lo = 0, hi = hasTerm ? 3 : 12; for (let it = 0; it < 9; it++) { const mid = (lo + hi) / 2; if (Lap(vc, mid, 0) <= T) lo = mid; else hi = mid; } h = lo;
    if (hasTerm) { lo = 0; hi = 150; for (let it = 0; it < 10; it++) { const mid = (lo + hi) / 2; if (Lap(vc, h, mid) <= T) lo = mid; else hi = mid; } tm = lo; }
  }
  const r = simulate(env, P, vc, T, phase, true, h, tm);
  return r.S ? packRoute(spec, P, r, cyc, vc, h, tm) : null;
}
// ---- fit with the "opposite shelters" rule: where a bus would reach a shelter within SHELTER_MARGIN s of another bus (any line, either side of the stop),
// it waits a few seconds longer at the PREVIOUS stop (doors already closed). Works along the lap, one clash at a time.
function firstShelterClash(stops, arr, phase, registry) {
  const own = new Map();
  for (let i = 0; i < arr.length; i++) {
    const st = stops[i], loc = st.axis + ',' + st.gi + ',' + st.c, res = (((arr[i] + phase) % HEADWAY) + HEADWAY) % HEADWAY, reg = registry.get(loc), mine = own.get(loc);
    if ((reg && reg.some(o => circ(o[0], res) < need(st.dir, o[1]))) || (mine && mine.some(o => circ(o[0], res) < need(st.dir, o[1])))) return { i, res, dir: st.dir, loc, own };
    if (mine) mine.push([res, st.dir]); else own.set(loc, [[res, st.dir]]);
  }
  return null;
}
export const FIT_STATS = { maxv: 0, clash0: 0, nofix: 0, overT: 0, iter: 0, ok: 0 };
// step 1 (once per loop and fleet): cruise speed and the small uniform wait that make the lap fit, leaving `reserve` seconds for clash fixes
export function baseFit(spec, env, cyc, P, reserve = 100) {
  const T = spec.fleet * HEADWAY; P = P || prepare(env, cyc); if (!P) return null;
  const Lap = (vc, h) => simulate(env, P, vc, T, 0, false, h, 0, null).L;
  if (Lap(MAX_V, 0) > T - 20) { FIT_STATS.maxv++; return null; }
  const VP = 40; let vc = VP, h = 0;
  if (Lap(VP, 0) > T - reserve) { if (Lap(MAX_V, 0) <= T - reserve) { let lo = VP, hi = MAX_V; for (let it = 0; it < 12; it++) { const mid = (lo + hi) / 2; if (Lap(mid, 0) <= T - reserve) hi = mid; else lo = mid; } vc = hi; } else vc = MAX_V; }
  else { let lo = 0, hi = Math.min(10, Math.max(3, 260 / P.stops.length) * (reserve > 200 ? 3 : 1)); for (let it = 0; it < 8; it++) { const mid = (lo + hi) / 2; if (Lap(VP, mid) <= T - reserve) lo = mid; else hi = mid; } h = lo; }
  const r = simulate(env, P, vc, T, 0, false, h, 0, null); if (!isFinite(r.L)) return null;
  return { spec, cyc, P, T, vc, h, arr: r.arr };
}
// how many clashes would this line have at timing shift `phase`? (used to pick the most promising shifts)
export function countClashes(stops, arr, phase, registry) {
  const own = new Map(); let n = 0;
  for (let i = 0; i < arr.length; i++) {
    const st = stops[i], loc = st.axis + ',' + st.gi + ',' + st.c, res = (((arr[i] + phase) % HEADWAY) + HEADWAY) % HEADWAY, reg = registry.get(loc), mine = own.get(loc);
    if ((reg && reg.some(o => circ(o[0], res) < need(st.dir, o[1]))) || (mine && mine.some(o => circ(o[0], res) < need(st.dir, o[1])))) n++;
    if (mine) mine.push([res, st.dir]); else own.set(loc, [[res, st.dir]]);
  }
  return n;
}
// step 2 (once per timing shift): walk along the lap and add a short wait at the previous stop wherever a clash occurs
export function resolveFit(base, registry, phase) {
  const { spec, cyc, P, T, vc, h } = base, holds = new Float32Array(P.stops.length);
  for (let it = 0; it < 120; it++) {
    const sp = base.lit ? phase : 0;   // with traffic lights the lap depends on the clock, so simulate at the real phase
    const r = simulate(base.env, P, vc, T, sp, false, h, 0, holds); if (!isFinite(r.L) || r.L > T) { FIT_STATS.overT++; return null; }
    const c = firstShelterClash(P.stops, r.arr, phase, registry); if (!c) break;
    if (c.i === 0) { FIT_STATS.clash0++; return null; } if (it === 119) { FIT_STATS.iter++; return null; }
    const reg = registry.get(c.loc) || [], mine = c.own.get(c.loc) || [];
    let d = 1; for (; d <= 40; d++) { const res = (c.res + d) % HEADWAY; if (!reg.some(o => circ(o[0], res) < need(c.dir, o[1])) && !mine.some(o => circ(o[0], res) < need(c.dir, o[1]))) break; }
    if (d > 40) { FIT_STATS.nofix++; return null; }
    holds[c.i - 1] += d;
  }
  const r = simulate(base.env, P, vc, T, base.lit ? phase : 0, true, h, 0, holds); if (!r.S) return null;
  const route = packRoute({ ...spec, phase }, P, r, cyc, vc, h, 0);
  route.stopHolds = []; holds.forEach((d, i) => { if (d > 0) route.stopHolds.push([i, d]); });
  return route;
}
export function fitRouteShelter(spec, env, cyc, P, registry, phase, reserve = 100) {
  const base = baseFit(spec, env, cyc, P, reserve); if (!base) return null; base.env = env; return resolveFit(base, registry, phase);
}

// Rebuild a route from saved data (loop + cruise speed + hold): one simulation, no search. Returns null if the roads no longer match.
export function routeFromData(spec, env) { const it = routeSteps(spec, env); for (;;) { const q = it.next(); if (q.done) return q.value; } }
export function* routeSteps(spec, env) {   // the same work in small steps, so the game can draw in between
  const cyc = spec.path ? pathToCycle(spec.path) : spec.cycle;
  for (let k = 0; k < cyc.length; k++) { const a = cyc[k], b = cyc[(k + 1) % cyc.length], d = dirOf(a, b); if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return null; const [ax, g, c] = blk(a[0], a[1], d); if (!env.blockOpen(ax, g, c)) return null; }
  // the line as saved; only if its roads no longer work (a light that never opens) are its ends pulled back one junction at a time
  const full = spec.path, cuts = [];
  if (full) for (let tot = 0; tot <= 5; tot++) for (let a = 0; a <= tot; a++) { const b2 = tot - a; if (full.length - a - b2 >= 2) cuts.push([a, b2]); }
  else cuts.push([0, 0]);
  for (const [ca, cb] of cuts) {
    const cy = full ? pathToCycle(full.slice(ca, full.length - cb)) : cyc, P = prepare(env, cy); if (!P) continue;
    yield;
    const r = yield* scheduleSteps(env, P, spec.id, env.registry, spec.fleet);
    if (r) return { ...packRoute({ ...spec, fleet: r.fleet, phase: r.phase }, P, r.sim, cy, r.vc, 0, 0), T: r.T, H: r.H, trimmed: ca + cb };
  }
  return null;
}

// ---------------------------------------------------------------- v62: the fixed timetable
// The road decides the times: a bus drives, obeys the lights (a red light at a shelter is part of the timetable) and stands DWELL seconds at each stop.
// There is no other waiting. Each line gets its own interval H, a whole part of a day (so the times are the same every day) and a multiple of the
// light cycles on its roads (so every bus of the line meets the same lights). The bus runs a little faster or slower to make  fleet x H  exactly.
// No fixed list of intervals: a line's interval comes from its own lap (road distance + lights). It is a multiple of the light step g
// (every bus meets the same lights) and divides a day (the same clock times every day).
export function lineInterval(lap, want, g) {
  let best = null;
  for (let fleet = Math.max(1, want - 1); fleet <= want + 2; fleet++) {
    let H = g * Math.max(1, Math.ceil(lap / (fleet * g)));
    while (86400 % H) H += g;
    const T = fleet * H, cost = T - lap + 30 * Math.abs(fleet - want);   // least spare time first, then about the usual number of buses
    if (!best || cost < best.cost) best = { H, fleet, T, cost };
  }
  return best;
}
const CRUISE = 40;
const gcd = (a, b) => b ? gcd(b, a % b) : a;
export function scheduleLine(env, P, id, registry, target = 0) { const g = scheduleSteps(env, P, id, registry, target); for (;;) { const r = g.next(); if (r.done) return r.value; } }
export function* scheduleSteps(env, P, id, registry, target = 0) {
  const own = P.holds.some(h => h.ph), city = P.holds.some(h => !h.ph), g = 80;   // every light in both cities now runs on an 80 s cycle
  const base = (id * 37) % g;                                            // moving the start by whole light cycles changes nothing on the road
  const lap = vc => simulate(env, P, vc, 1e5, base, false);
  const first = lap(CRUISE); yield; if (!isFinite(first.L)) return null;
  const want = target || Math.max(1, Math.ceil(first.L / 240));           // about as many buses as before: more buses would crowd the road
  const { H, fleet, T } = lineInterval(first.L, want, g);
  // the lap must end no later than T, and as close to it as possible. Lights make the lap time move in steps,
  // and hurrying or easing off between lights changes little, so normal running speed is kept.
  let vc = CRUISE, slow = Infinity, sv = CRUISE, got = first.L;
  const attempt = (v, from, w) => { const t = simulate(env, P, v, 1e5, base, false, 0, 0, null, from, w).L; if (t <= T && t > got) { got = t; vc = v; slow = from; sv = w; } return t <= T; };
  const near = () => T - got <= 20;
  // the lights can swallow a small change of speed, so any time still spare is used by driving slowly over the last part of the lap:
  // search for where that slow part has to begin
  for (const w of [14, 10]) {
    if (near()) break;
    const v = CRUISE; let lo = 0, hi = P.L;
    for (let it = 0; it < 7 && !near(); it++) { const from = (lo + hi) / 2; if (attempt(v, from, w)) hi = from; else lo = from; yield; }
  }
  yield;
  return finishSchedule(env, P, id, registry, g, base, [vc, slow, sv], H, fleet);
}
function finishSchedule(env, P, id, registry, g, base, [vc, slow, sv], H, fleet) {
  const T = fleet * H, arr = simulate(env, P, vc, 1e5, base, false, 0, 0, null, slow, sv).arr;
  // start time: keep the buses of different lines apart at shared shelters as far as possible
  // Without a registry (new-city lines, which may be built in any order) the start time comes from the line number alone.
  let phase = registry ? base : base + g * ((id * 7) % (H / g)), least = registry ? Infinity : 0;
  for (let p = base; p < base + H && least > 0; p += g) {
    let n = 0;
    if (registry) P.stops.forEach((st, i) => { for (const [res, h] of registry.get(st.axis + ',' + st.gi + ',' + st.c + ',' + st.dir) || []) { const m = gcd(H, h), d = Math.abs(arr[i] + p - res) % m; if (Math.min(d, m - d) < DWELL + 1) n++; } });
    if (n < least) { least = n; phase = p; }
  }
  const sim = simulate(env, P, vc, T, phase, true, 0, 0, null, slow, sv); if (!sim.S) return null;
  if (registry) P.stops.forEach((st, i) => { const key = st.axis + ',' + st.gi + ',' + st.c + ',' + st.dir; let a = registry.get(key); if (!a) registry.set(key, a = []); a.push([sim.arr[i] + phase, H]); });
  return { sim, vc, H, fleet, T, phase };
}

// ---------------------------------------------------------------- never more than DWELL seconds at a shelter
// Spare timetable time is spent before the stop instead: a slower approach, or (longer waits) parked off the road short of the shelter.
// Departure times do not change. Works on the raw timetable, before compactRoute().
export function moveWaits(r, isClear) {
  const n = r.S.length, dt = r.dt, L = r.L, KEEP = Math.ceil(DWELL / dt), at = k => ((k % n) + n) % n;
  const rel = (s, st) => { let p = (s - st) % L; if (p > L / 2) p -= L; if (p <= -L / 2) p += L; return p; };
  const herm = (u, d, m) => { const k = Math.min(m, 3 * d); return (u * u * u - 2 * u * u + u) * k + (-2 * u * u * u + 3 * u * u) * d + (u * u * u - u * u) * 0; };
  r.laybys = []; r.longWaits = 0;
  r.stops.forEach((stop, i) => {
    const st = stop.rel, standing = k => (r.F[at(k)] === 1 || r.F[at(k)] === 3) && r.V[at(k)] < 0.05 && Math.abs(rel(r.S[at(k)], st)) < 0.6;
    let i0 = Math.round(r.arr[i] / dt), guard = 0;
    while (!standing(i0) && guard++ < 6) i0++;
    if (!standing(i0)) return;
    while (standing(i0 - 1) && guard++ < n) i0--;
    let i1 = i0; while (standing(i1) && i1 - i0 < n) i1++;
    const extra = (i1 - i0 - KEEP) * dt, ie = i1 - KEEP; if (extra <= 0.4) return;
    const free = d => !r.holds.some(h => { const p = rel(h.rel, st); return p > -d - 5 && p <= 0.5; }) && !(r.turns || []).some(t => { const p = rel(t.rE, st); return p > -d - 15 && p <= 0; })
      && !r.stops.some(o => o !== stop && rel(o.rel, st) < 0 && rel(o.rel, st) > -d - 5);
    const back = d => { let k = i0; while (i0 - k < 200 && rel(r.S[at(k)], st) > -d) { k--; if (r.F[at(k)] !== 0) return null; } return k; };
    const write = (k, s, v, f, d) => { const j = at(k); r.S[j] = ((st + s) % L + L) % L; r.V[j] = v; r.F[j] = f; r.D[j] = d; };
    const glide = (ka, kb, pa, pb, va, f) => { const m = kb - ka, T = m * dt; let last = pa; for (let k = 0; k < m; k++) { const p = pa + herm(k / m, pb - pa, va * T); write(ka + k, p, k ? (p - last) / dt : va, f, 0); last = p; } };
    let done = false;
    if (extra > 9) for (const gap of [75, 110, 150]) {          // park off the road, short of the shelter
      const d = gap + 60; if (!free(d) || !isClear(st - gap)) continue;
      const ia = back(d), iL = back(gap); if (ia === null || iL === null) continue;
      const tIn = Math.max(iL - ia, Math.ceil(5 / dt)), tOut = Math.ceil((gap / 9) / dt), tWait = ie - ia - tIn - tOut; if (tWait < 2) continue;
      glide(ia, ia + tIn, rel(r.S[at(ia)], st), -gap, r.V[at(ia)], 0);
      for (let k = 0; k < tWait; k++) write(ia + tIn + k, -gap, 0, 4, 0);
      glide(ie - tOut, ie, -gap, 0, 0, 0);
      r.laybys.push((((st - gap) % L) + L) % L); done = true; break;
    }
    if (!done) {                                             // roll in more slowly, starting after the last stop line so no light is affected
      let lim = -300; for (const h of r.holds) { const p = rel(h.rel, st); if (p <= 0.5 && p > lim) lim = Math.min(p, 0); }
      let ia = i0; while (i0 - ia < 400 && r.F[at(ia - 1)] === 0 && rel(r.S[at(ia - 1)], st) > lim + 0.5 && rel(r.S[at(ia - 1)], st) <= 0.5) ia--;
      const from = i0 - ia, to = ie - ia, ratio = from / to;
      if (from >= 3 && (ratio >= 0.3 || (extra <= 9 && ratio >= 0.15))) {
        const S0 = [], V0 = []; let prev = rel(r.S[at(ia)], st);
        for (let k = 0; k <= from; k++) { const p = k === from ? 0 : rel(r.S[at(ia + k)], st); S0.push(p); V0.push(r.V[at(ia + k)]); }
        for (let k = 0; k < to; k++) { const u = k * ratio, j = Math.floor(u), f = u - j; write(ia + k, S0[j] + (S0[j + 1] - S0[j]) * f, (V0[j] + (V0[j + 1] - V0[j]) * f) * ratio, 0, 0); }
        done = true;
      }
    }
    if (!done) { r.longWaits++; return; }
    for (let k = 0; k < KEEP; k++) write(ie + k, 0, 0, 1, k * dt);
    r.arr[i] = at(ie) * dt;
  });
  return r;
}
/** how far (0..1) a bus at loop position s is pulled off the road into one of its line's waiting spots */
export function laybyAt(r, s) {
  if (!r.laybys) return 0; const L = r.L;
  for (const at of r.laybys) { let p = (s - at) % L; if (p > L / 2) p -= L; if (p <= -L / 2) p += L; if (p > -35 && p < 40) { const u = p <= 0 ? (p + 35) / 35 : 1 - p / 40; return u * u * (3 - 2 * u); } }
  return 0;
}

// ---------------------------------------------------------------- compact storage (memory budget, see PERFORMANCE-BUDGET.md)
// Only the samples where something changes are kept; everything between two kept samples is a straight line. Read back by binary search.
function keyPoints(n, chans, tols) {
  const keep = [0]; let i = 0; const lo = chans.map(() => -Infinity), hi = chans.map(() => Infinity);
  for (let j = 1; j < n; j++) {
    let ok = true;
    for (let c = 0; c < chans.length; c++) { const m = (chans[c][j] - chans[c][i]) / (j - i); if (m < lo[c] || m > hi[c]) { ok = false; break; } }
    if (!ok) { i = j - 1; keep.push(i); lo.fill(-Infinity); hi.fill(Infinity); }
    for (let c = 0; c < chans.length; c++) { const d = chans[c][j] - chans[c][i]; lo[c] = Math.max(lo[c], (d - tols[c]) / (j - i)); hi[c] = Math.min(hi[c], (d + tols[c]) / (j - i)); }
  }
  keep.push(n - 1); return keep;
}
function segment(K, f) { let a = 0, b = K.length - 2; while (a < b) { const m = (a + b + 1) >> 1; if (K[m] <= f) a = m; else b = m - 1; } return a; }
export function compactRoute(r) {
  if (r.PK) return r;
  const n = r.S.length, S = new Float64Array(n + 1), V = new Float64Array(n + 1), F = new Float64Array(n + 1), D = new Float64Array(n + 1);
  for (let i = 0, wrap = 0; i <= n; i++) { const k = i % n; if (i && r.S[k] < r.S[(i - 1) % n] - r.L / 2) wrap += r.L; S[i] = r.S[k] + wrap; V[i] = r.V[k]; F[i] = r.F[k]; D[i] = Math.min(25, r.D[k]); }
  const t = keyPoints(n + 1, [S, V, F, D], [0.4, 0.8, 0, 0.06]);
  r.TK = Uint32Array.from(t); r.S = Float32Array.from(t, i => S[i]); r.V = Uint8Array.from(t, i => Math.round(V[i] * 4)); r.F = Uint8Array.from(t, i => F[i]); r.D = Uint8Array.from(t, i => Math.round(D[i] * 10)); r.samples = n;
  const N = r.N, X = new Float64Array(N + 1), Z = new Float64Array(N + 1), I = new Float64Array(N + 1);
  for (let i = 0; i <= N; i++) { X[i] = r.X[i % N]; Z[i] = r.Z[i % N]; I[i] = r.ind[i % N]; }
  const p = keyPoints(N + 1, [X, Z, I], [0.25, 0.25, 0]);
  r.PK = Uint32Array.from(p); r.X = Float32Array.from(p, i => X[i]); r.Z = Float32Array.from(p, i => Z[i]); r.ind = Uint8Array.from(p, i => I[i]);
  return r;
}
export function sampleAt(r, k, out) {   // path sample k (0 .. N-1) of a compact route
  const j = segment(r.PK, k), w = (k - r.PK[j]) / (r.PK[j + 1] - r.PK[j]);
  out.x = r.X[j] + (r.X[j + 1] - r.X[j]) * w; out.z = r.Z[j] + (r.Z[j + 1] - r.Z[j]) * w; return out;
}

// ---------------------------------------------------------------- reading the timetable
export function stateAt(route, m, now, o = {}) {   // bus number m of the route at absolute time `now` (seconds)
  if (!route.TK) return rawStateAt(route, m, now, o);
  const T = route.T, tau = (((now - route.phase - (route.slots ? route.slots[m] : m) * (route.H || HEADWAY)) % T) + T) % T, dt = route.dt || DT, f = Math.min(tau / dt, route.samples), K = route.TK;
  const j = segment(K, f), span = K[j + 1] - K[j], u = (f - K[j]) / span, v0 = route.V[j] / 4, v1 = route.V[j + 1] / 4, d0 = route.D[j] / 10, d1 = route.D[j + 1] / 10;
  o.s = (route.S[j] + (route.S[j + 1] - route.S[j]) * u) % route.L; o.v = v0 + (v1 - v0) * u; o.accel = (v1 - v0) / (span * dt); o.flag = route.F[j];
  o.dwell = d1 >= d0 ? d0 + (d1 - d0) * u : d0 + (f - K[j]) * dt; o.tau = tau;
  return o;
}
function rawStateAt(route, m, now, o) {   // full-resolution timetable (only while a line is being planned)
  const T = route.T, tau = (((now - route.phase - (route.slots ? route.slots[m] : m) * (route.H || HEADWAY)) % T) + T) % T, dt = route.dt || DT, f = tau / dt, i = Math.floor(f), u = f - i, n = route.S.length, i2 = (i + 1) % n;
  let a = route.S[i], b = route.S[i2]; if (b < a - route.L / 2) b += route.L;           // wrapped past the end of the loop
  const s = (a + (b - a) * u) % route.L;
  const v0 = route.V[i], v1 = route.V[i2];
  o.s = s; o.v = v0 + (v1 - v0) * u; o.accel = (v1 - v0) / dt; o.flag = route.F[i]; o.dwell = route.D[i] + u * dt; o.tau = tau;
  return o;
}
export function pointAt(route, sRel, out) {   // position on the loop; sRel counts from the first stop
  const sp = (((sRel + route.s0) % route.L) + route.L) % route.L, f = sp / route.ds;
  if (!route.PK) { const N = route.N, i = Math.floor(f) % N, u = f - Math.floor(f), j = (i + 1) % N; out.x = route.X[i] + (route.X[j] - route.X[i]) * u; out.z = route.Z[i] + (route.Z[j] - route.Z[i]) * u; out.ind = route.ind[i]; return out; }
  const g = Math.min(f, route.N), K = route.PK, j = segment(K, g), w = (g - K[j]) / (K[j + 1] - K[j]);
  out.x = route.X[j] + (route.X[j + 1] - route.X[j]) * w; out.z = route.Z[j] + (route.Z[j + 1] - route.Z[j]) * w; out.ind = route.ind[j];
  return out;
}

// v53: short out-and-back "feeder" paths over one road block, for a stop location that no line reaches (candidates, shortest first)
export function feederPaths(axis, gi, c) {
  const A = axis === 'x' ? [gi, c] : [c, gi], B = axis === 'x' ? [gi, c + 1] : [c + 1, gi], P = axis === 'x' ? [gi, c - 1] : [c - 1, gi], Q = axis === 'x' ? [gi, c + 2] : [c + 2, gi];
  return [[A, B], [P, A, B], [A, B, Q], [P, A, B, Q]];
}
// ... and one-way loops round a block (for a block whose end junctions cannot turn a bus round): rev = the other direction of travel on the target block
export function feederCycles(axis, gi, c, rev) {
  const out = [];
  for (const s of [1, -1]) {
    const A = axis === 'x' ? [gi, c] : [c, gi], B = axis === 'x' ? [gi, c + 1] : [c + 1, gi], A2 = axis === 'x' ? [gi + s, c] : [c, gi + s], B2 = axis === 'x' ? [gi + s, c + 1] : [c + 1, gi + s];
    out.push(rev ? [B, A, A2, B2] : [A, B, B2, A2]);
  }
  return out;
}
