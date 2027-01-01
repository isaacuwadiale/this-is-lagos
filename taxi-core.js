// THIS IS LAGOS - LagTaxi engine: pure maths, no THREE, no browser objects (so it can be tested on its own).
//  * 35 invisible zones, each holding the same amount of drivable road area, 4 taxis per zone = 140 taxis.
//  * Every taxi's movement is a function of the shared Lagos clock, so all players see the same taxi in the same place
//    without sending positions over the network.
//  * Trips stop at red lights, slow for turns, drive in the normal lane and use the bus lane only to stop beside a passenger.

export const TAXI_COUNT = 140, ZONE_COUNT = 35, TAXIS_PER_ZONE = 4;
export const UNIT_KMH = 1.125;                                   // 1 world unit / s on the speedometer (same rule as the cars)
export const V_PATROL = 40 / UNIT_KMH, V_BOOKED = 120 / UNIT_KMH;
// pulling away is gentle and builds up with speed; braking for lights and corners starts early. HARD_BRAKE is for sudden dangers only.
export const BRAKE = 13, HARD_BRAKE = 28, TURN_V = 12 / UNIT_KMH, TURN_BRAKE = 13;
export const BEND_YAW = 0.5;   // fastest the car may swing round on a bend (radians per second)
// booked trips (to the pickup and with a passenger): gentle for the first moments, then a hard pull up to speed
export const accelAt = (v, vmax) => vmax > V_PATROL + 1 ? 5 + 23 * Math.min(1, v / 30) : 4 + 6 * Math.min(1, v / 25);
const SIM_DT = 0.125, SAMPLE = 0.25;
const ZONE_CELL = 300, UTURN_COST = 400, TURN_COST = 70;

function rng(seed) { let s = seed >>> 0; return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
function heapPush(h, d, v) { let k = h.length; h.push([d, v]); while (k > 0) { const p = (k - 1) >> 1; if (h[p][0] <= h[k][0]) break; [h[p], h[k]] = [h[k], h[p]]; k = p; } }
function heapPop(h) { const top = h[0], last = h.pop(); if (h.length) { h[0] = last; let k = 0; for (;;) { let m = k; const l = 2 * k + 1, r = l + 1; if (l < h.length && h[l][0] < h[m][0]) m = l; if (r < h.length && h[r][0] < h[m][0]) m = r; if (m === k) break; [h[m], h[k]] = [h[k], h[m]]; k = m; } } return top; }

// g = the road graph of world-graph.js ({ nx, nz, subs, out, arcFrom, arcTo })
// env = { halfAt(x, z) -> half width of the road there, lightAt(node) -> null | (heading, turn, time) => true if it may go }
export function createTaxiEngine(g, env) {
  const { nx, nz, subs, out, arcFrom, arcTo } = g;
  const arcDx = a => nx[arcTo[a]] - nx[arcFrom[a]], arcDz = a => nz[arcTo[a]] - nz[arcFrom[a]];
  const arcLen = a => Math.hypot(arcDx(a), arcDz(a));
  const arcBetween = (u, v) => (out[u] || []).find(a => arcTo[a] === v);

  // ------------------------------------------------------------ the largest connected piece of road (islands are never used)
  const comp = new Int32Array(nx.length); let main = 0, mainSize = 0, c = 0;
  for (let s = 0; s < nx.length; s++) {
    if (comp[s] || !out[s]) continue;
    c++; let size = 0; const st = [s]; comp[s] = c;
    while (st.length) { const u = st.pop(); size++; for (const a of out[u] || []) { const v = arcTo[a]; if (!comp[v]) { comp[v] = c; st.push(v); } } }
    if (size > mainSize) { mainSize = size; main = c; }
  }

  // ------------------------------------------------------------ 35 zones: 7 bands north to south, 5 parts in each, equal road area
  const cells = new Map();
  for (const s of subs) {
    if (comp[s.a] !== main) continue;
    const n = Math.max(1, Math.ceil(s.len / 100));
    for (let k = 0; k <= n; k++) { const x = s.ax + (s.bx - s.ax) * k / n, z = s.az + (s.bz - s.az) * k / n, cx = Math.floor(x / ZONE_CELL), cz = Math.floor(z / ZONE_CELL); cells.set(cx + ',' + cz, [(cx + 0.5) * ZONE_CELL, (cz + 0.5) * ZONE_CELL]); }
  }
  const all = [...cells.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]);
  const bandZ = [], bandX = [];
  const cut = (list, parts, p) => list.slice(Math.round(list.length * p / parts), Math.round(list.length * (p + 1) / parts));
  for (let r = 0; r < 7; r++) {
    const band = cut(all, 7, r);
    if (r) bandZ.push(band[0][1] - ZONE_CELL / 2 + (band[0][0] / 1e7));
    band.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
    bandX.push([1, 2, 3, 4].map(p => { const part = cut(band, 5, p); return part[0][0] - ZONE_CELL / 2 + (part[0][1] / 1e7); }));
  }
  function zoneOf(x, z) {
    let r = 0; while (r < 6 && z >= bandZ[r]) r++;
    let q = 0; while (q < 4 && x >= bandX[r][q]) q++;
    return r * 5 + q;
  }
  const zoneNodes = Array.from({ length: ZONE_COUNT }, () => []);
  for (let u = 0; u < nx.length; u++) if (comp[u] === main && out[u].length >= 2) zoneNodes[zoneOf(nx[u], nz[u])].push(u);
  const homeZone = id => Math.floor(id / TAXIS_PER_ZONE);

  // ------------------------------------------------------------ shortest road routes (state = the arc being driven, so turns are costed)
  // bridges: is a road heading (dx, dz) at this junction up on a deck? null = no bridge over this junction at all
  function onDeck(node, dx, dz) {
    const high = (env.decksAt?.(nx[node], nz[node]) || []).filter(d => !d.sp.tram && d.y > 3);
    return high.length ? high.some(d => Math.abs(dx * d.sp.dx + dz * d.sp.dz) > 0.9) : null;
  }
  function turnCost(a, b) {
    // never step off a bridge onto the road below (or up onto it): only if there is no other way at all
    const node = arcTo[a], la = arcLen(a) || 1, lb = arcLen(b) || 1, up = onDeck(node, arcDx(a) / la, arcDz(a) / la);
    if (up !== null) {
      const next = onDeck(node, arcDx(b) / lb, arcDz(b) / lb);
      if (up !== next || (up && arcTo[b] === arcFrom[a])) return 1e7;
    }
    if (arcTo[b] === arcFrom[a]) { const roads = out[arcTo[a]].length; return roads >= 3 || roads === 1 ? UTURN_COST : Infinity; }   // never across a kerb in mid-road
    const cos = (arcDx(a) * arcDx(b) + arcDz(a) * arcDz(b)) / (arcLen(a) * arcLen(b) || 1);
    return cos < 0.9 ? TURN_COST : 0;
  }
  // from the end of arc `from`, to the START of arc `goal` (which is then driven): returns the arcs between them
  function routeArcs(from, goal, avoid) {
    if (from === goal) return [];
    if (avoid?.has(goal)) return null;
    const target = arcFrom[goal], dist = new Map(), prev = new Map(), heap = [];
    let best = Infinity, bestArc = null;
    const relax = (a, d, p) => { if (d < (dist.get(a) ?? Infinity) && !avoid?.has(a)) { dist.set(a, d); prev.set(a, p); heapPush(heap, d, a); } };
    if (arcTo[from] === target && Number.isFinite(turnCost(from, goal))) { best = turnCost(from, goal); bestArc = from; }
    for (const b of out[arcTo[from]] || []) relax(b, arcLen(b) + turnCost(from, b), from);
    while (heap.length) {
      const [d, a] = heapPop(heap);
      if (d > dist.get(a)) continue;
      if (d >= best) break;
      if (arcTo[a] === target) { const t = d + turnCost(a, goal); if (t < best) { best = t; bestArc = a; } }
      for (const b of out[arcTo[a]] || []) relax(b, d + arcLen(b) + turnCost(a, b), a);
    }
    if (bestArc === null) return null;
    const list = [];
    for (let a = bestArc; a !== from && a !== undefined; a = prev.get(a)) list.push(a);
    return list.reverse();
  }
  function distancesFrom(node) {   // road distance from every junction to `node` (roads are two-way)
    const d = new Float64Array(nx.length).fill(Infinity), heap = [[0, node]]; d[node] = 0;
    while (heap.length) { const [du, u] = heapPop(heap); if (du > d[u]) continue; for (const a of out[u] || []) { const v = arcTo[a], nd = du + arcLen(a); if (nd < d[v]) { d[v] = nd; heapPush(heap, nd, v); } } }
    return d;
  }

  // ------------------------------------------------------------ nearest road to a point
  const buckets = new Map(), BK = 400;
  for (const s of subs) {
    if (comp[s.a] !== main) continue;
    for (let i = Math.floor(Math.min(s.ax, s.bx) / BK); i <= Math.floor(Math.max(s.ax, s.bx) / BK); i++)
      for (let j = Math.floor(Math.min(s.az, s.bz) / BK); j <= Math.floor(Math.max(s.az, s.bz) / BK); j++) { const k = i + ',' + j; let l = buckets.get(k); if (!l) buckets.set(k, l = []); l.push(s); }
  }
  // returns the arc whose kerb side (right hand) faces the point, and how far along it the point is
  function snap(x, z) {
    const bx = Math.floor(x / BK), bz = Math.floor(z / BK); let best = null, bd = Infinity;
    for (let r = 0; r <= 12 && !(best && bd <= (r - 1) * BK); r++)
      for (let i = bx - r; i <= bx + r; i++) for (let j = bz - r; j <= bz + r; j++) {
        if (Math.max(Math.abs(i - bx), Math.abs(j - bz)) !== r) continue;
        for (const s of buckets.get(i + ',' + j) || []) {
          const dx = s.bx - s.ax, dz = s.bz - s.az, t = clamp(((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz), 0, 1), d = Math.hypot(x - s.ax - dx * t, z - s.az - dz * t);
          if (d < bd) { bd = d; best = { s, t }; }
        }
      }
    if (!best) return null;
    const { s } = best, dx = (s.bx - s.ax) / s.len, dz = (s.bz - s.az) / s.len;
    const right = (x - s.ax) * -dz + (z - s.az) * dx;                  // > 0: the point is on the right-hand side of a -> b
    const fwd = right >= 0, u = fwd ? s.a : s.b, v = fwd ? s.b : s.a;
    const pad = Math.min(s.len / 2, env.halfAt(s.ax, s.az) + 24);      // stop clear of the junction
    const along = clamp((fwd ? best.t : 1 - best.t) * s.len, pad, s.len - pad);
    return { arc: arcBetween(u, v), along };
  }

  // ------------------------------------------------------------ the line a taxi drives: lane offset, rounded corners, stop lines
  const lanes = half => ({ drive: half >= 24 ? half - 18 : half / 2, bus: half >= 24 ? half - 6 : half / 2 });
  // legs = [{ u, v, s0, s1 }] : road u -> v driven from distance s0 to s1 (from u)
  function buildPath(legs, opt = {}) {
    const seg = legs.map(l => {
      const len = Math.hypot(nx[l.v] - nx[l.u], nz[l.v] - nz[l.u]) || 1, dx = (nx[l.v] - nx[l.u]) / len, dz = (nz[l.v] - nz[l.u]) / len;
      const half = env.halfAt(nx[l.u] + dx * len / 2, nz[l.u] + dz * len / 2);
      return { u: l.u, v: l.v, len, dx, dz, s0: l.s0 ?? 0, s1: l.s1 ?? len, half, ...lanes(half) };
    });
    const P = [], holds = [], turns = [];
    let total = 0;
    const at = (s, q, off) => [nx[s.u] + s.dx * q - s.dz * off, nz[s.u] + s.dz * q + s.dx * off];   // (-dz, dx) = the driver's right
    const push = (p, bus, half) => {
      const l = P[P.length - 1];
      if (l) { const d = Math.hypot(p[0] - l.x, p[1] - l.z); if (d < 0.05) return; total += d; }
      P.push({ x: p[0], z: p[1], s: total, bus, half });
    };
    let enter = seg[0].s0;
    const marks = [];   // for each leg: path distance <-> distance along its road
    for (let i = 0; i < seg.length; i++) {
      const a = seg[i], b = seg[i + 1];
      let exit = a.s1, turn = 'S', radius = 0;
      if (b) {
        const cross = a.dx * b.dz - a.dz * b.dx, dot = a.dx * b.dx + a.dz * b.dz;
        turn = dot < -0.9 ? 'U' : cross > 0.3 ? 'R' : cross < -0.3 ? 'L' : 'S';
        radius = turn === 'S' ? 2 : Math.min(a.half + 4, (a.len - enter) * 0.8, b.len * 0.45);
        exit = Math.max(enter, a.len - radius);
      }
      push(at(a, enter, a.drive), 0, a.half);
      const mStart = total, qStart = enter;
      push(at(a, exit, a.drive), 0, a.half);
      marks.push({ u: a.u, v: a.v, len: a.len, s0: mStart, s1: total, q0: qStart, q1: exit });
      if (b) {
        const node = a.v, light = env.lightAt(node);
        const line = light?.lineAt?.([a.dx, a.dz]) ?? a.half + 14;          // far edge of the painted stop line, from the junction centre
        const stopQ = a.len - line - 9.5;                                     // taxi centre: half a car (8) plus a small gap behind the line
        const sStop = total - (exit - stopQ), last_ = holds[holds.length - 1];
        // a junction made of several close nodes has ONE stop line, before the first of them: the taxi never waits in the middle
        const inside = last_ && sStop < last_.s + last_.span;
        if (light && !onDeck(node, a.dx, a.dz) && !inside && sStop > -10 && (i || stopQ >= a.s0 - 10)) holds.push({ s: Math.max(0, sStop), span: 2 * line + 12, open: t => light([a.dx, a.dz], turn, t), tram: light.tram });
        const next = Math.min(b.len, turn === 'S' ? radius : Math.min(b.half + 4, b.len * 0.45));
        const p0 = at(a, exit, a.drive), p2 = at(b, next, b.drive);
        // control point = where the two lane lines cross
        const q0 = at(a, a.len, a.drive), q1 = at(b, 0, b.drive), den = a.dx * b.dz - a.dz * b.dx;
        let ctrl;
        if (Math.abs(den) > 0.2) { const k = ((q1[0] - q0[0]) * b.dz - (q1[1] - q0[1]) * b.dx) / den; ctrl = [q0[0] + a.dx * k, q0[1] + a.dz * k]; }
        else if (turn === 'U') ctrl = [nx[node] + a.dx * (a.half + 6), nz[node] + a.dz * (a.half + 6)];
        else ctrl = [(q0[0] + q1[0]) / 2, (q0[1] + q1[1]) / 2];
        const from = total;
        for (let k = 1; k <= 8; k++) { const t = k / 8, m = 1 - t; push([m * m * p0[0] + 2 * m * t * ctrl[0] + t * t * p2[0], m * m * p0[1] + 2 * m * t * ctrl[1] + t * t * p2[1]], 0, b.half); }
        if (turn !== 'S') turns.push({ s0: from, s1: total, turn, show: out[node].length >= 3, ix: a.dx, iz: a.dz, ox: b.dx, oz: b.dz });
        enter = next;
      }
    }
    for (let i = 0; i + 1 < turns.length; i++) {   // a small sideways step through a many-road junction is not a turn
      const p = turns[i], q = turns[i + 1];
      if (p.turn !== q.turn && p.turn !== 'U' && q.turn !== 'U' && q.s0 - p.s1 < 45 && p.ix * q.ox + p.iz * q.oz > 0.9) p.show = q.show = false;
    }
    const signals = turns.filter(t => t.show).map(t => ({ s0: t.s0 - 70, s1: t.s1 + 6, side: t.turn === 'R' ? 'R' : 'L', turn: true }));
    const yawAt = s => pointAt({ P, len: total }, s).yaw, bends = [];
    for (let s = 18; s < total - 18; s += 6) {
      const d = yawAt(s + 18) - yawAt(s - 18);
      if (Math.abs(Math.atan2(Math.sin(d), Math.cos(d))) > 0.45 && !turns.some(t => s >= t.s0 && s <= t.s1)) bends.push({ s0: s - 6, s1: s + 6, turn: 'B', show: false, v: clamp(BEND_YAW * 36 / Math.abs(Math.atan2(Math.sin(d), Math.cos(d))), TURN_V, 45) });
    }
    turns.push(...bends); turns.sort((a, b) => a.s0 - b.s0);
    // pull in to the bus lane at the end (beside the passenger) and / or pull out of it at the start
    const last = seg[seg.length - 1], first = seg[0];
    const shift = (from, to, delta, seg_) => {   // move the line sideways by delta * ramp between two distances
      if (to <= from) return;
      const extra = [];
      for (let s = from; s < to; s += 4) extra.push(s);
      extra.push(to);
      for (const s of extra) { const k = P.findIndex(p => p.s >= s); if (k > 0 && P[k].s - s > 0.5) { const a = P[k - 1], b = P[k], f = (s - a.s) / (b.s - a.s); P.splice(k, 0, { pulled: (a.pulled || 0) + ((b.pulled || 0) - (a.pulled || 0)) * f, x: a.x + (b.x - a.x) * f, z: a.z + (b.z - a.z) * f, s, bus: 0, half: a.half }); } }
      // sideways = to the right of the way the line is heading AT THAT POINT, so it stays right even where it goes round a corner
      const dirs = P.map((p, k) => { const a = P[Math.max(0, k - 1)], b = P[Math.min(P.length - 1, k + 1)], n = Math.hypot(b.x - a.x, b.z - a.z) || 1; return [(b.x - a.x) / n, (b.z - a.z) / n]; });
      P.forEach((p, k) => { const w = delta(p.s); if (w <= 0) return; const d = (seg_.bus - seg_.drive) * w; p.x += -dirs[k][1] * d; p.z += dirs[k][0] * d; p.pulled = (p.pulled || 0) + d; if (w > 0.5) p.bus = 1; });
    };
    if (opt.pullIn) {
      const to = total - 6, from = Math.max(0, to - 110, Math.min(to - 16, marks[marks.length - 1].s0));
      shift(from, total, s => { const k = clamp((s - from) / (Math.min(50, to - from) || 1), 0, 1); return k * k * (3 - 2 * k); }, last);
      signals.push({ s0: from - 45, s1: total, side: 'R' });
    }
    if (opt.pullOut) {
      const to = Math.min(50, total, Math.max(16, marks[0].s1));
      shift(0, to, s => { const k = clamp(s / to, 0, 1); return 1 - k * k * (3 - 2 * k); }, first);
      signals.push({ s0: -20, s1: to, side: 'L' });
    }
    return { P, len: total, holds, turns, signals, marks };
  }

  function pointAt(path, s, out_) {
    const P = path.P; let lo = 0, hi = P.length - 1;
    s = clamp(s, 0, path.len);
    while (hi - lo > 1) { const m = (lo + hi) >> 1; if (P[m].s <= s) lo = m; else hi = m; }
    const a = P[lo], b = P[hi], f = b.s > a.s ? (s - a.s) / (b.s - a.s) : 0, o = out_ || {};
    o.x = a.x + (b.x - a.x) * f; o.z = a.z + (b.z - a.z) * f;
    o.pulled = (a.pulled || 0) + ((b.pulled || 0) - (a.pulled || 0)) * f;
    o.yaw = Math.atan2(b.x - a.x, b.z - a.z); o.bus = f < 0.5 ? a.bus : b.bus; o.half = a.half; o.seg = lo;
    return o;
  }

  // ------------------------------------------------------------ drive the path once on the clock: speed limits, turns, red lights
  function simulate(path, t0, vmax, rolling) {   // rolling: a patrol lap, entered and left at speed
    const samples = [0]; let s = 0, v = rolling ? vmax : 0, t = 0, next = SAMPLE, h = 0, stopping = -1, going = -1, braking = [];
    const slow = path.turns;
    let k = 0;
    while (s < path.len - 0.3 && t < 7200) {
      let lim = rolling ? vmax : Math.min(vmax, Math.sqrt(2 * BRAKE * (path.len - s)) + 1);
      while (k < slow.length && slow[k].s1 < s) k++;
      for (let i = k; i < slow.length && slow[i].s0 < s + 520; i++) lim = Math.min(lim, Math.sqrt((slow[i].v || TURN_V) ** 2 + 2 * TURN_BRAKE * Math.max(0, slow[i].s0 - s)));
      while (h < path.holds.length && path.holds[h].s < s - 1.5) h++;
      const hold = path.holds[h];
      if (hold) {
        const d = hold.s - s;
        if (going !== h && d < v * v / (2 * BRAKE) + 40) {
          const stopDist = v * v / (2 * BRAKE), reach = Math.max(0, d + 9) / Math.max(v, 14);
          if (hold.open(t0 + t) && hold.open(t0 + t + reach)) { stopping = -1; if (stopDist + 3 >= d) going = h; }   // green now AND still green when it gets there
          else if (stopping === h || stopDist <= d + 3) stopping = h;
          else going = h;
          if (stopping === h) { const bd = BRAKE * SIM_DT; lim = Math.min(lim, Math.sqrt(bd * bd + 2 * BRAKE * Math.max(0, d)) - bd); }
        }
      }
      for (let i = h + 1; i < path.holds.length && path.holds[i].s < s + 520; i++) {   // lights further on that will be red: slow for them in good time
        const q = path.holds[i], d = q.s - s;
        if (!q.open(t0 + t + d / Math.max(v, 14))) { const bd = BRAKE * SIM_DT; lim = Math.min(lim, Math.sqrt(bd * bd + 2 * BRAKE * d) - bd); }
      }
      const nv = lim > v ? Math.min(lim, v + accelAt(v, vmax) * SIM_DT) : Math.max(lim, v - HARD_BRAKE * SIM_DT);
      if (nv < v - 0.2) { const b = braking[braking.length - 1]; if (b && t - b[1] < 0.35) b[1] = t; else braking.push([t, t]); }
      v = nv; s = Math.min(path.len, s + v * SIM_DT); t += SIM_DT;
      if (t >= next - 1e-6) { samples.push(s); next += SAMPLE; }
    }
    samples.push(path.len);
    return { path, samples: Float32Array.from(samples), dur: (samples.length - 1) * SAMPLE, braking };
  }
  // where a trip is, `t` seconds after it started
  function tripAt(trip, t, o = {}) {
    const S = trip.samples, f = clamp(t / SAMPLE, 0, S.length - 1), i = Math.min(S.length - 2, Math.floor(f));
    const s = S[i] + (S[i + 1] - S[i]) * (f - i);
    pointAt(trip.path, s, o);
    o.path = trip.path;
    o.s = s; o.v = t >= trip.dur || t < 0 ? 0 : (S[i + 1] - S[i]) / SAMPLE;
    o.brake = t >= 0 && t < trip.dur && (o.v < 0.6 || trip.braking.some(b => t >= b[0] && t <= b[1] + 0.2));
    o.sig = 0; for (const q of trip.path.signals) if (s >= q.s0 && s <= q.s1) { o.sig = q.side === 'L' ? 1 : 2; break; }
    o.done = t >= trip.dur;
    return o;
  }

  // ------------------------------------------------------------ patrol: a loop of random drives inside the home zone, at 40 km/h
  const loops = [];
  function patrolLoop(id) {
    if (loops[id]) return loops[id];
    const zone = homeZone(id), nodes = zoneNodes[zone], R = rng(0x7a1e + id * 7919);
    const pick = () => nodes[Math.floor(R() * nodes.length)];
    let arcs = [], len = 0;
    const start = pick();
    const first = out[start][Math.floor(R() * out[start].length)];
    arcs = [first]; len = arcLen(first);
    for (let tries = 0; tries < 40 && len < 4200; tries++) {
      const u = pick(), a = out[u][Math.floor(R() * out[u].length)];
      if (Math.hypot(nx[u] - nx[arcTo[arcs[arcs.length - 1]]], nz[u] - nz[arcTo[arcs[arcs.length - 1]]]) > 2600) continue;
      const r = a === arcs[arcs.length - 1] ? null : routeArcs(arcs[arcs.length - 1], a);
      if (!r) continue;
      for (const x of [...r, a]) { arcs.push(x); len += arcLen(x); }
    }
    const back = routeArcs(arcs[arcs.length - 1], first) || [];
    arcs.push(...back);
    // the loop starts and ends half way along the first road
    const half = arcLen(first) / 2;
    const legs = arcs.map(a => ({ u: arcFrom[a], v: arcTo[a] }));
    legs[0] = { ...legs[0], s0: half };
    if (arcs.length > 1 && arcs[arcs.length - 1] === first) legs.pop();
    legs.push({ u: arcFrom[first], v: arcTo[first], s1: half });
    return (loops[id] = { legs, path: buildPath(legs), arc: first, along: half });
  }
  // A lap is driven on the clock. The next lap starts where the lights are when this one ends; after a few laps the pattern
  // repeats exactly, so any moment (even years later) is found at once, on every player's device, and the taxi never parks.
  const patrolCache = new Map(), lapCache = new Map();
  function lap(id, phase) {
    const key = id + ':' + phase;
    let t = lapCache.get(key);
    if (!t) { t = simulate(patrolLoop(id).path, phase, V_PATROL, true); lapCache.set(key, t); if (lapCache.size > 700) lapCache.delete(lapCache.keys().next().value); }
    return t;
  }
  function patrolPlan(id, offset) {
    const phase0 = (Math.round((((offset % 80) + 80) % 80) * 4) % 320) / 4, key = id + ':' + phase0;
    let p = patrolCache.get(key);
    if (p) return p;
    const phases = [], laps = [], seen = new Map(); let ph = phase0;
    while (!seen.has(ph) && laps.length < 24) { seen.set(ph, laps.length); const t = lap(id, ph); phases.push(ph); laps.push(t); ph = (ph + t.dur) % 80; }
    const loopFrom = seen.get(ph) ?? 0;
    const sum = (a, b) => laps.slice(a, b).reduce((n, t) => n + t.dur, 0);
    p = { phases, laps, loopFrom, lead: sum(0, loopFrom), cycle: sum(loopFrom, laps.length) };
    patrolCache.set(key, p);
    if (patrolCache.size > 300) patrolCache.delete(patrolCache.keys().next().value);
    return p;
  }
  function patrolAt(id, offset, now, o = {}) {
    const p = patrolPlan(id, offset);
    let t = Math.max(0, now - offset), i = 0, end = p.laps.length;
    if (t >= p.lead) { t = (t - p.lead) % p.cycle; i = p.loopFrom; }
    while (i < end - 1 && t >= p.laps[i].dur) { t -= p.laps[i].dur; i++; }
    tripAt(p.laps[i], t, o);
    o.done = false;
    return o;
  }

  // ------------------------------------------------------------ where a taxi is on the road graph (needed to re-route it)
  function legAt(path, s) {
    const M = path.marks; let i = 0;
    while (i < M.length - 1 && s > M[i].s1) i++;   // inside a corner counts as the road ahead
    const m = M[i], f = m.s1 > m.s0 ? clamp((s - m.s0) / (m.s1 - m.s0), 0, 1) : 0;
    return { arc: arcBetween(m.u, m.v), along: clamp(m.q0 + (m.q1 - m.q0) * f, 0, m.len) };
  }
  // start exactly where the taxi is now (it may be half way round a corner), so it never jumps
  function leadIn(path, p) {
    const q = path.P[0], d = Math.hypot(q.x - p.x, q.z - p.z);
    if (d < 1 || d > 150) return;
    const n = path.P[1] || q, len_ = Math.hypot(n.x - q.x, n.z - q.z) || 1;
    if (((q.x - p.x) * (n.x - q.x) + (q.z - p.z) * (n.z - q.z)) / len_ < 0.8 * d) return;   // never a piece that goes backwards or sideways
    for (const a of path.P) a.s += d;
    path.P.unshift({ x: p.x, z: p.z, s: 0, bus: q.bus, half: q.half, pulled: q.pulled });
    for (const h of path.holds) h.s += d;
    for (const t of path.turns) { t.s0 += d; t.s1 += d; }
    for (const g_ of path.signals) { g_.s0 += d; g_.s1 += d; }
    for (const m of path.marks) { m.s0 += d; m.s1 += d; }
    path.len += d;
  }
  // trip from one road position to another. opt: { start, vmax, pullIn, pullOut }
  function planTrip(from, to, opt) {
    const a = from.arc, b = to.arc, lenA = arcLen(a);
    let legs;
    if (a === b && to.along > from.along + 60) legs = [{ u: arcFrom[a], v: arcTo[a], s0: from.along, s1: to.along }];
    else {
      let mid = routeArcs(a, b, opt.avoid);
      if (a === b) { mid = null; for (const n of out[arcTo[a]]) { if (arcTo[n] === arcFrom[a]) continue; if (opt.avoid?.has(n)) continue; const r = routeArcs(n, b, opt.avoid); if (r) { mid = [n, ...r]; break; } } if (!mid) for (const n of out[arcTo[a]]) { if (!Number.isFinite(turnCost(a, n)) || opt.avoid?.has(n)) continue; const r = routeArcs(n, b, opt.avoid); if (r) { mid = [n, ...r]; break; } } }
      if (!mid) return null;
      legs = [{ u: arcFrom[a], v: arcTo[a], s0: Math.min(from.along, lenA - 1) }, ...mid.map(x => ({ u: arcFrom[x], v: arcTo[x] })), { u: arcFrom[b], v: arcTo[b], s1: to.along }];
    }
    const path = buildPath(legs, opt);
    if (opt.fromPoint) leadIn(path, opt.fromPoint);
    const trip = simulate(path, opt.start, opt.vmax);
    trip.legs = legs; trip.start = opt.start;
    return trip;
  }
  // road position of a taxi on patrol / on a trip
  function patrolPosition(id, offset, now) {
    const o = patrolAt(id, offset, now);
    return { ...legAt(patrolLoop(id).path, o.s), x: o.x, z: o.z };
  }
  function tripPosition(trip, t) {
    const o = tripAt(trip, t);
    return { ...legAt(trip.path, o.s), x: o.x, z: o.z };
  }
  const homeSpot = id => { const l = patrolLoop(id); return { arc: l.arc, along: l.along }; };

  // nearest free taxis by ROAD distance to a pickup: ids = the free ones, positionOf(id) = road position now
  function nearest(pick, ids, positionOf) {
    const goal = arcFrom[pick.arc], d = distancesFrom(goal), list = [];
    for (const id of ids) {
      const p = positionOf(id);
      let dist = arcLen(p.arc) - p.along + d[arcTo[p.arc]] + pick.along;
      if (p.arc === pick.arc && pick.along > p.along + 60) dist = pick.along - p.along;
      if (Number.isFinite(dist)) list.push({ id, dist });
    }
    return list.sort((a, b) => a.dist - b.dist || a.id - b.id);
  }

  return { zoneOf, zoneNodes, homeZone, snap, routeArcs, buildPath, simulate, tripAt, planTrip, patrolLoop, patrolPlan, patrolAt, patrolPosition, tripPosition, homeSpot, nearest, pointAt, legAt, arcBetween, comp, main };
}

// The traffic lights a taxi obeys, built from the same rules the game draws them with.
// o = { nx, nz, S, armOpen, tlStates, D (expansion-data), ringJunctions() }
export function makeTaxiLights(o) {
  const { nx, nz, S, D } = o, cache = new Map(), cells = new Map();
  let ring = null;
  const cellJunctions = (cx, cz) => { const k = cx + ',' + cz; let v = cells.get(k); if (!v) cells.set(k, v = D.network(cx, cz).junctions.filter(j => j.arms.length >= 3)); return v; };
  const armFor = (arms, h) => { let best = null, bd = -2; for (const a of arms) { const d = -(a.dx * h[0] + a.dz * h[1]); if (d > bd) { bd = d; best = a; } } return best; };
  const bulb = turn => turn === 'R' ? 2 : turn === 'S' ? 0 : 1;
  function newCity(x, z) {
    let j = null;
    if (Math.abs(Math.max(Math.abs(x), Math.abs(z)) - 5350) < 30) {
      ring = ring || o.ringJunctions();
      j = ring.find(q => Math.abs(q.x - x) < 24 && Math.abs(q.z - z) < 24);
    }
    if (!j) {
      const CS = 300;
      for (let cx = Math.floor((x - 20) / CS); !j && cx <= Math.floor((x + 20) / CS); cx++)
        for (let cz = Math.floor((z - 20) / CS); !j && cz <= Math.floor((z + 20) / CS); cz++) j = cellJunctions(cx, cz).find(q => Math.abs(q.x - x) < 20 && Math.abs(q.z - z) < 20);
    }
    if (!j || j.arms.length < 3) return null;
    const off = D.sigOffset(j.x, j.z);
    const fn = (h, turn, t) => { const a = armFor(j.arms, h); if (D.unsignalled?.(j, a)) return true; return D.sigPhase(t + off)[D.sigGroup(j.arms, a)][bulb(turn)] === 2; };
    fn.lineAt = h => { const a = armFor(j.arms, h); return ((a.seg && a.seg[a.end === 'A' ? 'trimA' : 'trimB'].clear) || 24) + 11.6; };
    return fn;
  }
  function oldCity(x, z) {
    const i = Math.round(x / S), j = Math.round(z / S);
    if (Math.abs(x - i * S) > 2 || Math.abs(z - j * S) > 2) return null;
    const aN = o.armOpen('x', i, j, -1), aS = o.armOpen('x', i, j, 1), aW = o.armOpen('z', j, i, -1), aE = o.armOpen('z', j, i, 1);
    const n = !!aN + !!aS + !!aW + !!aE;
    if (n < 3) return null;
    const tH = n === 3 && (!aN || !aS), tV = n === 3 && (!aW || !aE), type = n === 4 ? 0 : 1;
    const fn = (h, turn, t) => {
      const alongX = Math.abs(h[0]) > 0.5;
      const grp = type === 0 ? (alongX ? 1 : 0) : ((tH && !alongX) || (tV && alongX) ? 1 : 0);
      return o.tlStates(t)[type][grp * 3 + bulb(turn)] === 2;
    };
    // zebra and stop line lie beyond the edge of the road being crossed
    fn.lineAt = h => (Math.abs(h[0]) > 0.5 ? o.halfAt(i * S, j * S + 50) : o.halfAt(i * S + 50, j * S)) + 14;
    if (o.tramRed) fn.tram = () => o.tramRed(i * S, j * S);
    return fn;
  }
  return u => {
    let v = cache.get(u);
    if (v === undefined) cache.set(u, v = Math.max(Math.abs(nx[u]), Math.abs(nz[u])) <= 5255 ? oldCity(nx[u], nz[u]) : newCity(nx[u], nz[u]));
    return v;
  };
}
