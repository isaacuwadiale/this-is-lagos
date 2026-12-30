import { lampUniforms, lampPaint } from './night-lamps.js';
// This Is Lagos - EXPANSION (7 extra city-sized blocks around the original city).
// Streams exactly like the old city: a chunk is built only when you are near it and freed when you leave. Nothing is downloaded, nothing is kept for the whole map.
import * as THREE from 'three';
import * as D from './expansion-data.js';
import * as U from './underpass.js';   // roads sunk under flyovers so that buses fit
import { keepVisible, keepVisibleLat, mipmapped } from './render-fixes.js';   // anti-flicker (thin paint / poles / sign textures)
import { MB, rgb, tint, makeFacadeTextures, makeWaterTexture, makeSignAtlas, signCellGeo, SIGN_CELLS, nameTexture, boxBase, makeTreeGeos, FACADE_COUNT } from './expansion-gfx.js';
import { buildRoads, junctionLamp, signals as ringSignals, ASPH, WHITE, YEL } from './expansion-roads.js';
import { emitLot } from './expansion-lots.js';
import { buildTram, createTrains, drawTramMap, stationName, crossingActive, XC } from './expansion-tram.js';
import { obbVsAabb, circleVsAabb } from './collision.js';
import { nowSec } from './lagos-time.js';

const CLIMB_RISE = 1.7;   // deck rise (above the vehicle) that still counts as a ramp to drive up; anything taller is the solid side of an embankment
const CS = D.CS, CONC = [0.6, 0.61, 0.62], PAR = [0.74, 0.75, 0.76], key = (a, b) => a + ',' + b;
const RED_ON = new THREE.Color(0xff2a1a).toArray(), RED_OFF = new THREE.Color(0x3a0c08).toArray(), YEL_ON = new THREE.Color(0xffc21a).toArray(), YEL_OFF = new THREE.Color(0x3a2c06).toArray(), GRN_ON = new THREE.Color(0x27e870).toArray(), GRN_OFF = new THREE.Color(0x06301a).toArray();   // exactly the old city's lit / dim lamp colours

export function createExpansion({ scene, IS_MOBILE = false, palmGeos = null, usedNames = [], oldRoadLive = () => false, oldRoadSpacing = 210, oldRoadHalf = 24 }) {
  D.OLDROAD.live = oldRoadLive; D.OLDROAD.spacing = oldRoadSpacing; D.OLDROAD.half = oldRoadHalf;   // tram crossings of the old avenue grid
  D.initExpansion(usedNames);
  U.buildUnderpasses();
  const EXP = { WORLD_HALF: D.WORLD_HALF, stats: D.STATS };

  // ------------------------------------------------------------ shared materials / geometry (created once)
  const facadeTex = makeFacadeTextures(IS_MOBILE), waterTex = makeWaterTexture(), signAtlas = makeSignAtlas();
  const vcStd = (o = {}) => new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, metalness: 0, ...o });
  const roadMat = vcStd({ roughness: 0.85 }); roadMat.polygonOffset = true; roadMat.polygonOffsetFactor = -1; roadMat.polygonOffsetUnits = -1;
  const paintMat = new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }); paintMat.userData.lat = true; keepVisibleLat(paintMat);   // painted lines never get thinner than ~1.6 screen pixels
  lampPaint(paintMat);
  const groundMat = vcStd({ roughness: 0.95 }); groundMat.polygonOffset = true; groundMat.polygonOffsetFactor = 2; groundMat.polygonOffsetUnits = 2;
  const patchMat = vcStd({ roughness: 0.95 }); patchMat.polygonOffset = true; patchMat.polygonOffsetFactor = 1; patchMat.polygonOffsetUnits = 1;
  const solidMat = vcStd({ roughness: 0.82 });
  // fine world-space grain + stains for asphalt, ground and concrete (one small shared texture)
  const grain = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d'), im = g.createImageData(128, 128);
    for (let i = 0; i < im.data.length; i += 4) { const v = 90 + Math.random() * 165; im.data[i] = im.data[i + 1] = im.data[i + 2] = v; im.data[i + 3] = 255; }
    g.putImageData(im, 0, 0); const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; return t; })();
  for (const m of [groundMat, patchMat, solidMat]) m.onBeforeCompile = sh => {
    lampUniforms(sh);
    sh.uniforms.grain = { value: grain };
    sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\n vW = (modelMatrix * vec4(position, 1.0)).xyz;');
    sh.fragmentShader = 'uniform sampler2D grain; varying vec3 vW;\n' + sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\n vec2 gp = vec2(vW.x + vW.y, vW.z + vW.y); diffuseColor.rgb *= 0.55 + 0.45 * texture2D(grain, gp / 9.0).r + 0.3 * texture2D(grain, gp / 173.0).r;');
  };
  const facadeMats = facadeTex.map((t, i) => new THREE.MeshStandardMaterial({ map: t.map, emissiveMap: t.emi, emissive: 0xffffff, emissiveIntensity: 0, vertexColors: true, roughness: i <= 2 || i === 10 ? 0.35 : 0.7, metalness: i <= 2 || i === 10 ? 0.25 : 0.02 }));
  const waterMat = new THREE.MeshStandardMaterial({ map: waterTex, vertexColors: true, roughness: 0.12, metalness: 0.08, transparent: true, opacity: 0.9 });
  const seaMat = new THREE.MeshStandardMaterial({ map: waterTex, color: 0x4b8fa8, roughness: 0.14, metalness: 0.1, transparent: true, opacity: 0.94 });
  const sandMat = new THREE.MeshStandardMaterial({ color: 0xd9c797, roughness: 1 });
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.6, metalness: 0.4 }); keepVisible(poleMat, { key: 'xpole' });
  const lampPoleMat = new THREE.MeshStandardMaterial({ color: 0xaeb4ba, roughness: 0.45, metalness: 0.4 }); keepVisible(lampPoleMat, { key: 'xpole' });
  // street lamp shapes, shared by every lamp: a curved arm of length 1 and a flat rounded head
  const lampArmGeo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, -2.8, 0), new THREE.Vector3(0.12, 0, 0), new THREE.Vector3(1, 0, 0)), 8, 0.28, 6);
  const lampHeadGeo = new THREE.SphereGeometry(0.5, 10, 6);
  const wireMat = new THREE.MeshStandardMaterial({ color: 0x050505, roughness: 0.7, metalness: 0.2 }); keepVisible(wireMat, { key: 'xwire' });   // tram overhead cable: black
  const busPoleMat = new THREE.MeshStandardMaterial({ color: 0x8b9096, roughness: 0.6, metalness: 0.4 }); keepVisible(busPoleMat, { extX: 0.28, extZ: 0.28, key: 'xbus' });   // the 0.28-wide bar under the round bus-stop sign
  const headBodyMat = new THREE.MeshStandardMaterial({ color: 0x1b1d20, roughness: 0.7 });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  const haloCv = document.createElement('canvas'); haloCv.width = haloCv.height = 64;
  { const g = haloCv.getContext('2d'), r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(90,180,255,0.9)'); r.addColorStop(0.35, 'rgba(50,140,255,0.45)'); r.addColorStop(1, 'rgba(30,110,255,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); }
  const haloMat = new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(haloCv), transparent: true, blending: THREE.AdditiveBlending, depthWrite: false, toneMapped: false });
  const lampDiscGeo = new THREE.CylinderGeometry(0.5, 0.5, 1, 24); lampDiscGeo.rotateX(Math.PI / 2); lampDiscGeo.translate(0, 0.5, 0);   // round signal lamp
  const lampHeadMat = new THREE.MeshBasicMaterial({ color: 0xd5d9e0 });
  mipmapped(signAtlas);   // mip-mapped atlas: lettering stays calm at a distance
  const signMat = new THREE.MeshBasicMaterial({ map: signAtlas, alphaTest: 0.4, side: THREE.DoubleSide });   // cut-out, not blended: blended signs were re-sorted every frame and popped
  const treeMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.9, flatShading: true });
  // ---- old-city bus stop parts: glass, round BUS STOP sign, BUS road legend
  const glassMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.08, metalness: 0.1, transparent: true, opacity: IS_MOBILE ? 0.42 : 0.3, depthWrite: false });
  const busPoleGeo = new THREE.CylinderGeometry(0.14, 0.14, 1, 8); busPoleGeo.translate(0, 0.5, 0);
  const busDiscGeo = new THREE.CylinderGeometry(1.96, 1.96, 0.4, 28); busDiscGeo.rotateX(Math.PI / 2);
  const busDiscMat = new THREE.MeshStandardMaterial({ color: 0x0b4fc4, roughness: 0.45, metalness: 0.1 });
  const planeXZ = new THREE.PlaneGeometry(1, 1); planeXZ.rotateX(-Math.PI / 2);
  const canvasTex = (w, h, draw) => { const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d')); const t = new THREE.CanvasTexture(c); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter; if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace; return t; };
  const busFaceMat = new THREE.MeshBasicMaterial({ alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2, map: canvasTex(256, 256, c => {
    c.strokeStyle = c.fillStyle = '#ffffff'; c.lineWidth = 9; c.beginPath(); c.arc(128, 128, 116, 0, Math.PI * 2); c.stroke(); c.textAlign = 'center'; c.textBaseline = 'middle';
    c.font = '900 92px "Arial Black", Arial, sans-serif'; c.fillText('BUS', 128, 94); c.font = '900 66px "Arial Black", Arial, sans-serif'; c.fillText('STOP', 128, 168); }) });
  const busMarkMat = new THREE.MeshBasicMaterial({ alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4, map: canvasTex(256, 128, c => {
    c.textAlign = 'center'; c.textBaseline = 'middle'; c.font = '900 100px "Arial Black", Arial, sans-serif'; const w = c.measureText('BUS').width; if (w > 0) c.font = '900 ' + Math.floor(100 * 226 / w) + 'px "Arial Black", Arial, sans-serif';
    c.fillStyle = c.strokeStyle = '#f4f2df'; c.lineJoin = 'round'; c.lineWidth = 7; c.strokeText('BUS', 128, 66); c.fillText('BUS', 128, 66); }) });
  const BOXB = boxBase(), treeGeos = makeTreeGeos();
  const signGeos = {}; for (const c of Object.values(SIGN_CELLS)) signGeos[c] = signCellGeo(c, 6.4, 6.4);
  const boardGeo = new THREE.PlaneGeometry(1, 1);
  const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color(), AY = new THREE.Vector3(0, 1, 0);
  function inst(geo, material, recs, group, colored) {
    if (!recs.length) return null;
    const m = new THREE.InstancedMesh(geo, material, recs.length);
    for (let i = 0; i < recs.length; i++) {
      const r = recs[i]; _p.set(r.x, r.y, r.z); _q.setFromAxisAngle(AY, r.ry || 0); _s.set(r.sx ?? 1, r.sy ?? 1, r.sz ?? 1);
      if (r.rz) _q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), r.rz));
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

  // Dedicated perimeter collector (ring road at +-5350). EVERY meeting of the ring with another road is a proper, traffic-light-controlled T-junction:
  //   - old-city avenues reach the ring through feeder roads (inner side), new-city roads end on the ring (outer side) - see expansion-data.js (every road is clipped at the ring);
  //   - the ring is the main road: its yellow centre line and lane dashes run straight through, its white edge line is only broken where a side road opens;
  //   - the side road stops at a thick stop line + zebra just before the ring; the ring's own approaches get a stop line + zebra beyond the side road;
  //   - signal gantries (same controller as the new-city junctions) stand on all three approaches.
  const RING_R = 5350, RING_H = 24;
  let RJ = null;   // every ring junction, computed once: { x, z, run: 'x'|'z' (axis the ring runs along here), u (coordinate along the ring), sd, kind, dir, hw, info, perp, clear, ringClear }
  function ringJunctions() {
    if (RJ) return RJ;
    RJ = [];
    const seen = new Set();
    const add = (run, sd, u, kind, dir, hw, info, perp, key, line) => {
      const k = run + sd + ':' + Math.round(u) + ':' + key; if (seen.has(k)) return; seen.add(k);
      const x = run === 'x' ? u : sd * RING_R, z = run === 'x' ? sd * RING_R : u;
      if (Math.abs(u) > RING_R - 80) return;                       // no junctions at the ring's corners
      const clear = kind === 'feeder' ? RING_H + 4 : (RING_H + hw * Math.sqrt(Math.max(0, 1 - perp * perp))) / Math.max(perp, 0.3) + 4;
      RJ.push({ x, z, line, run, u, sd, kind, dir, hw, info, perp, clear, ringClear: hw / Math.max(perp, 0.3) + 12, strip: kind === 'feeder' ? Math.max(0, hw - oldRoadHalf) : 0 });
    };
    const feederInfo = { lanes: 4, med: 0, hw: oldRoadHalf, walk: 0, hwy: false, speed: 50 };
    for (const sd of [-1, 1]) for (let idx = -24; idx <= 24; idx++) {
      const u = idx * oldRoadSpacing;
      const stp = D.tramStripAt(u), fHw = oldRoadHalf + stp, fInfo = stp ? { ...feederInfo, hw: fHw, med: 2 * stp } : feederInfo;   // v57: on a tram avenue the feeder carries the tram strip as a median
      if (oldRoadLive('x', idx, sd * 5170, 8)) add('x', sd, u, 'feeder', [0, -sd], fHw, fInfo, 1, 'F');   // north / south run: avenue along z
      if (oldRoadLive('z', idx, sd * 5170, 8)) add('z', sd, u, 'feeder', [-sd, 0], fHw, fInfo, 1, 'F');   // east / west run: avenue along x
    }
    for (const [bx0, bz0, bx1, bz1] of [[-RING_R - 40, -RING_R - 40, RING_R + 40, -RING_R + 40], [-RING_R - 40, RING_R - 40, RING_R + 40, RING_R + 40], [-RING_R - 40, -RING_R - 40, -RING_R + 40, RING_R + 40], [RING_R - 40, -RING_R - 40, RING_R + 40, RING_R + 40]])
      for (const e of D.edgesInBox(bx0, bz0, bx1, bz1)) {
        if (!e.pieces.length || !D.isPresent(e)) continue;
        for (const p of e.pieces) for (const [t, flag, sg] of [[p.t0, p.endA, 1], [p.t1, p.endB, -1]]) {
          if (flag !== 'ring') continue;
          const px = e.ax + (e.bx - e.ax) * t, pz = e.az + (e.bz - e.az) * t;
          const onNS = Math.abs(Math.abs(pz) - RING_R) < 2 && Math.abs(px) <= RING_R + 2, onEW = Math.abs(Math.abs(px) - RING_R) < 2 && Math.abs(pz) <= RING_R + 2;
          if (!onNS && !onEW) continue;
          const dir = [e.dx * sg, e.dz * sg], run = onNS ? 'x' : 'z', sd = onNS ? Math.sign(pz) : Math.sign(px), perp = onNS ? Math.abs(e.dz) : Math.abs(e.dx);
          add(run, sd, onNS ? px : pz, 'road', dir, e.info.hw, { lanes: e.info.lanes, med: e.info.med || 0, hw: e.info.hw, walk: e.info.walk, hwy: e.info.hwy, speed: e.info.speed }, perp, e.key, e.line);
        }
      }
    RJ.sort((p, q) => p.run === q.run ? (p.sd - q.sd || p.u - q.u) : (p.run < q.run ? -1 : 1));
    // neighbours along the same ring run: a ring approach that faces a junction closer than both clear zones carries lights only (no stop line / zebra on top of the other junction)
    for (let i = 0; i < RJ.length; i++) {
      const j = RJ[i]; j.paintLo = j.paintHi = true;
      for (let k = 0; k < RJ.length; k++) {
        const o = RJ[k]; if (o === j || o.run !== j.run || o.sd !== j.sd) continue;
        const gap = o.u - j.u, need = j.ringClear + o.ringClear + 34;
        if (gap > 0 && gap < need) j.paintHi = false;
        if (gap < 0 && -gap < need) j.paintLo = false;
      }
    }
    // v57: a feeder and a new-city road can meet the ring at (almost) the same place: their ring approaches would then carry two gantries side by side.
    // The first junction (lowest index) keeps its ring lights, the next one drops a ring approach whose gantry would stand within 18 units of one already there.
    for (let i = 0; i < RJ.length; i++) {
      const j = RJ[i]; j.dupHi = j.dupLo = false;
      for (let k = 0; k < i; k++) {
        const o = RJ[k]; if (o.run !== j.run || o.sd !== j.sd) continue;
        if (Math.abs((j.u + j.ringClear) - (o.u + o.ringClear)) < 18) j.dupHi = true;
        if (Math.abs((j.u - j.ringClear) - (o.u - o.ringClear)) < 18) j.dupLo = true;
      }
    }
    return RJ;
  }
  const junctionsIn = (x0, x1, z0, z1, pad = 0) => ringJunctions().filter(j => j.x >= x0 - pad && j.x < x1 + pad && j.z >= z0 - pad && j.z < z1 + pad);

  function ringArms(j) {
    const mk = (dx, dz, hw, info, clear, line) => ({ seg: { len: 600, line, trimA: { clear }, trimB: { clear } }, end: 'A', dx, dz, hw, hwy: info.hwy, lanes: info.lanes, line, info, ang: Math.atan2(dz, dx) });
    const ringInfo = { lanes: 4, med: 0, hw: RING_H, walk: 0, hwy: false, speed: 50 };
    return (j.run === 'x' ? [[1, 0, j.dupHi], [-1, 0, j.dupLo]] : [[0, 1, j.dupHi], [0, -1, j.dupLo]]).filter(a => !a[2]).map(([dx, dz]) => mk(dx, dz, RING_H, ringInfo, j.ringClear, 'RING'))
      .concat([mk(j.dir[0], j.dir[1], j.hw, j.info, j.clear, j.kind === 'road' ? j.line : 'FEEDER')]);
  }

  function boundaryRoads(st) {
    const { cx, cz, A, P } = st, x0 = cx * CS, x1 = x0 + CS, z0 = cz * CS, z1 = z0 + CS;
    const RING = RING_R, HALF = RING_H, Y = 0.06, MARK = 0.16, YEL_O = 0.8, EDGE_O = HALF - 1.1, DASH_P = 14, DASH_L = 6;
    const quad = (mb, a, b, c, d, y, col) => mb.quad([a[0], y, a[1]], [b[0], y, b[1]], [c[0], y, c[1]], [d[0], y, d[1]], [0, 1, 0], col);
    const stripX = (xa, xb, zc, half, y, col) => quad(A, [xa, zc-half], [xb, zc-half], [xb, zc+half], [xa, zc+half], y, col);
    const stripZ = (za, zb, xc, half, y, col) => quad(A, [xc-half, za], [xc+half, za], [xc+half, zb], [xc-half, zb], y, col);
    // paint along a road that runs along axis 'x' (at z = c) or 'z' (at x = c): from u = a to u = b, offset o from the centre line
    const mark = (run, c, a, b, o, w, col) => { if (b - a < 0.05) return; if (run === 'x') quad(P, [a, c+o-w/2], [b, c+o-w/2], [b, c+o+w/2], [a, c+o+w/2], MARK, col); else quad(P, [c+o-w/2, a], [c+o+w/2, a], [c+o+w/2, b], [c+o-w/2, b], MARK, col); };
    const pt = (x, z) => [x, MARK, z];
    const arrow = (x, z, dx, dz) => {   // the new city's direction arrow: triangle head + shaft, tip at +5.2, tail at -6.8
      const nx = -dz, nz = dx, at = (a, o) => pt(x + dx * a + nx * o, z + dz * a + nz * o);
      P.tri(at(-2.6, -1.65), at(-2.6, 1.65), at(5.2, 0), [0, 1, 0], WHITE);
      P.quad(at(-6.8, -0.55), at(-2.6, -0.55), at(-2.6, 0.55), at(-6.8, 0.55), [0, 1, 0], WHITE);
    };
    const inX = (v) => v >= x0 && v < x1, inZ = (v) => v >= z0 && v < z1;
    const near = ringJunctions();
    // ---- ring strips (asphalt + centre / lane / edge paint), one per side
    for (const run of ['x', 'z']) for (const sd of [-1, 1]) {
      const c = sd * RING, lo = run === 'x' ? x0 : z0, hi = run === 'x' ? x1 : z1, ol = run === 'x' ? z0 : x0, oh = run === 'x' ? z1 : x1;
      if (c < ol - HALF || c > oh + HALF) continue;
      const a = Math.max(lo, -RING), b = Math.min(hi, RING); if (b <= a) continue;
      if (run === 'x') stripX(a, b, c, HALF, Y, ASPH); else stripZ(a, b, c, HALF, Y, ASPH);
      const js = near.filter(j => j.run === run && j.sd === sd);
      mark(run, c, a, b, -YEL_O, 0.65, YEL); mark(run, c, a, b, YEL_O, 0.65, YEL);   // centre double line runs straight through every junction (the ring is the main road)
      // white edge lines: broken only where a side road opens on that side (the side the road lies on: the inner side for feeders, the outer side for new roads)
      for (const side of [-1, 1]) {
        const gaps = js.filter(j => Math.sign(run === 'x' ? j.dir[1] : j.dir[0]) === side)   // the road leaves the ring towards this side
          .map(j => [j.u - j.hw / Math.max(j.perp, 0.3) - 2, j.u + j.hw / Math.max(j.perp, 0.3) + 2]).sort((p, q) => p[0] - q[0]);
        let cur = a;
        for (const [g0, g1] of gaps) { if (g0 > cur) mark(run, c, cur, Math.min(g0, b), side * EDGE_O, 0.55, WHITE); cur = Math.max(cur, g1); }
        if (cur < b) mark(run, c, cur, b, side * EDGE_O, 0.55, WHITE);
      }
      // lane dashes (4 lanes) and direction arrows, kept clear of every junction's zebra / stop-line zone
      const busy = u => js.some(j => Math.abs(u - j.u) < j.ringClear + 18);
      for (let q = Math.ceil((a + 2) / DASH_P) * DASH_P; q <= b - DASH_L; q += DASH_P) { if (busy(q) || busy(q + DASH_L)) continue; for (const o of [-12, 12]) mark(run, c, q, q + DASH_L, o, 0.5, WHITE); }
      for (let q = Math.ceil((a + 40) / 70) * 70; q < b - 40; q += 70) {   // +u traffic keeps to the +n side: n = (0, 1) along x, (-1, 0) along z
        if (busy(q) || busy(q - 8) || busy(q + 8)) continue;
        if (run === 'x') { arrow(q, c + 9.1, 1, 0); arrow(q + 35, c - 9.1, -1, 0); } else { arrow(c - 9.1, q, 0, 1); arrow(c + 9.1, q + 35, 0, -1); }
      }
    }
    // ---- feeders: old-city avenue ends carried on to the ring, painted exactly like the avenue (yellow double, white edges, white dashes, arrows), with a stop line + zebra at the ring
    for (const j of near) {
      if (j.kind !== 'feeder') continue;
      const run = j.run, c = j.u, sd = j.sd;   // the feeder runs across the ring: along z when the ring runs along x
      const fa = run === 'x' ? 'z' : 'x', f0 = sd * 5180, f1 = sd * (RING - HALF);   // feeder spans f0 .. f1 along fa
      const lo = Math.min(f0, f1), hi = Math.max(f0, f1), cl = lo + 0, ch = hi + 0;
      const inChunk = run === 'x' ? inX(c) : inZ(c); if (!inChunk) continue;
      // asphalt
      const sp = j.strip;   // half-width of the tram strip in the middle of this feeder (0 = ordinary feeder)
      if (run === 'x') stripZ(lo, hi, c, j.hw, Y, ASPH); else stripX(lo, hi, c, j.hw, Y, ASPH);
      // paint runs from the gate (5180) to 44 before the ring's edge (zebra + stop line + arrows live in that last stretch)
      const edgeP = RING - (j.clear + 16);   // distance of the last lane mark from the origin (the ring's centre line is at RING)
      const q0 = sd > 0 ? 5180 : -edgeP, q1 = sd > 0 ? edgeP : -5180;
      const fm = (o, w, col, a2 = q0, b2 = q1) => { if (fa === 'z') quad(P, [c+o-w/2, a2], [c+o+w/2, a2], [c+o+w/2, b2], [c+o-w/2, b2], MARK, col); else quad(P, [a2, c+o-w/2], [b2, c+o-w/2], [b2, c+o+w/2], [a2, c+o+w/2], MARK, col); };
      if (sp) { fm(-sp - 0.6, 0.6, WHITE); fm(sp + 0.6, 0.6, WHITE); } else { fm(-YEL_O, 0.65, YEL); fm(YEL_O, 0.65, YEL); }   // tram avenue: solid white along the tram strip instead of the yellow centre line
      fm(-EDGE_O - sp, 0.6, WHITE); fm(EDGE_O + sp, 0.6, WHITE);
      for (let q = Math.ceil((q0 + 2) / DASH_P) * DASH_P; q <= q1 - DASH_L; q += DASH_P) for (const o of [-12 - sp, 12 + sp]) fm(o, 0.5, WHITE, q, q + DASH_L);
      // arrows: traffic from the city (outbound, towards the ring) and from the ring (inbound), +n side rule; direction vectors
      const out = [-j.dir[0], -j.dir[1]];   // towards the ring
      for (let q = q0 + 40; q < q1 - 34; q += 56) {
        const px = fa === 'z' ? c : q, pz = fa === 'z' ? q : c, nx = -out[1], nz = out[0];
        arrow(px + nx * (9.1 + sp), pz + nz * (9.1 + sp), out[0], out[1]); arrow(px - nx * (9.1 + sp) + out[0] * 28, pz - nz * (9.1 + sp) + out[1] * 28, -out[0], -out[1]);
      }
    }
    // ---- stop lines + zebras: feeder arm, and the ring's own two approaches of every junction owned by this chunk
    const zebra = (j, arm, clear, hw, strip = 0) => {   // arm = { dx, dz } outward from the junction; clear = distance from the junction centre to the first zebra stripe
      const dx = arm.dx, dz = arm.dz, nx = -dz, nz = dx, at = (s, o) => pt(j.x + dx * s + nx * o, j.z + dz * s + nz * o);
      for (let o = -hw + 1.5; o < hw - 1; o += 4) if (Math.abs(o) > strip + 1) P.quad(at(clear + 2, o - 0.9), at(clear + 8, o - 0.9), at(clear + 8, o + 0.9), at(clear + 2, o + 0.9), [0, 1, 0], WHITE);
      P.quad(at(clear + 10.2, -strip - 0.3), at(clear + 11.6, -strip - 0.3), at(clear + 11.6, -(hw - 0.3)), at(clear + 10.2, -(hw - 0.3)), [0, 1, 0], WHITE);   // stop line across the inbound lanes (right-hand traffic: -n side)
    };
    for (const j of junctionsIn(x0, x1, z0, z1)) {
      if (j.kind === 'feeder') zebra(j, { dx: j.dir[0], dz: j.dir[1] }, j.clear, j.hw, j.strip);
      const ra = j.run === 'x' ? [[1, 0, j.paintHi], [-1, 0, j.paintLo]] : [[0, 1, j.paintHi], [0, -1, j.paintLo]];
      for (const [dx, dz, ok] of ra) if (ok) zebra(j, { dx, dz }, j.ringClear, HALF);
      // ---- traffic lights: a gantry on every approach, same controller / phases as the new-city junctions
      ringSignals(st, { x: j.x, z: j.z, arms: ringArms(j) }, Math.max(HALF, j.hw));
      junctionLamp(st, j.x, j.z, ringArms(j));
    }
    // Join the four corners so the collector is a continuous loop.
    if ((cx === -18 || cx === 17) && (cz === -18 || cz === 17)) {
      const x = Math.sign(cx) * RING, z = Math.sign(cz) * RING;
      quad(A, [x-HALF,z-HALF], [x+HALF,z-HALF], [x+HALF,z+HALF], [x-HALF,z+HALF], Y, ASPH);
    }
  }

  // Two-lane service lane between stacked blocks: asphalt from road edge to road edge, a dashed yellow centre line, white edge lines.
  function serviceLane(st, ln) {
    const [a, b, c, d] = ln.pts, Y = 0.05;
    st.A.quad([a[0], Y, a[1]], [b[0], Y, b[1]], [c[0], Y, c[1]], [d[0], Y, d[1]], [0, 1, 0], ASPH);
    const west = (z) => (z === ln.z0 ? a[0] : d[0]), east = (z) => (z === ln.z0 ? b[0] : c[0]), zm = (ln.z0 + ln.z1) / 2;
    const wx = (west(ln.z0) + west(ln.z1)) / 2, ex = (east(ln.z0) + east(ln.z1)) / 2;
    const stripe = (xa, xb, zc, w, col) => st.P.quad([xa, 0.13, zc - w / 2], [xb, 0.13, zc - w / 2], [xb, 0.13, zc + w / 2], [xa, 0.13, zc + w / 2], [0, 1, 0], col, null, [[0, -1, w / 2], [0, -1, w / 2], [0, 1, w / 2], [0, 1, w / 2]]);
    for (let x = wx + 12; x + 8 < ex - 8; x += 16) stripe(x, x + 8, zm, 0.55, YEL);
    stripe(wx + 6, ex - 6, ln.z0 + 1.2, 0.5, WHITE); stripe(wx + 6, ex - 6, ln.z1 - 1.2, 0.5, WHITE);
  }

  EXP.buildChunk = (cx, cz, entry, job) => {
    const group = entry.group, k = key(cx, cz);
    const st = { cx, cz, A: new MB(), P: new MB(), S: new MB(), G: new MB(), W: new MB(), F: Array.from({ length: FACADE_COUNT }, () => new MB()),
      colliders: [], sig: [], xs: [], boards: [], poleRecs: [],
      GL: new MB(), inst: { palmOld0: [], palmOld1: [], busPole: [], busDisc: [], busFace: [], busMark: [], pole: [], arm: [], lampPole: [], lampArm: [], head: [], junctionHead: [], beam: [], wire: [], hanger: [], sigHead: [], sigLamp: [], tree: [], palm: [], bush: [], flower: [[], [], [], [], [], []], bloom: [[], [], [], []], sign: Object.fromEntries(Object.values(SIGN_CELLS).map(c => [c, []])) } };
    st.inst.pole = st.poleRecs;
    entry.exp = st; states.set(k, st); collGrid.set(k, st.colliders);
    let net = null;
    if (EXP.chunkMode(cx, cz) === 'tram') { job(() => buildTram(st, null)); job(() => finish(st, entry, group)); return; }
    job(() => terrain(st, entry));
    job(() => { net = D.network(cx, cz); const from = st.S.p.length; buildRoads(st, net); st.roadSolids = [from, st.S.p.length]; });
    job(() => boundaryRoads(st));
    job(() => spans(st, entry));
    job(() => rivers(st, entry));
    job(() => buildTram(st, net));
    job(() => { for (const ln of D.lanesInChunk(cx, cz)) if (!ln.pts.some((p, i) => { const q = ln.pts[(i + 1) % ln.pts.length]; return [0, 0.25, 0.5, 0.75].some(k => U.depthAt(p[0] + (q[0] - p[0]) * k, p[1] + (q[1] - p[1]) * k) > 0.5); })) serviceLane(st, ln); });
    job(() => { for (const lot of D.lotsInChunk(cx, cz)) emitLot(st, lot); });
    job(() => finish(st, entry, group));
  };
  EXP.loaded = () => states.values();   // buildings and doors of the chunks in memory
  EXP.unloadChunk = ch => { const k = key(ch.cx, ch.cz); states.delete(k); collGrid.delete(k); };

  // ------------------------------------------------------------ ground: flat patches, carved river valleys
  function terrain(st, entry) {
    const { cx, cz } = st, x0 = cx * CS, z0 = cz * CS;
    const carved = !!(D.riverBucket(cx, cz));
    const sunk = U.chunkSunk(cx, cz), N = sunk ? 60 : carved ? 30 : 6, step = CS / N, G = st.G;
    const verts = [], cols = [], idx = [];
    for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) {
      const x = x0 + i * step, z = z0 + j * step; let y = -0.2, c;
      const u = D.urban(x, z), nz = D.vnoise(x / 70, z / 70, 12), nz2 = D.vnoise(x / 17, z / 17, 13);
      const bush = D.bushAt(x, z);
      const g = bush ? [0.035, 0.16, 0.025] : [0.05 + 0.025 * nz, 0.24 - 0.04 * nz, 0.03];   // deep, saturated, realistic grass everywhere (no cream ground)
      c = [g[0] + 0.012 * nz2, g[1] + 0.03 * nz2, g[2]];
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
      if (sunk) y -= U.depthAt(x, z, U.UP.BANK);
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
    g.translate(0, -0.35, 0);   // keeps distant roads above the grass on phones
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
        if (r1 > 0.55 && !D.onRoad(x, z, 2.5) && !(D.decksAt(x, z) || []).some(d => d.sp.fixed)) st.S.box(x - 1.5, x + 1.5, -0.4, 0.9, z - 1.2, z + 1.2, [0.45, 0.45, 0.43]);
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
      const sunkAt = s => Math.max(...[-outer, -outer / 2, 0, outer / 2, outer].map(o => U.depthAt(...P(s, o), 2)));
      const hollow = (s, y) => sp.kind === 'flyover' ? y >= (sp.solid || 11.2) || (y > 0.4 && sunkAt(s) > 0.5) : overWater(s);
      const ss = []; for (let s = 0; s <= sp.len + 0.01; s += 10) ss.push(Math.min(s, sp.len)); if (ss[ss.length - 1] < sp.len) ss.push(sp.len);
      for (let q = 0; q < ss.length - 1; q++) {
        const a = ss[q], b = ss[q + 1], ya = D.spanProfile(sp, a), yb = D.spanProfile(sp, b), hl = hollow((a + b) / 2, (ya + yb) / 2);
        if (ya < 0.02 && yb < 0.02) continue;   // still level with the road (e.g. through a junction): no walls there
        for (const sd of [-1, 1]) {
          const pa = P(a, sd * outer), pb = P(b, sd * outer), ta = ya + 0.22, tb = yb + 0.22;
          const low = sp.fixed ? -3.4 : -0.3, ba = hl ? Math.max(-0.2, ya - 2.8) : low, bb = hl ? Math.max(-0.2, yb - 2.8) : low;   // fixed bridge: sides reach the river bed, no gap
          const ha = sp.fixed ? 1.6 * Math.min(1, ya / 1.8) : 1.6, hb = sp.fixed ? 1.6 * Math.min(1, yb / 1.8) : 1.6;   // fixed bridge: walls rise gradually from the road
          S.quad([pa[0], ba, pa[1]], [pb[0], bb, pb[1]], [pb[0], tb, pb[1]], [pa[0], ta, pa[1]], [sd * nx, 0, sd * nz], CONC);
          const ia = P(a, sd * (outer - 0.8)), ib = P(b, sd * (outer - 0.8));   // parapet: inner face + top
          S.quad([ia[0], ta, ia[1]], [ib[0], tb, ib[1]], [ib[0], tb + hb, ib[1]], [ia[0], ta + ha, ia[1]], [-sd * nx, 0, -sd * nz], PAR);
          S.quad([ia[0], ta + ha, ia[1]], [ib[0], tb + hb, ib[1]], [pb[0], tb + hb, pb[1]], [pa[0], ta + ha, pa[1]], [0, 1, 0], PAR);
        }
        if (hl) { const a1 = P(a, -outer), a2 = P(a, outer), b1 = P(b, -outer), b2 = P(b, outer); S.quad([a1[0], Math.max(-0.2, ya - 2.8), a1[1]], [b1[0], Math.max(-0.2, yb - 2.8), b1[1]], [b2[0], Math.max(-0.2, yb - 2.8), b2[1]], [a2[0], Math.max(-0.2, ya - 2.8), a2[1]], [0, -1, 0], [0.4, 0.41, 0.43]); }
      }
      for (let s = 20; s < sp.len - 10; s += 56) {   // pillars where the deck stands free
        const y = D.spanProfile(sp, s); if (!hollow(s, y)) continue;
        for (const sd of [-1, 1]) {
          const [x, z] = P(s, sd * info.hw * 0.55); if (sp.kind === 'flyover' && roadNear(x, z, sp.line, 6)) continue;
          const bed = overWater(s) ? -2.7 : -0.2 - U.depthAt(x, z);
          S.box(x - 2.4, x + 2.4, bed, y - 2.8, z - 2.4, z + 2.4, CONC);
          colliders.push({ minX: x - 2.5, maxX: x + 2.5, minZ: z - 2.5, maxZ: z + 2.5, pillar: 1 });
        }
      }
      if (sp.kind === 'flyover') {   // overhead green name board at both ends of a flyover, with the crossing road's name
        const t = sp.crossKey[0], [ii, kk] = sp.crossKey.slice(1).split(':'), line = t === 'H' ? 'H' + kk : 'V' + ii, name = D.roadName(line, D.namePart(t === 'H' ? 'H' : 'V', t === 'H' ? +kk : +ii, sp.cz));
        for (const [s, face] of [[-26, -1], [sp.len + 26, 1]]) {
          const [x, z] = P(s, 0);
          // the two posts stand beside the carriageway; if a crossing road runs there they step outward until both are clear of every road
          let po = outer + 2; for (let t = 0; t < 34; t++) { const a1 = P(s, po), b1 = P(s, -po); if (!D.onRoad(a1[0], a1[1], 6) && !D.onRoad(b1[0], b1[1], 6)) break; po += 3; }
          for (const sd of [-1, 1]) { const [px2, pz2] = P(s, sd * po); inst.pole.push({ x: px2, y: 0, z: pz2, sx: 1.3, sy: 26, sz: 1.3 }); colliders.push({ minX: px2 - 1, maxX: px2 + 1, minZ: pz2 - 1, maxZ: pz2 + 1 }); }
          const bry = Math.atan2(-nz, nx);
          inst.beam.push({ x, y: 25, z, ry: bry, sx: po * 2, sy: 1.2, sz: 1.2 });
          st.boards.push({ text: name + '  \u2192 Flyover', kind: 'hwy', x, y: 19.5, z, ry: Math.atan2(face * sp.dx, face * sp.dz), w: 40, h: 7.5 });
          // the board hangs from the beam on four steel hanger rods (rod bottom overlaps the board's top frame, rod top overlaps the beam)
          for (const o of [-17, -6, 6, 17]) { const [hx, hz] = P(s, o); inst.hanger.push({ x: hx, y: 22.9, z: hz, ry: bry, sx: 0.45, sy: 2.4, sz: 0.45 }); }
          for (const o of [-20, 20]) { const [hx, hz] = P(s, o); inst.hanger.push({ x: hx, y: 15.45, z: hz, ry: bry, sx: 0.5, sy: 0.5, sz: 0.5 }); }   // lower corner clips
        }
      }
    }
  }

  // ------------------------------------------------------------ finish: turn the builders into meshes
  // ------------------------------------------------------------ nothing stands on a road: trees, palms, bushes, flowers and signs found on a carriageway are moved to the nearest verge
  function keepOffRoad(st) {
    const I = st.inst, free = (x, z, r) => !D.onRoad(x, z, r);
    const fix = (arr, r) => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i]; if (p.med || free(p.x, p.z, r)) continue;   // median planting stays where it is
        // the small collision box that belongs to this object (same centre) travels with it
        const cb = st.colliders.findIndex(c => c.maxX - c.minX < 2.6 && Math.abs((c.minX + c.maxX) / 2 - p.x) < 0.06 && Math.abs((c.minZ + c.maxZ) / 2 - p.z) < 0.06);
        let moved = false;
        for (let d = 3; d <= 60 && !moved; d += 3) for (let k = 0; k < 16; k++) {
          const a = k * Math.PI / 8, x = p.x + Math.cos(a) * d, z = p.z + Math.sin(a) * d;
          if (free(x, z, r + 1.2) && Math.floor(x / CS) === st.cx && Math.floor(z / CS) === st.cz) {
            if (cb >= 0) { const c = st.colliders[cb], hx = (c.maxX - c.minX) / 2, hz = (c.maxZ - c.minZ) / 2; c.minX = x - hx; c.maxX = x + hx; c.minZ = z - hz; c.maxZ = z + hz; }
            p.x = x; p.z = z; moved = true; break;
          }
        }
        if (!moved) { arr.splice(i, 1); if (cb >= 0) st.colliders.splice(cb, 1); }
      }
    };
    fix(I.tree, 2.2); fix(I.palm, 1.5); fix(I.palmOld0, 1.5); fix(I.palmOld1, 1.5); fix(I.bush, 1.5);
    for (const a of I.flower) fix(a, 1.2); for (const a of I.bloom) fix(a, 1.5);
    for (const c of Object.keys(I.sign)) fix(I.sign[c], 3);
  }

  // ------------------------------------------------------------ trees under a flyover / bridge deck: only their HEIGHT is reduced so the crown never pokes through the deck
  const geoH = g => { if (!g) return 20; if (!g.boundingBox) g.computeBoundingBox(); return Math.max(4, g.boundingBox.max.y); };
  function lowerTreesUnderDecks(st) {
    const I = st.inst, groups = [[I.tree, treeGeos.broad], [I.palm, treeGeos.palm], [I.palmOld0, palmGeos && palmGeos[0]], [I.palmOld1, palmGeos && palmGeos[1]]];
    const probe = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]];
    for (const [arr, geo] of groups) {
      if (!arr || !arr.length) continue;
      const H = geoH(geo);
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i]; let room = Infinity, buried = false;
        for (const [ox, oz] of probe) {
          const dk = D.decksAt(p.x + ox, p.z + oz); if (!dk) continue;
          for (const d of dk) {
            if (d.y < 1.5) continue;
            if (d.y <= (d.sp.solid || 11.2) && d.sp.kind === 'flyover' && !(ox || oz)) { buried = true; break; }   // inside a solid ramp embankment
            room = Math.min(room, d.y - 3.0 - 0.6);                                                                   // deck underside minus a margin
          }
          if (buried) break;
        }
        if (buried) { arr.splice(i, 1); continue; }
        if (room < Infinity) { const sy0 = p.sy || 1, need = Math.max(0.12, room) / H; if (need < sy0) p.sy = need; }
      }
    }
  }

  // Nothing grows on the tram line: every tree, palm, bush and flower inside the corridor (rails, ballast, platforms, wire poles) is removed with its collision box.
  const TRAM_CLEAR = D.TRAM.BALLAST + 8;
  function clearTramLine(st) {
    const I = st.inst, bad = p => D.tramDist(p.x, p.z) < TRAM_CLEAR;
    const strip = arr => {
      for (let i = arr.length - 1; i >= 0; i--) {
        const p = arr[i]; if (!bad(p)) continue; arr.splice(i, 1);
        const cb = st.colliders.findIndex(c => c.maxX - c.minX < 2.6 && Math.abs((c.minX + c.maxX) / 2 - p.x) < 0.06 && Math.abs((c.minZ + c.maxZ) / 2 - p.z) < 0.06);
        if (cb >= 0) st.colliders.splice(cb, 1);
      }
    };
    for (const a of [I.tree, I.palm, I.palmOld0, I.palmOld1, I.bush, ...I.flower, ...I.bloom]) if (a && a.length) strip(a);
  }

  // lower everything that stands on a sunk road (surfaces, paint, shelters, poles, signs), then build the retaining walls
  function sinkChunk(st) {
    for (const mb of [st.A, st.P, st.G, st.GL]) U.sinkMesh(mb);
    for (const recs of [...Object.values(st.inst).flatMap(v => Array.isArray(v) ? (Array.isArray(v[0]) ? v : [v]) : Object.values(v))]) for (const r of recs) if (r.y !== undefined) r.y -= U.depthAt(r.x, r.z);
    const [from, to] = st.roadSolids || [0, 0], P = st.S.p;   // bus shelters and other solid street furniture go down with their road
    for (let i = from; i < to; i += 3) P[i + 1] -= U.depthAt(P[i], P[i + 2]);
    U.walls(st.S, st.cx, st.cz);
  }

  function finish(st, entry, group) {
    keepOffRoad(st);
    clearTramLine(st);
    lowerTreesUnderDecks(st);
    if (U.chunkSunk(st.cx, st.cz)) sinkChunk(st);
    const add = (mb, mat) => { const m = mb.mesh(mat); if (m) { group.add(m); entry.disposables.push(m.userData.geo); } };
    add(st.GL, glassMat); add(st.A, roadMat); add(st.P, paintMat); add(st.S, solidMat); add(st.G, patchMat); add(st.W, waterMat);
    st.F.forEach((mb, i) => add(mb, facadeMats[i]));
    const I = st.inst;
    inst(BOXB, poleMat, I.pole, group); inst(BOXB, lampPoleMat, I.lampPole, group); inst(lampArmGeo, lampPoleMat, I.lampArm, group); inst(BOXB, poleMat, I.arm, group); { const hm = inst(lampHeadGeo, lampHeadMat, I.head, group); if (hm) (EXP.lampHeads ||= new Set()).add(hm); } inst(BOXB, poleMat, I.beam, group); { const jm = inst(lampHeadGeo, lampHeadMat, I.junctionHead, group); if (jm) { jm.userData.targets = I.junctionHead; (EXP.lampHeads ||= new Set()).add(jm); } } inst(BOXB, wireMat, I.wire, group); inst(BOXB, headBodyMat, I.hanger, group);
    inst(BOXB, headBodyMat, I.sigHead, group);
    for (const x of st.xs) if (x.halos) x.glow = x.halos.map(([hx, hy, hz]) => { const s = new THREE.Sprite(haloMat); s.position.set(hx, hy, hz); s.scale.set(7, 7, 1); s.visible = false; group.add(s); return s; });
    for (let i = 0; i < I.sigLamp.length; i++) { const r = I.sigLamp[i], q = r.q; if (r.fixed) continue; if (r.grp === -1) { const c = q === 2 ? GRN_ON : q === 0 ? RED_OFF : YEL_OFF; r.r = c[0]; r.g = c[1]; r.b = c[2]; } else { const c = q === 0 ? RED_ON : q === 1 ? YEL_OFF : GRN_OFF; r.r = c[0]; r.g = c[1]; r.b = c[2]; } }
    st.lampMesh = inst(lampDiscGeo, lampMat, I.sigLamp, group, true);
    for (const jr of st.sig) jr.last = [-1, -1];
    for (const [cell, recs] of Object.entries(I.sign)) {
      if (!recs.length) continue;
      inst(signGeos[cell], signMat, recs, group);
      inst(BOXB, poleMat, recs.map(r => { const d = U.depthAt(r.x, r.z); return { x: r.x, y: -d, z: r.z, sx: 0.5, sy: r.y + d - 3, sz: 0.5 }; }), group);   // foot of the post on the sunk ground too
    }
    if (palmGeos) { inst(palmGeos[0], treeMat, I.palmOld0, group, true); inst(palmGeos[1], treeMat, I.palmOld1, group, true); }
    inst(busPoleGeo, busPoleMat, I.busPole, group); inst(busDiscGeo, busDiscMat, I.busDisc, group); inst(boardGeo, busFaceMat, I.busFace, group); inst(planeXZ, busMarkMat, I.busMark, group);
    inst(treeGeos.broad, treeMat, I.tree, group, true); inst(treeGeos.palm, treeMat, I.palm, group, true); inst(treeGeos.bush, treeMat, I.bush, group, true);
    treeGeos.flowers.forEach((g, k) => inst(g, treeMat, I.flower[k], group, true)); treeGeos.bloom.forEach((g, k) => inst(g, treeMat, I.bloom[k], group, true));
    for (const b of st.boards) {
      const mesh = new THREE.Mesh(boardGeo, boardMat(b.text, b.kind, entry)); const w = b.w || 26, h = b.h || 4.6;
      mesh.scale.set(w, h, 1); mesh.position.set(b.x, b.y, b.z); mesh.rotation.y = b.ry; mesh.matrixAutoUpdate = false; mesh.updateMatrix(); group.add(mesh);
      if (!b.w) { const back = new THREE.Mesh(BOXB, poleMat); back.scale.set(0.3, 0.3, 0.3); }
    }
  }

  const trains = createTrains(scene);
  EXP.trainBoxes = trains.boxes;
  // ------------------------------------------------------------ per frame
  let waterT = 0;
  let tramNow = performance.now() / 1000;
  EXP.update = (dt, px, pz) => {
    waterT += dt; waterTex.offset.set(waterT * 0.011, waterT * 0.007);
    const now = performance.now() / 1000; tramNow = now; trains.update(now, px, pz);
    const sigNow = nowSec();   // the lights run on the shared clock, the same one the buses obey
    for (const st of states.values()) {
      if ((!st.sig.length && !st.xs.length) || !st.lampMesh) continue;
      if (Math.abs((st.cx + 0.5) * CS - px) > 700 || Math.abs((st.cz + 0.5) * CS - pz) > 700) continue;
      let dirty = false;
      for (const jr of st.sig) {
        let ph = D.sigPhase(sigNow + jr.off);
        // a junction next to a tram crossing: every approach shows RED while a tram is near / on the crossing (the tram has priority)
        if (jr.cr === undefined) jr.cr = D.crossingNear(jr.x, jr.z, 110);
        if (jr.cr && crossingActive(jr.cr, now)) ph = [[0, 0, 0], [0, 0, 0]];
        for (let g = 0; g < 2; g++) {
          const [pm, pl, pr] = ph[g], key = pm * 9 + pl * 3 + pr;
          if (key === jr.last[g]) continue; jr.last[g] = key;
          const c = [pm === 0 ? RED_ON : RED_OFF, pm === 1 ? YEL_ON : YEL_OFF, pm === 2 ? GRN_ON : GRN_OFF], bulb = [RED_ON, YEL_ON, GRN_ON];
          for (const lamps of jr.groups[g]) for (let q = 0; q < 3; q++) st.lampMesh.setColorAt(lamps[q], _c.setRGB(c[q][0], c[q][1], c[q][2]));
          for (const i of jr.turn[g].L) st.lampMesh.setColorAt(i, _c.setRGB(bulb[pl][0], bulb[pl][1], bulb[pl][2]));
          for (const i of jr.turn[g].R) st.lampMesh.setColorAt(i, _c.setRGB(bulb[pr][0], bulb[pr][1], bulb[pr][2]));
          dirty = true;
        }
      }
      // level-crossing lights: road RED + tram signal BLUE while a tram is within 6 s of the crossing or on it; otherwise road GREEN, tram signal dark
      for (const x of st.xs) {
        const on = crossingActive(x.cr, now); if (x.glow) for (const s of x.glow) s.visible = on; if (on === x.on) continue; x.on = on;
        for (const l of x.lamps) { const c = l.k === 'r' ? (on ? XC.RED_ON : XC.RED_OFF) : l.k === 'g' ? (on ? XC.GRN_OFF : XC.GRN_ON) : (on ? (x.glow ? [0.2, 0.65, 1] : XC.BLU_ON) : XC.BLU_OFF); st.lampMesh.setColorAt(l.i, _c.setRGB(c[0], c[1], c[2])); }
        dirty = true;
      }
      if (dirty && st.lampMesh.instanceColor) st.lampMesh.instanceColor.needsUpdate = true;
    }
  };
  // for the old city's lights (game.js): the tram crossing at a junction, and whether a tram is on / near it right now
  EXP.ringSignalJunctions = () => ringJunctions().map(j => ({ x: j.x, z: j.z, arms: ringArms(j) }));
  EXP.tramCrossingAt = (x, z) => D.crossingNear(x, z, 3);
  EXP.tramActive = cr => !!cr && crossingActive(cr, tramNow);
  EXP.setNight = (n) => {   // n 0 (day) .. 1 (night)
    for (const m of facadeMats) m.emissiveIntensity = 0.95 * n;
    lampHeadMat.color.setRGB(0.83 + 0.17 * n, 0.85 + 0.15 * n, 0.88 + 0.12 * n);   // white light
    waterMat.color.setScalar(1 - 0.9 * n); seaMat.color.setRGB(0.29 - 0.27 * n, 0.56 - 0.52 * n, 0.66 - 0.6 * n);
  };

  // ------------------------------------------------------------ height, collision
  EXP.heightAt = (x, z, curY) => {
    const floor = 0 - U.depthAt(x, z), dk = D.decksAt(x, z); if (!dk) return floor;
    let best = null, bd = 1e9; for (const d of dk) { const df = Math.abs(d.y - curY); if (df < bd) { bd = df; best = d; } }
    return best && bd < 3.4 ? best.y : floor;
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
    const dk = D.decksAt(x, z), dip = U.depthAt(x, z);
    if (y < 2.2) {
      // underpass walls: no driving off the top of one, and none through it from below
      if (-dip < y - 2.5) pen = Math.max(pen, y + dip - 2.5);
      if (y < -2 && -dip > y + CLIMB_RISE) pen = Math.max(pen, -dip - y - CLIMB_RISE);
      const sea = D.seaDepth(x, z); if (sea > 0) pen = Math.max(pen, sea);
      const q = D.riverQuery(x, z), onDeck = !!dk && dk.some(d => (d.y >= 1.5 || d.sp.fixed) && Math.abs(d.y - y) < 3.4 && Math.abs(d.o) < d.sp.hwid - 3);   // a probe already over the carriageway of a bridge is not in the river
      if (q && q.sd < D.RIVER_BLOCK && !onDeck && !D.onRoad(x, z, 1)) pen = Math.max(pen, D.RIVER_BLOCK - q.sd);
      if (dk && dip < 0.5) for (const d of dk) if (d.y - y > CLIMB_RISE && d.y <= (d.sp.solid || 11.2)) pen = Math.max(pen, d.y - y - 0.5);     // embankment of a ramp: solid at ground level (a car's probes reach ~8 units ahead, so a gentle ramp must read as 'climbable', not as a wall)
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
    for (const L of D.TRAM.LINES) { const a = D.tramPointAt(L, L.len / 2); out.push({ name: L.name, alias: 'train tram rail', sub: 'Tram line', x: a[0], z: a[1], s: 0.06 }); for (let k = 0; k <= L.nst; k++) { const p = D.tramStationPoint(L, k); out.push({ name: stationName(L, k) + ' Tram Station', alias: 'train tram rail', sub: L.name, x: p[0], z: p[1], s: 0.9 }); } }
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
  // The game redraws its map ~10x per second, so this layer is (1) batched: one stroke per road style instead of one per road,
  // (2) cached: once the view stops moving it is drawn once into an off-screen image and just blitted afterwards, and
  // (3) cheap while you pan / zoom (land, rivers, highways, trams only), then it fills in with every road, bridge, flyover and building.
  const BLOCKS = [[-1, -1, 'IKEJA HEIGHTS'], [0, -1, 'OGUN GATEWAY'], [1, -1, 'IKORODU RIDGE'], [-1, 0, 'BADAGRY CORRIDOR'], [1, 0, 'LEKKI-EPE CORRIDOR'], [-1, 1, 'AMUWO WATERSIDE'], [1, 1, 'IBEJU COAST']];
  const layer = { key: '', lastKey: '', canvas: null, roads: [] };
  const FOOT = { tower: '#aeb7c6', highrise: '#bcc4d1', hotel: '#c9bdd3', hospital: '#e3bcbc', mall: '#d8cfb6', park: '#b3d49e', bush: '#b3d49e', house: '#e1d8c8', compound: '#e1d8c8', shop: '#e6cfae', market: '#e8c9b0', school: '#d9d2ea', church: '#dcd0c0', mosque: '#cfe3d8', warehouse: '#cfd2d4', fuel: '#e8d9a8', mid: '#d3d3d3' };
  const DENS = ['#efece5', '#e6e3dc', '#dcdad6', '#cfd1d6', '#bfc4cd'];
  // ---- OVERVIEW OF EVERY NEW-CITY BUILDING LOT (like the old city, buildings show at every zoom level).
  // The whole new city is painted once into a 2048 x 2048 picture (15 m per pixel), a few chunks per tick in the background, and blitted
  // under the roads whenever the map is zoomed out (and while panning). Zoomed in, the exact footprints are drawn as before.
  const OV = { cv: null, g: null, N: 2048, c0: -Math.ceil(D.WORLD_HALF / CS), n: 0, i: 0, started: false, done: false, shown: 0 };
  OV.n = 2 * Math.ceil(D.WORLD_HALF / CS); OV.k = OV.N / (2 * D.WORLD_HALF);
  function ovTick() {
    if (!OV.g) { OV.cv = document.createElement('canvas'); OV.cv.width = OV.cv.height = OV.N; OV.g = OV.cv.getContext('2d'); }
    const t0 = performance.now(), total = OV.n * OV.n;
    while (OV.i < total && performance.now() - t0 < 8) {
      const cx = OV.c0 + (OV.i % OV.n), cz = OV.c0 + Math.floor(OV.i / OV.n); OV.i++;
      if (!EXP.wantsChunk(cx, cz) || EXP.chunkMode(cx, cz) !== 'full') continue;
      const byCol = new Map();
      for (const l of D.lotsInChunk(cx, cz)) { const col = FOOT[l.type] || '#e3dfd6'; let a = byCol.get(col); if (!a) byCol.set(col, a = []); a.push(l); }
      for (const [col, list] of byCol) { OV.g.fillStyle = col; for (const l of list) OV.g.fillRect((l.x0 + D.WORLD_HALF) * OV.k, (l.z0 + D.WORLD_HALF) * OV.k, Math.max(1.2, l.w * OV.k), Math.max(1.2, l.d * OV.k)); }
    }
    if (OV.i >= total) { OV.done = true; layer.key = ''; layer.lastKey = ''; return; }
    if (performance.now() - OV.shown > 700) { OV.shown = performance.now(); layer.key = ''; layer.lastKey = ''; }   // let the map pick up the new pixels
    setTimeout(ovTick, 12);
  }
  function renderLayer(c, v, detail) {
    const { X, Y, S, wx0, wx1, wz0, wz1 } = v, full = detail === 'full';
    // land, beach, sea, bushland
    c.fillStyle = '#f2efe9';
    for (let bx = -1; bx <= 1; bx++) for (let bz = -1; bz <= 1; bz++) { if ((!bx && !bz) || (bx === 0 && bz === 1)) continue; c.fillRect(X(bx * D.BLOCK - 5250), Y(bz * D.BLOCK - 5250), 10500 * S + 0.5, 10500 * S + 0.5); }
    c.fillStyle = '#f3e6c0'; c.fillRect(X(-5250), Y(5250), 10500 * S, 10500 * S);
    c.fillStyle = '#aadaff'; c.fillRect(X(D.SEA_WATER.x0), Y(D.SEA_WATER.z0), (D.SEA_WATER.x1 - D.SEA_WATER.x0) * S, (D.WORLD_HALF - D.SEA_WATER.z0) * S);
    if (S >= 0.02) { c.fillStyle = '#cde6bd'; c.beginPath(); for (const b of D.BUSH_AREAS) { if (!v.vis(b.x, b.z, b.r, b.r)) continue; c.moveTo(X(b.x) + b.r * S, Y(b.z)); c.arc(X(b.x), Y(b.z), b.r * S, 0, 6.283); } c.fill(); }
    // built-up shading when zoomed far out (a coarse grid tinted by how dense the downtown is)
    if (!OV.started) { OV.started = true; setTimeout(ovTick, 0); }
    const ovDrawn = !!OV.g && (S < 0.07 || !full);
    if (ovDrawn) { c.save(); c.imageSmoothingEnabled = S < 0.06; c.drawImage(OV.cv, X(-D.WORLD_HALF), Y(-D.WORLD_HALF), 2 * D.WORLD_HALF * S, 2 * D.WORLD_HALF * S); c.restore(); }
    if (full && S < 0.15 && !ovDrawn) {
      const cell = Math.max(300, 18 / S), buckets = [[], [], [], [], []];
      for (let x = Math.floor(wx0 / cell) * cell; x < wx1; x += cell) for (let z = Math.floor(wz0 / cell) * cell; z < wz1; z += cell) {
        const mx = x + cell / 2, mz = z + cell / 2; if (!D.isLand(mx, mz) || D.bushAt(mx, mz)) continue;
        const u = D.urban(mx, mz); if (u < 0.28) continue; buckets[Math.min(4, Math.floor((u - 0.28) / 0.15))].push(x, z);
      }
      buckets.forEach((b, i) => { if (!b.length) return; c.fillStyle = DENS[i]; c.beginPath(); for (let k = 0; k < b.length; k += 2) c.rect(X(b[k]), Y(b[k + 1]), cell * S + 0.6, cell * S + 0.6); c.fill(); });
    }
    // rivers
    c.strokeStyle = '#aadaff'; c.lineCap = 'round'; c.lineJoin = 'round';
    const rw = new Map();   // river pieces grouped by (rounded) width: a few strokes instead of hundreds
    for (const r of D.RIVERS) {
      const p = r.pts; if (!v.vis((p[0].x + p[p.length - 1].x) / 2, (p[0].z + p[p.length - 1].z) / 2, 3000, 3000)) continue;
      for (let i = 0; i < p.length - 1; i++) { const w = Math.max(1.6, Math.round((p[i].w + p[i + 1].w) * S * 2) / 2); let a = rw.get(w); if (!a) rw.set(w, a = []); a.push(p[i], p[i + 1]); }
    }
    for (const [w, a] of rw) { c.lineWidth = w; c.beginPath(); for (let k = 0; k < a.length; k += 2) { c.moveTo(X(a[k].x), Y(a[k].z)); c.lineTo(X(a[k + 1].x), Y(a[k + 1].z)); } c.stroke(); }
    c.lineCap = 'butt'; c.lineJoin = 'miter';
    // roads: grouped by width so every pass is only a handful of strokes
    const roads = D.roadsForMap(wx0 - 460, wz0 - 460, wx1 + 460, wz1 + 460, S < 0.02 || !full);
    const groups = new Map();
    for (const r of roads) { const k = r.info.hw + (r.info.hwy ? 'h' : 'r'); let g = groups.get(k); if (!g) groups.set(k, g = { info: r.info, list: [] }); g.list.push(r); }
    const pass = (width, color, dash) => {
      c.strokeStyle = color; if (dash) c.setLineDash(dash);
      for (const g of groups.values()) { c.lineWidth = width(g.info); c.beginPath(); for (const r of g.list) { c.moveTo(X(r.ax), Y(r.az)); c.lineTo(X(r.bx), Y(r.bz)); } c.stroke(); }
      if (dash) c.setLineDash([]);
    };
    const cas = S < 0.3 ? 1.2 : 2.2;
    if (S >= 0.25) pass(i => (i.hw + i.walk) * 2 * S, '#e8dccf');
    for (const hwy of [false, true]) {
      const sub = new Map([...groups].filter(([k, g]) => g.info.hwy === hwy)); if (!sub.size) continue;
      const run = (width, color, dash) => { c.strokeStyle = color; if (dash) c.setLineDash(dash); for (const g of sub.values()) { c.lineWidth = width(g.info); c.beginPath(); for (const r of g.list) { c.moveTo(X(r.ax), Y(r.az)); c.lineTo(X(r.bx), Y(r.bz)); } c.stroke(); } if (dash) c.setLineDash([]); };
      run(i => Math.max(1.4, i.hw * 2 * S + cas), hwy ? '#d9b455' : '#cfd3d8');
      run(i => Math.max(0.9, i.hw * 2 * S), hwy ? '#fde293' : '#ffffff');
      if (S >= 0.55) { run(i => i.hw * 2 * S, '#50565a'); if (hwy) run(() => Math.max(1, 0.5 * S), '#f1c84b', [6, 8]); }
    }
    // bridges (blue edge) and flyovers (orange edge)
    for (const sp of D.SPANS) {
      if (sp.tram || !v.vis(sp.cx, sp.cz, sp.len, sp.len)) continue;
      c.strokeStyle = sp.kind === 'flyover' ? '#ea7a35' : '#3b78d8'; c.lineWidth = Math.max(2.4, sp.info.hw * 2 * S + 3); c.beginPath(); c.moveTo(X(sp.px), Y(sp.pz)); c.lineTo(X(sp.px + sp.dx * sp.len), Y(sp.pz + sp.dz * sp.len)); c.stroke();
      c.strokeStyle = sp.kind === 'flyover' ? '#ffe3cf' : '#dce8ff'; c.lineWidth = Math.max(1, sp.info.hw * 2 * S); c.stroke();
    }
    drawTramMap(c, v);
    // Draw the same perimeter collector and live old-city feeder links on the map.
    {
      const B = 5350, H = 24;
      c.save(); c.lineJoin = 'round'; c.strokeStyle = '#cfd3d8'; c.lineWidth = Math.max(1.4, H * 2 * S + 2); c.beginPath();
      c.moveTo(X(-B), Y(-B)); c.lineTo(X(B), Y(-B)); c.lineTo(X(B), Y(B)); c.lineTo(X(-B), Y(B)); c.closePath(); c.stroke();
      c.strokeStyle = '#ffffff'; c.lineWidth = Math.max(0.9, H * 2 * S); c.beginPath();
      c.moveTo(X(-B), Y(-B)); c.lineTo(X(B), Y(-B)); c.lineTo(X(B), Y(B)); c.lineTo(X(-B), Y(B)); c.closePath(); c.stroke();
      c.strokeStyle = '#e2b83c'; c.lineWidth = Math.max(0.6, 1.6 * S); c.beginPath();
      c.moveTo(X(-B), Y(-B)); c.lineTo(X(B), Y(-B)); c.lineTo(X(B), Y(B)); c.lineTo(X(-B), Y(B)); c.closePath(); c.stroke();
      c.strokeStyle = '#cfd3d8'; c.lineWidth = Math.max(1.4, H * 2 * S); c.beginPath();
      for (const side of [-1, 1]) {
        for (let x = -5040; x <= 5040; x += 210) if (oldRoadLive('x', Math.round(x / 210), side * 5170, 8)) { c.moveTo(X(x), Y(side * 5180)); c.lineTo(X(x), Y(side * (B - H))); }
        for (let z = -5040; z <= 5040; z += 210) if (oldRoadLive('z', Math.round(z / 210), side * 5170, 8)) { c.moveTo(X(side * 5180), Y(z)); c.lineTo(X(side * (B - H)), Y(z)); }
      }
      c.stroke(); c.restore();
    }
    // Building footprints remain visible at overview zoom, matching the old-city map.
    // The 700-chunk guard and one path per colour keep this bounded and inexpensive.
    if (full && S >= 0.07) {
      const c0 = Math.floor(wx0 / CS), c1 = Math.floor(wx1 / CS), r0 = Math.floor(wz0 / CS), r1 = Math.floor(wz1 / CS);
      if ((c1 - c0 + 1) * (r1 - r0 + 1) <= 1400) {
        const byCol = new Map();
        for (let cx = c0; cx <= c1; cx++) for (let cz = r0; cz <= r1; cz++) {
          if (!EXP.wantsChunk(cx, cz) || EXP.chunkMode(cx, cz) !== 'full') continue;
          for (const l of D.lotsInChunk(cx, cz)) { const col = FOOT[l.type] || '#e3dfd6'; let a = byCol.get(col); if (!a) byCol.set(col, a = []); if (S >= 0.4 && D.isBuilt(l.type)) for (const b of D.cellsOf(l)) a.push({ x0: b.x0, z0: b.z0, w: b.w, d: b.d }); else a.push(l); }
        }
        const inset = S >= 0.5 ? 3 : 1;
        for (const [col, list] of byCol) { c.fillStyle = col; c.beginPath(); for (const l of list) c.rect(X(l.x0 + inset), Y(l.z0 + inset), Math.max(1, (l.w - 2 * inset) * S), Math.max(1, (l.d - 2 * inset) * S)); c.fill(); }
        if (S >= 0.4) { c.strokeStyle = 'rgba(95,99,104,.35)'; c.lineWidth = 0.6; for (const [col, list] of byCol) { if (col === FOOT.park || col === FOOT.bush) continue; c.beginPath(); for (const l of list) c.rect(X(l.x0 + inset), Y(l.z0 + inset), Math.max(1, (l.w - 2 * inset) * S), Math.max(1, (l.d - 2 * inset) * S)); c.stroke(); } }
      }
    }
    return roads;
  }
  EXP.drawMapGround = (ctx, v) => {   // everything except text; cached once the view stops moving
    const S = v.S, t = ctx.getTransform(), W = ctx.canvas.width, H = ctx.canvas.height;
    const approxEdges = (v.wx1 - v.wx0) * (v.wz1 - v.wz0) / 134000 * 2;
    if (approxEdges < 500) { layer.roads = renderLayer(ctx, v, 'full'); layer.lastKey = ''; return; }   // small view (zoomed in / mini-map): cheap enough to draw directly
    const key = [t.a, t.b, t.c, t.d, t.e, t.f, S, v.X(0), v.Y(0), W, H].map(n => +n.toFixed(3)).join('|');
    if (layer.key === key && layer.canvas) { ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(layer.canvas, 0, 0); ctx.restore(); return; }
    if (layer.lastKey !== key) { layer.lastKey = key; layer.key = ''; layer.roads = renderLayer(ctx, v, 'cheap'); return; }   // still moving: light version
    if (!layer.canvas) layer.canvas = document.createElement('canvas');
    if (layer.canvas.width !== W || layer.canvas.height !== H) { layer.canvas.width = W; layer.canvas.height = H; }
    const c2 = layer.canvas.getContext('2d'); c2.setTransform(1, 0, 0, 1, 0, 0); c2.clearRect(0, 0, W, H); c2.setTransform(t);
    layer.roads = renderLayer(c2, v, 'full'); layer.key = key;
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.drawImage(layer.canvas, 0, 0); ctx.restore();
  };
  EXP.drawMapRoads = (ctx, v) => {   // text only: expressway / river / street / district names
    const { X, Y, S, halo, label } = v, roads = layer.roads || [];
    if (S >= 0.05) D.RIVERS.forEach((r, i) => { const m = r.pts[r.pts.length >> 1]; if (!v.vis(m.x, m.z, 0, 0)) return; const nm = D.RIVER_NAMES[i % D.RIVER_NAMES.length], x = X(m.x), y = Y(m.z); if (label(nm, x, y, nm.length * 6, 12)) halo(nm, x, y, '#3b78b5', 10.5, 600); });
    if (S >= 0.04) {
      let n = 0; const seen = new Set();
      for (const r of roads) {
        if (!r.info.hwy || n > 40) continue; const mx = (r.ax + r.bx) / 2, mz = (r.az + r.bz) / 2; if (!v.vis(mx, mz, 0, 0)) continue;
        const name = D.roadName(r.info.id, D.namePart(r.info.t, r.info.idx, r.info.t === 'H' ? mx : mz)), k2 = name + Math.round(mx / 2500) + Math.round(mz / 2500); if (seen.has(k2)) continue; seen.add(k2);
        const x = X(mx), y = Y(mz); if (label(name, x, y, name.length * 5.6, 12)) { halo(name, x, y, '#7a5a00', 10.5, 700); n++; }
      }
      if (S >= 0.5) for (const r of roads) {
        if (r.info.hwy || n > 120) continue; const mx = (r.ax + r.bx) / 2, mz = (r.az + r.bz) / 2; if (!v.vis(mx, mz, 0, 0)) continue;
        const name = D.roadName(r.info.id, D.namePart(r.info.t, r.info.idx, r.info.t === 'H' ? mx : mz)), x = X(mx), y = Y(mz);
        if (label(name, x, y, name.length * 5, 11)) { halo(name, x, y, '#3c4043', 9.5, 500); n++; }
      }
    }
    if (S < 0.14) for (const [bx, bz, nm] of BLOCKS) { const x = X(bx * D.BLOCK), y = Y(bz * D.BLOCK); if (label(nm, x, y, nm.length * 8, 14)) halo(nm, x, y, '#5f6368', 12, 700, 2); }
    if (S < 0.14) { const x = X(0), y = Y(10500); if (label('ATLANTIC OCEAN', x, y, 120, 14)) halo('ATLANTIC OCEAN', x, y, '#2a6f9a', 13, 700, 3); }
  };

  return EXP;
}
