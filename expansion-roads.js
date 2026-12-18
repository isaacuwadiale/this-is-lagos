// This Is Lagos - EXPANSION road builder: everything on and beside the road for one chunk.
import * as D from './expansion-data.js';
import { SIGN_CELLS } from './expansion-gfx.js';

export const ASPH = [0.19, 0.2, 0.215], WALKC = [0.62, 0.635, 0.65], KERBC = [0.83, 0.83, 0.81], MEDC = [0.27, 0.42, 0.23], APRON = [0.235, 0.245, 0.255];
export const WHITE = [0.96, 0.95, 0.9], YEL = [0.95, 0.78, 0.2], CONC = [0.6, 0.61, 0.62], DARK = [0.12, 0.13, 0.15];
const CAR_W = 7.4, ART_L = 58, GAPS = 3;   // bus-stop bay sizes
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

  // geometry of one bus stop along a segment: car bays, shelter, articulated-vehicle bays (stations along the segment)
  const busZoneOf = s0 => { const carEnd = s0 + 5 * CAR_W, shel = carEnd + 14, artStart = shel + 14, end = artStart + 3 * (ART_L + GAPS); return { s0, carEnd, shel, artStart, end, s1: end }; };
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
    // NO raised walkways or kerbs on the ground: the road edge is open, so vehicles reach every driveway and car park freely.
    // Bridges and flyovers keep a flat deck shoulder between the carriageway and the parapet (the deck needs a surface there).
    if (anyElev) {
      const inSpan = sv => { const x = s.ax + s.dx * sv, z = s.az + s.dz * sv; for (const sp of spans) { const q = D.spanLocal(sp, x, z); if (q.s >= 0 && q.s <= sp.len) return true; } return false; };
      for (const side of [1, -1]) for (let q = 0; q < all.length - 1; q++) {
        const a = all[q], b = all[q + 1]; if (!inSpan((a + b) / 2)) continue;
        const ea = elev(a), eb = elev(b), wa = hwAt(a), wb = hwAt(b);
        A.quad(pt(a, side * wa, YW + ea), pt(b, side * wb, YW + eb), pt(b, side * (wb + walk), YW + eb), pt(a, side * (wa + walk), YW + ea), [0, 1, 0], ASPH);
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
      // Direction arrows: RIGHT-hand traffic. n = (-dz, dx) points to the RIGHT of +d, so +d traffic keeps to the +n half
      // and -d traffic to the -n half. Keep arrows out of junction clear zones.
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
          arrow(a, laneOff, 1); arrow(a, -laneOff, -1);
        }
      }
    }
    // zebra + stop line at each signalised end
    for (const end of ['A', 'B']) {
      const r = s[end]; if (!r.j) continue;
      const c = end === 'A' ? cA : cB, sg = end === 'A' ? 1 : -1;   // station direction away from the junction
      const at = d => end === 'A' ? c + d : len - (c + d);
      const inb = end === 'A' ? -1 : 1;   // right-hand traffic: inbound lanes lie on this side of the segment normal
      for (let o = -hw + 1.5; o < hw - 1; o += 4) { if (info.med && Math.abs(o) < medH + 1) continue; const a = at(2), b = at(8); P.quad(pt(Math.min(a, b), o - 0.9, YP + elev(Math.min(a, b))), pt(Math.max(a, b), o - 0.9, YP + elev(Math.max(a, b))), pt(Math.max(a, b), o + 0.9, YP + elev(Math.max(a, b))), pt(Math.min(a, b), o + 0.9, YP + elev(Math.min(a, b))), [0, 1, 0], WHITE); }
      const sl = at(10.2), sl2 = at(11.6), lo = Math.min(sl, sl2), hi = Math.max(sl, sl2);
      P.quad(pt(lo, inb * (medH + 0.3), YP), pt(hi, inb * (medH + 0.3), YP), pt(hi, inb * (hw - 0.3), YP), pt(lo, inb * (hw - 0.3), YP), [0, 1, 0], WHITE);
    }

    // ------------------------------------------------------------ bus stop decision (made first so furniture keeps out of its bays)
    const usable = len - Math.max(cA, 0) - Math.max(cB, 0) - 30;
    const tramFree = () => { for (let a = 0; a < len; a += 30) { if (D.tramDist(s.ax + s.dx * a, s.az + s.dz * a) < D.TRAM.CLEAR + 30) return false; } return true; };
    let stop = null;
    if (!anyElev && !taper && usable >= 255 && D.hash(s.e.i, s.e.k, s.ta * 100 | 0, 55) < 0.62 && tramFree()) {
      const s0 = Math.max(cA, 6) + 20, z = busZoneOf(s0);
      let clear = true;   // the whole bay apron must lie on free ground (no other road, no tram)
      for (const sd of [1, -1]) for (const a of [z.s0, (z.s0 + z.s1) / 2, z.s1]) for (const o of [hw + 1, hw + 18]) { const x = s.ax + s.dx * a + nx * sd * o, zz = s.az + s.dz * a + nz * sd * o; if (D.onRoad(x, zz, 2, s.line)) clear = false; }
      if (clear) { stop = z; st.busZone = st.busZone || []; st.busZone.push({ seg: s, s0: z.s0, s1: z.s1 }); }
    }
    const inStop = a => stop && a > stop.s0 - 6 && a < stop.s1 + 6;

    // ------------------------------------------------------------ furniture along the road (right-hand traffic)
    const lo = Math.max(cA, 10) + 12, hi = len - Math.max(cB, 10) - 12;
    if (hi - lo > 30 && !anyElev) {
      // street lamps: both verge edges (staggered); highways: double-arm lamps on the median. Nothing is placed on another road.
      const spacing = 64, off = hw + walk - 2.6;
      let flip = 0;
      for (let a = lo + 6; a < hi; a += spacing, flip++) {
        if (inStop(a)) continue;
        const lamp = (o, dirx, dirz, arms) => {
          const x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
          if (D.tramDist(x, z) < D.TRAM.HALF + 6 || D.onRoad(x, z, 2.5, s.line)) return;
          inst.pole.push({ x, y: 0, z, sx: 0.9, sy: 31.5, sz: 0.9 });
          for (const [ux, uz, L] of arms) { const ry = Math.atan2(-uz, ux); inst.arm.push({ x: x + ux * L / 2, y: 30.9, z: z + uz * L / 2, ry, sx: L, sy: 0.55, sz: 0.55 }); inst.head.push({ x: x + ux * (L - 1), y: 30.4, z: z + uz * (L - 1), ry, sx: 3.2, sy: 0.7, sz: 1.6 }); }
          colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: z - 0.6, maxZ: z + 0.6 });
        };
        if (info.hwy) lamp(0, 0, 0, [[nx, nz, 10], [-nx, -nz, 10]]);
        else { const sd = flip % 2 ? 1 : -1; lamp(sd * off, 0, 0, [[-sd * nx, -sd * nz, 8]]); }
      }
      // sparse roadside trees: outer edge of the verge, well apart, never in a bus-stop bay, on a road or on the tram line
      for (let a = lo + 30, k = 0; a < hi - 20; a += 90 + 60 * D.hash(s.e.i, s.e.k, k, 5), k++) {
        if (D.hash(s.e.i, s.e.k, k, 6) < 0.45) continue;
        const sd = D.hash(s.e.i, s.e.k, k, 7) < 0.5 ? 1 : -1, o = sd * (hw + walk - 1.4), x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
        if (inStop(a)) continue;
        if (D.tramDist(x, z) < D.TRAM.HALF + 8 || D.onRoad(x, z, 2.5, s.line)) continue;
        const pl = D.hash(s.e.i, s.e.k, k, 8) < 0.55;
        (pl ? inst.palm : inst.tree).push({ x, y: 0, z, ry: D.hash(s.e.i, s.e.k, k, 9) * 6.28, sx: 0.85 + 0.35 * D.hash(s.e.i, k, 3, 1), sy: 0.85 + 0.45 * D.hash(s.e.i, k, 3, 2), sz: 0.85 + 0.35 * D.hash(s.e.i, k, 3, 1), r: 0.85 + 0.25 * D.hash(s.e.k, k, 4), g: 0.9 + 0.2 * D.hash(s.e.k, k, 5), b: 0.85 + 0.2 * D.hash(s.e.i, k, 6) });
        colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7 });
      }
      // Signs stand on the RIGHT-hand kerb of the traffic they speak to and face it.
      //   +d traffic keeps to the +n side and drives toward end B; -d traffic keeps to the -n side and drives toward end A.
      // Speed limits come just after a junction; junction / pedestrian warnings come just before the junction the traffic approaches.
      const cell = SIGN_CELLS['s' + info.speed], so = hw + walk - 3.4;
      const signAt = (a, sd, c, fdx, fdz) => {
        if (inStop(a)) return;
        const x = s.ax + s.dx * a + nx * sd * so, z = s.az + s.dz * a + nz * sd * so;
        if (D.tramDist(x, z) < D.TRAM.HALF + 6 || D.onRoad(x, z, 2, s.line)) return;
        inst.sign[c].push({ x, y: 8.4, z, ry: Math.atan2(fdx, fdz), pole: true });
        colliders.push({ minX: x - 0.5, maxX: x + 0.5, minZ: z - 0.5, maxZ: z + 0.5 });
      };
      signAt(lo + 20, 1, cell, -s.dx, -s.dz);             // +d traffic, just after junction A: right kerb = +n, sign faces -d
      signAt(hi - 20, -1, cell, s.dx, s.dz);              // -d traffic, just after junction B: right kerb = -n, sign faces +d
      if (s.B.j && hi - lo > 120 && D.hash(s.e.i, s.e.k, 42) < 0.7) signAt(hi - 70, 1, SIGN_CELLS.junction, -s.dx, -s.dz);   // +d traffic approaching B
      if (s.A.j && hi - lo > 120 && D.hash(s.e.i, s.e.k, 41) < 0.7) signAt(lo + 70, -1, SIGN_CELLS.junction, s.dx, s.dz);    // -d traffic approaching A
      if (s.B.j && hi - lo > 80) signAt(hi - 46, 1, SIGN_CELLS.ped, -s.dx, -s.dz);
      if (s.A.j && hi - lo > 80) signAt(lo + 46, -1, SIGN_CELLS.ped, s.dx, s.dz);
      if (info.hwy && D.hash(s.e.i, s.e.k, 43) < 0.6 && hi - lo > 140) gantry(st, s, (lo + hi) / 2, elev(0));
    }
    if (stop) busStop(st, s, stop, hw, walk, pt);
  }

  // ---------------------------------------------------------------- junctions: rounded corners (articulated-vehicle friendly), signals, name signs
  for (const j of net.junctions) {
    const maxHW = Math.max(...j.arms.map(a => a.hw));
    for (const c of j.corners) {
      const { C, R, a, b, P: PP } = c;
      const Ta = [j.x + a.dx * c.ta - a.dz * a.hw, j.z + a.dz * c.ta + a.dx * a.hw], Tb = [j.x + b.dx * c.tb + b.dz * b.hw, j.z + b.dz * c.tb - b.dx * b.hw];
      const a0 = Math.atan2(Ta[1] - C[1], Ta[0] - C[0]), a1 = Math.atan2(Tb[1] - C[1], Tb[0] - C[0]), dl = wrap(a1 - a0), N = 9, fan = [PP, Ta];
      const arc = []; for (let q = 0; q <= N; q++) { const an = a0 + dl * q / N; arc.push(an); }
      for (const an of arc) fan.push([C[0] + Math.cos(an) * R, C[1] + Math.sin(an) * R]);
      fan.push(Tb);
      A.fanUp(fan, Y0, ASPH);
      // (no walkway / kerb arc: the corner is plain asphalt, nothing raised runs into the junction)
    }
    for (const f of j.fans) {   // outside of a bend: asphalt corner + mitred walkway
      const { a, b } = f;
      const Pk = [j.x + a.dx * f.s - a.dz * a.hw, j.z + a.dz * f.s + a.dx * a.hw], Ka = [j.x - a.dz * a.hw, j.z + a.dx * a.hw], Kb = [j.x + b.dz * b.hw, j.z - b.dx * b.hw];
      A.quad([Pk[0], Y0, Pk[1]], [Ka[0], Y0, Ka[1]], [j.x, Y0, j.z], [Kb[0], Y0, Kb[1]], [0, 1, 0], ASPH);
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
    const o = sd * (medH + (l + 0.5) * 12), hx = x + nx * o, hz = z + nz * o, fx = -sd * s.dx, fz = -sd * s.dz;   // right-hand traffic: lanes on the +n side travel +d, and look at a head that faces -d
    head(st, hx, hz, fx, fz, -1, 0);
  }
}
function head(st, x, z, fx, fz, group, hi) {   // one signal head hanging 11.6 above the road; group -1 = static green
  const ry = Math.atan2(fx, fz), idx = st.inst.sigHead.length;
  st.inst.sigHead.push({ x, y: 20.9, z, ry, sx: 3, sy: 7.2, sz: 2 });
  st.inst.hanger.push({ x, y: 28.1, z, ry, sx: 0.5, sy: 0.7, sz: 0.5 });
  const lampIdx = [];
  for (let q = 0; q < 3; q++) { lampIdx.push(st.inst.sigLamp.length); st.inst.sigLamp.push({ x: x + fx * 1.05, y: 20.9 + 1.1 + (2 - q) * 2.1, z: z + fz * 1.05, ry, sx: 1.7, sy: 1.7, sz: 0.5, grp: group, q }); }
  return lampIdx;
}
// traffic signals: heads over every lane of every inbound approach, on a gantry beam.
// RIGHT-hand traffic: an arm points away from the junction (direction a), inbound traffic drives -a on the right of its own direction,
// which is the -n side of the arm (n = (-dz, dx)). So the pole, the beam and the heads are all on the -n side, over the inbound lanes.
function signals(st, j, maxHW) {
  const ref = j.arms[0].ang, phaseOff = D.hash(Math.round(j.x), Math.round(j.z), 17) * 38, jr = { off: phaseOff, groups: [[], []], last: [-1, -1] };
  for (const a of j.arms) {
    const info = a.info, nx = -a.dz, nz = a.dx, tr = a.seg[a.end === 'A' ? 'trimA' : 'trimB'], clear = tr.clear || 60, half = Math.max(1, info.lanes / 2), medH = info.med / 2;
    let d = Math.abs(((a.ang - ref) % Math.PI + Math.PI) % Math.PI); if (d > Math.PI / 2) d = Math.PI - d;
    const grp = d < 0.5 ? 0 : 1, hwd = info.hw + 3;
    // gantry station: just beyond the stop line; if the pole would stand on another road, slide the gantry upstream until it is clear
    let s = clear + 10.7, px = 0, pz = 0, bx = 0, bz = 0, found = false;
    for (let step = 0; step < 6 && s <= a.seg.len - 6; step++, s += 10) {
      bx = j.x + a.dx * s; bz = j.z + a.dz * s; px = bx - nx * hwd; pz = bz - nz * hwd;
      if (!D.onRoad(px, pz, 2, a.seg.line)) { found = true; break; }
    }
    if (!found) continue;                                  // (only links too short to hold a gantry: the neighbouring junction's lights govern them)
    st.inst.pole.push({ x: px, y: 0, z: pz, sx: 1.1, sy: 29.4, sz: 1.1 });
    st.colliders.push({ minX: px - 0.8, maxX: px + 0.8, minZ: pz - 0.8, maxZ: pz + 0.8 });
    const c0 = (hwd + medH) / 2, L = hwd - medH;
    st.inst.beam.push({ x: bx - nx * c0, y: 28.5, z: bz - nz * c0, ry: Math.atan2(-nz, nx), sx: L, sy: 1, sz: 1 });
    for (let l = 0; l < half; l++) {
      const o = -(medH + (l + 0.5) * 12), lamps = head(st, bx + nx * o, bz + nz * o, a.dx, a.dz, grp, 0);
      jr.groups[grp].push(lamps);
    }
  }
  st.sig.push(jr);
}
// street-name boards at the pavement corner of a junction (textures shared by name, freed with the chunk)
function nameBoards(st, j) {
  // the first corner whose pole stands clear of every road (at shallow merge angles a corner can lie inside the other carriageway)
  for (const c of j.corners) {
    const { a, b, C, R } = c, wk = a.info.walk;
    const dx = c.P[0] - C[0], dz = c.P[1] - C[1], l = Math.hypot(dx, dz) || 1, px = C[0] + dx / l * (R - wk * 0.5), pz = C[1] + dz / l * (R - wk * 0.5);
    if (D.onRoad(px, pz, 1.5)) continue;
    st.poleRecs.push({ x: px, y: 0, z: pz, sx: 0.9, sy: 13, sz: 0.9 });
    st.colliders.push({ minX: px - 0.6, maxX: px + 0.6, minZ: pz - 0.6, maxZ: pz + 0.6 });
    const mk = (road, face, y, hwyKind) => st.boards.push({ text: roadNameAt(road.line, j.x, j.z), kind: hwyKind ? 'hwy' : 'st', x: px, y, z: pz, ry: Math.atan2(face[0], face[1]) });
    mk(b, [a.dx, a.dz], 12, b.info.hwy);          // drivers on arm a read the name of road b
    mk(a, [b.dx, b.dz], 8.2, a.info.hwy);
    return;
  }
}

// ---------------------------------------------------------------- bus stop with parking
// Both sides get a shelter (double-sided stop). The painted apron (5 car bays + 3 articulated-vehicle bays) now starts directly at the
// carriageway edge: no walkway or kerb in between, so any vehicle can drive straight in. The shelter stands between the car bays and the
// articulated bays, 5 units off the road. A yellow BUS box marks the kerb lane (the right-hand lane of the traffic that uses this side).
// Collision is a thin wall + bench + posts that follow the shelter's real footprint (it used to be an invisible 24 x 24 box reaching into the road).
function busStop(st, s, z, hw, walk, pt) {
  const { A, P, S, inst, colliders } = st, nx = -s.dz, nz = s.dx, dx = s.dx, dz = s.dz;
  const CAR_D = 16, ART_W = 10, { s0, carEnd, shel, artStart } = z;
  const base = hw, W = (sv, o) => [s.ax + dx * sv + nx * o, s.az + dz * sv + nz * o];
  const q4 = (mb, a, b, o0, o1, y, col) => { const p0 = W(a, o0), p1 = W(b, o0), p2 = W(b, o1), p3 = W(a, o1); mb.quad([p0[0], y, p0[1]], [p1[0], y, p1[1]], [p2[0], y, p2[1]], [p3[0], y, p3[1]], [0, 1, 0], col); };
  // an oriented box becomes a short chain of small axis-aligned colliders that hug its footprint
  const wall = (cx, cz, hl, hwid, tag) => { const r = Math.max(hwid, 0.9) + 0.2; for (let e = -hl; e <= hl + 0.01; e += r * 1.4) { const x = cx + dx * e, zz = cz + dz * e; colliders.push({ minX: x - r, maxX: x + r, minZ: zz - r, maxZ: zz + r, sh: tag || 1 }); } };
  for (const sd of [1, -1]) {
    const o0 = sd * base, o1 = sd * (base + CAR_D);
    q4(A, s0 - 2, z.end + 2, o0, o1, YA, APRON);                                   // apron asphalt, flush with the road edge
    for (let i = 0; i <= 5; i++) { const a = s0 + i * CAR_W; q4(P, a - 0.25, a + 0.25, o0, o1, YP + 0.02, WHITE); }
    q4(P, s0, carEnd, sd * (base + CAR_D - 0.5), sd * (base + CAR_D), YP + 0.02, WHITE);
    for (let i = 0; i < 3; i++) {                                                   // articulated bays: 58 x 10 outlines
      const a = artStart + i * (ART_L + GAPS), b = a + ART_L, oa = base + 3, ob = base + 3 + ART_W;
      q4(P, a, b, sd * oa, sd * (oa + 0.5), YP + 0.02, YEL); q4(P, a, b, sd * (ob - 0.5), sd * ob, YP + 0.02, YEL);
      q4(P, a, a + 0.5, sd * oa, sd * ob, YP + 0.02, YEL); q4(P, b - 0.5, b, sd * oa, sd * ob, YP + 0.02, YEL);
    }
    const bb0 = shel - 17, bb1 = shel + 17, bo = hw - 8.5;                          // yellow bus box on the kerb lane
    q4(P, bb0, bb1, sd * bo, sd * (bo + 0.5), YP + 0.02, YEL); q4(P, bb0, bb1, sd * (hw - 0.9), sd * (hw - 0.4), YP + 0.02, YEL);
    q4(P, bb0, bb0 + 0.5, sd * bo, sd * (hw - 0.4), YP + 0.02, YEL); q4(P, bb1 - 0.5, bb1, sd * bo, sd * (hw - 0.4), YP + 0.02, YEL);
    const so = hw + walk * 0.37, cx = s.ax + dx * shel + nx * sd * so, cz = s.az + dz * shel + nz * sd * so;   // shelter centre: 5.2 off the road edge
    orientedBox(S, cx, cz, dx, dz, 11.3, 3.8, 17.88, 18.33, [0.18, 0.5, 0.78]);                         // roof (high above everything: no collision)
    orientedBox(S, cx + nx * sd * 2.6, cz + nz * sd * 2.6, dx, dz, 11.3, 0.25, 0.3, 17.88, [0.55, 0.75, 0.85]);   // glass back (on the far side from the road)
    for (const e of [-10.8, 10.8]) orientedBox(S, cx + dx * e, cz + dz * e, dx, dz, 0.25, 3.8, 0.3, 17.88, [0.3, 0.32, 0.35]);   // end posts
    orientedBox(S, cx + nx * sd * 1.2, cz + nz * sd * 1.2, dx, dz, 3.5, 0.9, 0.3, 2.3, [0.45, 0.3, 0.18]);   // bench
    wall(cx + nx * sd * 2.6, cz + nz * sd * 2.6, 11.3, 0.25);                       // glass back wall
    wall(cx + nx * sd * 1.2, cz + nz * sd * 1.2, 3.5, 0.9);                          // bench
    for (const e of [-10.8, 10.8]) for (const o of [-3.5, 3.5]) { const x = cx + dx * e + nx * sd * o, zz = cz + dz * e + nz * sd * o; colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: zz - 0.6, maxZ: zz + 0.6, sh: 1 }); }   // posts
    // stop sign at the UPSTREAM end of the shelter, facing the traffic of this side (+n side serves +d traffic, -n side serves -d traffic)
    inst.sign[SIGN_CELLS.bus].push({ x: cx - sd * dx * 10, y: 16.8, z: cz - sd * dz * 10, ry: Math.atan2(-sd * dx, -sd * dz), pole: true });
  }
}
