// This Is Lagos - TRAM lines. Two north-south and two east-west corridors, each a PAIR of tracks (one per direction),
// running through the old city (on its avenues) and across the whole expansion, over the rivers on tram bridges.
// Track is built per chunk like everything else; the trains are 8 instanced cars-sets shared by the whole map (no per-chunk memory).
import * as THREE from 'three';
import * as D from './expansion-data.js';
import { MB } from './expansion-gfx.js';
import { SIGN_CELLS } from './expansion-gfx.js';
import { orientedBox } from './expansion-roads.js';

const T = D.TRAM, BALLAST = [0.43, 0.41, 0.38], SLEEP = [0.3, 0.26, 0.22], RAIL = [0.72, 0.74, 0.76], PLAT = [0.78, 0.78, 0.76], YEL = [0.95, 0.78, 0.2], RED = [0.85, 0.15, 0.12];
const YB = 0.36, YS = 0.4, YR = 0.5;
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
    const step = elevated ? 8 : 1e9, us = []; { const n = Math.max(1, Math.ceil((u1 - u0) / step)); for (let q = 0; q <= n; q++) us.push(u0 + (u1 - u0) * q / n); }
    // ballast bed
    for (let q = 0; q < us.length - 1; q++) { const a = us[q], b = us[q + 1], ya = YB + elev(a), yb = YB + elev(b); A.quad(pt(a, -T.BALLAST, ya), pt(b, -T.BALLAST, yb), pt(b, T.BALLAST, yb), pt(a, T.BALLAST, ya), [0, 1, 0], BALLAST); }
    // sleepers every 4 units, then 4 rails
    for (let u = Math.ceil(u0 / 4) * 4; u < u1; u += 4) { const y = YS + elev(u); for (const o of [-T.TRACK, T.TRACK]) P.quad(pt(u - 0.5, o - 4.2, y), pt(u + 0.5, o - 4.2, y), pt(u + 0.5, o + 4.2, y), pt(u - 0.5, o + 4.2, y), [0, 1, 0], SLEEP); }
    for (const o of [-T.TRACK - 2.2, -T.TRACK + 2.2, T.TRACK - 2.2, T.TRACK + 2.2]) for (let q = 0; q < us.length - 1; q++) { const a = us[q], b = us[q + 1], ya = YR + elev(a), yb = YR + elev(b); P.quad(pt(a, o - 0.35, ya), pt(b, o - 0.35, yb), pt(b, o + 0.35, yb), pt(a, o + 0.35, ya), [0, 1, 0], RAIL); }
    // overhead line: poles between the two tracks every 60 units, an arm over each track, and a contact wire per track
    if (!elevated || true) {
      for (let u = Math.ceil(u0 / 60) * 60 + 30; u < u1; u += 60) {
        const y = elev(u), px = along ? c : u, pz = along ? u : c;
        if (D.riverQuery(px, pz) && D.riverQuery(px, pz).sd < 24 && y < 0.5) continue;
        inst.pole.push({ x: px, y: y + 0.3, z: pz, sx: 0.9, sy: 13, sz: 0.9 });
        const ry = Math.atan2(-nz, nx);
        inst.arm.push({ x: px, y: y + 12, z: pz, ry, sx: T.TRACK * 2 + 4, sy: 0.5, sz: 0.5 });
        colliders.push({ minX: px - 0.7, maxX: px + 0.7, minZ: pz - 0.7, maxZ: pz + 0.7 });
      }
      for (const o of [-T.TRACK, T.TRACK]) {
        const mu = (u0 + u1) / 2, len = u1 - u0, px = along ? c + nx * o : mu, pz = along ? mu : c + nz * o;
        if (!elevated) inst.beam.push({ x: px, y: 11.4, z: pz, ry: along ? -Math.PI / 2 : 0, sx: len, sy: 0.25, sz: 0.25 });
      }
    }
    // stations: two platforms (one beside each track), canopy + bench outside the old city, a name board, a yellow safety line
    for (let k = 0; k <= L.nst; k++) {
      const su = L.a0 + k * L.gap; if (su < u0 - 70 || su > u1 + 70) continue;
      const ex = along ? [c, su] : [su, c]; if (elev(su) > 0.1) continue;
      const q = D.riverQuery(ex[0], ex[1]); if (q && q.sd < 60) continue;
      const half = 50, a = Math.max(u0, su - half), b = Math.min(u1, su + half); if (b - a < 2) continue;
      for (const sd of [-1, 1]) {
        const o0 = sd * (T.TRACK + 2.6), o1 = sd * (T.TRACK + 9.6);
        A.quad(pt(a, o0, 0.7), pt(b, o0, 0.7), pt(b, o1, 0.7), pt(a, o1, 0.7), [0, 1, 0], PLAT);
        A.quad(pt(a, o0, YB), pt(b, o0, YB), pt(b, o0, 0.7), pt(a, o0, 0.7), [-sd * nx, 0, -sd * nz], [0.6, 0.6, 0.6]);
        P.quad(pt(a, o0 + sd * 0.4, 0.78), pt(b, o0 + sd * 0.4, 0.78), pt(b, o0 + sd * 1.3, 0.78), pt(a, o0 + sd * 1.3, 0.78), [0, 1, 0], YEL);
        if (!inOldChunk && (k > 0 || true)) {   // canopy on posts (only where there is room: not on an old-city avenue)
          const cxp = along ? c + nx * sd * (T.TRACK + 7) : (a + b) / 2, czp = along ? (a + b) / 2 : c + nz * sd * (T.TRACK + 7);
          const ddx = along ? 0 : 1, ddz = along ? 1 : 0, hl = (b - a) / 2 - 8;
          if (hl > 6) { orientedBox(S, cxp, czp, ddx, ddz, hl, 2.8, 10, 10.6, L.col ? [((L.col >> 16) & 255) / 255, ((L.col >> 8) & 255) / 255, (L.col & 255) / 255] : [0.3, 0.5, 0.8]);
            for (const e of [-hl + 1, 0, hl - 1]) { const px = cxp + ddx * e + (along ? -sd * nx * 2 : 0), pz = czp + ddz * e; S.box(px - 0.3, px + 0.3, 0.7, 10, pz - 0.3, pz + 0.3, [0.4, 0.42, 0.45]); colliders.push({ minX: px - 0.4, maxX: px + 0.4, minZ: pz - 0.4, maxZ: pz + 0.4 }); }
            orientedBox(S, cxp - (along ? sd * nx * 1.8 : 0) * 0 + (along ? sd * 2 : 0), czp + (along ? 0 : sd * 2), ddx, ddz, Math.min(hl, 6), 0.9, 0.7, 2.2, [0.45, 0.3, 0.18]); }
        }
      }
      // name board on a pole at the platform end
      const nm = stationName(L, k), bx = along ? c + nx * (T.TRACK + 8) : su - 44, bz = along ? su - 44 : c + nz * (T.TRACK + 8);
      inst.pole.push({ x: bx, y: 0.7, z: bz, sx: 0.8, sy: 13, sz: 0.8 }); colliders.push({ minX: bx - 0.6, maxX: bx + 0.6, minZ: bz - 0.6, maxZ: bz + 0.6 });
      st.boards.push({ text: nm + ' \u2022 Tram', kind: 'hwy', x: bx, y: 14.5, z: bz, ry: along ? Math.PI / 2 : 0, w: 22, h: 4 });
    }
    // level crossings where roads of the expansion cross the corridor: red-lamp posts + warning signs on both sides of every crossing
    if (net) for (const s of net.segs) {
      const t = along ? (c - s.ax) / (s.bx - s.ax || 1e-9) : (c - s.az) / (s.bz - s.az || 1e-9);
      if (t < 0.02 || t > 0.98 || Math.abs(along ? s.dx : s.dz) < 0.05) continue;
      const px = s.ax + (s.bx - s.ax) * t, pz = s.az + (s.bz - s.az) * t;
      if ((along ? pz : px) < u0 || (along ? pz : px) > u1) continue;
      if (spans.length && elev(along ? pz : px) > 0.1) continue;
      const rnx = -s.dz, rnz = s.dx, off = s.info.hw + 3.2;
      for (const sd of [-1, 1]) for (const rs of [-1, 1]) {
        const ox = px + s.dx * sd * 16 + rnx * rs * off, oz = pz + s.dz * sd * 16 + rnz * rs * off;
        inst.pole.push({ x: ox, y: 0, z: oz, sx: 0.7, sy: 9, sz: 0.7 }); colliders.push({ minX: ox - 0.6, maxX: ox + 0.6, minZ: oz - 0.6, maxZ: oz + 0.6 });
        const fx = -sd * s.dx, fz = -sd * s.dz;
        inst.sigHead.push({ x: ox, y: 7.6, z: oz, ry: Math.atan2(fx, fz), sx: 2.6, sy: 3.4, sz: 1.6 });
        for (const lo of [-0.7, 0.7]) inst.sigLamp.push({ x: ox + fx * 1.05 + (-fz) * lo, y: 9.1, z: oz + fz * 1.05 + fx * lo, ry: Math.atan2(fx, fz), sx: 1.2, sy: 1.2, sz: 0.4, fixed: true, r: 1, g: 0.12, b: 0.08 });
        inst.sign[SIGN_CELLS.warn].push({ x: ox, y: 11.4, z: oz, ry: Math.atan2(fx, fz) });
      }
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
  mb.box(-1.6, 1.6, H + 1.2, H + 1.4, -2.5, 2.5, [0.2, 0.2, 0.22]);                                                  // pantograph head
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) mb.quad([sx * 2.6, 3.5, sz * (L / 2 + 0.05)], [sx * 3.6, 3.5, sz * (L / 2 + 0.05)], [sx * 3.6, 4.4, sz * (L / 2 + 0.05)], [sx * 2.6, 4.4, sz * (L / 2 + 0.05)], [0, 0, sz], sz > 0 ? [1, 0.96, 0.7] : [1, 0.96, 0.7]);
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(mb.p, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(mb.n, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(mb.c, 3)); geo.setIndex(mb.i);
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.2 });
  const trains = [], N = T.LINES.length * 2 * 3;
  const mesh = new THREE.InstancedMesh(geo, mat, N); mesh.frustumCulled = false; scene.add(mesh);
  const col = new THREE.Color();
  T.LINES.forEach((Ln, li) => { for (let k = 0; k < 2; k++) { trains.push({ Ln, phase: k * 0.5, idx: trains.length }); for (let car = 0; car < 3; car++) mesh.setColorAt((trains.length - 1) * 3 + car, col.setHex(Ln.col).lerp(new THREE.Color(0xffffff), 0.35)); } });
  mesh.instanceColor.needsUpdate = true;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3(), AY = new THREE.Vector3(0, 1, 0), HIDE = new THREE.Matrix4().makeScale(0, 0, 0);
  const ease = u => u * u * (3 - 2 * u);
  // one-way run: stations every L.gap, each followed by a dwell. Returns distance along the line and whether it is moving.
  function runPos(Ln, tt) {
    const Tm = Ln.gap / T.SPEED, Ti = Tm + T.DWELL, i = Math.min(Ln.nst - 1, Math.floor(tt / Ti)), r = tt - i * Ti;
    return i * Ln.gap + (r < T.DWELL ? 0 : Ln.gap * ease(Math.min(1, (r - T.DWELL) / Tm)));
  }
  const spansCache = new Map();
  function update(now, px, pz) {
    for (const tr of trains) {
      const Ln = tr.Ln, Tm = Ln.gap / T.SPEED, Tf = Ln.nst * (Tm + T.DWELL), cyc = 2 * (Tf + 12), tt = ((now + tr.phase * cyc) % cyc);
      let dist, dir; if (tt < Tf + 12) { dist = runPos(Ln, Math.min(tt, Tf - 0.001)); dir = 1; } else { dist = Ln.len - runPos(Ln, Math.min(tt - Tf - 12, Tf - 0.001)); dir = -1; }
      // right-hand running: forward trains use the +n track (right of +d), returning trains the -n track
      const side = dir > 0 ? 1 : -1, nx = -Ln.dz, nz = Ln.dx;
      const head = Ln.a0 + dist;
      for (let car = 0; car < 3; car++) {
        const idx = tr.idx * 3 + car, u = head - dir * (car * 31.5 + 15);
        const [x, z] = D.tramPoint(Ln, u), vx = x + nx * side * T.TRACK, vz = z + nz * side * T.TRACK;
        if (Math.abs(vx - px) > 1400 || Math.abs(vz - pz) > 1400) { mesh.setMatrixAt(idx, HIDE); continue; }
        let y = 0.55; const sp = D.spansOnLine(Ln.id); if (sp.length) y += D.elevOnLine(Ln.id, x, z);
        q.setFromAxisAngle(AY, Math.atan2(dir * Ln.dx, dir * Ln.dz)); p.set(vx, y, vz); s.set(1, 1, 1);
        mesh.setMatrixAt(idx, m.compose(p, q, s));
      }
    }
    mesh.instanceMatrix.needsUpdate = true;
  }
  return { update, mesh };
}

// ---------------------------------------------------------------- map layer: purple dashed corridors with station dots
export function drawTramMap(ctx, v) {
  const { X, Y, S, vis } = v; if (S < 0.025) return;
  for (const L of T.LINES) {
    const a = D.tramPoint(L, L.a0), b = D.tramPoint(L, L.a1), col = '#' + L.col.toString(16).padStart(6, '0');
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = Math.max(2.4, 26 * S + 1.5); ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke();
    ctx.strokeStyle = col; ctx.lineWidth = Math.max(1.6, 20 * S); ctx.setLineDash([Math.max(6, 120 * S), Math.max(3, 40 * S)]); ctx.beginPath(); ctx.moveTo(X(a[0]), Y(a[1])); ctx.lineTo(X(b[0]), Y(b[1])); ctx.stroke(); ctx.setLineDash([]);
    for (let k = 0; k <= L.nst; k++) { const p = D.tramPointAt(L, k * L.gap); if (!vis(p[0], p[1], 40, 40)) continue; ctx.fillStyle = '#fff'; ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(X(p[0]), Y(p[1]), Math.max(2.5, 9 * S), 0, 6.283); ctx.fill(); ctx.stroke(); }
  }
}
