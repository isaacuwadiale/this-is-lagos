// THIS IS LAGOS - BRT buses (v0.90-BRT-STEP1). Body length is now 80 % of the original (BUS_LEN): 10.27 m instead of 12.84 m.
// A BRT bus is 2.6 x the length of the Mercedes-Benz GLE coupe (12.84 m) and about 3.4 m tall, with the same lamp rig as the Mercedes:
// headlights (on at night), tail lights, brake lights, left / right indicators and hazards. Its doors open only while it stands at a stop.
// Every bus runs on the timetable made by bus-planner.js, which only needs the shared clock - so every player sees the same buses at the
// same place without any network traffic. (Player take-over is prepared: each bus is an object with a pose and a state, see getBus() and setDriver().)
// SAME WORLD FOR EVERYONE: a bus never changes its movement because of what one player's browser sees. It is a SOLID box (see solidBoxes()) - whatever
// stands in its way (a walking player, a driven car) is the thing that is pushed clear, locally and instantly, by the game. Riders are placed from the
// bus's own pose (getBusPose), so a passenger is always exactly inside the bus on every screen.
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { makeLampRig } from './vehicles.js';
import { routeFromData, stateAt, pointAt, HEADWAY, DWELL } from './bus-planner.js';
import { BUS_ROUTE_DATA } from './bus-routes-data.js';
import { obbVsObb } from './collision.js';
import { newDyn, stepDyn, stepRemote, isRest, STATE, D } from './bus-dynamics.js';

export const MODEL_LENGTH = 12.84;          // length (m) the bus model below is drawn at
export const BUS_H = 1.05;                  // the bus is 5 % taller so the character fits comfortably inside
export const BUS_WIDE = 1.06;               // all buses are 6 % wider (body, glass, doors, collision box)
export const BUS_LEN = 0.8;                 // the bus is 20 % shorter than the original model: the whole body is squeezed to 80 % along its length
export const BUS_DIMENSIONS = { length: MODEL_LENGTH * BUS_LEN, width: 2.55 * BUS_WIDE, height: 3.4 * BUS_H };   // metres (10.27 m long now; was 12.84 m)
// Inside the bus, in model metres (x: left(+) / right(-) side, z: forward). Doors are on the right side (x < 0) at z = +2.5 and -2.5.
export const BUS_DOOR_Z = [2.5 * BUS_LEN, -2.5 * BUS_LEN], BUS_FLOOR_Y = 0.62 * BUS_H;   // metres, already shortened (model door position x BUS_LEN)
export const BUS_INTERIOR = { xMin: -1.05 * BUS_WIDE, xMax: 1.05 * BUS_WIDE, zMin: -5.75 * BUS_LEN, zMax: 5.0 * BUS_LEN };   // where a passenger's feet may go (the driver's desk starts at z = 5.2)

// ---------------------------------------------------------------- colours: BUS 10-29 are one solid colour, BUS 30-49 are two-tone (body + roof band)
// [name, body colour, roof/band colour]. Players tell lines apart by number AND colour.
export const BUS_COLOURS = [
  ['Blue', 0x1f5fd6], ['Yellow', 0xf2c500], ['Red', 0xd63031], ['Green', 0x2e9e4f], ['Orange', 0xf08a24], ['Purple', 0x7b4fc9], ['Teal', 0x14a5a5], ['Pink', 0xec6fa8], ['Brown', 0x8a5a3c], ['Lime', 0x9acd32],
  ['Navy', 0x1b2a6b], ['Magenta', 0xc2278f], ['Cyan', 0x21b6e6], ['Grey', 0x7b8794], ['Maroon', 0x8e1f2f], ['Olive', 0x7a8b2d], ['Gold', 0xc9a227], ['Indigo', 0x4338ca], ['Coral', 0xff6f61], ['Mint', 0x5fd3a5],
  ['Blue-White', 0x1f5fd6, 0xf4f6f8], ['Red-White', 0xd63031, 0xf4f6f8], ['Green-White', 0x2e9e4f, 0xf4f6f8], ['Orange-White', 0xf08a24, 0xf4f6f8], ['Purple-White', 0x7b4fc9, 0xf4f6f8], ['Teal-White', 0x14a5a5, 0xf4f6f8], ['Pink-White', 0xec6fa8, 0xf4f6f8], ['Brown-White', 0x8a5a3c, 0xf4f6f8], ['Navy-White', 0x1b2a6b, 0xf4f6f8], ['Maroon-White', 0x8e1f2f, 0xf4f6f8],
  ['Blue-Yellow', 0x1f5fd6, 0xf2c500], ['Red-Yellow', 0xd63031, 0xf2c500], ['Green-Yellow', 0x2e9e4f, 0xf2c500], ['Purple-Yellow', 0x7b4fc9, 0xf2c500], ['Teal-Yellow', 0x14a5a5, 0xf2c500], ['Navy-Orange', 0x1b2a6b, 0xf08a24], ['Black-Yellow', 0x20242a, 0xf2c500], ['Black-White', 0x20242a, 0xf4f6f8], ['Grey-Orange', 0x7b8794, 0xf08a24], ['Green-Orange', 0x2e9e4f, 0xf08a24]
];
// Beyond the 40 named colours, lines get a generated colour (the route number always tells them apart).
export function busColour(idx) {
  if (idx < BUS_COLOURS.length) return BUS_COLOURS[idx];
  const c = new THREE.Color().setHSL(((idx * 137.508) % 360) / 360, 0.62, 0.38 + (idx % 3) * 0.07);
  return ['Colour ' + (idx + 1), c.getHex()];
}
const pairs = a => { if (!a) return undefined; const o = []; for (let i = 0; i < a.length; i += 2) o.push([a[i], a[i + 1]]); return o; };
// BUS 10 is Blue (12 buses), BUS 11 is Yellow (16 buses), and so on: the route number picks the colour.
export const BUS_ROUTES = BUS_ROUTE_DATA.map(d => { const c = busColour(d.id - 10); return { ...d, name: 'BUS ' + d.id, colorName: c[0], color: c[1], color2: c[2] || c[1], path: pairs(d.path), cycle: pairs(d.loop), stopHolds: pairs(d.sh) || [] }; });

// ---------------------------------------------------------------- the bus model (built once, shared by every bus)
let SHARED = null;
function sharedParts() {
  if (SHARED) return SHARED;
  const L = MODEL_LENGTH / 2, HW = 2.55 / 2;   // model half width (the 6 % widening is applied once, by the model's x scale)
  //   // the model is DRAWN at its full length; makeBusObject squeezes it to BUS_LEN
  const make = () => ({ g: [] });
  const bodyLow = make(), body = make(), white = make(), dark = make(), glass = make(), floor = make(), seat = make(), chrome = make();
  const B = (set, w, h, d, x, y, z, rx = 0) => { const g = new THREE.BoxGeometry(w, h, d); if (rx) g.rotateX(rx); g.translate(x, y, z); set.g.push(g); };
  const DOORS = [2.5, -2.5], DW = 1.5;                                         // door centres (z) and opening width; doors are on the RIGHT side (x < 0)
  // lower skirts
  // The side skirt has a CURVED wheel arch over each tyre (a round opening, not a square notch) and body panel stays above it; a dark wheel-well liner sits behind
  // each tyre so nothing is see-through. The arch is an ellipse in model space because the model is squeezed along y and z but the wheels stay round.
  const ARCH_Z = [4.3, -3.3], ARCH_R = 0.6, ARCH_RZ = ARCH_R / BUS_LEN, ARCH_RY = ARCH_R / BUS_H, ARCH_CY = 0.5 / BUS_H, SK_LO = 0.425, SK_HI = 1.175;
  const archHalf = Math.sqrt(Math.max(0, 1 - ((SK_LO - ARCH_CY) / ARCH_RY) ** 2)) * ARCH_RZ;     // half width of the opening where it meets the skirt's lower edge
  const archTop = (zc, z) => { const dz = Math.abs(z - zc); return dz >= archHalf ? SK_LO : Math.max(SK_LO, ARCH_CY + ARCH_RY * Math.sqrt(Math.max(0, 1 - (dz / ARCH_RZ) ** 2))); };
  const flat = (shape, x, thick, set) => {                     // shape in (z, y) -> thin slab across x, centred on x
    const g = new THREE.ExtrudeGeometry(shape, { depth: thick, bevelEnabled: false, curveSegments: 1 }); g.rotateY(-Math.PI / 2); g.translate(x + thick / 2, 0, 0); set.g.push(g);
  };
  const skirt = (x, a, b) => {
    const sh = new THREE.Shape(), low = z => Math.max(...ARCH_Z.map(zc => archTop(zc, z)));
    sh.moveTo(a, low(a));
    for (let z = a + 0.05; z < b; z += 0.05) sh.lineTo(z, low(z));
    sh.lineTo(b, low(b)); sh.lineTo(b, SK_HI); sh.lineTo(a, SK_HI); sh.closePath();
    flat(sh, x, 0.12, bodyLow);
  };
  const wheelWell = sg => {                                      // dark liner filling each arch, just inside the tyre
    for (const zc of ARCH_Z) {
      const sh = new THREE.Shape(); sh.moveTo(zc - archHalf, SK_LO);
      for (let z = zc - archHalf + 0.05; z < zc + archHalf; z += 0.05) sh.lineTo(z, archTop(zc, z));
      sh.lineTo(zc + archHalf, SK_LO); sh.closePath();
      flat(sh, sg * 0.9, 0.05, dark);
    }
  };
  skirt(HW - 0.06, -6.25, 6.25);
  const segs = [[-6.2, -3.25], [-1.75, 1.75], [3.25, 6.2]];
  for (const [a, b] of segs) skirt(-HW + 0.06, a, b);
  wheelWell(1); wheelWell(-1);
  // upper band above the windows + roof
  B(body, 0.12, 0.36, 12.5, HW - 0.06, 3.08, 0); B(body, 0.12, 0.36, 12.5, -HW + 0.06, 3.08, 0);
  B(body, 2.5, 0.12, 12.6, 0, 3.2, 0);
  // window pillars
  for (const z of [-5.5, -4.3, -3.1, -1.9, -0.7, 0.5, 1.7, 2.9, 4.1, 5.3]) B(body, 0.14, 1.7, 0.1, HW - 0.07, 2.05, z);
  for (const z of [-5.5, -4.4, -0.8, 0.6, 4.2, 5.3]) B(body, 0.14, 1.7, 0.1, -HW + 0.07, 2.05, z);
  for (const z of DOORS) { B(body, 0.14, 0.14, DW + 0.1, -HW + 0.07, 2.95, z); }      // header above each door
  // nose and tail
  B(bodyLow, 2.55, 1.0, 0.3, 0, 0.9, L - 0.15); B(body, 2.5, 0.42, 0.3, 0, 3.05, L - 0.4);
  B(bodyLow, 2.55, 1.0, 0.3, 0, 0.9, -L + 0.15); B(body, 2.5, 0.42, 0.3, 0, 3.05, -L + 0.4);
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
  const merged = set => { const parts = set.g.map(x => x.index ? x.toNonIndexed() : x); parts.forEach(x => { for (const k of Object.keys(x.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') x.deleteAttribute(k); }); const g = mergeGeometries(parts); set.g.forEach(x => x.dispose()); return g; };
  const mat = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.55, metalness: 0.1, ...o });
  SHARED = {
    geo: { bodyLow: merged(bodyLow), body: merged(body), white: merged(white), dark: merged(dark), glass: merged(glass), floor: merged(floor), seat: merged(seat), chrome: merged(chrome) },
    mat: {
      white: mat(0xeceff1), dark: mat(0x16191d, { roughness: 0.8 }), floor: mat(0x4b5059, { roughness: 0.9 }), seat: mat(0x2b3a5c, { roughness: 0.9 }), chrome: mat(0xc3c9d0, { roughness: 0.25, metalness: 0.85 }),
      glass: new THREE.MeshStandardMaterial({ color: 0x86aebf, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.34, depthWrite: false }),
      door: new THREE.MeshStandardMaterial({ color: 0x86aebf, roughness: 0.08, metalness: 0.25, transparent: true, opacity: 0.5, depthWrite: false }),
      tyre: mat(0x0d0e10, { roughness: 0.95 }), hub: mat(0x9aa1a8, { roughness: 0.4, metalness: 0.7 })
    },
    wheelGeo: (() => { const g = new THREE.CylinderGeometry(0.5, 0.5, 0.34, 18); g.rotateZ(Math.PI / 2); return g; })(),
    hubGeo: (() => { const g = new THREE.CylinderGeometry(0.28, 0.28, 0.36, 10); g.rotateZ(Math.PI / 2); return g; })(),
    doorGeo: new THREE.BoxGeometry(0.05, 2.3, 0.74),
    signFront: new THREE.PlaneGeometry(2.2, 0.41), signSide: new THREE.PlaneGeometry(2.0, 0.37),
    lampGeo: new THREE.BoxGeometry(0.42, 0.18, 0.06)
  };
  return SHARED;
}

function boardTexture(number, street) {   // electronic board: black, white glowing letters. Number stays, the street name changes.
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 96;
  const c = cv.getContext('2d');
  c.fillStyle = '#05070a'; c.fillRect(0, 0, 512, 96);
  c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2; c.strokeRect(3, 3, 506, 90);
  c.shadowColor = '#ffffff'; c.shadowBlur = 8; c.fillStyle = '#ffffff'; c.textBaseline = 'middle';
  c.font = 'bold 66px system-ui, Arial, sans-serif'; c.textAlign = 'center'; c.fillText(String(number), 62, 52);
  c.shadowBlur = 0; c.fillRect(118, 14, 3, 68); c.shadowBlur = 8;
  let size = 44; c.textAlign = 'left';
  do { c.font = `bold ${size}px system-ui, Arial, sans-serif`; size -= 2; } while (c.measureText(street).width > 372 && size > 18);
  c.fillText(street, 132, 50);
  const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

function makeBusObject(scale) {
  const P = sharedParts(), root = new THREE.Group(), model = new THREE.Group(); model.scale.set(scale * BUS_WIDE, scale * BUS_H, scale * BUS_LEN); root.add(model);   // 20 % shorter body
  const wheelRoot = new THREE.Group(); wheelRoot.scale.setScalar(scale); root.add(wheelRoot);                                              // wheels stay round: they are NOT squeezed, only moved closer together
  const mk = (geo, mat) => { const m = new THREE.Mesh(geo, mat); model.add(m); return m; };
  const bodyMesh = mk(P.geo.bodyLow, P.mat.white), bodyHigh = mk(P.geo.body, P.mat.white);
  const whiteMesh = mk(P.geo.white, P.mat.white); mk(P.geo.dark, P.mat.dark); mk(P.geo.floor, P.mat.floor); mk(P.geo.seat, P.mat.seat); mk(P.geo.chrome, P.mat.chrome);
  const glassMesh = mk(P.geo.glass, P.mat.glass); glassMesh.renderOrder = 5;
  // wheels: front pair steers, rear pair is twinned
  const wheels = [];
  const WX = 1.275 - 0.17 / BUS_WIDE;   // tyre centre so the OUTER face of the tyre is exactly in line with the side of the body (tyre is 0.34 wide)
  for (const [x, z, steer] of [[WX, 4.3, true], [-WX, 4.3, true], [WX, -3.3, false], [-WX, -3.3, false]]) {
    const pivot = new THREE.Group(); pivot.position.set(x * BUS_WIDE, 0.5, z * BUS_LEN); wheelRoot.add(pivot);
    const spin = new THREE.Group(); pivot.add(spin); spin.add(new THREE.Mesh(P.wheelGeo, P.mat.tyre), new THREE.Mesh(P.hubGeo, P.mat.hub));
    wheels.push({ pivot, spin, steer });
  }
  // doors on the right side: two leaves each, sliding apart
  const doors = [];
  for (const zc of [2.5, -2.5]) for (const sg of [-1, 1]) { const m = mk(P.doorGeo, P.mat.door); m.position.set(-1.25, 1.77, zc + sg * 0.37); m.renderOrder = 5; doors.push({ m, zc, sg }); }
  // destination boards (front, rear, both sides) - material is set per route
  const signs = [];
  const sFront = new THREE.Mesh(P.signFront, null); sFront.position.set(0, 3.02, 6.2); sFront.rotation.x = -0.1; sFront.scale.y = 1 / BUS_H; signs.push(sFront);
  const sRear = new THREE.Mesh(P.signFront, null); sRear.position.set(0, 2.98, -6.2); sRear.rotation.y = Math.PI; sRear.scale.y = 1 / BUS_H; signs.push(sRear);
  const sL = new THREE.Mesh(P.signSide, null); sL.position.set(1.283, 3.08, 3.3); sL.rotation.y = Math.PI / 2; sL.scale.x = 1 / BUS_LEN; sL.scale.y = 1 / BUS_H; signs.push(sL);
  const sR = new THREE.Mesh(P.signSide, null); sR.position.set(-1.283, 3.08, 3.3); sR.rotation.y = -Math.PI / 2; sR.scale.x = 1 / BUS_LEN; sR.scale.y = 1 / BUS_H; signs.push(sR);
  signs.forEach(s => model.add(s));
  // headlamp lenses + the Mercedes lamp rig (glow, light cones, road pool, tail lamps, brake glow, indicators)
  const signMat = new THREE.MeshBasicMaterial({ toneMapped: false }); signs.forEach(m => { m.material = signMat; });
  const lampMat = new THREE.MeshBasicMaterial({ color: 0xcfd6dd, toneMapped: false });
  for (const sg of [-1, 1]) { const l = new THREE.Mesh(P.lampGeo, lampMat); l.position.set(sg * 0.88, 0.85, 6.44); model.add(l); }
  const rig = makeLampRig(model, { headX: 0.88, headY: 0.85, headZ: 6.45, tailX: 0.95, tailY: 0.95, tailZ: -6.45, sigX: 1.14, sigFY: 1.05, sigFZ: 6.42, sigRY: 1.2, sigRZ: -6.42, tailBoxes: true, revX: 0.75, revY: 0.7 });
  root.visible = false;
  return { root, model, bodyMesh, bodyHigh, whiteMesh, wheels, doors, signs, signMat, rig, lampMat, route: null, key: null, spin: 0, doorOpen: -1 };
}

// ---------------------------------------------------------------- the system
export function createBusSystem(ctx) {
  const { scene, now, player, isDark, IS_MOBILE, VEHICLE_SCALE } = ctx;
  const routes = new Map(), pending = [], pool = [], active = new Map();
  const maxActive = IS_MOBILE ? 6 : 14, showDist = IS_MOBILE ? 420 : 800;
  const BUS_SCALE = VEHICLE_SCALE * 1.2;                                  // buses are 20 % bigger than before so a character fits inside comfortably
  const HW_U = BUS_DIMENSIONS.width / 2 * BUS_SCALE, HL_U = BUS_DIMENSIONS.length / 2 * BUS_SCALE;   // half width / half length of the BODY in world units
  const PAD_W = 0.5, PAD_L = 0.6;                                          // the imaginary solid boundary around a bus: nothing may cross this line
  const selfUid = () => (ctx.selfUid && ctx.selfUid()) || '';
  const scanAt = new Map();                                              // numeric key -> when a plain-timetable bus may look ahead next
  const dyns = new Map();                                                 // numeric key -> dynamic state (delay / lane / rate) of a bus that is not on plain timetable
  const dk = (route, m) => route.id * 100 + m;
  const pendingClear = []; let lastT = 0;
  let riderKey = null;                       // 'routeId:m' of the bus the local player is inside (always drawn)
  let riderOutside = false;                  // the passenger is using an outside camera (third person / isometric): the roof is taken off so he can be seen
  const drivers = new Map();                 // 'routeId:m' -> provider () => pose | null   (future: a player drives this bus instead of the timetable)
  const env = { S: ctx.S, HALF: ctx.HALF, LANE: ctx.LANE, limit: 22, blockOpen: ctx.blockOpen, armOpen: ctx.armOpen, stopAt: ctx.stopAt, tl: ctx.tl };
  const tmpA = {}, tmpB = {}, tmpC = {}, tmpP = {};
  const group = new THREE.Group(); group.name = 'brt-buses'; scene.add(group);
  let started = false, planning = null;

  // ---- building the routes from the saved network data (one small simulation per route, spread over many frames so the game never stutters)
  function startPlanning() {
    if (started) return; started = true;
    for (const spec of BUS_ROUTES) pending.push(spec);
    const tick = () => {
      const spec = pending.shift(); if (!spec) { console.info(`[BRT] ${routes.size} routes running, ${[...routes.values()].reduce((n, r) => n + r.fleet, 0)} buses`); ctx.onRouteReady && ctx.onRouteReady(); return; }
      try {
        const route = routeFromData({ ...spec, hold: spec.hold }, env);
        if (route) finishRoute(route, spec); else console.warn('[BRT] ' + spec.name + ' does not match the current roads - skipped');
      } catch (e) { console.error('[BRT] could not build', spec.name, e); }
      setTimeout(tick, IS_MOBILE ? 40 : 12);
    };
    setTimeout(tick, 1200);
  }
  function finishRoute(route, spec) {
    route.colorName = spec.colorName; route.color2 = spec.color2;
    route.paint = new THREE.MeshStandardMaterial({ color: spec.color, roughness: 0.4, metalness: 0.2 });
    route.paint2 = spec.color2 === spec.color ? route.paint : new THREE.MeshStandardMaterial({ color: spec.color2, roughness: 0.4, metalness: 0.2 });
    route.paint.side = route.paint2.side = THREE.DoubleSide;                          // the roof and walls are seen from inside too (passenger eye camera)
    route.ends = ctx.routeEnds ? ctx.routeEnds(route) : ['Start', 'End'];            // street of the first stop / street of the last stop before the loop closes
    route.boards = route.ends.map(street => boardTexture(route.id, street));
    routes.set(route.id, route);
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
  // pose of a bus: the timetable, unless a player has taken the wheel (then the driver's own pose is used)
  function poseOf(route, m, t, o) {
    const prov = drivers.get(route.id + ':' + m), d = prov && prov();
    if (d) {
      const tt = pose(route, m, t, o); o.x = d.x; o.z = d.z; o.yaw = d.yaw; o.steer = d.steer || 0; o.driven = true;
      o.st = { s: tt.s, v: d.speed || 0, accel: 0, flag: d.stopped ? 1 : 0, dwell: d.stopped ? (d.dwell || 0) : 0, tau: 0, driven: true };
      return o;
    }
    o.driven = false;
    const dy = dyns.get(dk(route, m));
    if (!dy) { pose(route, m, t, o); o.st.vt = o.st.v; return o; }
    pose(route, m, t - dy.delay, o);                                      // a delayed bus is where the timetable was `delay` seconds ago ...
    const sn = Math.sin(o.yaw), cs = Math.cos(o.yaw);
    o.x += dy.lat * cs; o.z -= dy.lat * sn;                               // ... and may have steered out into the next lane ...
    o.yaw += dy.yawOff || 0; o.steer = Math.max(-0.6, Math.min(0.6, o.steer + (dy.stW || 0)));   // ... pointing the way it is steering (a car never moves sideways)
    o.st.vt = o.st.v; o.st.v *= dy.rate; o.st.dyn = dy;
    return o;
  }
  const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  const doorFraction = st => (st.flag === 1 && st.v < 0.5 && st.dwell < DWELL) ? smooth((st.dwell - 0.3) / 0.6) * (1 - smooth((st.dwell - 4.2) / 0.6)) : 0;
  const poseTmp = {};

  function acquire() {
    let b = pool.pop();
    if (!b) { b = makeBusObject(BUS_SCALE); group.add(b.root); }
    return b;
  }
  function release(b) { b.root.visible = false; b.bodyHigh.visible = true; b.whiteMesh.visible = true; b.key = null; b.route = null; b.box = null; pool.push(b); }

  function update() {
    if (!routes.size) return;
    const t = now(), dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t; const px = player.position.x, pz = player.position.z, cand = [];
    for (const route of routes.values()) {
      for (let m = 0; m < route.fleet; m++) {
        const dy0 = dyns.get(dk(route, m)), st = stateAt(route, m, dy0 ? t - dy0.delay : t); pointAt(route, st.s, tmpP);
        const dx = tmpP.x - px, dz = tmpP.z - pz, d2 = dx * dx + dz * dz;
        if (d2 < showDist * showDist) cand.push({ route, m, d2 });
      }
    }
    cand.sort((a, b) => a.d2 - b.d2);
    const want = new Map(); for (let k = 0; k < Math.min(maxActive, cand.length); k++) want.set(cand[k].route.id + ':' + cand[k].m, cand[k]);
    const force = key => { if (!key || want.has(key)) return; const [rid, mm] = key.split(':').map(Number), route = routes.get(rid); if (route) want.set(key, { route, m: mm, d2: 0 }); };
    force(riderKey); for (const key of drivers.keys()) force(key);
    for (const [key, b] of active) if (!want.has(key)) { active.delete(key); release(b); }
    for (const id of [...dyns.keys()]) if (!want.has(Math.floor(id / 100) + ':' + (id % 100))) dyns.delete(id);   // nobody near: an unseen bus quietly rejoins the timetable
    const dark = isDark(), blink = (Math.floor(performance.now() / 350) & 1) === 0;
    const boardIdx = Math.floor(t / 6) & 1;                              // every 6 seconds the board switches between the two streets
    for (const [key, c] of want) {
      let b = active.get(key);
      if (!b) {
        b = acquire(); b.key = key; b.route = c.route; active.set(key, b);
        b.bodyMesh.material = c.route.paint; b.bodyHigh.material = c.route.paint2; b.root.visible = true; b.doorOpen = -1;
      }
      const o = poseOf(c.route, c.m, t, poseTmp), st = o.st;
      b.root.position.set(o.x, 0, o.z); b.root.rotation.y = o.yaw;
      b.box = b.box || {}; Object.assign(b.box, { s: o.s, x: o.x, z: o.z, yaw: o.yaw, hw: HW_U + PAD_W, hl: HL_U + PAD_L, routeId: c.route.id, m: c.m, key, v: st.v, driven: !!o.driven });
      stepBusDyn(c.route, c.m, key, o, st, dt, t);                      // brake / go round / push / recover (owner) or follow the owner's report
      b.spin = o.s * 0.3125 / 0.5;                                     // wheel turns = distance / radius
      for (const w of b.wheels) { w.spin.rotation.x = b.spin; w.pivot.rotation.y = w.steer ? o.steer : 0; }
      const outbound = c.route.turnRel === null || c.route.turnRel === undefined || o.s < c.route.turnRel, tex = c.route.boards[outbound ? boardIdx : 1 - boardIdx];
      if (b.signMat.map !== tex) { b.signMat.map = tex; b.signMat.needsUpdate = true; }
      const f = doorFraction(st);
      if (Math.abs(f - b.doorOpen) > 0.002) { b.doorOpen = f; for (const d of b.doors) d.m.position.z = d.zc + d.sg * (0.37 + f * 0.62); }
      const dy = dyns.get(dk(c.route, c.m)), stuck = !!dy && (dy.state === 'push' || !!dy.phase || (dy.state === 'brake' && dy.blockT > 3));   // hazards only when really stuck, never flickering
      const hazards = (st.flag === 1 && st.dwell < DWELL) || stuck, ind = pointAt(c.route, o.s, tmpP).ind;
      const braking = st.v < 0.4 || st.accel < -1.2 || (!!dy && (dy.brk > 0 || dy.rate < 0.15));
      b.lampMat.color.setHex(dark ? 0xfff4d6 : 0xcfd6dd);
      b.rig.update({ head: dark, brake: braking, sigL: blink && (hazards || ind === 1), sigR: blink && (hazards || ind === 2) });
    }
  }

  // ---- what a bus does when something is in the way (rules in bus-dynamics.js). The game that is looking at the bus decides; it reports the result to the others.
  // The boxes that look for obstacles FOLLOW THE ROAD ahead of the bus (a chain of short boxes along the route) instead of one straight box out of the nose.
  // A straight box swings across the junction in a tight corner and "sees" cars / walkers / buses on the other road, so the bus braked, let go, braked again
  // (stopping and shaking at corners). Now it only brakes for what is really in the lane it is about to drive through.
  const tmpQ1 = {}, tmpQ2 = {};
  function pathBoxes(route, s0, s1, lane, hw) {
    const n = Math.max(1, Math.ceil((s1 - s0) / 12)), step = (s1 - s0) / n, out = [];
    for (let k = 0; k < n; k++) {
      pointAt(route, s0 + k * step, tmpQ1); const ax = tmpQ1.x, az = tmpQ1.z; pointAt(route, s0 + (k + 1) * step, tmpQ2);
      const yaw = Math.atan2(tmpQ2.x - ax, tmpQ2.z - az), sn = Math.sin(yaw), cs = Math.cos(yaw);
      out.push({ x: (ax + tmpQ2.x) / 2 + lane * cs, z: (az + tmpQ2.z) / 2 - lane * sn, hw, hl: Math.hypot(tmpQ2.x - ax, tmpQ2.z - az) / 2 + 0.6, yaw });
    }
    return out;
  }
  // ---- RIGHT OF WAY at junctions (the "imaginary lane guide"): every bus knows the junction it is in or about to enter and the movement it makes there
  // (straight / right / left / U-turn). When two buses' paths meet in the same junction, ONE of them has the right of way and drives on, the other stops at the
  // line and waits - so two buses can never block each other in the middle of a crossing. Everybody computes the same answer (it depends only on the
  // timetable positions + bus ids), so all screens agree. Order: bus already inside the junction > straight > right > left > U-turn > nearer the line > lower id.
  const APPROACH = 46, RANK = { S: 3, R: 2, L: 1, U: 0 };
  function passInfo(route, s) {
    const L = route.L; let best = null;
    for (const p of route.passes) {
      const len = (((p.rX - p.rE) % L) + L) % L, prog = (((s - p.rE) % L) + L) % L, toE = (((p.rE - s) % L) + L) % L;
      if (prog <= len) return { p, inside: true, prog, toE: 0 };                  // centre of the bus is inside the junction
      if (toE <= APPROACH && (!best || toE < best.toE)) best = { p, inside: false, prog: 0, toE };
    }
    return best;
  }
  /** true: I must give way to the other bus, false: I have the right of way, null: no junction conflict (plain queueing) */
  function mustYield(a, ak, b, bk) {
    if (!a || !b || a.p.i !== b.p.i || a.p.j !== b.p.j) return null;
    if (a.inside !== b.inside) return !a.inside;
    const ra = RANK[a.p.turn] ?? 3, rb = RANK[b.p.turn] ?? 3; if (ra !== rb) return ra < rb;
    if (a.inside) { if (Math.abs(a.prog - b.prog) > 1) return a.prog < b.prog; }
    else if (Math.abs(a.toE - b.toE) > 2) return a.toE > b.toE;
    return ak > bk;
  }
  /** the other buses that matter to bus `key` right now (computed once per look): the ones it has the right of way over are left out */
  const othersFor = (key, me, nx, nz) => {
    const out = [];
    for (const b of active.values()) {
      const ob = b.box; if (b.key === key || !ob || Math.abs(ob.x - nx) > 90 || Math.abs(ob.z - nz) > 90) continue;
      const orr = routes.get(ob.routeId), y = me.info && orr && ob.s != null ? mustYield(me.info, key, passInfo(orr, ob.s), ob.key) : null;
      if (y === false) continue;                                                  // I have the right of way over this bus: drive on
      out.push({ ob, y });
    }
    return out;
  };
  const tmpN = {};
  function stepBusDyn(route, m, key, o, st, dt, t) {
    if (o.driven) return;
    const id = dk(route, m); let d = dyns.get(id);
    if (d && !d.owner) { if (t - d.remoteAt > 3) { d.owner = true; d.uid = selfUid(); } else { stepRemote(d, dt, st.vt || st.v); return; } }   // owner went quiet: take over
    if (dt <= 0) return;
    if (!d) { const at = scanAt.get(id) || 0; if (t < at) return; scanAt.set(id, t + 0.1 + (id % 7) * 0.01); }   // a bus on plain timetable looks ahead 10 times a second, not every frame
    const sFront = o.s + HL_U, me = { info: passInfo(route, o.s) };
    pointAt(route, sFront, tmpN); const nx = tmpN.x, nz = tmpN.z, others = othersFor(key, me, nx, nz);
    const qWait = d ? d.busWait || 0 : 0, yWait = d ? d.yWait || 0 : 0;           // how long it has waited for a bus: a bus never waits for ever
    const hitKind = boxes => {                                                      // 0 free, 1 walker / car, 2 bus in the same lane (queue), 3 bus in a junction conflict
      for (const q of boxes) for (const e of others) {
        if (e.y === true ? yWait > 4 : qWait > 25) continue;
        if (obbVsObb(q, e.ob, 0)) return e.y === true ? 3 : 2;
      }
      return ctx.blockedBy && boxes.some(q => ctx.blockedBy(q)) ? 1 : 0;
    };
    const BR = D.BREAKS, cache = new Map();
    const scan = lane => {                                                          // the first thing in the way along the road ahead of the nose (nearest first, stops at the first hit)
      let r = cache.get(lane); if (r) return r;
      r = { gap: 99, bus: false };
      for (let k = 0; k < BR.length - 1; k++) {
        const kind = hitKind(pathBoxes(route, sFront + BR[k], sFront + BR[k + 1], lane, HW_U + 0.3));
        if (kind) { r = { gap: BR[k], bus: kind >= 2, yield: kind === 3 }; break; }
      }
      cache.set(lane, r); return r;
    };
    if (!d) { if (scan(0).gap >= D.SEE - 1) return; d = newDyn(selfUid()); d.busWait = 0; d.yWait = 0; dyns.set(id, d); }
    const sc = scan(d.latGoal);
    d.busWait = sc.bus && !sc.yield && sc.gap < 14 ? (d.busWait || 0) + dt : (sc.bus ? d.busWait || 0 : Math.max(0, (d.busWait || 0) - dt * 0.5));
    d.yWait = sc.yield && sc.gap < 14 ? (d.yWait || 0) + dt : Math.max(0, (d.yWait || 0) - dt * 0.5);
    const front = dyns.get(dk(route, (m - 1 + route.fleet) % route.fleet));
    stepDyn(d, dt, {
      scan: lane => scan(lane), vt: st.vt || st.v, dwelling: st.flag === 1,
      rearClear: () => { const r = pathBoxes(route, o.s - HL_U - 10, o.s - HL_U, 0, HW_U + 0.3); return !hitKind(r); },
      laneClear: () => { const l = pathBoxes(route, o.s - HL_U - 2, o.s + HL_U + 14, 0, HW_U + 0.3); return !hitKind(l); },
      frontDelay: front ? front.delay : null
    });
    if (isRest(d)) { dyns.delete(id); pendingClear.push([route.id, m, 0, 0, 100, 0, 0]); }
  }
  /** this game's reports about buses it is steering (sent ~4 times a second to the players around) */
  function dynOut() {
    const out = pendingClear.splice(0);
    for (const [id, d] of dyns) if (d.owner) out.push([Math.floor(id / 100), id % 100, Math.round(d.delay * 10), Math.round(d.lat * 10), Math.round(d.rate * 100), STATE[d.state] || 0, d.pushing ? 1 : 0]);
    return out;
  }
  /** reports from another player's game: follow them (when two games steer the same bus the lower id wins, so everybody agrees) */
  const STATE_NAMES = Object.keys(STATE);
  function dynIn(list, fromUid) {
    if (!Array.isArray(list)) return;
    for (const e of list) {
      if (!Array.isArray(e)) continue;
      const route = routes.get(e[0]); if (!route) continue;
      const id = dk(route, e[1]), d0 = dyns.get(id);
      if (d0 && d0.owner && selfUid() && selfUid() < String(fromUid)) continue;
      if (e[2] === 0 && e[3] === 0 && e[4] >= 100) { if (d0 && !d0.owner) dyns.delete(id); continue; }
      const d = d0 || newDyn(fromUid); if (!d0) { d.delay = e[2] / 10; d.lat = e[3] / 10; d.rate = e[4] / 100; dyns.set(id, d); }
      d.owner = false; d.uid = String(fromUid); d.remoteAt = now(); d.tgtDelay = e[2] / 10; d.tgtLat = e[3] / 10; d.tgtRate = e[4] / 100;
      d.state = STATE_NAMES[e[5]] || 'run'; d.pushing = !!e[6];
    }
  }
  /** for the HUD / debugging: how late is this bus, what is it doing */
  function dynState(routeId, m) { const r = routes.get(routeId), d = r && dyns.get(dk(r, m)); return d ? { delay: d.delay, lat: d.lat, rate: d.rate, state: d.state, owner: d.owner } : null; }

  // ---- information for the rest of the game (boarding, map, take-over later)
  function getBus(routeId, m) {
    const route = routes.get(routeId); if (!route) return null;
    const o = poseOf(route, m, now(), {}), st = o.st;
    return { route, m, x: o.x, z: o.z, yaw: o.yaw, outbound: route.turnRel == null || o.s < route.turnRel, speed: st.v, atStop: st.flag === 1 && st.v < 0.5 && st.dwell < DWELL, dwell: st.dwell, doorOpen: doorFraction(st) };
  }
  // ---- solid buses, boarding, passengers (used by game.js and multiplayer.js)
  const TMP_POSE = {};
  /** call fn(box) for every drawn bus within `rad` of (x, z): box = { x, z, yaw, hw, hl, routeId, m, key, v }. The boxes are reused every frame: do not keep them. */
  function forEachBox(x, z, rad, fn) {
    for (const b of active.values()) { const q = b.box; if (!q || Math.abs(q.x - x) > rad + HL_U || Math.abs(q.z - z) > rad + HL_U) continue; fn(q); }
  }
  /** pose of bus m of a route at the CURRENT frame time, into out: { x, z, yaw, atStop, doorOpen, dwell, v } - passengers are placed from this */
  function getBusPose(routeId, m, out = {}) {
    const route = routes.get(routeId); if (!route) return null;
    const o = poseOf(route, m, now(), TMP_POSE), st = o.st;
    out.x = o.x; out.z = o.z; out.yaw = o.yaw; out.v = st.v; out.dwell = st.dwell;
    out.atStop = st.flag === 1 && st.v < 0.5 && st.dwell < DWELL; out.doorOpen = doorFraction(st);
    out.secondsOfDoors = out.atStop ? Math.max(0, DWELL - st.dwell) : 0;
    return out;
  }
  /** the bus a walking player standing at (x, z) could board right now (doors open, player at a door), or null */
  function boardable(x, z, maxDist = 26) {
    let best = null, bd = maxDist;
    forEachBox(x, z, maxDist + 10, q => {
      const st = getBusPose(q.routeId, q.m, {}); if (!st || !st.atStop || st.doorOpen < 0.25) return;
      const sn = Math.sin(q.yaw), cs = Math.cos(q.yaw), dx = x - q.x, dz = z - q.z, l = dx * sn + dz * cs, w = dx * cs - dz * sn;   // l along the bus, w across (negative = door side)
      if (w > 1.5) return;                                                    // the doors are on the right-hand side only
      for (const dzDoor of BUS_DOOR_Z) { const d = Math.hypot(w + HW_U, l - dzDoor * BUS_SCALE); if (d < bd) { bd = d; best = { routeId: q.routeId, m: q.m, route: routes.get(q.routeId), dist: d, secondsOfDoors: st.secondsOfDoors }; } }
    });
    return best;
  }
  // ---- for the journey planner (transit.js): every line with its stops (world position + lap-second of arrival)
  let tlCache = null, tlSize = -1;
  function transitLines() {
    if (tlCache && tlSize === routes.size) return tlCache;
    tlSize = routes.size; const q = {};
    tlCache = [...routes.values()].map(r => ({
      id: r.id, name: r.name, color: r.color, fleet: r.fleet, phase: r.phase || 0, T: r.T, ends: r.ends,
      stops: r.stops.map((s, k) => { pointAt(r, s.rel, q); return { x: q.x, z: q.z, arr: r.arr[k], ref: s }; })
    }));
    return tlCache;
  }
  /** the road the bus drives from stop i to stop j (forward round the loop) as [[x, z], ...] - for drawing the bus part of a journey on the map */
  function routePath(routeId, i, j, step = 16) {
    const r = routes.get(routeId); if (!r) return [];
    const n = r.stops.length, a = r.stops[i].rel; let b = r.stops[j].rel; if (b <= a) b += r.L;
    const out = [], q = {};
    for (let s = a; s < b; s += step) { pointAt(r, s, q); out.push([q.x, q.z]); }
    pointAt(r, b, q); out.push([q.x, q.z]); return out;
  }
  /** where bus m of a route is in its lap: { at: stop it stands at (or null), next: the stop it heads for, inSec: seconds until it gets there } */
  function nextStop(routeId, m) {
    const r = routes.get(routeId); if (!r) return null;
    const dy = dyns.get(dk(r, m)), st = stateAt(r, m, now() - (dy ? dy.delay : 0)), tau = st.tau, arr = r.arr, n = r.stops.length;
    let k = 0; while (k < n && arr[k] <= tau + 0.05) k++;               // first stop the bus has not reached yet (k = n: heading back to stop 0)
    const standing = st.flag === 1 && st.v < 0.5;
    return { at: standing ? r.stops[(k - 1 + n) % n] : null, atIndex: standing ? (k - 1 + n) % n : -1, next: r.stops[k % n], nextIndex: k % n, inSec: (k < n ? arr[k] : r.T) - tau };
  }
  /** mark the bus the local player is inside (null = none): it stays drawn and its roof is hidden on this screen only */
  function setRider(routeId, m) { riderKey = routeId == null ? null : routeId + ':' + m; if (routeId == null) riderOutside = false; }
  /** the passenger's camera is outside the bus (third person / isometric): hide the roof of his bus on this screen only */
  function setRiderOutside(on) { /* the roof now stays on in every camera view */ }
  /** FUTURE take-over: provider() returns { x, z, yaw, steer, speed, stopped, dwell } while a player drives this bus, or null to go back to the timetable */
  function setDriver(routeId, m, provider) { const key = routeId + ':' + m; if (provider) drivers.set(key, provider); else drivers.delete(key); }
  function isDriven(routeId, m) { return drivers.has(routeId + ':' + m); }
  /** world position of a local point inside / beside a bus. lx: across (negative = right side), lz: along (forward), both in world units */
  function localToWorld(pose, lx, lz, out = {}) { const sn = Math.sin(pose.yaw), cs = Math.cos(pose.yaw); out.x = pose.x + lx * cs + lz * sn; out.z = pose.z - lx * sn + lz * cs; return out; }
  function stopPosition(routeId, k) { const r = routes.get(routeId); if (!r) return null; const s = r.stops[((k % r.stops.length) + r.stops.length) % r.stops.length]; pointAt(r, s.rel, tmpP); return { x: tmpP.x, z: tmpP.z, stop: s }; }

  return {
    start: startPlanning, update, getBus, stopPosition, routes,
    forEachBox, getBusPose, boardable, nextStop, transitLines, routePath, setRider, setRiderOutside, setDriver, isDriven, localToWorld, HW_U, HL_U, FLOOR_Y: BUS_FLOOR_Y * BUS_SCALE, SCALE: BUS_SCALE, dynOut, dynIn, dynState,
    get ready() { return routes.size > 0; },
    get drawn() { return active.size; },                       // how many buses are being drawn right now (for testing)
    describe() { return [...routes.values()].map(r => ({ id: r.id, name: r.name, colour: r.colorName, fleet: r.fleet, stops: r.stops.length, lapMinutes: r.T / 60, headwayMinutes: HEADWAY / 60, dwellSeconds: DWELL, loopKm: +(r.L * 0.3125 / 1000).toFixed(1), from: r.ends[0], to: r.ends[1] })); },
    // which stop locations have a bus (needs ctx.stopLocations: ['x,-3,6', ...] = axis, road index, block)
    coverage() {
      const all = ctx.stopLocations ? ctx.stopLocations() : [], have = new Set(); for (const r of routes.values()) for (const st of r.stops) have.add(st.axis + ',' + st.gi + ',' + st.c);
      const missing = all.filter(k => !have.has(k));
      return { stopLocations: all.length, served: all.length - missing.length, percent: all.length ? +(100 * (all.length - missing.length) / all.length).toFixed(1) : 0, missing };
    }
  };
}
