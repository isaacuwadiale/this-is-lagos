// This Is Lagos - EXPANSION road builder: everything on and beside the road for one chunk.
import * as D from './expansion-data.js';
import { SIGN_CELLS } from './expansion-gfx.js';

export const ASPH = [0.19, 0.2, 0.215], WALKC = [0.62, 0.635, 0.65], KERBC = [0.83, 0.83, 0.81], MEDC = [0.27, 0.42, 0.23], APRON = [0.235, 0.245, 0.255];
export const WHITE = [0.96, 0.95, 0.9], YEL = [0.95, 0.78, 0.2], CONC = [0.6, 0.61, 0.62], DARK = [0.12, 0.13, 0.15];
const Y0 = 0.04, YA = 0.07, YP = 0.13, YW = 0.22, YK = 0.3, YM = 0.34;
const wrap = a => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const steps = (a, b, step) => { const n = Math.max(1, Math.ceil((b - a) / step)), o = []; for (let q = 0; q <= n; q++) o.push(a + (b - a) * q / n); return o; };
export const roadNameAt = (line, x, z) => { const t = line[0], idx = +line.slice(1); return D.roadName(line, D.namePart(t, idx, t === 'H' ? x : z)); };

// box rotated to a road direction (dx,dz): hl along, hw across
export function orientedBox(mb, cx, cz, dx, dz, hl, hw, y0, y1, col, topCol) {
  const nx = -dz, nz = dx, C = (l, w) => [cx + dx * l + nx * w, cz + dz * l + nz * w];
  const p = [C(-hl, -hw), C(hl, -hw), C(hl, hw), C(-hl, hw)];
  mb.quad([p[0][0], y1, p[0][1]], [p[1][0], y1, p[1][1]], [p[2][0], y1, p[2][1]], [p[3][0], y1, p[3][1]], [0, 1, 0], topCol || col);
  for (let q = 0; q < 4; q++) {
    const a = p[q], b = p[(q + 1) % 4], ex = (a[0] + b[0]) / 2 - cx, ez = (a[1] + b[1]) / 2 - cz, l = Math.hypot(ex, ez) || 1;
    mb.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [ex / l, 0, ez / l], col);
  }
}

export function buildRoads(st, net) {
  const { A, P, S, inst, colliders } = st;
  const sigHash = (a, b) => D.hash(a, b, 99);

  // ---------------------------------------------------------------- one road segment
  for (const s of net.segs) {
    const info = s.info, hw = info.hw, len = s.len, nx = -s.dz, nz = s.dx, walk = info.walk;
    const spans = D.spansOnLine(s.line);
    const elev = sv => spans.length ? D.elevOnLine(s.line, s.ax + s.dx * sv, s.az + s.dz * sv) : 0;
    let anyElev = false; if (spans.length) for (let sv = 0; sv <= len; sv += 20) if (elev(sv) > 0.01) { anyElev = true; break; }
    const gateA = !!s.A.gate, gateB = !!s.B.gate, taper = gateA || gateB;
    const hwAt = sv => { let w = hw; if (gateA) w = 24 + (hw - 24) * Math.min(1, sv / 120); if (gateB) w = Math.min(w, 24 + (hw - 24) * Math.min(1, (len - sv) / 120)); return w; };
    const step = anyElev ? 10 : taper ? 20 : 1e9;
    const pt = (sv, off, y) => [s.ax + s.dx * sv + nx * off, y, s.az + s.dz * sv + nz * off];
    const all = steps(0, len, step);
    for (let q = 0; q < all.length - 1; q++) {
      const a = all[q], b = all[q + 1], ya = Y0 + elev(a), yb = Y0 + elev(b), wa = hwAt(a), wb = hwAt(b);
      A.quad(pt(a, -wa, ya), pt(b, -wb, yb), pt(b, wb, yb), pt(a, wa, ya), [0, 1, 0], ASPH);
    }
    // walkways + kerb line (grey, wide). Stop the pedestrian strips before
    // each boundary-collector crossing so no raised walkway spans a junction.
    const boundaryCuts = [];
    for (const bx of [-5350, 5350]) if (Math.abs(s.dx) > 1e-6) { const t = (bx - s.ax) / s.dx, z = s.az + s.dz * t; if (t > 0 && t < len && Math.abs(z) <= 5350) boundaryCuts.push(t); }
    for (const bz of [-5350, 5350]) if (Math.abs(s.dz) > 1e-6) { const t = (bz - s.az) / s.dz, x = s.ax + s.dx * t; if (t > 0 && t < len && Math.abs(x) <= 5350) boundaryCuts.push(t); }
    boundaryCuts.sort((a, b) => a - b);
    const walkwayRanges = (a, b) => { const out = []; let cur = a; for (const cut of boundaryCuts) { const lo = Math.max(a, cut - 34), hi = Math.min(b, cut + 34); if (lo > cur + 1) out.push([cur, lo]); cur = Math.max(cur, hi); } if (b > cur + 1) out.push([cur, b]); return out; };
    for (const side of [1, -1]) {
      const tA = side > 0 ? s.trimA.l : s.trimA.r, tB = side > 0 ? s.trimB.r : s.trimB.l, a0 = tA, b0 = len - tB;
      if (b0 - a0 < 2) continue;
      for (const [wa0, wa1] of walkwayRanges(a0, b0)) {
        const st2 = steps(wa0, wa1, step);
        for (let q = 0; q < st2.length - 1; q++) {
          const a = st2[q], b = st2[q + 1], ea = elev(Math.max(0, a)), eb = elev(Math.min(len, b)), wa = hwAt(Math.max(0, a)), wb = hwAt(Math.min(len, b));
          A.quad(pt(a, side * wa, YW + ea), pt(b, side * wb, YW + eb), pt(b, side * (wb + walk), YW + eb), pt(a, side * (wa + walk), YW + ea), [0, 1, 0], WALKC);
          A.quad(pt(a, side * wa, YK + ea), pt(b, side * wb, YK + eb), pt(b, side * (wb + 1.3), YK + eb), pt(a, side * (wa + 1.3), YK + ea), [0, 1, 0], KERBC);
          // kerb face
          A.quad(pt(a, side * wa, YA + ea), pt(b, side * wb, YA + eb), pt(b, side * wb, YK + eb), pt(a, side * wa, YK + ea), [-side * nx, 0, -side * nz], KERBC);
        }
      }
    }
    const endClear = (r, tr) => r.j ? (tr.clear || 60) : r.gate ? 6 : r.cap ? 10 : 0;
    const cA = endClear(s.A, s.trimA), cB = endClear(s.B, s.trimB);
    // raised median (highways)
    if (info.med) {
      const m0 = s.A.j ? cA + 6 : 0, m1 = len - (s.B.j ? cB + 6 : 0);
      if (m1 - m0 > 4) { const ms = steps(m0, m1, step); for (let q = 0; q < ms.length - 1; q++) { const a = ms[q], b = ms[q + 1]; A.quad(pt(a, -info.med / 2, YM + elev(a)), pt(b, -info.med / 2, YM + elev(b)), pt(b, info.med / 2, YM + elev(b)), pt(a, info.med / 2, YM + elev(a)), [0, 1, 0], MEDC); } }
    }
    // dead ends / road closed at the map edge / river: round cap, barrier posts, no-entry sign
    for (const end of ['A', 'B']) {
      const r = s[end]; if (!r.cap || r.gate) continue;
      const sg = end === 'A' ? -1 : 1, ox = s.dx * sg, oz = s.dz * sg, px = end === 'A' ? s.ax : s.bx, pz = end === 'A' ? s.az : s.bz, ang0 = Math.atan2(oz, ox), y = Y0 + elev(end === 'A' ? 0 : len);
      const pts = [[px, pz]], ring = [];
      for (let q = 0; q <= 10; q++) { const a = ang0 - Math.PI / 2 + Math.PI * q / 10; pts.push([px + Math.cos(a) * hw, pz + Math.sin(a) * hw]); ring.push(a); }
      A.fanUp(pts, y, ASPH);
      for (let q = 0; q < 10; q++) { const a = ring[q], b = ring[q + 1];
        A.quad([px + Math.cos(a) * hw, YW + y - Y0, pz + Math.sin(a) * hw], [px + Math.cos(b) * hw, YW + y - Y0, pz + Math.sin(b) * hw], [px + Math.cos(b) * (hw + walk), YW + y - Y0, pz + Math.sin(b) * (hw + walk)], [px + Math.cos(a) * (hw + walk), YW + y - Y0, pz + Math.sin(a) * (hw + walk)], [0, 1, 0], WALKC); }
      for (let o = -hw; o <= hw + 0.1; o += 5) {   // posts every 5 units: a car cannot slip between them
        const qx = px + ox * (hw * 0.15 + 3) + nx * o, qz = pz + oz * (hw * 0.15 + 3) + nz * o, red = Math.round((o + hw) / 5) % 2 === 0;
        S.box(qx - 0.7, qx + 0.7, y, y + 3.2, qz - 0.7, qz + 0.7, red ? [0.85, 0.15, 0.12] : [0.95, 0.95, 0.95]);
        colliders.push({ minX: qx - 0.8, maxX: qx + 0.8, minZ: qz - 0.8, maxZ: qz + 0.8 });
      }
      inst.sign[SIGN_CELLS.noentry].push({ x: px + ox * (hw * 0.15 + 3), y: 7.5, z: pz + oz * (hw * 0.15 + 3), ry: Math.atan2(-ox, -oz) , pole: true });
    }

    // ------------------------------------------------------------ markings
    const mA = s.A.j ? cA + 16 : (s.A.cap ? 8 : 0), mB = len - (s.B.j ? cB + 16 : (s.B.cap ? 8 : 0));
    const half = info.lanes / 2, medH = info.med / 2;
    const line = (o, a0, a1, col, w = 0.5) => {
      const ss = steps(a0, a1, anyElev ? 12 : 1e9);
      for (let q = 0; q < ss.length - 1; q++) { const a = ss[q], b = ss[q + 1]; P.quad(pt(a, o - w / 2, YP + elev(a)), pt(b, o - w / 2, YP + elev(b)), pt(b, o + w / 2, YP + elev(b)), pt(a, o + w / 2, YP + elev(a)), [0, 1, 0], col); }
    };
    const dashes = (o, a0, a1, col, w = 0.5, dl = 6, gap = 8) => { for (let a = a0 + 2; a + dl <= a1; a += dl + gap) line(o, a, a + dl, col, w); };
    if (mB - mA > 20) {
      for (const sg of [1, -1]) line(sg * (hwAt(len / 2) - 1.1), mA, mB, WHITE, 0.6);          // edge lines
      if (info.hwy) { for (const sg of [1, -1]) { line(sg * (medH + 0.7), mA, mB, YEL, 0.6); for (let j = 1; j < half; j++) dashes(sg * (medH + j * 12), mA, mB, WHITE); } }
      else if (info.lanes >= 4) { line(-0.8, mA, mB, YEL, 0.55); line(0.8, mA, mB, YEL, 0.55); for (const sg of [1, -1]) dashes(sg * 12, mA, mB, WHITE); }
      else dashes(0, mA, mB, YEL, 0.55, 8, 8);
      // Direction arrows: right-hand traffic. +d traffic stays on the -normal half;
      // -d traffic stays on the +normal half. Keep arrows out of junction clear zones.
      const arrow = (station, off, dir) => {
        const tip = 5.2, tail = 2.6, halfW = 1.65;
        const tri = (a, o) => pt(station + dir * a, off + o, YP + elev(station));
        P.tri(tri(-tail, -halfW), tri(-tail, halfW), tri(tip, 0), [0, 1, 0], WHITE);
        P.quad(tri(-tail - 4.2, -0.55), tri(-tail, -0.55), tri(-tail, 0.55), tri(-tail - 4.2, 0.55), [0, 1, 0], WHITE);
      };
      const arrowStart = Math.max(mA + 42, 48), arrowEnd = Math.min(mB - 42, len - 48);
      if (arrowEnd > arrowStart + 20) {
        const arrowStep = info.hwy ? 220 : 170;
        for (let a = arrowStart + 30; a < arrowEnd; a += arrowStep) {
          const laneOff = info.hwy ? medH + 6 : Math.max(3, Math.min(7, hwAt(a) * 0.38));
          arrow(a, -laneOff, 1); arrow(a, laneOff, -1);
        }
      }
    }
    // zebra + stop line at each signalised end
    for (const end of ['A', 'B']) {
      const r = s[end]; if (!r.j) continue;
      const c = end === 'A' ? cA : cB, sg = end === 'A' ? 1 : -1;   // station direction away from the junction
      const at = d => end === 'A' ? c + d : len - (c + d);
      const inb = end === 'A' ? 1 : -1;   // inbound lanes lie on this side of the segment normal
      for (let o = -hw + 1.5; o < hw - 1; o += 4) { if (info.med && Math.abs(o) < medH + 1) continue; const a = at(2), b = at(8); P.quad(pt(Math.min(a, b), o - 0.9, YP + elev(Math.min(a, b))), pt(Math.max(a, b), o - 0.9, YP + elev(Math.max(a, b))), pt(Math.max(a, b), o + 0.9, YP + elev(Math.max(a, b))), pt(Math.min(a, b), o + 0.9, YP + elev(Math.min(a, b))), [0, 1, 0], WHITE); }
      const sl = at(10.2), sl2 = at(11.6), lo = Math.min(sl, sl2), hi = Math.max(sl, sl2);
      P.quad(pt(lo, inb * (medH + 0.3), YP), pt(hi, inb * (medH + 0.3), YP), pt(hi, inb * (hw - 0.3), YP), pt(lo, inb * (hw - 0.3), YP), [0, 1, 0], WHITE);
    }

    // ------------------------------------------------------------ furniture along the road
    const lo = Math.max(cA, 10) + 12, hi = len - Math.max(cB, 10) - 12;
    if (hi - lo > 30 && !anyElev) {
      // street lamps: both walkway edges (staggered); highways: double-arm lamps on the median
      const spacing = 64, off = hw + walk - 2.6;
      let flip = 0;
      for (let a = lo + 6; a < hi; a += spacing, flip++) {
        const lamp = (o, dirx, dirz, arms) => {
          const x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
          if (D.tramDist(x, z) < D.TRAM.HALF + 6) return;
          inst.pole.push({ x, y: 0, z, sx: 0.9, sy: 21, sz: 0.9 });
          for (const [ux, uz, L] of arms) { const ry = Math.atan2(-uz, ux); inst.arm.push({ x: x + ux * L / 2, y: 20.4, z: z + uz * L / 2, ry, sx: L, sy: 0.55, sz: 0.55 }); inst.head.push({ x: x + ux * (L - 1), y: 19.9, z: z + uz * (L - 1), ry, sx: 3.2, sy: 0.7, sz: 1.6 }); }
          colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: z - 0.6, maxZ: z + 0.6 });
        };
        if (info.hwy) lamp(0, 0, 0, [[nx, nz, 10], [-nx, -nz, 10]]);
        else { const sd = flip % 2 ? 1 : -1; lamp(sd * off, 0, 0, [[-sd * nx, -sd * nz, 8]]); }
      }
      // sparse roadside trees: outer edge of the walkway, well apart, never on the walking line
      for (let a = lo + 30, k = 0; a < hi - 20; a += 90 + 60 * D.hash(s.e.i, s.e.k, k, 5), k++) {
        if (D.hash(s.e.i, s.e.k, k, 6) < 0.45) continue;
        const sd = D.hash(s.e.i, s.e.k, k, 7) < 0.5 ? 1 : -1, o = sd * (hw + walk - 1.4), x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
        if (st.busZone && st.busZone.some(b => b.seg === s && a > b.s0 - 6 && a < b.s1 + 6)) continue;
        if (D.tramDist(x, z) < D.TRAM.HALF + 8) continue;
        const pl = D.hash(s.e.i, s.e.k, k, 8) < 0.55;
        (pl ? inst.palm : inst.tree).push({ x, y: 0, z, ry: D.hash(s.e.i, s.e.k, k, 9) * 6.28, sx: 0.85 + 0.35 * D.hash(s.e.i, k, 3, 1), sy: 0.85 + 0.45 * D.hash(s.e.i, k, 3, 2), sz: 0.85 + 0.35 * D.hash(s.e.i, k, 3, 1), r: 0.85 + 0.25 * D.hash(s.e.k, k, 4), g: 0.9 + 0.2 * D.hash(s.e.k, k, 5), b: 0.85 + 0.2 * D.hash(s.e.i, k, 6) });
        colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7 });
      }
      // speed-limit signs for both directions (right-hand traffic) + warning / pedestrian signs near junctions
      const cell = SIGN_CELLS['s' + info.speed], so = hw + walk - 3.4;
      const signAt = (a, sd, c, fdx, fdz) => {
        const x = s.ax + s.dx * a + nx * sd * so, z = s.az + s.dz * a + nz * sd * so;
        if (D.tramDist(x, z) < D.TRAM.HALF + 6) return;
        inst.sign[c].push({ x, y: 8.4, z, ry: Math.atan2(fdx, fdz), pole: true });
        colliders.push({ minX: x - 0.5, maxX: x + 0.5, minZ: z - 0.5, maxZ: z + 0.5 });
      };
      signAt(lo + 20, -1, cell, -s.dx, -s.dz);            // travelling +d keeps to the -n side and faces -d
      signAt(hi - 20, 1, cell, s.dx, s.dz);               // travelling -d keeps to the +n side and faces +d
      if (s.A.j && hi - lo > 120 && D.hash(s.e.i, s.e.k, 41) < 0.7) signAt(lo + 70, -1, SIGN_CELLS.junction, -s.dx, -s.dz);
      if (s.B.j && hi - lo > 120 && D.hash(s.e.i, s.e.k, 42) < 0.7) signAt(hi - 70, 1, SIGN_CELLS.junction, s.dx, s.dz);
      if (s.A.j && hi - lo > 80) signAt(lo + 46, -1, SIGN_CELLS.ped, -s.dx, -s.dz);
      if (s.B.j && hi - lo > 80) signAt(hi - 46, 1, SIGN_CELLS.ped, s.dx, s.dz);
      if (info.hwy && D.hash(s.e.i, s.e.k, 43) < 0.6 && hi - lo > 140) gantry(st, s, (lo + hi) / 2, elev(0));
    }

    // ------------------------------------------------------------ bus stop: double-sided shelters, road box, 5 car bays + 3 articulated-vehicle bays on an apron
    const usable = len - Math.max(cA, 0) - Math.max(cB, 0) - 30;
    const tramFree = () => { for (let a = 0; a < len; a += 30) { if (D.tramDist(s.ax + s.dx * a, s.az + s.dz * a) < D.TRAM.CLEAR + 30) return false; } return true; };
    if (!anyElev && !taper && usable >= 255 && D.hash(s.e.i, s.e.k, s.ta * 100 | 0, 55) < 0.62 && tramFree()) {
      const s0 = Math.max(cA, 6) + 20;
      busStop(st, s, s0, hw, walk, pt);
    }
  }

  // ---------------------------------------------------------------- junctions: rounded corners (articulated-vehicle friendly), signals, name signs
  for (const j of net.junctions) {
    const maxHW = Math.max(...j.arms.map(a => a.hw));
    for (const c of j.corners) {
      const { C, R, a, b, P: PP } = c, wk = a.info.walk;
      const Ta = [j.x + a.dx * c.ta - a.dz * a.hw, j.z + a.dz * c.ta + a.dx * a.hw], Tb = [j.x + b.dx * c.tb + b.dz * b.hw, j.z + b.dz * c.tb - b.dx * b.hw];
      const a0 = Math.atan2(Ta[1] - C[1], Ta[0] - C[0]), a1 = Math.atan2(Tb[1] - C[1], Tb[0] - C[0]), dl = wrap(a1 - a0), N = 9, fan = [PP, Ta];
      const arc = []; for (let q = 0; q <= N; q++) { const an = a0 + dl * q / N; arc.push(an); }
      for (const an of arc) fan.push([C[0] + Math.cos(an) * R, C[1] + Math.sin(an) * R]);
      fan.push(Tb);
      A.fanUp(fan, Y0, ASPH);
      for (let q = 0; q < N; q++) {
        const an = arc[q], bn = arc[q + 1], Ri = R - wk;
        A.quad([C[0] + Math.cos(an) * R, YW, C[1] + Math.sin(an) * R], [C[0] + Math.cos(bn) * R, YW, C[1] + Math.sin(bn) * R], [C[0] + Math.cos(bn) * Ri, YW, C[1] + Math.sin(bn) * Ri], [C[0] + Math.cos(an) * Ri, YW, C[1] + Math.sin(an) * Ri], [0, 1, 0], WALKC);
        A.quad([C[0] + Math.cos(an) * R, YK, C[1] + Math.sin(an) * R], [C[0] + Math.cos(bn) * R, YK, C[1] + Math.sin(bn) * R], [C[0] + Math.cos(bn) * (R - 1.3), YK, C[1] + Math.sin(bn) * (R - 1.3)], [C[0] + Math.cos(an) * (R - 1.3), YK, C[1] + Math.sin(an) * (R - 1.3)], [0, 1, 0], KERBC);
      }
    }
    for (const f of j.fans) {   // outside of a bend: asphalt corner + mitred walkway
      const { a, b } = f, wk = a.info.walk, w2 = b.info.walk;
      const Pk = [j.x + a.dx * f.s - a.dz * a.hw, j.z + a.dz * f.s + a.dx * a.hw], Ka = [j.x - a.dz * a.hw, j.z + a.dx * a.hw], Kb = [j.x + b.dz * b.hw, j.z - b.dx * b.hw];
      A.quad([Pk[0], Y0, Pk[1]], [Ka[0], Y0, Ka[1]], [j.x, Y0, j.z], [Kb[0], Y0, Kb[1]], [0, 1, 0], ASPH);
      const Qa = [j.x + a.dx * f.s - a.dz * (a.hw + wk), j.z + a.dz * f.s + a.dx * (a.hw + wk)], Qb = [j.x + b.dx * f.t + b.dz * (b.hw + w2), j.z + b.dz * f.t - b.dx * (b.hw + w2)];
      // Keep the junction interior clear: no pedestrian walkway/fan is laid across this road space.
      // Corner sidewalks remain on the outer radius only.
    }
    if (j.arms.length >= 3) signals(st, j, maxHW);
    if (j.arms.length >= 3 && j.corners.length) nameBoards(st, j);
  }
}

// ---------------------------------------------------------------- overhead lane-control gantry on highways: a green lamp hangs above EVERY lane
function gantry(st, s, a, base) {
  const info = s.info, nx = -s.dz, nz = s.dx, x = s.ax + s.dx * a, z = s.az + s.dz * a, hwd = info.hw + 4, half = info.lanes / 2, medH = info.med / 2;
  for (const sd of [-1, 1]) st.inst.pole.push({ x: x + nx * sd * hwd, y: 0, z: z + nz * sd * hwd, sx: 1.2, sy: 20, sz: 1.2 });
  st.inst.beam.push({ x, y: 19, z, ry: Math.atan2(-nz, nx), sx: hwd * 2, sy: 1.1, sz: 1.1 });
  st.colliders.push({ minX: x + nx * hwd - 0.8, maxX: x + nx * hwd + 0.8, minZ: z + nz * hwd - 0.8, maxZ: z + nz * hwd + 0.8 }, { minX: x - nx * hwd - 0.8, maxX: x - nx * hwd + 0.8, minZ: z - nz * hwd - 0.8, maxZ: z - nz * hwd + 0.8 });
  for (const sd of [-1, 1]) for (let l = 0; l < half; l++) {
    const o = sd * (medH + (l + 0.5) * 12), hx = x + nx * o, hz = z + nz * o, fx = -sd * s.dx, fz = -sd * s.dz;   // lanes on the -n side travel +d and look at a head that faces -d
    head(st, hx, hz, fx, fz, -1, 0);
  }
}
function head(st, x, z, fx, fz, group, hi) {   // one signal head hanging 11.6 above the road; group -1 = static green
  const ry = Math.atan2(fx, fz), idx = st.inst.sigHead.length;
  st.inst.sigHead.push({ x, y: 11.4, z, ry, sx: 3, sy: 7.2, sz: 2 });
  st.inst.hanger.push({ x, y: 18.6, z, ry, sx: 0.5, sy: 0.7, sz: 0.5 });
  const lampIdx = [];
  for (let q = 0; q < 3; q++) { lampIdx.push(st.inst.sigLamp.length); st.inst.sigLamp.push({ x: x + fx * 1.05, y: 11.4 + 1.1 + (2 - q) * 2.1, z: z + fz * 1.05, ry, sx: 1.7, sy: 1.7, sz: 0.5, grp: group, q }); }
  return lampIdx;
}
// traffic signals: heads over every lane of every inbound approach, on a gantry beam
function signals(st, j, maxHW) {
  const ref = j.arms[0].ang, phaseOff = D.hash(Math.round(j.x), Math.round(j.z), 17) * 38, jr = { off: phaseOff, groups: [[], []], last: [-1, -1] };
  for (const a of j.arms) {
    const info = a.info, nx = -a.dz, nz = a.dx, tr = a.seg[a.end === 'A' ? 'trimA' : 'trimB'], clear = tr.clear || 60, half = Math.max(1, info.lanes / 2), medH = info.med / 2;
    let d = Math.abs(((a.ang - ref) % Math.PI + Math.PI) % Math.PI); if (d > Math.PI / 2) d = Math.PI - d;
    const grp = d < 0.5 ? 0 : 1, s = clear + 10.7;
    if (s > a.seg.len - 20) continue;
    const bx = j.x + a.dx * s, bz = j.z + a.dz * s, hwd = info.hw + 3;
    st.inst.pole.push({ x: bx + nx * hwd, y: 0, z: bz + nz * hwd, sx: 1.1, sy: 19.6, sz: 1.1 });
    st.colliders.push({ minX: bx + nx * hwd - 0.8, maxX: bx + nx * hwd + 0.8, minZ: bz + nz * hwd - 0.8, maxZ: bz + nz * hwd + 0.8 });
    const c0 = (hwd + medH) / 2, L = hwd - medH;
    st.inst.beam.push({ x: bx + nx * c0, y: 19, z: bz + nz * c0, ry: Math.atan2(-nz, nx), sx: L, sy: 1, sz: 1 });
    for (let l = 0; l < half; l++) {
      const o = medH + (l + 0.5) * 12, lamps = head(st, bx + nx * o, bz + nz * o, a.dx, a.dz, grp, 0);
      jr.groups[grp].push(lamps);
    }
  }
  st.sig.push(jr);
}
// street-name boards at the pavement corner of a junction (textures shared by name, freed with the chunk)
function nameBoards(st, j) {
  const c = j.corners[0], { a, b, C, R } = c, wk = a.info.walk;
  const dx = c.P[0] - C[0], dz = c.P[1] - C[1], l = Math.hypot(dx, dz) || 1, px = C[0] + dx / l * (R - wk * 0.5), pz = C[1] + dz / l * (R - wk * 0.5);
  st.poleRecs.push({ x: px, y: 0, z: pz, sx: 0.9, sy: 13, sz: 0.9 });
  st.colliders.push({ minX: px - 0.6, maxX: px + 0.6, minZ: pz - 0.6, maxZ: pz + 0.6 });
  const mk = (road, face, y, hwyKind) => st.boards.push({ text: roadNameAt(road.line, j.x, j.z), kind: hwyKind ? 'hwy' : 'st', x: px, y, z: pz, ry: Math.atan2(face[0], face[1]) });
  mk(b, [a.dx, a.dz], 12, b.info.hwy);          // drivers on arm a read the name of road b
  mk(a, [b.dx, b.dz], 8.2, a.info.hwy);
}

// ---------------------------------------------------------------- bus stop with parking
// Both walkways get a shelter (double-sided stop). Beside each shelter, on the lot-side edge of the walkway, sits a painted apron:
// 5 car bays (perpendicular) + 3 articulated-vehicle bays (parallel, 58 x 10), plus a yellow BUS box on the kerb lane.
function busStop(st, s, s0, hw, walk, pt) {
  const { A, P, S, inst, colliders } = st, nx = -s.dz, nz = s.dx, dx = s.dx, dz = s.dz;
  const CAR_W = 7.4, CAR_D = 16, ART_L = 58, ART_W = 10, GAPS = 3;
  const carEnd = s0 + 5 * CAR_W, shel = carEnd + 14, artStart = shel + 14, end = artStart + 3 * (ART_L + GAPS);
  st.busZone = st.busZone || []; st.busZone.push({ seg: s, s0, s1: end });
  const base = hw + walk, W = (sv, o) => [s.ax + dx * sv + nx * o, s.az + dz * sv + nz * o];
  const q4 = (mb, a, b, o0, o1, y, col) => { const p0 = W(a, o0), p1 = W(b, o0), p2 = W(b, o1), p3 = W(a, o1); mb.quad([p0[0], y, p0[1]], [p1[0], y, p1[1]], [p2[0], y, p2[1]], [p3[0], y, p3[1]], [0, 1, 0], col); };
  for (const sd of [1, -1]) {
    const o0 = sd * base, o1 = sd * (base + CAR_D);
    q4(A, s0 - 2, end + 2, o0, o1, YA, APRON);                                     // apron asphalt
    for (let i = 0; i <= 5; i++) { const a = s0 + i * CAR_W; q4(P, a - 0.25, a + 0.25, o0, o1, YP + 0.02, WHITE); }
    q4(P, s0, carEnd, sd * (base + CAR_D - 0.5), sd * (base + CAR_D), YP + 0.02, WHITE);
    for (let i = 0; i < 3; i++) {                                                   // articulated bays: 58 x 10 outlines, centred in the 16-deep apron
      const a = artStart + i * (ART_L + GAPS), b = a + ART_L, oa = base + 3, ob = base + 3 + ART_W;
      q4(P, a, b, sd * oa, sd * (oa + 0.5), YP + 0.02, YEL); q4(P, a, b, sd * (ob - 0.5), sd * ob, YP + 0.02, YEL);
      q4(P, a, a + 0.5, sd * oa, sd * ob, YP + 0.02, YEL); q4(P, b - 0.5, b, sd * oa, sd * ob, YP + 0.02, YEL);
    }
    // yellow bus box on the kerb lane + shelter on the walkway
    const bb0 = shel - 17, bb1 = shel + 17, bo = hw - 8.5;
    q4(P, bb0, bb1, sd * bo, sd * (bo + 0.5), YP + 0.02, YEL); q4(P, bb0, bb1, sd * (hw - 0.9), sd * (hw - 0.4), YP + 0.02, YEL);
    q4(P, bb0, bb0 + 0.5, sd * bo, sd * (hw - 0.4), YP + 0.02, YEL); q4(P, bb1 - 0.5, bb1, sd * bo, sd * (hw - 0.4), YP + 0.02, YEL);
    const cx = s.ax + dx * shel + nx * sd * (base - walk * 0.63), cz = s.az + dz * shel + nz * sd * (base - walk * 0.63);
    orientedBox(S, cx, cz, dx, dz, 11.3, 3.8, 17.88, 18.33, [0.18, 0.5, 0.78]);                         // roof
    orientedBox(S, cx + nx * sd * 2.6, cz + nz * sd * 2.6, dx, dz, 11.3, 0.25, 0.3, 17.88, [0.55, 0.75, 0.85]);   // glass back
    for (const e of [-10.8, 10.8]) orientedBox(S, cx + dx * e, cz + dz * e, dx, dz, 0.25, 3.8, 0.3, 17.88, [0.3, 0.32, 0.35]);   // end posts
    orientedBox(S, cx + nx * sd * 1.2, cz + nz * sd * 1.2, dx, dz, 3.5, 0.9, 0.3, 2.3, [0.45, 0.3, 0.18]);   // bench
    colliders.push({ minX: cx - 12, maxX: cx + 12, minZ: cz - 12, maxZ: cz + 12, sh: 1 });
    inst.sign[SIGN_CELLS.bus].push({ x: cx + dx * 10, y: 16.8, z: cz + dz * 10, ry: Math.atan2(-sd * nx, -sd * nz) * 0 + Math.atan2(-dx, -dz), pole: true });
  }
}
