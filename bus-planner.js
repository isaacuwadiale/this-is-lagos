// THIS IS LAGOS - BRT bus planner (pure maths, no 3D, no network).
//
// What it does
//  * Builds a winding closed loop for a bus route on the junction grid (only fully open road stretches are used).
//  * Simulates ONE lap of a bus: it accelerates, brakes for every bus stop, waits DWELL seconds there (doors open),
//    obeys the traffic lights (they run on the shared clock, so the lap is the same every time) and takes corners slowly.
//  * Fits that lap into exactly  fleet x HEADWAY  seconds, so with `fleet` buses spaced HEADWAY seconds apart, a bus of this
//    route arrives at every stop of the route every HEADWAY seconds (4 minutes).
//  * The result is a timetable (position along the route for every 0.1 s of the lap). Every player's game computes the same
//    positions from the shared clock, so everybody sees the same buses without any network traffic.
//
// Conventions (same as game.js): junction (i, j) is at x = i*S, z = j*S.  Directions: 0 = +z, 1 = +x, 2 = -z, 3 = -x.
// Right-hand traffic: the right of travel (dx, dz) is (-dz, dx).  Road (axis 'x', i) runs along z at x = i*S, road (axis 'z', j)
// runs along x at z = j*S; block c of a road is the stretch between junction c and c + 1.

export const HEADWAY = 240;   // seconds between two buses of one route = arrival interval at every stop
export const DWELL = 5;       // seconds a bus stands at a stop with its doors open
export const DT = 0.1;        // timetable resolution (seconds)
export const DS = 2;          // route polyline resolution (world units)

const DIRS = [[0, 1], [1, 0], [0, -1], [-1, 0]];
const BUS_LEN_HALF = 20.5;    // half the bus length in world units (12.84 m / 0.3125)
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
function lanePoint(env, C, dIn, dOut, which) {   // where the bus lane enters / leaves a junction square
  const { HALF, LANE } = env, [dx, dz] = which === 'in' ? DIRS[dIn] : DIRS[dOut], rx = -dz, rz = dx;
  return which === 'in' ? [C[0] - dx * HALF + rx * LANE, C[1] - dz * HALF + rz * LANE] : [C[0] + dx * HALF + rx * LANE, C[1] + dz * HALF + rz * LANE];
}

function buildGeometry(env, cyc) {
  const { S, HALF, LANE } = env, n = cyc.length, pts = [], cum = [0];
  const add = (x, z) => { const l = pts[pts.length - 1]; if (l) cum.push(cum[cum.length - 1] + Math.hypot(x - l[0], z - l[1])); pts.push([x, z]); };
  const nodes = [];
  for (let k = 0; k < n; k++) {
    const a = cyc[(k + n - 1) % n], b = cyc[k], c = cyc[(k + 1) % n], dIn = dirOf(a, b), dOut = dirOf(b, c);
    const C = [b[0] * S, b[1] * S], E = lanePoint(env, C, dIn, dOut, 'in'), X = lanePoint(env, C, dIn, dOut, 'out');
    const cr = DIRS[dIn][0] * DIRS[dOut][1] - DIRS[dIn][1] * DIRS[dOut][0];       // <0 left turn, >0 right turn, 0 straight
    const sE0 = cum[cum.length - 1] + (pts.length ? Math.hypot(E[0] - pts[pts.length - 1][0], E[1] - pts[pts.length - 1][1]) : 0);
    add(E[0], E[1]);
    const sE = cum[cum.length - 1];
    if (cr === 0) add(X[0], X[1]);
    else {
      const rIn = [-DIRS[dIn][1], DIRS[dIn][0]], rOut = [-DIRS[dOut][1], DIRS[dOut][0]];
      const P = [C[0] + (rIn[0] + rOut[0]) * LANE, C[1] + (rIn[1] + rOut[1]) * LANE];   // where the two lane lines cross
      for (let m = 1; m <= 18; m++) { const t = m / 18, u = 1 - t; add(u * u * E[0] + 2 * u * t * P[0] + t * t * X[0], u * u * E[1] + 2 * u * t * P[1] + t * t * X[1]); }
    }
    nodes.push({ i: b[0], j: b[1], dIn, dOut, turn: cr < 0 ? 'L' : cr > 0 ? 'R' : 'S', sE, sX: cum[cum.length - 1], C, E, X });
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
function goAt(env, h, t) {   // may a bus make this movement at absolute time t (seconds)?
  const st = env.tl(t)[h.jType], g = st[h.grp * 2], arrow = st[h.grp * 2 + 1];
  return h.turn === 'S' ? g === 2 : h.turn === 'R' ? (g === 2 || arrow === 1) : arrow === 1;   // straight: green. right: green or arrow. left: arrow only
}

// Permission is not enough: the bus must also be out of the junction before the crossing road gets a green or an arrow.
function deadline(env, h, t) {
  const o = 1 - h.grp;
  for (let u = t; u < t + 31; u += 0.25) { const st = env.tl(u)[h.jType]; if (st[o * 2] === 2 || st[o * 2 + 1] === 1) return u; }
  return t + 31;
}
function canGo(env, h, t, tc) { return goAt(env, h, t) && deadline(env, h, t) - t >= tc; }
const restTime = h => Math.max(Math.sqrt(2 * h.clear / ACC), h.turn === 'S' ? 0 : h.clear / (TURN_V * 0.75)) + 0.5;
const passTime = (h, v) => h.clear / (h.turn === 'S' ? Math.max(v, 6) : Math.min(Math.max(v, 6), TURN_V)) + 0.3;

function prepare(env, cyc) {
  const geo = buildGeometry(env, cyc), rs = resample(geo), { S, HALF } = env, nodes = geo.nodes, n = nodes.length, L = geo.L;
  const stops = [], holds = [];
  for (let k = 0; k < n; k++) {
    const nd = nodes[k], nx = nodes[(k + 1) % n];
    const [axis, gi, c] = blk(nd.i, nd.j, nd.dOut), q = env.stopAt(axis, gi, c);
    const sigma = nd.dOut < 2 ? 1 : -1, cn = (axis === 'x' ? nd.j : nd.i) * S;
    const sNextE = k + 1 < n ? nx.sE : L + nodes[0].sE;
    if (q !== null && q !== undefined) {
      let sc = nd.sX + sigma * (q - cn) - HALF;
      sc = Math.min(sc, sNextE - HOLD_BACK);
      if (sc >= nd.sX + BUS_LEN_HALF + 2) stops.push({ s: sc, axis, gi, c, q, dir: nd.dOut });
    }
    const li = lightInfo(env, nd);
    if (li) holds.push({ s: nd.sE - HOLD_BACK, ...li, k, clear: (nd.sX - nd.sE) + HOLD_BACK + BUS_LEN_HALF + 2 });
  }
  if (!stops.length) return null;
  const s0 = stops[0].s;
  const rel = s => ((s - s0) % L + L) % L;
  for (const s of stops) s.rel = rel(s.s);
  for (const h of holds) { h.rel = rel(h.s); }
  stops.sort((a, b) => a.rel - b.rel); holds.sort((a, b) => a.rel - b.rel);
  const turns = nodes.map(nd => ({ rE: rel(nd.sE), rX: rel(nd.sX), turn: nd.turn })).filter(t => t.turn !== 'S');
  // indicator code per route sample: 0 none, 1 left, 2 right (on from 90 units before the corner until it is made)
  const ind = new Uint8Array(rs.N);
  for (const t of turns) {
    const len = ((t.rX - t.rE + L) % L) + 90, sp0 = (t.rE - 90 + s0 + L * 4) % L;
    for (let u = 0, m = Math.ceil(len / rs.ds); u <= m; u++) ind[(Math.floor(sp0 / rs.ds) + u) % rs.N] = t.turn === 'L' ? 1 : 2;
  }
  const passes = nodes.map(nd => { const li = lightInfo(env, nd); return { rE: rel(nd.sE), rX: rel(nd.sX), i: nd.i, j: nd.j, turn: nd.turn, jType: li ? li.jType : -1, grp: li ? li.grp : -1 }; });
  return { geo, rs, nodes, stops, holds, turns, ind, s0, L, passes };
}

function simulate(env, P, vc, T, phase, store, hold = 0) {
  const { L, stops, holds } = P, dt = DT;
  // speed cap along the route (1-unit steps): corners are slow, and the bus starts slowing down before them
  const NC = Math.ceil(L) + 2, cap = new Float32Array(NC).fill(vc);
  for (const t of P.turns) { const a = Math.floor(t.rE - 6), b = Math.ceil(((t.rX - t.rE + L) % L) + t.rE + 6); for (let s = a; s <= b; s++) { const k = ((s % NC) + NC) % NC; cap[k] = Math.min(cap[k], TURN_V); } }
  for (let pass = 0; pass < 2; pass++) for (let k = NC - 1; k >= 0; k--) { const nx = cap[(k + 1) % NC]; cap[k] = Math.min(cap[k], Math.sqrt(nx * nx + 2 * BRAKE_LOOK * 1)); }
  const maxSamples = Math.ceil(T / dt) + 2;
  let S, V, F, D; if (store) { S = new Float32Array(maxSamples); V = new Float32Array(maxSamples); F = new Uint8Array(maxSamples); D = new Float32Array(maxSamples); }
  let n = 0;
  const rec = (s, v, f, d) => { if (store && n < maxSamples) { S[n] = s; V[n] = v; F[n] = f; D[n] = d; } n++; };
  let t = 0, s = 0, v = 0, ns = 1, nh = 0, commit = 0, ds0 = Math.round((DWELL + hold) / dt), dwellSteps = ds0, waitHold = null;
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
      s = sStop; rec(s, 0, 1, 0); t += dt;
      if (ns >= stops.length) return finish(store, S, V, F, D, n, t, T, L, vc);
      ns++; dwellSteps = ds0 - 1;
      while (nh < holds.length && holds[nh].rel <= s + 0.3 && holds[nh].rel >= s - 0.3) { waitHold = holds[nh]; nh++; commit = 0; }
      continue;
    }
    rec(s, v, 0, 0); t += dt;
    if (t > T + 60) return { L: Infinity };
  }
  return { L: Infinity };
}
function finish(store, S, V, F, D, n, t, T, L, vc) {
  if (!store) return { L: t };
  const total = Math.round(T / DT);                                       // the rest of the lap: the bus stands at the first stop (doors closed)
  for (let k = n; k < total; k++) { S[k] = L; V[k] = 0; F[k] = 3; D[k] = 0; }
  return { L: t, S: S.subarray(0, total), V: V.subarray(0, total), F: F.subarray(0, total), D: D.subarray(0, total), vc, layover: T - t };
}

// Do any two buses of this route ever touch?  (oriented boxes 12.8 m x 2.6 m, checked every 0.5 s of one headway)
function boxAt(route, s, o) {
  const a = {}, b = {}; pointAt(route, s + 10, a); pointAt(route, s - 10, b);
  const l = Math.hypot(a.x - b.x, a.z - b.z) || 1; o.cx = (a.x + b.x) / 2; o.cz = (a.z + b.z) / 2; o.ux = (a.x - b.x) / l; o.uz = (a.z - b.z) / l; return o;
}
function boxesTouch(A, B) {
  const hl = 20.5, hw = 4.15, ax = [[A.ux, A.uz], [-A.uz, A.ux], [B.ux, B.uz], [-B.uz, B.ux]];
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

// ---------------------------------------------------------------- planning helpers used by the offline network planner and by the game
export { combCycle, buildLoop, prepare, simulate, MAX_V, MIN_V };
function packRoute(spec, P, r, cyc, vc, h0) {
  return { id: spec.id, name: spec.name, color: spec.color, fleet: spec.fleet, phase: spec.phase || 0, T: spec.fleet * HEADWAY, L: P.L, X: P.rs.X, Z: P.rs.Z, N: P.rs.N, ds: P.rs.ds, s0: P.s0,
    stops: P.stops, holds: P.holds, passes: P.passes, ind: P.ind, S: r.S, V: r.V, F: r.F, D: r.D, vc, extraHold: h0, layover: r.layover, cycle: cyc, edges: cyc.length };
}
// Fit one loop into fleet x 4 minutes: slowest cruise speed that finishes in time, then tiny extra holds to use up the spare seconds.
export function fitRoute(spec, env, cyc, P) {
  const T = spec.fleet * HEADWAY, phase = spec.phase || 0;
  P = P || prepare(env, cyc); if (!P) return null;
  if (simulate(env, P, MAX_V, T, phase, false).L > T - 20) return null;
  let lo = MIN_V, hi = MAX_V, vc;
  if (simulate(env, P, lo, T, phase, false).L <= T) vc = lo;
  else { for (let it = 0; it < 24; it++) { const mid = (lo + hi) / 2; if (simulate(env, P, mid, T, phase, false).L <= T) hi = mid; else lo = mid; } vc = hi; }
  let hl = 0, hh = 12;
  for (let it = 0; it < 12; it++) { const mid = (hl + hh) / 2; if (simulate(env, P, vc, T, phase, false, mid).L <= T) hl = mid; else hh = mid; }
  const r = simulate(env, P, vc, T, phase, true, hl);
  return r.S ? packRoute(spec, P, r, cyc, vc, hl) : null;
}
// Rebuild a route from saved data (loop + cruise speed + hold): one simulation, no search. Returns null if the roads no longer match.
export function routeFromData(spec, env) {
  const cyc = spec.cycle, T = spec.fleet * HEADWAY;
  for (let k = 0; k < cyc.length; k++) { const a = cyc[k], b = cyc[(k + 1) % cyc.length], d = dirOf(a, b); if (Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) !== 1) return null; const [ax, g, c] = blk(a[0], a[1], d); if (!env.blockOpen(ax, g, c)) return null; }
  const P = prepare(env, cyc); if (!P) return null;
  // the saved numbers are rounded: if the lap comes out a hair too long, shorten the extra hold, then speed up a touch
  for (const [vc, hold] of [[spec.vc, spec.hold || 0], [spec.vc, (spec.hold || 0) / 2], [spec.vc, 0], [spec.vc * 1.004, 0], [spec.vc * 1.012, 0]]) {
    const r = simulate(env, P, vc, T, spec.phase || 0, true, hold);
    if (r.S) return packRoute(spec, P, r, cyc, vc, hold);
  }
  return null;
}

// ---------------------------------------------------------------- reading the timetable
export function stateAt(route, m, now) {   // bus number m of the route at absolute time `now` (seconds)
  const T = route.T, tau = (((now - route.phase - m * HEADWAY) % T) + T) % T, f = tau / DT, i = Math.floor(f), u = f - i, n = route.S.length, i2 = (i + 1) % n;
  let a = route.S[i], b = route.S[i2]; if (b < a - route.L / 2) b += route.L;           // wrapped past the end of the loop
  const s = (a + (b - a) * u) % route.L;
  const v0 = route.V[i], v1 = route.V[i2];
  return { s, v: v0 + (v1 - v0) * u, accel: (v1 - v0) / DT, flag: route.F[i], dwell: route.D[i] + u * DT, tau };
}
export function pointAt(route, sRel, out) {   // position on the loop; sRel counts from the first stop
  const N = route.N, sp = (((sRel + route.s0) % route.L) + route.L) % route.L, f = sp / route.ds, i = Math.floor(f) % N, u = f - Math.floor(f), j = (i + 1) % N;
  out.x = route.X[i] + (route.X[j] - route.X[i]) * u; out.z = route.Z[i] + (route.Z[j] - route.Z[i]) * u; out.ind = route.ind[i];
  return out;
}
