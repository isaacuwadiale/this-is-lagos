// THIS IS LAGOS - BRT buses (v0.90-BRT-STEP1).
// A BRT bus is 2.6 x the length of the Mercedes-Benz GLE coupe (12.84 m) and about 3.4 m tall, with the same lamp rig as the Mercedes:
// headlights (on at night), tail lights, brake lights, left / right indicators and hazards. Its doors open only while it stands at a stop.
// Every bus runs on the timetable made by bus-planner.js, which only needs the shared clock - so every player sees the same buses at the
// same place without any network traffic. (Player take-over is prepared: each bus is an object with a pose and a state, see getBus().)
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeLampRig } from './vehicles.js';
import { planRouteSteps, stateAt, pointAt, HEADWAY, DWELL } from './bus-planner.js';

export const BUS_DIMENSIONS = { length: 12.84, width: 2.55, height: 3.4 };   // metres: length = 2.6 x the GLE coupe (4.94 m)

// ---------------------------------------------------------------- routes (step 1: one test route)
export const BUS_ROUTES = [
  { id: 10, name: 'BUS 10', colorName: 'Blue', color: 0x1f5fd6, fleet: 12, anchor: { i: -8, j: -8 }, hint: { W: 7, H: 16, dx: 1, dy: -1 } }   // hint = the loop found by the planner; tried first (falls back to a full search if the roads ever change)
];

// ---------------------------------------------------------------- the bus model (built once, shared by every bus)
let SHARED = null;
function sharedParts() {
  if (SHARED) return SHARED;
  const L = BUS_DIMENSIONS.length / 2, HW = BUS_DIMENSIONS.width / 2;
  const make = () => ({ g: [] });
  const body = make(), white = make(), dark = make(), glass = make(), floor = make(), seat = make(), chrome = make();
  const B = (set, w, h, d, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); set.g.push(g); };
  const DOORS = [2.5, -2.5], DW = 1.5;                                         // door centres (z) and opening width; doors are on the RIGHT side (x < 0)
  // lower skirts
  B(body, 0.12, 0.75, 12.5, HW - 0.06, 0.8, 0);
  const segs = [[-6.2, -3.25], [-1.75, 1.75], [3.25, 6.2]];
  for (const [a, b] of segs) B(body, 0.12, 0.75, b - a, -HW + 0.06, 0.8, (a + b) / 2);
  // upper band above the windows + roof
  B(body, 0.12, 0.36, 12.5, HW - 0.06, 3.08, 0); B(body, 0.12, 0.36, 12.5, -HW + 0.06, 3.08, 0);
  B(body, 2.5, 0.12, 12.6, 0, 3.2, 0);
  // window pillars
  for (const z of [-5.5, -4.3, -3.1, -1.9, -0.7, 0.5, 1.7, 2.9, 4.1, 5.3]) B(body, 0.14, 1.7, 0.1, HW - 0.07, 2.05, z);
  for (const z of [-5.5, -4.4, -0.8, 0.6, 4.2, 5.3]) B(body, 0.14, 1.7, 0.1, -HW + 0.07, 2.05, z);
  for (const z of DOORS) { B(body, 0.14, 0.14, DW + 0.1, -HW + 0.07, 2.95, z); }      // header above each door
  // nose and tail
  B(body, 2.55, 1.0, 0.3, 0, 0.9, L - 0.15); B(body, 2.5, 0.42, 0.3, 0, 3.05, L - 0.4);
  B(body, 2.55, 1.0, 0.3, 0, 0.9, -L + 0.15); B(body, 2.5, 0.42, 0.3, 0, 3.05, -L + 0.4);
  // white trim line and roof air-conditioning pods
  B(white, 0.13, 0.08, 12.4, HW - 0.06, 1.2, 0); B(white, 0.13, 0.08, 12.4, -HW + 0.06, 1.2, 0);
  B(white, 1.6, 0.16, 2.6, 0, 3.34, 2.2); B(white, 1.6, 0.16, 2.6, 0, 3.34, -2.4);
  // underside, bumpers
  B(dark, 2.3, 0.28, 12.0, 0, 0.42, 0); B(dark, 2.5, 0.2, 0.22, 0, 0.5, L - 0.05); B(dark, 2.5, 0.2, 0.22, 0, 0.5, -L + 0.05);
  // glass: left side, right side (between the doors), windscreen, rear window
  B(glass, 0.04, 1.65, 11.9, HW - 0.02, 2.05, 0);
  for (const [a, b] of segs) B(glass, 0.04, 1.65, b - a, -HW + 0.02, 2.05, (a + b) / 2);
  B(glass, 2.3, 1.7, 0.04, 0, 2.05, L - 0.2, -0.12); B(glass, 2.2, 1.2, 0.04, 0, 2.1, -L + 0.25);
  // inside: floor, driver's desk, seats, poles
  B(floor, 2.4, 0.08, 12.1, 0, 0.58, 0); B(floor, 2.2, 0.6, 0.5, 0, 1.0, L - 0.75); B(floor, 0.4, 0.04, 0.4, 0.45, 1.34, L - 1.05, -0.9);
  const seatAt = (x, z) => { B(seat, 0.45, 0.3, 0.45, x, 0.78, z); B(seat, 0.45, 0.12, 0.45, x, 0.96, z); B(seat, 0.45, 0.6, 0.08, x, 1.3, z - 0.2); };
  for (const z of [-5.3, -4.5, -3.7, -3.0, -1.1, -0.3, 0.5, 1.3, 3.4, 4.2]) seatAt(HW - 0.45, z);
  for (const z of [-5.3, -4.5, -0.6, 0.2, 4.3]) seatAt(-HW + 0.45, z);
  seatAt(0.5, L - 1.7);
  for (const [x, z] of [[-0.6, 3.3], [-0.6, -3.3], [0.1, 0.0], [0.6, 3.3], [0.6, -3.3]]) B(chrome, 0.05, 2.45, 0.05, x, 1.8, z);
  B(chrome, 0.05, 0.05, 11.2, 0.0, 2.8, 0);
  const merged = set => { const g = mergeGeometries(set.g); set.g.forEach(x => x.dispose()); return g; };
  const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.1, ...o });
  SHARED = {
    geo: { body: merged(body), white: merged(white), dark: merged(dark), glass: merged(glass), floor: merged(floor), seat: merged(seat), chrome: merged(chrome) },
    mat: {
      white: mat(0xeceff1), dark: mat(0x16191d, { roughness: 0.8 }), floor: mat(0x4b5059, { roughness: 0.9 }), seat: mat(0x2b3a5c, { roughness: 0.9 }), chrome: mat(0xc3c9d0, { roughness: 0.25, metalness: 0.85 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x86aebf, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.34, depthWrite: false }),
      door: new THREE.MeshStandardMaterial({ color: 0x86aebf, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.5, depthWrite: false }),
      tyre: mat(0x0d0e10, { roughness: 0.95 }), hub: mat(0x9aa1a8, { roughness: 0.4, metalness: 0.7 })
    },
    wheelGeo: (() => { const g = new THREE.CylinderGeometry(0.5, 0.5, 0.34, 18); g.rotateZ(Math.PI / 2); return g; })(),
    hubGeo: (() => { const g = new THREE.CylinderGeometry(0.28, 0.28, 0.36, 10); g.rotateZ(Math.PI / 2); return g; })(),
    doorGeo: new THREE.BoxGeometry(0.05, 2.3, 0.74),
    signFront: new THREE.PlaneGeometry(1.7, 0.32), signSide: new THREE.PlaneGeometry(1.7, 0.3),
    lampGeo: new THREE.BoxGeometry(0.42, 0.18, 0.06)
  };
  return SHARED;
}

function textureForRoute(r) {   // the destination board: route number on the route's colour
  const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
  const c = cv.getContext('2d'), col = new THREE.Color(r.color), lum = 0.299 * col.r + 0.587 * col.g + 0.114 * col.b, fg = lum > 0.62 ? '#10151c' : '#ffffff';
  c.fillStyle = '#0b0f14'; c.fillRect(0, 0, 256, 64);
  c.fillStyle = '#' + col.getHexString(); c.fillRect(4, 4, 248, 56);
  c.fillStyle = fg; c.font = 'bold 44px system-ui, Arial, sans-serif'; c.textBaseline = 'middle'; c.textAlign = 'left'; c.fillText(String(r.id), 18, 34);
  c.font = 'bold 20px system-ui, Arial, sans-serif'; c.fillText('BRT', 100, 22); c.font = '16px system-ui, Arial, sans-serif'; c.fillText(r.colorName ? r.colorName.toUpperCase() + ' LINE' : 'LINE', 100, 44);
  c.fillStyle = fg; c.globalAlpha = 0.9; c.fillRect(214, 14, 28, 4); c.fillRect(214, 26, 28, 4); c.fillRect(214, 38, 28, 4); c.globalAlpha = 1;
  const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function makeBusObject(scale) {
  const P = sharedParts(), root = new THREE.Group(), model = new THREE.Group(); model.scale.setScalar(scale); root.add(model);
  const mk = (geo, mat) => { const m = new THREE.Mesh(geo, mat); model.add(m); return m; };
  const bodyMesh = mk(P.geo.body, P.mat.white);
  mk(P.geo.white, P.mat.white); mk(P.geo.dark, P.mat.dark); mk(P.geo.floor, P.mat.floor); mk(P.geo.seat, P.mat.seat); mk(P.geo.chrome, P.mat.chrome);
  const glassMesh = mk(P.geo.glass, P.mat.glass); glassMesh.renderOrder = 5;
  // wheels: front pair steers, rear pair is twinned
  const wheels = [];
  for (const [x, z, steer] of [[1.12, 4.3, true], [-1.12, 4.3, true], [1.12, -3.3, false], [-1.12, -3.3, false]]) {
    const pivot = new THREE.Group(); pivot.position.set(x, 0.5, z); model.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin); spin.add(new THREE.Mesh(P.wheelGeo, P.mat.tyre), new THREE.Mesh(P.hubGeo, P.mat.hub));
    wheels.push({ pivot, spin, steer });
  }
  // doors on the right side: two leaves each, sliding apart
  const doors = [];
  for (const zc of [2.5, -2.5]) for (const sg of [-1, 1]) { const m = mk(P.doorGeo, P.mat.door); m.position.set(-1.25, 1.77, zc + sg * 0.37); m.renderOrder = 5; doors.push({ m, zc, sg }); }
  // destination boards (front, rear, both sides) - material is set per route
  const signs = [];
  const sFront = new THREE.Mesh(P.signFront, null); sFront.position.set(0, 3.0, 6.27); sFront.rotation.x = -0.12; signs.push(sFront);
  const sRear = new THREE.Mesh(P.signFront, null); sRear.position.set(0, 2.98, -6.2); sRear.rotation.y = Math.PI; signs.push(sRear);
  const sL = new THREE.Mesh(P.signSide, null); sL.position.set(1.283, 3.08, 3.6); sL.rotation.y = Math.PI / 2; signs.push(sL);
  const sR = new THREE.Mesh(P.signSide, null); sR.position.set(-1.283, 3.08, 3.6); sR.rotation.y = -Math.PI / 2; signs.push(sR);
  signs.forEach(s => model.add(s));
  // headlamp lenses + the Mercedes lamp rig (glow, light cones, road pool, tail lamps, brake glow, indicators)
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xcfd6dd, toneMapped: false });
  for (const sg of [-1, 1]) { const l = new THREE.Mesh(P.lampGeo, lampMat); l.position.set(sg * 0.88, 0.85, 6.44); model.add(l); }
  const rig = makeLampRig(model, { headX: 0.88, headY: 0.85, headZ: 6.45, tailX: 0.95, tailY: 0.95, tailZ: -6.45, sigX: 1.14, sigFY: 1.05, sigFZ: 6.42, sigRY: 1.2, sigRZ: -6.42, tailBoxes: true, revX: 0.75, revY: 0.7 });
  root.visible = false;
  return { root, model, bodyMesh, wheels, doors, signs, rig, lampMat, route: null, key: null, spin: 0, doorOpen: -1 };
}

// ---------------------------------------------------------------- the system
export function createBusSystem(ctx) {
  const { scene, now, player, isDark, IS_MOBILE, VEHICLE_SCALE } = ctx;
  const routes = new Map(), pending = [], pool = [], active = new Map();
  const maxActive = IS_MOBILE ? 6 : 14, showDist = IS_MOBILE ? 420 : 800;
  const env = { S: ctx.S, HALF: ctx.HALF, LANE: ctx.LANE, limit: 22, blockOpen: ctx.blockOpen, armOpen: ctx.armOpen, stopAt: ctx.stopAt, tl: ctx.tl };
  const tmpA = {}, tmpB = {}, tmpC = {}, tmpP = {};
  const group = new THREE.Group(); group.name = 'brt-buses'; scene.add(group);
  let started = false, planning = null;

  // ---- planning, spread over many frames so the game never stutters
  function startPlanning() {
    if (started) return; started = true;
    for (const spec of BUS_ROUTES) pending.push(spec);
    const tick = () => {
      if (!planning) { const spec = pending.shift(); if (!spec) return; planning = { spec, gen: planRouteSteps(spec, env) }; }
      const t0 = performance.now(), budget = IS_MOBILE ? 5 : 9;
      try {
        while (performance.now() - t0 < budget) {
          const r = planning.gen.next();
          if (r.done) {
            const route = r.value, spec = planning.spec; planning = null;
            if (route && !route.error) { finishRoute(route, spec); }
            else console.warn('[BRT] could not plan', spec.name, route && route.tried && route.tried.length);
            break;
          }
        }
      } catch (e) { console.error('[BRT] planner error', e); planning = null; }
      setTimeout(tick, IS_MOBILE ? 60 : 25);
    };
    setTimeout(tick, 1500);
  }
  function finishRoute(route, spec) {
    route.colorName = spec.colorName;
    route.paint = new THREE.MeshStandardMaterial({ color: route.color, roughness: 0.4, metalness: 0.2 });
    const tex = textureForRoute({ id: route.id, color: route.color, colorName: spec.colorName });
    route.signMat = new THREE.MeshBasicMaterial({ map: tex, toneMapped: false });
    routes.set(route.id, route);
    console.info(`[BRT] ${route.name} (${spec.colorName}) ready: ${route.fleet} buses, ${route.stops.length} stops, ${route.edges} road stretches, ${(route.L * 0.3125 / 1000).toFixed(1)} km loop, lap ${(route.T / 60).toFixed(0)} min, a bus every ${HEADWAY / 60} min at every stop`);
    ctx.onRouteReady && ctx.onRouteReady(route);
  }

  // ---- pose of bus m of a route right now
  function pose(route, m, t, o) {
    const st = stateAt(route, m, t), s = st.s;
    pointAt(route, s + 12, tmpA); pointAt(route, s, tmpB); pointAt(route, s - 12, tmpC);
    o.x = tmpB.x; o.z = tmpB.z;
    const fx = tmpA.x - tmpC.x, fz = tmpA.z - tmpC.z;
    o.yaw = Math.atan2(fx, fz);
    let steer = Math.atan2(tmpA.x - tmpB.x, tmpA.z - tmpB.z) - Math.atan2(tmpB.x - tmpC.x, tmpB.z - tmpC.z);
    steer = Math.atan2(Math.sin(steer), Math.cos(steer)); o.steer = Math.max(-0.55, Math.min(0.55, steer * 1.1));
    o.s = s; o.st = st; return o;
  }
  const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  const doorFraction = st => (st.flag === 1 && st.v < 0.5 && st.dwell < DWELL) ? smooth((st.dwell - 0.3) / 0.6) * (1 - smooth((st.dwell - 4.2) / 0.6)) : 0;
  const poseTmp = {};

  function acquire() {
    let b = pool.pop();
    if (!b) { b = makeBusObject(VEHICLE_SCALE); group.add(b.root); }
    return b;
  }
  function release(b) { b.root.visible = false; b.key = null; b.route = null; pool.push(b); }

  function update() {
    if (!routes.size) return;
    const t = now(), px = player.position.x, pz = player.position.z, cand = [];
    for (const route of routes.values()) {
      for (let m = 0; m < route.fleet; m++) {
        const st = stateAt(route, m, t); pointAt(route, st.s, tmpP);
        const dx = tmpP.x - px, dz = tmpP.z - pz, d2 = dx * dx + dz * dz;
        if (d2 < showDist * showDist) cand.push({ route, m, d2 });
      }
    }
    cand.sort((a, b) => a.d2 - b.d2);
    const want = new Map(); for (let k = 0; k < Math.min(maxActive, cand.length); k++) want.set(cand[k].route.id + ':' + cand[k].m, cand[k]);
    for (const [key, b] of active) if (!want.has(key)) { active.delete(key); release(b); }
    const dark = isDark(), blink = (Math.floor(performance.now() / 350) & 1) === 0;
    for (const [key, c] of want) {
      let b = active.get(key);
      if (!b) {
        b = acquire(); b.key = key; b.route = c.route; active.set(key, b);
        b.bodyMesh.material = c.route.paint; b.signs.forEach(s => { s.material = c.route.signMat; }); b.root.visible = true; b.doorOpen = -1;
      }
      const o = pose(c.route, c.m, t, poseTmp), st = o.st;
      b.root.position.set(o.x, 0, o.z); b.root.rotation.y = o.yaw;
      b.spin = o.s * 0.3125 / 0.5;                                     // wheel turns = distance / radius
      for (const w of b.wheels) { w.spin.rotation.x = b.spin; w.pivot.rotation.y = w.steer ? o.steer : 0; }
      const f = doorFraction(st);
      if (Math.abs(f - b.doorOpen) > 0.002) { b.doorOpen = f; for (const d of b.doors) d.m.position.z = d.zc + d.sg * (0.37 + f * 0.62); }
      const hazards = st.flag === 1 && st.dwell < DWELL, ind = pointAt(c.route, o.s, tmpP).ind;
      const braking = st.v < 0.4 || st.accel < -1.2;
      b.lampMat.color.setHex(dark ? 0xfff4d6 : 0xcfd6dd);
      b.rig.update({ head: dark, brake: braking, sigL: blink && (hazards || ind === 1), sigR: blink && (hazards || ind === 2) });
    }
  }

  // ---- information for the rest of the game (boarding, map, take-over later)
  function getBus(routeId, m) {
    const route = routes.get(routeId); if (!route) return null;
    const o = pose(route, m, now(), {}), st = o.st;
    return { route, m, x: o.x, z: o.z, yaw: o.yaw, speed: st.v, atStop: st.flag === 1 && st.v < 0.5 && st.dwell < DWELL, dwell: st.dwell, doorOpen: doorFraction(st) };
  }
  function stopPosition(routeId, k) { const r = routes.get(routeId); if (!r) return null; const s = r.stops[((k % r.stops.length) + r.stops.length) % r.stops.length]; pointAt(r, s.rel, tmpP); return { x: tmpP.x, z: tmpP.z, stop: s }; }

  return {
    start: startPlanning, update, getBus, stopPosition, routes,
    debugPlanSync(spec = BUS_ROUTES[0]) { const t0 = performance.now(), r = planRouteSteps(spec, env); let n = 0, v; for (;;) { v = r.next(); n++; if (v.done) break; } const x = v.value; return { ms: Math.round(performance.now() - t0), yields: n, error: x.error || null, edges: x.edges, stops: x.stops && x.stops.length, touches: x.touches, layover: x.layover, tried: (x.tried || []).length, winner: x.winner }; },
    get ready() { return routes.size > 0; },
    describe() { return [...routes.values()].map(r => ({ id: r.id, name: r.name, colour: r.colorName, fleet: r.fleet, stops: r.stops.length, lapMinutes: r.T / 60, headwayMinutes: HEADWAY / 60, dwellSeconds: DWELL, loopKm: +(r.L * 0.3125 / 1000).toFixed(1), standingSeconds: +r.layover.toFixed(1) })); }
  };
}
