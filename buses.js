import { lampObject } from './night-lamps.js';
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
import { routeSteps, feederPaths, feederCycles, stateAt, pointAt, lightOpen, DWELL, compactRoute, sampleAt, thinLine } from './bus-planner.js';
import { BUS_ROUTE_DATA } from './bus-routes-data.js';
import { obbVsObb, obbMtv } from './collision.js';
import { lagosMinutesOfDay } from './lagos-time.js';
import { distToStop, newDyn, STATE, D, drive, DRIVE, steerStep } from './bus-dynamics.js';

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
  B(floor, 2.4, 0.08, 12.1, 0, 0.50, 0); B(floor, 2.2, 0.6, 0.5, 0, 1.0, L - 0.75);   // driver's dash (the centre screen, wheel, cluster and pedals are built in makeCab)
  // TYRE GUARDS: a solid housing over every wheel so no tyre is ever seen from inside (kept clear of the door openings); the seats above a guard sit on top of it
  const GUARD_TOP = 1.06, doorGaps = [[-3.25, -1.75], [1.75, 3.25]];
  const guardZ = [];
  for (const sg of [1, -1]) for (const zc of [4.3, -3.3]) {
    let a = zc - 0.82, b = zc + 0.82;
    if (sg < 0) for (const [g0, g1] of doorGaps) if (b > g0 && a < g1) { if (zc < (g0 + g1) / 2) b = g0; else a = g1; }
    B(floor, 0.40, GUARD_TOP - 0.62, b - a, sg * 0.96, (GUARD_TOP + 0.62) / 2, (a + b) / 2);
    B(dark, 0.40, 0.02, b - a, sg * 0.96, GUARD_TOP + 0.01, (a + b) / 2);            // dark rubber top
    guardZ.push([sg, a, b]);
  }
  const onGuard = (sg, z) => guardZ.some(([g, a, b]) => g === sg && z + 0.225 > a && z - 0.225 < b && Math.abs(z - (a + b) / 2) < (b - a) / 2 + 0.1);
  const seatAt = (x, z, dy = 0) => { B(seat, 0.45, 0.3, 0.45, x, 0.78 + dy, z); B(seat, 0.45, 0.12, 0.45, x, 0.96 + dy, z); B(seat, 0.45, 0.6, 0.08, x, 1.3 + dy, z - 0.2); };
  for (const z of [-5.3, -4.5, -3.7, -3.0, -1.1, -0.3, 0.5, 1.3, 3.4]) seatAt(HW - 0.45, z, onGuard(1, z) ? 0.42 : 0);   // (the seat that was right behind the driver is gone)
  for (const z of [-5.3, -4.5, -0.6, 0.2, 4.3]) seatAt(-HW + 0.45, z, onGuard(-1, z) ? 0.42 : 0);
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
  const cm = (c, o = {}) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.7, metalness: 0.05, ...o });
  SHARED.cab = {
    cyl: (() => { const g = new THREE.CylinderGeometry(1, 1, 1, 10); g.translate(0, 0.5, 0); return g; })(),
    sph: new THREE.SphereGeometry(1, 14, 10), box: new THREE.BoxGeometry(1, 1, 1),
    torso: new THREE.CapsuleGeometry(0.17, 0.3, 4, 12), rim: new THREE.TorusGeometry(0.21, 0.022, 10, 40),
    hair: new THREE.SphereGeometry(1, 14, 8, 0, Math.PI * 2, 0, Math.PI * 0.55),
    skin: cm(0x7a5039, { roughness: 0.55 }), shirt: cm(0xd9e3ef), trousers: cm(0x1f2733), shoe: cm(0x0a0a0b, { roughness: 0.5 }), hair_m: cm(0x070606),
    wheelDark: cm(0x040405, { roughness: 0.55 }), mark: cm(0x6a707a), plastic: cm(0x101317, { roughness: 0.4 }), rubber: cm(0x0b0c0e, { roughness: 0.9 }), metal: cm(0x9aa1a8, { roughness: 0.35, metalness: 0.8 }),
    seat: cm(0x20242b, { roughness: 0.85 }), idle: new THREE.MeshBasicMaterial({ color: 0x03070a, toneMapped: false })
  };
  return SHARED;
}

// ---------------------------------------------------------------- the driver's cab: dark steering wheel that really steers, speedometer + rev counter that read the real speed,
// a centre map screen (heading up), brake + accelerator pedals that move, and a human driver whose hands follow the wheel and whose right foot works the pedals
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0);
function ik2(A, C, l1, l2, pole, out) {                      // middle joint (elbow / knee) of a two-bone limb reaching from A to C
  _a.subVectors(C, A); let d = _a.length(); if (d < 1e-4) return out.copy(A);
  d = Math.min(d, l1 + l2 - 1e-3); _a.normalize();
  const along = (l1 * l1 - l2 * l2 + d * d) / (2 * d), h = Math.sqrt(Math.max(0, l1 * l1 - along * along));
  _b.copy(pole).addScaledVector(_a, -pole.dot(_a)); if (_b.lengthSq() < 1e-6) _b.set(0, 1, 0); _b.normalize();
  return out.copy(A).addScaledVector(_a, along).addScaledVector(_b, h);
}
function setLimb(mesh, A, B) { _c.subVectors(B, A); const len = _c.length() || 1e-4; mesh.position.copy(A); mesh.scale.y = len; mesh.quaternion.setFromUnitVectors(_Y, _c.divideScalar(len)); }
// bone names of the two character rigs (male: MakeHuman-style, female: Mixamo-style). The glTF loader strips the dots from node names: 'wrist.L' is 'wristL'.
const RIGS = [
  { test: 'upperarm01L', root: 'root', arm: s => [`upperarm01${s}`, `lowerarm01${s}`, `wrist${s}`], leg: s => [`upperleg01${s}`, `lowerleg01${s}`, `foot${s}`], toe: s => `toe1-1${s}`, mid: s => `finger3-1${s}`, thumb: s => `finger1-1${s}`, spine: ['spine05', 'spine01'], neck: ['neck01', 'head'], head: 'head', sides: ['L', 'R'] },
  { test: 'LeftArm', root: 'Hips', arm: s => [`${s}Arm`, `${s}ForeArm`, `${s}Hand`], leg: s => [`${s}UpLeg`, `${s}Leg`, `${s}Foot`], toe: s => `${s}ToeBase`, mid: s => `${s}HandMiddle1`, thumb: s => `${s}HandThumb1`, spine: ['Spine', 'Spine2'], neck: ['Neck', 'Head'], head: 'Head', sides: ['Left', 'Right'] }
];
const _p1 = new THREE.Vector3(), _p2 = new THREE.Vector3(), _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3(), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _q3 = new THREE.Quaternion();
const _F = new THREE.Vector3(), _W = new THREE.Vector3(), _R = new THREE.Vector3(), _N = new THREE.Vector3(), _a1 = new THREE.Vector3(), _b1 = new THREE.Vector3(), _u = new THREE.Vector3(), _n2 = new THREE.Vector3(), _ball = new THREE.Vector3(), _ank = new THREE.Vector3();
const _inv = new THREE.Matrix4(), _cq = new THREE.Quaternion(), _cqi = new THREE.Quaternion(), _A = new THREE.Vector3(), _K = new THREE.Vector3(), _T = new THREE.Vector3(), _UP = new THREE.Vector3(0, 1, 0);
function makeDriverRig(cab, holder, model, hipTarget, height) {
  const def = RIGS.find(d => model.getObjectByName(d.test)); if (!def) return null;
  const bone = n => model.getObjectByName(n);
  const root = bone(def.root), head = bone(def.head), sp = def.spine.map(bone), nk = def.neck.map(bone);
  const chains = def.sides.map(sd => { const [a, m, e] = def.arm(sd).map(bone), [la, lm, le] = def.leg(sd).map(bone); return { arm: { a, m, e, mid: bone(def.mid(sd)), thumb: bone(def.thumb(sd)) }, leg: { a: la, m: lm, e: le, toe: bone(def.toe(sd)) } }; });
  if (!root || !head || chains.some(c => !c.arm.a || !c.arm.m || !c.arm.e || !c.leg.a || !c.leg.m || !c.leg.e)) return null;
  const frame = () => { cab.updateWorldMatrix(true, false); _inv.copy(cab.matrixWorld).invert(); cab.getWorldQuaternion(_cq); _cqi.copy(_cq).invert(); };
  const posCab = (o, out) => { o.updateWorldMatrix(true, false); return out.setFromMatrixPosition(o.matrixWorld).applyMatrix4(_inv); };
  const aim = (b, child, target) => {                       // turn bone b so the line b -> child points at `target` (cab space); everything below it follows
    posCab(b, _p1); posCab(child, _p2); _d1.subVectors(_p2, _p1); _d2.subVectors(target, _p1);
    if (_d1.lengthSq() < 1e-8 || _d2.lengthSq() < 1e-8) return;
    _d1.normalize(); _d2.normalize(); _q1.setFromUnitVectors(_d1, _d2);
    b.getWorldQuaternion(_q2); _q3.copy(_cq).multiply(_q1).multiply(_cqi).multiply(_q2);
    b.parent.getWorldQuaternion(_q1); b.quaternion.copy(_q1.invert().multiply(_q3)); b.updateMatrix(); b.updateMatrixWorld(true);
  };
  // SIZE: measured from the skeleton as it is drawn (head bone to ankle bones, in bus units), then scaled so the driver is `height` tall in total.
  // (head-to-ankle is 0.855 of a person's height). Nothing is assumed about the units of the model file.
  frame(); holder.rotation.y = 0; holder.position.set(0, 0, 0); holder.scale.setScalar(1); holder.updateMatrixWorld(true);
  { const fl = chains[0].leg.e, fr = chains[1].leg.e; posCab(head, _p1); const hy = _p1.y; posCab(fl, _p1); const ly = _p1.y; posCab(fr, _p1); const m = hy - (ly + _p1.y) / 2;
    if (!(m > 1e-4) || !Number.isFinite(m)) return null;
    holder.scale.setScalar(height * 0.855 / m); holder.updateMatrixWorld(true); }
  // which way does the model face? (towards +z is what the cab wants)
  frame(); holder.position.set(0, 0, 0); holder.updateMatrixWorld(true);
  posCab(chains[0].leg.e, _p1); const f0 = _p1.clone(); posCab(chains[0].leg.toe || chains[0].leg.e, _p1); if (chains[0].leg.toe && _p1.z < f0.z) { holder.rotation.y = Math.PI; holder.updateMatrixWorld(true); }
  // seat it: the pelvis goes onto the seat
  posCab(root, _p1); holder.position.add(_K.copy(hipTarget).sub(_p1)); holder.updateMatrixWorld(true);
  const len = c => { posCab(c.a, _p1); posCab(c.m, _p2); const l1 = _p1.distanceTo(_p2); posCab(c.e, _p1); return [l1, _p2.distanceTo(_p1)]; };
  const L = chains.map(c => ({ arm: len(c.arm), leg: len(c.leg) }));
  // the hand: how long the palm is, and which way the palm faces in the bind pose (stored in the wrist's own frame, so it can be turned flat onto the wheel)
  const hand = chains.map((c, i) => {
    if (!c.arm.mid || !c.arm.thumb) return null;
    posCab(c.arm.e, _p1); posCab(c.arm.mid, _p2); _F.subVectors(_p2, _p1); const hl = _F.length(); _F.normalize();
    posCab(c.arm.thumb, _R); _R.sub(_p2); _R.addScaledVector(_F, -_R.dot(_F)); _R.normalize();
    _N.copy(i === 0 ? _F.clone().cross(_R) : _R.clone().cross(_F)).normalize();           // palm normal (left hand: fingers x thumb, right hand: thumb x fingers)
    c.arm.e.getWorldQuaternion(_q2); _q3.copy(_cqi).multiply(_q2).invert();
    return { palm: hl * 0.55, N: _N.clone().applyQuaternion(_q3) };
  });
  const footLen = chains.map(c => { if (!c.leg.toe) return 0.2 * height / 2.4; posCab(c.leg.e, _p1); posCab(c.leg.toe, _p2); return _p1.distanceTo(_p2); });
  // how high the ankle bone and the ball-of-foot bone are above the sole (measured from the skinned mesh in the standing bind pose: its lowest point is the sole)
  let ground = Infinity; const bbx = new THREE.Box3();
  model.traverse(o => { if (o.isSkinnedMesh) { o.skeleton.update(); o.computeBoundingBox(); bbx.copy(o.boundingBox).applyMatrix4(o.matrixWorld); ground = Math.min(ground, _p1.set(0, bbx.min.y, 0).applyMatrix4(_inv).y); } });
  const feetAvg = k => chains.reduce((a, c) => { const o = c.leg[k]; return a + (o ? posCab(o, _p1).y : 0); }, 0) / 2;
  const ankH = Number.isFinite(ground) ? Math.max(0.02, feetAvg('e') - ground) : 0.09 * height / 1.6, ballH = Number.isFinite(ground) ? Math.max(0.01, Math.min(ankH, feetAvg('toe') - ground)) : 0.04 * height / 1.6;
  const roll = (b, axis, want, Nlocal) => {                              // turn a bone round `axis` until its palm normal faces `want`
    b.getWorldQuaternion(_q2); _q3.copy(_cqi).multiply(_q2); _N.copy(Nlocal).applyQuaternion(_q3);
    _a1.copy(_N).addScaledVector(axis, -_N.dot(axis)); _b1.copy(want).addScaledVector(axis, -want.dot(axis));
    if (_a1.lengthSq() < 1e-6 || _b1.lengthSq() < 1e-6) return; _a1.normalize(); _b1.normalize();
    const ang = Math.atan2(axis.dot(_N.copy(_a1).cross(_b1)), _a1.dot(_b1));
    _q1.setFromAxisAngle(axis, ang); _q3.copy(_cq).multiply(_q1).multiply(_cqi).multiply(_q2);
    b.parent.getWorldQuaternion(_q1); b.quaternion.copy(_q1.invert().multiply(_q3)); b.updateMatrix(); b.updateMatrixWorld(true);
  };
  const headRest = head.quaternion.clone(), poleArm = [new THREE.Vector3(0.6, -1, -0.2), new THREE.Vector3(-0.6, -1, -0.2)], poleLeg = new THREE.Vector3(0, 0.72, 0.88);
  const LEAN = 0, down = new THREE.Vector3();
  function pose(steer, HT, nrm, FP, padR) {
    frame();
    if (sp[0] && sp[1]) { posCab(sp[0], _A); aim(sp[0], sp[1], _T.set(_A.x, _A.y + Math.cos(LEAN), _A.z + Math.sin(LEAN))); }
    if (nk[0] && nk[1]) { posCab(nk[0], _A); aim(nk[0], nk[1], _T.set(_A.x, _A.y + 1, _A.z + 0.12)); }
    head.quaternion.copy(headRest); head.updateMatrixWorld(true);                                                                       // looks where the bus is turning
    _q1.setFromAxisAngle(_UP.set(0, 1, 0).applyQuaternion(_cq), Math.max(-0.5, Math.min(0.5, steer * 1.2))); head.getWorldQuaternion(_q2); _q3.copy(_q1).multiply(_q2);
    head.parent.getWorldQuaternion(_q1); head.quaternion.copy(_q1.invert().multiply(_q3)); head.updateMatrix(); head.updateMatrixWorld(true);
    down.copy(nrm).negate();
    for (let i = 0; i < 2; i++) {
      const c = chains[i], l = L[i], h = hand[i];
      // ARM: the PALM rests on top of the rim (never inside it): wrist target = top of the rim, backed off by the palm length along the forearm
      posCab(c.arm.a, _A); _R.copy(HT[i]).addScaledVector(nrm, 0.044);
      ik2(_A, _R, l.arm[0], l.arm[1], poleArm[i], _K); _F.subVectors(_R, _K).normalize();
      _W.copy(_R).addScaledVector(_F, -(h ? h.palm : 0));
      ik2(_A, _W, l.arm[0], l.arm[1], poleArm[i], _K); aim(c.arm.a, c.arm.m, _K); aim(c.arm.m, c.arm.e, _W);
      if (h) { aim(c.arm.e, c.arm.mid, _T.copy(_W).add(_F)); roll(c.arm.e, _F, down, h.N); }                              // fingers along the forearm, palm facing down onto the rim
      // LEG: the ball of the foot on the pedal (or the floor), the sole flat on it; the ankle sits back and above
      const r = i === 1 ? padR : Math.PI / 2;
      _u.set(0, Math.cos(r), Math.sin(r)); _n2.set(0, Math.sin(r), -Math.cos(r));
      const dh = ankH - ballH, lp = Math.sqrt(Math.max(1e-4, footLen[i] * footLen[i] - dh * dh));
      _ball.copy(FP[i]).addScaledVector(_n2, ballH); _ank.copy(_ball).addScaledVector(_u, -lp).addScaledVector(_n2, dh);     // sole flat on the pedal / floor
      posCab(c.leg.a, _A); ik2(_A, _ank, l.leg[0], l.leg[1], poleLeg, _K); aim(c.leg.a, c.leg.m, _K); aim(c.leg.m, c.leg.e, _ank);
      if (c.leg.toe) aim(c.leg.e, c.leg.toe, _ball);
    }
  }
  return { pose, model };
}
function dialFace(max, step, minor, title, redFrom = 1e9) {  // one lit dial drawn on a canvas (same look as the cars' instrument cluster)
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 512; const c = cv.getContext('2d'), cx = 256, cy = 256, r = 230;
  const bg = c.createRadialGradient(cx, cy, 20, cx, cy, r + 20); bg.addColorStop(0, 'rgba(24,78,112,0.75)'); bg.addColorStop(0.8, 'rgba(10,30,46,0.9)'); bg.addColorStop(1, 'rgba(4,10,16,0.97)');
  c.fillStyle = '#02050a'; c.fillRect(0, 0, 512, 512); c.fillStyle = bg; c.beginPath(); c.arc(cx, cy, r + 14, 0, 7); c.fill();
  c.strokeStyle = '#8eeaff'; c.lineWidth = 5; c.shadowColor = '#46d4ff'; c.shadowBlur = 14; c.beginPath(); c.arc(cx, cy, r + 14, 0, 7); c.stroke();
  c.textAlign = 'center'; c.textBaseline = 'middle';
  for (let v = 0; v <= max + 1e-6; v += minor) {
    const major = Math.abs(v / step - Math.round(v / step)) < 1e-3, a = (v / max * 270 - 135) * Math.PI / 180, red = v >= redFrom, r0 = r - (major ? 34 : 16);
    c.strokeStyle = red ? '#ff6a58' : '#eafcff'; c.lineWidth = major ? 7 : 3.5; c.shadowBlur = 8;
    c.beginPath(); c.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0); c.lineTo(cx + Math.sin(a) * (r - 4), cy - Math.cos(a) * (r - 4)); c.stroke();
    if (major) { c.font = 'bold 44px "Segoe UI", Arial, sans-serif'; c.fillStyle = red ? '#ffb0a4' : '#f4fdff'; c.fillText(String(Math.round(v)), cx + Math.sin(a) * (r - 66), cy - Math.cos(a) * (r - 66)); }
  }
  c.shadowBlur = 10; c.fillStyle = '#9eeeff'; c.font = 'bold 34px "Segoe UI", Arial, sans-serif'; c.fillText(title, cx, cy + 118);
  const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; t.onUpdate = () => { t.onUpdate = null; t.image.width = t.image.height = 1; }; return t;
}
const SEAT_LIFT = 0.26;
const SEAT_OFFSET = SEAT_LIFT - 0.18;                   // lower the cushion and driver together while keeping the seat pedestal on the floor
const CAB_DIAL_MAX = 60;                                     // km/h at the end of the speedometer scale
function makeCab(P, scale) {
  const C = P.cab, g = new THREE.Group(); g.scale.setScalar(scale); g.name = 'cab';
  const X0 = 0.5 * BUS_WIDE;                                  // the driver's centre line (the driver's seat is at model x = 0.5)
  const mesh = (geo, mat, x, y, z, sx = 1, sy = 1, sz = 1, parent = g) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); m.scale.set(sx, sy, sz); parent.add(m); return m; };
  const limb = (mat, r) => { const m = new THREE.Mesh(C.cyl, mat); m.scale.set(r, 1, r); g.add(m); return m; };
  const joint = (mat, r) => mesh(C.sph, mat, 0, 0, 0, r, r, r);
  // ---- steering wheel: flat bus-style, tilted 40 degrees from horizontal, VERY DARK
  const wa = 50 * Math.PI / 180, wc = new THREE.Vector3(X0, 1.48, 4.06);
  const yA = new THREE.Vector3(0, Math.cos(wa), Math.sin(wa)), zA = new THREE.Vector3(0, Math.sin(wa), -Math.cos(wa)), xA = new THREE.Vector3().crossVectors(yA, zA);
  const wq = new THREE.Quaternion().setFromRotationMatrix(new THREE.Matrix4().makeBasis(xA, yA, zA));
  const wheel = new THREE.Group(); wheel.position.copy(wc); wheel.quaternion.copy(wq); g.add(wheel);
  const spin = new THREE.Group(); wheel.add(spin);
  mesh(C.rim, C.wheelDark, 0, 0, 0, 1, 1, 1, spin);
  const hubM = mesh(C.cyl, C.wheelDark, 0, 0, -0.03, 0.055, 0.06, 0.055, spin); hubM.rotation.x = Math.PI / 2;
  mesh(C.box, C.wheelDark, 0, 0, 0, 0.42, 0.034, 0.026, spin); mesh(C.box, C.wheelDark, 0, -0.105, 0, 0.034, 0.21, 0.026, spin);
  mesh(C.box, C.mark, 0, 0.21, 0, 0.026, 0.04, 0.034, spin);                          // a faint 12 o'clock mark so the turning can be seen
  const colTop = wc.clone().addScaledVector(zA, -0.02), colBot = new THREE.Vector3(X0, 1.08, 4.24);
  const col = limb(C.wheelDark, 0.034); setLimb(col, colTop, colBot);
  // ---- instrument cluster above the dash in front of the driver: rev counter (left) + SPEEDOMETER (right) + digital km/h
  const pod = new THREE.Group(); pod.position.set(X0, 1.48, 4.28); pod.rotation.x = 0.3; pod.scale.setScalar(0.9); g.add(pod);
  mesh(C.box, C.plastic, 0, -0.02, 0.012, 0.50, 0.26, 0.02, pod);
  const tachFace = new THREE.MeshBasicMaterial({ map: P.cabTach || (P.cabTach = dialFace(4, 1, 0.5, 'x1000 rpm', 3.2)), toneMapped: false });
  const speedFace = new THREE.MeshBasicMaterial({ map: P.cabSpeed || (P.cabSpeed = dialFace(CAB_DIAL_MAX, 10, 5, 'km/h')), toneMapped: false });
  const DX = 0.125, DR = 0.082;
  for (const [x, m] of [[DX, tachFace], [-DX, speedFace]]) { const f = mesh(new THREE.PlaneGeometry(DR * 2, DR * 2), m, x, 0, -0.0, 1, 1, 1, pod); f.rotation.y = Math.PI; }
  const needleGeo = new THREE.BoxGeometry(0.008, 0.075, 0.004); needleGeo.translate(0, 0.0375, 0);
  const nMat = new THREE.MeshBasicMaterial({ color: 0xff5a36, toneMapped: false });
  const tachN = mesh(needleGeo, nMat, DX, 0, -0.006, 1, 1, 1, pod), speedN = mesh(needleGeo, nMat, -DX, 0, -0.006, 1, 1, 1, pod);
  const dcv = document.createElement('canvas'); dcv.width = 128; dcv.height = 48; const dctx = dcv.getContext('2d');
  const dtex = new THREE.CanvasTexture(dcv); if (THREE.SRGBColorSpace) dtex.colorSpace = THREE.SRGBColorSpace;
  const dig = mesh(new THREE.PlaneGeometry(0.13, 0.049), new THREE.MeshBasicMaterial({ map: dtex, toneMapped: false }), 0, -0.1, -0.006, 1, 1, 1, pod); dig.rotation.y = Math.PI;
  // ---- the centre screen: in the middle of the dashboard, turned towards the driver and the passengers; shows the city map with the bus's live position, heading up
  const mon = new THREE.Group(); mon.position.set(0, 1.58, 4.4); mon.rotation.x = 0.18; g.add(mon);
  mesh(C.box, C.plastic, 0, 0, 0.02, 0.46, 0.33, 0.04, mon);
  const screen = mesh(new THREE.PlaneGeometry(0.42, 0.284), C.idle, 0, 0, -0.002, 1, 1, 1, mon); screen.rotation.y = Math.PI;
  mesh(C.cyl, C.plastic, 0, -0.38, 0.02, 0.03, 0.22, 0.03, mon).position.y = -0.31;
  // ---- pedals on the floor: brake (centre, wide) and accelerator (right of it, tall organ pad)
  const mkPedal = (x, z, w, h) => { const pv = new THREE.Group(); pv.position.set(x, 0.72, z); g.add(pv); mesh(C.box, C.rubber, 0, 0.15, 0, w, h, 0.024, pv); mesh(C.box, C.metal, 0, 0.04, 0.0, 0.03, 0.08, 0.02, pv); return pv; };
  const accP = mkPedal(X0 - 0.25, 4.04, 0.085, 0.22), brkP = mkPedal(X0 - 0.04, 4.02, 0.16, 0.1);
  mesh(C.box, C.rubber, X0 + 0.18, 0.576, 3.92, 0.17, 0.008, 0.26);                                           // rubber footrest mat on the floor: the left foot stands flat on it
  const SEAT_Z = 3.22;                                                                                           // the driver's seat (cushion, tilted backrest, headrest, pedestal)
  mesh(C.box, C.seat, X0, 1.13 + SEAT_OFFSET, SEAT_Z + 0.05, 0.58, 0.12, 0.64); mesh(C.box, C.seat, X0, 0.89 + SEAT_OFFSET / 2, SEAT_Z, 0.3, 0.48 + SEAT_OFFSET, 0.3);   // (the pedestal grows with the lift, it still stands on the floor)
  mesh(C.box, C.seat, X0, 1.67 + SEAT_OFFSET, SEAT_Z - 0.3, 0.58, 0.95, 0.1).rotation.x = -0.1; mesh(C.box, C.seat, X0, 2.24 + SEAT_OFFSET, SEAT_Z - 0.36, 0.3, 0.18, 0.09);
  // ---- the driver (simple figure, used for far-away buses; the player's own character model replaces it close up - see attachDriver)
  const n0 = g.children.length;
  const sk = C.skin, hip = new THREE.Vector3(X0, 1.24 + SEAT_OFFSET, SEAT_Z + 0.26);
  mesh(C.box, C.trousers, X0, 1.24 + SEAT_OFFSET, SEAT_Z + 0.26, 0.36, 0.15, 0.27);                                                   // pelvis
  const torso = mesh(C.torso, C.shirt, X0, 1.55 + SEAT_OFFSET, SEAT_Z + 0.21, 1.1, 1, 0.66); torso.rotation.x = 0.1;                     // chest and belly
  const SH = [new THREE.Vector3(X0 + 0.2, 1.77 + SEAT_OFFSET, SEAT_Z + 0.19), new THREE.Vector3(X0 - 0.2, 1.77 + SEAT_OFFSET, SEAT_Z + 0.19)];                  // [left (+x), right (-x)] shoulders
  for (const v of SH) mesh(C.sph, C.shirt, v.x, v.y, v.z, 0.075, 0.075, 0.075);
  mesh(C.cyl, sk, X0, 1.83 + SEAT_OFFSET, SEAT_Z + 0.20, 0.048, 0.09, 0.048);                                                          // neck
  const head = new THREE.Group(); head.position.set(X0, 1.99 + SEAT_OFFSET, SEAT_Z + 0.22); g.add(head);
  mesh(C.sph, sk, 0, 0, 0, 0.1, 0.12, 0.115, head);
  mesh(C.hair, C.hair_m, 0, 0.012, -0.012, 0.108, 0.112, 0.122, head);                                            // short hair
  for (const sx of [-1, 1]) { mesh(C.sph, C.hair_m, sx * 0.04, 0.025, 0.105, 0.014, 0.014, 0.014, head); mesh(C.sph, sk, sx * 0.105, -0.005, -0.005, 0.02, 0.03, 0.02, head); }   // eyes, ears
  mesh(C.sph, sk, 0, -0.025, 0.112, 0.022, 0.026, 0.024, head);                                                  // nose
  const arm = [0, 1].map(() => ({ up: limb(C.shirt, 0.045), lo: limb(C.shirt, 0.038), el: joint(C.shirt, 0.045), hand: joint(sk, 0.04) }));
  const leg = [0, 1].map(() => ({ up: limb(C.trousers, 0.075), lo: limb(C.trousers, 0.06), kn: joint(C.trousers, 0.075), foot: mesh(C.box, C.shoe, 0, 0, 0, 0.1, 0.075, 0.25) }));
  const HIPS = [new THREE.Vector3(X0 + 0.1, 1.24 + SEAT_OFFSET, SEAT_Z + 0.26), new THREE.Vector3(X0 - 0.1, 1.24 + SEAT_OFFSET, SEAT_Z + 0.26)];
  const humanG = new THREE.Group(); for (const ch of g.children.slice(n0)) humanG.add(ch); g.add(humanG);
  // ---- per-frame state + the animation
  const PC = new THREE.Vector3(), FP = [new THREE.Vector3(), new THREE.Vector3()], E = new THREE.Vector3(), H = new THREE.Vector3(), K = new THREE.Vector3(), AN = new THREE.Vector3(), A2 = new THREE.Vector3(), P1 = new THREE.Vector3(), P2 = new THREE.Vector3();
  const poleArm = [new THREE.Vector3(0.6, -1, -0.2), new THREE.Vector3(-0.6, -1, -0.2)], poleLeg = new THREE.Vector3(0, 0.72, 0.88);
  const S = { steerS: 0, kmh: 0, thr: 0, brk: 0, fb: 0, shown: -1, wheelAng: 0 }, RIM = 0.21, PHI = 62 * Math.PI / 180;
  const padAt = (pv, out) => { const r = pv.rotation.x; return out.set(pv.position.x, pv.position.y + 0.15 * Math.cos(r), pv.position.z + 0.15 * Math.sin(r)); };
  function update(dt, steer, kmhT, thrT, brkT) {
    S.steerS = steer;                                                                       // already smoothed by the bus (the front wheels use the same value)
    S.wheelAng = Math.max(-2.6, Math.min(2.6, S.steerS * 6.5));                             // the wheel turns about 6.5 times the front wheels' angle, like a real one
    spin.rotation.z = S.wheelAng;
    head.rotation.y = Math.max(-0.5, Math.min(0.5, S.steerS * 1.2));                       // looks where the bus is turning
    S.kmh += (kmhT - S.kmh) * Math.min(1, dt * 10); S.thr += (thrT - S.thr) * Math.min(1, dt * 8); S.brk += (brkT - S.brk) * Math.min(1, dt * 10);
    speedN.rotation.z = (Math.min(1, S.kmh / CAB_DIAL_MAX) * 270 - 135) * Math.PI / 180;     // clockwise as seen by the driver
    const gear = Math.min(2, Math.floor(S.kmh / 20)), f = Math.min(1, (S.kmh - gear * 20) / 20), rpm = Math.max(0.7, Math.min(3.9, 0.8 + gear * 0.15 + f * 1.4 + S.thr * 0.5));
    tachN.rotation.z = (Math.min(1, rpm / 4) * 270 - 135) * Math.PI / 180;
    const sh = Math.round(S.kmh);
    if (sh !== S.shown) { S.shown = sh; dctx.fillStyle = '#02050a'; dctx.fillRect(0, 0, 128, 48); dctx.shadowColor = '#46d4ff'; dctx.shadowBlur = 8; dctx.fillStyle = '#b4f2ff'; dctx.font = 'bold 24px sans-serif'; dctx.textAlign = 'center'; dctx.textBaseline = 'middle'; dctx.fillText(sh + ' km/h', 64, 24); dtex.needsUpdate = true; }
    accP.rotation.x = 1.0 + 0.35 * S.thr; brkP.rotation.x = 1.0 + 0.35 * S.brk;        // pedals lie at about 45 degrees and go down as they are pressed
    // hand targets on the rim (10 and 2 o'clock, turning with the wheel)
    for (let i = 0; i < 2; i++) {
      const sg = i === 0 ? -1 : 1, lx = sg * RIM * Math.sin(PHI), ly = RIM * Math.cos(PHI), ca = Math.cos(S.wheelAng), sa = Math.sin(S.wheelAng);
      HT[i].set(lx * ca - ly * sa, lx * sa + ly * ca, 0).applyQuaternion(wq).add(wc);
    }
    // right foot goes to whichever pedal is needed (lifts a little between them); left foot rests on the footrest
    if (brkT > 0.05) S.fb += (1 - S.fb) * Math.min(1, dt * 6); else if (thrT > 0.05) S.fb += (0 - S.fb) * Math.min(1, dt * 6);
    padAt(accP, P1); padAt(brkP, P2); PC.lerpVectors(P1, P2, S.fb); PC.y += Math.sin(S.fb * Math.PI) * 0.07; AN.copy(PC); AN.y += 0.045; AN.z -= 0.035;
    FT[1].copy(AN); FT[0].set(X0 + 0.17, 0.66, 3.90); FP[0].set(X0 + 0.18, 0.594, 3.92); FP[1].copy(PC);
    S.padR = accP.rotation.x + (brkP.rotation.x - accP.rotation.x) * S.fb;                  // slope of the pedal under the right foot
    if (rig) { rig.pose(S.steerS, HT, zA, FP, S.padR); return; }
    for (let i = 0; i < 2; i++) {
      ik2(SH[i], HT[i], 0.35, 0.35, poleArm[i], E); const a = arm[i];
      setLimb(a.up, SH[i], E); setLimb(a.lo, E, HT[i]); a.el.position.copy(E); a.hand.position.copy(HT[i]);
      const T = FT[i], l = leg[i];
      ik2(HIPS[i], T, 0.46, 0.46, poleLeg, K); setLimb(l.up, HIPS[i], K); setLimb(l.lo, K, T); l.kn.position.copy(K);
      l.foot.position.set(T.x, T.y - 0.02, T.z + 0.07); l.foot.rotation.x = i === 1 ? 0.15 + 0.4 * (S.fb ? S.brk : S.thr) : 0.3;
    }
  }
  // ---- the player's own character as the driver (a skinned model, posed on its bones): seated, hands on the wheel, right foot on the pedals
  let rig = null, holder = null;
  const HT = [new THREE.Vector3(), new THREE.Vector3()], FT = [new THREE.Vector3(), new THREE.Vector3()];
  const hipTarget = new THREE.Vector3(X0, 1.28 + SEAT_OFFSET, SEAT_Z + 0.26), DRIVER_H = 1.92;           // metres (bus scale) from head to foot
  function attachDriver(model) {
    if (rig) return true;
    holder = new THREE.Group(); holder.add(model); g.add(holder); holder.scale.setScalar(1);   // makeDriverRig fits the seated character to the cockpit
    const r = makeDriverRig(g, holder, model, hipTarget, DRIVER_H);
    if (!r) { g.remove(holder); holder = null; return false; }
    rig = r; humanG.visible = false; return true;
  }
  function detachDriver() { if (!rig) return null; const m = rig.model; g.remove(holder); holder = null; rig = null; humanG.visible = true; return m; }
  return { group: g, update, screen, attachDriver, detachDriver, hasDriver: () => !!rig };
}

function boardTexture(number, street) {   // electronic board: black, white glowing letters. Number stays, the street name changes.
  const cv = document.createElement('canvas'); cv.width = 512; cv.height = 96;
  const c = cv.getContext('2d');
  c.fillStyle = '#05070a'; c.fillRect(0, 0, 512, 96);
  c.strokeStyle = 'rgba(255,255,255,.35)'; c.lineWidth = 2; c.strokeRect(3, 3, 506, 90);
  c.shadowColor = '#ffffff'; c.shadowBlur = 8; c.fillStyle = '#ffffff'; c.textBaseline = 'middle';
  c.font = 'bold 42px system-ui, Arial, sans-serif'; c.textAlign = 'center'; c.fillText(String(number), 62, 52);
  c.shadowBlur = 0; c.fillRect(118, 14, 3, 68); c.shadowBlur = 8;
  let size = 44; c.textAlign = 'left';
  do { c.font = `bold ${size}px system-ui, Arial, sans-serif`; size -= 2; } while (c.measureText(street).width > 372 && size > 18);
  c.fillText(street, 132, 50);
  const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; t.onUpdate = () => { t.onUpdate = null; t.image.width = t.image.height = 1; }; return t;
}

// ---------------------------------------------------------------- saloon lights: 10 white bulbs under the roof, two lines of 5
// Only from 6.30 pm to 6.30 am, and then only while the doors are open at a shelter or the hazard lights are on.
const cabinNight = () => { const m = lagosMinutesOfDay(); return m >= 18 * 60 + 30 || m < 6 * 60 + 30; };
let CABIN = null;
function cabinParts(P) {
  if (CABIN) return CABIN;
  const glow = src => { const m = src.clone(); m.emissive.copy(src.color).lerp(new THREE.Color(0xeaf4ff), 0.35); m.emissiveIntensity = 0.55; return m; };
  return (CABIN = { geo: new THREE.SphereGeometry(0.07, 8, 6), mat: new THREE.MeshBasicMaterial({ color: 0xf4f9ff, toneMapped: false }),
    floor: glow(P.mat.floor), seat: glow(P.mat.seat), chrome: glow(P.mat.chrome) });
}
function makeCabinLights(P, model, inside) {
  const C = cabinParts(P), bulbs = new THREE.Group(); bulbs.visible = false; model.add(bulbs);
  for (const x of [-0.7, 0.7]) for (const z of [-4.4, -2.2, 0, 2.2, 4.4]) {
    const b = new THREE.Mesh(C.geo, C.mat); b.position.set(x, 3.1, z); b.scale.set(1 / BUS_WIDE, 1 / BUS_H, 1 / BUS_LEN); bulbs.add(b);   // stays round on the squeezed body
  }
  let on = false;
  return (lit, roofOn) => {
    bulbs.visible = lit && roofOn;   // no bulbs hanging in the air when the roof is taken off for the outside camera
    if (lit === on) return;
    on = lit; for (const [mesh, k] of inside) mesh.material = lit ? C[k] : P.mat[k];   // floor, seats and poles catch the light
  };
}

function makeBusObject(scale) {
  const P = sharedParts(), root = new THREE.Group(), model = new THREE.Group(); model.scale.set(scale * BUS_WIDE, scale * BUS_H, scale * BUS_LEN); root.add(model);   // 20 % shorter body
  const wheelRoot = new THREE.Group(); wheelRoot.scale.setScalar(scale); root.add(wheelRoot);                                              // wheels stay round: they are NOT squeezed, only moved closer together
  const mk = (geo, mat) => { const m = new THREE.Mesh(geo, mat); model.add(m); return m; };
  const bodyMesh = mk(P.geo.bodyLow, P.mat.white), bodyHigh = mk(P.geo.body, P.mat.white);
  const whiteMesh = mk(P.geo.white, P.mat.white); mk(P.geo.dark, P.mat.dark);
  const inside = ['floor', 'seat', 'chrome'].map(k => [mk(P.geo[k], P.mat[k]), k]), cabinLights = makeCabinLights(P, model, inside);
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
  const cab = makeCab(P, scale); root.add(cab.group);
  root.visible = false;
  return { root, model, cabinLights, bodyMesh, bodyHigh, whiteMesh, wheels, doors, signs, signMat, rig, lampMat, cab, steerS: 0, route: null, key: null, spin: 0, doorOpen: -1 };
}

// ---------------------------------------------------------------- the system
export function createBusSystem(ctx) {
  const { scene, now, player, isDark, IS_MOBILE, VEHICLE_SCALE } = ctx;
  const routes = new Map(), pending = [], pool = [], active = new Map();
  const maxActive = IS_MOBILE ? 12 : 40, showDist = IS_MOBILE ? 800 : 1600, KEEP_D = IS_MOBILE ? 450 : 700;
  const BUS_SCALE = VEHICLE_SCALE * 1.2;                                  // buses are 20 % bigger than before so a character fits inside comfortably
  const HW_U = BUS_DIMENSIONS.width / 2 * BUS_SCALE, HL_U = BUS_DIMENSIONS.length / 2 * BUS_SCALE;   // half width / half length of the BODY in world units
  const WHEELBASE = 7.6 * BUS_LEN * BUS_SCALE, REAR_AXLE = 3.3 * BUS_LEN * BUS_SCALE;   // as the wheels are drawn
  const PAD_W = 0.5, PAD_L = 0.6;                                          // the imaginary solid boundary around a bus: nothing may cross this line
  const selfUid = () => (ctx.selfUid && ctx.selfUid()) || '';
  const scanAt = new Map();                                              // numeric key -> when a plain-timetable bus may look ahead next
  const dyns = new Map();                                                 // numeric key -> dynamic state (delay / lane / rate) of a bus that is not on plain timetable
  const cellKey = (x, z) => Math.floor(x / showDist) * 4096 + Math.floor(z / showDist);
  const nearLine = (route, x, z) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (route.cells.has(cellKey(x + i * showDist, z + j * showDist))) return true; return false; };
  const dk = (route, m) => route.id * 100 + m;
  const pendingClear = []; let lastT = 0;
  let riderKey = null;                       // 'routeId:m' of the bus the local player is inside (always drawn)
  let riderOutside = false;                  // the passenger is using an outside camera (third person / isometric): the roof is taken off so he can be seen
  const drivers = new Map();                 // 'routeId:m' -> provider () => pose | null   (future: a player drives this bus instead of the timetable)
  const env = { S: ctx.S, HALF: ctx.HALF, LANE: ctx.LANE, hAt: ctx.hAt, limit: 22, blockOpen: ctx.blockOpen, armOpen: ctx.armOpen, stopAt: ctx.stopAt, tl: ctx.tl, registry: new Map() };
  const tmpA = {}, tmpB = {}, tmpC = {}, tmpP = {};
  const group = new THREE.Group(); group.name = 'brt-buses'; scene.add(group);
  const PS = sharedParts();
  const cabMap = (() => {                                                  // the centre screen's picture (one canvas, shown on the screen of the bus the local player is in)
    const cv = document.createElement('canvas'); cv.width = 420; cv.height = 284; const c = cv.getContext('2d');
    const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
    return { cv, c, t, mat: new THREE.MeshBasicMaterial({ map: t, toneMapped: false }), at: 0 };
  })();
  let started = false, planning = null, feedersDone = false, feederNext = 0;

  // ---- building the routes from the saved network data (one small simulation per route, spread over many frames so the game never stutters)
  function startPlanning() {
    if (started) return; started = true;
    for (const spec of BUS_ROUTES) pending.push(spec);
    let sliceFrom = 0;   // work at most 8 ms, then let the game draw
    const build = async spec => { const it = routeSteps(spec, env); for (;;) { const q = it.next(); if (q.done) return q.value; if (performance.now() - sliceFrom > 8) { await new Promise(r => setTimeout(r, 12)); sliceFrom = performance.now(); } } };
    const tick = async () => {
      let spec = pending.shift();
      if (!spec && !feedersDone) {   // v53: every stop location that no line reaches gets a short out-and-back feeder line (timetabled like every line)
        feedersDone = true;
        const have = new Set(); for (const r of routes.values()) for (const st of r.stops) have.add(st.axis + ',' + st.gi + ',' + st.c);
        let nid = Math.max(...BUS_ROUTES.map(d => d.id)) + 1; const nid0 = nid;
        for (const k of (ctx.stopLocations ? ctx.stopLocations() : [])) if (!have.has(k)) { const [axis, gi, c] = k.split(','), col = busColour(nid - 10); pending.push({ id: nid, name: 'BUS ' + nid, fleet: 1, phase: 0, vc: 30, hold: 0, feeder: [axis, +gi, +c], colorName: col[0], color: col[1], color2: col[2] || col[1], stopHolds: [] }); nid++; }
        feederNext = nid + 1000;
        spec = pending.shift();
      }
      if (!spec) { console.info(`[BRT] ${routes.size} routes running, ${[...routes.values()].reduce((n, r) => n + r.fleet, 0)} buses`); ctx.onRouteReady && ctx.onRouteReady(); return; }
      try {
        let route = null;
        if (spec.feeder) {
          for (const path of feederPaths(...spec.feeder)) { route = await build({ ...spec, path }); if (route) break; }
          if (!route) {   // end junctions cannot turn a bus round: one-way loops round the block, one per direction (each serves one shelter of the pair)
            let first = true;
            for (const rev of [false, true]) for (const cycle of feederCycles(...spec.feeder, rev)) {
              const sp = first ? spec : (() => { const id = feederNext++, col = busColour(id - 10); return { ...spec, id, name: 'BUS ' + id, colorName: col[0], color: col[1], color2: col[2] || col[1] }; })();
              const rt = await build({ ...sp, cycle });
              if (rt) { if (first) { route = rt; first = false; } else finishRoute(rt, sp); break; }
            }
          }
        }
        else route = await build({ ...spec, hold: spec.hold });
        if (route) finishRoute(route, spec); else console.warn('[BRT] ' + spec.name + ' does not match the current roads - skipped');
      } catch (e) { console.error('[BRT] could not build', spec.name, e); }
      setTimeout(tick, IS_MOBILE ? 40 : 12);
    };
    setTimeout(tick, 1200);
  }
  const paints = new Map();   // lines of the same colour share one material
  const paintOf = c => { let m = paints.get(c); if (!m) paints.set(c, m = new THREE.MeshStandardMaterial({ color: c, roughness: 0.4, metalness: 0.2 })); return m; };
  function finishRoute(route, spec) {
    route.colorName = spec.colorName; route.color2 = spec.color2;
    compactRoute(route);                                                 // memory budget: keep only the points where something changes
    thinLine(route);                                                     // fewer buses on the road
    route.paint = paintOf(spec.color); route.paint2 = paintOf(spec.color2);
    route.paint.side = route.paint2.side = THREE.DoubleSide;                          // the roof and walls are seen from inside too (passenger eye camera)
    route.ends = route.ends || (ctx.routeEnds ? ctx.routeEnds(route) : ['Start', 'End']);            // street of the first stop / street of the last stop before the loop closes
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < route.X.length; k++) { const x = route.X[k], z = route.Z[k]; if (x < x0) x0 = x; if (x > x1) x1 = x; if (z < z0) z0 = z; if (z > z1) z1 = z; }
    route.bounds = [x0, x1, z0, z1];
    route.cells = new Set();                                              // map squares the line passes through (lines far away cost nothing per frame)
    const q = {}; for (let k = 0; k < route.N; k += 16) { sampleAt(route, k, q); route.cells.add(cellKey(q.x, q.z)); }
    routes.set(route.id, route);
  }

  // front-wheel angle that matches the bend under the bus (tmpA / tmpB / tmpC = 12 ahead, centre, 12 behind)
  function curveSteer() {
    let bend = Math.atan2(tmpA.x - tmpB.x, tmpA.z - tmpB.z) - Math.atan2(tmpB.x - tmpC.x, tmpB.z - tmpC.z);
    bend = Math.atan2(Math.sin(bend), Math.cos(bend));
    return Math.max(-0.75, Math.min(0.75, Math.atan(WHEELBASE * bend / 12)));
  }
  // ---- pose of bus m of a route right now
  function pose(route, m, t, o) {
    const st = stateAt(route, m, t), s = st.s;
    pointAt(route, s + 12, tmpA); pointAt(route, s, tmpB); pointAt(route, s - 12, tmpC);
    o.x = tmpB.x; o.z = tmpB.z;
    const fx = tmpA.x - tmpC.x, fz = tmpA.z - tmpC.z;
    o.yaw = Math.atan2(fx, fz);
    o.steer = curveSteer();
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
    pose(route, m, t, o);                                                  // the timetable (only used as the target to keep to)
    const due = o.s;
    pointAt(route, dy.s + 12, tmpA); pointAt(route, dy.s, tmpB); pointAt(route, dy.s - 12, tmpC);
    o.x = tmpB.x; o.z = tmpB.z; o.yaw = Math.atan2(tmpA.x - tmpC.x, tmpA.z - tmpC.z); o.s = dy.s;
    const sn = Math.sin(o.yaw), cs = Math.cos(o.yaw);
    o.x += dy.lat * cs; o.z -= dy.lat * sn;                               // out in the next lane while overtaking
    o.yaw += dy.yawOff || 0;                                              // the body points where the bus is driving
    o.steer = Math.max(-0.75, Math.min(0.75, curveSteer() + (dy.stW || 0)));       // from where the bus IS, not where the timetable has it
    o.st = { s: due, v: dy.v || 0, accel: 0, flag: dy.wait5 > 0 ? 1 : dy.red ? 2 : 0, dwell: dy.wait5 > 0 ? DWELL - dy.wait5 : 0, tau: o.st.tau, dyn: dy };
    return o;
  }
  const smooth = x => x <= 0 ? 0 : x >= 1 ? 1 : x * x * (3 - 2 * x);
  const doorFraction = st => (st.flag === 1 && st.v < 0.5 && st.dwell < DWELL) ? smooth((st.dwell - 0.3) / 0.6) * (1 - smooth((st.dwell - 4.2) / 0.6)) : 0;
  const poseTmp = {}, scanSt = {};

  const boardCache = new Map(), BOARD_MAX = maxActive;                   // destination boards exist only for routes that are on screen
  function boardsOf(route) {
    let t = boardCache.get(route);
    if (t) boardCache.delete(route); else t = route.ends.map(street => boardTexture(route.id, street));
    boardCache.set(route, t);
    for (const [r, old] of boardCache) { if (boardCache.size <= BOARD_MAX) break; for (const x of old) x.dispose(); boardCache.delete(r); }
    return t;
  }
  function acquire() {
    let b = pool.pop();
    if (!b) { b = makeBusObject(BUS_SCALE); group.add(b.root); }
    return b;
  }
  const drivers3 = new Set(), MAX_DRIVERS = IS_MOBILE ? 1 : 3;
  function freeDriver(b) { const m = b.cab.detachDriver(); drivers3.delete(b); if (m && ctx.freeDriverModel) ctx.freeDriverModel(m); }
  function release(b) { if (b.cab.hasDriver()) freeDriver(b); b.root.visible = false; b.bodyHigh.visible = true; b.whiteMesh.visible = true; b.key = null; b.route = null; b.box = null; pool.push(b); }

  function update() {
    if (!routes.size) return;
    const t = now(), dt = Math.min(0.1, Math.max(0, t - lastT)); lastT = t; const px = player.position.x, pz = player.position.z, cand = [];
    for (const route of routes.values()) {
      if (!nearLine(route, px, pz)) continue;
      for (let m = 0; m < route.fleet; m++) {
        const dy0 = dyns.get(dk(route, m)); pointAt(route, dy0 ? dy0.s : stateAt(route, m, t, scanSt).s, tmpP);   // a held-up bus is where it stands
        const dx = tmpP.x - px, dz = tmpP.z - pz, d2 = dx * dx + dz * dz, drawn = active.has(route.id + ':' + m);
        if (d2 < showDist * showDist * (drawn ? 1.4 : 1)) cand.push({ route, m, d2, drawn, rank: drawn ? d2 * 0.5 : d2 });
      }
    }
    cand.sort((a, b) => a.rank - b.rank);
    const want = new Map(); for (let k = 0; k < Math.min(maxActive, cand.length); k++) want.set(cand[k].route.id + ':' + cand[k].m, cand[k]);
    // a bus in view never vanishes to make place for another (a queue at a stop or a hold-up stays whole)
    for (const c of cand) if (c.drawn && c.d2 < KEEP_D * KEEP_D && want.size < maxActive * 1.5) want.set(c.route.id + ':' + c.m, c);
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
        b.bodyMesh.material = c.route.paint; b.bodyHigh.material = c.route.paint2; b.root.visible = true; b.doorOpen = -1; b.fresh = true;
      }
      if (b.fresh) makeRoom(c.route, c.m, key, t);
      let o = poseOf(c.route, c.m, t, poseTmp), st = o.st;
      b.root.position.set(o.x, 0, o.z); b.root.rotation.y = o.yaw;
      if (!b.lit) { b.lit = true; lampObject(b.root); }
      if (c.route.newCity && ctx.fitBus) {                                // on the deck or road, nose up / down with it
        const f = ctx.fitBus(o.x, o.z, o.yaw, c.route);
        b.root.position.y = f.y; b.root.rotation.order = 'YXZ'; b.root.rotation.x = -Math.atan(f.slope);
      }
      b.box = b.box || {}; Object.assign(b.box, { s: o.s, x: o.x, z: o.z, yaw: o.yaw, hw: HW_U + PAD_W, hl: HL_U + PAD_L, routeId: c.route.id, m: c.m, key, v: st.v, driven: !!o.driven });
      b.box.y = b.root.position.y;                                       // deck height: a bus on a flyover does not touch what is under it
      stepBusDyn(c.route, c.m, key, o, pose(c.route, c.m, t, {}).st, dt, t);   // drive it live, against the timetable position
      o = poseOf(c.route, c.m, t, poseTmp); st = o.st;
      b.spin = o.s * 0.3125 / 0.5;                                     // wheel turns = distance / radius
      if (b.fresh) { b.steerS = o.steer; b.fresh = false; }
      b.steerS += (o.steer - b.steerS) * Math.min(1, dt * 7);          // the front wheels, the steering wheel and the driver all use this smoothed angle
      for (const w of b.wheels) { w.spin.rotation.x = b.spin; w.pivot.rotation.y = w.steer ? b.steerS : 0; }
      const isRider = key === riderKey;
      if (ctx.makeDriverModel) {                                        // the player's own character drives the bus: only for the bus you are in and the nearest few
        const has = b.cab.hasDriver(), near = isRider || c.d2 < 70 * 70;
        if (has && !near) freeDriver(b);
        else if (!has && near && (isRider || drivers3.size < MAX_DRIVERS)) { const mdl = ctx.makeDriverModel(); if (mdl) { if (b.cab.attachDriver(mdl)) drivers3.add(b); else ctx.freeDriverModel(mdl); } }
      }
      if (isRider || c.d2 < 90 * 90) {                                  // the cab is animated for the bus you are in and the ones close by
        const v = st.v, acc = st.accel || 0, dyx = dyns.get(dk(c.route, c.m));
        let brk = 0, thr = 0;                                           // pedals: brake while slowing / stopped, accelerator while speeding up or cruising
        if (dyx && (dyx.brk > 0 || dyx.rate < 0.2 || dyx.state === 'brake')) brk = 0.85;
        if (acc < -0.4) brk = Math.max(brk, Math.min(1, 0.25 - acc / 4));
        if (v < 0.3) brk = Math.max(brk, 0.6);
        if (brk === 0) thr = acc > 0.3 ? Math.min(1, 0.35 + acc / 3) : (v > 0.8 ? 0.22 + Math.min(0.15, v / 120) : 0);
        b.cab.update(dt, b.steerS, v * 1.125, thr, brk);                // speedometer: 1 world unit = 0.31 m, so km/h = units/s x 1.125 (same as the cars)
        const scr = isRider ? cabMap.mat : PS.cab.idle; if (b.cab.screen.material !== scr) b.cab.screen.material = scr;
        if (isRider && t >= cabMap.at && ctx.drawCabMap) { cabMap.at = t + 0.05; ctx.drawCabMap(cabMap.c, cabMap.cv.width, cabMap.cv.height, { x: o.x, z: o.z, yaw: o.yaw, kmh: v * 1.125, routeId: c.route.id, m: c.m }); cabMap.t.needsUpdate = true; }
      }
      const outbound = c.route.turnRel === null || c.route.turnRel === undefined || o.s < c.route.turnRel, tex = boardsOf(c.route)[outbound ? boardIdx : 1 - boardIdx];
      if (b.signMat.map !== tex) { b.signMat.map = tex; b.signMat.needsUpdate = true; }
      const f = doorFraction(st);
      if (Math.abs(f - b.doorOpen) > 0.002) { b.doorOpen = f; for (const d of b.doors) d.m.position.z = d.zc + d.sg * (0.37 + f * 0.62); }
      const dy = dyns.get(dk(c.route, c.m)), stuck = !!dy && (dy.state === 'push' || !!dy.phase || (dy.state === 'brake' && dy.blockT > 3));   // hazards only when really stuck, never flickering
      const hazards = (st.flag === 1 && st.dwell < DWELL) || stuck, ind = pointAt(c.route, o.s, tmpP).ind;
      const braking = st.v < 0.4 || st.accel < -1.2 || (!!dy && (dy.brk > 0 || dy.rate < 0.15));
      b.cabinLights(cabinNight() && (f > 0.01 || hazards), b.bodyHigh.visible);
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
  // ---- OVERTAKING only in lanes that go the same way. route.lanes = same-direction lanes along a new-city line; old-city lines have 2 everywhere.
  // Returns the fewest lanes between `back` behind and `ahead` in front of s. The bus drives in the kerb lane, so lane k towards the middle is at laneOut(k).
  function lanesAlong(route, s, back, ahead) {
    if (!route.lanes) return 2;
    let n = 9;
    for (let q = s - back; q <= s + ahead; q += 8) n = Math.min(n, route.lanes[Math.floor(fwd(q + route.s0, route.L) / route.ds) % route.N]);
    return n;
  }
  const laneOut = k => k > 0 ? D.LAT + (k - 1) * 12 : 0;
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
      if (y === false && ob.v > 0.5 && Math.abs(Math.atan2(Math.sin(ob.yaw - me.yaw), Math.cos(ob.yaw - me.yaw))) > 0.5) continue;                                    // I have the right of way over a MOVING bus; a standing one is never driven through
      let yy = y;
      if (yy === null && orr && (me.newCity || orr.newCity)) {                    // new city: a bus on a CROSSING road - exactly one of the two waits, the other drives straight through
        const turn = Math.abs(Math.atan2(Math.sin(ob.yaw - me.yaw), Math.cos(ob.yaw - me.yaw)));
        if (turn > 0.6) { if (ob.key > key && ob.v > 0.5) continue; yy = true; }
      }
      out.push({ ob, y: yy });
    }
    return out;
  };
  const tmpN = {};
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const signed = (a, L) => { a = ((a % L) + L) % L; return a > L / 2 ? a - L : a; };
  const fwd = (a, L) => ((a % L) + L) % L;
  // where the body will really be while it steers towards `goal`: distance it can roll before touching something (99 = all clear)
  const ghost = {}, ghostBox = {}, ghostAt = {};
  function sweptGap(route, d, goal, others) {
    ghost.ry = d.ry === undefined ? d.lat : d.ry; ghost.yawOff = d.yawOff || 0; ghost.stW = d.stW || 0; ghost.lat = d.lat;
    bodyAt(route, d.s, d.lat, d.yawOff, was); was.hw = HW_U; was.hl = HL_U + 0.6;
    const nearer = (q) => { const a = obbMtv(ghostBox, q, 0); if (!a) return false; const b = obbMtv(was, q, 0); return !b || a.depth > b.depth + 1e-4; };
    for (let run = 4; run <= 64; run += 4) {
      steerStep(ghost, 4, goal, WHEELBASE, REAR_AXLE);
      const s = d.s + run; pointAt(route, s + 12, ghostAt); const ax = ghostAt.x, az = ghostAt.z; pointAt(route, s - 12, ghostAt);
      const yaw = Math.atan2(ax - ghostAt.x, az - ghostAt.z); pointAt(route, s, ghostAt);
      ghostBox.x = ghostAt.x + ghost.lat * Math.cos(yaw); ghostBox.z = ghostAt.z - ghost.lat * Math.sin(yaw);
      ghostBox.yaw = yaw + ghost.yawOff; ghostBox.hw = HW_U; ghostBox.hl = HL_U + 0.6;
      if (others.some(e => nearer(e.ob)) || (ctx.blockedBy && ctx.blockedBy(ghostBox))) return Math.max(0, run - 4) + DRIVE.KEEP;
    }
    return 99;
  }
  // THE LAST CHECK before a bus moves, in any direction: its body may never enter another bus, a car or a player
  const was = {}, will = {}, other = {}, at = {};
  function bodyAt(route, s, lat, off, out) {
    pointAt(route, s + 12, at); const ax = at.x, az = at.z; pointAt(route, s - 12, at);
    const yaw = Math.atan2(ax - at.x, az - at.z); pointAt(route, s, at);
    out.x = at.x + lat * Math.cos(yaw); out.z = at.z - lat * Math.sin(yaw); out.yaw = yaw + (off || 0); out.hw = HW_U; out.hl = HL_U; return out;
  }
  function wouldHit(key, y) {   // what the move from `was` to `will` would run into (moving apart is always allowed)
    for (const b of active.values()) {
      const q = b.box; if (!q || b.key === key || Math.abs((q.y || 0) - y) > 2.5 || Math.abs(q.x - will.x) > 50 || Math.abs(q.z - will.z) > 50) continue;
      other.x = q.x; other.z = q.z; other.yaw = q.yaw; other.hw = HW_U; other.hl = HL_U;
      const after = obbMtv(will, other, 0); if (!after) continue;
      const before = obbMtv(was, other, 0); if (!before || after.depth > before.depth + 1e-4) return q;
    }
    return ctx.blockedBy && ctx.blockedBy(will) && !ctx.blockedBy(was) ? { still: true } : null;
  }
  // a bus never APPEARS on top of another one: if its timetable spot is taken, it starts further back on its own route, behind it
  const spot = {}, taken = {};
  function makeRoom(route, m, key, t) {
    if (drivers.has(key) || dyns.has(dk(route, m))) return;
    const st = stateAt(route, m, t, {}), STEP = 2 * HL_U + 8;
    const free = s => {
      bodyAt(route, s, 0, 0, spot); const y = route.newCity && ctx.deckY ? ctx.deckY(spot.x, spot.z, spot.yaw, route) : 0;
      for (const b of active.values()) {
        const q = b.box; if (!q || b.key === key || Math.abs((q.y || 0) - y) > 2.5) continue;
        taken.x = q.x; taken.z = q.z; taken.yaw = q.yaw; taken.hw = HW_U; taken.hl = HL_U;
        if (obbVsObb(spot, taken, 0.5)) return false;
      }
      return true;
    };
    if (free(st.s)) return;
    for (let k = 1; k <= 24; k++) {
      const s = fwd(st.s - k * STEP, route.L);
      if (route.holds.some(h => { const past = fwd(s - h.rel, route.L); return past > 0.5 && past < h.clear; })) continue;   // never past a stop line: it would drive on through a red
      if (!free(s)) continue;
      dyns.set(dk(route, m), Object.assign(newDyn(selfUid()), { s, v: 0, ns: -1, wait5: 0, gap: 99, scanAt: 0, go: null })); return;
    }
  }
  function stepBusDyn(route, m, key, o, st, dt, t) {
    if (o.driven) return;
    const id = dk(route, m), L = route.L; let d = dyns.get(id);
    if (!d) { d = newDyn(selfUid()); Object.assign(d, { s: o.s, v: st.v, ns: -1, wait5: 0, gap: 99, scanAt: 0, go: null }); dyns.set(id, d); }
    if (!d.owner) {
      if (t - d.remoteAt > 3) { d.owner = true; d.uid = selfUid(); d.ns = -1; }
      else { const step = d.v * dt + signed(d.tgtS - d.s, L) * Math.min(1, dt * 2); d.s = fwd(d.s + step, L); steerStep(d, step, d.tgtLat, WHEELBASE, REAR_AXLE); return; }
    }
    if (dt <= 0) return;
    if (d.ns < 0) { let best = Infinity; route.stops.forEach((q, i) => { const a = fwd(q.rel - d.s, L); if (a > 0.5 && a < best) { best = a; d.ns = i; } }); if (d.ns < 0) d.ns = 0; }
    // where to stand for the next shelter. A shelter past the stop line (it could not be moved): the bus stops with its HEAD at the stop line
    const q = route.stops[d.ns], past = route.holds.find(h => { const a = signed(q.rel - h.rel, L); return a > -0.5 && a < 30; });
    const toStop = distToStop(d, past ? past.rel : q.rel, L, route.stops.length);                 // past.rel: head at the stop line
    // the light: read live. Far enough away to brake -> look every frame; too close to stop -> finish crossing on the last answer
    let light = Infinity, redAhead = false, greenHere = false;
    for (let i = 0; i < route.holds.length; i++) {
      const h = route.holds[i], a = signed(h.rel - d.s, L);
      if (a < -1 || a > 110) continue;
      // green now AND still good when the bus gets to the line; a tram at the junction means red
      const open = !(h.jx !== undefined && ctx.tramRed?.(h.jx, h.jz)) && lightOpen(env, h, t, d.v) && (a < 4 || lightOpen(env, h, t + a / Math.max(d.v, 10), d.v));
      const canStop = d.v * d.v / (2 * 30) <= a + 1;   // 30 = hard braking: a bus brakes firmly rather than pass a red
      if (canStop && d.full === i) light = Math.min(light, Math.max(0, a));   // no room on the far side: wait at the line
      if (open) { if (a < 60) greenHere = true; if (d.go === i && a < 1) d.go = null; continue; }
      redAhead = true;
      if (canStop) light = Math.min(light, Math.max(0, a));
    }
    // a shelter stop is DWELL seconds and a green light means go: the after-jam pause never applies at either
    if (d.pause > 0 && light > 1 && (greenHere || (d.since !== undefined && d.since < 60))) d.pause = 0;
    let turn = Infinity;
    for (const c of route.turns || []) { const a = signed(c.rE - d.s, L); if (fwd(d.s - c.rE, L) <= fwd(c.rX - c.rE, L)) turn = 0; else if (a > 0 && a < turn) turn = a; }
    // traffic: what is really in the lane ahead (looked at 10 times a second, shortened by what has been driven since)
    const me = { info: passInfo(route, d.s), newCity: route.newCity, yaw: o.yaw };
    if (t >= d.scanAt) {
      d.scanAt = t + 0.1;
      const front = d.s + HL_U; pointAt(route, front, tmpN);
      const others = othersFor(key, me, tmpN.x, tmpN.z);
      const hit = boxes => { for (const b of boxes) { for (const e of others) if (obbVsObb(b, e.ob, 0)) return e; if (ctx.blockedBy && ctx.blockedBy(b)) return { still: true }; } return null; };
      const look = lane => { const BR = D.BREAKS; for (let k = 0; k < BR.length - 1; k++) { const w = hit(pathBoxes(route, front + BR[k], front + BR[k + 1], lane, HW_U)); if (w) return { gap: BR[k], who: w }; } return { gap: 99, who: null }; };
      const clear = lane => !hit(pathBoxes(route, d.s - HL_U - 40, d.s + HL_U + 62, lane, HW_U));   // beside, behind and ahead
      const keep = laneOut(lanesAlong(route, d.s, 30, 90) - 1);             // the road gets narrower ahead: move back before it does
      if (d.latGoal > keep) d.latGoal = keep;
      let r = look(d.latGoal);
      if (d.hitT > t) r = { gap: 0, who: { ob: d.hitBox } };               // the last check stopped it: that is what is in the way
      const junction = route.holds.some(h => fwd(d.s - h.rel + 40, L) <= h.clear + 40) || turn < 40;
      if (!junction && d.wait5 <= 0 && !(d.escT > t)) {
        const slow = r.who && (r.who.still || !r.who.ob || r.who.ob.v < d.v + 3 || r.who.ob.v < 15);
        if (d.latGoal && clear(0)) { d.latGoal = 0; r = look(0); }
        else if (slow && r.gap < D.EARLY && toStop > 100) {                   // go round, using any free lane that goes the same way (nearest first)
          const n = lanesAlong(route, d.s, 30, 160);
          for (let k = 1; k < n; k++) { const g = laneOut(k); if (g !== d.latGoal && clear(g)) { d.latGoal = g; r = look(g); break; } }
        }
      }
      if (Math.abs(d.lat - d.latGoal) > 0.5 || Math.abs(d.yawOff || 0) > 0.02) r.gap = sweptGap(route, d, d.latGoal, others);   // turning: check where the body will really go
      d.gap = r.gap >= 80 ? 99 : r.gap;
      d.full = null;
      for (let i = 0; i < route.holds.length; i++) {
        const h = route.holds[i], a = signed(h.rel - d.s, L); if (a < -1 || a > 60) continue;
        const exit = pathBoxes(route, d.s + a + h.clear - HL_U, d.s + a + h.clear + HL_U, 0, HW_U);
        for (const b of active.values()) if (b.key !== key && b.box && b.box.v < 0.5 && exit.some(x => obbVsObb(x, b.box, 0))) { d.full = i; break; }
        break;
      }
      d.rear = !hit(pathBoxes(route, d.s - HL_U - 8, d.s - HL_U, d.lat, HW_U));
      const ob = r.who && r.who.ob;   // the bus right in front, not going my way
      const mine = active.get(key); if (mine && mine.box) mine.box.on = ob && d.gap <= DRIVE.KEEP + 4 ? ob.key : null;
      const mutual = !!ob && ob.on === key && d.gap <= DRIVE.KEEP + 4;           // two buses stopping each other, at any angle
      d.behindStop = !!ob && ob.v < 0.5; d.ahead = ob || null;
      if (d.pause > 0 && hit(pathBoxes(route, d.s - HL_U - 30, d.s - HL_U, d.lat, HW_U))) d.pause = 0;   // do not wait where it holds someone up
      d.facing = !!ob && ob.v < 0.5 && (mutual || (r.gap < 8 && Math.abs(Math.atan2(Math.sin(ob.yaw - o.yaw), Math.cos(ob.yaw - o.yaw))) > 0.6)) && (key > ob.key ? 3 : 7);
    }
    const lag = signed(st.s - d.s, L), v0 = d.v;
    d.jam = d.facing && d.v < 0.5 && d.wait5 <= 0 && light > 1 && !(d.pause > 0) ? (d.jam || 0) + dt : 0;
    if (d.facing && d.jam > d.facing && d.rear && !(d.back > 0)) { d.back = 30; d.jammed = true; d.jam = 0; d.latGoal = laneOut(Math.min(1, lanesAlong(route, d.s, 30, 160) - 1)); d.scanAt = 0; }
    if (d.back > 0 && !d.rear) { d.back = 0; d.jammed = false; }                                 // something came up behind: stop reversing, do not wait for it
    // too close to steer out: reverse straight back to make room
    d.tight = Math.abs(d.lat - d.latGoal) > 0.5 && d.v < 0.5 && d.gap <= DRIVE.KEEP + 0.5 && d.wait5 <= 0 && light > 1 && !(d.back > 0) && !(d.pause > 0) ? (d.tight || 0) + dt : 0;
    if (d.tight > 1 && d.rear) { d.back = 20; d.tight = 0; }
    // held up for more than 40 s (red lights and shelters do not count): reverse, then carry on in the other lane
    if (d.from === undefined || signed(d.s - d.from, L) > 30) { d.from = d.s; d.waited = 0; }
    if (d.v < 5 && d.wait5 <= 0 && !redAhead && !(d.pause > 0)) d.waited = (d.waited || 0) + dt;
    if (d.waited > 40 && d.rear && !(d.back > 0)) { d.back = 40; d.jammed = false; d.pause = 0; d.latGoal = d.latGoal ? 0 : laneOut(Math.min(1, lanesAlong(route, d.s, 30, 160) - 1)); d.escT = t + 25; d.waited = 0; d.scanAt = 0; }
    const ds = drive(d, dt, { rearClear: d.rear, stop: Math.max(0, toStop), turn, light, gap: d.gap, lag });
    let move = ds;
    const s0 = d.s, ry0 = d.ry, off0 = d.yawOff, st0 = d.stW, lat0 = d.lat, mine2 = active.get(key);
    d.s = fwd(d.s + move, L); steerStep(d, move, d.latGoal, WHEELBASE, REAR_AXLE);
    if (move !== 0) {
      bodyAt(route, s0, lat0, off0, was); bodyAt(route, d.s, d.lat, d.yawOff, will);
      const hit = wouldHit(key, (mine2 && mine2.box && mine2.box.y) || 0);
      if (hit) {   // stay exactly where it was
        d.s = s0; d.ry = ry0; d.yawOff = off0; d.stW = st0; d.lat = lat0; d.v = 0;
        if (move < 0) { d.back = 0; d.pause = 0; d.jammed = false; }
        move = 0; d.gap = 0; d.hitT = t + 0.3; d.hitBox = hit.key ? hit : null;
      } else if (mine2 && mine2.box) { mine2.box.x = will.x; mine2.box.z = will.z; mine2.box.yaw = will.yaw; }
    }
    if (d.since !== undefined) d.since += move;
    if (d.gap < 99) d.gap -= move;
    if (d.wait5 <= 0 && toStop - move <= 0.3) { pointAt(route, q.rel, tmpN); d.atX = tmpN.x; d.atZ = tmpN.z; d.wait5 = DWELL; d.since = 0; d.ns = (d.ns + 1) % route.stops.length; }
    // queued behind a standing bus at its own shelter (within a bus length): let passengers on here, so the 5 s are not one after another
    // any number in a row: the one ahead is already serving this same shelter, so the next one does too (up to 200 units back)
    pointAt(route, q.rel, tmpN); const sx = tmpN.x, sz = tmpN.z, a = d.ahead;
    const inLine = toStop < 2 * HL_U + 6 || (toStop < 200 && !!a && a.sx != null && Math.hypot(a.sx - sx, a.sz - sz) < 8);
    if (d.wait5 <= 0 && d.v < 0.5 && d.behindStop && d.gap <= DRIVE.KEEP + 4 && toStop > 0.3 && inLine && light > 1 && !(d.back > 0) && !(d.pause > 0)) { d.wait5 = DWELL; d.since = 0; d.ns = (d.ns + 1) % route.stops.length; d.atX = sx; d.atZ = sz; }
    const own = active.get(key); if (own && own.box) { own.box.sx = d.wait5 > 0 ? d.atX : null; own.box.sz = d.atZ; }   // tell the bus behind which shelter is being served
    d.red = light < 1 && d.v < 0.5; d.brk = d.v < v0 - 0.05 ? 0.35 : Math.max(0, (d.brk || 0) - dt);
    d.rate = d.v / DRIVE.CRUISE; d.delay = lag / DRIVE.CRUISE; d.state = d.latGoal ? 'around' : d.v < 0.5 ? 'brake' : 'run';
  }
  /** this game's reports about buses it is steering (sent ~4 times a second to the players around) */
  function dynOut() {
    const out = [];
    for (const [id, d] of dyns) if (d.owner) out.push([Math.floor(id / 100), id % 100, Math.round(d.s * 10), Math.round(d.lat * 10), Math.round(d.v * 10), STATE[d.state] || 0, 0]);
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
      const d = d0 || newDyn(fromUid); if (!d0) { Object.assign(d, { s: e[2] / 10, ns: -1, wait5: 0, gap: 99, scanAt: 0, lat: e[3] / 10 }); dyns.set(id, d); }
      d.owner = false; d.uid = String(fromUid); d.remoteAt = now(); d.tgtS = e[2] / 10; d.tgtLat = e[3] / 10; d.v = e[4] / 10;
      d.state = STATE_NAMES[e[5]] || 'run';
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
    const f = route.newCity && ctx.fitBus ? ctx.fitBus(o.x, o.z, o.yaw, route) : null; out.y = f ? f.y : 0; out.slope = f ? f.slope : 0; out.x = o.x; out.z = o.z; out.yaw = o.yaw; out.v = st.v; out.dwell = st.dwell;
    out.atStop = st.flag === 1 && st.v < 0.5 && st.dwell < DWELL; out.doorOpen = doorFraction(st);
    out.secondsOfDoors = out.atStop ? Math.max(0, DWELL - st.dwell) : 0;
    return out;
  }
  /** the bus a walking player standing at (x, z) could board right now (doors open, player at a door), or null */
  function boardable(x, z, maxDist = 34) {   // the whole shelter is within reach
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
      id: r.id, name: r.name, color: r.color, fleet: r.fleet, slots: r.slots, H: r.H, phase: r.phase || 0, T: r.T, ends: r.ends,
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
  // live arrival of any bus being driven at stop j, from where it really is (early, on time or late): driving, turns, stops and red lights
  const etaCache = new Map();
  function eta(routeId, m, j) {
    const r = routes.get(routeId), d = r && dyns.get(dk(r, m)); if (!d) return null;   // not driven live: exactly on the timetable
    const t = now(), key = routeId + ':' + m + ':' + j, c = etaCache.get(key);
    if (c && t - c.at < 1) return c.val;
    const L = r.L, n = r.stops.length, st = stateAt(r, m, t, {}), q = r.stops[j];
    const past = r.holds.find(h => { const a = signed(q.rel - h.rel, L); return a > -0.5 && a < 30; });   // the same stopping point the bus aims for
    const dist = fwd((past ? past.rel : q.rel) - d.s, L), lag = signed(st.s - d.s, L);
    let u = ((r.arr[j] - st.tau) % r.T + r.T) % r.T;
    if (dist < lag && u > r.T / 2) u -= r.T; else if (dist + lag > L && u < r.T / 2) u += r.T;
    let time = t;
    if (!(d.wait5 > 0 && d.ns >= 0 && (d.ns - 1 + n) % n === j)) {
      const v = Math.max(DRIVE.MIN, Math.min(DRIVE.MAX, DRIVE.CRUISE * (1 + lag / 300))), ev = [];
      for (const h of r.holds) { const a = fwd(h.rel - d.s, L); if (a < dist && d.v * d.v / (2 * DRIVE.BRAKE) <= a + 1) ev.push({ a, h }); }
      r.stops.forEach((x, i) => { const a = fwd(x.rel - d.s, L); if (i !== j && a > 0.5 && a < dist) ev.push({ a }); });
      ev.sort((x, y) => x.a - y.a);
      let T = t + Math.max(0, d.wait5), s = 0;
      for (const e of ev) {
        T += (e.a - s) / v; s = e.a;
        if (!e.h) T += DWELL + 2.5;
        else if (!lightOpen(env, e.h, T, v)) { for (let w = 0; w < 480 && !lightOpen(env, e.h, T, 0); w++) T += 0.5; T += 2.5; }
      }
      let slow = 0;                                                        // road ahead that is taken at turning speed
      for (const x of r.turns || []) { const a = fwd(x.rE - d.s, L); if (a < dist) slow += Math.min(dist - a, fwd(x.rX - x.rE, L)); }
      time = T + (dist - s) / v + slow * (1 / DRIVE.TURN - 1 / v) + Math.min(1, dist / 40);
    }
    const val = { time, late: time - (t + u) };
    etaCache.set(key, { at: t, val }); return val;
  }
  /** where bus m of a route is in its lap: { at: stop it stands at (or null), next: the stop it heads for, inSec: seconds until it gets there } */
  function nextStop(routeId, m) {
    const r = routes.get(routeId); if (!r) return null;
    const dy = dyns.get(dk(r, m)), st = stateAt(r, m, now() - (dy ? dy.delay : 0)), tau = st.tau, arr = r.arr, n = r.stops.length;
    let k = 0; while (k < n && arr[k] <= tau + 0.05) k++;               // first stop the bus has not reached yet (k = n: heading back to stop 0)
    const standing = st.flag === 1 && st.v < 0.5;
    if (dy) {                                                           // a live bus: its real next stop and light-aware time
      let ns = dy.owner ? dy.ns : -1;
      if (!(ns >= 0)) { let best = Infinity; r.stops.forEach((q, i) => { const a = fwd(q.rel - dy.s, r.L); if (a > 0.5 && a < best) { best = a; ns = i; } }); }
      const here = dy.wait5 > 0, v = eta(routeId, m, ns), t = now();
      const sec = v ? v.time - t : ((arr[ns] - tau) % r.T + r.T) % r.T;
      return { at: here ? r.stops[(ns - 1 + n) % n] : null, atIndex: here ? (ns - 1 + n) % n : -1, next: r.stops[ns], nextIndex: ns, inSec: Math.max(0, sec), late: v ? v.late : 0 };
    }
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
    start: startPlanning, registry: env.registry, addRoute: finishRoute, update, getBus, stopPosition, routes,
    forEachBox, getBusPose, boardable, nextStop, eta, transitLines, routePath, setRider, setRiderOutside, setDriver, isDriven, localToWorld, HW_U, HL_U, FLOOR_Y: BUS_FLOOR_Y * BUS_SCALE, SCALE: BUS_SCALE, dynOut, dynIn, dynState,
    get ready() { return routes.size > 0; },
    get drawn() { return active.size; },                       // how many buses are being drawn right now (for testing)
    describe() { return [...routes.values()].map(r => ({ id: r.id, name: r.name, colour: r.colorName, fleet: r.fleet, stops: r.stops.length, lapMinutes: r.T / 60, headwayMinutes: r.T / r.fleet / 60, dwellSeconds: DWELL, loopKm: +(r.L * 0.3125 / 1000).toFixed(1), from: r.ends[0], to: r.ends[1] })); },
    // which stop locations have a bus (needs ctx.stopLocations: ['x,-3,6', ...] = axis, road index, block)
    coverage() {
      const all = ctx.stopLocations ? ctx.stopLocations() : [], have = new Set(); for (const r of routes.values()) for (const st of r.stops) have.add(st.axis + ',' + st.gi + ',' + st.c);
      const missing = all.filter(k => !have.has(k));
      return { stopLocations: all.length, served: all.length - missing.length, percent: all.length ? +(100 * (all.length - missing.length) / all.length).toFixed(1) : 0, missing };
    }
  };
}
