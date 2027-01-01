// This Is Lagos - EXPANSION road builder: everything on and beside the road for one chunk.
import * as D from './expansion-data.js';
import { SIGN_CELLS } from './expansion-gfx.js';

export const ASPH = [0.03, 0.038, 0.036], WALKC = [0.62, 0.635, 0.65], KERBC = [0.83, 0.83, 0.81], MEDC = [0.27, 0.42, 0.23], APRON = [0.03, 0.038, 0.036];
export const BRICK = [0.392, 0.06, 0.028];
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

export function shelterStops(s) {   // where the shelter pairs of a road segment stand (used by the road builder and the buses)
  const info = s.info, hw = info.hw, len = s.len, nx = -s.dz, nz = s.dx;
  const spans = D.spansOnLine(s.line), elev = sv => spans.length ? D.elevOnLine(s.line, s.ax + s.dx * sv, s.az + s.dz * sv) : 0;
  const end = (r, tr) => r.j ? (tr.clear || 60) : r.ring ? r.ringClear : r.gate ? 6 : r.cap ? 10 : 0;
  const cA = end(s.A, s.trimA), cB = end(s.B, s.trimB), tiny = len < 80, gateA = !!s.A.gate, gateB = !!s.B.gate;
    const stops = [];
    // EVERY road (2-lane, 4-lane, highways, roads with flyovers / bridges / gateway tapers) gets a shelter pair at the old-city spacing of 630 units.
    // The old whole-segment bans (any bridge, any taper, any tram nearby) removed almost every highway shelter; now each 630-unit target is checked
    // on its own: level ground, full road width, clear of trams / decks / other roads. A target that fails slides along the road to the nearest legal spot.
    if (!tiny) {
      const g0 = s.ax * s.dx + s.az * s.dz;
      let lo = Math.max(cA, 10) + 40, hi = len - Math.max(cB, 10) - 40;   // behind the stop line, so a bus reaches the shelter before the light
      const gateLo = gateA ? 140 : 0, gateHi = gateB ? len - 140 : len;   // keep the shelter off the narrowing gateway taper
      const legal = a => {
        if (a < Math.max(lo, gateLo + 22) || a > Math.min(hi, gateHi - 22)) return false;
        for (let e = -20; e <= 20.1; e += 5) if (elev(a + e) > 0.01) return false;      // level ground only (not on a bridge / flyover ramp)
        for (const sd of [1, -1]) for (const e of [-18, -12, 0, 12, 18]) for (const o of [hw + 1, hw + 6, hw + 12]) {
          const x = s.ax + s.dx * (a + e) + nx * sd * o, zz = s.az + s.dz * (a + e) + nz * sd * o;
          if (D.onRoad(x, zz, 2, s.line)) return false;                                   // never on another road
          if (D.tramDist(x, zz) < D.TRAM.HALF + 14) return false;                         // never on the tram corridor
          if (D.decksAt(x, zz)) return false;                                              // never under a flyover / bridge deck
        }
        return true;
      };
      for (const M of [40, 24]) {
      lo = Math.max(cA, 10) + M; hi = len - Math.max(cB, 10) - M;
      if (stops.length) break;   // a road too short for 40 keeps its shelter where it was
      if (hi > lo) for (let T = 315 + Math.ceil((g0 - 70 - 315) / 630) * 630; T < g0 + len + 70; T += 630) {
        const a0 = Math.max(lo, Math.min(hi, T - g0));
        let a = null;
        for (const d of [0, 10, -10, 22, -22, 36, -36, 54, -54, 80, -80, 110, -110, 150, -150, 200, -200, 260, -260, 320, -320]) { const q = a0 + d; if (legal(q)) { a = q; break; } }
        if (a === null) continue;
        if (stops.some(z => Math.abs(z.shel - a) < 60)) continue;
        const z = { shel: a, s0: a - 17, s1: a + 17 }; stops.push(z);
      }
      }
    }
    return stops;
}
// ---------------------------------------------------------------- junction lamps
// One tall lamp (50 % taller, head twice as big) wherever roads meet. It stands off the carriageway, as close to the centre as it can, and faces it.
const JUNC_H = 37.8 * 1.5;
export function junctionLamp(st, x, z, arms) {
  if (arms.length < 2 || (arms.length === 2 && arms[0].dx * arms[1].dx + arms[0].dz * arms[1].dz < -0.94)) return;   // a road simply carrying on is not a junction
  const angles = arms.map(a => Math.atan2(a.dz, a.dx)).sort((a, b) => a - b);
  let best = null;
  angles.forEach((a, i) => {   // look outward between each pair of neighbouring roads
    const next = i + 1 < angles.length ? angles[i + 1] : angles[0] + 2 * Math.PI, mid = (a + next) / 2, ux = Math.cos(mid), uz = Math.sin(mid);
    for (let d = 8; d <= 180 && (!best || d < best.d); d += 3) {
      const px = x + ux * d, pz = z + uz * d;
      if (D.onRoad(px, pz, 4) || D.tramDist(px, pz) < D.TRAM.HALF + 6) continue;
      if (D.SPANS.some(sp => { const q = D.spanLocal(sp, px, pz); return q.s >= 0 && q.s <= sp.len && Math.abs(q.o) < sp.hwid + 6; })) continue;   // not under or through a deck
      best = { d, ux, uz }; break;
    }
  });
  if (!best) return;
  const px = x + best.ux * best.d, pz = z + best.uz * best.d, L = Math.min(26, best.d * 0.6), ux = -best.ux, uz = -best.uz, ry = Math.atan2(-uz, ux);
  st.inst.lampPole.push({ x: px, y: 0, z: pz, sx: 1.4, sy: JUNC_H, sz: 1.4 });
  st.inst.lampArm.push({ x: px, y: JUNC_H - 0.6, z: pz, ry, sx: L, sy: 1.3, sz: 1.3 });
  st.inst.junctionHead.push({ x: px + ux * L, y: JUNC_H - 1.1, z: pz + uz * L, ry, rz: 0.12, sx: 10.8, sy: 2.2, sz: 4.8,
    tx: x, tz: z, tr: Math.max(42, Math.min(90, Math.max(...arms.map(a => a.hw)) * 1.7)) });   // where its light falls
  st.colliders.push({ minX: px - 0.9, maxX: px + 0.9, minZ: pz - 0.9, maxZ: pz + 0.9 });
}
export function buildRoads(st, net) {
  const { A, P, S, inst, colliders } = st;
  const sigHash = (a, b) => D.hash(a, b, 99);

  // geometry of one bus stop along a segment: car bays, shelter, articulated-vehicle bays (stations along the segment)
  const busZoneOf = s0 => { const carEnd = s0 + 5 * CAR_W, shel = carEnd + 14, artStart = shel + 14, end = artStart + 3 * (ART_L + GAPS); return { s0, carEnd, shel, artStart, end, s1: end }; };
  function ln(P, x0, z0, x1, z1, w, col) { const dx = x1 - x0, dz = z1 - z0, L = Math.hypot(dx, dz) || 1, lx = -dz / L, lz = dx / L, nx = lx * w / 2, nz = lz * w / 2, hw = w / 2; P.quad([x0 - nx, YP, z0 - nz], [x1 - nx, YP, z1 - nz], [x1 + nx, YP, z1 + nz], [x0 + nx, YP, z0 + nz], [0, 1, 0], col, null, [[-lx, -lz, hw], [-lx, -lz, hw], [lx, lz, hw], [lx, lz, hw]]); }
// Lane guidance through a junction: the road's centre line and lane dashes carry straight on between the stop lines, and a yellow box marks real crossroads.
function junctionPaint(P, j) {
  const clr = a => (a.seg['trim' + a.end] && a.seg['trim' + a.end].clear) || 60, arms = j.arms, pairs = [];
  const rank = a => (a.hwy ? 1000 : 0) + a.hw * 10 + ((a.info && a.info.lanes) || 2);
  for (let i = 0; i < arms.length; i++) for (let k = i + 1; k < arms.length; k++) {
    const a = arms[i], b = arms[k];
    if (a.dx * b.dx + a.dz * b.dz > -0.94) continue;
    pairs.push({ a, b, r: Math.min(rank(a), rank(b)) });
  }
  // Where two roads cross, only the MAIN road keeps its centre / lane lines through the junction; the other road's paint stops at its stop line.
  // Roads of equal rank are light-controlled: neither runs through, and the yellow box marks the junction instead.
  let draw = pairs, box = false;
  if (pairs.length >= 2) {
    const best = Math.max(...pairs.map(q => q.r)), top = pairs.filter(q => q.r === best);
    if (top.length === 1) draw = top; else { draw = []; box = true; }
  }
  for (const { a, b } of draw) {
    const ci = clr(a), ck = clr(b), x0 = j.x + a.dx * ci, z0 = j.z + a.dz * ci, x1 = j.x + b.dx * ck, z1 = j.z + b.dz * ck, L = Math.hypot(x1 - x0, z1 - z0);
    if (L < 4) continue;
    const ux = (x1 - x0) / L, uz = (z1 - z0) / L, nx = -uz, nz = ux, hw = Math.min(a.hw, b.hw), lanes = Math.min((a.info && a.info.lanes) || 2, (b.info && b.info.lanes) || 2);
    const off = (o, c0, c1, w, col) => ln(P, x0 + nx * o + ux * c0, z0 + nz * o + uz * c0, x0 + nx * o + ux * c1, z0 + nz * o + uz * c1, w, col);
    if (lanes >= 4) { off(-0.8, 0, L, 0.55, YEL); off(0.8, 0, L, 0.55, YEL); for (const sg of [1, -1]) for (let q = 2; q + 4 <= L; q += 14) off(sg * 12, q, q + 4, 0.5, WHITE); }
    else for (let q = 2; q + 8 <= L; q += 16) off(0, q, q + 8, 0.55, YEL);
  }
  if (box && arms.length === 4 && pairs.length >= 2) {   // yellow box on a real crossroads of equal roads (roads crossing near a right angle)
    const p1 = [pairs[0].a, pairs[0].b], p2 = [pairs[1].a, pairs[1].b], u = p1[0], v = p2[0];
    if (Math.abs(u.dx * v.dx + u.dz * v.dz) < 0.35) {
      const ex = Math.min(p2[0].hw, p2[1].hw) - 1, ez = Math.min(p1[0].hw, p1[1].hw) - 1, t = 0.3, nx = -u.dz, nz = u.dx;
      const c = (a, b) => [j.x + u.dx * a + nx * b, j.z + u.dz * a + nz * b];
      const k = [c(-ex, -ez), c(ex, -ez), c(ex, ez), c(-ex, ez)];
      for (let i = 0; i < 4; i++) ln(P, k[i][0], k[i][1], k[(i + 1) % 4][0], k[(i + 1) % 4][1], t, YEL);
      ln(P, k[0][0], k[0][1], k[2][0], k[2][1], t, YEL); ln(P, k[1][0], k[1][1], k[3][0], k[3][1], t, YEL);
    }
  }
}
// one street lamp: a slim pole with a curved arm and white head for each direction it serves
function lampAssembly(inst, x, y, z, arms) {
  inst.lampPole.push({ x, y, z, sx: 0.9, sy: 37.8, sz: 0.9 });
  for (const [ux, uz, L] of arms) {
    const ry = Math.atan2(-uz, ux);
    inst.lampArm.push({ x, y: y + 37.2, z, ry, sx: L, sy: 1, sz: 1 });
    inst.head.push({ x: x + ux * L, y: y + 36.7 + L / 1000, z: z + uz * L, ry, rz: 0.12, sx: 5.4, sy: 1.1, sz: 2.4 });
  }
}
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
    const endClear = (r, tr) => r.j ? (tr.clear || 60) : r.ring ? r.ringClear : r.gate ? 6 : r.cap ? 10 : 0;
    const cA = endClear(s.A, s.trimA), cB = endClear(s.B, s.trimB), tiny = len < 80;   // tiny links stay as plain asphalt (no paint, signs, lamps, stops): the gap is closed, nothing overlaps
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
    const mA = (s.A.j || s.A.ring) ? cA + 16 : (s.A.cap ? 8 : 0), mB = len - ((s.B.j || s.B.ring) ? cB + 16 : (s.B.cap ? 8 : 0));
    const half = info.lanes / 2, medH = info.med / 2;
    const line = (o, a0, a1, col, w = 0.5) => {
      const ss = steps(a0, a1, anyElev ? 12 : 1e9);
      for (let q = 0; q < ss.length - 1; q++) { const a = ss[q], b = ss[q + 1]; P.quad(pt(a, o - w / 2, YP + elev(a)), pt(b, o - w / 2, YP + elev(b)), pt(b, o + w / 2, YP + elev(b)), pt(a, o + w / 2, YP + elev(a)), [0, 1, 0], col, null, [[-nx, -nz, w / 2], [-nx, -nz, w / 2], [nx, nz, w / 2], [nx, nz, w / 2]]); }
    };
    const dashes = (o, a0, a1, col, w = 0.5, dl = 6, gap = 8) => { for (let a = a0 + 2; a + dl <= a1; a += dl + gap) line(o, a, a + dl, col, w); };
    if (!tiny && mB - mA > 20) {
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
      const arrowStart = Math.max(mA + 34, 40), arrowEnd = Math.min(mB - 34, len - 40);
      if (arrowEnd > arrowStart + 20) {
        const arrowStep = info.hwy ? 80 : 56;   // direction arrows: roughly three times as many as before
        for (let a = arrowStart + 30; a < arrowEnd; a += arrowStep) {
          const laneOff = info.hwy ? medH + 6 : Math.max(3, Math.min(7, hwAt(a) * 0.38));
          arrow(a, laneOff, 1); arrow(a, -laneOff, -1);
        }
      }
    }
    // zebra + stop line at each signalised end
    for (const end of ['A', 'B']) {
      const r = s[end]; if (!(r.j || r.ring) || tiny || cA + cB + 26 > len) continue;
      { const arms = (r.j && r.j.arms) || [], me = arms.findIndex(q => q.seg === s && q.end === end); if (me >= 0 && arms.some((q, i) => i < me && q.dx * arms[me].dx + q.dz * arms[me].dz > 0.57)) continue; }   // arms closer than 55 degrees would paint over each other   // short links: the two ends' crossings would overlap
      const c = end === 'A' ? cA : cB, sg = end === 'A' ? 1 : -1;   // station direction away from the junction
      const at = d => end === 'A' ? c + d : len - (c + d);
      const inb = end === 'A' ? -1 : 1;   // right-hand traffic: inbound lanes lie on this side of the segment normal
      {   // the zebra and the thick stop line must never fall on another road (acute or short junctions): then the lights alone control that approach
        const bad = [at(2), at(6), at(11)].some(q0 => [-hw + 1, 0, hw - 1].some(o => { const q = pt(q0, o, 0); return D.onRoad(q[0], q[2], 0, s.line); }));
        if (bad) continue;
      }
      for (let o = -hw + 1.5; o < hw - 1; o += 4) { if (info.med && Math.abs(o) < medH + 1) continue; const a = at(2), b = at(8); P.quad(pt(Math.min(a, b), o - 0.9, YP + elev(Math.min(a, b))), pt(Math.max(a, b), o - 0.9, YP + elev(Math.max(a, b))), pt(Math.max(a, b), o + 0.9, YP + elev(Math.max(a, b))), pt(Math.min(a, b), o + 0.9, YP + elev(Math.min(a, b))), [0, 1, 0], WHITE); }
      const sl = at(10.2), sl2 = at(11.6), lo = Math.min(sl, sl2), hi = Math.max(sl, sl2);
      P.quad(pt(lo, inb * (medH + 0.3), YP), pt(hi, inb * (medH + 0.3), YP), pt(hi, inb * (hw - 0.3), YP), pt(lo, inb * (hw - 0.3), YP), [0, 1, 0], WHITE);
    }

    // ------------------------------------------------------------ bus stop decision (made first so furniture keeps out of its bays)
    const usable = len - Math.max(cA, 0) - Math.max(cB, 0) - 30;
    const tramFree = () => { for (let a = 0; a < len; a += 30) { if (D.tramDist(s.ax + s.dx * a, s.az + s.dz * a) < D.TRAM.CLEAR + 30) return false; } return true; };
    const stops = shelterStops(s);
    for (const z of stops) (st.busZone = st.busZone || []).push({ seg: s, s0: z.s0, s1: z.s1 });
    const inStop = a => stops.some(z => a > z.s0 - 6 && a < z.s1 + 6);

    // ------------------------------------------------------------ furniture along the road (right-hand traffic)
    const lo = Math.max(cA, 10) + 12, hi = len - Math.max(cB, 10) - 12;
    if (!tiny && hi - lo > 30 && !anyElev) {
      // palms copied from the old city: one every 10 units on both sides, house side of the road edge, clear of lamps, shelters and other roads
      for (const sd of [1, -1]) for (let a = lo + 5; a < hi; a += 10) {
        if (inStop(a)) continue;
        const ph = ((a - (lo + 6)) % 64 + 64) % 64; if (ph < 4 || ph > 60) continue;
        const x = s.ax + s.dx * a + nx * sd * (hw + 8.9), z = s.az + s.dz * a + nz * sd * (hw + 8.9);
        if (D.onRoad(x, z, 9, s.line)) continue;
        const h1 = D.hash(Math.round(x), Math.round(z), 71), h2 = D.hash(Math.round(x), Math.round(z), 72), h3 = D.hash(Math.round(x), Math.round(z), 73), sc = (0.8 + h2 * 0.35) * (0.88 + h3 * 0.28) * 1.6;
        (h1 < 0.5 ? inst.palmOld0 : inst.palmOld1).push({ x, y: 0, z, ry: h3 * 6.283, sx: sc, sy: sc, sz: sc, r: 0.9 + h1 * 0.14, g: 0.92 + h2 * 0.14, b: 0.88 + h3 * 0.16 });
        colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7, sh: 1 });
      }
      // MORE PALMS: a second, inner row of palms nearer the road (staggered against the outer row), on every road - highways and expressways included.
      // Skipped at lamps, signs, the overhead gantry, bus stops and wherever another road is.
      {
        const gantryA = info.hwy && D.hash(s.e.i, s.e.k, 43) < 0.6 && hi - lo > 140 ? (lo + hi) / 2 : null;
        const gap = info.hwy ? 18 : 28;
        for (const sd of [1, -1]) for (let a = lo + 9 + (sd > 0 ? 0 : gap / 2); a < hi - 4; a += gap) {
          if (inStop(a) || (gantryA !== null && Math.abs(a - gantryA) < 9)) continue;
          const x = s.ax + s.dx * a + nx * sd * (hw + 4.8), z = s.az + s.dz * a + nz * sd * (hw + 4.8);
          if (D.tramDist(x, z) < D.TRAM.HALF + 8 || D.onRoad(x, z, 5, s.line)) continue;
          const h1 = D.hash(Math.round(x), Math.round(z), 81), h2 = D.hash(Math.round(x), Math.round(z), 82), h3 = D.hash(Math.round(x), Math.round(z), 83), sc = (0.95 + h2 * 0.35) * 1.15;
          (h1 < 0.5 ? inst.palmOld0 : inst.palmOld1).push({ x, y: 0, z, ry: h3 * 6.283, sx: sc, sy: sc * (0.95 + h1 * 0.2), sz: sc, r: 0.92 + h1 * 0.12, g: 0.94 + h2 * 0.12, b: 0.9 + h3 * 0.14 });
          colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7, sh: 1 });
        }
        // highway / expressway median: a palm avenue with flower beds between the palms (nothing near a lamp station)
        if (info.hwy && info.med) {
          const lampAt = a => { const k = Math.round((a - (lo + 6)) / 64); return Math.abs(a - (lo + 6 + k * 64)) < 7; };
          const my = 0.34;
          for (let a = lo + 14; a < hi - 8; a += 9) {
            if (lampAt(a) || (gantryA !== null && Math.abs(a - gantryA) < 7)) continue;
            const x = s.ax + s.dx * a, z = s.az + s.dz * a, q = Math.round(a / 9);
            if (q % 2 === 0) {
              const h1 = D.hash(q, Math.round(x), 91), h2 = D.hash(q, Math.round(z), 92), sc = 0.95 + h2 * 0.3;
              (h1 < 0.5 ? inst.palmOld0 : inst.palmOld1).push({ x, y: my, z, ry: h1 * 6.28, sx: sc, sy: sc, sz: sc, r: 0.95, g: 1, b: 0.95, med: 1 });
              colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: z - 0.6, maxZ: z + 0.6, sh: 1 });
            } else {
              const kind = Math.floor(D.hash(q, Math.round(x), 93) * 6), sc2 = 1.7 + D.hash(q, Math.round(z), 94) * 0.8;
              for (const o of [-1.9, 1.9]) inst.flower[(kind + (o > 0 ? 2 : 0)) % 6].push({ x: x + nx * o, y: my, z: z + nz * o, ry: D.hash(q, o, 95) * 6.28, sx: sc2, sy: sc2, sz: sc2, r: 1, g: 1, b: 1, med: 1 });
              inst.bloom[kind % 4].push({ x, y: my, z, ry: D.hash(q, 7, 96) * 6.28, sx: 0.9, sy: 0.9, sz: 0.9, r: 1, g: 1, b: 1, med: 1 });
            }
          }
        }
      }
      // street lamps: both verge edges (staggered); highways: double-arm lamps on the median. Nothing is placed on another road.
      const spacing = 64, off = hw + walk - 2.6;
      let flip = 0;
      for (let a = lo + 6; a < hi; a += spacing, flip++) {
        if (inStop(a)) continue;
        const lamp = (o, dirx, dirz, arms) => {
          const x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
          if (D.tramDist(x, z) < D.TRAM.HALF + 6 || D.onRoad(x, z, 2.5, s.line)) return;
          lampAssembly(inst, x, 0, z, arms.map(([ux, uz]) => [ux, uz, o ? Math.abs(o) : info.hw / 2]));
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
      const cell = SIGN_CELLS['s' + info.speed], so = hw + walk - 1.2;
      const signAt = (a0, sd, c, fdx, fdz) => {
        // a sign never stands on a road or a minor lane: slide it along the road to the nearest clear spot
        let a = null, x = 0, z = 0;
        for (const d of [0, 14, -14, 28, -28]) {
          const q = a0 + d; if (q < lo || q > hi || inStop(q)) continue;
          const xx = s.ax + s.dx * q + nx * sd * so, zz = s.az + s.dz * q + nz * sd * so;
          if (D.tramDist(xx, zz) < D.TRAM.HALF + 6 || D.onRoad(xx, zz, 5, s.line)) continue;
          a = q; x = xx; z = zz; break;
        }
        if (a === null) return;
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
    // bridges and flyovers: the same lamps standing on the deck (highways on the centre line, other roads on the deck shoulder)
    if (!tiny && hi - lo > 30 && anyElev) {
      for (let a = lo + 6, k = 0; a < hi; a += 64, k++) {
        const y = elev(a), sd = k % 2 ? 1 : -1, o = info.hwy ? 0 : sd * (hwAt(a) + walk - 1.2);
        const x = s.ax + s.dx * a + nx * o, z = s.az + s.dz * a + nz * o;
        if (y < 3 && (D.tramDist(x, z) < D.TRAM.HALF + 6 || D.onRoad(x, z, 2.5, s.line))) continue;
        lampAssembly(st.inst, x, y, z, info.hwy ? [[nx, nz, hw / 2], [-nx, -nz, hw / 2]] : [[-sd * nx, -sd * nz, Math.abs(o)]]);
        if (y < 0.3) st.colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: z - 0.6, maxZ: z + 0.6 });   // no collider up on a deck: it would also block the road below
      }
    }
    for (const z of stops) busStop(st, s, z, hw, walk, pt);
  }

  // ---------------------------------------------------------------- junctions: rounded corners (articulated-vehicle friendly), signals, name signs
  for (const j of net.junctions) {
    const maxHW = Math.max(...j.arms.map(a => a.hw));
    junctionPaint(P, j);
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
    junctionLamp(st, j.x, j.z, j.arms);
    if (j.arms.length >= 3) signals(st, j, maxHW);
    if (j.arms.length >= 3 && j.corners.length) nameBoards(st, j);
  }
}

// ---------------------------------------------------------------- overhead lane-control gantry on highways: a green lamp hangs above EVERY lane
export const SIG_POLE_H = 29.4 * 0.8, SIG_BEAM_Y = 28.5 * 0.8, SIG_HEAD_Y = SIG_BEAM_Y - 7.6;   // traffic-light bars 20% lower; head (7.2 tall) hangs 0.4 under the beam as before
function gantry(st, s, a, base) {
  const info = s.info, nx = -s.dz, nz = s.dx, x = s.ax + s.dx * a, z = s.az + s.dz * a, hwd = info.hw + 4, half = info.lanes / 2, medH = info.med / 2;
  for (let o = -hwd; o <= hwd; o += 4) if (D.onRoad(x + nx * o, z + nz * o, 6, s.line)) return;   // never over a junction or where another road meets
  for (const sd of [-1, 1]) st.inst.pole.push({ x: x + nx * sd * hwd, y: 0, z: z + nz * sd * hwd, sx: 1.2, sy: SIG_POLE_H, sz: 1.2 });
  st.inst.beam.push({ x, y: SIG_BEAM_Y, z, ry: Math.atan2(-nz, nx), sx: hwd * 2, sy: 1.1, sz: 1.1 });
  st.colliders.push({ minX: x + nx * hwd - 0.8, maxX: x + nx * hwd + 0.8, minZ: z + nz * hwd - 0.8, maxZ: z + nz * hwd + 0.8 }, { minX: x - nx * hwd - 0.8, maxX: x - nx * hwd + 0.8, minZ: z - nz * hwd - 0.8, maxZ: z - nz * hwd + 0.8 });
  for (const sd of [-1, 1]) for (let l = 0; l < half; l++) {
    const o = sd * (medH + (l + 0.5) * 12), hx = x + nx * o, hz = z + nz * o, fx = -sd * s.dx, fz = -sd * s.dz;   // right-hand traffic: lanes on the +n side travel +d, and look at a head that faces -d
    head(st, hx, hz, fx, fz, -1, 0);
  }
}
export function head(st, x, z, fx, fz, group, hi, turns) {   // one signal head hanging from the beam; group -1 = static green; turns = { L, R }: add a turn bulb beside the amber lamp
  const ry = Math.atan2(fx, fz), Y0 = SIG_HEAD_Y;
  st.inst.sigHead.push({ x, y: Y0, z, ry, sx: 3, sy: 7.2, sz: 2 });
  st.inst.hanger.push({ x, y: Y0 + 7.2, z, ry, sx: 0.5, sy: 0.7, sz: 0.5 });
  const lampIdx = [];
  for (let q = 0; q < 3; q++) { lampIdx.push(st.inst.sigLamp.length); st.inst.sigLamp.push({ x: x + fx * 1.05, y: Y0 + 1.1 + (2 - q) * 2.1, z: z + fz * 1.05, ry, sx: 1.7, sy: 1.7, sz: 0.5, grp: group, q }); }
  if (turns) for (const [kind, u] of [['L', -2.15], ['R', 2.15]]) {   // local +x = the driver's right: the left bulb sits left of the amber lamp, the right bulb right of it
    if (!turns[kind]) continue;
    const bx = x + fz * u, bz = z - fx * u;
    st.inst.sigHead.push({ x: bx, y: Y0 + 2.0, z: bz, ry, sx: 1.5, sy: 2.4, sz: 1.6 });   // its own little housing, level with the amber lamp
    lampIdx[kind] = st.inst.sigLamp.length;
    st.inst.sigLamp.push({ x: bx + fx * 0.85, y: Y0 + 3.2, z: bz + fz * 0.85, ry, sx: 1.1, sy: 1.1, sz: 0.4, grp: group, q: 0, turn: kind });   // starts red
  }
  return lampIdx;
}
// traffic signals: heads over every lane of every inbound approach, on a gantry beam.
// RIGHT-hand traffic: an arm points away from the junction (direction a), inbound traffic drives -a on the right of its own direction,
// which is the -n side of the arm (n = (-dz, dx)). So the pole, the beam and the heads are all on the -n side, over the inbound lanes.
// Where the gantry of approach `a` stands, or null. A gantry (pole AND beam) may never stand in the middle of a junction or where big roads meet:
// every point of it must be clear of every other road, otherwise it slides back up its own road, and if there is no clear place it is not built.
export function approachLight(j, a) {
  const info = a.info, nx = -a.dz, nz = a.dx, clear = a.seg[a.end === 'A' ? 'trimA' : 'trimB'].clear || 60, hwd = info.hw + 3, medH = info.med / 2;
  // no lights on a short link between two junctions: they would stand inside the crossing (buses and drivers obey the ones before it)
  const other = a.seg[a.end === 'A' ? 'trimB' : 'trimA'].clear;
  if (other && a.seg.len - clear - other < 40) return null;
  for (let step = 0, s = clear + 10.7; step < 6 && s <= a.seg.len - 6; step++, s += 10) {
    const bx = j.x + a.dx * s, bz = j.z + a.dz * s, px = bx - nx * hwd, pz = bz - nz * hwd;
    let ok = !D.onRoad(px, pz, 2, a.seg.line);
    for (let o = medH; ok && o <= hwd; o += 4) ok = !D.onRoad(bx - nx * o, bz - nz * o, 4, a.seg.line);
    if (!ok) continue;
    if ([0, 0.25, 0.5, 0.75, 1].some(k => D.decksAt(px + nx * hwd * 1.9 * k, pz + nz * hwd * 1.9 * k))) return null;   // no pole, beam or lights up through a deck
    return { s, bx, bz, px, pz, hwd, medH, clear };
  }
  return null;
}
export function signals(st, j, maxHW) {
  const jr = { x: j.x, z: j.z, off: D.sigOffset(j.x, j.z), groups: [[], []], turn: [{ L: [], R: [] }, { L: [], R: [] }], last: [-1, -1] };
  for (const a of j.arms) {
    const info = a.info, nx = -a.dz, nz = a.dx, half = Math.max(1, info.lanes / 2), grp = D.sigGroup(j.arms, a), g = approachLight(j, a);
    if (!g || D.unsignalled(j, a)) continue;
    const { bx, bz, px, pz, hwd, medH } = g;
    st.inst.pole.push({ x: px, y: 0, z: pz, sx: 1.1, sy: SIG_POLE_H, sz: 1.1 });
    st.colliders.push({ minX: px - 0.8, maxX: px + 0.8, minZ: pz - 0.8, maxZ: pz + 0.8 });
    const c0 = (hwd + medH) / 2, L = hwd - medH;
    st.inst.beam.push({ x: bx - nx * c0, y: SIG_BEAM_Y, z: bz - nz * c0, ry: Math.atan2(-nz, nx), sx: L, sy: 1, sz: 1 });
    for (let l = 0; l < half; l++) {
      // a left / right turn bulb exists only where that turn leads to a road: on the leftmost lane's head (lane next to the centre) and the rightmost lane's head
      const lx = -a.dz, lz = a.dx, rx = a.dz, rz = -a.dx;   // the driver's left / right (heading = -a)
      const hasL = j.arms.some(b => b !== a && b.dx * lx + b.dz * lz > 0.35), hasR = j.arms.some(b => b !== a && b.dx * rx + b.dz * rz > 0.35);
      const o = -(medH + (l + 0.5) * 12), lamps = head(st, bx + nx * o, bz + nz * o, a.dx, a.dz, grp, 0, { L: hasL && l === 0, R: hasR && l === half - 1 });
      jr.groups[grp].push(lamps);
      if (lamps.L !== undefined) jr.turn[grp].L.push(lamps.L);
      if (lamps.R !== undefined) jr.turn[grp].R.push(lamps.R);
    }
  }
  st.sig.push(jr);
}
// street-name boards at the pavement corner of a junction (textures shared by name, freed with the chunk)
function nameBoards(st, j) {
  // The pole stands in the green wedge behind a corner, never near a carriageway: try several distances inward from the corner arc and keep the first spot
  // that is at least 6 units clear of EVERY road (including the roads of this junction).
  for (const c of j.corners) {
    const { a, b, C, R } = c, wk = a.info.walk;
    const dx = c.P[0] - C[0], dz = c.P[1] - C[1], l = Math.hypot(dx, dz) || 1;
    let px = 0, pz = 0, ok = false;
    for (const k of [wk * 0.5 + 8, wk * 0.5 + 12, wk * 0.5 + 17, wk * 0.5 + 24]) {
      if (R - k < 4) break;
      px = C[0] + dx / l * (R - k); pz = C[1] + dz / l * (R - k);
      if (!D.onRoad(px, pz, 9)) { ok = true; break; }
    }
    if (!ok) continue;
    st.poleRecs.push({ x: px, y: 0, z: pz, sx: 0.9, sy: 16.4, sz: 0.9 });   // the pole reaches above the top board
    st.colliders.push({ minX: px - 0.6, maxX: px + 0.6, minZ: pz - 0.6, maxZ: pz + 0.6 });
    const BH = 4.6;
    const mk = (road, face, y, hwyKind) => {
      const ry = Math.atan2(face[0], face[1]);
      st.boards.push({ text: roadNameAt(road.line, j.x, j.z), kind: hwyKind ? 'hwy' : 'st', x: px, y, z: pz, ry });
      // two steel clamp bars (top and bottom edge) wrap the pole and hold the board, so it never floats
      for (const ey of [y + BH / 2 - 0.25, y - BH / 2 - 0.05]) st.inst.hanger.push({ x: px, y: ey, z: pz, ry, sx: 3.2, sy: 0.35, sz: 0.8 });
    };
    mk(b, [a.dx, a.dz], 13.4, b.info.hwy);        // drivers on arm a read the name of road b (upper board)
    mk(a, [b.dx, b.dz], 8.5, a.info.hwy);         // lower board: no overlap with the upper one
    return;
  }
}

// ---------------------------------------------------------------- bus stop with parking
// Both sides get a shelter (double-sided stop). The painted apron (5 car bays + 3 articulated-vehicle bays) now starts directly at the
// carriageway edge: no walkway or kerb in between, so any vehicle can drive straight in. The shelter stands between the car bays and the
// articulated bays, 5 units off the road. A yellow BUS box marks the kerb lane (the right-hand lane of the traffic that uses this side).
// Collision is a thin wall + bench + posts that follow the shelter's real footprint (it used to be an invisible 24 x 24 box reaching into the road).
function busStop(st, s, z, hw, walk, pt) {
  const { S, GL, inst, colliders } = st, nx = -s.dz, nz = s.dx, dx = s.dx, dz = s.dz, shel = z.shel;
  const ROOF = [0.012, 0.114, 0.637], BENCH = [0.041, 0.056, 0.078], FRAME = [0.485, 0.54, 0.59], GLASS = [0.35, 0.64, 0.82];
  const H = 18.33, SEAT_TOP = H * 0.2, LEN = 21.6, DEPTH = 6.8;
  const wall = (cx, cz, hl, hwid) => { const r = Math.max(hwid, 0.9) + 0.2; for (let e = -hl; e <= hl + 0.01; e += r * 1.4) { const x = cx + dx * e, zz = cz + dz * e; colliders.push({ minX: x - r, maxX: x + r, minZ: zz - r, maxZ: zz + r, sh: 1 }); } };
  for (const sd of [1, -1]) {   // one glass shelter on each side of the road, directly opposite each other (same parts and sizes as the old city)
    const so = hw + 5.2, cx = s.ax + dx * shel + nx * sd * so, cz = s.az + dz * shel + nz * sd * so;
    const box = (mb, al, la, hl, hwid, y0, y1, col) => orientedBox(mb, cx + dx * al + nx * sd * la, cz + dz * al + nz * sd * la, dx, dz, hl, hwid, y0, y1, col);
    box(st.G, 0, 0, LEN / 2 + 0.6, DEPTH / 2 + 0.4, -0.15, -0.08, BRICK);                              // paved floor (no grass inside the shelter)
    box(S, 0, 0, (LEN + 1) / 2, (DEPTH + 0.8) / 2, H - 0.45, H, ROOF);                                    // blue roof slab
    box(GL, 0, DEPTH / 2 - 0.1, LEN / 2, 0.07, 0.5, H - 0.45, GLASS);                                     // glass back
    for (const e of [-1, 1]) box(GL, e * (LEN / 2 - 0.07), 1.7, 0.07, DEPTH / 4, 0.5, H - 0.45, GLASS);   // glass ends
    for (const al of [-10.5, -3.5, 3.5, 10.5]) box(S, al, DEPTH / 2 - 0.1, 0.15, 0.15, 0, H - 0.45, FRAME);        // back posts
    for (const al of [-10.5, 10.5]) box(S, al, -(DEPTH / 2 - 0.15), 0.15, 0.15, 0, H - 0.45, FRAME);               // front posts
    for (const al of [-5.4, 5.4]) { box(S, al, DEPTH / 2 - 0.1 - 0.7, 3.5, 0.55, SEAT_TOP - 0.22, SEAT_TOP, BENCH); box(S, al, DEPTH / 2 - 0.1 - 0.3, 3.5, 0.15, SEAT_TOP - 0.52, SEAT_TOP - 0.22, FRAME); }
    wall(cx + nx * sd * 3.2, cz + nz * sd * 3.2, 10.8, 0.14); wall(cx + nx * sd * 2.6, cz + nz * sd * 2.6, 3.5, 0.9);
    for (const e of [-10.5, 10.5]) for (const o of [-3.25, 3.3]) { const x = cx + dx * e + nx * sd * o, zz = cz + dz * e + nz * sd * o; colliders.push({ minX: x - 0.6, maxX: x + 0.6, minZ: zz - 0.6, maxZ: zz + 0.6, sh: 1 }); }
    // round blue BUS STOP sign on a bar at the approach end of the shelter (faces the oncoming traffic, lettering on both faces)
    const R = 1.96, SY = H - R, along = shel - sd * (LEN / 2 + 1.5), lat = sd * (hw + 3.3), px = s.ax + dx * along + nx * lat, pz = s.az + dz * along + nz * lat, ry = Math.atan2(dx, dz);
    inst.busPole.push({ x: px, y: 0, z: pz, sx: 1, sy: SY, sz: 1 }); inst.busDisc.push({ x: px, y: SY, z: pz, ry });
    for (const f of [1, -1]) inst.busFace.push({ x: px + dx * f * 0.22, y: SY, z: pz + dz * f * 0.22, ry: f > 0 ? ry : ry + Math.PI, sx: R * 2, sy: R * 2, sz: 1 });
    colliders.push({ minX: px - 0.4, maxX: px + 0.4, minZ: pz - 0.4, maxZ: pz + 0.4, sh: 1 });
    // BUS legend painted in the kerb lane in front of the shelter, upright for the driver (top of the letters = direction of travel; right-hand traffic: +d traffic keeps to the +n side).
    { const tx = sd * dx, tz = sd * dz, lx = s.ax + dx * shel + nx * sd * (hw - 6), lz = s.az + dz * shel + nz * sd * (hw - 6);
      inst.busMark.push({ x: lx, y: 0.2, z: lz, ry: Math.atan2(-tx, -tz), sx: 4, sy: 1, sz: 9 }); }
  }
}
