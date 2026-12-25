// THIS IS LAGOS - journey planner for the BRT bus network (pure maths: no 3D, no network, no game state).
//
// It plans a door-to-door trip on the REAL timetable: every bus of every line is where the shared Lagos clock says it is, so
//   * "bus 21 arrives at 3:04:10 PM" is the true Lagos time, and
//   * the plan is  walk -> stop -> BUS a -> stop (change) -> BUS b -> stop -> walk,  with the time each bus reaches each stop.
// If you miss a bus the game simply asks for a new plan from where you stand now (replanning is cheap).
//
// A "line" (built by buses.js: transitLines()) is
//   { id, name, color, fleet, H, phase, T, stops: [{ x, z, arr }], ... }
// A bus of the line reaches stop i at lap-second arr[i]; bus m is `m * H` seconds behind bus 0, and a lap is T = fleet * H seconds, so
//   bus m is at stop i at absolute time  phase + m*H + arr[i] + n*T   (n = 0, 1, 2 ...)
// i.e. a bus of this line reaches every stop of the line every H seconds (each line has its own H), and which bus it is follows from the time alone.

export const WALK_SPEED = 2.3;          // world units per second: the normal walking pace in the game (the same number navigation uses)
export const BOARD_MARGIN = 6;          // be at the stop this many seconds before the bus (doors are open only ~5 s)
export const BOARD_PENALTY = 75;        // each extra bus "costs" this many seconds when comparing plans, so fewer changes win unless much slower
export const MAX_WALK = 1500;           // longest walk at either end (world units, about 11 min)
export const WAIT_WEIGHT_FIRST = 60;    // the FIRST bus of a trip is the one that reaches a stop soonest: every second of waiting for it costs this many seconds of riding
export const WAIT_WEIGHT_CHANGE = 12;   // the same for the bus you change to: the nearest arriving connection wins unless another is much faster
export const MAXB = 4;                  // most buses in one trip
export const MAX_TRANSFER_SEC = 30;      // a walk between two stops is never longer than this: the planner connects buses instead
export const TRANSFER_WALK = Math.round(MAX_TRANSFER_SEC * WALK_SPEED);   // longest walk between two stops to change bus (world units, 69)

const mod = (a, n) => ((a % n) + n) % n;
const manhattan = (ax, az, bx, bz) => Math.abs(ax - bx) + Math.abs(az - bz);

/** first time >= t at which some bus of the line reaches stop i, and which bus it is (0 .. fleet-1) */
export function nextArrival(line, i, t) {
  const base = line.phase + line.stops[i].arr, k = Math.ceil((t - base) / line.H - 1e-9), time = base + k * line.H;
  return { time, m: mod(k, line.fleet) };                        // bus m: (time - phase - arr) = m*H (mod T)
}
/** seconds a bus needs from stop i to stop j of its lap (going forward, wrapping round the loop) */
export function rideSeconds(line, i, j) { return mod(line.stops[j].arr - line.stops[i].arr, line.T); }
/** how many stops lie between i and j going forward */
export function stopsBetween(line, i, j) { return mod(j - i, line.stops.length); }

/** index the stops for fast "which stops are near here" questions */
export function makeNetwork(lines) {
  const CELL = 520, grid = new Map(), nodes = [];
  lines.forEach((line, li) => line.stops.forEach((st, i) => {
    const id = nodes.length; nodes.push({ li, i, x: st.x, z: st.z });
    const key = Math.floor(st.x / CELL) + ',' + Math.floor(st.z / CELL);
    let a = grid.get(key); if (!a) grid.set(key, a = []); a.push(id);
  }));
  const index = new Map(); nodes.forEach((n, id) => index.set(n.li + ':' + n.i, id));
  const near = (x, z, r) => {                                       // node ids within Manhattan distance r of (x, z)
    const out = [], c0 = Math.floor((x - r) / CELL), c1 = Math.floor((x + r) / CELL), d0 = Math.floor((z - r) / CELL), d1 = Math.floor((z + r) / CELL);
    for (let cx = c0; cx <= c1; cx++) for (let cz = d0; cz <= d1; cz++) { const a = grid.get(cx + ',' + cz); if (a) for (const id of a) if (manhattan(x, z, nodes[id].x, nodes[id].z) <= r) out.push(id); }
    return out;
  };
  return { lines, nodes, index, near, nearCache: new Map() };
}

class Heap {
  constructor() { this.a = []; }
  get size() { return this.a.length; }
  push(k, v) { const a = this.a; let i = a.length; a.push([k, v]); while (i > 0) { const p = (i - 1) >> 1; if (a[p][0] <= a[i][0]) break; [a[p], a[i]] = [a[i], a[p]]; i = p; } }
  pop() { const a = this.a, top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let m = i; const l = 2 * i + 1, r = l + 1; if (l < a.length && a[l][0] < a[m][0]) m = l; if (r < a.length && a[r][0] < a[m][0]) m = r; if (m === i) break; [a[m], a[i]] = [a[i], a[m]]; i = m; } } return top; }
}

/**
 * Plan a trip.  opts: { from: {x,z}, to: {x,z}, ref?: {x,z} (where the closest shelter is measured from, e.g. a building's entrance door), t0 (seconds, Lagos clock), onboard?: { li, i (last stop passed), m } }
 * Returns { t0, tEnd, walkOnlySec, legs, transfers } or null when no bus trip exists. Leg times use straight "grid" walking distances;
 * the game then calls retime() with the exact walking lengths.
 *   walk leg: { kind:'walk', ax, az, bx, bz, len, t0, t1 }
 *   bus leg:  { kind:'bus', li, i, j, m, t0 (bus reaches the boarding stop), t1 (bus reaches the stop where you get off), nStops, onboard? }
 */
export function plan(net, opts) {
  // RULE: the trip always ends at the bus shelter CLOSEST to the destination (measured from opts.ref - for a building that is its entrance door -
  // or from the destination itself). All lines and both directions that stop at that very shelter count. Only if no bus trip can reach that
  // shelter at all does the planner fall back to the next closest shelter, so there is still a plan to follow.
  const ref = opts.ref || opts.to, groups = shelterGroups(net, ref.x, ref.z, 8);
  for (const g of groups) { const r = planCore(net, opts, new Set(g)); if (r) return r; }
  return null;
}
/** shelters sorted by straight-line distance to (x, z): each group holds the stop nodes (every line / direction) that share one shelter position */
export function shelterGroups(net, x, z, maxGroups = 8) {
  const nodes = net.nodes, order = nodes.map((n, id) => [Math.hypot(n.x - x, n.z - z), id]).sort((a, b) => a[0] - b[0]);
  const groups = [];
  for (const [, id] of order) {
    const n = nodes[id]; let g = groups.find(a => Math.hypot(nodes[a[0]].x - n.x, nodes[a[0]].z - n.z) < 1.5);
    if (g) g.push(id); else { if (groups.length >= maxGroups) break; groups.push([id]); }
  }
  return groups;
}
function planCore(net, opts, targets) {
  const { lines, nodes } = net, { from, to } = opts, t0 = opts.t0;
  const walkLen = opts.walkLen || manhattan;
  // Search states are (stop, buses boarded so far, 0..MAXB): within one layer cost is plain time (so waiting for a bus is handled exactly), and a
  // boarding moves to the next layer and adds BOARD_PENALTY. That keeps "fewer changes" preferences without ever dropping a faster-arriving label.
  const L = MAXB + 1, N = nodes.length * L, cost = new Float64Array(N).fill(Infinity), time = new Float64Array(N).fill(Infinity), how = new Array(N).fill(null), done = new Uint8Array(N), heap = new Heap();
  const walkOnlySec = walkLen(from.x, from.z, to.x, to.z) / WALK_SPEED;
  const relax = (st, c, t, h) => { if (c < cost[st]) { cost[st] = c; time[st] = t; how[st] = h; heap.push(c, st); } };

  let best = null;                                                  // cheapest finished trip so far: { h (the last ride), from (state it boarded at, or null), total, cost, len, to (stop node) }
  const finish = (to_, c, ta, h, fromSt) => {                       // a bus brings us to stop node to_ at time ta (cost c): walking on from there ends the trip
    if (!targets.has(to_)) return;                                   // only the shelter closest to the destination may end the trip
    const nd = nodes[to_];
    const w = walkLen(nd.x, nd.z, to.x, to.z), tc = c + w / WALK_SPEED;
    if (!best || tc < best.cost) best = { h, from: fromSt, total: ta + w / WALK_SPEED, cost: tc, len: w, to: to_ };
  };
  if (opts.onboard) {                                               // already on a bus: every later stop of that bus is reachable at its real arrival time
    const { li, i, m } = opts.onboard, line = lines[li], n = line.stops.length;
    for (let k = 1; k < n; k++) {
      const j = (i + k) % n, id = net.index.get(li + ':' + j), ta = nextArrivalOfBus(line, j, m, t0), h = { type: 'onboard', li, i, j, m, t0, t1: ta };
      relax(id * L, ta - t0, ta, h); finish(id, ta - t0, ta, h, null);
    }
  } else {
    for (const id of net.near(from.x, from.z, MAX_WALK)) {
      const nd = nodes[id], w = walkLen(from.x, from.z, nd.x, nd.z), t = t0 + w / WALK_SPEED;
      relax(id * L, t - t0, t, { type: 'start', len: w, t0, t1: t });
    }
  }
  while (heap.size) {
    const [c, st] = heap.pop(); if (done[st] || c > cost[st]) continue; done[st] = 1;
    if (best && c >= best.cost) break;
    const id = Math.floor(st / L), layer = st - id * L, nd = nodes[id], line = lines[nd.li], tu = time[st], n = line.stops.length;
    // change to another line by walking to a nearby shelter
    let nb = net.nearCache.get(id); if (!nb) { nb = net.near(nd.x, nd.z, TRANSFER_WALK).filter(o => nodes[o].li !== nd.li); net.nearCache.set(id, nb); }
    for (const o of nb) {
      const on = nodes[o], w = walkLen(nd.x, nd.z, on.x, on.z), t = tu + w / WALK_SPEED;
      if (w / WALK_SPEED > MAX_TRANSFER_SEC) continue;                 // never walk more than 30 s between buses: take another bus instead
      relax(o * L + layer, c + w / WALK_SPEED, t, { type: 'walk', prev: st, len: w, t0: tu, t1: t });
    }
    if (layer >= MAXB || how[st].type === 'onboard') continue;      // (already on that bus, or the limit of buses for one trip)
    // board a bus of this line here and ride to any later stop
    const arrive = nextArrival(line, nd.i, tu + BOARD_MARGIN);
    for (let k = 1; k < n; k++) {
      const j = (nd.i + k) % n, ta = arrive.time + rideSeconds(line, nd.i, j), o = net.index.get(nd.li + ':' + j);
      // cost of this ride = how long until the bus is there (heavily weighted: the NEAREST ARRIVING bus is always preferred, also after missing one) + the ride + a penalty per bus
      const h = { type: 'ride', prev: st, li: nd.li, i: nd.i, j, m: arrive.m, t0: arrive.time, t1: ta };
      const cc = (layer === 0 ? (arrive.time - t0) * WAIT_WEIGHT_FIRST : c + (arrive.time - tu) * WAIT_WEIGHT_CHANGE) + (ta - arrive.time) + BOARD_PENALTY;
      relax(o * L + layer + 1, cc, ta, h); finish(o, cc, ta, h, st);
    }
  }
  if (!best) return null;
  // build the legs: the walk(s) and bus(es) that lead to the boarding stop, the last bus, then the walk to the destination
  const rideLeg = (h, onboard) => ({ kind: 'bus', li: h.li, i: h.i, j: h.j, m: h.m, t0: h.t0, t1: h.t1, nStops: stopsBetween(lines[h.li], h.i, h.j), ...(onboard ? { onboard: true } : {}) });
  const rev = [rideLeg(best.h, best.h.type === 'onboard')];
  let st = best.from;
  while (st !== null && st !== undefined) {
    const h = how[st], id = Math.floor(st / L);
    if (h.type === 'start') { rev.push({ kind: 'walk', ax: from.x, az: from.z, bx: nodes[id].x, bz: nodes[id].z, len: h.len, t0: h.t0, t1: h.t1 }); st = null; }
    else if (h.type === 'walk') { const pid = Math.floor(h.prev / L); rev.push({ kind: 'walk', ax: nodes[pid].x, az: nodes[pid].z, bx: nodes[id].x, bz: nodes[id].z, len: h.len, t0: h.t0, t1: h.t1 }); st = h.prev; }
    else if (h.type === 'ride') { rev.push(rideLeg(h)); st = h.prev; }
    else { rev.push(rideLeg(h, true)); st = null; }
  }
  rev.reverse();
  const last = nodes[best.to], legs = rev.concat([{ kind: 'walk', ax: last.x, az: last.z, bx: to.x, bz: to.z, len: best.len, t0: best.total - best.len / WALK_SPEED, t1: best.total }]);
  return finishPlan(lines, { t0, tEnd: best.total, walkOnlySec, legs });
}
// the bus that is `m` laps-of-headway behind: when does bus m (of this line) next reach stop j at or after t?
function nextArrivalOfBus(line, j, m, t) {
  const base = line.phase + m * line.H + line.stops[j].arr, k = Math.ceil((t - base) / line.T - 1e-9);
  return base + k * line.T;
}

// merge zero-length walks (changing between two shelters at the same stop), count the changes
function finishPlan(lines, p) {
  const legs = p.legs.filter(l => !(l.kind === 'walk' && l.len < 3));
  let buses = 0; for (const l of legs) if (l.kind === 'bus') buses++;
  return { ...p, legs, transfers: Math.max(0, buses - 1), walkFaster: p.walkOnlySec < p.tEnd - p.t0 };   // walkFaster: just walking would be quicker than this bus trip
}

/**
 * Re-time a plan with other (exact) walking lengths. walkLenOf(leg) returns the walking length of a walk leg (world units).
 * Each bus leg keeps its line and stops; the bus is re-chosen as the first one you can still catch (BOARD_MARGIN s before it arrives).
 * Returns the new plan; `missed: true` marks a plan whose bus would already be gone and had to be moved to the next one.
 */
export function retime(net, p, walkLenOf, tStart = p.t0) {
  const lines = net.lines; let t = tStart; const legs = []; let shifted = 0;
  for (const l of p.legs) {
    if (l.kind === 'walk') {
      const len = walkLenOf ? walkLenOf(l) : l.len, t1 = t + len / WALK_SPEED;
      legs.push({ ...l, len, t0: t, t1 }); t = t1;
    } else if (l.onboard) {
      legs.push({ ...l }); t = l.t1;
    } else {
      const line = lines[l.li], a = nextArrival(line, l.i, t + BOARD_MARGIN), t1 = a.time + rideSeconds(line, l.i, l.j);
      if (Math.abs(a.time - l.t0) > 1) shifted++;
      legs.push({ ...l, m: a.m, t0: a.time, t1 }); t = t1;
    }
  }
  return { ...p, legs, tEnd: t, shifted };
}

/** Live re-time of a running plan: same bus lines, real bus positions. live(lineId, m, stop) -> { time, late } or null (on timetable) */
export function liveRetime(net, p, o) {
  const { cur, now, walkLeft, riding, live } = o, legs = p.legs.slice(); let t = now, missed = null;
  for (let k = cur; k < legs.length; k++) {
    const l = legs[k];
    if (l.kind === 'walk') { const t1 = t + (k === cur ? walkLeft : l.len) / WALK_SPEED; legs[k] = { ...l, t0: t, t1 }; t = t1; continue; }
    const line = net.lines[l.li], onboard = l.onboard || (riding && k === cur);
    const at = (m, i, from) => { const v = live && live(line.id, m, i); return v && v.time >= from ? v : { time: nextArrivalOfBus(line, i, m, from), late: 0 }; };
    if (onboard) { const a = at(l.m, l.j, now - 2); legs[k] = { ...l, t1: a.time, late: a.late }; t = a.time; continue; }
    const ready = k === cur ? now - 4 : t;
    let best = null, m = l.m;
    for (let n = 0; n < line.fleet; n++) { const a = at(n, l.i, ready); if (!best || a.time < best.time) { best = a; m = n; } }
    const b = at(m, l.j, best.time + 1);
    if (m !== l.m && l.t0 < ready && !missed) missed = { id: line.id };
    legs[k] = { ...l, m, t0: best.time, t1: b.time, late: best.late }; t = b.time;
  }
  return { plan: { ...p, legs, tEnd: t }, missed };
}

/** the plan's headline numbers for the UI */
export function summary(p) {
  const buses = p.legs.filter(l => l.kind === 'bus');
  let walk = 0; for (const l of p.legs) if (l.kind === 'walk') walk += l.len;
  return { buses: buses.length, transfers: p.transfers, walkLen: walk, duration: p.tEnd - p.t0, departBus: buses.length ? buses[0].t0 : null };
}
