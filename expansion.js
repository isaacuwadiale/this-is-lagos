// This Is Lagos - EXPANSION (7 extra city-sized blocks around the original city).
// Streams exactly like the old city: a chunk is built only when you are near it and freed when you leave. Nothing is downloaded, nothing is kept for the whole map.
import * as THREE from 'three';
import * as D from './expansion-data.js';
import { MB, rgb, tint, makeFacadeTextures, makeWaterTexture, makeSignAtlas, signCellGeo, SIGN_CELLS, nameTexture, boxBase, makeTreeGeos, FACADE_COUNT } from './expansion-gfx.js';
import { buildRoads } from './expansion-roads.js';
import { emitLot } from './expansion-lots.js';
import { buildTram, createTrains, drawTramMap, stationName } from './expansion-tram.js';
import { obbVsAabb, circleVsAabb } from './collision.js';

const CS = D.CS, CONC = [0.6, 0.61, 0.62], PAR = [0.74, 0.75, 0.76], key = (a, b) => a + ',' + b;
const RED_ON = [1, 0.12, 0.08], RED_OFF = [0.22, 0.04, 0.03], YEL_ON = [1, 0.8, 0.1], YEL_OFF = [0.22, 0.18, 0.03], GRN_ON = [0.1, 1, 0.4], GRN_OFF = [0.03, 0.2, 0.09];

export function createExpansion({ scene, IS_MOBILE = false, usedNames = [] }) {
  D.initExpansion(usedNames);
  const EXP = { WORLD_HALF: D.WORLD_HALF, stats: D.STATS };

  // ------------------------------------------------------------ shared materials / geometry (created once)
  const facadeTex = makeFacadeTextures(IS_MOBILE), waterTex = makeWaterTexture(), signAtlas = makeSignAtlas();
  const vcStd = (o = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, ...o });
  const roadMat = vcStd({ roughness: 0.93 }); roadMat.polygonOffset = true; roadMat.polygonOffsetFactor = -1; roadMat.polygonOffsetUnits = -1;
  const paintMat = new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
  const groundMat = vcStd({ roughness: 0.95 }); groundMat.polygonOffset = true; groundMat.polygonOffsetFactor = 2; groundMat.polygonOffsetUnits = 2;
  const patchMat = vcStd({ roughness: 0.95 }); patchMat.polygonOffset = true; patchMat.polygonOffsetFactor = 1; patchMat.polygonOffsetUnits = 1;
  const solidMat = vcStd({ roughness: 0.82 });
  const facadeMats = facadeTex.map((t, i) => new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emi, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: i <= 2 || i === 10 ? 0.35 : 0.7, metalness: i <= 2 || i === 10 ? 0.25 : 0.02 }));
  const waterMat = new THREE.MeshStandardMaterial({ map: waterTex, vertexColors: true, roughness: 0.12, metalness: 0.08, transparent: true, opacity: 0.9 });
  const seaMat = new THREE.MeshStandardMaterial({ map: waterTex, color: 0x4b8fa8, roughness: 0.14, metalness: 0.1, transparent: true, opacity: 0.94 });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0xd9c797, roughness: 1 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.6, metalness: 0.4 });
  const headBodyMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.7 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
  const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xcfcab0 });
  const signMat = new THREE.MeshBasicMaterial({ map: signAtlas, transparent: true, alphaTest: 0.4, side: THREE.DoubleSide });
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  const BOXB = boxBase(), treeGeos = makeTreeGeos();
  const signGeos = {}; for (const c of Object.values(SIGN_CELLS)) signGeos[c] = signCellGeo(c, 6.4, 6.4);
  const boardGeo = new THREE.PlaneGeometry(1, 1);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color(), AY = new THREE.Vector3(0, 1, 0);
  function inst(geo, material, recs, group, colored) {
    if (!recs.length) return null;
    const m = new THREE.InstancedMesh(geo, material, recs.length);
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i]; _p.set(r.x, r.y, r.z); _q.setFromAxisAngle(AY, r.ry || 0); _s.set(r.sx ?? 1, r.sy ?? 1, r.sz ?? 1);
      m.setMatrixAt(i, _m.compose(_p, _q, _s)); if (colored) m.setColorAt(i, _c.setRGB(r.r ?? 1, r.g ?? 1, r.b ?? 1));
    }
    m.instanceMatrix.needsUpdate = true; if (m.instanceColor) m.instanceColor.needsUpdate = true; group.add(m); return m;
  }
  // street-name board textures are shared by name and freed when the last chunk using them unloads
  const boardCache = new Map();
  function boardMat(text, kind, entry) {
    const k = kind + '|' + text; let b = boardCache.get(k);
    if (!b) { const tex = nameTexture(text, kind); b = { tex, mat: new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide }), n: 0, k }; boardCache.set(k, b); }
    b.n++; entry.disposables.push({ dispose() { if (--b.n <= 0) { b.tex.dispose(); b.mat.dispose(); boardCache.delete(b.k); } } });
    return b.mat;
  }

  // ------------------------------------------------------------ the sea (south-middle block) and its beach: persistent, 3 meshes
  {
    const sea = new THREE.Mesh(new THREE.PlaneGeometry(10200, 10450, 1, 1), seaMat); sea.rotation.x = -Math.PI / 2; sea.position.set(0, -0.9, 5400 + 5225);
    const uv = sea.geometry.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * 170, uv.getY(i) * 170);
    scene.add(sea);
    const strip = (w, d, x, z) => { const b = new THREE.Mesh(BOXB, sandMat); b.scale.set(w, 0.15, d); b.position.set(x, -0.3, z); b.matrixAutoUpdate = false; b.updateMatrix(); scene.add(b); };
    strip(10500, 150, 0, 5325); strip(150, 10350, -5175, 5400 + 5175); strip(150, 10350, 5175, 5400 + 5175);
  }

  // ------------------------------------------------------------ chunk lifecycle
  const states = new Map(), collGrid = new Map();
  // 'full' = new-city chunk, 'tram' = inside the old city / sea but a tram corridor crosses it (only the track is added), 'none'
  EXP.chunkMode = (cx, cz) => {
    const x0 = cx * CS, x1 = x0 + CS, z0 = cz * CS, z1 = z0 + CS;
    if (x1 < -D.WORLD_HALF || x0 > D.WORLD_HALF || z1 < -D.WORLD_HALF || z0 > D.WORLD_HALF) return 'none';
    const inOldBox = x0 >= -D.OLD_HALF && x1 <= D.OLD_HALF && z0 >= -D.OLD_HALF && z1 <= D.OLD_HALF, sea = x0 >= -D.OLD_HALF && x1 <= D.OLD_HALF && z0 >= D.OLD_HALF;
    if (inOldBox || sea) return D.tramHitsRect(x0, x1, z0, z1, 14) && !sea ? 'tram' : (sea && D.tramHitsRect(x0, x1, z0, z1, 14) ? 'tram' : 'none');
    return 'full';
  };
  EXP.wantsChunk = (cx, cz) => EXP.chunkMode(cx, cz) !== 'none';
  EXP.buildChunk = (cx, cz, entry, job) => {
    const group = entry.group, k = key(cx, cz);
    const st = { cx, cz, A: new MB(), P: new MB(), S: new MB(), G: new MB(), W: new MB(), F: Array.from({ length: FACADE_COUNT }, () => new MB()),
      colliders: [], sig: [], boards: [], poleRecs: [],
      inst: { pole: [], arm: [], head: [], beam: [], hanger: [], sigHead: [], sigLamp: [], tree: [], palm: [], bush: [], sign: Object.fromEntries(Object.values(SIGN_CELLS).map(c => [c, []])) } };
    st.inst.pole = st.poleRecs;
    entry.exp = st; states.set(k, st); collGrid.set(k, st.colliders);
    let net = null;
    if (EXP.chunkMode(cx, cz) === 'tram') { job(() => buildTram(st, null)); job(() => finish(st, entry, group)); return; }
    job(() => terrain(st, entry));
    job(() => { net = D.network(cx, cz); buildRoads(st, net); });
    job(() => spans(st, entry));
    job(() => rivers(st, entry));
    job(() => buildTram(st, net));
    job(() => { for (const lot of D.lotsInChunk(cx, cz)) emitLot(st, lot); });
    job(() => finish(st, entry, group));
  };
  EXP.unloadChunk = ch => { const k = key(ch.cx, ch.cz); states.delete(k); collGrid.delete(k); };

  // ------------------------------------------------------------ ground: flat patches, carved river valleys
  function terrain(st, entry) {
    const { cx, cz } = st, x0 = cx * CS, z0 = cz * CS;
    const carved = !!(D.riverBucket(cx, cz));
    const N = carved ? 30 : 6, step = CS / N, G = st.G;
    const verts = [], cols = [], idx = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = x0 + i * step, z = z0 + j * step; let y = -0.2, c;
      const u = D.urban(x, z), nz = D.vnoise(x / 70, z / 70, 12), nz2 = D.vnoise(x / 17, z / 17, 13);
      const bush = D.bushAt(x, z);
      const g = bush ? [0.3, 0.46, 0.25] : [0.46 + 0.06 * nz, 0.62 - 0.06 * nz, 0.38];
      const dust = [0.6, 0.58, 0.5];
      c = [g[0] + (dust[0] - g[0]) * u * 0.55 + 0.03 * nz2, g[1] + (dust[1] - g[1]) * u * 0.55, g[2] + (dust[2] - g[2]) * u * 0.55];
      if (carved) {
        const q = D.riverQuery(x, z);
        if (q && q.sd < 16) {
          const t = Math.max(0, Math.min(1, q.sd / 16)), sm = t * t * (3 - 2 * t), bed = -2.7 - Math.min(Math.max(-q.sd, 0), 26) * 0.03;
          y = bed + (-0.2 - bed) * sm;
          const mud = [0.43, 0.35, 0.25], sand = [0.62, 0.55, 0.4];
          const k = q.sd < 0 ? 1 : Math.max(0, 1 - q.sd / 14);
          c = [c[0] + (sand[0] - c[0]) * Math.min(1, k * 1.2) , c[1] + (sand[1] - c[1]) * Math.min(1, k * 1.2), c[2] + (sand[2] - c[2]) * Math.min(1, k * 1.2)];
          if (q.sd < 2) c = [mud[0], mud[1], mud[2]];
        }
      }
      verts.push(x, y, z); cols.push(c[0], c[1], c[2]);
    }
    for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
      const mx = x0 + (i + 0.5) * step, mz = z0 + (j + 0.5) * step;
      if (!D.onMap(mx, mz) || D.inOld(mx, mz) || D.inSeaBlock(mx, mz)) continue;
      const a = j * (N + 1) + i, b = a + 1, c = a + N + 1, d = c + 1; idx.push(a, c, b, b, c, d);
    }
    if (!idx.length) return;
    const nor = new Array(verts.length).fill(0); for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3)); g.setIndex(idx);
    const m = new THREE.Mesh(g, groundMat); m.matrixAutoUpdate = false; entry.group.add(m); entry.disposables.push(g);
  }

  // ------------------------------------------------------------ rivers: water ribbon, banks with reeds and rocks
  function rivers(st, entry) {
    const { cx, cz } = st, x0 = cx * CS, z0 = cz * CS, x1 = x0 + CS, z1 = z0 + CS, W = st.W, YW = -1.0;
    const list = D.riverBucket(cx, cz); if (!list) return;
    const deep = [0.1, 0.33, 0.4], shallow = [0.36, 0.55, 0.48], edge = [0.5, 0.62, 0.5];
    for (const g of list) {
      const mx = (g.ax + g.bx) / 2, mz = (g.az + g.bz) / 2;
      if (mx < x0 || mx >= x1 || mz < z0 || mz >= z1) continue;
      const dx = g.bx - g.ax, dz = g.bz - g.az, L = Math.hypot(dx, dz), ux = dx / L, uz = dz / L, nx = -uz, nz = ux;
      const w0 = g.wa + 11, w1 = g.wb + 11, base = g.s * 92;
      const v = (t, side, w) => { const x = g.ax + dx * t + nx * side * w, z = g.az + dz * t + nz * side * w, f = Math.abs(side), c = f > 0.82 ? edge : f > 0.55 ? shallow : deep; return W.v(x, YW, z, 0, 1, 0, c[0], c[1], c[2], (base + t * L) / 80, side * w / 80); };
      const rows = []; for (const t of [0, 1]) { const w = t ? w1 : w0, r = []; for (const side of [-1, -0.8, -0.5, 0, 0.5, 0.8, 1]) r.push(v(t, side, w)); rows.push(r); }
      for (let q = 0; q < 6; q++) W.i.push(rows[0][q], rows[1][q], rows[1][q + 1], rows[0][q], rows[1][q + 1], rows[0][q + 1]);
      // round joint / pond at the start point of this segment
      const R = g.wa + 11, ctr = W.v(g.ax, YW, g.az, 0, 1, 0, deep[0], deep[1], deep[2], g.ax / 80, g.az / 80);
      let prev = -1;
      for (let q = 0; q <= 14; q++) { const a = q / 14 * Math.PI * 2, c = edge; const id = W.v(g.ax + Math.cos(a) * R, YW, g.az + Math.sin(a) * R, 0, 1, 0, c[0], c[1], c[2], (g.ax + Math.cos(a) * R) / 80, (g.az + Math.sin(a) * R) / 80); if (prev >= 0) W.i.push(ctr, id, prev); prev = id; }
      // reeds, bushes and rocks along both banks
      for (let t = 0.05; t < 1; t += 0.22) for (const side of [-1, 1]) {
        const r1 = D.hash(g.ri, g.s, Math.round(t * 10), side + 3), w = g.wa + (g.wb - g.wa) * t + 12 + r1 * 6;
        const x = g.ax + dx * t + nx * side * w, z = g.az + dz * t + nz * side * w;
        if (x < x0 || x >= x1 || z < z0 || z >= z1) continue;
        const q2 = D.riverQuery(x, z); if (!q2 || q2.sd < 8) continue;
        for (let n = 0; n < 3; n++) st.inst.bush.push({ x: x + (D.hash(n, r1 * 99, 1) - 0.5) * 10, y: -0.3, z: z + (D.hash(n, r1 * 99, 2) - 0.5) * 10, ry: n, sx: 0.8 + r1, sy: 1.2 + r1, sz: 0.8 + r1, r: 0.7, g: 0.95, b: 0.6 });
        if (r1 > 0.55) st.S.box(x - 1.5, x + 1.5, -0.4, 0.9, z - 1.2, z + 1.2, [0.45, 0.45, 0.43]);
      }
    }
  }

  // ------------------------------------------------------------ bridges and flyovers: deck skirts, parapets, pillars, overhead name boards
  function roadNear(x, z, line, margin) {
    for (const e of D.edgesInBox(x - 70, z - 70, x + 70, z + 70)) {
      if (!e.pieces.length || !D.isPresent(e) || e.line === line) continue;
      const t = Math.max(0, Math.min(1, ((x - e.ax) * (e.bx - e.ax) + (z - e.az) * (e.bz - e.az)) / (e.len * e.len)));
      if (Math.hypot(x - e.ax - (e.bx - e.ax) * t, z - e.az - (e.bz - e.az) * t) < e.info.hw + e.info.walk + margin) return true;
    }
    return false;
  }
  function spans(st, entry) {
    const { S, inst, colliders, cx, cz } = st;
    for (const sp of D.spansNearChunk(cx, cz)) {
      if (Math.floor(sp.cx / CS) !== cx || Math.floor(sp.cz / CS) !== cz) continue;
      const nx = -sp.dz, nz = sp.dx, outer = sp.hwid - 2, info = sp.info;
      const P = (s, o) => [sp.px + sp.dx * s + nx * o, sp.pz + sp.dz * s + nz * o];
      const overWater = (s) => { const [x, z] = P(s, 0), q = D.riverQuery(x, z); return !!q && q.sd < 12; };
      const hollow = (s, y) => sp.kind === 'flyover' ? y >= 11.2 : overWater(s);
      const ss = []; for (let s = 0; s <= sp.len + 0.01; s += 10) ss.push(Math.min(s, sp.len)); if (ss[ss.length - 1] < sp.len) ss.push(sp.len);
      for (let q = 0; q < ss.length - 1; q++) {
        const a = ss[q], b = ss[q + 1], ya = D.spanProfile(sp, a), yb = D.spanProfile(sp, b), hl = hollow((a + b) / 2, (ya + yb) / 2);
        for (const sd of [-1, 1]) {
          const pa = P(a, sd * outer), pb = P(b, sd * outer), ta = ya + 0.22, tb = yb + 0.22;
          const ba = hl ? Math.max(-0.2, ya - 2.8) : -0.3, bb = hl ? Math.max(-0.2, yb - 2.8) : -0.3;
          S.quad([pa[0], ba, pa[1]], [pb[0], bb, pb[1]], [pb[0], tb, pb[1]], [pa[0], ta, pa[1]], [sd * nx, 0, sd * nz], CONC);
          const ia = P(a, sd * (outer - 0.8)), ib = P(b, sd * (outer - 0.8));   // parapet: inner face + top
          S.quad([ia[0], ta, ia[1]], [ib[0], tb, ib[1]], [ib[0], tb + 1.6, ib[1]], [ia[0], ta + 1.6, ia[1]], [-sd * nx, 0, -sd * nz], PAR);
          S.quad([ia[0], ta + 1.6, ia[1]], [ib[0], tb + 1.6, ib[1]], [pb[0], tb + 1.6, pb[1]], [pa[0], ta + 1.6, pa[1]], [0, 1, 0], PAR);
        }
        if (hl) { const a1 = P(a, -outer), a2 = P(a, outer), b1 = P(b, -outer), b2 = P(b, outer); S.quad([a1[0], Math.max(-0.2, ya - 2.8), a1[1]], [b1[0], Math.max(-0.2, yb - 2.8), b1[1]], [b2[0], Math.max(-0.2, yb - 2.8), b2[1]], [a2[0], Math.max(-0.2, ya - 2.8), a2[1]], [0, -1, 0], [0.4, 0.41, 0.43]); }
      }
      for (let s = 20; s < sp.len - 10; s += 56) {   // pillars where the deck stands free
        const y = D.spanProfile(sp, s); if (!hollow(s, y)) continue;
        for (const sd of [-1, 1]) {
          const [x, z] = P(s, sd * info.hw * 0.55); if (sp.kind === 'flyover' && roadNear(x, z, sp.line, 6)) continue;
          const bed = overWater(s) ? -2.7 : -0.2;
          S.box(x - 2.4, x + 2.4, bed, y - 2.8, z - 2.4, z + 2.4, CONC);
          colliders.push({ minX: x - 2.5, maxX: x + 2.5, minZ: z - 2.5, maxZ: z + 2.5, pillar: 1 });
        }
      }
      if (sp.kind === 'flyover') {   // overhead green name board at both ends of a flyover, with the crossing road's name
        const t = sp.crossKey[0], [ii, kk] = sp.crossKey.slice(1).split(':'), line = t === 'H' ? 'H' + kk : 'V' + ii, name = D.roadName(line, D.namePart(t === 'H' ? 'H' : 'V', t === 'H' ? +kk : +ii, sp.cz));
        for (const [s, face] of [[-26, -1], [sp.len + 26, 1]]) {
          const [x, z] = P(s, 0);
          for (const sd of [-1, 1]) { const [px2, pz2] = P(s, sd * (outer + 2)); inst.pole.push({ x: px2, y: 0, z: pz2, sx: 1.3, sy: 21, sz: 1.3 }); colliders.push({ minX: px2 - 1, maxX: px2 + 1, minZ: pz2 - 1, maxZ: pz2 + 1 }); }
          inst.beam.push({ x, y: 20, z, ry: Math.atan2(-nz, nx), sx: (outer + 2) * 2, sy: 1.2, sz: 1.2 });
          st.boards.push({ text: name + '  \u2192 Flyover', kind: 'hwy', x, y: 14.5, z, ry: Math.atan2(face * sp.dx, face * sp.dz), w: 40, h: 7.5 });
        }
      }
    }
  }

  // ------------------------------------------------------------ finish: turn the builders into meshes
  function finish(st, entry, group) {
    const add = (mb, mat) => { const m = mb.mesh(mat); if (m) { group.add(m); entry.disposables.push(m.userData.geo); } };
    add(st.A, roadMat); add(st.P, paintMat); add(st.S, solidMat); add(st.G, patchMat); add(st.W, waterMat);
    st.F.forEach((mb, i) => add(mb, facadeMats[i]));
    const I = st.inst;
    inst(BOXB, poleMat, I.pole, group); inst(BOXB, poleMat, I.arm, group); inst(BOXB, lampHeadMat, I.head, group); inst(BOXB, poleMat, I.beam, group); inst(BOXB, headBodyMat, I.hanger, group);
    inst(BOXB, headBodyMat, I.sigHead, group);
    for (let i = 0; i < I.sigLamp.length; i++) { const r = I.sigLamp[i], q = r.q; if (r.fixed) continue; if (r.grp === -1) { const c = q === 2 ? GRN_ON : q === 0 ? RED_OFF : YEL_OFF; r.r = c[0]; r.g = c[1]; r.b = c[2]; } else { const c = q === 0 ? RED_ON : q === 1 ? YEL_OFF : GRN_OFF; r.r = c[0]; r.g = c[1]; r.b = c[2]; } }
    st.lampMesh = inst(BOXB, lampMat, I.sigLamp, group, true);
    for (const jr of st.sig) jr.last = [-1, -1];
    for (const [cell, recs] of Object.entries(I.sign)) {
      if (!recs.length) continue;
      inst(signGeos[cell], signMat, recs, group);
      inst(BOXB, poleMat, recs.map(r => ({ x: r.x, y: 0, z: r.z, sx: 0.5, sy: r.y - 3, sz: 0.5 })), group);
    }
    inst(treeGeos.broad, treeMat, I.tree, group, true); inst(treeGeos.palm, treeMat, I.palm, group, true); inst(treeGeos.bush, treeMat, I.bush, group, true);
    for (const b of st.boards) {
      const mesh = new THREE.Mesh(boardGeo, boardMat(b.text, b.kind, entry)); const w = b.w || 26, h = b.h || 4.6;
      mesh.scale.set(w, h, 1); mesh.position.set(b.x, b.y, b.z); mesh.rotation.y = b.ry; mesh.matrixAutoUpdate = false; mesh.updateMatrix(); group.add(mesh);
      if (!b.w) { const back = new THREE.Mesh(BOXB, poleMat); back.scale.set(0.3, 0.3, 0.3); }
    }
  }

  const trains = createTrains(scene);
  // ------------------------------------------------------------ per frame
  const phase = (t) => [t < 14 ? 2 : t < 17 ? 1 : 0, t < 19 ? 0 : t < 33 ? 2 : t < 36 ? 1 : 0];
  let waterT = 0;
  EXP.update = (dt, px, pz) => {
    waterT += dt; waterTex.offset.set(waterT * 0.011, waterT * 0.007);
    const now = performance.now() / 1000; trains.update(now, px, pz);
    for (const st of states.values()) {
      if (!st.sig.length || !st.lampMesh) continue;
      if (Math.abs((st.cx + 0.5) * CS - px) > 700 || Math.abs((st.cz + 0.5) * CS - pz) > 700) continue;
      let dirty = false;
      for (const jr of st.sig) {
        const ph = phase((now + jr.off) % 38);
        for (let g = 0; g < 2; g++) {
          if (ph[g] === jr.last[g]) continue; jr.last[g] = ph[g];
          const c = [ph[g] === 0 ? RED_ON : RED_OFF, ph[g] === 1 ? YEL_ON : YEL_OFF, ph[g] === 2 ? GRN_ON : GRN_OFF];
          for (const lamps of jr.groups[g]) for (let q = 0; q < 3; q++) st.lampMesh.setColorAt(lamps[q], _c.setRGB(c[q][0], c[q][1], c[q][2]));
          dirty = true;
        }
      }
      if (dirty && st.lampMesh.instanceColor) st.lampMesh.instanceColor.needsUpdate = true;
    }
  };
  EXP.setNight = (n) => {   // n 0 (day) .. 1 (night)
    for (const m of facadeMats) m.emissiveIntensity = 0.95 * n;
    paintMat.color.setScalar(1 - 0.55 * n); lampHeadMat.color.setRGB(0.81 + 0.19 * n, 0.79 + 0.12 * n, 0.69 - 0.1 * n);
    waterMat.color.setScalar(1 - 0.35 * n); seaMat.color.setRGB(0.29 - 0.12 * n, 0.56 - 0.2 * n, 0.66 - 0.22 * n);
  };

  // ------------------------------------------------------------ height, collision
  EXP.heightAt = (x, z, curY) => {
    const dk = D.decksAt(x, z); if (!dk) return 0;
    let best = null, bd = 1e9; for (const d of dk) { const df = Math.abs(d.y - curY); if (df < bd) { bd = df; best = d; } }
    return best && bd < 3.4 ? best.y : 0;
  };
  function boxesNear(x, z, rad, fn) {
    for (let cx = Math.floor((x - rad) / CS); cx <= Math.floor((x + rad) / CS); cx++) for (let cz = Math.floor((z - rad) / CS); cz <= Math.floor((z + rad) / CS); cz++) {
      const l = collGrid.get(key(cx, cz)); if (l) for (const b of l) if (b.maxX >= x - rad && b.minX <= x + rad && b.maxZ >= z - rad && b.minZ <= z + rad) fn(b);
    }
  }
  // > 0 when the point is somewhere a person / car cannot be, at height y (ground y~0, deck y>3)
  function pointPen(x, z, y) {
    let pen = -Infinity;
    if (Math.abs(x) > D.WORLD_HALF - 30 || Math.abs(z) > D.WORLD_HALF - 30) pen = Math.max(pen, Math.max(Math.abs(x), Math.abs(z)) - (D.WORLD_HALF - 30));
    const dk = D.decksAt(x, z);
    if (y < 2.2) {
      const sea = D.seaDepth(x, z); if (sea > 0) pen = Math.max(pen, sea);
      const q = D.riverQuery(x, z); if (q && q.sd < D.RIVER_BLOCK) pen = Math.max(pen, D.RIVER_BLOCK - q.sd);
      if (dk) for (const d of dk) if (d.y - y > 1.0 && d.y <= 11.2) pen = Math.max(pen, d.y - y - 0.5);     // embankment of a ramp: solid at ground level
    } else if (dk) {
      let on = null, bd = 1e9; for (const d of dk) { const df = Math.abs(d.y - y); if (df < bd) { bd = df; on = d; } }
      if (on && bd < 3.4) { const edge = on.sp.hwid - 2.8; if (Math.abs(on.o) > edge) pen = Math.max(pen, Math.abs(on.o) - edge); }
      else pen = Math.max(pen, 4);                                                                  // stepped off a deck
    }
    return pen;
  }
  EXP.walkerPen = (x, z, r, y) => {
    let pen = pointPen(x, z, y);
    if (y < 2.2) boxesNear(x, z, r + 2, b => { if (b.sh && false) return; const p = circleVsAabb(x, z, r, b, 0.06); if (p > pen) pen = p; });
    return pen;
  };
  EXP.carBlocked = (cx, cz, yaw, hw, hl, y) => {
    const s = Math.sin(yaw), c = Math.cos(yaw);
    for (const [l, w] of [[0, 0], [hl, hw], [hl, -hw], [-hl, hw], [-hl, -hw], [hl, 0], [-hl, 0]]) if (pointPen(cx + s * l + c * w, cz + c * l - s * w, y) > 0) return true;
    if (y >= 2.2) return false;
    const o = { x: cx, z: cz, hw, hl, yaw }; let hit = false;
    boxesNear(cx, cz, Math.hypot(hw, hl) + 1, b => { if (!hit && obbVsAabb(o, b, 0.06)) hit = true; });
    return hit;
  };
  EXP.districtAt = D.districtAt;
  EXP.streetAt = D.streetAt;
  EXP.isWater = (x, z) => D.seaDepth(x, z) > 0 || ((q) => !!q && q.sd < 0)(D.riverQuery(x, z));
  EXP.isLandPoint = (x, z) => D.onMap(x, z) && !EXP.isWater(x, z);
  EXP.searchStreets = D.searchStreets;
  EXP.streetIndex = () => D.streetIndex();
  EXP.places = () => {   // things the map search can fly to
    const out = [];
    for (const [bx, bz, nm] of BLOCKS) out.push({ name: nm.split(' ').map(w => w[0] + w.slice(1).toLowerCase()).join(' '), sub: 'District \u00b7 New Lagos', x: bx * D.BLOCK, z: bz * D.BLOCK, s: 0.05 });
    out.push({ name: 'Atlantic Ocean', sub: 'Sea', x: 0, z: 10500, s: 0.05 });
    D.RIVERS.forEach((r, i) => { const m = r.pts[r.pts.length >> 1]; out.push({ name: D.RIVER_NAMES[i % D.RIVER_NAMES.length], alias: 'river creek water', sub: 'River \u00b7 New Lagos', x: m.x, z: m.z, s: 0.3 }); });
    for (const L of D.TRAM.LINES) { const a = D.tramPointAt(L, L.len / 2); out.push({ name: L.name, alias: 'train tram rail', sub: 'Tram line', x: a[0], z: a[1], s: 0.06 }); for (let k = 0; k <= L.nst; k++) { const p = D.tramPointAt(L, k * L.gap); out.push({ name: stationName(L, k) + ' Tram Station', alias: 'train tram rail', sub: L.name, x: p[0], z: p[1], s: 0.9 }); } }
    let f = 0, b = 0; for (const sp of D.SPANS) { if (sp.tram) continue; if (sp.kind === 'flyover') { if (f++ % 4 === 0) out.push({ name: 'Flyover ' + f, alias: 'overpass bridge', sub: 'Flyover \u00b7 ' + D.roadName(sp.line, 0), x: sp.cx, z: sp.cz, s: 0.5 }); } else out.push({ name: 'Bridge ' + (++b), alias: 'river crossing', sub: 'Bridge \u00b7 ' + D.roadName(sp.line, D.namePart(sp.t, sp.idx, sp.t === 'H' ? sp.cx : sp.cz)), x: sp.cx, z: sp.cz, s: 0.5 }); }
    return out;
  };
  EXP.freePoint = (x, z) => {   // nearest sensible standing point (not in water, on the map)
    x = Math.max(-D.WORLD_HALF + 60, Math.min(D.WORLD_HALF - 60, x)); z = Math.max(-D.WORLD_HALF + 60, Math.min(D.WORLD_HALF - 60, z));
    if (!EXP.isWater(x, z)) return [x, z];
    for (let r = 40; r < 400; r += 40) for (let a = 0; a < 6.28; a += 0.5) { const px = x + Math.cos(a) * r, pz = z + Math.sin(a) * r; if (!EXP.isWater(px, pz) && D.onMap(px, pz)) return [px, pz]; }
    return [x, z];
  };

  // ------------------------------------------------------------ map layer
  const BLOCKS = [[-1, -1, 'IKEJA HEIGHTS'], [0, -1, 'OGUN GATEWAY'], [1, -1, 'IKORODU RIDGE'], [-1, 0, 'BADAGRY CORRIDOR'], [1, 0, 'LEKKI-EPE CORRIDOR'], [-1, 1, 'AMUWO WATERSIDE'], [1, 1, 'IBEJU COAST']];
  EXP.drawMapGround = (ctx, v) => {   // land, sea, beach, bushland, rivers (under the roads)
    const { X, Y, S, wx0, wx1, wz0, wz1 } = v;
    ctx.fillStyle = '#f2efe9';
    for (let bx = -1; bx <= 1; bx++) for (let bz = -1; bz <= 1; bz++) { if (!bx && !bz) continue; if (bx === 0 && bz === 1) continue; ctx.fillRect(X(bx * D.BLOCK - 5250), Y(bz * D.BLOCK - 5250), 10500 * S + 0.5, 10500 * S + 0.5); }
    ctx.fillStyle = '#f3e6c0'; ctx.fillRect(X(-5250), Y(5250), 10500 * S, 10500 * S);
    ctx.fillStyle = '#aadaff'; ctx.fillRect(X(D.SEA_WATER.x0), Y(D.SEA_WATER.z0), (D.SEA_WATER.x1 - D.SEA_WATER.x0) * S, (D.WORLD_HALF - D.SEA_WATER.z0) * S);
    if (S >= 0.02) { ctx.fillStyle = '#cde6bd'; for (const b of D.BUSH_AREAS) { if (!v.vis(b.x, b.z, b.r, b.r)) continue; ctx.beginPath(); ctx.arc(X(b.x), Y(b.z), b.r * S, 0, 6.283); ctx.fill(); } }
    ctx.strokeStyle = '#aadaff'; ctx.fillStyle = '#aadaff'; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    for (const r of D.RIVERS) {
      const p = r.pts; if (!v.vis((p[0].x + p[p.length - 1].x) / 2, (p[0].z + p[p.length - 1].z) / 2, 3000, 3000)) continue;
      for (let i = 0; i < p.length - 1; i++) { ctx.lineWidth = Math.max(1.6, (p[i].w + p[i + 1].w) * S); ctx.beginPath(); ctx.moveTo(X(p[i].x), Y(p[i].z)); ctx.lineTo(X(p[i + 1].x), Y(p[i + 1].z)); ctx.stroke(); }
    }
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  };
  EXP.drawMapRoads = (ctx, v) => {
    const { X, Y, S, wx0, wx1, wz0, wz1, halo, label } = v;
    const hwyOnly = S < 0.06, roads = D.roadsForMap(wx0 - 460, wz0 - 460, wx1 + 460, wz1 + 460, hwyOnly);
    const stroke = (r, w, col) => { ctx.strokeStyle = col; ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(X(r.ax), Y(r.az)); ctx.lineTo(X(r.bx), Y(r.bz)); ctx.stroke(); };
    if (S >= 0.25) for (const r of roads) stroke(r, (r.info.hw + r.info.walk) * 2 * S, '#e8dccf');
    const cas = S < 0.3 ? 1.2 : 2.2;
    for (const r of roads) stroke(r, Math.max(1.4, r.info.hw * 2 * S + cas), r.info.hwy ? '#d9b455' : '#cfd3d8');
    for (const r of roads) stroke(r, Math.max(0.9, r.info.hw * 2 * S), r.info.hwy ? '#fde293' : '#ffffff');
    if (S >= 0.55) for (const r of roads) { stroke(r, r.info.hw * 2 * S, '#50565a'); if (r.info.hwy) { ctx.setLineDash([6, 8]); stroke(r, Math.max(1, 0.5 * S), '#f1c84b'); ctx.setLineDash([]); } }
    // bridges (blue-edged) and flyovers (orange-edged)
    for (const sp of D.SPANS) {
      if (!v.vis(sp.cx, sp.cz, sp.len, sp.len)) continue;
      ctx.strokeStyle = sp.kind === 'flyover' ? '#ea7a35' : '#3b78d8'; ctx.lineWidth = Math.max(2.4, sp.info.hw * 2 * S + 3); ctx.beginPath(); ctx.moveTo(X(sp.px), Y(sp.pz)); ctx.lineTo(X(sp.px + sp.dx * sp.len), Y(sp.pz + sp.dz * sp.len)); ctx.stroke();
      ctx.strokeStyle = sp.kind === 'flyover' ? '#ffe3cf' : '#dce8ff'; ctx.lineWidth = Math.max(1, sp.info.hw * 2 * S); ctx.stroke();
    }
    drawTramMap(ctx, v);
    if (S >= 0.05) D.RIVERS.forEach((r, i) => { const m = r.pts[r.pts.length >> 1]; if (!v.vis(m.x, m.z, 0, 0)) return; const nm = D.RIVER_NAMES[i % D.RIVER_NAMES.length], x = X(m.x), y = Y(m.z); if (label(nm, x, y, nm.length * 6, 12)) halo(nm, x, y, '#3b78b5', 10.5, 600); });
    // building footprints when zoomed in
    if (S >= 0.7) {
      const col = { tower: '#bfc6d2', highrise: '#c9cfd9', hotel: '#d2c6d8', hospital: '#e6c6c6', mall: '#dcd4bf', park: '#cde6bd', bush: '#bad9a6' };
      for (let cx = Math.floor(wx0 / CS); cx <= Math.floor(wx1 / CS); cx++) for (let cz = Math.floor(wz0 / CS); cz <= Math.floor(wz1 / CS); cz++) {
        if (!EXP.wantsChunk(cx, cz)) continue;
        for (const l of D.lotsInChunk(cx, cz)) { ctx.fillStyle = col[l.type] || '#e3dfd6'; ctx.fillRect(X(l.x0 + 3), Y(l.z0 + 3), Math.max(1, (l.w - 6) * S), Math.max(1, (l.d - 6) * S)); }
      }
    }
    // names
    if (S >= 0.04) {
      let n = 0, seen = new Set();
      for (const r of roads) {
        if (!r.info.hwy || n > 40) continue; const mx = (r.ax + r.bx) / 2, mz = (r.az + r.bz) / 2; if (!v.vis(mx, mz, 0, 0)) continue;
        const name = D.roadName(r.info.id, D.namePart(r.info.t, r.info.idx, r.info.t === 'H' ? mx : mz)); if (seen.has(name + Math.round(mx / 2500) + Math.round(mz / 2500))) continue; seen.add(name + Math.round(mx / 2500) + Math.round(mz / 2500));
        const x = X(mx), y = Y(mz); if (label(name, x, y, name.length * 5.6, 12)) { halo(name, x, y, '#7a5a00', 10.5, 700); n++; }
      }
      if (S >= 0.5) for (const r of roads) {
        if (r.info.hwy || n > 120) continue; const mx = (r.ax + r.bx) / 2, mz = (r.az + r.bz) / 2; if (!v.vis(mx, mz, 0, 0)) continue;
        const name = D.roadName(r.info.id, D.namePart(r.info.t, r.info.idx, r.info.t === 'H' ? mx : mz)), x = X(mx), y = Y(mz);
        if (label(name, x, y, name.length * 5, 11)) { halo(name, x, y, '#3c4043', 9.5, 500); n++; }
      }
    }
    // district names
    if (S < 0.14) for (const [bx, bz, nm] of BLOCKS) { const x = X(bx * D.BLOCK), y = Y(bz * D.BLOCK); if (label(nm, x, y, nm.length * 8, 14)) halo(nm, x, y, '#5f6368', 12, 700, 2); }
    if (S < 0.14) { const x = X(0), y = Y(10500); if (label('ATLANTIC OCEAN', x, y, 120, 14)) halo('ATLANTIC OCEAN', x, y, '#2a6f9a', 13, 700, 3); }
  };

  return EXP;
}
