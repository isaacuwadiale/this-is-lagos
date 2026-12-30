// This Is Lagos - TRAM lines. Two north-south and two east-west corridors, each a PAIR of tracks (one per direction),
// running through the old city (on its avenues) and across the whole expansion, over the rivers on tram bridges.
// Track is built per chunk like everything else; the trains are 8 instanced cars-sets shared by the whole map (no per-chunk memory).
import { head, SIG_POLE_H, SIG_BEAM_Y } from './expansion-roads.js';
import * as THREE from 'three';
import * as D from './expansion-data.js';
import { MB } from './expansion-gfx.js';
import { SIGN_CELLS } from './expansion-gfx.js';
import { orientedBox, WHITE as ZEBRA_WHITE } from './expansion-roads.js';

const T = D.TRAM, BALLAST = [0.43, 0.41, 0.38], SLEEP = [0.3, 0.26, 0.22], RAIL = [0.02, 0.02, 0.02], PLAT = [0.78, 0.78, 0.76], YEL = [0.95, 0.78, 0.2], RED = [0.85, 0.15, 0.12];
const YB = 0.06, YS = 0.08, YR = 0.14, FB = 0.06, FR = 0.14, RMP = 3;   // ballast / sleeper / rail heights; FB / FR = level with the road at a crossing; RMP = length of the ramp down to it
const col3 = h => new THREE.Color(h).toArray();
export const XC = { RED_ON: col3(0xff2a1a), RED_OFF: col3(0x3a0c08), GRN_ON: col3(0x27e870), GRN_OFF: col3(0x06301a), BLU_ON: col3(0x2f8dff), BLU_OFF: col3(0x0a1a3c) };
const STATIONS = ['Yaba Junction', 'Oshodi Central', 'Ikeja Terminal', 'Marina Square', 'Apapa Wharf', 'Lekki Gate', 'Surulere Park', 'Maryland Mall', 'Ajah Cross', 'Mile 12 Market', 'Ketu Plaza', 'Obalende Hub', 'Festac Town', 'Agege Junction', 'Ojota Interchange', 'Ikoyi Quay', 'Victoria Island', 'Ebute Metta', 'Iyana Ipaja', 'Ikorodu Road',
  'Badagry Creek', 'Epe Lagoon', 'Sangotedo', 'Ibeju Coast', 'Amuwo Odofin', 'Ojo Barracks', 'Alimosho', 'Mushin Square', 'Gbagada Park', 'Bariga Waterside', 'Shomolu Link', 'Ilupeju Works', 'Isolo Depot', 'Ejigbo Road', 'Magodo Phase 2', 'Ogba Estate', 'Berger Yard', 'Idimu Cross', 'Egbeda Hill', 'Iba Terminus'];
export const stationName = (L, k) => STATIONS[(L.n * 11 + k * 7) % STATIONS.length];

// ---------------------------------------------------------------- track, wires, stations, level crossings for one chunk
export function buildTram(st, net) {
  const { A, P, S, inst, colliders, cx, cz } = st, x0 = cx * D.CS, x1 = x0 + D.CS, z0 = cz * D.CS, z1 = z0 + D.CS;
  const inOldChunk = x0 >= -D.OLD_HALF && x1 <= D.OLD_HALF && z0 >= -D.OLD_HALF && z1 <= D.OLD_HALF;
  for (const L of T.LINES) {
    const along = L.ax === 'z', c = L.c;
    if (along ? (c < x0 - 20 || c > x1 + 20) : (c < z0 - 20 || c > z1 + 20)) continue;
    const u0 = Math.max(along ? z0 : x0, L.a0), u1 = Math.min(along ? z1 : x1, L.a1); if (u1 - u0 < 1) continue;
    const dx = L.dx, dz = L.dz, nx = -dz, nz = dx;   // n = (-dz, dx) points to the right of +d: right-hand running, +d uses the +n track, -d the -n track
    const pt = (u, o, y) => along ? [c + nx * o, y, u] : [u, y, c + nz * o];
    const spans = D.spansOnLine(L.id), elev = u => { if (!spans.length) return 0; const p = L.ax === 'z' ? [c, u] : [u, c]; return D.elevOnLine(L.id, p[0], p[1]); };
    const elevated = spans.length && spans.some(sp => { const a = sp.u0, b = sp.u1; return b > u0 && a < u1; });
    const cabled = !elevated || spans.some(sp => sp.fixed);
    // level crossings of this line: the track is BURIED there (asphalt all across, only the flat top of each rail shows, level with the road)
    const crs = D.tramCrossings(L), zones = crs.map(q => [q.u - q.hu - 1.5, q.u + q.hu + 1.5]).filter(z => z[1] > u0 - RMP - 1 && z[0] < u1 + RMP + 1);
    // v57: inside the old city and on the feeder roads to the ring the rails lie on the avenue asphalt: buried flush the whole way (no ballast, no sleepers), like at every crossing
    if (u1 > -5326 && u0 < 5326) zones.push([Math.max(u0 - 1, -5326), Math.min(u1 + 1, 5326)]);
    const ramp = u => { let r = 0; for (const z of zones) { if (u >= z[0] && u <= z[1]) return 1; r = Math.max(r, 1 - (u < z[0] ? z[0] - u : u - z[1]) / RMP); } return Math.max(0, r); };
    const inZone = u => zones.some(z => u > z[0] && u < z[1]);
    const step = elevated ? 8 : 1e9, us = []; { const n = Math.max(1, Math.ceil((u1 - u0) / step)); for (let q = 0; q <= n; q++) us.push(u0 + (u1 - u0) * q / n); }
    for (const z of zones) for (const e of [z[0] - RMP, z[0], z[1], z[1] + RMP]) if (e > u0 + 0.01 && e < u1 - 0.01) us.push(e);
    us.sort((p, q) => p - q);
    const hB = u => YB + (FB - YB) * ramp(u), hS = u => YS + (FB + 0.02 - YS) * ramp(u), hR = u => YR + (FR - YR) * ramp(u);
    // ballast bed (none inside a crossing: the road asphalt is there)
    for (let q = 0; q < us.length - 1; q++) { const a = us[q], b = us[q + 1]; if (inZone((a + b) / 2)) continue; const ya = hB(a) + elev(a), yb = hB(b) + elev(b); A.quad(pt(a, -T.BALLAST, ya), pt(b, -T.BALLAST, yb), pt(b, T.BALLAST, yb), pt(a, T.BALLAST, ya), [0, 1, 0], BALLAST); }
    // sleepers every 4 units (not on the ramps / crossings), then 4 rails (their ends ramp down into the crossing, where only the flat top strip remains)
    for (let u = Math.ceil(u0 / 4) * 4; u < u1; u += 4) { if (ramp(u) > 0) continue; const y = YS + elev(u); for (const o of [-T.TRACK, T.TRACK]) P.quad(pt(u - 0.5, o - 4.2, y), pt(u + 0.5, o - 4.2, y), pt(u + 0.5, o + 4.2, y), pt(u - 0.5, o + 4.2, y), [0, 1, 0], SLEEP); }
    // v56: rails are real 3D profiles (a head on a web), the same size everywhere incl. the crossings, half as wide as the old flat strip
    const rail3d = (a, b, o, hw, y0, y1) => {
      const ya = elev(a), yb = elev(b), p = (u, s, y) => pt(u, o + s * hw, y);
      S.quad(p(a, -1, y1 + ya), p(b, -1, y1 + yb), p(b, 1, y1 + yb), p(a, 1, y1 + ya), [0, 1, 0], RAIL);                       // top
      S.quad(p(a, -1, y0 + ya), p(b, -1, y0 + yb), p(b, -1, y1 + yb), p(a, -1, y1 + ya), [-nx, 0, -nz], RAIL);                // side -n
      S.quad(p(a, 1, y0 + ya), p(b, 1, y0 + yb), p(b, 1, y1 + yb), p(a, 1, y1 + ya), [nx, 0, nz], RAIL);                      // side +n
    };
    for (const o of [-T.TRACK - 2.2, -T.TRACK + 2.2, T.TRACK - 2.2, T.TRACK + 2.2]) for (let q = 0; q < us.length - 1; q++) {
      const a = us[q], b = us[q + 1];
      rail3d(a, b, o, 0.07, FB, FB + 0.2);          // web
      rail3d(a, b, o, 0.18, FB + 0.2, FB + 0.32);   // head
    }
    // overhead line: poles between the two tracks every 60 units, an arm over each track, and a contact wire per track.
    // v58: poles are 50 % taller (19.5, arm at 18, wire at 17.1) and there is no pole anywhere near a crossing road.
    {
      // v60: poles stand only in the free stretches BETWEEN crossing roads (never on a crossing road or old-city junction square, 8 units clear of its edge),
      // spread evenly so that no span is longer than 60 units. The stretches are worked out once for the whole line, so every chunk agrees.
      if (!L.poleU) {
        const blk = [];
        for (const q of crs) blk.push([q.u - q.hu - 8, q.u + q.hu + 8]);
        for (let m = -5250; m <= 5250; m += 210) { const h = 24 + (Math.abs(Math.abs(m) - 1680) < 1 ? T.STRIP : 0) + 8; blk.push([m - h, m + h]); }
        blk.sort((p, q) => p[0] - q[0]);
        const merged = [];
        for (const r of blk) { const l = merged[merged.length - 1]; if (l && r[0] <= l[1]) l[1] = Math.max(l[1], r[1]); else merged.push([r[0], r[1]]); }
        L.poleU = []; let f0 = L.a0 + 10;
        const fill = (f0, f1) => { const len = f1 - f0; if (len < 10) return; const n = Math.ceil(len / 60); for (let i = 0; i < n; i++) L.poleU.push(f0 + (i + 0.5) * len / n); };
        for (const [m0, m1] of merged) { if (m1 < f0) continue; fill(f0, Math.min(m0, L.a1 - 10)); f0 = Math.max(f0, m1); }
        fill(f0, L.a1 - 10);
      }
      const poleU = L.poleU.filter(u => u >= u0 && u < u1);
      for (const u of poleU) {
        const y = elev(u), px = along ? c : u, pz = along ? u : c;
        if (D.riverQuery(px, pz) && D.riverQuery(px, pz).sd < 24 && y < 0.5) continue;
        inst.pole.push({ x: px, y: y + 0.3, z: pz, sx: 0.9, sy: 19.5, sz: 0.9 });
        const ry = Math.atan2(-nz, nx);
        inst.arm.push({ x: px, y: y + 18, z: pz, ry, sx: T.TRACK * 2 + 4, sy: 0.5, sz: 0.5 });
        colliders.push({ minX: px - 0.7, maxX: px + 0.7, minZ: pz - 0.7, maxZ: pz + 0.7 });
        // v54: attach each contact wire to the pole arm: a short hanger rod from the arm down to the wire, plus a clamp block on the wire
        if (cabled) for (const o of [-T.TRACK, T.TRACK]) {
          const hx = px + nx * o, hz = pz + nz * o, top = y + 18.1, wy = y + 17.1;
          inst.wire.push({ x: hx, y: (wy + top) / 2, z: hz, ry, sx: 0.22, sy: top - wy + 0.3, sz: 0.22 });   // rod, overlaps the arm and the wire
          inst.wire.push({ x: hx, y: wy, z: hz, ry, sx: 0.6, sy: 0.55, sz: 0.6 });                              // clamp on the wire
        }
      }
      for (const o of [-T.TRACK, T.TRACK]) {
        const mu = (u0 + u1) / 2, len = u1 - u0, px = along ? c + nx * o : mu, pz = along ? mu : c + nz * o;
        if (!elevated) inst.wire.push({ x: px, y: 17.1, z: pz, ry: along ? -Math.PI / 2 : 0, sx: len, sy: 0.25, sz: 0.25 });
        else if (cabled) for (let k = 0; k < us.length - 1; k++) {   // sloping wire over the bridge ramp
          const a = us[k], b = us[k + 1], ya = 17.1 + elev(a), yb = 17.1 + elev(b);
          for (const sd of [-1, 1]) S.quad(pt(a, o + sd * 0.12, ya - 0.12), pt(b, o + sd * 0.12, yb - 0.12), pt(b, o + sd * 0.12, yb + 0.12), pt(a, o + sd * 0.12, ya + 0.12), [sd * nx, 0, sd * nz], RAIL);
          S.quad(pt(a, o - 0.12, ya - 0.12), pt(b, o - 0.12, yb - 0.12), pt(b, o + 0.12, yb - 0.12), pt(a, o + 0.12, ya - 0.12), [0, -1, 0], RAIL);
        }
      }
    }
    // stations: two platforms (one beside each track), canopy + bench outside the old city, a name board, a yellow safety line
    const stn = D.tramStations(L);
    for (let k = 0; k <= L.nst; k++) {
      const su = stn[k]; if (su < u0 - 70 || su > u1 + 70) continue;
      const ex = along ? [c, su] : [su, c]; if (elev(su) > 0.1) continue;
      const q = D.riverQuery(ex[0], ex[1]); if (q && q.sd < 60) continue;
      const half = 55, a = Math.max(u0, su - half), b = Math.min(u1, su + half); if (b - a < 2) continue;
      for (const sd of [-1, 1]) {
        const o0 = sd * (T.TRACK + 2.6), o1 = sd * (T.TRACK + 9.6);
        A.quad(pt(a, o0, 0.7), pt(b, o0, 0.7), pt(b, o1, 0.7), pt(a, o1, 0.7), [0, 1, 0], PLAT);
        A.quad(pt(a, o0, YB), pt(b, o0, YB), pt(b, o0, 0.7), pt(a, o0, 0.7), [-sd * nx, 0, -sd * nz], [0.6, 0.6, 0.6]);
        P.quad(pt(a, o0 + sd * 0.4, 0.78), pt(b, o0 + sd * 0.4, 0.78), pt(b, o0 + sd * 1.3, 0.78), pt(a, o0 + sd * 1.3, 0.78), [0, 1, 0], YEL);
        {   // canopy on posts: v57 the tram strip in the middle of the old-city avenues has room for it (shelter between the lane pairs, never in the lanes)
          const cxp = along ? c + nx * sd * (T.TRACK + 7) : (a + b) / 2, czp = along ? (a + b) / 2 : c + nz * sd * (T.TRACK + 7);
          const ddx = along ? 0 : 1, ddz = along ? 1 : 0, hl = (b - a) / 2 - 8;
          if (hl > 6) { orientedBox(S, cxp, czp, ddx, ddz, hl, 2.8, 13, 13.8, L.col ? [((L.col >> 16) & 255) / 255, ((L.col >> 8) & 255) / 255, (L.col & 255) / 255] : [0.3, 0.5, 0.8]);
            for (const e of [-hl + 1, 0, hl - 1]) { const px = cxp + ddx * e + (along ? -sd * nx * 2 : 0), pz = czp + ddz * e; S.box(px - 0.3, px + 0.3, 0.7, 13, pz - 0.3, pz + 0.3, [0.4, 0.42, 0.45]); colliders.push({ minX: px - 0.4, maxX: px + 0.4, minZ: pz - 0.4, maxZ: pz + 0.4 }); }
            orientedBox(S, cxp - (along ? sd * nx * 1.8 : 0) * 0 + (along ? sd * 2 : 0), czp + (along ? 0 : sd * 2), ddx, ddz, Math.min(hl, 6), 0.9, 0.7, 2.2, [0.45, 0.3, 0.18]);
            const bl = Math.min(hl, 6), bx = cxp + (along ? sd * 2 : 0), bz = czp + (along ? 0 : sd * 2), ex = along ? 0.9 : bl, ez = along ? bl : 0.9;
            colliders.push({ minX: bx - ex, maxX: bx + ex, minZ: bz - ez, maxZ: bz + ez });
            const rx = along ? 2.8 : hl, rz = along ? hl : 2.8;   // underside of the roof
            S.quad([cxp - rx, 13, czp - rz], [cxp + rx, 13, czp - rz], [cxp + rx, 13, czp + rz], [cxp - rx, 13, czp + rz], [0, -1, 0], [0.55, 0.57, 0.6]); }
        }
      }
      // v57: zebra crossing at the station across each of the two lane pairs (old-city avenue / feeder): from the tram strip to the kerb on both sides of the road
      if (Math.abs(su) < 5326 && su >= u0 && su < u1) {
        const yz = Math.abs(su) < 5180 ? 0.006 : 0.17;
        for (const sd of [-1, 1]) for (let o = T.STRIP + 1; o < T.STRIP + 24 - 0.4; o += 1.8)
          P.quad(pt(su - 6, sd * o - 0.45, yz), pt(su + 6, sd * o - 0.45, yz), pt(su + 6, sd * o + 0.45, yz), pt(su - 6, sd * o + 0.45, yz), [0, 1, 0], ZEBRA_WHITE);
      }
      // name board on a pole at the platform end
      const nm = stationName(L, k), bx = along ? c + nx * (T.TRACK + 8) : su - 44, bz = along ? su - 44 : c + nz * (T.TRACK + 8);
      inst.pole.push({ x: bx, y: 0.7, z: bz, sx: 0.8, sy: 16.9, sz: 0.8 }); colliders.push({ minX: bx - 0.6, maxX: bx + 0.6, minZ: bz - 0.6, maxZ: bz + 0.6 });
      st.boards.push({ text: nm + ' \u2022 Tram', kind: 'hwy', x: bx, y: 18.6, z: bz, ry: along ? Math.PI / 2 : 0, w: 22, h: 4 });
    }
    // level crossings: live road lights (new city, where no junction light is close by) + a short BLUE tram signal for each track
    for (const q of crs) {
      if (q.px < x0 || q.px >= x1 || q.pz < z0 || q.pz >= z1) continue;
      const xs = { cr: q, lamps: [], on: false };
      const big = Math.abs(q.px + 10080) < 2 && Math.abs(q.pz + 1680) < 2;   // Lagos-Ibadan Expressway crossing: overhead lane lights + stop lines
      if (big) {
        const info = D.lineInfo('X', -6), medH = info.med / 2, half = info.lanes / 2, hwd = info.hw + 3;
        for (const sg of [1, -1]) {   // one gantry for each direction of road traffic, a head over every lane
          const hx = q.rdx * sg, hz = q.rdz * sg, rx = -hz, rz = hx, back = T.BALLAST / q.perp;
          const at = (a, o) => [q.px - hx * a + rx * o, q.pz - hz * a + rz * o];
          const [ox, oz] = at(back + 8, hwd), [mx, mz] = at(back + 8, (hwd + medH) / 2);
          inst.pole.push({ x: ox, y: 0, z: oz, sx: 1.1, sy: SIG_POLE_H, sz: 1.1 }); colliders.push({ minX: ox - 0.8, maxX: ox + 0.8, minZ: oz - 0.8, maxZ: oz + 0.8 });
          inst.beam.push({ x: mx, y: SIG_BEAM_Y, z: mz, ry: Math.atan2(-rz, rx), sx: hwd - medH, sy: 1, sz: 1 });
          for (let l = 0; l < half; l++) {
            const [lx, lz] = at(back + 8, medH + (l + 0.5) * 12), ids = head(st, lx, lz, -hx, -hz, -1, 0);
            ['r', 'y', 'g'].forEach((k, n) => { const c = k === 'r' ? XC.RED_OFF : k === 'y' ? [0.1, 0.07, 0.01] : XC.GRN_ON; Object.assign(inst.sigLamp[ids[n]], { fixed: true, r: c[0], g: c[1], b: c[2] }); if (k !== 'y') xs.lamps.push({ i: ids[n], k }); });
          }
          const p = (a, o) => { const [x, z] = at(a, o); return [x, 0.14, z]; }, a0 = back + 18, a1 = back + 21, o0 = medH + 0.6, o1 = medH + half * 12;   // thick stop line
          P.quad(p(a0, o0), p(a1, o0), p(a1, o1), p(a0, o1), [0, 1, 0], ZEBRA_WHITE);
          const [wx, wz] = at(back + 30, hwd); inst.sign[SIGN_CELLS.warn].push({ x: wx, y: 9, z: wz, ry: Math.atan2(-hx, -hz) });
        }
      } else if (q.kind !== 'old' && !q.lit) {
        for (const sg of [1, -1]) {   // one light for each direction of road traffic, on its right-hand roadside, before the rails
          const hx = q.rdx * sg, hz = q.rdz * sg, rx = -hz, rz = hx, fx = -hx, fz = -hz, ry = Math.atan2(fx, fz);
          let along2 = T.BALLAST / q.perp + 10, ox, oz;
          for (let tries = 0; tries < 4; tries++, along2 += 8) { ox = q.px - hx * along2 + rx * (q.hw + 3); oz = q.pz - hz * along2 + rz * (q.hw + 3); if (D.tramDist(ox, oz) > T.BALLAST + 4 && !D.onRoad(ox, oz, 1.5, q.line)) break; }
          inst.pole.push({ x: ox, y: 0, z: oz, sx: 0.8, sy: 13.4, sz: 0.8 }); colliders.push({ minX: ox - 0.7, maxX: ox + 0.7, minZ: oz - 0.7, maxZ: oz + 0.7 });
          inst.sigHead.push({ x: ox, y: 8.0, z: oz, ry, sx: 2.6, sy: 5.4, sz: 1.7 });
          const lx = ox + fx * 1.1, lz = oz + fz * 1.1;
          xs.lamps.push({ i: inst.sigLamp.length, k: 'r' }); inst.sigLamp.push({ x: lx, y: 11.3, z: lz, ry, sx: 1.7, sy: 1.7, sz: 0.5, fixed: true, r: XC.RED_OFF[0], g: XC.RED_OFF[1], b: XC.RED_OFF[2] });
          xs.lamps.push({ i: inst.sigLamp.length, k: 'g' }); inst.sigLamp.push({ x: lx, y: 8.8, z: lz, ry, sx: 1.7, sy: 1.7, sz: 0.5, fixed: true, r: XC.GRN_ON[0], g: XC.GRN_ON[1], b: XC.GRN_ON[2] });
          inst.sign[SIGN_CELLS.warn].push({ x: ox, y: 16.4, z: oz, ry });
        }
      }
      // tram signal: very short, one per track, beside the outer rail on the approach side, facing the oncoming tram; blue = the tram may pass.
      // v53: a signal never stands on a road. Candidates are tried from close to the rail outward and from the crossing backward until one is
      // clear of every road (new-city roads, lanes, the ring, old-city avenues) and of every other crossing's carriageway: i.e. on the roadside / grass before the junction.
      const offRoad = (x, z) => {
        if (D.onRoad(x, z, 3)) return false;
        if (Math.max(Math.abs(x), Math.abs(z)) < D.OLD_HALF + 30) {   // old city grid: avenues every 210 units, half-width OLDROAD.half
          const sp = D.OLDROAD.spacing, hf = D.OLDROAD.half + 3;
          const nx2 = Math.abs(((x % sp) + sp * 1.5) % sp - sp / 2), nz2 = Math.abs(((z % sp) + sp * 1.5) % sp - sp / 2);
          if (nx2 > sp / 2 - hf || nz2 > sp / 2 - hf) return false;
        }
        return true;
      };
      // Each approach (sd = which end the tram comes from) gets TWO signals, one on each side of the tram line (side = +1 / -1), both facing the oncoming tram.
      for (const sd of [1, -1]) for (const side of [1, -1]) {
        const fx = -sd * dx, fz = -sd * dz, ry = Math.atan2(fx, fz);
        let sx = 0, sz = 0, found = false;
        const o0 = T.TRACK + 4.4, offs = [o0, 14, 18, 22, 27, 31, 36];
        for (let back = 0; back < 9 && !found; back++) {
          const uu = q.u - sd * (q.hu + 1.5 + RMP + 6 + back * 10);
          if (crs.some(o2 => o2 !== q && Math.abs(o2.u - uu) < o2.hu + 4)) continue;   // would stand inside another crossing road
          for (const oo of offs) {
            const [px2, , pz2] = pt(uu, side * oo, 0);
            if (offRoad(px2, pz2)) { sx = px2; sz = pz2; found = true; break; }
          }
        }
        if (!found) continue;   // no clear spot: better no signal than one on the road
        inst.pole.push({ x: sx, y: 0, z: sz, sx: 0.5, sy: 5.2, sz: 0.5 }); colliders.push({ minX: sx - 0.5, maxX: sx + 0.5, minZ: sz - 0.5, maxZ: sz + 0.5 });
        inst.sigHead.push({ x: sx, y: 3.9, z: sz, ry, sx: 1.9, sy: 3.4, sz: 1.2 });
        if (big) (xs.halos ||= []).push([sx + fx * 1.4, 5.55, sz + fz * 1.4]);   // soft blue glow, shown while a tram approaches
        xs.lamps.push({ i: inst.sigLamp.length, k: 'b' }); inst.sigLamp.push({ x: sx + fx * 0.8, y: 4.8, z: sz + fz * 0.8, ry, sx: 1.5, sy: 1.5, sz: 0.4, fixed: true, r: XC.BLU_OFF[0], g: XC.BLU_OFF[1], b: XC.BLU_OFF[2] });
      }
      st.xs.push(xs);
    }
  }
}

// ---------------------------------------------------------------- the trains: 8 sets (2 per corridor, opposite directions), 3 articulated cars each
export function createTrains(scene) {
  const mb = new MB(), W = 4.2, H = 11, L = 30, c = [0.95, 0.95, 0.97];
  mb.box(-W, W, 1.4, H, -L / 2, L / 2, c, { bottom: false });
  mb.box(-W - 0.05, W + 0.05, 5.2, 8.6, -L / 2 + 1.5, L / 2 - 1.5, [0.1, 0.14, 0.2], { top: false });                 // window band
  mb.box(-W - 0.06, W + 0.06, 1.4, 2.6, -L / 2, L / 2, [0.28, 0.3, 0.33], { top: false });                           // skirt
  mb.box(-2.4, 2.4, H, H + 1.2, -6, 6, [0.5, 0.52, 0.55]);                                                           // roof equipment
  mb.box(-0.2, 0.2, H + 1.2, 16.9, -0.2, 0.2, [0.2, 0.2, 0.22]);                                                       // pantograph arm up to the (50 % higher) contact wire
  mb.box(-1.6, 1.6, 16.9, 17.1, -2.5, 2.5, [0.2, 0.2, 0.22]);                                                         // pantograph head
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) mb.quad([sx * 2.6, 3.5, sz * (L / 2 + 0.05)], [sx * 3.6, 3.5, sz * (L / 2 + 0.05)], [sx * 3.6, 4.4, sz * (L / 2 + 0.05)], [sx * 2.6, 4.4, sz * (L / 2 + 0.05)], [0, 0, sz], sz > 0 ? [1, 0.96, 0.7] : [1, 0.96, 0.7]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(mb.p, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(mb.n, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(mb.c, 3)); geo.setIndex(mb.i);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.2 });
  const trains = [], N = T.LINES.length * 2 * 3;
  const mesh = new THREE.InstancedMesh(geo, mat, N); mesh.frustumCulled = false; scene.add(mesh);
  const col = new THREE.Color();
  T.LINES.forEach((Ln, li) => { for (let k = 0; k < 2; k++) { trains.push({ Ln, phase: k * 0.5, idx: trains.length }); for (let car = 0; car < 3; car++) mesh.setColorAt((trains.length - 1) * 3 + car, col.setHex(Ln.col).lerp(new THREE.Color(0xffffff), 0.35)); } });
  mesh.instanceColor.needsUpdate = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), E = new THREE.Euler(), HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
  const boxes = [];   // the cars drawn this frame, as solid boxes
  function update(now, px, pz) {
    boxes.length = 0;
    for (const tr of trains) {
      const Ln = tr.Ln, { head, dir } = trainHead(Ln, tr.phase, now);
      // right-hand running: forward trains use the +n track (right of +d), returning trains the -n track
      const side = dir > 0 ? 1 : -1, nx = -Ln.dz, nz = Ln.dx;
      for (let car = 0; car < 3; car++) {
        const idx = tr.idx * 3 + car, u = head - dir * (car * 31.5 + 15);
        const [x, z] = D.tramPoint(Ln, u), vx = x + nx * side * T.TRACK, vz = z + nz * side * T.TRACK;
        if (Math.abs(vx - px) > 1400 || Math.abs(vz - pz) > 1400) { mesh.setMatrixAt(idx, HIDE); continue; }
        let y = 0.55, tip = 0; const sp = D.spansOnLine(Ln.id);
        if (sp.length) {   // on a tram bridge: tipped with the ramp, and never lower than the deck under its middle
          const front = D.elevOnLine(Ln.id, x + dir * Ln.dx * 11, z + dir * Ln.dz * 11), back = D.elevOnLine(Ln.id, x - dir * Ln.dx * 11, z - dir * Ln.dz * 11);
          y += Math.max((front + back) / 2, D.elevOnLine(Ln.id, x, z)); tip = -Math.atan((front - back) / 22);
        }
        q.setFromEuler(E.set(tip, Math.atan2(dir * Ln.dx, dir * Ln.dz), 0, 'YXZ')); p.set(vx, y, vz); s.set(1, 1, 1);
        mesh.setMatrixAt(idx, m.compose(p, q, s));
        boxes.push({ x: vx, z: vz, y, hw: W + 0.3, hl: L / 2 + 0.6, yaw: Math.atan2(dir * Ln.dx, dir * Ln.dz) });
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  return { update, mesh, boxes };
}

// ---------------------------------------------------------------- train timetable (shared by the trains and the crossing signals)
// A train runs station to station and stops ONLY at a station. Stations are chosen between crossings (see D.tramStations), so a tram never stands on a crossing.
// Forward trains stop with the head at (station centre + 47), returning trains at (centre - 47): either way the 94-unit set sits centred on the platform.
const ease = u => u * u * (3 - 2 * u), HALFSET = D.TRAM_LEN / 2, TURN = 12;
function sched(Ln) {
  if (Ln.sch) return Ln.sch;
  const st = D.tramStations(Ln), n = Ln.nst, F = st.map(s => s + HALFSET), B = st.map(s => s - HALFSET).reverse();
  const mk = P => { const cum = [0]; for (let i = 0; i < n; i++) cum.push(cum[i] + Math.abs(P[i + 1] - P[i]) / T.SPEED + T.DWELL); return cum; };
  const cF = mk(F), cB = mk(B), Tf = cF[n], Tb = cB[n];
  return Ln.sch = { F, B, cF, cB, Tf, Tb, cyc: Tf + Tb + 2 * TURN };
}
function posAlong(P, cum, tt) {
  const n = P.length - 1; if (tt >= cum[n]) return P[n]; if (tt <= 0) return P[0];
  let i = 0; while (i < n - 1 && tt >= cum[i + 1]) i++;
  const r = tt - cum[i], Tm = cum[i + 1] - cum[i] - T.DWELL;
  return P[i] + (P[i + 1] - P[i]) * (r < T.DWELL ? 0 : ease(Math.min(1, (r - T.DWELL) / Tm)));
}
// head position (coordinate along the line) and direction of one train at time `now`
export function trainHead(Ln, phase, now) {
  const S = sched(Ln), tt = (((now + phase * S.cyc) % S.cyc) + S.cyc) % S.cyc;
  if (tt < S.Tf + TURN) return { head: posAlong(S.F, S.cF, tt), dir: 1 };
  return { head: posAlong(S.B, S.cB, tt - S.Tf - TURN), dir: -1 };
}
const PHASES = [0, 0.5];
// Is a tram on, or within TRAM_WARN seconds of, this crossing? (road lights red / tram signal blue until the last car has cleared it)
export function crossingActive(cr, now) {
  if (cr._t === now) return cr._v;
  const lo = cr.u - cr.hu - 3, hi = cr.u + cr.hu + 3; let on = false;
  outer: for (const ph of PHASES) for (let t = 0; t <= D.TRAM_WARN + 1e-6; t += 0.5) {
    const { head, dir } = trainHead(cr.L, ph, now + t), a = dir > 0 ? head - D.TRAM_LEN : head, b = dir > 0 ? head : head + D.TRAM_LEN;
    if (b > lo && a < hi) { on = true; break outer; }
  }
  cr._t = now; cr._v = on; return on;
}

// ---------------------------------------------------------------- map layer: purple dashed corridors with station dots
export function drawTramMap(ctx, v) {
  const { X, Y, S, vis } = v; if (S < 0.025) return;
  for (const L of T.LINES) {
    const a = D.tramPoint(L, L.a0), b = D.tramPoint(L, L.a1), col = '#' + L.col.toString(16).padStart(6, '0');
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2.4, 26 * S + 1.5); ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.6, 20 * S); ctx.setLineDash([Math.max(6, 120 * S), Math.max(3, 40 * S)]); ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke(); ctx.setLineDash([]);
    for (let k = 0; k <= L.nst; k++) { const p = D.tramStationPoint(L, k); if (!vis(p[0], p[1], 40, 40)) continue; ctx.fillStyle = '#fff'; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), Math.max(2.5, 9 * S), 0, 6.283); ctx.fill(); ctx.stroke(); }
  }
}
