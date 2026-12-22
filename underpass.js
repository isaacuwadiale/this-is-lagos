// UNDERPASSES. Where a flyover cannot be raised enough for a bus, the road beneath it runs down into an open cut and back up again.
// Depth is worked out ON THE ROAD NETWORK, so it follows the roads: a junction near an underpass sinks with it and every road that joins it
// slopes down to meet it (no steps, no road cut off). Nothing is moved or removed; flyovers, bridges and bus routes stay as they are.
import * as D from './expansion-data.js';

export const UP = { SLOPE: 0.13, CLEAR: 15, STEP: 6, BANK: 3 };   // bus is 13.8 high; a slope of 0.13 is easy for every vehicle
const NEED = 2.8 + UP.CLEAR, CELL = 60;   // 2.8 = thickness of a deck
export const half = info => info.hw + info.walk * 0.5 + 3;   // half width of the sunk corridor (carriageway and shoulder)

const nodes = new Map(), cells = new Map();
let segments = [];
const nk = (x, z) => Math.round(x * 2) + ':' + Math.round(z * 2);
function node(x, z) { const k = nk(x, z); let n = nodes.get(k); if (!n) nodes.set(k, n = { x, z, links: [], want: 0, cap: Infinity, depth: 0 }); return n; }
const deckY = (x, z, line) => { let y = 0; for (const d of D.decksAt(x, z) || []) if (d.sp.line === line) y = Math.max(y, d.y); return y; };

function heap(better) {
  const a = [];
  return {
    get size() { return a.length; },
    push(v) { let i = a.push(v) - 1; while (i) { const p = (i - 1) >> 1; if (!better(a[i][0], a[p][0])) break; [a[i], a[p]] = [a[p], a[i]]; i = p; } },
    pop() { const top = a[0], last = a.pop(); if (a.length) { a[0] = last; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= a.length) break; if (c + 1 < a.length && better(a[c + 1][0], a[c][0])) c++; if (!better(a[c][0], a[i][0])) break; [a[i], a[c]] = [a[c], a[i]]; i = c; } } return top; }
  };
}

export const STATS = { sources: 0, sunk: 0, maxDepth: 0, short: 0 };
let built = false;
export function buildUnderpasses() {
  if (built) return; built = true;
  // 1. the road graph around every flyover
  const edges = new Map();
  for (const sp of D.SPANS) {
    if (sp.kind !== 'flyover') continue;
    const x0 = Math.min(sp.px, sp.px + sp.dx * sp.len) - 500, x1 = Math.max(sp.px, sp.px + sp.dx * sp.len) + 500;
    const z0 = Math.min(sp.pz, sp.pz + sp.dz * sp.len) - 500, z1 = Math.max(sp.pz, sp.pz + sp.dz * sp.len) + 500;
    for (const e of D.edgesInBox(x0, z0, x1, z1)) if (e.pieces.length && D.isPresent(e)) edges.set(e.key, e);
  }
  const list = [...edges.values()], xs = list.filter(e => e.t === 'X'), cross = new Map();
  for (const x of xs) for (const e of list) {   // where ordinary roads meet the north-south highways
    if (e.t === 'X' || Math.max(e.ax, e.bx) < x.ax - 2 || Math.min(e.ax, e.bx) > x.ax + 2) continue;
    const r = D.segInt(x.ax, x.az, x.bx, x.bz, e.ax, e.az, e.bx, e.bz); if (!r || r[0] < -1e-6 || r[0] > 1 + 1e-6 || r[1] < -1e-6 || r[1] > 1 + 1e-6) continue;
    if (D.underFlyover(x.i, x.az + (x.bz - x.az) * r[0])) continue;   // no junction there: one road is up on the deck
    for (const [edge, t] of [[x, r[0]], [e, r[1]]]) { let l = cross.get(edge.key); if (!l) cross.set(edge.key, l = []); l.push({ t, x: x.ax, z: x.az + (x.bz - x.az) * r[0] }); }
  }
  for (const e of list) for (const p of e.pieces) {
    const stops = [{ t: p.t0 }, { t: p.t1 }, ...(cross.get(e.key) || []).filter(c => c.t > p.t0 && c.t < p.t1)].sort((a, b) => a.t - b.t);
    for (const s of stops) if (s.x === undefined) { s.x = e.ax + (e.bx - e.ax) * s.t; s.z = e.az + (e.bz - e.az) * s.t; }
    for (let i = 1; i < stops.length; i++) {
      const A = stops[i - 1], B = stops[i], len = Math.hypot(B.x - A.x, B.z - A.z), n = Math.max(1, Math.ceil(len / UP.STEP));
      let prev = null;
      for (let q = 0; q <= n; q++) {
        const x = A.x + (B.x - A.x) * q / n, z = A.z + (B.z - A.z) * q / n;
        if (deckY(x, z, e.line) > 0.05) {   // this road is up on its own deck here: the deck does not sink, and the road must be level where the deck starts
          if (prev) prev.cap = 0; prev = null; continue;
        }
        const m = node(x, z);
        if ([-32, -24, -16, -8, 8, 16, 24, 32].some(o => deckY(x + e.dx * o, z + e.dz * o, e.line) > 0)) m.cap = 0;   // next to the foot of this road's own deck: stay level
        if (!prev && q > 0) m.cap = 0;
        if (prev && prev !== m) { const l = Math.hypot(m.x - prev.x, m.z - prev.z); prev.links.push([m, l, e]); m.links.push([prev, l, e]); }
        prev = m;
      }
    }
  }
  // roads that run into each other without a shared point (slant junctions, roads side by side) are tied together too, so no step can form
  const grid = new Map(), G = 32;
  for (const n of nodes.values()) {
    if (!n.links.length) continue;
    n.hw = Math.max(...n.links.map(l => half(l[2].info))); n.e = n.links[0][2];
    const i = Math.floor(n.x / G), j = Math.floor(n.z / G);
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const m of grid.get((i + a) + ',' + (j + b)) || []) {
      if (m.e.line === n.e.line) continue;   // one road is already joined along its length
      const l = Math.hypot(m.x - n.x, m.z - n.z); if (l > Math.max(m.hw, n.hw) + 4) continue;
      n.links.push([m, l, m.e]); m.links.push([n, l, n.e]); (n.tie || (n.tie = new Set())).add(m); (m.tie || (m.tie = new Set())).add(n);
    }
    const k = i + ',' + j; let c = grid.get(k); if (!c) grid.set(k, c = []); c.push(n);
  }
  // 2. what must stay at ground level: rivers, the tram rails, the original city
  for (const n of nodes.values()) {
    const q = D.riverQuery(n.x, n.z);
    if ((q && q.sd < 24) || D.tramDist(n.x, n.z) < 30 || (Math.abs(n.x) < D.OLD_HALF + 60 && Math.abs(n.z) < D.OLD_HALF + 60)) n.cap = 0;
  }
  // 3. how deep each road must be under a deck so that a bus fits
  for (const n of nodes.values()) {
    let done = null;
    for (const [m, , e] of n.links) {
      if ((m.e !== n.e && m.e === e) || e === done) continue;   // a tie to a neighbouring road, or this road again
      done = e;
      for (const k of [-1, 0, 1]) {
        const x = n.x - e.dz * k * e.info.hw, z = n.z + e.dx * k * e.info.hw;
        for (const d of D.decksAt(x, z) || []) if (d.sp.kind === 'flyover' && d.sp.line !== e.line && d.y > 0.4) n.want = Math.max(n.want, NEED - d.y);
      }
    }
    if (n.want > 0) STATS.sources++;
  }
  // 4. spread: depth allowed by the level places (min heap), then depth wanted by the underpasses (max heap)
  const lo = heap((a, b) => a < b);
  for (const n of nodes.values()) if (n.cap === 0) lo.push([0, n]);
  while (lo.size) { const [c, n] = lo.pop(); if (c > n.cap) continue; for (const [m, l] of n.links) { const v = c + UP.SLOPE * l; if (v < m.cap && v < 40) { m.cap = v; lo.push([v, m]); } } }
  const hi = heap((a, b) => a > b), reach = new Map();
  for (const n of nodes.values()) if (n.want > 0) { reach.set(n, n.want); hi.push([n.want, n]); }
  while (hi.size) { const [v, n] = hi.pop(); if (v < reach.get(n)) continue; for (const [m, l] of n.links) { const w = v - UP.SLOPE * l; if (w > 0 && w > (reach.get(m) || 0)) { reach.set(m, w); hi.push([w, m]); } } }
  for (const [n, v] of reach) { n.depth = Math.min(v, n.cap); if (n.want > 0 && n.depth < n.want - 1) STATS.short++; }
  // 5. the sunk stretches, bucketed for quick look-up
  // sunk stretches first; level ones are only kept where they lie beside a sunk one (that is what eases the depth to zero next to them)
  const level = [];
  const bucket = (s, create) => {
    const r = s.hw + UP.BANK + 2;
    for (let i = Math.floor((Math.min(s.ax, s.bx) - r) / CELL); i <= Math.floor((Math.max(s.ax, s.bx) + r) / CELL); i++) for (let j = Math.floor((Math.min(s.az, s.bz) - r) / CELL); j <= Math.floor((Math.max(s.az, s.bz) + r) / CELL); j++) {
      const k = i * 4096 + j; let c = cells.get(k); if (!c) { if (!create) continue; cells.set(k, c = []); } c.push(s);
    }
  };
  let id = 0; for (const n of nodes.values()) n.id = id++;
  for (const a of nodes.values()) for (const [b, l, e] of a.links) {
    if (b.id <= a.id || a.tie?.has(b)) continue;
    const s = { ax: a.x, az: a.z, bx: b.x, bz: b.z, da: a.depth, db: b.depth, len: l, hw: half(e.info) };
    if (s.da < 0.05 && s.db < 0.05) { level.push(s); continue; }
    segments.push(s); STATS.sunk += l; STATS.maxDepth = Math.max(STATS.maxDepth, s.da, s.db); bucket(s, true);
  }
  for (const s of level) bucket(s, false);
  nodes.clear();
}
// depth of the ground below y = 0 at (x, z); wider = extra width (terrain is cut a little wider than the road)
export function depthAt(x, z, wider = 0) {
  const c = cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)); if (!c) return 0;
  // an average weighted by closeness, so the floor stays smooth where two road corridors overlap
  let sum = 0, w = 0;
  for (const s of c) {
    const dx = s.bx - s.ax, dz = s.bz - s.az, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(x - s.ax - dx * t, z - s.az - dz * t), R = s.hw + wider + 2;
    if (d >= R) continue;
    const k = (1 - d / R) ** 2 + 1e-6; sum += (s.da + (s.db - s.da) * t) * k; w += k;
  }
  return w ? sum / w : 0;
}
export const segmentsInChunk = (cx, cz) => segments.filter(s => Math.floor((s.ax + s.bx) / 2 / D.CS) === cx && Math.floor((s.az + s.bz) / 2 / D.CS) === cz);
export const chunkSunk = (cx, cz) => segments.some(s => Math.max(s.ax, s.bx) > cx * D.CS - 40 && Math.min(s.ax, s.bx) < (cx + 1) * D.CS + 40 && Math.max(s.az, s.bz) > cz * D.CS - 40 && Math.min(s.az, s.bz) < (cz + 1) * D.CS + 40);
export function onRoadway(x, z, margin = 0) {   // inside the corridor of any road near an underpass (used to leave wall openings where roads join)
  const c = cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)); if (!c) return false;
  return c.some(s => { const dx = s.bx - s.ax, dz = s.bz - s.az, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1))); return Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) < s.hw + margin; });
}
// lower a finished mesh builder (ground-level surfaces only; decks stay where they are): big triangles are cut up first so they can follow the slope
export function sinkMesh(mb) {
  if (mb.empty) return;
  const P = mb.p, mids = new Map(), out = [];
  const onDeck = i => (D.decksAt(P[i * 3], P[i * 3 + 2]) || []).some(d => d.y > 0.4 && Math.abs(P[i * 3 + 1] - d.y) < 1);
  const len = (a, b) => Math.hypot(P[a * 3] - P[b * 3], P[a * 3 + 2] - P[b * 3 + 2]);
  const mid = (a, b) => {
    const k = a < b ? a * 1e7 + b : b * 1e7 + a; let m = mids.get(k); if (m !== undefined) return m;
    m = P.length / 3; mids.set(k, m);
    for (const [arr, n] of [[mb.p, 3], [mb.n, 3], [mb.c, 3], [mb.u, 2], [mb.l, 3]]) for (let q = 0; q < n; q++) arr.push((arr[a * n + q] + arr[b * n + q]) / 2);
    return m;
  };
  const near = (a, b, c) => {
    const x0 = Math.min(P[a * 3], P[b * 3], P[c * 3]), x1 = Math.max(P[a * 3], P[b * 3], P[c * 3]), z0 = Math.min(P[a * 3 + 2], P[b * 3 + 2], P[c * 3 + 2]), z1 = Math.max(P[a * 3 + 2], P[b * 3 + 2], P[c * 3 + 2]);
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++) for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) if (cells.has(i * 4096 + j)) return true;
    return false;
  };
  const stack = []; for (let q = 0; q < mb.i.length; q += 3) stack.push([mb.i[q], mb.i[q + 1], mb.i[q + 2]]);
  while (stack.length) {
    const [a, b, c] = stack.pop(), ab = len(a, b), bc = len(b, c), ca = len(c, a), big = Math.max(ab, bc, ca);
    if (big <= 12 || !near(a, b, c)) { out.push(a, b, c); continue; }
    if (big === ab) { const m = mid(a, b); stack.push([a, m, c], [m, b, c]); }
    else if (big === bc) { const m = mid(b, c); stack.push([b, m, a], [m, c, a]); }
    else { const m = mid(c, a); stack.push([c, m, b], [m, a, b]); }
  }
  mb.i.length = 0; for (const v of out) mb.i.push(v);
  for (let i = 0; i < P.length / 3; i++) if (!onDeck(i)) P[i * 3 + 1] -= depthAt(P[i * 3], P[i * 3 + 2]);
}
// retaining walls with a low parapet along both sides of every sunk stretch, open where another road joins
export function walls(mb, cx, cz) {
  const WALL = [0.55, 0.56, 0.57], CAP = [0.8, 0.8, 0.78];
  for (const s of segmentsInChunk(cx, cz)) {
    if (Math.max(s.da, s.db) < 0.6) continue;
    const ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len;
    for (const sd of [-1, 1]) {
      const o = s.hw + 1, a = [s.ax - uz * sd * o, s.az + ux * sd * o], b = [s.bx - uz * sd * o, s.bz + ux * sd * o];
      if (onRoadway((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.5)) continue;
      const hint = [uz * sd, 0, -ux * sd];
      mb.quad([a[0], -s.da - 0.6, a[1]], [b[0], -s.db - 0.6, b[1]], [b[0], 1.2, b[1]], [a[0], 1.2, a[1]], hint, WALL);
      mb.quad([a[0], -s.da - 0.6, a[1]], [b[0], -s.db - 0.6, b[1]], [b[0], 1.2, b[1]], [a[0], 1.2, a[1]], [-hint[0], 0, -hint[2]], WALL);
      const c = [a[0] - uz * sd, a[1] + ux * sd], d = [b[0] - uz * sd, b[1] + ux * sd];
      mb.quad([a[0], 1.2, a[1]], [b[0], 1.2, b[1]], [d[0], 1.2, d[1]], [c[0], 1.2, c[1]], [0, 1, 0], CAP);
    }
  }
}
