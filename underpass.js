// UNDERPASSES. Where a flyover cannot be raised enough for a bus, the road beneath it runs down into an open cut and back up again.
// The layout (which road is how deep, junctions included) is ready-made in underpass-data.js.
import * as D from './expansion-data.js';
import { SUNK, LEVEL } from './underpass-data.js';

export const UP = { BANK: 3 };
const CELL = 60;
const cells = new Map();
let segments = [];
function bucket(s, create) {
  const r = s.hw + UP.BANK + 2;
  for (let i = Math.floor((Math.min(s.ax, s.bx) - r) / CELL); i <= Math.floor((Math.max(s.ax, s.bx) + r) / CELL); i++) for (let j = Math.floor((Math.min(s.az, s.bz) - r) / CELL); j <= Math.floor((Math.max(s.az, s.bz) + r) / CELL); j++) {
    const k = i * 4096 + j; let c = cells.get(k); if (!c) { if (!create) continue; cells.set(k, c = []); } c.push(s);
  }
}
const unpack = a => { const out = []; for (let i = 0; i < a.length; i += 7) { const s = { ax: a[i] / 10, az: a[i + 1] / 10, bx: a[i + 2] / 10, bz: a[i + 3] / 10, da: a[i + 4] / 100, db: a[i + 5] / 100, hw: a[i + 6] / 10 }; s.len = Math.hypot(s.bx - s.ax, s.bz - s.az); out.push(s); } return out; };
let built = false;
export function buildUnderpasses() {   // only reads the ready-made layout
  if (built) return; built = true;
  segments = unpack(SUNK);
  for (const s of segments) bucket(s, true);
  for (const s of unpack(LEVEL)) bucket(s, false);
  dipLowCrossings();
  // three flyovers where the roof of a bus still touched the underside at the deck's edge: raised by just enough
  for (const [line, px, pz, add] of [['X-5', -8400, 4400, 0.4], ['X-9', -15120, 8832, 1.1], ['X-3', -5040, -12593, 1.8]]) for (const sp of D.spansOnLine(line)) if (Math.hypot(sp.px - px, sp.pz - pz) < 3) sp.h += add;
}
// Bridges / flyovers still too low for a bus: raise the deck a little and cut the road underneath down until the bus fits.
const BUS_ROOM = 14.3, DECK_T = 2.8, SLOPE = 0.14;   // bus is 13.8 tall
export const DIPS = { done: 0, skipped: 0 };
function crossingsUnder(sp) {
  const out = [], ex = sp.px + sp.dx * sp.len, ez = sp.pz + sp.dz * sp.len;
  for (const e of D.edgesInBox(Math.min(sp.px, ex) - 60, Math.min(sp.pz, ez) - 60, Math.max(sp.px, ex) + 60, Math.max(sp.pz, ez) + 60)) {
    const r = D.segInt(sp.px, sp.pz, ex, ez, e.ax, e.az, e.bx, e.bz), info = D.lineInfo(e.t, e.i ?? e.idx);
    if (!r || info.id === sp.line || !e.pieces.some(p => r[1] >= p.t0 && r[1] <= p.t1)) continue;
    const l = Math.hypot(e.bx - e.ax, e.bz - e.az), ux = (e.bx - e.ax) / l, uz = (e.bz - e.az) / l;
    out.push({ s: sp.len * r[0], x: sp.px + sp.dx * sp.len * r[0], z: sp.pz + sp.dz * sp.len * r[0], ux, uz, hw: info.hw + (info.walk || 0), sin: Math.max(0.35, Math.abs(ux * sp.dz - uz * sp.dx)) });
  }
  return out;
}
function dipLowCrossings() {
  for (const sp of D.SPANS) {
    if (sp.tram || sp.fixed) continue;   // fixed river bridge: no pit is dug under it and its deck is not raised
    const under = crossingsUnder(sp).filter(c => D.spanProfile(sp, c.s) > 0.4);   // ramps too: extremely deep cut
    if (!under.some(c => D.spanProfile(sp, c.s) - DECK_T + depthAt(c.x, c.z) < BUS_ROOM)) continue;
    if (sp.h < 19) sp.h += sp.kind === 'bridge' ? 2.4 : 2;
    for (const c of under) {
      const d = BUS_ROOM - (D.spanProfile(sp, c.s) - DECK_T);
      if (d <= depthAt(c.x, c.z)) continue;
      const flat = sp.hwid / c.sin + 8, run = d / SLOPE;
      const at = q => [c.x + c.ux * q, c.z + c.uz * q];
      let tram = false; for (let q = -flat - run; q <= flat + run; q += 20) if (D.tramDist(...at(q)) < 30) tram = true;
      if (tram) { DIPS.skipped++; continue; }
      for (const [q0, q1, da, db] of [[-flat - run, -flat, 0, d], [-flat, flat, d, d], [flat, flat + run, d, 0]]) {
        const [ax, az] = at(q0), [bx, bz] = at(q1), seg = { ax, az, bx, bz, da, db, hw: c.hw, len: q1 - q0, dip: true };
        segments.push(seg); bucket(seg, true);
      }
      DIPS.done++;
    }
  }
}
// depth of the ground below y = 0 at (x, z); wider = extra width (terrain is cut a little wider than the road)
export function depthAt(x, z, wider = 0) {
  const c = cells.get(Math.floor(x / CELL) * 4096 + Math.floor(z / CELL)); if (!c) return 0;
  // an average weighted by closeness, so the floor stays smooth where two road corridors overlap
  let sum = 0, w = 0, dip = 0;
  for (const s of c) {
    const dx = s.bx - s.ax, dz = s.bz - s.az, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)));
    const d = Math.hypot(x - s.ax - dx * t, z - s.az - dz * t), R = s.hw + wider + 2;
    if (d >= R) continue;
    if (s.dip) { dip = Math.max(dip, s.da + (s.db - s.da) * t); continue; }
    const k = (1 - d / R) ** 2 + 1e-6; sum += (s.da + (s.db - s.da) * t) * k; w += k;
  }
  return Math.max(w ? sum / w : 0, dip);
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
// true where a wall piece would stand across a ground road running at an angle to it
function crossesRoad(a, b, ux, uz) {
  const pts = [a, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2], b];
  for (const e of D.edgesInBox(Math.min(a[0], b[0]) - 40, Math.min(a[1], b[1]) - 40, Math.max(a[0], b[0]) + 40, Math.max(a[1], b[1]) + 40)) {
    const dx = e.bx - e.ax, dz = e.bz - e.az, l = Math.hypot(dx, dz) || 1, info = D.lineInfo(e.t, e.i ?? e.idx);
    if (Math.abs(ux * dz - uz * dx) / l < 0.25) continue;
    for (const p of pts) { const q = ((p[0] - e.ax) * dx + (p[1] - e.az) * dz) / (l * l); if (e.pieces.some(c => q >= c.t0 && q <= c.t1) && Math.abs((p[0] - e.ax) * dz - (p[1] - e.az) * dx) / l < info.hw + 0.5) return true; }
  }
  return false;
}
// retaining walls with a low parapet along both sides of every sunk stretch, open where another road joins
export function walls(mb, cx, cz) {
  const WALL = [0.55, 0.56, 0.57], CAP = [0.8, 0.8, 0.78];
  const pieces = segmentsInChunk(cx, cz).flatMap(s => { const n = Math.max(1, Math.ceil(s.len / 8)), f = q => ({ x: s.ax + (s.bx - s.ax) * q / n, z: s.az + (s.bz - s.az) * q / n, d: s.da + (s.db - s.da) * q / n });
    return Array.from({ length: n }, (_, q) => { const a = f(q), b = f(q + 1); return { ax: a.x, az: a.z, bx: b.x, bz: b.z, da: a.d, db: b.d, len: s.len / n, hw: s.hw }; }); });
  for (const s of pieces) {
    if (Math.max(s.da, s.db) < 0.6) continue;
    const ux = (s.bx - s.ax) / s.len, uz = (s.bz - s.az) / s.len;
    for (const sd of [-1, 1]) {
      const o = s.hw + 1, a = [s.ax - uz * sd * o, s.az + ux * sd * o], b = [s.bx - uz * sd * o, s.bz + ux * sd * o];
      if (onRoadway((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, 0.5) || crossesRoad(a, b, ux, uz)) continue;
      const hint = [uz * sd, 0, -ux * sd];
      mb.quad([a[0], -s.da - 0.6, a[1]], [b[0], -s.db - 0.6, b[1]], [b[0], 1.2, b[1]], [a[0], 1.2, a[1]], hint, WALL);
      mb.quad([a[0], -s.da - 0.6, a[1]], [b[0], -s.db - 0.6, b[1]], [b[0], 1.2, b[1]], [a[0], 1.2, a[1]], [-hint[0], 0, -hint[2]], WALL);
      const c = [a[0] - uz * sd, a[1] + ux * sd], d = [b[0] - uz * sd, b[1] + ux * sd];
      mb.quad([a[0], 1.2, a[1]], [b[0], 1.2, b[1]], [d[0], 1.2, d[1]], [c[0], 1.2, c[1]], [0, 1, 0], CAP);
    }
  }
}
