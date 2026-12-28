// This Is Lagos - WORLD GRAPH: one road graph for the WHOLE map, used by the navigation when a trip touches the new city.
//   old city  : the 49 x 49 junction grid (edges where the road is open)      -> supplied by game.js through `old`
//   feeders   : old avenue ends -> the perimeter ring road at +-5350
//   ring      : the square perimeter road
//   new city  : every east-west / north-south road piece and the north-south highways, split wherever two roads cross or a road crosses the ring
// Pure maths (no THREE). Routes are shortest road distance with a small penalty for turns, so they prefer long straight runs.
import * as D from './expansion-data.js';

const RING = D.RING, S = 210, N = 24, TURN_COST = 70, BUCKET = 400;

export function createWorldGraph(old) {   // old = { open(axis,line,lo), arm(axis,i,jn,dir), live(axis,i,q,pad), name(axis,i,q) }
  const nx = [], nz = [], ids = new Map();
  const node = (key, x, z) => { let id = ids.get(key); if (id === undefined) { id = nx.length; nx.push(x); nz.push(z); ids.set(key, id); } return id; };
  const oldId = (ni, nj) => node('O' + ni + ',' + nj, ni * S, nj * S);
  const arcFrom = [], arcTo = [], arcLen = [], arcName = [], arcSub = [], out = [];   // arcs; out[node] = [arc ids]
  const subs = [];                                                                       // undirected sub-edges, for snapping
  const grid = new Map(), gk = (a, b) => a + ',' + b;
  function link(a, b, name) {
    const len = Math.hypot(nx[a] - nx[b], nz[a] - nz[b]); if (len < 0.5 || a === b) return;
    const id = subs.length, s = { id, a, b, len, name, ax: nx[a], az: nz[a], bx: nx[b], bz: nz[b] }; subs.push(s);
    for (const [f, t] of [[a, b], [b, a]]) { const ar = arcFrom.length; arcFrom.push(f); arcTo.push(t); arcLen.push(len); arcName.push(name); arcSub.push(id); (out[f] = out[f] || []).push(ar); }
    const x0 = Math.floor(Math.min(s.ax, s.bx) / BUCKET), x1 = Math.floor(Math.max(s.ax, s.bx) / BUCKET), z0 = Math.floor(Math.min(s.az, s.bz) / BUCKET), z1 = Math.floor(Math.max(s.az, s.bz) / BUCKET);
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) { const k = gk(i, j); let l = grid.get(k); if (!l) grid.set(k, l = []); l.push(s); }
  }
  const ringPts = [];   // [perimeter parameter, node]
  const ringParam = (x, z) => Math.abs(z + RING) < 1e-6 ? x + RING : Math.abs(x - RING) < 1e-6 ? 2 * RING + (z + RING) : Math.abs(z - RING) < 1e-6 ? 4 * RING + (RING - x) : 6 * RING + (RING - z);
  const ringNode = (x, z) => { const key = 'R' + Math.round(x) + ',' + Math.round(z), had = ids.has(key), id = node(key, x, z); if (!had) ringPts.push([ringParam(x, z), id]); return id; };

  // ---- old city
  for (let ni = -N; ni <= N; ni++) for (let nj = -N; nj <= N; nj++) {
    if (ni < N && old.open('z', nj, ni)) link(oldId(ni, nj), oldId(ni + 1, nj), old.name('z', nj, (ni + 0.5) * S));
    if (nj < N && old.open('x', ni, nj)) link(oldId(ni, nj), oldId(ni, nj + 1), old.name('x', ni, (nj + 0.5) * S));
  }
  // ---- ring corners + feeders
  for (const cx of [-1, 1]) for (const cz of [-1, 1]) ringNode(cx * RING, cz * RING);
  for (let j = -N; j <= N; j++) for (const sd of [-1, 1]) {
    if (old.arm('z', j, sd * N, sd) && old.live('z', j, sd * 5170, 8)) link(oldId(sd * N, j), ringNode(sd * RING, j * S), old.name('z', j, sd * 5170));   // east / west
    if (old.arm('x', j, sd * N, sd) && old.live('x', j, sd * 5170, 8)) link(oldId(j, sd * N), ringNode(j * S, sd * RING), old.name('x', j, sd * 5170));   // south / north
  }
  // ---- new city: collect edges
  const edges = [];
  const WH = D.WORLD_HALF;
  for (let k = -40; k <= 40; k++) {
    if (D.lineExists('H', k)) for (let i = Math.floor((-WH - k * D.SHIFT) / D.SX) - 1, e1 = Math.ceil((WH - k * D.SHIFT) / D.SX) + 1; i <= e1; i++) edges.push(D.makeEdge('H', i, k));
    for (let i = Math.floor((-WH - (k + 1) * D.SHIFT) / D.SX) - 2, e1 = Math.ceil((WH - k * D.SHIFT) / D.SX) + 2; i <= e1; i++) edges.push(D.makeEdge('V', i, k));
    for (let m = -9; m <= 9; m++) if (D.lineExists('X', m)) edges.push(D.makeEdge('X', m, k));
  }
  const live = edges.filter(e => e.pieces.length && D.isPresent(e));
  const stations = new Map();   // edge key -> [{ t, id }]
  const addSt = (e, t, id) => { let l = stations.get(e.key); if (!l) stations.set(e.key, l = []); if (!l.some(s => Math.abs(s.t - t) < 1e-7 && s.id === id)) l.push({ t, id }); };
  const covered = (e, t, tol = 1e-6) => e.pieces.some(p => t >= p.t0 - tol && t <= p.t1 + tol);
  // north-south highways x ordinary roads (same rules as the junctions the game builds)
  for (const xe of live) {
    if (xe.t !== 'X') continue;
    for (const le of D.edgesInBox(xe.ax - 3, Math.min(xe.az, xe.bz) - 3, xe.ax + 3, Math.max(xe.az, xe.bz) + 3)) {
      if (le.t === 'X' || !le.pieces.length || !D.isPresent(le)) continue;
      const r = D.segInt(xe.ax, xe.az, xe.bx, xe.bz, le.ax, le.az, le.bx, le.bz); if (!r) continue;
      if (r[0] < -1e-6 || r[0] > 1 + 1e-6 || r[1] < 1e-4 || r[1] > 1 - 1e-4 || !covered(xe, r[0]) || !covered(le, r[1])) continue;
      const px = xe.ax, pz = xe.az + (xe.bz - xe.az) * r[0]; if (D.underFlyover(xe.i, pz)) continue;
      const id = node('C' + xe.key + '|' + le.key, px, pz); addSt(xe, r[0], id); addSt(le, r[1], id);
    }
  }
  // crossings with the ring
  for (const e of live) {
    const dx = e.bx - e.ax, dz = e.bz - e.az;
    for (const sd of [-1, 1]) {
      if (Math.abs(dx) > 1e-9) { const t = (sd * RING - e.ax) / dx, z = e.az + dz * t; if (t >= 0 && t <= 1 && Math.abs(z) <= RING && covered(e, t)) addSt(e, t, ringNode(sd * RING, z)); }
      if (Math.abs(dz) > 1e-9) { const t = (sd * RING - e.az) / dz, x = e.ax + dx * t; if (t >= 0 && t <= 1 && Math.abs(x) <= RING && covered(e, t)) addSt(e, t, ringNode(x, sd * RING)); }
    }
  }
  const latNode = (e, end) => {   // lattice node at the A / B end of an H or V edge (null if it is not a real junction)
    const i2 = end === 'A' ? e.i : (e.t === 'H' ? e.i + 1 : e.i), k2 = end === 'A' ? e.k : (e.t === 'V' ? e.k + 1 : e.k);
    const [x, z] = D.nodeXZ(i2, k2); if (!D.isLand(x, z) || (!e.info.hwy && D.inOld(x, z))) return null;
    return node('N' + i2 + ':' + k2, x, z);
  };
  for (const e of live) {
    const st = (stations.get(e.key) || []).sort((a, b) => a.t - b.t);
    for (const p of e.pieces) {
      if ((p.t1 - p.t0) * e.len < 24) continue;
      const seq = [];   // [t, nodeId | null]
      seq.push([p.t0, p.t0 <= 1e-6 && e.t !== 'X' ? latNode(e, 'A') : null]);
      for (const s of st) if (s.t > p.t0 + 1e-6 && s.t < p.t1 - 1e-6) seq.push([s.t, s.id]);
      seq.push([p.t1, p.t1 >= 1 - 1e-6 && e.t !== 'X' ? latNode(e, 'B') : null]);
      for (const s of st) {   // a crossing exactly at the end of the piece IS the end node
        if (Math.abs(s.t - p.t0) <= 1e-6) seq[0][1] = s.id;
        if (Math.abs(s.t - p.t1) <= 1e-6) seq[seq.length - 1][1] = s.id;
      }
      for (let q = 0; q < seq.length - 1; q++) {
        const [ta, na] = seq[q], [tb, nb] = seq[q + 1]; if ((tb - ta) * e.len < 3) continue;
        const pa = [e.ax + (e.bx - e.ax) * ta, e.az + (e.bz - e.az) * ta], pb = [e.ax + (e.bx - e.ax) * tb, e.az + (e.bz - e.az) * tb];
        const a = na === null ? node('E' + e.key + '@' + ta.toFixed(5), pa[0], pa[1]) : na, b = nb === null ? node('E' + e.key + '@' + tb.toFixed(5), pb[0], pb[1]) : nb;
        const u = e.lineT === 'H' ? (pa[0] + pb[0]) / 2 : (pa[1] + pb[1]) / 2;
        link(a, b, D.roadName(e.line, D.namePart(e.lineT, e.lineIdx, u)));
      }
    }
  }
  // ring road: consecutive ring nodes
  ringPts.sort((a, b) => a[0] - b[0]);
  for (let q = 0; q < ringPts.length; q++) { const a = ringPts[q][1], b = ringPts[(q + 1) % ringPts.length][1]; if (a !== b) link(a, b, D.PERIMETER_NAME); }

  // ---- snapping a point onto the new-city / ring / feeder part of the graph
  function snapExp(x, z) {
    const bx = Math.floor(x / BUCKET), bz = Math.floor(z / BUCKET);
    for (let r = 0; r <= 4; r++) {
      let best = null, bd = Infinity;
      for (let i = bx - r; i <= bx + r; i++) for (let j = bz - r; j <= bz + r; j++) {
        if (r && Math.abs(i - bx) < r && Math.abs(j - bz) < r) continue;
        for (const s of grid.get(gk(i, j)) || []) {
          const dx = s.bx - s.ax, dz = s.bz - s.az, t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz))), px = s.ax + dx * t, pz = s.az + dz * t, d = Math.hypot(x - px, z - pz);
          if (d < bd) { bd = d; best = { s, t, x: px, z: pz, d }; }
        }
      }
      if (best && best.d <= (r + 1) * BUCKET) return best;
    }
    return null;
  }
  const linksExp = sn => sn ? [{ cand: sn.s.id, p: [sn.x, sn.z], ends: [{ node: sn.s.a, d: sn.t * sn.s.len, name: sn.s.name }, { node: sn.s.b, d: (1 - sn.t) * sn.s.len, name: sn.s.name }] }] : [];

  // ---- shortest path
  function route(from, dest, oldCands, isOld) {   // oldCands(x, z) -> [{ x, z, axis, i, ends: [{ n: [ni, nj], d }] }]; isOld(x, z) -> is the point in the old city
    const mk = (x, z) => {
      if (isOld(x, z)) return oldCands(x, z).map(A => ({ cand: 'o' + A.axis + A.i + ':' + Math.round(A.x) + ',' + Math.round(A.z), p: [A.x, A.z], ends: A.ends.map(e => ({ node: oldId(e.n[0], e.n[1]), d: e.d, name: old.name(A.axis, A.i, A.axis === 'x' ? A.z : A.x) })) }));
      return linksExp(snapExp(x, z));
    };
    const starts = mk(from[0], from[1]), goals = mk(dest.x, dest.z);
    if (!starts.length || !goals.length) return null;
    // same road stretch: straight there
    for (const a of starts) for (const b of goals) if (a.cand === b.cand) return { pts: [[from[0], from[1]], a.p, b.p, [dest.x, dest.z]], names: [null, a.ends[0].name, null], nodes: 0 };
    const A = arcFrom.length, dist = new Float64Array(A).fill(Infinity), prev = new Int32Array(A).fill(-1), heap = [];
    const push = (d, id) => { let k = heap.length; heap.push([d, id]); while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
    const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let m = k; const l = 2 * k + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
    const srcs = [];   // { node, d0, cand, end }
    for (const c of starts) for (const e of c.ends) { e.dd = Math.hypot(c.p[0] - from[0], c.p[1] - from[1]) + e.d; srcs.push({ node: e.node, d0: e.dd, c, e }); }
    srcs.forEach((s, si) => { for (const ar of out[s.node] || []) { const d = s.d0 + arcLen[ar]; if (d < dist[ar]) { dist[ar] = d; prev[ar] = -2 - si; push(d, ar); } } });
    while (heap.length) {
      const [d, a] = pop(); if (d > dist[a]) continue;
      const v = arcTo[a], u = arcFrom[a], ax = nx[v] - nx[u], az = nz[v] - nz[u], al = Math.hypot(ax, az) || 1;
      for (const b of out[v] || []) {
        const w = arcTo[b]; if (w === u) continue;
        const bx = nx[w] - nx[v], bz = nz[w] - nz[v], cos = (ax * bx + az * bz) / (al * (Math.hypot(bx, bz) || 1));
        const nd = d + arcLen[b] + (cos < 0.9 ? TURN_COST : 0);
        if (nd < dist[b]) { dist[b] = nd; prev[b] = a; push(nd, b); }
      }
    }
    // goal side: arcs INTO the goal's end nodes (or a source node that is itself a goal node)
    const inArcs = new Map(); for (let a = 0; a < A; a++) { if (dist[a] === Infinity) continue; const v = arcTo[a]; let l = inArcs.get(v); if (!l) inArcs.set(v, l = []); l.push(a); }
    let best = Infinity, bs = null;
    for (const g of goals) for (const e of g.ends) {
      const dd = Math.hypot(g.p[0] - dest.x, g.p[1] - dest.z) + e.d;
      for (const a of inArcs.get(e.node) || []) if (dist[a] + dd < best) { best = dist[a] + dd; bs = { arc: a, g, e }; }
      for (const s of srcs) if (s.node === e.node && s.d0 + dd < best) { best = s.d0 + dd; bs = { src: s, g, e }; }
    }
    if (!bs) return null;
    const arcs = []; let srcEntry = bs.src || null;
    if (bs.arc !== undefined) { let a = bs.arc; while (a >= 0) { arcs.push(a); a = prev[a]; } srcEntry = srcs[-2 - a]; arcs.reverse(); }
    const pts = [[from[0], from[1]]], names = [];
    const add = (x, z, name) => { const l = pts[pts.length - 1]; if (Math.hypot(x - l[0], z - l[1]) < 0.5) return; pts.push([x, z]); names.push(name); };
    add(srcEntry.c.p[0], srcEntry.c.p[1], null);
    add(nx[srcEntry.node], nz[srcEntry.node], srcEntry.e.name);
    for (const a of arcs) add(nx[arcTo[a]], nz[arcTo[a]], arcName[a]);
    add(bs.g.p[0], bs.g.p[1], bs.e.name);
    add(dest.x, dest.z, null);
    return { pts, names, nodes: arcs.length };
  }
  return { route, snapExp, raw: { nx, nz, subs, out, arcFrom, arcTo }, stats: { nodes: nx.length, arcs: arcFrom.length, ring: ringPts.length }, nodePos: id => [nx[id], nz[id]] };
}
