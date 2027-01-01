import { onRoad } from './expansion-data.js';
import { paintLamps, setNight as setLampNight, lampPaint, lampObject, LAMP_AREA, LAMP_TILE } from './night-lamps.js';   // first: patches the shaders before anything compiles
// THIS IS LAGOS v0.89-CLEAR-DOORWAYS (v0.88-GARAGE-SHOWROOM) (v0.87-GRAND-GARAGE) (v0.86-ROAD-NETWORK base): 20% T-junctions, dead ends, closed roads -> bush & green fields, random street objects, graph navigation. Avenues only, big modern high-rise towers, streamed + instanced chunks
// Target: < 400 MB on phones. Add ?debug to the URL to log draw calls / GPU memory.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { makeGLECoupe, attachCabin, makeLampRig, GLE_DIMENSIONS } from './vehicles.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { circleVsAabb, circleVsCircle, circleVsObb, obbVsAabb, obbVsObb, obbVsCircle, obbMtv, pushCircleSideways } from './collision.js';   // shape-based collision (see collision.js)
import { createMultiplayer } from './multiplayer.js';   // shared online world (see multiplayer.js)
import { perfFromSpecs, advanceSpeed } from './vehicle-performance.js';
import * as TR from './transit.js';   // journey planner on the real bus timetable
import * as LT from './lagos-time.js';   // real Lagos time: game time IS Lagos time (see lagos-time.js)
import { PIXEL_K, updatePixelK, keepVisible, mipmapped, nearFor } from './render-fixes.js';   // anti-flicker: thin paint / poles stay >= 1.6 px wide, mip-mapped signs, better depth precision
import { createExpansion } from './expansion.js';   // 7x bigger city: new blocks, rivers, bridges, flyovers, trams (see expansion*.js)
import { createDeckRide } from './deck-ride.js';   // buses stay on bridges and flyovers
import { DEALER_SITES, lotsInChunk as expLots, cellsOf as expCells, isBuilt as expBuilt } from './expansion-data.js';
import * as XD from './expansion-data.js';   // new-city addresses + street index (same house-number rules as the old city)
import { buildNewCityLines } from './new-city-buses.js';
import * as EXPD from './expansion-data.js';
import * as UNDER from './underpass.js';
import { createWorldGraph } from './world-graph.js';   // one road graph for the whole map: old grid + feeders + perimeter ring + new city
import { createBusSystem, BUS_INTERIOR, BUS_DOOR_Z, BUS_LEN, BUS_DIMENSIONS } from './buses.js';
import { createTaxiSystem } from './taxi-world.js';   // LagTaxi: 140 white Mercedes taxis (see taxi-world.js, taxi-core.js)
import { createPhone } from './phone.js';   // the on-screen phone: Message and LagTaxi apps
import { sampleAt } from './bus-planner.js';   // BRT buses (see buses.js + bus-planner.js)

let taxiSys = null;   // LagTaxi (created further down, once the roads and buses exist)
const taxiRiding = () => !!taxiSys?.riding();
const IS_MOBILE = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || innerWidth < 768 || /[?&]low/.test(location.search);
const DEBUG = /[?&]debug/.test(location.search);
const NO_AVATAR = /[?&]noavatar/.test(location.search);   // diagnostic: skip the GLB character
const CITY_HALF = 5250, CHUNK_SIZE = 300, WORLD_LIM = 15720;   // WORLD_LIM = edge of the expanded map (3x3 blocks of 10.5 km)
const LOAD_RADIUS = IS_MOBILE ? 480 : 700;   // memory budget
const UNLOAD_RADIUS = LOAD_RADIUS + (IS_MOBILE ? 150 : 300);
const FOG_FAR = LOAD_RADIUS * 0.95;            // fog fully hides the edge of the loaded area (no pop-in)
const TREE_SHADE_DECALS = !IS_MOBILE;          // transparent decals cost fill-rate on phones

const mount = document.querySelector('#game');
const scene = new THREE.Scene();
const SKY = new THREE.Color(0x9fc9d4);
scene.background = SKY;
scene.fog = new THREE.Fog(0x9fc9d4, FOG_FAR * 0.4, FOG_FAR);

const player = new THREE.Group();
scene.add(player);

const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 1.0, LOAD_RADIUS * 1.05);
camera.position.set(0, 5, 9);

const renderer = new THREE.WebGLRenderer({
  antialias: !IS_MOBILE,
  powerPreference: IS_MOBILE ? 'default' : 'high-performance',
  stencil: false
});
const MIN_SCALE = IS_MOBILE ? 0.75 : Math.min(1, 1 / Math.min(devicePixelRatio || 1, 1.5));   // never blurry: computer at least 1 pixel per CSS pixel, 2x phone at least 1.5
let renderScale = IS_MOBILE ? 0.8 : 1.0;   // 0.8 x 2 = 1.6 pixels per CSS pixel on a phone
const MAX_DPR = IS_MOBILE ? Math.min(devicePixelRatio || 1, 2) : Math.min(devicePixelRatio || 1, 1.5);   // phones were drawn at 1 pixel per CSS pixel or less = blocky / dotted lines
renderer.setPixelRatio(MAX_DPR * renderScale);
renderer.setSize(innerWidth, innerHeight);
renderer.localClippingEnabled = true;   // the car body is clipped open around the cabin so the interior shows in driver view
renderer.shadowMap.enabled = false;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
mount.appendChild(renderer.domElement);
updatePixelK(camera, renderer);

let contextLost = false;
renderer.domElement.addEventListener('webglcontextlost', e => { e.preventDefault(); contextLost = true; });
renderer.domElement.addEventListener('webglcontextrestored', () => location.reload());   // freed pictures cannot be re-sent: reload
renderer.domElement.addEventListener('webglcontextrestored', () => { contextLost = false; }); // three re-uploads resources itself

scene.add(new THREE.HemisphereLight(0xe7fff0, 0x71856d, 2));
const sun = new THREE.DirectionalLight(0xfff2d5, 2.5);
sun.position.set(-35, 55, 25);
scene.add(sun);
const TREE_SUN = sun.position;

// ============================================================================
// SHARED GEOMETRY + MATERIALS (Lambert on mobile: much cheaper fragment shader)
// ============================================================================
const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
const UNIT_PLANE_XZ = new THREE.PlaneGeometry(1, 1); UNIT_PLANE_XZ.rotateX(-Math.PI / 2); // flat, faces up
const UNIT_PLANE_XY = new THREE.PlaneGeometry(1, 1);                                    // upright, faces +Z

function newMat(o) {
  if (!IS_MOBILE) return new THREE.MeshStandardMaterial(o);
  const { roughness, metalness, ...rest } = o;
  return new THREE.MeshLambertMaterial(rest);
}
const matCache = new Map();
function mat(color, roughness = 0.85, metalness = 0) {
  const k = color + '_' + roughness + '_' + metalness;
  let m = matCache.get(k);
  if (!m) matCache.set(k, m = newMat({ color, roughness, metalness }));
  return m;
}
const basicCache = new Map();
function basicMat(color, pf = 0) {
  const k = color + '_' + pf;
  let m = basicCache.get(k);
  if (!m) basicCache.set(k, m = new THREE.MeshBasicMaterial({ color, polygonOffset: !!pf, polygonOffsetFactor: pf, polygonOffsetUnits: pf }));
  return m;
}

const instMat = mat(0xffffff, 0.86);       // white base; every instance carries its own colour
const cityGroundMat = newMat({ color: 0x789b70, roughness: 0.85 });
cityGroundMat.polygonOffset = true; cityGroundMat.polygonOffsetFactor = 2; cityGroundMat.polygonOffsetUnits = 2;
const asphaltMat = newMat({ color: 0x303735, roughness: 0.85 });
asphaltMat.polygonOffset = true; asphaltMat.polygonOffsetFactor = -1; asphaltMat.polygonOffsetUnits = -1;
const pavementMat = mat(0xa8452f, 0.92), kerbEdgeMat = mat(0xd8d2c4);   // red brick walkway + pale kerb
const paintWhite = basicMat(0xf4f2df, -2), paintYellow = basicMat(0xf1c84b, -2);
paintWhite.polygonOffsetFactor = paintWhite.polygonOffsetUnits = -4;      // paint always wins against asphalt (-1) ...
paintYellow.polygonOffsetFactor = paintYellow.polygonOffsetUnits = -6;    // ... and yellow wins against white where the two ever overlap
keepVisible(paintWhite, { key: 'white' }); keepVisible(paintYellow, { key: 'yellow' });   // never thinner than ~1.6 screen pixels: no more blinking lines
const lagoonMat = mat(0x3f8f9a, 0.35, 0.12), sandMat = mat(0xc7ad83);

const C = { glass: 0x5e9295, sportGreen: 0x287b43, sportBlue: 0x276a9a, sportRed: 0xb74b3b, market: 0xd5b46e, line: 0xe8e8dc, plaza: 0xbfc9bd, hall: 0xe1dfd2 };
const WALLS = [0xd9d1bd, 0xe2dfd1, 0xc8d3c9, 0xd6c3a8, 0xbfc9c4, 0xe8e2d2, 0xc7b8a5, 0xd7d9cf];
const ROOFS = [0x9a5544, 0x9c674b, 0x6d7770, 0x8b4e3f, 0xb5a18a];

function staticBox(w, h, d, m, x, y, z) {
  const o = new THREE.Mesh(UNIT_BOX, m);
  o.scale.set(w, h, d); o.position.set(x, y + h / 2, z);
  o.matrixAutoUpdate = false; o.updateMatrix(); scene.add(o);
}
staticBox(10500, 0.35, 10500, cityGroundMat, 0, -0.55, 0);   // top at -0.20: roads sit well above it
staticBox(690, 0.5, 230, lagoonMat, 610, -0.52, 930);   // top now sits just above the ground (was a 0.22 slab)
staticBox(720, 0.12, 34, sandMat, 590, -0.12, 805);

// ============================================================================
// INSTANCING HELPER
// ============================================================================
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _c = new THREE.Color();
const AXIS_Y = new THREE.Vector3(0, 1, 0);
function batch(recs, geo, material, group, colored = false, order = 0) {
  const n = recs.length;
  if (!n) return null;
  const mesh = new THREE.InstancedMesh(geo, material, n);
  for (let i = 0; i < n; i++) {
    const r = recs[i];
    _p.set(r.x, r.y, r.z); _q.setFromAxisAngle(AXIS_Y, r.ry || 0); _s.set(r.sx, r.sy, r.sz);
    mesh.setMatrixAt(i, _m.compose(_p, _q, _s));
    if (colored) { if (r.tr !== undefined) _c.setRGB(r.tr, r.tg, r.tb); else _c.setHex(r.color); mesh.setColorAt(i, _c); }
  }
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  if (mesh.computeBoundingSphere) mesh.computeBoundingSphere(); else mesh.frustumCulled = false; // old three: bounds ignore instances
  mesh.renderOrder = order;
  group.add(mesh);
  return mesh;
}

// ============================================================================
// STREET NAMES + REGISTRIES
// ============================================================================
const verticalStreetNames = [
  'Badagry Expressway', 'Murtala Muhammed Way', 'Agege Motor Road', 'Ikorodu Road', 'Herbert Macaulay Way',
  'Yaba Road', 'Oshodi-Apapa Expressway', 'Western Avenue', 'Funsho Williams Avenue', 'Eko Bridge Approach',
  'Marina Street', 'Broad Street', 'Nnamdi Azikiwe Street', 'Idumagbo Avenue', 'Balogun Street',
  'Isaac Uwadiale Road', 'Igbosere Road', 'Bourdillon Road', 'Alexander Road', 'Awolowo Road',
  'Adeola Odeku Street', 'Ahmadu Bello Way', 'Ozumba Mbadiwe Avenue', 'Akin Adesola Street', 'Ligali Ayorinde Street',
  'Ajose Adeogun Street', 'Sanusi Fafunwa Street', 'Bishop Oluwole Street', 'Admiralty Way', 'Fola Osibo Road', 'Lekki-Epe Expressway'
];
const horizontalStreetNames = [
  'Ojo-Igbede Road', 'Festac Link Road', 'Amuwo Odofin Road', 'Mile 2 Road', 'Apapa-Oshodi Expressway',
  'Ijora Causeway', 'Eko Bridge Road', 'Carter Bridge Road', 'Tinubu Street', 'Martins Street',
  'Lagos Island Road', 'Campbell Street', 'Kofo Abayomi Street', 'Onikan Road', 'King George V Road',
  'Oniru Estate Road', 'Thompson Avenue', 'Gerrard Road', 'Ikoyi Crescent', 'Queens Drive',
  'Admiralty Road', 'Freedom Way', 'Jakande Roundabout Road', 'Chevron Drive', 'Orchid Road',
  'Allen Avenue', 'Opebi Road', 'Obafemi Awolowo Way', 'Adeniyi Jones Avenue', 'Mobolaji Bank Anthony Way', 'Ikeja Along Road'
];
const extraStreetNames = [
  'Adetokunbo Ademola Street', 'Ahmed Onibudo Street', 'Idowu Taylor Street', 'Idejo Street',
  'Saka Tinubu Street', 'Tiamiyu Savage Street', 'Karimu Kotun Street', 'Bishop Aboyade Cole Street',
  'Adeyemo Alakija Street', 'Akin Ogunlewe Street', 'Water Corporation Road', 'Eleke Crescent',
  'Oko Awo Street', 'Kasumu Ekemode Street', 'Idowu Martins Street', 'Muri Okunola Street',
  'Wilmot Point Road', 'Adeola Hopewell Street', 'Walter Carrington Crescent', 'Babatunde Anjous Avenue',
  'Glover Road', 'Kingsway Road', 'Raymond Njoku Street', 'Probyn Road',
  'Macgregor Road', 'Cooper Road', 'Lugard Avenue', 'Turnbull Road',
  'Osborne Road', 'Temple Road', 'Mekunwen Road', 'Odunlami Street',
  'Breadfruit Street', 'Bamgbose Street', 'Tokunboh Street', 'Hospital Road',
  'Okesuna Street', 'Ereko Street', 'Issa Williams Street', 'Catholic Mission Street',
  'Campos Street', 'Docemo Street', 'Apongbon Street', 'Kakawa Street',
  'Lewis Street', 'Simpson Street', 'Idumota Road', 'Adeniran Ogunsanya Street',
  'Bode Thomas Street', 'Ogunlana Drive', 'Randle Avenue', 'Akerele Street',
  'Shitta Street', 'Ijesha Road', 'Eric Moore Road', 'Lagos-Abeokuta Expressway',
  'Oba Akran Avenue', 'Toyin Street', 'Joel Ogunnaike Street', 'Kodesho Street',
  'Isaac John Street', 'Medical Road', 'Oduduwa Way', 'Ladipo Kasumu Street',
  'Lateef Jakande Road', 'Ajao Road', 'Ogba Road', 'Agidingbi Road',
  'Oba Akinjobi Way', 'Commercial Avenue', 'Tejuosho Street', 'Montgomery Road',
  'Akoka Road', 'Ojuelegba Road', 'Iwaya Road', 'Jibowu Street',
  'Alagomeji Street', 'Thorburn Avenue', 'Ado Road', 'Abraham Adesanya Road',
  'Badore Road', 'Mende Road', 'Gbagada Expressway', 'Creek Road',
  'Burma Road', 'Warehouse Road', 'Wharf Road', 'Liverpool Road',
  'Commercial Road', 'Marine Road', 'Point Road', 'Tincan Island Road',
  'Itire Road', 'Lawanson Road', 'Akinhanmi Street', 'Babs Animashaun Road',
  'Old Ojo Road', 'Ojo Road', 'Mile 12 Road', 'Sagamu Road',
  'Ijede Road', 'Oba Sekumade Road', 'Idimu Road', 'Ago Palace Way',
  'Oshodi Road', 'Mushin Road', 'Fatai Atere Way', 'Old Abeokuta Road',
  'Ikosi Road', 'Ogudu Road', 'Ojota Road', 'Alapere Road',
  'Oworonshoki Road', 'Anthony Village Road', 'Ilupeju Bypass', 'Town Planning Way',
  'Magodo Road', 'Ojodu Road', 'Ikotun-Egbe Road', 'Idimu-Ejigbo Road',
  'Command Road', 'Akowonjo Road', 'Iyana-Ipaja Road', 'Dopemu Road',
  'Orile Road', 'Costain Road', 'Ikota Road', 'Ogombo Road',
  'Okokomaiko Road', 'Ago Okota Road', 'Bariga Road', 'Shomolu Road',
  'Palmgrove Road', 'Ifako-Ijaiye Road', 'Mangoro Road', 'Secretariat Road',
  'Alausa Road', 'Oregun Road', 'Kudirat Abiola Way', 'Mobolaji Johnson Avenue',
  'Isheri Road', 'Oke-Afa Road', 'Ilasamaja Road', 'Mafoluku Road',
  'Ajah Road', 'Ibeju-Lekki Road', 'Badagry Creek Road', 'Agbara Road',
  'Egbe Road', 'Ejigbo Road', 'Aboru Road', 'Abule-Egba Road',
  'Idi-Oro Road', 'Ikeja Airport Road', 'Sapara Williams Street', 'Ayodele Fanoiki Road',
  'Aromire Avenue', 'Ebute-Ero Street', 'Iddo Road', 'Oyingbo Road',
  'Egerton Road', 'Eti-Osa Road', 'Ikate Road', 'Elegushi Road',
  'Ologolo Road', 'Falomo Road'
];
// Every road has TWO names: a road is never named for more than 7 km. Roads run 10.5 km, so the first 33 blocks (6.93 km) carry one
// name and the rest of the road (3.57 km) another. Slot = (index + 24) * 2 + part, 98 slots per direction, all real Lagos street names.
const STREET_SPLIT_BLOCKS = 33;      // 33 * 210 m = 6.93 km, the longest stretch that keeps one name
const streetNameTable = { x: [], z: [] };
{
  let pi = 0;
  for (const [axis, base] of [['x', verticalStreetNames], ['z', horizontalStreetNames]]) {
    for (let slot = 0; slot < 98; slot++) {
      const idx = (slot >> 1) - 24, part = slot & 1;
      streetNameTable[axis][slot] = (part === 0 && idx >= -15 && idx <= 15) ? base[idx + 15] : extraStreetNames[pi++ % extraStreetNames.length];
    }
  }
}
function streetName(axis, index, part = 0) {
  const t = streetNameTable[axis][(index + 24) * 2 + part];
  return t || `${axis === 'x' ? 'Lagos North-South' : 'Lagos East-West'} Street ${String(index + 75).padStart(3, '0')}`;
}

const buildingColliders = [];   // detailed district buildings only (~150)
const amenityColliders = [];
const cityMapBuildings = [];
const cityMapSpecs = [];   // full design of every detailed building (the map draws their real tiers + entrances)
const cityMapFacilities = [];
const recordCityFacility = (type, x, z, w, d, label) => cityMapFacilities.push({ type, x, z, w, d, label: label || type.toUpperCase() });

const chunkBlueprints = new Map();   // only holds small data: detailed buildings, facilities, signs
const loadedChunks = new Map();
const chunkKey = (cx, cz) => cx + ',' + cz;
function getBlueprint(cx, cz) {
  const k = chunkKey(cx, cz);
  let bp = chunkBlueprints.get(k);
  if (!bp) chunkBlueprints.set(k, bp = { buildings: [], signs: [], facilities: [] });
  return bp;
}
const blueprintAtWorld = (x, z) => getBlueprint(Math.floor(x / CHUNK_SIZE), Math.floor(z / CHUNK_SIZE));

// ============================================================================
// PROCEDURAL PALMS (geometry built once, shared by every chunk)
// ============================================================================
const treeRand = (() => { let s = 20260512; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; })();
const treeHash = (x, z, k = 0) => { const v = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453; return v - Math.floor(v); };
const tcol = hex => new THREE.Color(hex);
function TreePart() { return { pos: [], nor: [], col: [], idx: [] }; }
function treeVert(part, px, py, pz, nx, ny, nz, c) {
  const l = Math.hypot(nx, ny, nz) || 1;
  part.pos.push(px, py, pz); part.nor.push(nx / l, ny / l, nz / l); part.col.push(c.r, c.g, c.b);
  return part.pos.length / 3 - 1;
}
function treeTube(part, pts, radii, sides, colorAt) {
  const base = part.pos.length / 3;
  const T = new THREE.Vector3(), S = new THREE.Vector3(), U = new THREE.Vector3(), c = new THREE.Color();
  const up = new THREE.Vector3(0, 1, 0), side = new THREE.Vector3(1, 0, 0);
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    T.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    S.crossVectors(T, Math.abs(T.y) > 0.95 ? side : up).normalize();
    U.crossVectors(S, T).normalize();
    colorAt(i / (pts.length - 1), i, c);
    for (let k = 0; k <= sides; k++) {
      const an = (k / sides) * Math.PI * 2, ca = Math.cos(an), sa = Math.sin(an);
      const dx = ca * S.x + sa * U.x, dy = ca * S.y + sa * U.y, dz = ca * S.z + sa * U.z;
      treeVert(part, pts[i][0] + dx * radii[i], pts[i][1] + dy * radii[i], pts[i][2] + dz * radii[i], dx, dy, dz, c);
    }
  }
  for (let i = 0; i < pts.length - 1; i++) for (let k = 0; k < sides; k++) {
    const a = base + i * (sides + 1) + k, b = a + 1, c2 = a + sides + 1, d = c2 + 1;
    part.idx.push(a, c2, b, b, c2, d);
  }
}
function treeGeo(part) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(part.pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(part.nor, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(part.col, 3));
  g.setIndex(part.idx);
  return g;
}
function buildPalm(v) {
  const part = TreePart(), H = v === 0 ? 14.5 : 17, lean = v === 0 ? 1.6 : -2.1, N = 9, pts = [], rad = [];
  const b0 = tcol(0x8b7b66), b1 = tcol(0x5f5342);
  for (let i = 0; i <= N; i++) {
    const t = i / N;
    pts.push([lean * t * t, H * t, Math.sin(t * Math.PI) * 0.35 * (v ? 1 : -1)]);
    rad.push(0.36 + 0.34 * Math.pow(1 - t, 2.2) + (i === 0 ? 0.1 : 0));
  }
  treeTube(part, pts, rad, 5, (t, i, c) => c.copy(b0).lerp(b1, t * 0.5).multiplyScalar(i % 2 ? 0.86 : 1.04));
  const top = pts[N], leafDark = tcol(0x2a6a2c), leafLight = tcol(0x86bb4c), c = new THREE.Color(), FR = 10, NS = 7;
  for (let f = 0; f < FR; f++) {
    const a = (f / FR) * Math.PI * 2 + treeRand() * 0.3, L = 5.6 + treeRand() * 1.6, pitch0 = 0.95 - (f % 4) * 0.45;
    const dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx, sp = [[top[0], top[1] + 0.2, top[2]]];
    let px = top[0], py = top[1] + 0.2, pz = top[2];
    for (let j = 1; j <= NS; j++) {
      const t = j / NS, pitch = pitch0 - t * 2.5, dl = L / NS;
      px += dx * Math.cos(pitch) * dl; pz += dz * Math.cos(pitch) * dl; py += Math.sin(pitch) * dl;
      sp.push([px, py, pz]);
    }
    for (let j = 1; j < NS; j++) {
      const t = j / NS, ll = (0.55 + 1.7 * Math.sin(Math.PI * Math.min(1, t * 1.05 + 0.05))) * (L / 6), p0 = sp[j], p1 = sp[j + 1];
      for (const sd of [-1, 1]) {
        const mx = (p0[0] + p1[0]) / 2, my = (p0[1] + p1[1]) / 2, mz = (p0[2] + p1[2]) / 2;
        c.copy(leafDark).lerp(leafLight, 0.25 + 0.55 * t);
        const i0 = treeVert(part, p0[0], p0[1], p0[2], 0, 1, 0, c);
        const i1 = treeVert(part, p1[0], p1[1], p1[2], 0, 1, 0, c);
        c.lerp(leafLight, 0.35);
        const i2 = treeVert(part, mx + sx * sd * ll * 0.9 + dx * ll * 0.25, my - ll * 0.55, mz + sz * sd * ll * 0.9 + dz * ll * 0.25, sx * sd * 0.35, 1, sz * sd * 0.35, c);
        part.idx.push(i0, i1, i2);
      }
    }
  }
  return { geo: treeGeo(part), shade: 3.8, crownY: H, base: 1.6 };
}
const FAR_PALM_H = 15.7;
function buildFarPalm() {
  const part = TreePart(), H = FAR_PALM_H, tr = tcol(0x7a6c58), dk = tcol(0x2a6a2c), lt = tcol(0x7cb34a), c = new THREE.Color();
  treeTube(part, [[0, 0, 0], [0, H * 0.5, 0], [0, H, 0]], [0.62, 0.45, 0.34], 4, (t, i, cc) => cc.copy(tr));
  for (let f = 0; f < 6; f++) {
    const a = (f / 6) * Math.PI * 2 + (f % 2) * 0.2, dx = Math.cos(a), dz = Math.sin(a), sx = -dz, sz = dx, L = 6.2, w = 1.5, u = f % 2 ? 0.9 : 0.5;
    const y0 = H + 0.2, x1 = dx * L * 0.55, z1 = dz * L * 0.55, y1 = y0 + L * 0.35 * u + 0.6, x2 = dx * L, z2 = dz * L, y2 = y0 - L * 0.25;
    const i0 = treeVert(part, 0, y0, 0, 0, 1, 0, c.copy(dk));
    const i1 = treeVert(part, x1 + sx * w, y1, z1 + sz * w, 0, 1, 0, c.copy(dk).lerp(lt, 0.5));
    const i2 = treeVert(part, x1 - sx * w, y1, z1 - sz * w, 0, 1, 0, c);
    const i3 = treeVert(part, x2, y2, z2, 0, 1, 0, c.copy(lt));
    part.idx.push(i0, i1, i2, i1, i3, i2);
  }
  return treeGeo(part);
}
const TREE_TYPES = [buildPalm(0), buildPalm(1)];
const TREE_FAR_GEO = buildFarPalm();
const TREE_FAR_STRETCH = [14.5 / FAR_PALM_H, 17 / FAR_PALM_H];
const treeMat = newMat({ vertexColors: true, roughness: 0.92, metalness: 0, side: THREE.DoubleSide });

function radialCanvasTex(stops) {
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d'), gr = g.createRadialGradient(32, 32, stops.r0, 32, 32, 31);
  for (const [o, col] of stops.s) gr.addColorStop(o, col);
  g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const t = new THREE.CanvasTexture(cv); t.generateMipmaps = false; t.minFilter = THREE.LinearFilter;
  return t;
}
const shadeMat = new THREE.MeshBasicMaterial({
  map: radialCanvasTex({ r0: 3, s: [[0, 'rgba(8,16,10,.3)'], [0.55, 'rgba(8,16,10,.24)'], [1, 'rgba(8,16,10,0)']] }),
  transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2
});

// ============================================================================
// STREETLIGHT + SIGN SHARED ASSETS
// ============================================================================
const BUS_SHELTER_HEIGHT = 18.33;
const STREETLIGHT_HEIGHT = BUS_SHELTER_HEIGHT * 1.5 * 1.5;
const poleMat = mat(0x59645e, 0.55);
const lampGlow = newMat({ color: 0xf6f9ff, emissive: 0xdde8ff, emissiveIntensity: 0.15, roughness: 0.3 });
// Lightweight bus shelter parts: shared assets, instanced per streamed chunk.
// Keep the established 18.33-unit shelter height; do not compress it to the roof height
// used by the earlier compact placeholder version.
const shelterRoofMat = mat(0x1c5fd1, 0.4, 0.15), shelterBenchMat = mat(0x39434f, 0.6, 0.2), shelterFrameMat = mat(0xb9c2ca, 0.28, 0.82);
const shelterGlassMat = newMat({ color: 0x9fd2ea, roughness: 0.08, metalness: 0.1, transparent: true, opacity: IS_MOBILE ? 0.42 : 0.3, depthWrite: false });   // see-through glass walls
const shelterRoofHeight = BUS_SHELTER_HEIGHT;
const SEAT_THICK = 0.22, SEAT_TOP = BUS_SHELTER_HEIGHT * 0.20, SEAT_Y = SEAT_TOP - SEAT_THICK / 2;   // seat surface sits at 0.20 of the shelter height
const shelterWallHeight = BUS_SHELTER_HEIGHT - 0.8;   // (kept for reference)
const GLASS_Y = 0.5 + (BUS_SHELTER_HEIGHT - 0.95) / 2, GLASS_H = BUS_SHELTER_HEIGHT - 0.95;   // glass runs from just above the ground up to the roof
const POST_H = BUS_SHELTER_HEIGHT - 0.45;                                                      // steel posts end under the roof slab
const BACK_POSTS = [-10.5, -3.5, 3.5, 10.5], FRONT_POSTS = [-10.5, 10.5]; // keep the entrance clear: remove its two centre bars
const BUS_MARK_W = 4, BUS_MARK_L = 9;   // legend: 4 across the lane (half of the original 8), stretched 9 along it like real road lettering
const busLaneCanvas = document.createElement('canvas');
busLaneCanvas.width = 256; busLaneCanvas.height = 128;   // 128 KB, no mipmaps
const busLaneCtx = busLaneCanvas.getContext('2d');
busLaneCtx.clearRect(0, 0, 256, 128);
busLaneCtx.textAlign = 'center'; busLaneCtx.textBaseline = 'middle';
busLaneCtx.font = '900 100px "Arial Black", Arial, sans-serif';
{ const w = busLaneCtx.measureText('BUS').width; if (w > 0) busLaneCtx.font = '900 ' + Math.floor(100 * 226 / w) + 'px "Arial Black", Arial, sans-serif'; }   // letters fill the sign
busLaneCtx.fillStyle = busLaneCtx.strokeStyle = '#f4f2df';                       // exactly the lane-line paint colour, nothing else
busLaneCtx.lineJoin = 'round'; busLaneCtx.lineWidth = 7;                          // a little extra weight so the strokes read as thick as road paint
busLaneCtx.strokeText('BUS', 128, 66); busLaneCtx.fillText('BUS', 128, 66);
const busLaneTexture = new THREE.CanvasTexture(busLaneCanvas);
mipmapped(busLaneTexture, 8);   // keeps the road lettering steady instead of shimmering
if ('colorSpace' in busLaneTexture) busLaneTexture.colorSpace = THREE.SRGBColorSpace;
// Same kind of material as the lane lines (flat white, same polygon offset); alphaTest instead of blending = it behaves like painted road.
const busLaneMarkMat = new THREE.MeshBasicMaterial({ map: busLaneTexture, alphaTest: 0.35, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
keepVisible(poleMat, { extX: 0.6, extZ: 0.6, key: 'pole' });
const poleGeo = new THREE.CylinderGeometry(0.3, 0.52, STREETLIGHT_HEIGHT * 1.2, 7); poleGeo.translate(0, STREETLIGHT_HEIGHT * 0.6, 0);   // 20% taller, for the top arm
const armGeo = new THREE.CylinderGeometry(0.16, 0.22, 1, 6); armGeo.rotateZ(-Math.PI / 2); armGeo.translate(0.5, STREETLIGHT_HEIGHT - 0.7, 0);
const headGeo = new THREE.BoxGeometry(2.6, 0.42, 1.0); headGeo.translate(0, STREETLIGHT_HEIGHT - 0.5, 0);
const lampPoleMat = mat(0xaeb4ba, 0.45);
keepVisible(lampPoleMat, { extX: 0.6, extZ: 0.6, key: 'pole' });
// one curved arm: it rises out of the pole and levels off over the road (length 1, stretched to the reach of each lamp)
const topArmGeo = new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(0, -2.8, 0), new THREE.Vector3(0.12, 0, 0), new THREE.Vector3(1, 0, 0)), 8, 0.22, 6).translate(0, STREETLIGHT_HEIGHT * 1.2 - 0.7, 0);                       // second, longer arm over the lanes
const topHeadGeo = new THREE.SphereGeometry(0.5, 10, 6).scale(5.4, 1.1, 2.4).rotateZ(0.12).translate(0, STREETLIGHT_HEIGHT * 1.2 - 0.5, 0);
// junction lamps: 50 % taller than a normal road lamp, with a head twice as big
const juncHeadGeo = new THREE.SphereGeometry(0.5, 10, 6).scale(10.8, 2.2, 4.8).rotateZ(0.12);
const JUNC_H = STREETLIGHT_HEIGHT * 1.2 * 1.5;
const slPoolMat = new THREE.MeshBasicMaterial({
  map: radialCanvasTex({ r0: 0, s: [[0, 'rgba(255,255,255,1)'], [0.25, 'rgba(255,255,255,.55)'], [1, 'rgba(255,255,255,0)']] }),
  color: 0xffc46e, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4
});
slPoolMat.visible = false;
const slRealLights = [];
{
  const physical = parseInt(THREE.REVISION, 10) >= 155;
  for (let i = 0; i < 0; i++) {   // no lights that follow the player: only the fixed lamp and door pools
    const L = new THREE.PointLight(0xe6eeff, 0, 170, physical ? 1 : 1.5);
    L.userData.peak = physical ? 120 : 2.2;
    scene.add(L); slRealLights.push(L);
  }
}

// ---- Round blue BUS STOP sign: a thin blue disc on a metal bar, one beside every shelter, lettering on BOTH faces ----
const BUS_SIGN_R = 2.8 * 0.7, BUS_SIGN_THICK = 0.4, BUS_SIGN_POLE_R = 0.14; // diameter reduced to 70%
const busSignPoleGeo = new THREE.CylinderGeometry(BUS_SIGN_POLE_R, BUS_SIGN_POLE_R, 1, 8); busSignPoleGeo.translate(0, 0.5, 0);   // unit-height bar, scaled per sign
const busSignDiscGeo = new THREE.CylinderGeometry(BUS_SIGN_R, BUS_SIGN_R, BUS_SIGN_THICK, 28); busSignDiscGeo.rotateX(Math.PI / 2);   // axis along +z
const busSignDiscMat = mat(0x0b4fc4, 0.45, 0.1);
const busSignPoleMat = shelterFrameMat.clone(); keepVisible(busSignPoleMat, { extX: BUS_SIGN_POLE_R * 2, extZ: BUS_SIGN_POLE_R * 2, key: 'busbar' });   // the thin bar under every round bus-stop sign
const busSignCanvas = document.createElement('canvas');
busSignCanvas.width = 256; busSignCanvas.height = 256;
{
  const c = busSignCanvas.getContext('2d');
  c.clearRect(0, 0, 256, 256);
  c.strokeStyle = c.fillStyle = '#ffffff';
  c.lineWidth = 9; c.beginPath(); c.arc(128, 128, 116, 0, Math.PI * 2); c.stroke();     // white ring just inside the rim
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = '900 92px "Arial Black", Arial, sans-serif'; c.fillText('BUS', 128, 94);
  c.font = '900 66px "Arial Black", Arial, sans-serif'; c.fillText('STOP', 128, 168);
}
const busSignTexture = new THREE.CanvasTexture(busSignCanvas);
if ('colorSpace' in busSignTexture) busSignTexture.colorSpace = THREE.SRGBColorSpace;
mipmapped(busSignTexture);
const busSignFaceMat = new THREE.MeshBasicMaterial({ map: busSignTexture, alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
const BUS_SIGN_Y = BUS_SHELTER_HEIGHT - BUS_SIGN_R;   // disc centre; the disc top is level with the shelter height

const STREET_SIGN_POLE_HEIGHT = BUS_SHELTER_HEIGHT * 0.25;
const STREET_SIGN_SCALE = 0.4;
const streetSignPoleGeo = new THREE.CylinderGeometry(0.11, 0.15, STREET_SIGN_POLE_HEIGHT, 7);
const streetSignPoleMat = mat(0x2b3640);
const DISTRICT_POLE_HEIGHT = BUS_SHELTER_HEIGHT * 1.5, DISTRICT_POLE_OFFSET = 27.6, DISTRICT_BOARD_H = 6;
const districtPoleGeo = new THREE.CylinderGeometry(0.5, 0.7, DISTRICT_POLE_HEIGHT, 8);
const districtPoleMat = mat(0x2b3640);

// the page's own copy of a fixed picture is emptied once the graphics card has it (same size and quality on screen)
function freeAfterUpload(t) { t.onUpdate = () => { t.onUpdate = null; t.image.width = t.image.height = 1; }; return t; }

function makeCompactSignTexture(text, bgHex, subtext = '') {
  const cw = 256, ch = 64, cv = document.createElement('canvas');
  cv.width = cw; cv.height = ch;
  const c = cv.getContext('2d');
  c.fillStyle = '#' + bgHex.toString(16).padStart(6, '0'); c.fillRect(0, 0, cw, ch);
  c.strokeStyle = '#ffffff'; c.lineWidth = 3; c.strokeRect(4, 4, cw - 8, ch - 8);
  c.fillStyle = '#ffffff'; c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = subtext ? 'bold 20px Arial, sans-serif' : 'bold 24px Arial, sans-serif';
  c.fillText(text.toUpperCase(), cw / 2, subtext ? ch * 0.38 : ch * 0.52, cw - 20);
  if (subtext) { c.fillStyle = '#8fdcff'; c.font = 'bold 13px Arial, sans-serif'; c.fillText(subtext.toUpperCase(), cw / 2, ch * 0.75, cw - 20); }
  const tex = new THREE.CanvasTexture(cv);
  if ('colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
  return mipmapped(freeAfterUpload(tex));   // mip-mapped: lettering no longer sparkles at a distance
}

// ============================================================================
// PLOT / ROAD HELPERS
// ============================================================================
// Only the 48-wide avenues remain (every 210 units). All the old 70-unit local streets are gone, so every block is
// one big 210 x 210 plot (138 x 138 usable once the avenue + walkway setback is taken off) for a single large tower.
const MAJOR_LANE_WIDTH = 12;
const ROAD_EDGE_CLEARANCE = MAJOR_LANE_WIDTH, BLOCK_SETBACK = MAJOR_LANE_WIDTH;
const ROAD_SPACING = 210, AVE_HALF = 24, BLOCK_N = 25;      // blocks run from -25 to +24 in x and z
const blockIndex = (bi, bj) => (bi + BLOCK_N) * (BLOCK_N * 2) + (bj + BLOCK_N);
const TRAM_STRIP = 16;   // v57: half-width of the tram strip in the middle of a tram avenue (x or z = +-1680): rails + shelters sit there, the two lane pairs lie either side
const stripG = g => Math.abs(Math.abs(g) - 1680) < 1 ? TRAM_STRIP : 0;
const aveHalfG = g => AVE_HALF + stripG(g);   // half-width of the avenue whose centre line is at coordinate g
const roadHalfWidthAt = () => AVE_HALF;
function blockSpan(v) {
  const a = Math.floor(v / ROAD_SPACING) * ROAD_SPACING, b = a + ROAD_SPACING;
  return [a + aveHalfG(a) + BLOCK_SETBACK, b - aveHalfG(b) - BLOCK_SETBACK];
}
function clearBuildingPlot(x, z, w, d, extra = 0) {
  const halfW = w / 2 + extra, halfD = d / 2 + extra;
  // The footprint edge must stay one full lane width (12) beyond the avenue edge (centreline +/- 24).
  for (let k = Math.floor((x - halfW) / ROAD_SPACING) - 1, e = Math.ceil((x + halfW) / ROAD_SPACING) + 1; k <= e; k++)
    if (Math.abs(x - k * ROAD_SPACING) < halfW + aveHalfG(k * ROAD_SPACING) + ROAD_EDGE_CLEARANCE) return false;
  for (let k = Math.floor((z - halfD) / ROAD_SPACING) - 1, e = Math.ceil((z + halfD) / ROAD_SPACING) + 1; k <= e; k++)
    if (Math.abs(z - k * ROAD_SPACING) < halfD + aveHalfG(k * ROAD_SPACING) + ROAD_EDGE_CLEARANCE) return false;
  if ((x - halfW) < 130 && (x + halfW) > -130 && Math.abs(z + 22) < halfD + 8.75) return false;
  return true;
}
const overlaps = (list, x, z, w, d) => list.some(c => x + w / 2 + 2 > c.minX && x - w / 2 - 2 < c.maxX && z + d / 2 + 2 > c.minZ && z - d / 2 - 2 < c.maxZ);

const claimedBlocks = new Set();
const sportsLayout = new Map();
function claimOpenBlock(x, z, minW, minD) {
  const bx0 = Math.floor(x / ROAD_SPACING), bz0 = Math.floor(z / ROAD_SPACING), cands = [];
  for (let i = -3; i <= 3; i++) for (let j = -3; j <= 3; j++) {
    const bx = bx0 + i, bz = bz0 + j, key = bx + ',' + bz;
    if (claimedBlocks.has(key)) continue;
    const [x0, x1] = blockSpan(bx * ROAD_SPACING + ROAD_SPACING / 2), [z0, z1] = blockSpan(bz * ROAD_SPACING + ROAD_SPACING / 2);
    if (x1 - x0 < minW || z1 - z0 < minD) continue;
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    cands.push({ key, cx, cz, x0, x1, z0, z1, w: x1 - x0, d: z1 - z0, dist: Math.hypot(cx - x, cz - z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  const c = cands[0];
  if (!c) return null;
  claimedBlocks.add(c.key);
  return c;
}
function registerSign(text, x, z, width = 22, color = 0x176b43, y = 7, type = 'board', axis = 'z', extra = {}) {
  blueprintAtWorld(x, z).signs.push({ text, x, z, width, color, y, type, axis, ...extra });
}

// ----------------------------------------------------------------------------
// MODERN HIGH-RISE FACADES
// Every building is a podium (glazed lobby) + 1-3 stacked tiers, each wrapped in a procedural facade texture whose UVs are
// set so windows line up with whole floors and whole bays. Glass towers and solid-material towers (concrete, brick, stone,
// terracotta, bronze panels...) are picked at random from FACADE_PRESETS.
// ----------------------------------------------------------------------------
const FLOOR_H = 9, BAY_W = 4.5, PODIUM_H = 14, TEX_CELLS = 4;
const TEX_PX = IS_MOBILE ? 256 : 512;
const FACADE_PRESETS = [
  { style: 'curtain', wall: 0x1f2a30, glass: 0x4f86a8, glassy: true },   // 0  blue curtain wall
  { style: 'curtain', wall: 0xc9d0d4, glass: 0x3c8c8c, glassy: true },   // 1  teal, silver frame
  { style: 'curtain', wall: 0x2a3036, glass: 0x34444f, glassy: true },   // 2  graphite mirror glass
  { style: 'curtain', wall: 0x20302b, glass: 0x4f9a86, glassy: true },   // 3  green glass
  { style: 'curtain', wall: 0x3b2f24, glass: 0x9a7b52, glassy: true },   // 4  bronze glass
  { style: 'curtain', wall: 0xd7dde0, glass: 0x7f93a3, glassy: true },   // 5  pale silver glass
  { style: 'fins',    wall: 0xe9e6dc, glass: 0x4f86a8, glassy: true },   // 6  glass with white fins
  { style: 'fins',    wall: 0x383d42, glass: 0x4a9a9a, glassy: true },   // 7  glass with black fins
  { style: 'ribbon',  wall: 0xb9b7b0, glass: 0x35566e },                 // 8  concrete + ribbon windows
  { style: 'ribbon',  wall: 0xefece4, glass: 0x39556b },                 // 9  white render ribbon
  { style: 'ribbon',  wall: 0xd2b48c, glass: 0x46606e },                 // 10 sandstone ribbon
  { style: 'punched', wall: 0x9c5a46, glass: 0x2f3f4a },                 // 11 brick
  { style: 'punched', wall: 0xc2774f, glass: 0x34424c },                 // 12 terracotta
  { style: 'punched', wall: 0xdcd0b4, glass: 0x3a4a56 },                 // 13 limestone
  { style: 'punched', wall: 0x3d4247, glass: 0x6e8da0 },                 // 14 charcoal metal
  { style: 'grid',    wall: 0xa9aaa5, glass: 0x405565 },                 // 15 deep concrete grid
  { style: 'grid',    wall: 0xf0eee8, glass: 0x4a6377 },                 // 16 white grid
  { style: 'grid',    wall: 0x7d6a55, glass: 0x3a4c58 },                 // 17 bronze panel grid
  { style: 'bands',   wall: 0x2d3236, glass: 0x7fb0c8 },                 // 18 dark spandrel bands
  { style: 'bands',   wall: 0x8aa08a, glass: 0x5f93ab },                 // 19 sage spandrel bands
  { style: 'bands',   wall: 0xcfc5b0, glass: 0x4e7a92 }                  // 20 stone spandrel bands
];
const GLASS_PRESETS = FACADE_PRESETS.map((p, i) => p.glassy ? i : -1).filter(i => i >= 0);
const SOLID_PRESETS = FACADE_PRESETS.map((p, i) => p.glassy ? -1 : i).filter(i => i >= 0);
const ROOF_COLORS = [0x5b6063, 0x6d6a64, 0x474c50, 0x7a7e80];
const CANOPY_COLORS = [0x1d2327, 0xe9e6de, 0xb06f3c, 0x2f4d5f, 0x8a1f2b];
const HEIGHT_FLOORS = { office: [10, 55], apartment: [9, 46], mixed: [6, 28], residential: [4, 20], tenement: [3, 12], shop: [2, 8], market: [2, 6], duplex: [2, 8] };

function rngFrom(seed) {   // small deterministic PRNG (mulberry32)
  let t = (seed ^ 0x9e3779b9) >>> 0;
  return () => { t = (t + 0x6D2B79F5) >>> 0; let r = Math.imul(t ^ (t >>> 15), 1 | t); r ^= r + Math.imul(r ^ (r >>> 7), 61 | r); return ((r ^ (r >>> 14)) >>> 0) / 4294967296; };
}
const hexRGB = hex => [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255];
const cssHex = (hex, f = 1) => { const [r, g, b] = hexRGB(hex); return `rgb(${Math.min(255, r * f | 0)},${Math.min(255, g * f | 0)},${Math.min(255, b * f | 0)})`; };
const cssMix = (a, b, t) => { const A = hexRGB(a), B = hexRGB(b); return `rgb(${A.map((v, i) => Math.round(v + (B[i] - v) * t)).join(',')})`; };
function facadeTexture(cv) {
  const t = freeAfterUpload(new THREE.CanvasTexture(cv));
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  const maxA = renderer.capabilities && renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  t.anisotropy = Math.min(IS_MOBILE ? 2 : 8, maxA);
  if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
// One texture tile = 4 bays across x 4 floors high, with a little random variation window to window.
function makeTowerTexture(pi) {
  const p = FACADE_PRESETS[pi], S = TEX_PX, n = TEX_CELLS, c = S / n, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), R = rngFrom(pi * 977 + 11);
  g.fillStyle = cssHex(p.wall); g.fillRect(0, 0, S, S);
  for (let fy = 0; fy < n; fy++) for (let bx = 0; bx < n; bx++) {
    const x0 = bx * c, y0 = fy * c, v = 0.84 + R() * 0.3, lit = R() < 0.1;
    const glass = lit ? cssMix(p.glass, 0xffe0a0, 0.5) : cssHex(p.glass, v);
    const sheen = () => {
      const gr = g.createLinearGradient(x0, y0, x0 + c, y0 + c);
      gr.addColorStop(0, 'rgba(255,255,255,.24)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,.2)');
      g.fillStyle = gr;
    };
    if (p.style === 'curtain') {
      g.fillStyle = glass; g.fillRect(x0, y0, c, c);
      sheen(); g.fillRect(x0, y0, c, c);
      g.fillStyle = 'rgba(0,0,0,.3)'; g.fillRect(x0, y0 + c * 0.78, c, c * 0.22);          // opaque spandrel glass
      g.fillStyle = cssHex(p.wall); g.fillRect(x0, y0, c * 0.035, c); g.fillRect(x0, y0, c, c * 0.04);   // mullion + slab edge
    } else if (p.style === 'fins') {
      g.fillStyle = glass; g.fillRect(x0, y0, c, c);
      sheen(); g.fillRect(x0, y0, c, c);
      g.fillStyle = cssHex(p.wall); g.fillRect(x0, y0, c * 0.2, c); g.fillRect(x0, y0 + c * 0.82, c, c * 0.18);
    } else if (p.style === 'ribbon') {
      g.fillStyle = glass; g.fillRect(x0, y0 + c * 0.18, c, c * 0.58);
      sheen(); g.fillRect(x0, y0 + c * 0.18, c, c * 0.58);
      g.fillStyle = cssHex(p.wall, 0.75); g.fillRect(x0, y0 + c * 0.18, c * 0.03, c * 0.58);
      g.fillStyle = cssHex(p.wall, 1.15); g.fillRect(x0, y0 + c * 0.76, c, c * 0.035);
    } else if (p.style === 'punched') {
      const wx = x0 + c * 0.2, wy = y0 + c * 0.2, ww = c * 0.6, wh = c * 0.55;
      g.fillStyle = cssHex(p.wall, 0.66); g.fillRect(wx - c * 0.03, wy - c * 0.03, ww + c * 0.06, wh + c * 0.06);
      g.fillStyle = glass; g.fillRect(wx, wy, ww, wh);
      sheen(); g.fillRect(wx, wy, ww, wh);
      g.fillStyle = cssHex(p.wall, 0.8); g.fillRect(wx, wy + wh * 0.32, ww, c * 0.02);     // transom
      g.fillStyle = cssHex(p.wall, 1.18); g.fillRect(wx - c * 0.05, wy + wh + c * 0.03, ww + c * 0.1, c * 0.04);   // sill
      g.fillStyle = 'rgba(0,0,0,.22)'; g.fillRect(wx - c * 0.03, wy - c * 0.07, ww + c * 0.06, c * 0.04);          // lintel shadow
    } else if (p.style === 'grid') {
      g.fillStyle = cssHex(p.wall, 0.6); g.fillRect(x0 + c * 0.1, y0 + c * 0.1, c * 0.8, c * 0.72);   // deep reveal
      g.fillStyle = glass; g.fillRect(x0 + c * 0.16, y0 + c * 0.16, c * 0.68, c * 0.6);
      sheen(); g.fillRect(x0 + c * 0.16, y0 + c * 0.16, c * 0.68, c * 0.6);
      g.fillStyle = cssHex(p.wall, 0.85); g.fillRect(x0 + c * 0.49, y0 + c * 0.16, c * 0.02, c * 0.6);
    } else {   // bands: glazing above a solid spandrel panel
      g.fillStyle = glass; g.fillRect(x0, y0, c, c * 0.6);
      sheen(); g.fillRect(x0, y0, c, c * 0.6);
      g.fillStyle = cssHex(p.wall); g.fillRect(x0, y0 + c * 0.6, c, c * 0.4);
      g.fillStyle = cssHex(p.wall, 0.7); g.fillRect(x0, y0 + c * 0.6, c, c * 0.03); g.fillRect(x0, y0, c * 0.025, c * 0.6);
    }
  }
  const ev = document.createElement('canvas'); ev.width = ev.height = S;
  const e = ev.getContext('2d'), L = rngFrom(pi * 613 + 29);
  e.fillStyle = '#000'; e.fillRect(0, 0, S, S); e.fillStyle = '#ffd690';
  for (let fy = 0; fy < n; fy++) for (let bx = 0; bx < n; bx++) if (L() < 0.6) e.fillRect(bx * c + c * 0.22, fy * c + c * 0.2, c * 0.56, c * 0.36);
  const t = facadeTexture(cv); t.userData.emi = facadeTexture(ev); return t;
}
// Ground-floor lobby strip: tall glazed panels under a fascia band (one storey high, 4 bays across).
function makeLobbyTexture(pi) {
  const p = FACADE_PRESETS[pi], S = TEX_PX, c = S / TEX_CELLS, cv = document.createElement('canvas');
  cv.width = cv.height = S;
  const g = cv.getContext('2d'), R = rngFrom(pi * 331 + 5);
  g.fillStyle = cssHex(p.wall, 0.92); g.fillRect(0, 0, S, S);
  g.fillStyle = cssHex(p.wall, 0.7); g.fillRect(0, 0, S, S * 0.2);                           // fascia band
  const pier = p.glassy ? c * 0.035 : c * 0.15, y = S * 0.23, h = S * 0.71;
  for (let bx = 0; bx < TEX_CELLS; bx++) {
    const x = bx * c + pier, w = c - 2 * pier;
    g.fillStyle = cssHex(p.glass, 0.7 + R() * 0.25); g.fillRect(x, y, w, h);
    const gr = g.createLinearGradient(x, y, x + w, y + h);
    gr.addColorStop(0, 'rgba(255,255,255,.3)'); gr.addColorStop(0.5, 'rgba(255,255,255,0)'); gr.addColorStop(1, 'rgba(0,0,0,.2)');
    g.fillStyle = gr; g.fillRect(x, y, w, h);
    g.fillStyle = cssHex(p.wall, 0.85); g.fillRect(x + w / 2 - 1.5, y, 3, h);              // mullion
    if (!p.glassy) g.fillRect(x, y + h * 0.4, w, 3);                                         // transom
  }
  g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(0, S * 0.94, S, S * 0.06);                      // plinth
  return facadeTexture(cv);
}
const towerTexCache = new Map(), lobbyTexCache = new Map(), facadeMatCache = new Map();
function facadeMats(pi, tint) {
  const key = pi * 4 + tint;
  let m = facadeMatCache.get(key);
  if (m) return m;
  if (!towerTexCache.has(pi)) towerTexCache.set(pi, makeTowerTexture(pi));
  if (!lobbyTexCache.has(pi)) lobbyTexCache.set(pi, makeLobbyTexture(pi));
  const p = FACADE_PRESETS[pi], col = [0xffffff, 0xe6e6e6, 0xf4eadb][tint];
  m = {
    side: newMat({ map: towerTexCache.get(pi), color: col, roughness: p.glassy ? 0.24 : 0.82, metalness: p.glassy ? 0.18 : 0 }),
    lobby: newMat({ map: lobbyTexCache.get(pi), color: col, roughness: 0.3, metalness: 0.1 })
  };
  Object.assign(m.side, { emissiveMap: towerTexCache.get(pi).userData.emi });
  m.side.emissive.set(0xffffff); m.side.emissiveIntensity = 0;
  facadeMatCache.set(key, m);
  return m;
}

// Everything about one building is decided here, deterministically from its position: material, height, setbacks,
// rooftop kit, entrance side/style/canopy, so no two towers come out alike.
function designBuilding(x, z, w, d, kind, seedIn, faceForce) {
  const R = rngFrom(Math.imul(Math.round(x * 10) + 77777, 73856093) ^ Math.imul(Math.round(z * 10) + 99991, 19349663) ^ Math.imul(seedIn + 17, 83492791));
  const [f0, f1] = HEIGHT_FLOORS[kind] || [8, 30];
  const floors = Math.max(2, Math.round(f0 + Math.pow(R(), 1.2) * (f1 - f0)));
  const pool = R() < 0.45 ? GLASS_PRESETS : SOLID_PRESETS;
  const preset = pool[Math.floor(R() * pool.length)], tint = Math.floor(R() * 3);
  const tiers = [];
  const nT = floors >= 30 ? 1 + Math.floor(R() * 3) : floors >= 12 ? 1 + Math.floor(R() * 2) : 1;
  let rem = floors, tw = w, td = d, tx = x, tz = z;
  for (let t = 0; t < nT; t++) {
    const share = Math.max(1, Math.min(rem, t === nT - 1 ? rem : Math.round(rem * (0.42 + R() * 0.28))));
    tiers.push({ x: tx, z: tz, w: tw, d: td, floors: share });
    rem -= share;
    if (rem <= 0) break;
    const nw = tw * (0.6 + R() * 0.28), nd = td * (0.6 + R() * 0.28);
    tx += (R() - 0.5) * (tw - nw) * 0.8; tz += (R() - 0.5) * (td - nd) * 0.8;
    tw = nw; td = nd;
  }
  if (rem > 0) tiers[tiers.length - 1].floors += rem;
  const bx = x - Math.floor(x / ROAD_SPACING) * ROAD_SPACING, bz = z - Math.floor(z / ROAD_SPACING) * ROAD_SPACING;
  const toAve = [[bz, 1], [ROAD_SPACING - bz, 0], [bx, 3], [ROAD_SPACING - bx, 2]].sort((a, b) => a[0] - b[0]);   // faces: 0 +z, 1 -z, 2 +x, 3 -x
  const bI = Math.floor(x / ROAD_SPACING), bJ = Math.floor(z / ROAD_SPACING);
  const faceOpen = f => f === 1 ? segOpen('z', bJ, bI) : f === 0 ? segOpen('z', bJ + 1, bI) : f === 3 ? segOpen('x', bI, bJ) : segOpen('x', bI + 1, bJ);
  const usable = faceForce !== undefined ? [] : toAve.filter(e => faceOpen(e[1])), faceList = usable.length ? usable : toAve;   // entrance faces a road that exists
  const face = faceForce !== undefined ? (R(), faceForce) : R() < 0.25 ? faceList[Math.min(1, faceList.length - 1)][1] : faceList[0][1];
  const faceW = (face < 2 ? w : d) + 4;
  return {
    x, z, w, d, kind, floors, preset, tint, tiers, h: PODIUM_H + floors * FLOOR_H,
    roofColor: ROOF_COLORS[Math.floor(R() * ROOF_COLORS.length)],
    plant: R() < 0.6 ? { fw: 0.25 + R() * 0.3, fd: 0.25 + R() * 0.3, h: 5 + R() * 8, ox: (R() - 0.5) * 0.3, oz: (R() - 0.5) * 0.3 } : null,
    antenna: R() < 0.28 ? 14 + R() * 40 : 0,
    door: { face, style: Math.floor(R() * 3), off: (R() - 0.5) * Math.max(0, faceW - 44) * 0.8, canopy: CANOPY_COLORS[Math.floor(R() * CANOPY_COLORS.length)] },
    minX: x - w / 2 - 2.5, maxX: x + w / 2 + 2.5, minZ: z - d / 2 - 2.5, maxZ: z + d / 2 + 2.5
  };
}

// Adds one building to a chunk: textured meshes (podium + tiers) straight into the group, small details into the shared box batch.
function emitBuilding(s, group, entry, boxes) {
  (group.userData.specs ||= []).push(s);   // so its walls and door get bulbs while it is on screen
  const B = (w, h, d, color, x, y, z) => boxes.push({ x, y: y + h / 2, z, sx: w, sy: h, sz: d, color });
  const p = FACADE_PRESETS[s.preset], mats = facadeMats(s.preset, s.tint), roof = mat(s.roofColor, 0.9);
  const solid = (w, h, d, x, y, z, material, lobby, vRep) => {
    const g = new THREE.BoxGeometry(w, h, d), uv = g.attributes.uv, faceW = [d, d, 0, 0, w, w];
    for (let f = 0; f < 6; f++) {
      if (f === 2 || f === 3) continue;                        // top / bottom: plain roof colour, no windows
      const bays = Math.max(1, Math.round(faceW[f] / BAY_W)), ru = lobby ? Math.max(1, Math.round(bays / TEX_CELLS)) : bays / TEX_CELLS;
      for (let i = f * 4; i < f * 4 + 4; i++) uv.setXY(i, uv.getX(i) * ru, uv.getY(i) * vRep);
    }
    uv.needsUpdate = true;
    const m = new THREE.Mesh(g, [material, material, roof, roof, material, material]);
    m.position.set(x, y + h / 2, z); m.matrixAutoUpdate = false; m.updateMatrix();
    group.add(m); entry.disposables.push(g);
  };
  solid(s.w + 4, PODIUM_H, s.d + 4, s.x, 0, s.z, mats.lobby, true, 1);
  B(s.w + 5.6, 1.1, s.d + 5.6, p.wall, s.x, PODIUM_H - 0.2, s.z);                     // cornice between podium and tower
  let y = PODIUM_H;
  for (const t of s.tiers) {
    const th = t.floors * FLOOR_H;
    solid(t.w, th, t.d, t.x, y, t.z, mats.side, false, t.floors / TEX_CELLS);
    y += th;
    B(t.w + 1.4, 1.2, t.d + 1.4, p.wall, t.x, y - 0.1, t.z);                          // parapet / crown slab
  }
  const top = s.tiers[s.tiers.length - 1];
  if (s.plant) B(top.w * s.plant.fw, s.plant.h, top.d * s.plant.fd, 0x858b90, top.x + top.w * s.plant.ox, y + 1.1, top.z + top.d * s.plant.oz);
  if (s.antenna) B(0.9, s.antenna, 0.9, 0xcfd3d6, top.x, y + 1.1, top.z);

  // Entrance: apron + frame + glass doors + canopy, built on the face looking at the nearest avenue.
  const D = s.door, hw = (s.w + 4) / 2, hd = (s.d + 4) / 2, off = D.off;
  const FB = (lx, yy, lo, bw, bh, bd, color) => {          // lx along the wall, lo outward from the wall plane
    if (D.face === 0) B(bw, bh, bd, color, s.x + lx, yy, s.z + hd + lo);
    else if (D.face === 1) B(bw, bh, bd, color, s.x - lx, yy, s.z - hd - lo);
    else if (D.face === 2) B(bd, bh, bw, color, s.x + hw + lo, yy, s.z - lx);
    else B(bd, bh, bw, color, s.x - hw - lo, yy, s.z + lx);
  };
  const DARK = 0x1b2024, GLASS = 0x9fd6e8, STEEL = 0xd9dde0;
  FB(off, 0, 3.3, 26, 0.5, 6.6, 0xb7b5ae);                 // apron
  if (D.style === 0) {                                      // double glass doors under a flat canopy
    FB(off, 0.5, 0.25, 12, 9.6, 1.1, DARK);
    for (const sx of [-1, 1]) { FB(off + sx * 2.7, 0.5, 0.5, 5.2, 8.6, 1.0, GLASS); FB(off + sx * 0.9, 3.2, 1.2, 0.22, 2.6, 0.5, STEEL); }
    FB(off, 0.5, 0.7, 0.5, 8.6, 1.3, DARK);
    FB(off, 10.4, 4.6, 20, 0.7, 9.2, D.canopy);
    for (const sx of [-1, 1]) FB(off + sx * 9.2, 0.5, 8.8, 0.5, 10, 0.5, DARK);
  } else if (D.style === 1) {                               // deep portal frame, centre door + sidelights
    for (const sx of [-1, 1]) FB(off + sx * 7.4, 0, 2.1, 2.4, 12.6, 4.2, D.canopy);
    FB(off, 10.4, 2.1, 17.2, 2.2, 4.2, D.canopy);
    FB(off, 0.5, 0.25, 12.4, 9.8, 0.9, DARK);
    FB(off, 0.5, 0.5, 4.4, 8.8, 1.0, GLASS);
    for (const sx of [-1, 1]) { FB(off + sx * 4.4, 0.5, 0.5, 3.4, 8.8, 1.0, GLASS); FB(off + sx * 2.5, 0.5, 0.8, 0.4, 8.8, 1.3, DARK); }
    FB(off + 1.4, 3.2, 1.2, 0.22, 2.6, 0.5, STEEL);
  } else {                                                  // triple glass doors flanked by timber fins
    FB(off, 0.5, 0.25, 16.6, 9.6, 1.1, DARK);
    for (const i of [-1, 0, 1]) FB(off + i * 5.2, 0.5, 0.5, 4.6, 8.6, 1.0, GLASS);
    for (const sx of [-1, 1]) { FB(off + sx * 2.6, 0.5, 0.8, 0.4, 8.6, 1.3, DARK); FB(off + sx * 10.6, 0, 1.8, 1.4, 12.4, 3.6, 0xa5764a); }
    FB(off, 10.9, 3.4, 19, 0.5, 6.8, D.canopy);
  }
}

function findBuildingPosition(x, z, w, d) {
  const bi0 = Math.floor(x / ROAD_SPACING), bj0 = Math.floor(z / ROAD_SPACING), cands = [];
  for (let i = -6; i <= 6; i++) for (let j = -6; j <= 6; j++) {
    const bi = bi0 + i, bj = bj0 + j;
    if (bi < -BLOCK_N || bi >= BLOCK_N || bj < -BLOCK_N || bj >= BLOCK_N) continue;
    const [x0, x1] = blockSpan(bi * ROAD_SPACING + ROAD_SPACING / 2), [z0, z1] = blockSpan(bj * ROAD_SPACING + ROAD_SPACING / 2);
    const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
    cands.push({ cx, cz, maxW: x1 - x0 - 4, maxD: z1 - z0 - 4, dist: Math.hypot(cx - x, cz - z) });
  }
  cands.sort((a, b) => a.dist - b.dist);
  for (const factor of [1, 0.85, 0.7, 0.58]) {
    for (const c of cands) {
      const fw = Math.min(w, c.maxW) * factor, fd = Math.min(d, c.maxD) * factor;
      if (!clearBuildingPlot(c.cx, c.cz, fw + 4, fd + 4, 0)) continue;
      if (!overlaps(buildingColliders, c.cx, c.cz, fw + 4, fd + 4) && !overlaps(amenityColliders, c.cx, c.cz, fw + 4, fd + 4)) return { x: c.cx, z: c.cz, w: fw, d: fd };
    }
  }
  return null;
}
function makeBuilding(x, z, w, d, h, kind = 'residential', seed = 0) {
  const sizeFactor = kind === 'office' ? 1.22 : kind === 'apartment' ? 1.2 : 1.12;
  const R = rngFrom(Math.imul(seed + 3, 2654435761) ^ Math.round(x * 3) ^ Math.imul(Math.round(z * 5), 40503));
  // old footprint x 2-3, capped to what a block can hold, then trimmed a little at random so the slabs differ in proportion
  const mult = 2 + R();
  const W = w * sizeFactor * 4 * mult * (0.72 + R() * 0.28), D = d * sizeFactor * 4 * mult * (0.72 + R() * 0.28);
  const placed = findBuildingPosition(x, z, W, D);
  if (!placed) return null;
  const spec = designBuilding(placed.x, placed.z, placed.w, placed.d, kind, seed);
  buildingColliders.push({ minX: spec.minX, maxX: spec.maxX, minZ: spec.minZ, maxZ: spec.maxZ });
  cityMapBuildings.push({ x: spec.x, z: spec.z, w: spec.w + 4, d: spec.d + 4, kind });
  cityMapSpecs.push(spec);
  blueprintAtWorld(spec.x, spec.z).buildings.push(spec);
  return { position: { x: spec.x, z: spec.z } };
}

// ============================================================================
// WORLD DATA (districts, sports, signs): small and fast
// ============================================================================
// Districts are spread over the WHOLE city (+-5250). The 14 principal districts sit on a stratified 4x4 layout (one per cell,
// shuffled, jittered inside its own cell) so coverage is equal but nothing lines up; the numbered districts fill the gaps on a
// finer jittered 19x19 layout. Every district name travels with its district (name, x, z, type).
const districtTemplates = [
  ['VICTORIA ISLAND', 'island'], ['IKOYI', 'island'], ['LEKKI PHASE 1', 'residential'],
  ['YABA', 'civic'], ['SURULERE', 'sports'], ['IKEJA', 'civic'],
  ['OSHODI MARKET', 'market'], ['MUSHIN', 'market'], ['AJAH', 'residential'],
  ['EPE WATERFRONT', 'civic'], ['MAINLAND SPORTS PARK', 'sports'], ['AGEGE', 'residential'],
  ['FESTAC TOWN', 'residential'], ['APAPA PORT', 'civic']
];
const baseDistrictDefs = [], districtDefs = [];
{
  const R = rngFrom(20261126);
  const shuffle = a => { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; };
  const BASE_N = 4, BASE_SPAN = 9200, baseCell = BASE_SPAN / BASE_N, cells = [];
  for (let gx = 0; gx < BASE_N; gx++) for (let gz = 0; gz < BASE_N; gz++) cells.push([gx, gz]);
  shuffle(cells);                                         // 16 cells, 14 districts: two random cells stay empty
  districtTemplates.forEach(([name, type], i) => {
    const [gx, gz] = cells[i];
    baseDistrictDefs.push([name,
      Math.round(-BASE_SPAN / 2 + (gx + 0.5) * baseCell + (R() - 0.5) * baseCell * 0.56),
      Math.round(-BASE_SPAN / 2 + (gz + 0.5) * baseCell + (R() - 0.5) * baseCell * 0.56), type]);
  });
  districtDefs.push(...baseDistrictDefs);
  const FINE_N = 19, FINE_SPAN = 9800, fineCell = FINE_SPAN / FINE_N, fine = [];
  for (let gx = 0; gx < FINE_N; gx++) for (let gz = 0; gz < FINE_N; gz++) fine.push([gx, gz]);
  shuffle(fine);
  let n = 0;
  for (const [gx, gz] of fine) {
    const x = Math.round(-FINE_SPAN / 2 + (gx + 0.5) * fineCell + (R() - 0.5) * fineCell * 0.44);
    const z = Math.round(-FINE_SPAN / 2 + (gz + 0.5) * fineCell + (R() - 0.5) * fineCell * 0.44);
    if (baseDistrictDefs.some(d => Math.hypot(d[1] - x, d[2] - z) < 380)) continue;   // keep clear of the principal districts
    const [name, type] = districtTemplates[n % districtTemplates.length];
    districtDefs.push([`${name} DISTRICT ${String(Math.floor(n / districtTemplates.length) + 1).padStart(2, '0')}`, x, z, type]);
    n++;
  }
}

// ============================================================================
// ROAD NETWORK EDITS
// ~20% of the crossroads become T-junctions (one arm is closed or cut short), some roads become dead ends with a single
// entrance, and every closed stretch turns into bush + green field with no road markings. Deterministic and UNEVEN: a smooth
// noise field decides where closures are dense or rare, and a random pick order decides who is chosen, so the gaps between
// them are never regular.
//   axis 'x' = a road at x = i*210 (runs along z); axis 'z' = a road at z = i*210 (runs along x).
//   segment j of a road = the stretch between junction j and junction j+1 (coordinates j*210 .. (j+1)*210).
// ============================================================================
const NET_LO = -24, NET_HI = 24, NET_W = NET_HI - NET_LO + 1;
const NET_T_SHARE = 0.20;                                    // share of ALL crossroads that must end up as T-junctions
const SEG_SPAN = ROAD_SPACING - 2 * AVE_HALF;                // 162: one road stretch between two junction squares
const FIELD_CAP = ROAD_EDGE_CLEARANCE;                       // 12: red walkway closing a dead end
const roadSegs = new Map();                                  // changed stretches only: { k: 1 closed | 2 stub from low end | 3 stub from high end | 4 stubs from both ends, a, b }
const wildBlocks = new Set();                                // blocks beside closed roads that are given back to nature
const fieldRects = [];                                       // green fields on closed road stretches
const deadEnds = [];                                         // { axis, i, g, q, dir }: end of a stub, dir = side the field lies on
const segKey = (axis, i, j) => axis + i + ',' + j;
const segOpen = (axis, i, j) => !roadSegs.has(segKey(axis, i, j));
const smooth01 = t => t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t);

function netRand(a, b, c = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x9e3779b1);
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b); h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35); h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}
function netNoise(x, z) {   // smooth value noise, two octaves, 0..1
  const oct = (sx, sz, c) => {
    const ix = Math.floor(sx), iz = Math.floor(sz), fx = sx - ix, fz = sz - iz, ux = fx * fx * (3 - 2 * fx), uz = fz * fz * (3 - 2 * fz);
    const a = netRand(ix, iz, c), b = netRand(ix + 1, iz, c), d = netRand(ix, iz + 1, c), e = netRand(ix + 1, iz + 1, c);
    return a + (b - a) * ux + (d - a) * uz + (a - b - d + e) * ux * uz;
  };
  return 0.62 * oct(x / 7, z / 7, 1) + 0.38 * oct(x / 2.6 + 40, z / 2.6 + 40, 2);
}

// Is there real road at along-road coordinate q of road line (axis, i)?  (junction squares always are)
function liveAt(axis, i, q) {
  const S = ROAD_SPACING, j = Math.floor(q / S), r = q - j * S;
  const h0 = aveHalfG(j * S), h1 = aveHalfG((j + 1) * S);   // the roads that cross at both ends of this stretch (tram avenues are wider)
  if (r <= h0 || r >= S - h1) return true;
  const rec = roadSegs.get(segKey(axis, i, j));
  if (!rec) return true;
  const lo = r - h0, hi = S - h1 - r;
  if (rec.k === 2) return lo <= rec.a;
  if (rec.k === 3) return hi <= rec.b;
  if (rec.k === 4) return lo <= rec.a || hi <= rec.b;
  return false;
}
const roadLive = (axis, i, q, pad = 0) => liveAt(axis, i, q) && (!pad || (liveAt(axis, i, q - pad) && liveAt(axis, i, q + pad)));
// Does the arm leaving junction jn of road (axis, i) in direction dir (+1 / -1) carry a road?
function armOpen(axis, i, jn, dir) {
  const rec = roadSegs.get(segKey(axis, i, dir > 0 ? jn : jn - 1));
  if (!rec) return true;
  if (rec.k === 1) return false;
  return dir > 0 ? (rec.k === 2 || rec.k === 4) : (rec.k === 3 || rec.k === 4);
}
// Live stretches of a road line inside [lo, hi]: junction squares + open/stub parts, merged. [a, b, deadAtA, deadAtB]
function roadRuns(axis, i, lo, hi) {
  const S = ROAD_SPACING, out = [];
  const add = (a, b, dl, dh) => {
    if (b <= lo || a >= hi) return;
    const dLo = dl && a >= lo, dHi = dh && b <= hi;
    a = Math.max(a, lo); b = Math.min(b, hi);
    const last = out[out.length - 1];
    if (last && a <= last[1] + 0.001) { last[1] = Math.max(last[1], b); last[3] = dHi; } else out.push([a, b, dLo, dHi]);
  };
  for (let j = Math.floor(lo / S) - 1, e = Math.ceil(hi / S) + 1; j <= e; j++) {
    add(j * S - aveHalfG(j * S), j * S + aveHalfG(j * S), false, false);
    const rec = roadSegs.get(segKey(axis, i, j)), s0 = j * S + aveHalfG(j * S), e0 = (j + 1) * S - aveHalfG((j + 1) * S);
    if (!rec) add(s0, e0, false, false);
    else if (rec.k === 2) add(s0, s0 + rec.a, false, true);
    else if (rec.k === 3) add(e0 - rec.b, e0, true, false);
    else if (rec.k === 4) { add(s0, s0 + rec.a, false, true); add(e0 - rec.b, e0, true, false); }
  }
  return out;
}
// Same, but only the stretches BETWEEN junction squares (kerbs, walkways, lane markings live here). [s0, e0, deadAtS0, deadAtE0]
function liveSpans(axis, i, lo, hi, clip = true) {
  const S = ROAD_SPACING, out = [];
  const add = (s0, e0, dl, dh) => {
    if (e0 <= lo || s0 >= hi) return;
    if (clip) { dl = dl && s0 >= lo; dh = dh && e0 <= hi; s0 = Math.max(s0, lo); e0 = Math.min(e0, hi); }
    if (e0 - s0 > 0.5) out.push([s0, e0, dl, dh]);
  };
  for (let j = Math.floor(lo / S) - 1, e = Math.ceil(hi / S) + 1; j <= e; j++) {
    const rec = roadSegs.get(segKey(axis, i, j)), s0 = j * S + aveHalfG(j * S), e0 = (j + 1) * S - aveHalfG((j + 1) * S);
    if (!rec) add(s0, e0, false, false);
    else if (rec.k === 2) add(s0, s0 + rec.a, false, true);
    else if (rec.k === 3) add(e0 - rec.b, e0, true, false);
    else if (rec.k === 4) { add(s0, s0 + rec.a, false, true); add(e0 - rec.b, e0, true, false); }
  }
  return out;
}

function netGenerate(protectedSegs) {
  const S = ROAD_SPACING, nodeId = (ni, nj) => (ni - NET_LO) * NET_W + (nj - NET_LO), cand = [];
  for (const axis of ['x', 'z']) for (let i = -23; i <= 23; i++) for (let j = -23; j <= 22; j++) {
    const key = segKey(axis, i, j);
    if (protectedSegs.has(key)) continue;
    const mx = axis === 'x' ? i : j + 0.5, mz = axis === 'x' ? j + 0.5 : i, s = axis === 'x' ? 1 : 2;
    cand.push({
      axis, i, j, key,
      n1: axis === 'x' ? nodeId(i, j) : nodeId(j, i), n2: axis === 'x' ? nodeId(i, j + 1) : nodeId(j + 1, i),
      dens: 0.03 + 0.97 * Math.pow(smooth01((netNoise(mx, mz) - 0.40) / 0.26), 1.25),
      r0: netRand(i, j, 100 + s), r1: netRand(i, j, 200 + s), r2: netRand(i, j, 300 + s), r3: netRand(i, j, 400 + s), r4: netRand(i, j, 500 + s), r5: netRand(i, j, 600 + s)
    });
  }
  cand.sort((a, b) => a.r0 - b.r0);                     // random pick order: no scan-line regularity
  const contrib = k => k === 1 ? 2 : k === 4 ? 0 : 1;  // junctions turned into T by each kind
  const run = scale => {
    const touched = new Set([nodeId(0, 0)]), acc = []; let t = 0;   // a junction is touched at most once, the start crossroads stays whole
    for (const c of cand) {
      if (touched.has(c.n1) || touched.has(c.n2) || c.r1 >= Math.min(1, scale * c.dens)) continue;
      const k = c.r2 < 0.5 ? 1 : c.r2 < 0.8 ? (c.r3 < 0.5 ? 2 : 3) : 4;
      touched.add(c.n1); touched.add(c.n2); t += contrib(k); acc.push({ c, k });
    }
    return { acc, t };
  };
  const target = Math.round(NET_T_SHARE * NET_W * NET_W);
  let lo = 0, hi = 80;
  for (let it = 0; it < 28; it++) { const mid = (lo + hi) / 2; if (run(mid).t >= target) hi = mid; else lo = mid; }
  const res = run(hi);
  while (res.acc.length) { const l = res.acc[res.acc.length - 1], d = contrib(l.k); if (res.t - d >= target) { res.acc.pop(); res.t -= d; } else break; }
  return res;
}

{   // ---- commit the generated network: protect district gateways, build fields, dead ends, signs ----
  const S = ROAD_SPACING, protectedSegs = new Set();
  for (const d of districtDefs) {       // the gateway arch of every district stands over a road stretch: keep those open
    const ax = Math.max(-5040, Math.min(5040, Math.round(d[1] / S) * S)), az = Math.max(-5040, Math.min(5040, Math.round(d[2] / S) * S));
    if (Math.abs(ax - d[1]) <= Math.abs(az - d[2])) protectedSegs.add(segKey('x', ax / S, Math.floor(d[2] / S)));
    else protectedSegs.add(segKey('z', az / S, Math.floor(d[1] / S)));
  }
  const res = netGenerate(protectedSegs);
  res.acc = res.acc.filter(({ c }) => Math.abs(c.i) !== 8);   // v57: the tram avenues (line 8 / -8 on both axes) are never closed: the tram runs on a real road
  for (const { c, k } of res.acc) {
    const { axis, i, j } = c, g = i * S, s0 = j * S + aveHalfG(j * S), e0 = (j + 1) * S - aveHalfG((j + 1) * S);
    const rec = { k, a: 0, b: 0 };
    if (k === 2) rec.a = SEG_SPAN * (0.26 + 0.5 * c.r4);                  // 42..123 units of road, then it just ends
    else if (k === 3) rec.b = SEG_SPAN * (0.26 + 0.5 * c.r4);
    else if (k === 4) { rec.a = SEG_SPAN * (0.16 + 0.14 * c.r4); rec.b = SEG_SPAN * (0.16 + 0.14 * c.r5); }
    roadSegs.set(c.key, rec);
    const spans = [];                                                      // stretches of green field along the road
    if (k === 1) spans.push([s0 + FIELD_CAP, e0 - FIELD_CAP]);
    if (k === 2 || k === 4) { deadEnds.push({ axis, i, g, q: s0 + rec.a, dir: 1 }); }
    if (k === 3 || k === 4) { deadEnds.push({ axis, i, g, q: e0 - rec.b, dir: -1 }); }
    if (k === 2) spans.push([s0 + rec.a + FIELD_CAP, e0 - FIELD_CAP]);
    if (k === 3) spans.push([s0 + FIELD_CAP, e0 - rec.b - FIELD_CAP]);
    if (k === 4) spans.push([s0 + rec.a + FIELD_CAP, e0 - rec.b - FIELD_CAP]);
    for (const [lo, hi] of spans) if (hi - lo > 6) {
      const half = aveHalfG(g) + FIELD_CAP;
      fieldRects.push(axis === 'x' ? { x0: g - half, x1: g + half, z0: lo, z1: hi, seed: i * 977 + j * 131 + 5 } : { x0: lo, x1: hi, z0: g - half, z1: g + half, seed: i * 977 + j * 131 + 9 });
    }
    // neighbouring blocks beside a closed stretch are sometimes given back to nature as well (bigger, irregular fields)
    const pw = k === 1 ? 0.36 : 0.16, nb = axis === 'x' ? [[i - 1, j], [i, j]] : [[j, i - 1], [j, i]];
    nb.forEach(([bi, bj], n) => { if (netRand(bi, bj, 700 + n) < pw) wildBlocks.add(blockIndex(bi, bj)); });
  }
  // "DEAD END" boards are registered further down (after the street-furniture layout), so they can slide clear of doorways.
  if (DEBUG) console.log(`[road network] ${res.acc.length} changed stretches, ${deadEnds.length} dead ends, ${wildBlocks.size} wild blocks, T share ${(res.t / (NET_W * NET_W) * 100).toFixed(1)}%`);
}

// ---- green fields: ground patchwork, bushes, grass, rocks, trees (deterministic per field) ----
const CONE_GEO = new THREE.ConeGeometry(0.36, 0.95, 8); CONE_GEO.translate(0, 0.475, 0);
const DRUM_GEO = new THREE.CylinderGeometry(0.46, 0.46, 1.15, 10); DRUM_GEO.translate(0, 0.575, 0);
const BIN_GEO = new THREE.CylinderGeometry(0.42, 0.34, 1.05, 10); BIN_GEO.translate(0, 0.525, 0);
const barRedMat = mat(0xc9362b, 0.7), barWhiteMat = mat(0xf0efe8, 0.7);
// ---- Vegetation: three small procedural textures shared by everything (grass ground, leafy bush card, grass-blade card) ----
// Memory plan: ground = ONE merged mesh per chunk (no per-patch boxes), bushes = 4 alpha-tested quads (16 vertices), tufts = 2 quads,
// textures 256/128/64 px, item lists are built on demand and only a few are cached.
const vegCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
function vegTexture(cv, repeat) {
  const t = freeAfterUpload(new THREE.CanvasTexture(cv)), maxA = renderer.capabilities && renderer.capabilities.getMaxAnisotropy ? renderer.capabilities.getMaxAnisotropy() : 1;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = Math.min(IS_MOBILE ? 2 : 4, maxA);
  if ('colorSpace' in t) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
function makeGroundTexture() {   // tileable lawn: soft tonal blotches + thousands of tiny blades + clover / dry specks
  const N = IS_MOBILE ? 128 : 256, cv = vegCanvas(N, N), g = cv.getContext('2d'), R = rngFrom(4242);
  g.fillStyle = '#587a3a'; g.fillRect(0, 0, N, N);
  const wrap = (x, y, r, fn) => { for (const dx of [-N, 0, N]) for (const dy of [-N, 0, N]) { const px = x + dx, py = y + dy; if (px + r < 0 || px - r > N || py + r < 0 || py - r > N) continue; fn(px, py); } };
  for (let i = 0; i < 40; i++) {
    const x = R() * N, y = R() * N, r = N * (0.07 + R() * 0.16), dark = R() < 0.5, col = dark ? '38,66,28' : '122,150,66';
    wrap(x, y, r, (px, py) => { const gr = g.createRadialGradient(px, py, 0, px, py, r); gr.addColorStop(0, `rgba(${col},0.32)`); gr.addColorStop(1, `rgba(${col},0)`); g.fillStyle = gr; g.fillRect(px - r, py - r, 2 * r, 2 * r); });
  }
  g.lineCap = 'round';
  for (let i = 0, n = N * N / (IS_MOBILE ? 18 : 12); i < n; i++) {
    const x = R() * N, y = R() * N, len = (N / 128) * (2 + R() * 5), ang = -Math.PI / 2 + (R() - 0.5) * 1.5, wd = (N / 256) * (0.6 + R() * 0.9);
    const col = `hsl(${68 + R() * 48},${28 + R() * 32}%,${16 + R() * 36}%)`, ex = Math.cos(ang) * len, ey = Math.sin(ang) * len;
    wrap(x, y, len + 2, (px, py) => { g.strokeStyle = col; g.lineWidth = wd; g.beginPath(); g.moveTo(px, py); g.lineTo(px + ex, py + ey); g.stroke(); });
  }
  for (let i = 0; i < N / 5; i++) {   // clover, dry stalks and bits of soil
    const x = R() * N, y = R() * N, k = R(), col = k < 0.4 ? 'rgba(205,200,140,0.55)' : k < 0.7 ? 'rgba(120,98,64,0.5)' : 'rgba(40,58,30,0.6)', r = (N / 256) * (0.8 + R() * 1.6);
    wrap(x, y, r, (px, py) => { g.fillStyle = col; g.beginPath(); g.ellipse(px, py, r * 1.4, r, R() * 3, 0, 6.283); g.fill(); });
  }
  return vegTexture(cv, true);
}
function makeBushTexture() {     // a leafy dome: dark core, layered leaves lit from above, ragged transparent edge, shaded underside
  const N = IS_MOBILE ? 96 : 128, cv = vegCanvas(N, N), g = cv.getContext('2d'), R = rngFrom(777), cx = N / 2, cy = N * 0.55, rx = N * 0.46, ry = N * 0.42;
  const edge = th => 1 + 0.1 * Math.sin(5 * th + 1) + 0.07 * Math.sin(9 * th + 2) + 0.05 * Math.sin(14 * th);
  g.fillStyle = '#1d3719'; g.beginPath();
  for (let a = 0; a <= 64; a++) { const th = a / 64 * 6.283, e = 0.8 * edge(th); g[a ? 'lineTo' : 'moveTo'](cx + Math.cos(th) * rx * e, cy + Math.sin(th) * ry * e); }
  g.fill();
  const passes = [[2.4, 15, 24, 0.9], [2.0, 22, 34, 0.9], [1.6, 30, 46, 0.75]];   // [leaf size, min lightness, max lightness, coverage]
  passes.forEach(([size, l0, l1, cover], pi) => {
    for (let i = 0, n = N * N / (pi === 0 ? 9 : 8); i < n; i++) {
      const th = R() * 6.283, rho = Math.sqrt(R()), e = edge(th);
      if (rho > e * 1.0 || (rho > 0.78 && R() > (1 - rho) / 0.22 * cover + 0.1)) continue;     // thin, ragged edge
      const x = cx + Math.cos(th) * rx * rho * e, y = cy + Math.sin(th) * ry * rho * e, up = 1 - (y - (cy - ry)) / (2 * ry);       // up: 1 at the crown
      const L = l0 + (l1 - l0) * (0.35 * R() + 0.65 * Math.max(0, Math.min(1, up * 0.85 + rho * 0.25))) , hue = 82 + R() * 34, sat = 32 + R() * 26;
      g.save(); g.translate(x, y); g.rotate(th + (R() - 0.5) * 1.6);
      g.fillStyle = `hsl(${hue},${sat}%,${L}%)`; g.beginPath(); g.ellipse(0, 0, (N / 128) * size * (1.1 + R() * 1.4), (N / 128) * size * (0.5 + R() * 0.5), 0, 0, 6.283); g.fill();
      if (pi === 2 && R() < 0.25) { g.strokeStyle = `hsla(${hue + 8},${sat}%,${Math.min(68, L + 14)}%,0.6)`; g.lineWidth = 0.5; g.beginPath(); g.moveTo(-size, 0); g.lineTo(size * 1.4, 0); g.stroke(); }   // midrib catching light
      g.restore();
    }
  });
  g.globalCompositeOperation = 'source-atop';           // ambient occlusion: the underside is dark, the crown stays bright
  const sh = g.createLinearGradient(0, cy - ry, 0, cy + ry); sh.addColorStop(0, 'rgba(0,0,0,0)'); sh.addColorStop(0.55, 'rgba(8,16,6,0.12)'); sh.addColorStop(1, 'rgba(6,12,4,0.62)');
  g.fillStyle = sh; g.fillRect(0, 0, N, N);
  return vegTexture(cv, false);
}
function makeTuftTexture() {     // a clump of tapered, curved grass blades
  const W = 64, H = 96, cv = vegCanvas(W, H), g = cv.getContext('2d'), R = rngFrom(31337);
  for (let i = 0; i < 34; i++) {
    const bx = W / 2 + (R() - 0.5) * W * 0.5, h = H * (0.45 + R() * 0.5), lean = (R() - 0.5) * W * 0.55, wd = 1.3 + R() * 1.6, tx = bx + lean, ty = H - h;
    const gr = g.createLinearGradient(0, H, 0, ty), hue = 70 + R() * 38;
    gr.addColorStop(0, `hsl(${hue},40%,17%)`); gr.addColorStop(0.55, `hsl(${hue},45%,31%)`); gr.addColorStop(1, `hsl(${hue - 6},50%,${48 + R() * 14}%)`);
    g.fillStyle = gr; g.beginPath(); g.moveTo(bx - wd, H); g.quadraticCurveTo(bx + lean * 0.15 - wd * 0.6, H - h * 0.55, tx, ty); g.quadraticCurveTo(bx + lean * 0.15 + wd * 0.6, H - h * 0.55, bx + wd, H); g.closePath(); g.fill();
  }
  return vegTexture(cv, false);
}
function quadGeo(quads) {         // quads of [bl, br, tr, tl] corners; every normal points up so foliage is lit softly from all sides
  const pos = [], uv = [], nor = [], idx = [];
  quads.forEach((q, k) => { for (const [x, y, z] of q) { pos.push(x, y, z); nor.push(0, 1, 0); } uv.push(0, 0, 1, 0, 1, 1, 0, 1); idx.push(k * 4, k * 4 + 1, k * 4 + 2, k * 4, k * 4 + 2, k * 4 + 3); });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}
const vertCards = (w, h, angles) => angles.map(a => { const c = Math.cos(a) * w / 2, s = Math.sin(a) * w / 2; return [[-c, 0, -s], [c, 0, s], [c, h, s], [-c, h, -s]]; });
const BUSH_GEO = quadGeo([...vertCards(2, 1.25, [0, Math.PI / 3, 2 * Math.PI / 3]), [[-0.95, 0.62, 0.95], [0.95, 0.62, 0.95], [0.95, 0.62, -0.95], [-0.95, 0.62, -0.95]]]);   // 3 crossed cards + a canopy top
const TUFT_GEO = quadGeo(vertCards(1.4, 2.1, [0, Math.PI / 2, Math.PI / 4]));
const ROCK_GEO = (() => {        // faceted boulder: an icosphere with noisy radius and flat shading
  const g = new THREE.IcosahedronGeometry(1, 1), p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const x = p.getX(i), y = p.getY(i), z = p.getZ(i), k = 0.78 + 0.4 * netRand(Math.round(x * 400), Math.round(y * 400), Math.round(z * 400)); p.setXYZ(i, x * k, y * k, z * k); }
  g.computeVertexNormals(); return g;
})();
let bushMat = null, tuftMat = null, groundMat = null, rockMat = null;       // created on first use
const vegMats = () => {
  if (!bushMat) {
    bushMat = new THREE.MeshLambertMaterial({ map: makeBushTexture(), alphaTest: 0.5, side: THREE.DoubleSide });
    tuftMat = new THREE.MeshLambertMaterial({ map: makeTuftTexture(), alphaTest: 0.45, side: THREE.DoubleSide });
    groundMat = new THREE.MeshLambertMaterial({ map: makeGroundTexture(), vertexColors: true });
    rockMat = new THREE.MeshLambertMaterial({ color: 0xffffff, flatShading: true });
  }
};
const BUSH_TINTS = [0xffffff, 0xeaf3dc, 0xd9ecc4, 0xf4f1cc, 0xcfe2b8, 0xe4f0d0, 0xc2d9a8, 0xf0f6e0];   // multiply the leaf texture: no two bushes look the same
const TUFT_TINTS = [0xffffff, 0xeef3d4, 0xdfe9b8, 0xf6efc0, 0xd0e0a8];
const ROCK_GREYS = [0x8c8c84, 0x77776f, 0x9a968a, 0x6d6f6a, 0x857d70];
const FIELD_TILE = 26;           // metres of ground per texture repeat
function fieldGroundGeo(rects, x0, x1, z0, z1) {   // ONE merged mesh for every field in a chunk, with soft per-vertex tone (greens / dry straw) so fields never look tiled
  const pos = [], uv = [], col = [], idx = [];
  for (const r of rects) {
    const a0 = Math.max(r.x0, x0), a1 = Math.min(r.x1, x1), b0 = Math.max(r.z0, z0), b1 = Math.min(r.z1, z1);
    if (a1 - a0 < 0.5 || b1 - b0 < 0.5) continue;
    const nx = Math.max(1, Math.ceil((a1 - a0) / 22)), nz = Math.max(1, Math.ceil((b1 - b0) / 22)), base = pos.length / 3;
    for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
      const x = a0 + (a1 - a0) * i / nx, z = b0 + (b1 - b0) * j / nz;
      const n = netNoise(x / 45 + 11, z / 45 - 5), m = netNoise(x / 13, z / 13 + 8), dry = smooth01((n - 0.52) / 0.2), b = 0.74 + 0.5 * m;
      pos.push(x, -0.1, z); uv.push(x / FIELD_TILE, z / FIELD_TILE);
      col.push(b * (1 + 0.28 * dry), b * (1 - 0.02 * dry), b * (1 - 0.32 * dry));
    }
    for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) { const p = base + j * (nx + 1) + i, q = p + nx + 1; idx.push(p, q, p + 1, p + 1, q, q + 1); }
  }
  if (!idx.length) return null;
  const g = new THREE.BufferGeometry(), nor = new Float32Array(pos.length); for (let i = 1; i < nor.length; i += 3) nor[i] = 1;
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  return g;
}
const fieldCache = new Map();
function fieldItems(r) {         // bushes in clusters, grass clumps, boulders, palms: built on demand, only the 48 most recent fields are kept
  const key = r.x0 + ',' + r.z0;
  let it = fieldCache.get(key);
  if (it) return it;
  const R = rngFrom(r.seed * 7 + 3), w = r.x1 - r.x0, d = r.z1 - r.z0, area = w * d, mob = IS_MOBILE ? 0.5 : 1;
  it = { bushes: [], tufts: [], rocks: [], trees: [] };
  const pick = a => a[Math.floor(R() * a.length)];
  const inside = (x, z, m) => [Math.max(r.x0 + m, Math.min(r.x1 - m, x)), Math.max(r.z0 + m, Math.min(r.z1 - m, z))];
  const bush = (x, z, s) => it.bushes.push({ x, y: -0.1, z, ry: R() * 6.28, sx: s * (1 + R() * 0.3), sy: s * (0.7 + R() * 0.5), sz: s * (1 + R() * 0.3), color: pick(BUSH_TINTS) });
  for (let c = Math.max(1, Math.round(area / 1500 * (0.5 + R()) * mob)); c > 0; c--) {      // bush clusters of different size and spread
    const cx0 = r.x0 + 3 + R() * (w - 6), cz0 = r.z0 + 3 + R() * (d - 6), rad = 3 + R() * 7, cnt = Math.round((2 + R() * 6) * mob) + 1;
    for (let k = 0; k < cnt; k++) { const a = R() * 6.283, rr = rad * Math.sqrt(R()), [x, z] = inside(cx0 + Math.cos(a) * rr, cz0 + Math.sin(a) * rr, 1.5); bush(x, z, 0.9 + R() * 1.5 * (1 - rr / (rad * 1.5))); }
  }
  for (let k = Math.round(area / 1800 * mob * (0.4 + R())); k > 0; k--) { const [x, z] = inside(r.x0 + R() * w, r.z0 + R() * d, 1.5); bush(x, z, 0.7 + R() * 1.1); }
  const tuft = (x, z) => { const s = 0.3 + R() * 0.45; it.tufts.push({ x, y: -0.1, z, ry: R() * 6.28, sx: s, sy: s * (0.9 + R() * 0.35), sz: s, color: pick(TUFT_TINTS) }); };
  for (let c = Math.round(area / (IS_MOBILE ? 520 : 260)); c > 0; c--) {                       // grass grows in clumps, not evenly
    const cx0 = r.x0 + R() * w, cz0 = r.z0 + R() * d, cnt = 3 + Math.floor(R() * 5), rad = 1.2 + R() * 2.4;
    for (let k = 0; k < cnt; k++) { const a = R() * 6.283, rr = rad * Math.sqrt(R()); const [x, z] = inside(cx0 + Math.cos(a) * rr, cz0 + Math.sin(a) * rr, 0.5); tuft(x, z); }
  }
  for (let k = Math.round(area / 3500 * (0.3 + R() * 1.4)); k > 0; k--) {
    const s = 0.6 + R() * 1.3;
    it.rocks.push({ x: r.x0 + 2 + R() * (w - 4), y: s * 0.3 - 0.12, z: r.z0 + 2 + R() * (d - 4), ry: R() * 6.28, sx: s * (0.8 + R() * 0.7), sy: s * (0.5 + R() * 0.4), sz: s * (0.8 + R() * 0.7), color: pick(ROCK_GREYS) });
  }
  for (let k = Math.round(area / 1500 * (0.3 + R() * 1.3)); k > 0; k--)                        // a few palms standing in the fields
    it.trees.push({ x: r.x0 + 5 + R() * (w - 10), z: r.z0 + 5 + R() * (d - 10), type: R() < 0.5 ? 0 : 1, s: 0.75 + R() * 0.5, rot: R() * 6.28, tr: 0.9 + R() * 0.14, tg: 0.92 + R() * 0.14, tb: 0.88 + R() * 0.16 });
  { const onTram = o => XD.tramDist(o.x, o.z) < XD.TRAM.BALLAST + 8;   // nothing grows on a tram line
    it.bushes = it.bushes.filter(o => !onTram(o)); it.tufts = it.tufts.filter(o => !onTram(o)); it.rocks = it.rocks.filter(o => !onTram(o)); it.trees = it.trees.filter(o => !onTram(o)); }
  fieldCache.set(key, it);
  if (fieldCache.size > 48) fieldCache.delete(fieldCache.keys().next().value);
  return it;
}
const wildFinal = new Set(), wildRectCache = new Map();
function fieldRectsIn(x0, x1, z0, z1) {    // closed-road fields + wild blocks overlapping the box
  const out = [];
  for (const r of fieldRects) if (r.x1 > x0 && r.x0 < x1 && r.z1 > z0 && r.z0 < z1) out.push(r);
  if (!wildBlocks.size) return out;
  for (let bi = Math.floor(x0 / ROAD_SPACING), be = Math.floor(x1 / ROAD_SPACING); bi <= be; bi++)
    for (let bj = Math.floor(z0 / ROAD_SPACING), bf = Math.floor(z1 / ROAD_SPACING); bj <= bf; bj++) {
      if (bi < -BLOCK_N || bi >= BLOCK_N || bj < -BLOCK_N || bj >= BLOCK_N) continue;
      const k = blockIndex(bi, bj);
      if (!wildBlocks.has(k)) continue;
      infillAt(bi, bj);
      if (!wildFinal.has(k)) continue;
      let r = wildRectCache.get(k);
      if (!r) { const [a0, a1] = blockSpan(bi * ROAD_SPACING + 105), [c0, c1] = blockSpan(bj * ROAD_SPACING + 105); wildRectCache.set(k, r = { x0: a0, x1: a1, z0: c0, z1: c1, seed: k * 31 + 7 }); }
      if (r.x1 > x0 && r.x0 < x1 && r.z1 > z0 && r.z0 < z1) out.push(r);
    }
  return out;
}

// ---- random street objects: cars, cones, drums, bins, kiosks, bushes. Dense in some stretches, absent in others. ----
const CAR_COLORS = [0xb33a3a, 0x2f5d8a, 0xd8d8d0, 0x333a3f, 0xe0b43a, 0x4c7a4b, 0x8a8f94, 0xc9702b, 0x6a3f7a];
const DRUM_COLORS = [0x2e5aa8, 0xb23a2a, 0x3a7a4a, 0x8a8f94, 0xc99a2a];
const KIOSK_COLORS = [0xd5b46e, 0x4f8fb5, 0xc4563f, 0x6aa36b, 0xe0c24a, 0x9b6bb0];
function addRoadsideProps(cx, cz, box, L) {
  return;   // roads and walkways are kept clear: no parked cars, cones, drums, bins, kiosks or bushes scattered about
  const xMin = cx * CHUNK_SIZE, zMin = cz * CHUNK_SIZE, STEP = 6;
  for (const rAxis of ['x', 'z']) {
    const aLo = rAxis === 'x' ? xMin : zMin, qLo = rAxis === 'x' ? zMin : xMin;
    for (let gi = Math.ceil((aLo - 44) / ROAD_SPACING); gi * ROAD_SPACING <= aLo + CHUNK_SIZE + 44; gi++) {
      if (gi < NET_LO || gi > NET_HI) continue;
      const g = gi * ROAD_SPACING, fa = furnitureAlong(g, qLo - 12, qLo + CHUNK_SIZE + 12, rAxis);
      for (let n = 0, nMax = Math.ceil(CHUNK_SIZE / STEP); n < nMax; n++) {
        const q0 = qLo + n * STEP;
        for (const side of [-1, 1]) {
          const px = rAxis === 'x' ? g : q0, pz = rAxis === 'x' ? q0 : g;
          const dens = 0.012 + 0.17 * smooth01((netNoise(px / 210 + 31.7, pz / 210 - 12.3) - 0.38) / 0.30);   // clustered, patchy
          if (treeHash(g * 0.37 + side * 3.1, q0, rAxis === 'x' ? 51 : 52) > dens) continue;
          const q = q0 + treeHash(q0, g, 53) * STEP;
          if (Math.abs(q - Math.round(q / ROAD_SPACING) * ROAD_SPACING) < AVE_HALF + 16) continue;     // keep junctions clear
          if (!roadLive(rAxis, gi, q, 8)) continue;
          if (fa.poles.some(p => Math.abs(p - q) < 4) || fa.stops.some(p => Math.abs(p - q) < SHELTER_LEN / 2 + 8)) continue;
          const t = treeHash(q, g, 54), h2 = k => treeHash(q, g + side, 60 + k);
          const at = (off, al) => rAxis === 'x' ? [g + side * off, al] : [al, g + side * off];
          const dim = (len, wid) => rAxis === 'x' ? [wid, len] : [len, wid];
          if (t < 0.26) {                                              // car parked in the kerb lane
            const col = CAR_COLORS[Math.floor(h2(1) * CAR_COLORS.length)], [x, z] = at(AVE_HALF - 6, q), [bw, bl] = dim(4.6, 1.95), [kw, kl] = dim(2.5, 1.75);
            registerStreetBlock(x, z, 2.8, 1.5);
            const sh = h2(2) < 0.5 ? -0.35 : 0.35, [ox, oz] = rAxis === 'x' ? [0, sh] : [sh, 0];
            box(bw, 0.9, bl, col, x, 0.35, z); box(kw, 0.78, kl, 0x2d3b45, x + ox, 1.25, z + oz);
            for (const a of [-1.45, 1.45]) for (const b of [-1, 1]) { const [wx, wz] = rAxis === 'x' ? [x + b * 0.98, z + a] : [x + a, z + b * 0.98], [ww, wl] = dim(0.8, 0.36); box(ww, 0.8, wl, 0x16181b, wx, 0, wz); }
          } else if (t < 0.40) {                                       // a few traffic cones
            for (let k = 0, m = 2 + Math.floor(h2(3) * 3); k < m; k++) { const [x, z] = at(AVE_HALF - 2.2 - h2(4 + k) * 1.2, q + k * 2.4); registerStreetBlock(x,z,0.65,0.65); L.cones.push({ x, y: 0, z, sx: 1, sy: 1, sz: 1, color: 0xff6a1a }); }
          } else if (t < 0.52) {                                       // oil drums by the building line
            for (let k = 0, m = 2 + Math.floor(h2(5) * 3); k < m; k++) { const [x, z] = at(AVE_HALF + 9 + h2(6 + k) * 1.5, q + (k - 1) * 1.1 + h2(9 + k) * 0.4); registerStreetBlock(x,z,0.8,0.8); L.drums.push({ x, y: 0, z, sx: 1, sy: 1, sz: 1, color: DRUM_COLORS[Math.floor(h2(12 + k) * DRUM_COLORS.length)] }); }
          } else if (t < 0.63) {                                       // litter bin
            const [x, z] = at(AVE_HALF + 7, q); registerStreetBlock(x,z,0.9,0.9); L.bins.push({ x, y: 0, z, sx: 1, sy: 1, sz: 1, color: h2(7) < 0.5 ? 0x3c5a45 : 0x4d5156 });
          } else if (t < 0.75) {                                       // roadside kiosk with a coloured canopy
            const [x, z] = at(AVE_HALF + 6.4, q); registerStreetBlock(x,z,2.4,2.0); const [bw, bl] = dim(3.6, 2.6), [rw, rl] = dim(4.6, 3.6);
            box(bw, 2.6, bl, 0xe6e0d2, x, 0, z); box(rw, 0.25, rl, KIOSK_COLORS[Math.floor(h2(8) * KIOSK_COLORS.length)], x, 2.6, z);
          } else {                                                     // bush clump at the edge of the walkway
            for (let k = 0, m = 1 + Math.floor(h2(10) * 3); k < m; k++) {
              const [x, z] = at(AVE_HALF + 8.4 - h2(14 + k) * 0.6, q + (k - 1) * 2.2), s = 0.9 + h2(17 + k) * 0.9;
              registerStreetBlock(x,z,1.35,1.35); L.bushes.push({ x, y: 0.05, z, ry: h2(20 + k) * 6.28, sx: s * 1.1, sy: s * 0.8, sz: s * 1.1, color: BUSH_TINTS[Math.floor(h2(23 + k) * BUSH_TINTS.length)] });
            }
          }
        }
      }
    }
  }
}

for (const d of baseDistrictDefs) {   // reserve sports complexes first so buildings avoid them
  if (d[3] !== 'sports') continue;
  const cx = d[1], cz = d[2];
  const pitch = claimOpenBlock(cx, cz, 50, 50), tennis = claimOpenBlock(cx + 135, cz + 5, 50, 50), basket = claimOpenBlock(cx - 135, cz + 8, 50, 50);
  if (!pitch || !tennis || !basket) continue;
  sportsLayout.set(d[0], {
    pitch: { cx: pitch.cx, cz: pitch.cz, s: Math.min(1, pitch.w / 100, pitch.d / 66) },
    tennis: { cx: tennis.cx, cz: tennis.cz, s: Math.min(1, tennis.w / 30, tennis.d / 74) },
    basket: { cx: basket.cx, cz: basket.cz, s: Math.min(1, basket.w / 40, basket.d / 28) }
  });
  for (const b of [pitch, tennis, basket]) amenityColliders.push({ minX: b.x0 - 1, maxX: b.x1 + 1, minZ: b.z0 - 1, maxZ: b.z1 + 1 });
}

baseDistrictDefs.forEach((d, i) => {
  const [name, cx, cz, type] = d, seed = i * 13;
  if (type === 'island') {
    for (let k = 0; k < 10; k++) makeBuilding(cx + (k % 5) * 34 - 68, cz + Math.floor(k / 5) * 45 - 18, 27, 29, 32, 'office', seed + k);
    makeBuilding(cx, cz + 90, 76, 40, 64, 'office', seed + 20);
  } else if (type === 'market') {
    for (let k = 0; k < 7; k++) {
      const sh = makeBuilding(cx + (k % 4) * 13 - 20, cz + Math.floor(k / 4) * 15, 10, 10, 4, 'market', k);
    }
    registerSign(name, cx, cz - 18, 30, 0x9a5b23);
    recordCityFacility('market', cx, cz, 78, 30, name);
  } else if (type === 'sports') {
    const L = sportsLayout.get(name);
    if (L) {
      blueprintAtWorld(L.pitch.cx, L.pitch.cz).facilities.push({ type: 'pitch', ...L.pitch });
      recordCityFacility('football', L.pitch.cx, L.pitch.cz, 92 * L.pitch.s, 58 * L.pitch.s, name + ' FOOTBALL ARENA');
      blueprintAtWorld(L.tennis.cx, L.tennis.cz).facilities.push({ type: 'tennis', ...L.tennis });
      recordCityFacility('tennis', L.tennis.cx, L.tennis.cz, 30 * L.tennis.s, 72 * L.tennis.s, 'Tennis centre');
      blueprintAtWorld(L.basket.cx, L.basket.cz).facilities.push({ type: 'basketball', ...L.basket });
      recordCityFacility('basketball', L.basket.cx, L.basket.cz, 38, 23, 'Basketball court');
    }
  } else if (type === 'civic') {
    makeBuilding(cx - 35, cz, 45, 38, 22, 'office', seed);
    makeBuilding(cx + 35, cz, 42, 36, 18, 'office', seed + 1);
    makeBuilding(cx, cz + 58, 88, 28, 8, 'mixed', seed + 2);
  } else {
    for (let k = 0; k < 14; k++) makeBuilding(cx + (k % 5) * 32 - 64, cz + Math.floor(k / 5) * 36 - 36, 15, 14, 10, 'residential', seed + k);
  }
});

// District gateways are registered further down (after the street-furniture layout), so their posts can slide clear of doorways.
// Street-name signs are generated inside each active chunk below, beside its actual roads.

const CITY_PARKING = { name: 'Public City Parking', x: 105, z: 105 };
amenityColliders.push({ minX: CITY_PARKING.x - 22, maxX: CITY_PARKING.x + 22, minZ: CITY_PARKING.z - 22, maxZ: CITY_PARKING.z + 22 });
recordCityFacility('parking', CITY_PARKING.x, CITY_PARKING.z, 42, 42, CITY_PARKING.name);
blueprintAtWorld(CITY_PARKING.x, CITY_PARKING.z).facilities.push({ type: 'parking', x: CITY_PARKING.x, z: CITY_PARKING.z });

{ // Sports centres on every 7th block (these blocks are skipped by infill)
  const reserved = amenityColliders.slice(), SPORTS_CENTRE_TARGET = 2500;
  let n = 0;
  for (let ix = -BLOCK_N; ix < BLOCK_N && n < SPORTS_CENTRE_TARGET; ix++) for (let iz = -BLOCK_N; iz < BLOCK_N && n < SPORTS_CENTRE_TARGET; iz++) {
    if (blockIndex(ix, iz) % 7 !== 0) continue;
    const [bx0, bx1] = blockSpan(ROAD_SPACING / 2 + ix * ROAD_SPACING), [bz0, bz1] = blockSpan(ROAD_SPACING / 2 + iz * ROAD_SPACING);
    const sc = Math.min(1, (bx1 - bx0) / 46, (bz1 - bz0) / 46);
    const x = (bx0 + bx1) / 2, z = (bz0 + bz1) / 2, sz = 44 * sc;
    if (overlaps(reserved, x, z, sz, sz) || overlaps(buildingColliders, x, z, sz, sz)) continue;
    const label = `SPORTS CENTRE ${String(n + 1).padStart(4, '0')}`;
    recordCityFacility('sportscomplex', x, z, sz, sz, label);
    blueprintAtWorld(x, z).facilities.push({ type: 'sportscomplex', x, z, s: sc });
    n++;
  }
}


// GRAND GARAGE NETWORK: 20 physical dealership locations, distributed across the full city.
// Every branch shares one citywide vehicle stock pool.
// Each showroom is 3x longer, 3x wider and 6x taller than the first version (42 x 30 x ~7  ->  126 x 90 x 42).
// FRONT = the -Z side (the road side): wide glass car entrance + the sign board. The block interior is 138 x 138, so it fits.
const GARAGE_W = 126, GARAGE_D = 90, GARAGE_H = 42, GARAGE_DOOR_W = 26, GARAGE_DOOR_H = 13;
const dealerShops = [];
{
  const xs = [-3675, -1155, 1365, 3885];
  const zs = [-4095, -1995, 105, 2205, 4305];
  let n = 0;
  for (const z of zs) for (const x of xs) {
    n++;
    const id = `TIL-DEALER-${String(n).padStart(2, '0')}`;
    const w = GARAGE_W, d = GARAGE_D, occupied = [...buildingColliders, ...amenityColliders];
    const offsets = [[0,0],[1,0],[-1,0],[0,1],[0,-1],[2,0],[-2,0],[0,2],[0,-2],[1,1],[-1,1],[1,-1],[-1,-1],[3,0],[-3,0],[0,3],[0,-3]];
    let sx=x, sz=z;
    for (const [ox,oz] of offsets) {
      const tx=x+ox*ROAD_SPACING, tz=z+oz*ROAD_SPACING;
      const hitsSports=cityMapFacilities.some(f=>f.type==='sportscomplex' && Math.abs(f.x-tx)<(f.w+w)/2+5 && Math.abs(f.z-tz)<(f.d+d)/2+5);
      const southRoadOpen=roadLive('z',Math.floor(tz/ROAD_SPACING),tx,8);
      const [bx0, bx1] = blockSpan(tx), [bz0, bz1] = blockSpan(tz);   // v62: the showroom must fit inside its block (blocks beside a widened tram avenue are narrower): no bus shelter or walkway ends up inside the building
      const fitsBlock = bx1 - bx0 >= w + 2 && bz1 - bz0 >= d + 2;
      if (Math.abs(tx)<CITY_HALF-80 && Math.abs(tz)<CITY_HALF-80 && southRoadOpen && fitsBlock && !overlaps(occupied,tx,tz,w,d) && !hitsSports) { sx=tx; sz=tz; break; }
    }
    const shop = { id, name: `Grand Garage ${String(n).padStart(2, '0')}`, x:sx, z:sz, w, d };
    dealerShops.push(shop);
    // Collision strips = the showroom walls (glass is solid to walk into) with a wide gap in the front wall for cars + people.
    const hw = w / 2, hd = d / 2, gap = GARAGE_DOOR_W / 2;
    amenityColliders.push(
      { minX: sx - hw, maxX: sx - hw + 1.2, minZ: sz - hd, maxZ: sz + hd },                  // left glass wall
      { minX: sx + hw - 1.2, maxX: sx + hw, minZ: sz - hd, maxZ: sz + hd },                  // right glass wall
      { minX: sx - hw, maxX: sx + hw, minZ: sz + hd - 1.2, maxZ: sz + hd },                  // back wall
      { minX: sx - hw, maxX: sx - gap, minZ: sz - hd, maxZ: sz - hd + 1.2 },                 // front wall, left of the entrance
      { minX: sx + gap, maxX: sx + hw, minZ: sz - hd, maxZ: sz - hd + 1.2 }                  // front wall, right of the entrance
    );
    recordCityFacility('dealer', sx, sz, shop.w, shop.d, shop.name);
    blueprintAtWorld(sx, sz).facilities.push({ type: 'dealer', x:sx, z:sz, id, label: shop.name });
    // Sign board on the FRONT fascia, above the car entrance, facing the road (yaw PI = text readable from the -Z side).
    registerSign('GRAND GARAGE', sx, sz - hd - 0.15, 44, 0x174c86, GARAGE_H - 7.6, 'board', 'z', { yaw: Math.PI, h: 11 });
  }
}

// 30 new-city showrooms: same building, size, colliders and sign as the original 20.
DEALER_SITES.forEach(([sx, sz], i) => {
  const n = 21 + i, hw = GARAGE_W / 2, hd = GARAGE_D / 2, gap = GARAGE_DOOR_W / 2;
  const shop = { id: `TIL-DEALER-${n}`, name: `Grand Garage ${n}`, x: sx, z: sz, w: GARAGE_W, d: GARAGE_D, newCity: true };
  dealerShops.push(shop);
  for (const [a, b, c, d] of [[-hw, -hw + 1.2, -hd, hd], [hw - 1.2, hw, -hd, hd], [-hw, hw, hd - 1.2, hd], [-hw, -gap, -hd, -hd + 1.2], [gap, hw, -hd, -hd + 1.2]])
    amenityColliders.push({ minX: sx + a, maxX: sx + b, minZ: sz + c, maxZ: sz + d });
  recordCityFacility('dealer', sx, sz, shop.w, shop.d, shop.name);
});
// The new city is filled with the SAME buildings as the old city (designBuilding + emitBuilding: size, height, colours, entrance).
function emitNewCityBuildings(cx, cz, entry, job) {
  if (EXP.chunkMode(cx, cz) !== 'full') return;
  for (const lot of expLots(cx, cz)) {
    if (!expBuilt(lot.type)) continue;
    job(() => {
      const boxes = [];
      for (const c of expCells(lot)) {
        const spec = designBuilding(c.x, c.z, c.w, c.d, c.kind, c.seed, c.face);
        emitBuilding(spec, entry.group, entry, boxes);
        entry.exp?.colliders.push({ minX: spec.minX, maxX: spec.maxX, minZ: spec.minZ, maxZ: spec.maxZ, bld: 1 });
      }
      batch(boxes, UNIT_BOX, instMat, entry.group, true);
    });
  }
}
function emitNewCityShowrooms(cx, cz, entry, job) {
  for (const shop of dealerShops) {
    if (!shop.newCity || Math.floor(shop.x / CHUNK_SIZE) !== cx || Math.floor(shop.z / CHUNK_SIZE) !== cz) continue;
    job(() => {
      const boxes = [], box = (w, h, d, color, x, y, z) => boxes.push({ x, y: y + h / 2, z, sx: w, sy: h, sz: d, color });
      buildGrandGarage(shop, box, entry.group);
      batch(boxes, UNIT_BOX, instMat, entry.group, true);
      const tex = makeCompactSignTexture('GRAND GARAGE', 0x174c86), m = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      entry.disposables.push(tex, m);
      const board = new THREE.Mesh(UNIT_PLANE_XY, m);
      board.scale.set(44, 11, 1); board.rotation.y = Math.PI; board.position.set(shop.x, GARAGE_H - 7.6, shop.z - GARAGE_D / 2 - 0.15); entry.group.add(board);
    });
  }
}

function nearestDistrictFor(x, z) {
  let best = districtDefs[0], bestD = Infinity;
  for (const d of districtDefs) { const q = (x - d[1]) ** 2 + (z - d[2]) ** 2; if (q < bestD) { bestD = q; best = d; } }
  return best;
}

// ============================================================================
// INFILL BUILDINGS: computed on demand per block (22k blocks never stored up front)
// ============================================================================
const detailedBlocks = new Set();   // blocks already covered by detailed buildings / parking
for (const c of [...buildingColliders, amenityColliders[amenityColliders.length - 1]])
  for (let bi = Math.floor(c.minX / ROAD_SPACING); bi <= Math.floor(c.maxX / ROAD_SPACING); bi++)
    for (let bj = Math.floor(c.minZ / ROAD_SPACING); bj <= Math.floor(c.maxZ / ROAD_SPACING); bj++) detailedBlocks.add(blockIndex(bi, bj));
for (const d of dealerShops) detailedBlocks.add(blockIndex(Math.floor(d.x / ROAD_SPACING), Math.floor(d.z / ROAD_SPACING)));

const infillCache = new Map();
const markWild = k => { if (!wildBlocks.has(k)) return false; wildFinal.add(k); return true; };   // block given back to nature: no tower
function infillAt(bi, bj) {
  if (bi < -BLOCK_N || bi >= BLOCK_N || bj < -BLOCK_N || bj >= BLOCK_N) return null;
  const k = blockIndex(bi, bj);
  let r = infillCache.get(k);
  if (r !== undefined) return r;
  r = null;
  const gx = bi * ROAD_SPACING + ROAD_SPACING / 2, gz = bj * ROAD_SPACING + ROAD_SPACING / 2;
  if (k % 7 !== 0 && !detailedBlocks.has(k) && !claimedBlocks.has(bi + ',' + bj) &&
      !baseDistrictDefs.some(d => Math.hypot(gx - d[1], gz - d[2]) < 105) && !markWild(k)) {
    const R = rngFrom(k * 7919 + 13), roll = R();
    const kind = roll < 0.2 ? 'office' : roll < 0.55 ? 'apartment' : roll < 0.7 ? 'mixed' : roll < 0.82 ? 'residential' : roll < 0.9 ? 'tenement' : roll < 0.96 ? 'shop' : 'duplex';
    const [x0, x1] = blockSpan(gx), [z0, z1] = blockSpan(gz);
    const maxW = x1 - x0 - 4, maxD = z1 - z0 - 4;                       // 134 x 134: roughly 2.0-3.0x the old footprints
    const w = maxW * (0.68 + R() * 0.32), d = maxD * (0.68 + R() * 0.32);
    const x = (x0 + x1) / 2 + (R() - 0.5) * (maxW - w), z = (z0 + z1) / 2 + (R() - 0.5) * (maxD - d);
    r = designBuilding(x, z, w, d, kind, k);
  }
  infillCache.set(k, r);
  return r;
}


// ============================================================================
// ADDRESS REGISTRY: every building (detailed or infill) has a registered address, worked out deterministically from its spec:
// district (nearest), street (the avenue its entrance faces), house number (position along that street, odd/even by side),
// building type, and 20-500 apartments scaled by its volume. Nothing is stored up front; entries are cached when first asked for.
// ============================================================================
const ADDR_KIND_LABEL = { office: 'Office tower', apartment: 'Apartment tower', mixed: 'Mixed-use tower', residential: 'Residential tower', tenement: 'Residential block', shop: 'Retail building', duplex: 'Duplex block', market: 'Market building' };
const PERIMETER_FALLBACK = XD.PERIMETER_NAME;
const addrCache = new Map(), streetNumbers = new Map();   // streetNumbers: street key -> Map(building key -> house number)
const bKey = b => Math.round(b.x * 10) + ',' + Math.round(b.z * 10);
function streetOfBuilding(b) {   // which road (axis, index) the entrance faces, and where along it the building stands
  const bI = Math.floor(b.x / ROAD_SPACING), bJ = Math.floor(b.z / ROAD_SPACING), face = b.door.face;
  const axis = face < 2 ? 'z' : 'x', idx = face === 0 ? bJ + 1 : face === 1 ? bJ : face === 2 ? bI + 1 : bI, along = face < 2 ? b.x : b.z;
  const part = Math.floor(along / ROAD_SPACING) + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0;
  return { axis, idx, along, part, key: axis + idx + ':' + part };
}
function numberStreet(st) {   // number every building on one named street 1, 2, 3 ... in order along it (no gaps, no repeats)
  const list = [], seen = new Set(), lo = st.part === 0 ? 0 : STREET_SPLIT_BLOCKS, hi = st.part === 0 ? STREET_SPLIT_BLOCKS - 1 : 2 * BLOCK_N - 1;
  const add = b => { if (!b) return; const k = bKey(b); if (seen.has(k)) return; const o = streetOfBuilding(b); if (o.key !== st.key) return; seen.add(k); list.push({ k, along: o.along, side: b.door.face & 1 }); };
  for (let seg = lo; seg <= hi; seg++) {
    const sI = seg - BLOCK_N;                                   // block index along the street
    for (const side of [-1, 0]) add(st.axis === 'z' ? infillAt(sI, st.idx + side) : infillAt(st.idx + side, sI));
  }
  for (const b of cityMapSpecs) add(b);                         // the hand-placed district buildings
  list.sort((a, b) => a.along - b.along || a.side - b.side || (a.k < b.k ? -1 : 1));
  const m = new Map(); list.forEach((e, i) => m.set(e.k, i + 1));
  streetNumbers.set(st.key, m);
  return m;
}
const outsideOld = (x, z) => Math.abs(x) > CITY_HALF || Math.abs(z) > CITY_HALF;   // true = in the new city (or on the ring road)
const expSpecCache = new Map();
function expSpecOf(a) {   // building spec of a new-city address (the very same designBuilding call that draws it)
  if (!a || !a.cell) return null;
  const c = a.cell, key = bKey(c); let sp = expSpecCache.get(key);
  if (!sp) { sp = designBuilding(c.x, c.z, c.w, c.d, c.kind, c.seed, c.face); if (expSpecCache.size > 600) expSpecCache.clear(); expSpecCache.set(key, sp); }
  return sp;
}
const expBuildingNear = (x, z, margin = 2) => expSpecOf(XD.buildingAt(x, z, margin));
function buildingAddress(b) {
  const key = bKey(b);
  let a = addrCache.get(key);
  if (a) return a;
  if (outsideOld(b.x, b.z)) {   // new city: number along the named road the building faces (expansion-data.js), 1, 2, 3 ... per street
    const e = XD.addressOfBuilding(b.x, b.z) || { number: 1, street: PERIMETER_FALLBACK, district: 'Outer Lagos' };
    const R = rngFrom(Math.imul(Math.round(b.x * 10) + 31, 73856093) ^ Math.imul(Math.round(b.z * 10) + 57, 19349663));
    const vol = b.w * b.d * b.floors, t = Math.max(0, Math.min(1, vol / 700000));
    const apartments = Math.max(20, Math.min(500, Math.round((20 + 480 * Math.pow(t, 0.7)) * (0.92 + 0.16 * R()))));
    a = { district: e.district, street: e.street, number: e.number, kind: b.kind, kindLabel: ADDR_KIND_LABEL[b.kind] || 'Building', floors: b.floors, apartments };
    addrCache.set(key, a); return a;
  }
  const st = streetOfBuilding(b);
  const nums = streetNumbers.get(st.key) || numberStreet(st);
  const R = rngFrom(Math.imul(Math.round(b.x * 10) + 31, 73856093) ^ Math.imul(Math.round(b.z * 10) + 57, 19349663));
  const vol = b.w * b.d * b.floors, t = Math.max(0, Math.min(1, vol / 700000));
  const apartments = Math.max(20, Math.min(500, Math.round((20 + 480 * Math.pow(t, 0.7)) * (0.92 + 0.16 * R()))));
  a = { district: nearestDistrictFor(b.x, b.z)[0], street: streetName(st.axis, st.idx, st.part), number: nums.get(key) || 1, kind: b.kind, kindLabel: ADDR_KIND_LABEL[b.kind] || 'Building', floors: b.floors, apartments };
  addrCache.set(key, a);
  return a;
}
const apartmentNumber = (a, i) => i + 1;   // apartments are numbered 1..N in every building, no gaps
function entrancePoint(b, lo) {   // world point on the entrance apron (lo = distance out from the wall)
  const D = b.door, hw = (b.w + 4) / 2, hd = (b.d + 4) / 2, off = D.off;
  return D.face === 0 ? [b.x + off, b.z + hd + lo] : D.face === 1 ? [b.x - off, b.z - hd - lo] : D.face === 2 ? [b.x + hw + lo, b.z - off] : [b.x - hw - lo, b.z + off];
}

// ---- bottom mini-window shown only when the player stands right at a building door ----
const entranceEl = document.createElement('div');
entranceEl.id = 'entranceWindow';
document.head.insertAdjacentHTML('beforeend', `<style>
#entranceWindow{position:fixed;left:50%;bottom:58px;transform:translate(-50%,16px);width:min(460px,calc(100vw - 20px));box-sizing:border-box;padding:12px 14px;border-radius:16px;background:rgba(32,183,101,.20);color:#fff;text-shadow:0 1px 2px rgba(0,40,15,.9);border:1px solid rgba(150,255,190,.45);box-shadow:0 8px 24px rgba(0,0,0,.18);backdrop-filter:blur(4px);-webkit-backdrop-filter:blur(4px);font:12px/1.35 "DM Sans",system-ui,sans-serif;z-index:900;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s}
#entranceWindow.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#entranceWindow .ew-x{position:absolute;top:8px;right:8px;width:26px;height:26px;border:0;border-radius:50%;background:rgba(0,40,15,.45);color:#fff;font:700 15px/26px system-ui,sans-serif;text-align:center;cursor:pointer;padding:0;text-shadow:none}
#entranceWindow .ew-eyebrow{font-size:9px;font-weight:800;letter-spacing:1.6px;color:#d4ffe2}
#entranceWindow .ew-title{font-size:16px;font-weight:800;margin:2px 30px 6px 0}
#entranceWindow .ew-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}
#entranceWindow .ew-grid span{color:#d4ffe2;font-size:10px;display:block}
#entranceWindow .ew-grid b{font-size:12px}
#entranceWindow .ew-list{margin-top:6px;max-height:84px;overflow-y:auto;display:flex;flex-wrap:wrap;gap:4px;touch-action:pan-y}
#entranceWindow .ew-list i{cursor:pointer;font-style:normal;font-size:10px;font-weight:700;padding:2px 6px;border-radius:6px;background:rgba(255,255,255,.22);color:#fff}
#entranceWindow .ew-list i.sel{background:#14a35a;color:#fff}
#entranceWindow .ew-buy{width:100%;margin-top:8px;border:0;border-radius:10px;padding:10px;background:#14a35a;color:#fff;font:inherit;font-weight:800;font-size:13px;cursor:pointer;text-shadow:none}
#entranceWindow .ew-buy:disabled{background:rgba(255,255,255,.2);color:#e6fff0;cursor:default}
@media(max-width:700px){#entranceWindow{bottom:176px;font-size:11px}}
</style>`);
document.body.appendChild(entranceEl);
const APARTMENT_PRICE = 5000;   // naira, every apartment
let ownedApartments = {};
try { ownedApartments = JSON.parse(localStorage.getItem('til-apartments') || '{}') || {}; } catch (e) { ownedApartments = {}; }
const addrKey = a => a.district + '|' + a.street + '|' + a.number;
function apartmentInstanceId(a, n) { return `${addrKey(a)}|${n}`; }
function isCloudApartmentOwned(a, n) {
  const rows = window.tilPlayerData?.apartments || [];
  const instanceId = apartmentInstanceId(a, n);
  return rows.some(r => r.ownership_status === 'owned' && r.property_instance_id === instanceId);
}
function availableApartments(a) {
  const owned = ownedApartments[addrKey(a)] || [], all = [];
  for (let i = 0; i < a.apartments; i++) {
    const n = apartmentNumber(a, i);
    if (!owned.includes(n) && !isCloudApartmentOwned(a, n)) all.push(n);
  }
  return all;
}
let entranceShownKey = null, entranceDismissed = null, entranceAddr = null, entranceSel = null;
const naira = n => '₦' + n.toLocaleString('en-US');
window.addEventListener('til-player-data-loaded', () => {
  if (entranceAddr) renderEntrance();
});
function hideEntrance() { entranceEl.classList.remove('show'); entranceShownKey = null; entranceAddr = null; entranceSel = null; }
function renderEntrance() {
  const a = entranceAddr, list = availableApartments(a);
  entranceEl.innerHTML = `<button class="ew-x" type="button" aria-label="Close">✕</button><div class="ew-eyebrow">BUILDING ENTRANCE</div><div class="ew-title">${a.number} ${a.street}</div>
    <div class="ew-grid"><div><span>District</span><b>${a.district}</b></div><div><span>Building type</span><b>${a.kindLabel}</b></div>
    <div><span>House number</span><b>${a.number}</b></div><div><span>Total apartments</span><b>${a.apartments} (${a.floors} floors)</b></div>
    <div><span>Available to buy</span><b>${list.length}</b></div><div><span>Price per apartment</span><b>${naira(APARTMENT_PRICE)}</b></div></div>
    <div class="ew-eyebrow" style="margin-top:8px">SELECT YOUR APARTMENT NUMBER</div>
    <div class="ew-list">${list.map(n => `<i data-n="${n}"${n === entranceSel ? ' class="sel"' : ''}>${n}</i>`).join('')}</div>
    <button class="ew-buy" ${entranceSel === null ? 'disabled' : ''}>${entranceSel === null ? 'Select an apartment to buy' : `Buy apartment ${entranceSel} · ${naira(APARTMENT_PRICE)}`}</button>`;
}
entranceEl.addEventListener('click', e => {
  if (!entranceAddr) return;
  if (e.target.closest('.ew-x')) { entranceDismissed = entranceShownKey; hideEntrance(); return; }   // stays closed until the player walks away and comes back
  const chip = e.target.closest('i[data-n]');
  if (chip) { entranceSel = +chip.dataset.n; renderEntrance(); const sel = entranceEl.querySelector('.ew-list i.sel'); if (sel) sel.scrollIntoView({ block: 'nearest' }); return; }
  if (e.target.closest('.ew-buy') && entranceSel !== null) {
    // Signed-in purchases must be confirmed by a trusted server function. Never
    // grant cloud property ownership by changing browser storage alone.
    if (window.tilGetUserId?.()) {
      toast('Online apartment purchases are being connected securely. No money was taken.');
      return;
    }
    const k = addrKey(entranceAddr), bought = entranceSel;
    (ownedApartments[k] = ownedApartments[k] || []).push(bought);
    try { localStorage.setItem('til-apartments', JSON.stringify(ownedApartments)); } catch (err) {}
    entranceSel = null; renderEntrance();
    toast(`Apartment ${bought} at No. ${entranceAddr.number} ${entranceAddr.street} is yours · ${naira(APARTMENT_PRICE)}`);
  }
});
const ENTRANCE_SHOW = 6, ENTRANCE_HIDE = 9;   // metres from the door: must be right at it to appear, a small step away to vanish
function updateEntranceWindow() {
  if (activeVehicle) { hideEntrance(); return; }
  const px = player.position.x, pz = player.position.z, bi0 = Math.floor(px / ROAD_SPACING), bj0 = Math.floor(pz / ROAD_SPACING);
  let best = null, bd = Infinity;
  const test = b => { if (!b) return; const [ex, ez] = entrancePoint(b, 2), d = Math.hypot(px - ex, pz - ez); if (d < bd) { bd = d; best = b; } };
  for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) test(infillAt(bi0 + i, bj0 + j));
  for (const b of cityMapSpecs) if (Math.abs(b.x - px) < 260 && Math.abs(b.z - pz) < 260) test(b);
  if (outsideOld(px, pz)) for (const [ox, oz] of [[0, 0], [0, 14], [0, -14], [14, 0], [-14, 0]]) test(expBuildingNear(px + ox, pz + oz, 14));   // new-city buildings
  if (!best || bd > (entranceShownKey ? ENTRANCE_HIDE : ENTRANCE_SHOW)) {
    if (entranceShownKey) hideEntrance();
    if (!best || bd > ENTRANCE_HIDE) entranceDismissed = null;   // walked away: the window may appear again next time
    return;
  }
  const key = bKey(best);
  if (key === entranceShownKey || key === entranceDismissed) return;
  entranceShownKey = key; entranceAddr = buildingAddress(best); entranceSel = null;
  renderEntrance();
  entranceEl.classList.add('show');
}

const CELL = 64, detailGrid = new Map();
const STREET_BLOCK_CELL = 24, streetBlockGrid = new Map();
const poleSeen = new Set();
function registerPole(x, z) {   // street-light and bus-sign poles are solid (once per pole, even when a chunk is rebuilt)
  const k = Math.round(x * 4) + ',' + Math.round(z * 4);
  if (poleSeen.has(k)) return;
  poleSeen.add(k); registerStreetBlock(x, z, 0.45, 0.45);
}
function registerStreetBlock(x, z, rx, rz) {
  const b = { minX: x-rx, maxX: x+rx, minZ: z-rz, maxZ: z+rz };
  for (let gx=Math.floor(b.minX/STREET_BLOCK_CELL); gx<=Math.floor(b.maxX/STREET_BLOCK_CELL); gx++)
    for (let gz=Math.floor(b.minZ/STREET_BLOCK_CELL); gz<=Math.floor(b.maxZ/STREET_BLOCK_CELL); gz++) { const k=gx+','+gz; let a=streetBlockGrid.get(k); if(!a) streetBlockGrid.set(k,a=[]); a.push(b); }
}
for (const b of buildingColliders)
  for (let cx = Math.floor(b.minX / CELL); cx <= Math.floor(b.maxX / CELL); cx++)
    for (let cz = Math.floor(b.minZ / CELL); cz <= Math.floor(b.maxZ / CELL); cz++) {
      const k = cx + ',' + cz; let l = detailGrid.get(k);
      if (!l) detailGrid.set(k, l = []);
      l.push(b);
    }
function collidesWithBuilding(x, z) {
  const r = infillAt(Math.floor(x / ROAD_SPACING), Math.floor(z / ROAD_SPACING));
  if (r && x > r.minX && x < r.maxX && z > r.minZ && z < r.maxZ) return true;
  const list = detailGrid.get(Math.floor(x / CELL) + ',' + Math.floor(z / CELL));
  if (list) for (const b of list) if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
  const nearby = streetBlockGrid.get(Math.floor(x/STREET_BLOCK_CELL)+','+Math.floor(z/STREET_BLOCK_CELL));
  if (nearby) for (const b of nearby) if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
  for (const b of amenityColliders) if (x > b.minX && x < b.maxX && z > b.minZ && z < b.maxZ) return true;
  return false;
}

// ============================================================================
// PER-CHUNK TREES (deterministic from treeHash, same layout as before, nothing stored)
// ============================================================================
function treeOnRoad(x, z, margin = 3.4) {
  const gx = Math.max(-5040, Math.min(5040, Math.round(x / ROAD_SPACING) * ROAD_SPACING));
  const gz = Math.max(-5040, Math.min(5040, Math.round(z / ROAD_SPACING) * ROAD_SPACING));
  return Math.abs(x - gx) < aveHalfG(gx) + margin || Math.abs(z - gz) < aveHalfG(gz) + margin;
}
function chunkTrees(cx, cz) {
  // Trees stand on the HOUSE side of the red walkway (TREE_LINE from the road edge), never on the walkway itself,
  // and keep clear of the crossing-road corners, lamp poles and bus shelters.
  const out = [], lo = [cx * CHUNK_SIZE, cz * CHUNK_SIZE];
  for (const axis of ['z', 'x']) {
    const aLo = axis === 'z' ? lo[0] : lo[1], qLo = axis === 'z' ? lo[1] : lo[0];
    for (let g = Math.ceil((aLo - 44) / ROAD_SPACING) * ROAD_SPACING; g <= aLo + CHUNK_SIZE + 44; g += ROAD_SPACING) {
      if (g < -5180 || g > 5180) continue;
      const half = aveHalfG(g), SP = 10;
      const rAxis = axis === 'z' ? 'x' : 'z', gI = Math.round(g / ROAD_SPACING);
      const fa = furnitureAlong(g, qLo - 12, qLo + CHUNK_SIZE + 12, rAxis);
      for (const side of [-1, 1]) {
        const q0 = -5140 + (side > 0 ? SP / 2 : 0);
        for (let n = Math.max(0, Math.floor((qLo - 2 - q0) / SP)), nMax = Math.ceil((qLo + CHUNK_SIZE + 2 - q0) / SP); n <= nMax; n++) {
          const q = q0 + n * SP;
          if (q > 5140) break;
          const jq = q + (treeHash(g, q, 11 + side) - 0.5) * 1.6;
          const off = g + side * (half + TREE_LINE + treeHash(q, g, 13) * 0.4);
          const x = axis === 'z' ? off : jq, z = axis === 'z' ? jq : off;
          if (Math.floor(x / CHUNK_SIZE) !== cx || Math.floor(z / CHUNK_SIZE) !== cz) continue;
          if (doorBlockedAt(x, z, 1.8)) continue;                                   // tree would stand in a building / garage doorway: removed
          if (XD.tramDist(x, z) < XD.TRAM.BALLAST + 8) continue;                     // nothing grows on a tram line
          const gc = Math.round(jq / ROAD_SPACING) * ROAD_SPACING;                // nearest crossing avenue
          if (Math.abs(jq - gc) < roadHalfAt(gc) + CORNER_PAD) continue;           // keep the corner walkways clear
          if (!roadLive(rAxis, gI, jq, 7)) continue;                                // no roadside trees along closed roads
          if (fa.poles.some(p => Math.abs(p - jq) < 4) || fa.stops.some(p => Math.abs(p - jq) < SHELTER_LEN / 2 + 5.5)) continue;
          if (IS_MOBILE && treeHash(x, z, 21) < 0.5) continue;   // half density on phones
          out.push({
            x, z, type: Math.floor(treeHash(x, z) * 2) % 2,
            s: (0.8 + treeHash(x, z, 9) * 0.35) * (0.88 + treeHash(x, z, 3) * 0.28),
            rot: treeHash(x, z, 4) * Math.PI * 2,
            tr: 0.9 + treeHash(x, z, 5) * 0.14, tg: 0.92 + treeHash(x, z, 6) * 0.14, tb: 0.88 + treeHash(x, z, 7) * 0.16
          });
        }
      }
    }
  }
  for (const r of fieldRectsIn(lo[0], lo[0] + CHUNK_SIZE, lo[1], lo[1] + CHUNK_SIZE))   // palms standing in the green fields
    for (const t of fieldItems(r).trees) {
      if (t.x < lo[0] || t.x >= lo[0] + CHUNK_SIZE || t.z < lo[1] || t.z >= lo[1] + CHUNK_SIZE) continue;
      if (IS_MOBILE && treeHash(t.x, t.z, 21) < 0.4) continue;
      out.push(t);
    }
  return out;
}

// ============================================================================
// CHUNK BUILD / DISPOSE / STREAM QUEUE
// ============================================================================
const roadHalfAt = g => aveHalfG(g);   // only avenues exist now (tram avenues are wider)
// Stretches of a road BETWEEN the roads that cross it, so kerbs, pavements and markings never run through an intersection
function spansAlong(lo, hi) {
  const out = [];
  for (let g = Math.floor(lo / ROAD_SPACING) * ROAD_SPACING - ROAD_SPACING; g <= hi; g += ROAD_SPACING) {
    const s0 = Math.max(g + aveHalfG(g), lo), e0 = Math.min(g + ROAD_SPACING - aveHalfG(g + ROAD_SPACING), hi);
    if (e0 - s0 > 0.5) out.push([s0, e0]);
  }
  return out;
}
const poleInRoad = q => { const g = Math.round(q / ROAD_SPACING) * ROAD_SPACING; return Math.abs(q - g) < aveHalfG(g) + 1.5; };

// ---- Street furniture layout ---------------------------------------------------------------------------------
// Every road has a RED WALKWAY filling the whole gap between its kerb and the building line (WALK_W = the 12-unit setback).
// Lamp poles and trees stand on the house side of that walkway; bus shelters stand near the kerb, open to the road.
const WALK_W = ROAD_EDGE_CLEARANCE;
const SHELTER_LEN = 21.6, SHELTER_DEPTH = 6.8;   // 3x as long (along the road) and 2x as wide as before; height unchanged (18.33)
const SHELTER_OFFSET = 5.2;                    // shelter centre, from the road edge
const BUS_STOP_EVERY = 3;                      // a stop pair in every 3rd local-to-local block of an avenue = 630 units apart (was ~150)
const TREE_LINE = 8.9, POLE_LINE = 10.7;       // tree trunks / lamp poles, from the road edge (house side of the walkway)
const AVE_ARM = 9.5, LOCAL_ARM = 8.5;          // lamp arm lengths: they reach out over the kerb
const CORNER_PAD = WALK_W + 1.5;               // keep furniture out of the crossing road's own walkway
// ---- DOOR CLEARANCE -------------------------------------------------------------------------------------------
// Every building entrance (and every Grand Garage car door) keeps a clear corridor from its wall straight out to the road
// edge. The corridor is wider than the door itself: the whole entrance structure (frame + canopy / portal / fins) plus
// DOOR_PAD on each side. Trees are removed from it; bus shelters and lamps slide along the road out of it (shelters
// toward a junction); district gateway posts, street-name boards and dead-end boards slide forward or back until clear.
const ENTRANCE_HALF = [10, 8.6, 11.3];          // half-width of the whole entrance structure, by door style (canopy / portal / fins)
const DOOR_PAD = 2.2;                           // extra clear margin each side of the entrance
const GARAGE_CLEAR_HALF = GARAGE_DOOR_W / 2 + 2;
function doorCorridorOfBuilding(s) {
  const S = ROAD_SPACING, D = s.door, half = ENTRANCE_HALF[D.style] + DOOR_PAD, hw = (s.w + 4) / 2, hd = (s.d + 4) / 2;
  const bI = Math.floor(s.x / S), bJ = Math.floor(s.z / S);
  if (D.face === 0) { const c = s.x + D.off, g = (bJ + 1) * S; return { rAxis: 'z', g, side: -1, a0: c - half, a1: c + half, minX: c - half, maxX: c + half, minZ: s.z + hd, maxZ: g - aveHalfG(g) }; }
  if (D.face === 1) { const c = s.x - D.off, g = bJ * S;       return { rAxis: 'z', g, side: 1,  a0: c - half, a1: c + half, minX: c - half, maxX: c + half, minZ: g + aveHalfG(g), maxZ: s.z - hd }; }
  if (D.face === 2) { const c = s.z - D.off, g = (bI + 1) * S; return { rAxis: 'x', g, side: -1, a0: c - half, a1: c + half, minX: s.x + hw, maxX: g - aveHalfG(g), minZ: c - half, maxZ: c + half }; }
  const c = s.z + D.off, g = bI * S;                             return { rAxis: 'x', g, side: 1,  a0: c - half, a1: c + half, minX: g + aveHalfG(g), maxX: s.x - hw, minZ: c - half, maxZ: c + half };
}
function doorCorridorOfGarage(f) {   // car entrance is on the -Z (road) side
  const half = GARAGE_CLEAR_HALF, g = Math.floor(f.z / ROAD_SPACING) * ROAD_SPACING;
  return { rAxis: 'z', g, side: 1, a0: f.x - half, a1: f.x + half, minX: f.x - half, maxX: f.x + half, minZ: g + aveHalfG(g), maxZ: f.z - GARAGE_D / 2 };
}
const doorRectCache = new Map();
let detailedDoorIndex = null;
function doorRectsInBlock(bi, bj) {
  const key = bi + ',' + bj;
  let list = doorRectCache.get(key);
  if (list) return list;
  if (!detailedDoorIndex) {
    detailedDoorIndex = new Map();
    const add = (x, z, rect) => { const k = Math.floor(x / ROAD_SPACING) + ',' + Math.floor(z / ROAD_SPACING); let a = detailedDoorIndex.get(k); if (!a) detailedDoorIndex.set(k, a = []); a.push(rect); };
    for (const s of cityMapSpecs) add(s.x, s.z, doorCorridorOfBuilding(s));     // hand-placed district buildings
    for (const f of dealerShops) add(f.x, f.z, doorCorridorOfGarage(f));         // Grand Garage showrooms
  }
  list = (detailedDoorIndex.get(key) || []).slice();
  const r = infillAt(bi, bj);                                                    // the infill tower of this block, if any
  if (r) list.push(doorCorridorOfBuilding(r));
  doorRectCache.set(key, list);
  return list;
}
function doorBlockedAt(x, z, pad = 0) {   // is this ground point inside any doorway corridor?
  const bi = Math.floor(x / ROAD_SPACING), bj = Math.floor(z / ROAD_SPACING);
  if (bi < -BLOCK_N || bi >= BLOCK_N || bj < -BLOCK_N || bj >= BLOCK_N) return false;
  for (const r of doorRectsInBlock(bi, bj)) if (x > r.minX - pad && x < r.maxX + pad && z > r.minZ - pad && z < r.maxZ + pad) return true;
  return false;
}
function doorSpansForRoad(axis, gi, c) {  // door corridors (both sides) that face road (axis, gi) within its along-road block c
  const g = gi * ROAD_SPACING, out = [];
  for (const bs of [gi - 1, gi]) for (const r of (axis === 'x' ? doorRectsInBlock(bs, c) : doorRectsInBlock(c, bs))) if (r.rAxis === axis && r.g === g) out.push(r);
  return out;
}
function freeSpot(q0, lo, hi, blocked, half) {   // nearest q to q0 inside [lo, hi] whose +/-half span touches none of the blocked [a, b] intervals
  q0 = Math.max(lo, Math.min(hi, q0));
  const ok = q => !blocked.some(([a, b]) => q + half > a && q - half < b);
  for (let d = 0; d <= hi - lo + 0.5; d += 0.5) {
    if (q0 + d <= hi && ok(q0 + d)) return q0 + d;
    if (d > 0 && q0 - d >= lo && ok(q0 - d)) return q0 - d;
  }
  return null;
}

// Furniture positions along road line g (a constant x or z) for along-road coordinates in [lo, hi).
// One lamp per block on avenues (every second block on local roads); a bus stop in every second avenue block.
// Shelters and lamps keep out of every doorway corridor: the shelter slides along the block toward a junction until it
// clears them; a lamp is nudged to the nearest free spot. Computed once per road block and cached.
const furnBlockCache = new Map();
function furnBlock(axis, gi, c) {
  const key = axis + gi + ',' + c;
  let r = furnBlockCache.get(key);
  if (r) return r;
  r = { stop: null, poles: [] };
  furnBlockCache.set(key, r);
  const a = c * ROAD_SPACING, rec = roadSegs.get(segKey(axis, gi, c));
  if (rec && rec.k === 1) return r;                                                   // closed road: no lamps, no shelters
  const doors = doorSpansForRoad(axis, gi, c).map(d => [d.a0, d.a1]);
  if (rec) {                                                                          // dead-end stubs: a couple of lamps along the road that exists
    const add = (from, len, sgn) => { for (const d of [18, len - 14]) if (d >= 18 && d <= len - 10) { const q = from + sgn * d; if (!doors.some(([p0, p1]) => q + 1.5 > p0 && q - 1.5 < p1)) r.poles.push(q); } };
    if (rec.k === 2 || rec.k === 4) add(a + aveHalfG(a), rec.a, 1);
    if (rec.k === 3 || rec.k === 4) add(a + ROAD_SPACING - aveHalfG(a + ROAD_SPACING), rec.b, -1);
    return r;
  }
  const l0 = a + aveHalfG(a) + CORNER_PAD, l1 = a + ROAD_SPACING - aveHalfG(a + ROAD_SPACING) - CORNER_PAD, mid = (l0 + l1) / 2;
  const stop = (((c % BUS_STOP_EVERY) + BUS_STOP_EVERY) % BUS_STOP_EVERY === 0);   // a shelter pair in every 3rd block = 630 units apart
  const SE = SHELTER_LEN / 2 + 2.5;                                                   // shelter + its round bus-stop sign
  if (stop) r.stop = freeSpot(mid, l0 + SE, l1 - SE, doors, SE);                     // null only if doorways leave no room at all
  const blocked = doors.slice();
  if (r.stop !== null) blocked.push([r.stop - SHELTER_LEN / 2 - 1, r.stop + SHELTER_LEN / 2 + 1]);
  for (const t of [0.12, 0.5, 0.88]) {                                                // three lamps per block, one beside the shelter if there is one
    const q0 = (t === 0.5 && r.stop !== null) ? r.stop + SHELTER_LEN / 2 + 3.5 : l0 + (l1 - l0) * t;
    const q = freeSpot(q0, l0, l1, blocked, 1.5);
    if (q !== null) { r.poles.push(q); blocked.push([q - 4, q + 4]); }
  }
  return r;
}
function furnitureAlong(g, lo, hi, axis = 'x') {
  const out = { poles: [], stops: [], avenue: true }, gi = Math.round(g / ROAD_SPACING);
  for (let a = Math.floor(lo / ROAD_SPACING) * ROAD_SPACING - ROAD_SPACING; a < hi; a += ROAD_SPACING) {
    if (a < -5180 || a + ROAD_SPACING > 5180) continue;
    const f = furnBlock(axis, gi, Math.round(a / ROAD_SPACING));
    if (f.stop !== null && f.stop >= lo && f.stop < hi) out.stops.push(f.stop);
    for (const q of f.poles) if (q >= lo && q < hi) out.poles.push(q);
  }
  return out;
}

// ---- District gateways + DEAD END boards: registered here, once door corridors and shelters are known -------------
// The gateway's two posts stand just outside the kerb on both sides of the road. Starting from the middle of the block
// they slide forward or back along the road until neither post is in a doorway corridor or inside a bus shelter.
for (const d of districtDefs) {
  const S = ROAD_SPACING, ax = Math.max(-5040, Math.min(5040, Math.round(d[1] / S) * S)), az = Math.max(-5040, Math.min(5040, Math.round(d[2] / S) * S));
  const alongZ = Math.abs(ax - d[1]) <= Math.abs(az - d[2]);
  let gx = alongZ ? ax : Math.floor(d[1] / S) * S + S / 2, gz = alongZ ? Math.floor(d[2] / S) * S + S / 2 : az;
  const rAxis = alongZ ? 'x' : 'z', gi = (alongZ ? ax : az) / S, c = Math.floor((alongZ ? d[2] : d[1]) / S), a = c * S;
  const blocked = doorSpansForRoad(rAxis, gi, c).map(r => [r.a0, r.a1]);
  for (const q of furnitureAlong(gi * S, a, a + S, rAxis).stops) blocked.push([q - SHELTER_LEN / 2 - 2.5, q + SHELTER_LEN / 2 + 2.5]);
  const free = freeSpot(alongZ ? gz : gx, a + aveHalfG(a) + CORNER_PAD + 2, a + S - aveHalfG(a + S) - CORNER_PAD - 2, blocked, 1.7);
  if (free !== null) { if (alongZ) gz = free; else gx = free; }
  const legs = aveHalfG(alongZ ? ax : az) + TREE_LINE;   // both legs on the tree line, whatever the road width
  registerSign(d[0], gx, gz, legs * 2 - 1.4, 0x2a72a8, DISTRICT_POLE_HEIGHT - 3.4, 'gateway', alongZ ? 'z' : 'x', { legs });
}
for (const e of deadEnds) {           // "DEAD END" board beside the entrance side of the road, facing the traffic that arrives
  const S = ROAD_SPACING, off = aveHalfG(e.g) + 3.2, back0 = e.q - e.dir * 9, c = Math.floor(e.q / S);
  const doors = doorSpansForRoad(e.axis, e.i, c).filter(r => r.side === 1).map(r => [r.a0, r.a1]);   // the board stands on the (+) side
  const lo = e.dir === 1 ? Math.max(back0 - 14, c * S + aveHalfG(c * S) + 3) : e.q + 3, hi = e.dir === 1 ? e.q - 3 : Math.min(back0 + 14, (c + 1) * S - aveHalfG((c + 1) * S) - 3);
  const slid = freeSpot(back0, lo, hi, doors, 1.5), back = slid === null ? back0 : slid;
  registerSign('DEAD END', e.axis === 'x' ? e.g + off : back, e.axis === 'x' ? back : e.g + off, 7.5, 0xb3261e, STREET_SIGN_POLE_HEIGHT - 1.1, 'street', e.axis === 'x' ? 'z' : 'x');
}

// ============================================================================
// TRAFFIC LIGHTS: junctions with 3 or more roads get one mast per approach (merged into ONE geometry), with a round head
// (red / amber / green) and a turn-arrow head (left and right arrows, only for turns that lead somewhere). Lamps are instanced per
// streamed chunk and recoloured only when a phase changes; all junctions share ONE clock, nothing is stored per junction.
//   CROSSROADS (30 s): each road gets 4 s turn arrows, 8 s green, 3 s amber (= 15 s go-phase), then 15 s red while the other road goes.
//   T-JUNCTIONS (28 s, one extra phase like real life): stem road 4 s arrows + 6 s green + 3 s amber, then 4 s arrows for the through
//   road's turns into the stem, then through road 8 s green + 3 s amber.
// Heads are 30% smaller than before and the masts 30% taller.
// ============================================================================
const TL_SIZE = 0.7, TL_TALL = 1.3 * 1.5 * 0.8;   // masts / arms / head height 20% lower (head size unchanged)
const TL_POLE_H = 15.5 * TL_TALL, TL_HEAD_Y = 13.0 * TL_TALL, TL_ARM_LEN = AVE_HALF / 2 + 2.5;   // the arm reaches the middle of the approaching lanes
const TL_ARM_OUT = 2.5, TL_ZEBRA_MID = 6;                        // pole stands 2.5 beyond the kerb, level with the middle of the zebra
const TL_HOUSE_H = 6.8 * TL_SIZE, TL_LAMP_R = 0.88 * TL_SIZE, TL_LAMP_DY = [2.2 * TL_SIZE, 0, -2.2 * TL_SIZE];   // red on top, amber, green at the bottom
const TL_TURN_DX = 1.25 * TL_SIZE + 0.4, TL_TURN_R = 0.36, TL_TURN_W = 0.9, TL_TURN_H = 1.3, TL_TURN_D = 1.3;   // turn bulb: one small round lamp in its own little housing right beside the amber lamp (left or right)
function mergeSimple(parts) {   // [[geometry, Matrix4]] -> one indexed geometry (position + normal only)
  const pos = [], nor = [], idx = []; let base = 0;
  for (const [g0, m] of parts) {
    const g = g0.clone().applyMatrix4(m), p = g.attributes.position.array, n = g.attributes.normal.array, ix = g.index.array;
    for (let i = 0; i < p.length; i++) { pos.push(p[i]); nor.push(n[i]); }
    for (let i = 0; i < ix.length; i++) idx.push(ix[i] + base);
    base += p.length / 3;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); out.setIndex(idx);
  return out;
}
// local frame: approaching traffic travels along +z, the pole is at the origin, the arm reaches toward +x (the road centre).
// The lamps face the approaching drivers (-z side); the back plates are on the +z side.
const tlMastGeo = mergeSimple([
  [new THREE.CylinderGeometry(0.24, 0.36, TL_POLE_H, 8), new THREE.Matrix4().makeTranslation(0, TL_POLE_H / 2, 0)],
  [new THREE.CylinderGeometry(0.14, 0.19, TL_ARM_LEN, 6), new THREE.Matrix4().makeTranslation(TL_ARM_LEN / 2, TL_POLE_H - 0.45, 0).multiply(new THREE.Matrix4().makeRotationZ(Math.PI / 2))],
  [new THREE.BoxGeometry(0.25, TL_POLE_H - 0.45 - (TL_HEAD_Y + TL_HOUSE_H / 2), 0.25), new THREE.Matrix4().makeTranslation(TL_ARM_LEN, (TL_POLE_H - 0.45 + TL_HEAD_Y + TL_HOUSE_H / 2) / 2, 0)],   // hanger
  [new THREE.BoxGeometry(2.5 * TL_SIZE, TL_HOUSE_H, 2.0 * TL_SIZE), new THREE.Matrix4().makeTranslation(TL_ARM_LEN, TL_HEAD_Y, 0)],                       // round head
  [new THREE.BoxGeometry(2.9 * TL_SIZE, TL_HOUSE_H + 0.25, 0.25 * TL_SIZE), new THREE.Matrix4().makeTranslation(TL_ARM_LEN, TL_HEAD_Y, 0.85 * TL_SIZE)],   // back plate
]);
const tlMastMat = mat(0x2d3338, 0.6, 0.3); keepVisible(tlMastMat, { extX: 0.8, extZ: 0.8, key: 'mast' });
const tlLampGeo = new THREE.CylinderGeometry(TL_LAMP_R, TL_LAMP_R, 0.2, 14); tlLampGeo.rotateX(Math.PI / 2); tlLampGeo.translate(0, 0, -1.0 * TL_SIZE);   // on the driver-facing side
const tlTurnGeo = new THREE.CylinderGeometry(TL_TURN_R, TL_TURN_R, 0.2, 14); tlTurnGeo.rotateX(Math.PI / 2); tlTurnGeo.translate(0, 0, -(TL_TURN_D / 2 + 0.02));   // bulb on the driver-facing face of its housing
const roadArrowGeo = (() => {   // the new city's direction arrow, painted flat on the road: triangle head (tip +5.2, base -2.6, half-width 1.65) + shaft (-6.8 .. -2.6, width 1.1)
  const sh = new THREE.Shape(); sh.moveTo(-6.8, -0.55); sh.lineTo(-2.6, -0.55); sh.lineTo(-2.6, -1.65); sh.lineTo(5.2, 0); sh.lineTo(-2.6, 1.65); sh.lineTo(-2.6, 0.55); sh.lineTo(-6.8, 0.55); sh.closePath();
  const g = new THREE.ShapeGeometry(sh); g.rotateX(-Math.PI / 2); return g;   // lies flat, faces up
})();
const tlLampMat = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });     // colour comes from the instances
const TL_LIT = [new THREE.Color(0xff2a1a), new THREE.Color(0xffc21a), new THREE.Color(0x27e870)];
const TL_DIM = [new THREE.Color(0x3a0c08), new THREE.Color(0x3a2c06), new THREE.Color(0x06301a)];
const tlLampMeshes = new Set();                                   // lamp + arrow meshes of the loaded chunks
let tlStage = -1, tlTramKey = '';
// phase tables, one record per junction type: [g0 main, g0 left bulb, g0 right bulb, g1 main, g1 left bulb, g1 right bulb, stage id]; every value 0 red, 1 amber, 2 green.
// crossroads: group 0 = roads along z, group 1 = roads along x.  T-junctions: group 0 = through road, group 1 = the stem.
// The turn bulbs never let opposing traffic meet:
//   LEFT bulb  = its own protected 4 s phase (3 s green + 1 s amber) while EVERYTHING else is red, so a left turn never crosses oncoming cars;
//   RIGHT bulb = follows the main green (green, then a short 2 s amber) and is red during the left phase, so a right turn never merges with an opposing left turn.
// ---- shared world clock (seconds): the traffic lights AND the BRT buses run on it, so every player sees the same lights and the same buses.
// It is the device clock corrected by an internet time server (lagos-time.js), so a wrong phone clock does not matter.
let tilFrameT = LT.nowSec();
const tilClock = () => LT.nowSec();   // true Lagos time in seconds (device clock corrected by a time server, see lagos-time.js)
// one group's slot: r = seconds into its own slot.  left phase 0-4, main green + right green after that, then amber.
// same timing as the new city (expansion-data.js): 40 s per group - 8 s left, all red to 18, then straight and right
const TL_RED3 = [0, 0, 0];
function tlCross(t) {   // group 0 first
  const a = t < 40, r = a ? t : t - 40;
  const g = [r < 18 ? 0 : r < 31 ? 2 : r < 33 ? 1 : 0, r < 8 ? 2 : r < 9 ? 1 : 0, r < 18 ? 0 : r < 31 ? 2 : r < 33 ? 1 : 0];
  const stage = (r < 8 ? 0 : r < 9 ? 1 : r < 18 ? 2 : r < 31 ? 3 : r < 33 ? 4 : 5) + (a ? 0 : 7);
  return a ? [...g, ...TL_RED3, stage] : [...TL_RED3, ...g, stage];
}
const tlTee = t => tlCross((t + 40) % 80);   // T-junction: the stem (group 1) goes first
function tlStates(now = tilClock()) { return [tlCross(now % 80), tlTee(now % 80)]; }   // index = junction type (0 crossroads, 1 T)
function tlColour(mesh, snap) {
  const meta = mesh.userData.tlMeta, turn = mesh.userData.tlTurn;
  for (let i = 0; i < meta.length; i++) {
    const st = snap[meta[i][0]], g = meta[i][1], tramRed = meta[i][3] && EXP.tramActive(meta[i][3]);   // meta[3]: the tram crossing in this junction (a tram on / near it = RED everywhere, trams have priority)
    if (turn) mesh.setColorAt(i, TL_LIT[tramRed ? 0 : st[g * 3 + meta[i][2]]]);   // turn bulb: always shows red / amber / green (meta[2]: 1 left, 2 right)
    else { const s = tramRed ? 0 : st[g * 3]; for (let k = 0; k < 3; k++) mesh.setColorAt(i * 3 + k, k === s ? TL_LIT[k] : TL_DIM[k]); }
  }
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
}
function updateTrafficLights() {
  const snap = tlStates(), id = snap[0][6] * 100 + snap[1][6];
  let tk = ''; for (const m of tlLampMeshes) { const s = m.userData.tramCrs; if (s) for (const cr of s) if (EXP.tramActive(cr)) tk += cr.id + ','; }   // which tram crossings are live right now
  if (id === tlStage && tk === tlTramKey) return;
  tlStage = id; tlTramKey = tk;
  for (const m of tlLampMeshes) tlColour(m, snap);
}

// ONE set of road-marking dimensions for the whole map (the new city uses the same numbers, see expansion-roads.js)
const YEL_Y = -0.0125, YEL_W = 0.22, YEL_O = 0.42;     // double yellow centre line: as it always was (two 0.22 lines, centres +-0.42 from the road axis)
const ARROW_STEP = 56;   // mid-block direction arrows: one per direction every 56 units
const DASH_W = 0.5, DASH_L = 6, DASH_PERIOD = 14;      // white lane dashes: 6 painted, 8 gap
const EDGE_W = 0.6, EDGE_O = 24 - 1.1;                  // continuous white edge line 1.1 inside each kerb
function buildRoads(cx, cz, group, asphaltRecs) {
  const xMin = cx * CHUNK_SIZE, xMax = xMin + CHUNK_SIZE, zMin = cz * CHUNK_SIZE, zMax = zMin + CHUNK_SIZE;
  const midX = (xMin + xMax) / 2, midZ = (zMin + zMax) / 2;
  // v57: the old avenues end flush at the old gate (+-5180); from there the feeder roads (expansion.js) run on to the ring, so nothing of an avenue crosses the ring road
  const OLD_END = 5180, zLo = Math.max(zMin, -OLD_END), zHi = Math.min(zMax, OLD_END), xLo = Math.max(xMin, -OLD_END), xHi = Math.min(xMax, OLD_END);
  const pvm = [], kerb = [], white = [], yellow = [], poles = [], arms = [], heads = [], topArms = [], topHeads = [], pools = [], roadArrows = [];
  const tlMast = [], tlLamp = [], tlHeadMeta = [], tlTurn = [], tlTurnMeta = [], tlTurnBody = [];   // traffic lights of the junctions in this chunk
  const shelterRoofs = [], shelterBacks = [], shelterSides = [], shelterBenches = [], shelterFrames = [], busLaneMarks = [], busSignPoles = [], busSignDiscs = [], busSignFaces = [];
  const ZW = WALK_W, ZEBRA_T = 0.15 * 3 * 2;   // zebra: stripes run along the drive direction, ZW long (= red walkway width), 6x the lane-line thickness (3x, then doubled)
  const PAVE_W = WALK_W - 0.24, PAVE_C = 0.24 + PAVE_W / 2;   // red walkway: from the kerb out to the building line
  // Zebra crossings fill the first WALK_W (12) units of every road beside each junction, so centre / lane lines start after them.
  const markSpan = (s0, e0, loDead, hiDead) => {   // a dead end stops the paint 4 units short of the cap instead of leaving room for a zebra
    const g = Math.floor((s0 - AVE_HALF + 0.01) / ROAD_SPACING) * ROAD_SPACING;   // junction at the low end of this stretch
    return [loDead ? s0 + 4 : Math.max(s0, g + aveHalfG(g) + WALK_W), hiDead ? e0 - 4 : Math.min(e0, g + ROAD_SPACING - aveHalfG(g + ROAD_SPACING) - WALK_W)];
  };
  const barRed = [], barWhite = [];

  for (let gx = Math.floor(xMin / ROAD_SPACING) * ROAD_SPACING; gx < xMax; gx += ROAD_SPACING) {   // avenues running along z
    if (gx < -5180 || gx > 5180 || gx < xMin) continue;
    const isAve = true, half = aveHalfG(gx), ts = stripG(gx), gi = Math.round(gx / ROAD_SPACING);   // ts: half-width of the tram strip in the middle (0 on a normal avenue)
    for (const [a, b] of roadRuns('x', gi, zLo, zHi)) asphaltRecs.push({ x: gx, y: -0.12, z: (a + b) / 2, sx: half * 2, sy: 0.18, sz: b - a });   // asphalt only where the road really exists
    for (const [s0, e0, loDead, hiDead] of liveSpans('x', gi, zLo, zHi)) {
      const mz = (s0 + e0) / 2, len = e0 - s0;
      for (const side of [-1, 1]) {
        kerb.push({ x: gx + side * (half + 0.12), y: 0.05, z: mz, sx: 0.24, sy: 0.18, sz: len });
        pvm.push({ x: gx + side * (half + PAVE_C), y: 0.02, z: mz, sx: PAVE_W, sy: 0.12, sz: len });
      }
      if (isAve) {
        const [m0, m1] = markSpan(s0, e0, loDead, hiDead), mm = (m0 + m1) / 2, ml = m1 - m0;
        if (ml > 0.5) {
          if (ts) white.push({ x: gx - ts - 0.6, y: -0.015, z: mm, sx: EDGE_W, sy: 0.03, sz: ml }, { x: gx + ts + 0.6, y: -0.015, z: mm, sx: EDGE_W, sy: 0.03, sz: ml });   // tram avenue: solid white along the tram strip, no centre line
          else yellow.push({ x: gx - YEL_O, y: YEL_Y, z: mm, sx: YEL_W, sy: 0.03, sz: ml }, { x: gx + YEL_O, y: YEL_Y, z: mm, sx: YEL_W, sy: 0.03, sz: ml });
          white.push({ x: gx - EDGE_O - ts, y: -0.015, z: mm, sx: EDGE_W, sy: 0.03, sz: ml }, { x: gx + EDGE_O + ts, y: -0.015, z: mm, sx: EDGE_W, sy: 0.03, sz: ml });
        }
        for (let q = Math.ceil((m0 + 2) / DASH_PERIOD) * DASH_PERIOD; q <= m1 - DASH_L / 2; q += DASH_PERIOD)
          white.push({ x: gx - 12 - ts, y: -0.015, z: q, sx: DASH_W, sy: 0.03, sz: DASH_L }, { x: gx + 12 + ts, y: -0.015, z: q, sx: DASH_W, sy: 0.03, sz: DASH_L });
      }
    }
    const fa = furnitureAlong(gx, zLo, zHi, 'x');
    // Direction arrows along the avenue (the new city's arrow style), every 56 units per direction, alternating kerb lane / inner lane; never on a bus-stop legend.
    for (const [s0, e0, loDead, hiDead] of liveSpans('x', gi, zLo, zHi)) {
      const [m0, m1] = markSpan(s0, e0, loDead, hiDead);
      for (let q = Math.ceil((m0 + 26) / ARROW_STEP) * ARROW_STEP; q <= m1 - 40; q += ARROW_STEP) {
        const lane = (Math.round(q / ARROW_STEP) % 2 ? AVE_HALF - 6 : 6) + ts, q2 = q + ARROW_STEP / 2;
        if (!fa.stops.some(t => Math.abs(q - t) < 20)) roadArrows.push({ x: gx - lane, y: 0.004, z: q + 6.8, ry: -Math.atan2(1, 0), sx: 1, sy: 1, sz: 1 });   // +z traffic keeps to the -x side
        if (q2 <= m1 - 40 && !fa.stops.some(t => Math.abs(q2 - t) < 20)) roadArrows.push({ x: gx + lane, y: 0.004, z: q2 - 6.8, ry: -Math.atan2(-1, 0), sx: 1, sy: 1, sz: 1 });   // -z traffic keeps to the +x side
      }
    }
    // Streetlights: pole on the house side of the walkway, arm reaching out toward the road, lamp head on the arm's end.
    const armLen = isAve ? AVE_ARM : LOCAL_ARM;
    for (const q of fa.poles) for (const side of [-1, 1]) {
      const px = gx + side * (half + POLE_LINE), toRoad = -side;
      const rot = side < 0 ? 0 : Math.PI;                     // the arm's local +x axis must point toward the road
      const hx = px + toRoad * armLen * 0.9;
      poles.push({ x: px, y: 0, z: q, ry: rot, sx: 1, sy: 1, sz: 1 }); registerPole(px, q);
      const reach = half + POLE_LINE - (stripG(gx) + AVE_HALF / 2);   // out to the middle of this direction's lanes
      topArms.push({ x: px, y: 0, z: q, ry: rot, sx: reach, sy: 1, sz: 1 }); topHeads.push({ x: px + toRoad * reach, y: 0, z: q, ry: rot, sx: 1, sy: 1, sz: 1 });
      if (isAve) pools.push({ x: hx, y: 0.1, z: q, sx: 120, sy: 1, sz: 120 });
    }
    // Modern glass shelters, one on each pavement of the avenue, directly opposite each other and open to the road.
    if (isAve) for (const q of fa.stops) for (const side of [-1, 1]) {
      const sx = gx + side * (half + SHELTER_OFFSET), bx = sx + side * (SHELTER_DEPTH / 2 - 0.1), fx = sx - side * (SHELTER_DEPTH / 2 - 0.15);
      shelterRoofs.push({ x: sx, y: shelterRoofHeight - 0.225, z: q, sx: SHELTER_DEPTH + 0.8, sy: 0.45, sz: SHELTER_LEN + 1.0 });
      shelterBacks.push({ x: bx, y: GLASS_Y, z: q, sx: 0.14, sy: GLASS_H, sz: SHELTER_LEN });
      registerStreetBlock(bx,q,0.65,SHELTER_LEN/2); registerStreetBlock(sx + side*1.7,q - (SHELTER_LEN/2 - 0.07),SHELTER_DEPTH/4,0.65); registerStreetBlock(sx + side*1.7,q + (SHELTER_LEN/2 - 0.07),SHELTER_DEPTH/4,0.65);
      for (const e of [-1, 1]) shelterSides.push({ x: sx + side * 1.7, y: GLASS_Y, z: q + e * (SHELTER_LEN / 2 - 0.07), sx: SHELTER_DEPTH / 2, sy: GLASS_H, sz: 0.14 });
      for (const dz of BACK_POSTS) shelterFrames.push({ x: bx, y: POST_H / 2, z: q + dz, sx: 0.3, sy: POST_H, sz: 0.3 });
      for (const dz of FRONT_POSTS) shelterFrames.push({ x: fx, y: POST_H / 2, z: q + dz, sx: 0.3, sy: POST_H, sz: 0.3 });
      // Seat slides back until it touches the metal back posts, and rests on a steel rail bolted to those posts.
      for (const dz of [-5.4, 5.4]) {
        shelterBenches.push({ x: bx - side * (0.15 + 0.55), y: SEAT_Y, z: q + dz, sx: 1.1, sy: SEAT_THICK, sz: 7.0 });
        shelterFrames.push({ x: bx - side * 0.3, y: SEAT_TOP - SEAT_THICK - 0.15, z: q + dz, sx: 0.3, sy: 0.3, sz: 7.0 });
      }
      // Round blue BUS STOP sign on a metal bar, at the approach end of the shelter (disc faces along the road; text on both faces).
      {
        const px = gx + side * (half + 3.3), pz = q + side * (SHELTER_LEN / 2 + 1.5), fo = BUS_SIGN_THICK / 2 + 0.02;
        busSignPoles.push({ x: px, y: 0, z: pz, sx: 1, sy: BUS_SIGN_Y, sz: 1 }); registerPole(px, pz);
        busSignDiscs.push({ x: px, y: BUS_SIGN_Y, z: pz, sx: 1, sy: 1, sz: 1 });
        busSignFaces.push({ x: px, y: BUS_SIGN_Y, z: pz + fo, ry: 0, sx: BUS_SIGN_R * 2, sy: BUS_SIGN_R * 2, sz: 1 },
                          { x: px, y: BUS_SIGN_Y, z: pz - fo, ry: Math.PI, sx: BUS_SIGN_R * 2, sy: BUS_SIGN_R * 2, sz: 1 });
      }
      // BUS legend in the kerb lane in front of the shelter, upright for the driver (top of the letters = direction of travel; right-hand traffic).
      busLaneMarks.push({ x: gx + side * (half - 6), y: -0.028, z: q, sx: BUS_MARK_W, sy: 1, sz: BUS_MARK_L, ry: side > 0 ? 0 : Math.PI });
    }
  }
  for (let gz = Math.floor(zMin / ROAD_SPACING) * ROAD_SPACING; gz < zMax; gz += ROAD_SPACING) {   // avenues running along x
    if (gz < -5180 || gz > 5180 || gz < zMin) continue;
    const isAve = true, half = aveHalfG(gz), ts = stripG(gz), gi = Math.round(gz / ROAD_SPACING);
    for (const [a, b] of roadRuns('z', gi, xLo, xHi)) asphaltRecs.push({ x: (a + b) / 2, y: -0.12, z: gz, sx: b - a, sy: 0.18, sz: half * 2 });
    for (const [s0, e0, loDead, hiDead] of liveSpans('z', gi, xLo, xHi)) {
      const mx = (s0 + e0) / 2, len = e0 - s0;
      for (const side of [-1, 1]) {
        kerb.push({ x: mx, y: 0.05, z: gz + side * (half + 0.12), sx: len, sy: 0.18, sz: 0.24 });
        pvm.push({ x: mx, y: 0.02, z: gz + side * (half + PAVE_C), sx: len, sy: 0.12, sz: PAVE_W });
      }
      if (isAve) {
        const [m0, m1] = markSpan(s0, e0, loDead, hiDead), mm = (m0 + m1) / 2, ml = m1 - m0;
        if (ml > 0.5) {
          if (ts) white.push({ x: mm, y: -0.015, z: gz - ts - 0.6, sx: ml, sy: 0.03, sz: EDGE_W }, { x: mm, y: -0.015, z: gz + ts + 0.6, sx: ml, sy: 0.03, sz: EDGE_W });
          else yellow.push({ x: mm, y: YEL_Y, z: gz - YEL_O, sx: ml, sy: 0.03, sz: YEL_W }, { x: mm, y: YEL_Y, z: gz + YEL_O, sx: ml, sy: 0.03, sz: YEL_W });
          white.push({ x: mm, y: -0.015, z: gz - EDGE_O - ts, sx: ml, sy: 0.03, sz: EDGE_W }, { x: mm, y: -0.015, z: gz + EDGE_O + ts, sx: ml, sy: 0.03, sz: EDGE_W });
        }
        for (let q = Math.ceil((m0 + 2) / DASH_PERIOD) * DASH_PERIOD; q <= m1 - DASH_L / 2; q += DASH_PERIOD)
          white.push({ x: q, y: -0.015, z: gz - 12 - ts, sx: DASH_L, sy: 0.03, sz: DASH_W }, { x: q, y: -0.015, z: gz + 12 + ts, sx: DASH_L, sy: 0.03, sz: DASH_W });
      }
    }
    const fa = furnitureAlong(gz, xLo, xHi, 'z');
    for (const [s0, e0, loDead, hiDead] of liveSpans('z', gi, xLo, xHi)) {
      const [m0, m1] = markSpan(s0, e0, loDead, hiDead);
      for (let q = Math.ceil((m0 + 26) / ARROW_STEP) * ARROW_STEP; q <= m1 - 40; q += ARROW_STEP) {
        const lane = (Math.round(q / ARROW_STEP) % 2 ? AVE_HALF - 6 : 6) + ts, q2 = q + ARROW_STEP / 2;
        if (!fa.stops.some(t => Math.abs(q - t) < 20)) roadArrows.push({ x: q + 6.8, y: 0.004, z: gz + lane, ry: -Math.atan2(0, 1), sx: 1, sy: 1, sz: 1 });   // +x traffic keeps to the +z side
        if (q2 <= m1 - 40 && !fa.stops.some(t => Math.abs(q2 - t) < 20)) roadArrows.push({ x: q2 - 6.8, y: 0.004, z: gz - lane, ry: -Math.atan2(0, -1), sx: 1, sy: 1, sz: 1 });   // -x traffic keeps to the -z side
      }
    }
    const armLen = isAve ? AVE_ARM : LOCAL_ARM;
    for (const q of fa.poles) for (const side of [-1, 1]) {
      const pz = gz + side * (half + POLE_LINE), toRoad = -side;
      // Rotating by +/-90 degrees turns the arm's local +x axis to world -/+z, so the sign is side * 90 degrees.
      // (The old code used the opposite sign, so the arm pointed away from the road while the lamp head sat on the other side.)
      const rot = side * Math.PI / 2;
      const hz = pz + toRoad * armLen * 0.9;
      poles.push({ x: q, y: 0, z: pz, ry: rot, sx: 1, sy: 1, sz: 1 }); registerPole(q, pz);
      const reach = half + POLE_LINE - (stripG(gz) + AVE_HALF / 2);
      topArms.push({ x: q, y: 0, z: pz, ry: rot, sx: reach, sy: 1, sz: 1 }); topHeads.push({ x: q, y: 0, z: pz + toRoad * reach, ry: rot, sx: 1, sy: 1, sz: 1 });
      if (isAve) pools.push({ x: q, y: 0.1, z: hz, sx: 120, sy: 1, sz: 120 });
    }
    if (isAve) for (const q of fa.stops) for (const side of [-1, 1]) {
      const sz = gz + side * (half + SHELTER_OFFSET), bz = sz + side * (SHELTER_DEPTH / 2 - 0.1), fz = sz - side * (SHELTER_DEPTH / 2 - 0.15);
      shelterRoofs.push({ x: q, y: shelterRoofHeight - 0.225, z: sz, sx: SHELTER_LEN + 1.0, sy: 0.45, sz: SHELTER_DEPTH + 0.8 });
      shelterBacks.push({ x: q, y: GLASS_Y, z: bz, sx: SHELTER_LEN, sy: GLASS_H, sz: 0.14 });
      registerStreetBlock(q,bz,SHELTER_LEN/2,0.65); registerStreetBlock(q - (SHELTER_LEN/2 - 0.07),sz + side*1.7,0.65,SHELTER_DEPTH/4); registerStreetBlock(q + (SHELTER_LEN/2 - 0.07),sz + side*1.7,0.65,SHELTER_DEPTH/4);
      for (const e of [-1, 1]) shelterSides.push({ x: q + e * (SHELTER_LEN / 2 - 0.07), y: GLASS_Y, z: sz + side * 1.7, sx: 0.14, sy: GLASS_H, sz: SHELTER_DEPTH / 2 });
      for (const dx of BACK_POSTS) shelterFrames.push({ x: q + dx, y: POST_H / 2, z: bz, sx: 0.3, sy: POST_H, sz: 0.3 });
      for (const dx of FRONT_POSTS) shelterFrames.push({ x: q + dx, y: POST_H / 2, z: fz, sx: 0.3, sy: POST_H, sz: 0.3 });
      for (const dx of [-5.4, 5.4]) {
        shelterBenches.push({ x: q + dx, y: SEAT_Y, z: bz - side * (0.15 + 0.55), sx: 7.0, sy: SEAT_THICK, sz: 1.1 });
        shelterFrames.push({ x: q + dx, y: SEAT_TOP - SEAT_THICK - 0.15, z: bz - side * 0.3, sx: 7.0, sy: 0.3, sz: 0.3 });
      }
      {
        const px = q - side * (SHELTER_LEN / 2 + 1.5), pz = gz + side * (half + 3.3), fo = BUS_SIGN_THICK / 2 + 0.02;
        busSignPoles.push({ x: px, y: 0, z: pz, sx: 1, sy: BUS_SIGN_Y, sz: 1 }); registerPole(px, pz);
        busSignDiscs.push({ x: px, y: BUS_SIGN_Y, z: pz, ry: Math.PI / 2, sx: 1, sy: 1, sz: 1 });
        busSignFaces.push({ x: px + fo, y: BUS_SIGN_Y, z: pz, ry: Math.PI / 2, sx: BUS_SIGN_R * 2, sy: BUS_SIGN_R * 2, sz: 1 },
                          { x: px - fo, y: BUS_SIGN_Y, z: pz, ry: -Math.PI / 2, sx: BUS_SIGN_R * 2, sy: BUS_SIGN_R * 2, sz: 1 });
      }
      busLaneMarks.push({ x: q, y: -0.028, z: gz + side * (half - 6), sx: BUS_MARK_W, sy: 1, sz: BUS_MARK_L, ry: side > 0 ? -Math.PI / 2 : Math.PI / 2 });
    }
  }
  // Junction markings. Every road approach gets a thick white STOP LINE across its approaching (right-hand) lanes, just before the
  // crossing road; every crossing gets a yellow BOX JUNCTION (square outline + diagonals) painted inside it. Each junction belongs to the chunk
  // that holds its centre, so nothing is drawn twice.
  for (let ix = Math.ceil(xMin / ROAD_SPACING) * ROAD_SPACING; ix < xMax; ix += ROAD_SPACING) {
    if (ix < -5180 || ix > 5180) continue;
    for (let iz = Math.ceil(zMin / ROAD_SPACING) * ROAD_SPACING; iz < zMax; iz += ROAD_SPACING) {
      if (iz < -5180 || iz > 5180) continue;
      const ni = Math.round(ix / ROAD_SPACING), nj = Math.round(iz / ROAD_SPACING);
      const aN = armOpen('x', ni, nj, -1), aS = armOpen('x', ni, nj, 1), aW = armOpen('z', nj, ni, -1), aE = armOpen('z', nj, ni, 1);   // which arms carry a road
      const nOpen = (aN ? 1 : 0) + (aS ? 1 : 0) + (aW ? 1 : 0) + (aE ? 1 : 0);
      const tH = nOpen === 3 && (!aN || !aS), tV = nOpen === 3 && (!aW || !aE);   // T-junction whose straight (through) road runs along x / along z
      const sN = aN && !tV, sS = aS && !tV, sW = aW && !tH, sE = aE && !tH;       // zebra + stop line only on the side road (the stem of the T)
      const hx = roadHalfAt(ix), hz = roadHalfAt(iz), sxS = stripG(ix), szS = stripG(iz);   // half-widths of the two roads and of their tram strips
      const yZ = -0.015, yX = -0.015, yB = -0.015;   // paint height follows each road's own lane-line convention
      const SL = 1.2, GAP = 0.6, OFF = ZW;   // stop line: 1.2 thick, pushed back OFF (=zebra length) so the zebra comes right after it
      if (sN) white.push({ x: ix - (hx + sxS + GAP) / 2, y: yZ, z: iz - hz - OFF - GAP - SL / 2 - 0.2, sx: hx - sxS - GAP, sy: 0.03, sz: SL });
      if (sS) white.push({ x: ix + (hx + sxS + GAP) / 2, y: yZ, z: iz + hz + OFF + GAP + SL / 2 + 0.2, sx: hx - sxS - GAP, sy: 0.03, sz: SL });
      if (sW) white.push({ x: ix - hx - OFF - GAP - SL / 2 - 0.2, y: yX, z: iz + (hz + szS + GAP) / 2, sx: SL, sy: 0.03, sz: hz - szS - GAP });
      if (sE) white.push({ x: ix + hx + OFF + GAP + SL / 2 + 0.2, y: yX, z: iz - (hz + szS + GAP) / 2, sx: SL, sy: 0.03, sz: hz - szS - GAP });
      {   // zebra crossings only on arms that exist (never across the tram strip of a tram avenue)
        const yz = -0.015, nA = Math.floor((2 * hx - ZEBRA_T) / (2 * ZEBRA_T)) + 1, pA = (2 * hx - ZEBRA_T) / (nA - 1), nB = Math.floor((2 * hz - ZEBRA_T) / (2 * ZEBRA_T)) + 1, pB = (2 * hz - ZEBRA_T) / (nB - 1);
        for (let k = 0; k < nA; k++) {
          const o = -hx + ZEBRA_T / 2 + k * pA; if (Math.abs(o) < sxS + ZEBRA_T) continue;
          if (sN) white.push({ x: ix + o, y: yz, z: iz - hz - ZW / 2, sx: ZEBRA_T, sy: 0.03, sz: ZW });
          if (sS) white.push({ x: ix + o, y: yz, z: iz + hz + ZW / 2, sx: ZEBRA_T, sy: 0.03, sz: ZW });
        }
        for (let k = 0; k < nB; k++) {
          const o = -hz + ZEBRA_T / 2 + k * pB; if (Math.abs(o) < szS + ZEBRA_T) continue;
          if (sW) white.push({ x: ix - hx - ZW / 2, y: yz, z: iz + o, sx: ZW, sy: 0.03, sz: ZEBRA_T });
          if (sE) white.push({ x: ix + hx + ZW / 2, y: yz, z: iz + o, sx: ZW, sy: 0.03, sz: ZEBRA_T });
        }
      }
      {   // DIRECTION ARROWS on every approach lane (painted white, like the lane lines): kerb lane = straight + right turn, inner lane = straight + left turn,
          // each only if that way exists. Placed before the stop line / zebra, so drivers (and the buses) can read where each lane goes.
        const yA = 0.004;   // flat arrow geometry, same shape and size as the new city's direction arrows
        const put = (x, z, dx, dz, k = 1) => roadArrows.push({ x: x + dx * 6.8 * k, y: yA, z: z + dz * 6.8 * k, ry: -Math.atan2(dz, dx), sx: k, sy: 1, sz: k });   // tail at (x, z)
        const arrow = (x, z, dx, dz, turn) => {   // arrow whose tail is at (x, z), pointing along (dx, dz); turn: 0 straight, 1 turns towards (-dz, dx), -1 towards (dz, -dx)
          if (!turn) { put(x, z, dx, dz); return; }
          const tx = -dz * turn, tz = dx * turn, kx = x + dx * 5, kz = z + dz * 5;   // straight shaft, then a head bending towards the turn
          white.push({ x: (x + kx) / 2, y: -0.015, z: (z + kz) / 2, sx: Math.abs(dx) * 5 + Math.abs(dz) * 1.1, sy: 0.03, sz: Math.abs(dz) * 5 + Math.abs(dx) * 1.1 });
          put(kx, kz, tx, tz, 0.5);   // short head bending into the turn lane
        };
        const arms = [[0, -1, aN, hz, sxS], [0, 1, aS, hz, sxS], [-1, 0, aW, hx, szS], [1, 0, aE, hx, szS]];   // [outward x, outward z, arm exists, half width of the road that crosses it]
        const exists = (vx, vz) => arms.find(a => a[0] === vx && a[1] === vz)[2];
        for (const [ox, oz, ok, hc, ts2] of arms) {
          if (!ok) continue;
          const dx = -ox, dz = -oz, rxv = -dz, rzv = dx, D0 = hc + OFF + GAP + SL + 0.4;   // d = travel direction into the junction, r = to the driver's right
          const hasS = exists(dx, dz), hasR = exists(rxv, rzv), hasL = exists(-rxv, -rzv);
          for (const [lane, turnDir, hasT] of [[AVE_HALF - 6 + ts2, 1, hasR], [6 + ts2, -1, hasL]]) {
            const cx = ix + rxv * lane, cz = iz + rzv * lane;
            if (hasS) { const t = D0 + 20, px = cx - dx * t, pz = cz - dz * t; arrow(px, pz, dx, dz, 0); }
            if (hasT) { const t = D0 + 42, px = cx - dx * t, pz = cz - dz * t; arrow(px, pz, dx, dz, turnDir); }
          }
        }
      }
      // T-junction: the red walkway + kerb of the through road run straight across the closed arm
      if (!aN) { pvm.push({ x: ix, y: 0.02, z: iz - (hz + PAVE_C), sx: 2 * hx, sy: 0.12, sz: PAVE_W }); kerb.push({ x: ix, y: 0.05, z: iz - (hz + 0.12), sx: 2 * hx, sy: 0.18, sz: 0.24 }); }
      if (!aS) { pvm.push({ x: ix, y: 0.02, z: iz + (hz + PAVE_C), sx: 2 * hx, sy: 0.12, sz: PAVE_W }); kerb.push({ x: ix, y: 0.05, z: iz + (hz + 0.12), sx: 2 * hx, sy: 0.18, sz: 0.24 }); }
      if (!aW) { pvm.push({ x: ix - (hx + PAVE_C), y: 0.02, z: iz, sx: PAVE_W, sy: 0.12, sz: 2 * hz }); kerb.push({ x: ix - (hx + 0.12), y: 0.05, z: iz, sx: 0.24, sy: 0.18, sz: 2 * hz }); }
      if (!aE) { pvm.push({ x: ix + (hx + PAVE_C), y: 0.02, z: iz, sx: PAVE_W, sy: 0.12, sz: 2 * hz }); kerb.push({ x: ix + (hx + 0.12), y: 0.05, z: iz, sx: 0.24, sy: 0.18, sz: 2 * hz }); }
      if (tH || tV) {   // the straight road keeps its yellow centre line and white lane dashes unbroken through the junction
        const hc = tH ? hx : hz, tsT = tH ? szS : sxS, lo = (tH ? ix : iz) - hc - WALK_W, hi = (tH ? ix : iz) + hc + WALK_W, c = tH ? iz : ix;
        for (const o of tsT ? [] : [-YEL_O, YEL_O]) yellow.push(tH ? { x: ix, y: YEL_Y, z: c + o, sx: hi - lo, sy: 0.03, sz: YEL_W } : { x: c + o, y: YEL_Y, z: iz, sx: YEL_W, sy: 0.03, sz: hi - lo });
        if (tsT) for (const o of [-tsT - 0.6, tsT + 0.6]) white.push(tH ? { x: ix, y: yB, z: c + o, sx: hi - lo, sy: 0.03, sz: EDGE_W } : { x: c + o, y: yB, z: iz, sx: EDGE_W, sy: 0.03, sz: hi - lo });
        for (let q = Math.ceil((lo + 2) / DASH_PERIOD) * DASH_PERIOD; q <= hi - DASH_L / 2; q += DASH_PERIOD)
          for (const o of [-12 - tsT, 12 + tsT]) white.push(tH ? { x: q, y: yB, z: c + o, sx: DASH_L, sy: 0.03, sz: DASH_W } : { x: c + o, y: yB, z: q, sx: DASH_W, sy: 0.03, sz: DASH_L });
        for (const [o, closed] of [[-EDGE_O - tsT, tH ? !aN : !aW], [EDGE_O + tsT, tH ? !aS : !aE]]) if (closed)   // the white edge line only runs along the kerb side where the side road does NOT open
          white.push(tH ? { x: ix, y: yB, z: c + o, sx: hi - lo, sy: 0.03, sz: EDGE_W } : { x: c + o, y: yB, z: iz, sx: EDGE_W, sy: 0.03, sz: hi - lo });
      }
      if (aN && aS && aW && aE && !sxS && !szS) {   // yellow box junction only on real crossroads (not across a tram strip)
        const ex = hx - 0.8, ez = hz - 0.8, t = 0.3;
        yellow.push({ x: ix, y: YEL_Y, z: iz - ez, sx: 2 * ex + t, sy: 0.03, sz: t }, { x: ix, y: YEL_Y, z: iz + ez, sx: 2 * ex + t, sy: 0.03, sz: t },
                    { x: ix - ex, y: YEL_Y, z: iz, sx: t, sy: 0.03, sz: 2 * ez }, { x: ix + ex, y: YEL_Y, z: iz, sx: t, sy: 0.03, sz: 2 * ez });
        const dl = Math.hypot(2 * ex, 2 * ez), da = Math.atan2(ez, ex);
        yellow.push({ x: ix, y: YEL_Y, z: iz, sx: dl, sy: 0.03, sz: t, ry: -da }, { x: ix, y: YEL_Y, z: iz, sx: dl, sy: 0.03, sz: t, ry: da });
      }
      // Traffic lights: only where 3+ roads meet. One mast per approach on the right-hand kerb beside the zebra, arm over the approaching lanes.
      if (nOpen >= 3) {
        const jType = nOpen === 4 ? 0 : 1;   // 0 crossroads, 1 T-junction
        const tramCr = EXP.tramCrossingAt(ix, iz);   // a tram line runs through this junction: its lights go red for every approach while a tram is near
        const openOut = (ox, oz) => (ox === 0 ? (oz < 0 ? aN : aS) : (ox < 0 ? aW : aE));   // is the arm leading away in direction (ox, oz) a road?
        for (const [open, hdx, hdz, along, across] of [[aN, 0, 1, hz, hx], [aS, 0, -1, hz, hx], [aW, 1, 0, hx, hz], [aE, -1, 0, hx, hz]]) {
          if (!open) continue;
          const back = along + TL_ZEBRA_MID, side = across + TL_ARM_OUT;
          const mx = ix - hdx * back - hdz * side, mz = iz - hdz * back + hdx * side, ry = Math.atan2(hdx, hdz);   // right of travel = (-hdz, hdx)
          const isStem = (tH && hdx === 0) || (tV && hdz === 0);
          const grp = jType === 0 ? (hdx ? 1 : 0) : (isStem ? 1 : 0);
          const cs = Math.cos(ry), sn = Math.sin(ry);
          tlMast.push({ x: mx, y: 0, z: mz, ry, sx: 1, sy: 1, sz: 1 });
          for (const dy of TL_LAMP_DY) tlLamp.push({ x: mx + TL_ARM_LEN * cs, y: TL_HEAD_Y + dy, z: mz - TL_ARM_LEN * sn, ry, sx: 1, sy: 1, sz: 1 });
          tlHeadMeta.push([jType, grp, 0, tramCr]);
          // turn bulbs: local +x is the driver's LEFT; the left bulb sits left of the amber lamp, the right bulb right of it (only where that turn leads to a road)
          for (const [lx, kind, ox, oz] of [[TL_ARM_LEN + TL_TURN_DX, 1, hdz, -hdx], [TL_ARM_LEN - TL_TURN_DX, 2, -hdz, hdx]]) {
            if (!openOut(ox, oz)) continue;
            tlTurnBody.push({ x: mx + lx * cs, y: TL_HEAD_Y, z: mz - lx * sn, ry, sx: TL_TURN_W, sy: TL_TURN_H, sz: TL_TURN_D });
            tlTurn.push({ x: mx + lx * cs, y: TL_HEAD_Y, z: mz - lx * sn, ry, sx: 1, sy: 1, sz: 1 }); tlTurnMeta.push([jType, grp, kind, tramCr]);
          }
        }
      }
    }
  }
  // Dead ends: kerb + red walkway across the end of the road, and a striped barrier just before it.
  for (const d of deadEnds) {
    const ex = d.axis === 'x' ? d.g : d.q, ez = d.axis === 'x' ? d.q : d.g;
    if (ex < xMin || ex >= xMax || ez < zMin || ez >= zMax) continue;
    const q = d.q, dir = d.dir, hw = AVE_HALF;
    if (d.axis === 'x') {
      kerb.push({ x: d.g, y: 0.05, z: q + dir * 0.12, sx: 2 * hw + 0.48, sy: 0.18, sz: 0.24 });
      pvm.push({ x: d.g, y: 0.02, z: q + dir * (0.24 + PAVE_W / 2), sx: 2 * (hw + WALK_W), sy: 0.12, sz: PAVE_W });
    } else {
      kerb.push({ x: q + dir * 0.12, y: 0.05, z: d.g, sx: 0.24, sy: 0.18, sz: 2 * hw + 0.48 });
      pvm.push({ x: q + dir * (0.24 + PAVE_W / 2), y: 0.02, z: d.g, sx: PAVE_W, sy: 0.12, sz: 2 * (hw + WALK_W) });
    }
    for (let k = 0; k < 8; k++) {   // 8 striped boards across the 48-wide road, standing on legs
      const o = -hw + 1.2 + k * 5.8, bq = q - dir * 1.2, list = k % 2 ? barWhite : barRed;
      list.push(d.axis === 'x' ? { x: d.g + o + 2.6, y: 1.8, z: bq, sx: 5.4, sy: 1.0, sz: 0.5 } : { x: bq, y: 1.8, z: d.g + o + 2.6, sx: 0.5, sy: 1.0, sz: 5.4 });
      if (k % 2 === 0) barWhite.push(d.axis === 'x' ? { x: d.g + o + 2.6, y: 0.7, z: bq, sx: 0.5, sy: 1.4, sz: 0.5 } : { x: bq, y: 0.7, z: d.g + o + 2.6, sx: 0.5, sy: 1.4, sz: 0.5 });
    }
  }
  batch(asphaltRecs, UNIT_BOX, asphaltMat, group);
  batch(pvm, UNIT_BOX, pavementMat, group);
  batch(kerb, UNIT_BOX, kerbEdgeMat, group);
  batch(barRed, UNIT_BOX, barRedMat, group); batch(barWhite, UNIT_BOX, barWhiteMat, group);
  batch(white, UNIT_BOX, paintWhite, group);
  batch(roadArrows, roadArrowGeo, paintWhite, group, false, 1);
  batch(yellow, UNIT_BOX, paintYellow, group);
  // one tall lamp at every junction of this chunk, on a corner, facing the centre
  const juncHeads = [];
  for (let i = Math.ceil(xMin / ROAD_SPACING); i * ROAD_SPACING < xMax; i++) for (let j = Math.ceil(zMin / ROAD_SPACING); j * ROAD_SPACING < zMax; j++) {
    const gx = i * ROAD_SPACING, gz = j * ROAD_SPACING;
    if (Math.abs(gx) > OLD_END || Math.abs(gz) > OLD_END) continue;
    const zp = armOpen('x', i, j, 1), zm = armOpen('x', i, j, -1), xp = armOpen('z', j, i, 1), xm = armOpen('z', j, i, -1), n = zp + zm + xp + xm;
    if (n < 2 || (n === 2 && ((zp && zm) || (xp && xm)))) continue;   // a road simply carrying on is not a junction
    const corners = [[1, 1], [-1, 1], [1, -1], [-1, -1]].sort((a, b) => ((b[0] > 0 ? xp : xm) + (b[1] > 0 ? zp : zm)) - ((a[0] > 0 ? xp : xm) + (a[1] > 0 ? zp : zm)));
    const [sx, sz] = corners[0], px = gx + sx * (aveHalfG(gx) + 9), pz = gz + sz * (aveHalfG(gz) + 9);
    const d = Math.hypot(gx - px, gz - pz), ux = (gx - px) / d, uz = (gz - pz) / d, ry = Math.atan2(-uz, ux), L = Math.min(26, d * 0.6);
    poles.push({ x: px, y: 0, z: pz, sx: 1.6, sy: 1.5, sz: 1.6 }); registerPole(px, pz);
    topArms.push({ x: px, y: 0, z: pz, ry, sx: L, sy: 1.5, sz: 1 });
    juncHeads.push({ x: px + ux * L, y: JUNC_H - 1.4, z: pz + uz * L, ry, sx: 1, sy: 1, sz: 1, tx: gx, tz: gz, tr: Math.max(42, Math.max(aveHalfG(gx), aveHalfG(gz)) * 1.9) });
  }
  { const jm = batch(juncHeads, juncHeadGeo, lampGlow, group); if (jm) jm.userData.targets = juncHeads; }
  batch(poles, poleGeo, lampPoleMat, group);
  batch(arms, armGeo, poleMat, group);
  batch(heads, headGeo, lampGlow, group);
  batch(topArms, topArmGeo, lampPoleMat, group);
  batch(topHeads, topHeadGeo, lampGlow, group);
  batch(tlMast, tlMastGeo, tlMastMat, group);
  { const lm = batch(tlLamp, tlLampGeo, tlLampMat, group); if (lm) { lm.userData.tlMeta = tlHeadMeta; lm.userData.tramCrs = new Set(tlHeadMeta.map(m => m[3]).filter(Boolean)); tlColour(lm, tlStates()); tlLampMeshes.add(lm); } }
  batch(tlTurnBody, UNIT_BOX, tlMastMat, group);
  { const am = batch(tlTurn, tlTurnGeo, tlLampMat, group); if (am) { am.userData.tlMeta = tlTurnMeta; am.userData.tramCrs = new Set(tlTurnMeta.map(m => m[3]).filter(Boolean)); am.userData.tlTurn = true; tlColour(am, tlStates()); tlLampMeshes.add(am); } }
  batch(shelterRoofs, UNIT_BOX, shelterRoofMat, group);
  batch(shelterBacks, UNIT_BOX, shelterGlassMat, group);
  batch(shelterSides, UNIT_BOX, shelterGlassMat, group);
  batch(shelterBenches, UNIT_BOX, shelterBenchMat, group);
  batch(shelterFrames, UNIT_BOX, shelterFrameMat, group);
  batch(busSignPoles, busSignPoleGeo, busSignPoleMat, group);
  batch(busSignDiscs, busSignDiscGeo, busSignDiscMat, group);
  batch(busSignFaces, UNIT_PLANE_XY, busSignFaceMat, group, false, 3);
  batch(busLaneMarks, UNIT_PLANE_XZ, busLaneMarkMat, group, false, 3);
  batch(pools, UNIT_PLANE_XZ, slPoolMat, group, false, 2);   // additive overdraw: desktop only
}


// Shared transparent glass (one material for every showroom; never disposed with a chunk).
const garageGlassMat = new THREE.MeshStandardMaterial({ color: 0xa6d6ea, roughness: 0.06, metalness: 0.25, transparent: true, opacity: 0.26, depthWrite: false, side: THREE.DoubleSide });
function buildGrandGarage(f, box, group) {
  const W = GARAGE_W, D = GARAGE_D, H = GARAGE_H, DW = GARAGE_DOOR_W, DH = GARAGE_DOOR_H;
  const x = f.x, z = f.z, hw = W / 2, hd = D / 2, fz = z - hd, bz = z + hd;     // fz = front (road side), bz = back
  const STEEL = 0x243b50, NAVY = 0x143a63, ROOF = 0x174c86, TRIM = 0xf3c84b, FLOOR = 0xb9c4cc, PLINTH = 0x34495c;
  const ROOF_T = 1.6, FASCIA_BOT = 28.4, GLASS_BOT = 0.9;
  // --- everything starts on the ground (y = 0) ---
  box(W, 0.1, D, FLOOR, x, 0, z);                                   // showroom floor slab
  box(6, 0.03, D - 10, 0xe4e9ec, x, 0.1, z);                        // light guide stripe from the entrance to the back
  box(W, 0.06, 26, 0x8e979d, x, 0, fz - 13);                        // forecourt apron in front of the entrance
  box(DW, 0.03, 26, 0xd8dde0, x, 0.06, fz - 13);                    // driveway strip leading to the entrance
  box(W, H, 1.2, STEEL, x, 0, bz - 0.6);                            // solid back wall
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) box(2.4, H, 2.4, STEEL, x + sx * (hw - 1.2), 0, z + sz * (hd - 1.2));   // 4 corner pillars
  box(W + 3, ROOF_T, D + 3, ROOF, x, H - ROOF_T, z);               // roof slab with overhang
  box(W + 3, 0.5, 0.6, TRIM, x, H - 2.1, fz - 1.7);                // yellow trim along the front lip of the roof
  // --- front facade: glass left + right of the entrance, a solid fascia band (carries the sign) and the entrance frame ---
  const sideLen = hw - 1.2 - DW / 2 - 0.45, sideMid = DW / 2 + 0.45 + sideLen / 2;
  box(W - 4.8, H - ROOF_T - FASCIA_BOT, 1.2, NAVY, x, FASCIA_BOT, fz + 0.6);                  // fascia band behind the sign board
  box(sideLen, GLASS_BOT, 1.0, PLINTH, x - sideMid, 0, fz + 0.5);                              // low plinth under the front glass
  box(sideLen, GLASS_BOT, 1.0, PLINTH, x + sideMid, 0, fz + 0.5);
  for (const sg of [-1, 1]) {
    const n = Math.ceil(sideLen / 8.5);
    for (let i = 1; i < n; i++) box(0.5, FASCIA_BOT, 0.7, STEEL, x + sg * (DW / 2 + 0.45 + sideLen * i / n), 0, fz + 0.35);   // mullions
    for (const ty of [13.5, 21]) box(sideLen, 0.35, 0.7, STEEL, x + sg * sideMid, ty, fz + 0.35);                                // transoms
  }
  for (const sg of [-1, 1]) box(0.9, DH, 1.2, STEEL, x + sg * DW / 2, 0, fz + 0.6);            // entrance door posts
  box(DW + 2.7, 1.2, 1.2, STEEL, x, DH, fz + 0.6);                                              // entrance header beam
  // --- side walls (glass) ---
  for (const sg of [-1, 1]) {
    const wx = x + sg * (hw - 0.6), len = D - 2.4, n = Math.ceil(len / 9);
    box(1.0, GLASS_BOT, len, PLINTH, wx, 0, z);
    for (let i = 0; i <= n; i++) box(0.7, H - ROOF_T, 0.5, STEEL, wx, 0, fz + 1.2 + len * i / n);
    for (const ty of [14, 28]) box(0.7, 0.35, len, STEEL, wx, ty, z);
  }
  // --- interior ---
  box(34, 1.2, 3.2, 0x2b4a63, x, 0, bz - 9);                       // reception / sales counter
  box(34.6, 0.14, 3.8, 0xe6e9ec, x, 1.2, bz - 9);
  for (let i = -2; i <= 2; i++) box(0.8, 0.3, D - 14, 0xfff3c4, x + i * 24, H - ROOF_T - 0.3, z);   // ceiling light bars
  // --- glass panes (one shared transparent material, plain planes: very cheap) ---
  const pane = (w, h, px, py, pz, ry = 0) => {
    const m = new THREE.Mesh(UNIT_PLANE_XY, garageGlassMat);
    m.scale.set(w, h, 1); m.position.set(px, py, pz); m.rotation.y = ry;
    m.matrixAutoUpdate = false; m.updateMatrix(); group.add(m); return m;
  };
  const gH = FASCIA_BOT - GLASS_BOT;
  pane(sideLen, gH, x - sideMid, GLASS_BOT + gH / 2, fz + 0.3);                          // front glass, left of the entrance
  pane(sideLen, gH, x + sideMid, GLASS_BOT + gH / 2, fz + 0.3);                          // front glass, right of the entrance
  pane(DW, FASCIA_BOT - DH - 1.2, x, DH + 1.2 + (FASCIA_BOT - DH - 1.2) / 2, fz + 0.3);  // glass above the entrance header
  for (const sg of [-1, 1]) {                                                            // the two sliding glass door leaves, parked open
    pane(DW / 2, DH, x + sg * (DW / 2 + DW / 4), DH / 2, fz + 1.3);
    box(0.35, DH, 0.5, STEEL, x + sg * (DW / 2 + DW / 2), 0, fz + 1.3);                  // leaf frame (outer edge)
    box(0.35, DH, 0.5, STEEL, x + sg * (DW / 2), 0, fz + 1.3);                           // leaf frame (inner edge)
    pane(D - 2.4, H - ROOF_T - GLASS_BOT, x + sg * (hw - 0.6), GLASS_BOT + (H - ROOF_T - GLASS_BOT) / 2, z, Math.PI / 2);   // side wall glass
  }
}

// A chunk is built in small jobs spread over frames, so no single frame does all the work.
const taskQueue = [];
const EXP = createExpansion({ scene, IS_MOBILE, palmGeos: [TREE_TYPES[0].geo, TREE_TYPES[1].geo], usedNames: [...verticalStreetNames, ...horizontalStreetNames, ...extraStreetNames], oldRoadLive: roadLive, oldRoadSpacing: ROAD_SPACING, oldRoadHalf: AVE_HALF });
function buildChunkContent(cx, cz) {
  const key = chunkKey(cx, cz);
  if (loadedChunks.has(key)) return;
  const entry = { cx, cz, group: new THREE.Group(), disposables: [], dead: false };
  loadedChunks.set(key, entry);
  const xMin = cx * CHUNK_SIZE, zMin = cz * CHUNK_SIZE;
  if (xMin + CHUNK_SIZE < -CITY_HALF || xMin > CITY_HALF || zMin + CHUNK_SIZE < -CITY_HALF || zMin > CITY_HALF) {   // outside the original city: the expansion builds it (same streaming, same budget)
    if (EXP.wantsChunk(cx, cz)) { scene.add(entry.group); EXP.buildChunk(cx, cz, entry, fn => taskQueue.push({ entry, fn })); emitNewCityShowrooms(cx, cz, entry, fn => taskQueue.push({ entry, fn })); emitNewCityBuildings(cx, cz, entry, fn => taskQueue.push({ entry, fn })); }
    return;
  }
  scene.add(entry.group);
  const group = entry.group, bp = chunkBlueprints.get(key), boxes = [], asphalt = [];
  const box = (w, h, d, color, x, y, z) => boxes.push({ x, y: y + h / 2, z, sx: w, sy: h, sz: d, color });
  const job = fn => taskQueue.push({ entry, fn });
  if (EXP.wantsChunk(cx, cz)) { EXP.buildChunk(cx, cz, entry, job); emitNewCityBuildings(cx, cz, entry, job); }   // chunks that straddle the old edge, and old chunks a tram line crosses, also get expansion content

  job(() => {   // 1. collect every coloured box (buildings, roofs, windows, facilities)
    const towers = [];
    for (let bi = Math.floor(xMin / ROAD_SPACING) - 1, e = Math.ceil((xMin + CHUNK_SIZE) / ROAD_SPACING) + 1; bi <= e; bi++)
      for (let bj = Math.floor(zMin / ROAD_SPACING) - 1, f = Math.ceil((zMin + CHUNK_SIZE) / ROAD_SPACING) + 1; bj <= f; bj++) {
        const r = infillAt(bi, bj);
        if (!r || Math.floor(r.x / CHUNK_SIZE) !== cx || Math.floor(r.z / CHUNK_SIZE) !== cz) continue;
        towers.push(r);
      }
    if (bp) for (const b of bp.buildings) towers.push(b);
    for (const t of towers) emitBuilding(t, group, entry, boxes);
    if (!bp) return;
    for (const f of bp.facilities) {
      if (f.type === 'parking') {
        asphalt.push({ x: f.x, y: -0.04, z: f.z, sx: 42, sy: 0.16, sz: 42 });
        for (let i = 0; i <= 6; i++) box(0.22, 0.035, 28, C.line, f.x - 18 + i * 6, 0.04, f.z + 1);
      } else if (f.type === 'canopy') box(10, 0.35, 10, C.market, f.x, 4.4, f.z);
      else if (f.type === 'pitch') box(82 * f.s, 0.22, 48 * f.s, C.sportGreen, f.cx, 0.04, f.cz);
      else if (f.type === 'tennis') box(22 * f.s, 0.2, 36 * f.s, C.sportBlue, f.cx, 0.06, f.cz);
      else if (f.type === 'basketball') box(38, 0.2, 23, C.sportRed, f.cx, 0.05, f.cz);
      else if (f.type === 'sportscomplex') {
        const s = f.s;
        box(44 * s, 0.22, 44 * s, C.plaza, f.x, 0, f.z);
        box(22 * s, 0.16, 12 * s, C.sportGreen, f.x - 8 * s, 0.18, f.z - 10 * s);
        box(16 * s, 0.16, 9 * s, C.sportRed, f.x + 9 * s, 0.18, f.z - 10 * s);
        box(19 * s, 0.16, 10 * s, C.sportBlue, f.x - 8 * s, 0.18, f.z + 5 * s);
        box(12 * s, 4.4 * s, 7 * s, C.hall, f.x + 9 * s, 0, f.z + 9 * s);
      } else if (f.type === 'dealer') {
        buildGrandGarage(f, box, group);   // large glass showroom: wide glass car entrance, sign board on the front
      }
    }
  });
  job(() => {   // 1b. green fields on closed roads / wild blocks + random street objects (ground cells go into the shared box batch)
    const x1 = xMin + CHUNK_SIZE, z1 = zMin + CHUNK_SIZE, inC = o => o.x >= xMin && o.x < x1 && o.z >= zMin && o.z < z1;
    const L = { bushes: [], tufts: [], rocks: [], cones: [], drums: [], bins: [] };
    for (const r of fieldRectsIn(xMin, x1, zMin, z1)) {
      const it = fieldItems(r);
      for (const b of it.tufts) if (inC(b)) L.tufts.push(b);
    }
    addRoadsideProps(cx, cz, box, L);
    vegMats();
    const fr = fieldRectsIn(xMin, x1, zMin, z1), gg = fr.length ? fieldGroundGeo(fr, xMin, x1, zMin, z1) : null;
    if (gg) { const gm = new THREE.Mesh(gg, groundMat); gm.matrixAutoUpdate = false; gm.updateMatrix(); group.add(gm); entry.disposables.push(gg); }   // one draw call, freed with the chunk
    batch(L.bushes, BUSH_GEO, bushMat, group, true); batch(L.tufts, TUFT_GEO, tuftMat, group, true); batch(L.rocks, ROCK_GEO, rockMat, group, true);
    batch(L.cones, CONE_GEO, instMat, group, true); batch(L.drums, DRUM_GEO, instMat, group, true); batch(L.bins, BIN_GEO, instMat, group, true);
  });
  job(() => { batch(boxes, UNIT_BOX, instMat, group, true); });          // 2. one draw call for all boxes
  job(() => { buildRoads(cx, cz, group, asphalt); });                       // 3. roads, kerbs, markings, lamps
  job(() => {                                                               // 4. palms
    const trees = chunkTrees(cx, cz);
    if (!trees.length) return;
    for (const t of trees) registerStreetBlock(t.x,t.z,Math.max(1.1,t.s*1.15),Math.max(1.1,t.s*1.15));
    for (let type = 0; type < 2; type++) {
      const recs = [];
      for (const t of trees) {
        if (t.type !== type) continue;
        const sc = t.s * TREE_TYPES[type].base;
        recs.push({ x: t.x, y: 0, z: t.z, ry: t.rot, sx: sc, sy: IS_MOBILE ? sc * TREE_FAR_STRETCH[type] : sc, sz: sc, tr: t.tr, tg: t.tg, tb: t.tb });
      }
      batch(recs, IS_MOBILE ? TREE_FAR_GEO : TREE_TYPES[type].geo, treeMat, group, true);
    }
    if (TREE_SHADE_DECALS) {
      batch(trees.map(t => {
        const T = TREE_TYPES[t.type], sc = t.s * T.base, h = T.crownY * sc;
        const ox = (-TREE_SUN.x / TREE_SUN.y) * h, oz = (-TREE_SUN.z / TREE_SUN.y) * h, w = T.shade * sc * 1.5;
        return { x: t.x + ox, y: 0.16, z: t.z + oz, ry: Math.atan2(-oz, ox), sx: w, sy: 1, sz: w };
      }), UNIT_PLANE_XZ, shadeMat, group, false, 2);
    }
  });
  job(() => {                                                               // 5. signs
    for (const s of (bp ? bp.signs : [])) {
      const tex = makeCompactSignTexture(s.text, s.color);
      const faceMat = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
      entry.disposables.push(tex, faceMat);
      const yaw = s.yaw !== undefined ? s.yaw : (s.axis === 'z' ? 0 : Math.PI / 2);
      if (s.type === 'gateway') {
        const g = new THREE.Group();
        g.position.set(s.x, 0, s.z); g.rotation.y = yaw;
        for (const sx of [-1, 1]) { const pole = new THREE.Mesh(districtPoleGeo, districtPoleMat); pole.position.set(sx * (s.legs || DISTRICT_POLE_OFFSET), DISTRICT_POLE_HEIGHT / 2, 0); g.add(pole); }
        const board = new THREE.Mesh(UNIT_PLANE_XY, faceMat);
        board.scale.set(s.width, DISTRICT_BOARD_H, 1); board.position.set(0, s.y, 0);
        g.add(board); group.add(g);
      } else {
        if (s.type === 'street') { const pole = new THREE.Mesh(streetSignPoleGeo, streetSignPoleMat); pole.position.set(s.x, STREET_SIGN_POLE_HEIGHT / 2, s.z); group.add(pole); }
        const board = new THREE.Mesh(UNIT_PLANE_XY, faceMat);
        board.scale.set(s.width, s.h || (s.type === 'street' ? 2 : 5), 1); board.rotation.y = yaw; board.position.set(s.x, s.y, s.z);
        group.add(board);
      }
    }
    // Place readable street-name signs throughout this loaded chunk, rather than at one remote city edge.
    const x0 = cx * CHUNK_SIZE, x1 = x0 + CHUNK_SIZE, z0 = cz * CHUNK_SIZE, z1 = z0 + CHUNK_SIZE;
    // Street-name boards stand on the edge between the red walkway and the house plot (never on the road), one near the
    // end of every block along every open road, so they are spread across the whole city and never sit at a junction or in front of a garage entrance.
    const signOff = g => aveHalfG(g) + BLOCK_SETBACK - 1.2;                 // road centre -> walkway / plot edge
    const signMats = new Map();                                       // one texture per street name per chunk
    const addStreetNameSign = (label, x, z, axis) => {
      let material = signMats.get(label);
      if (!material) {
        const tex = makeCompactSignTexture(label, 0x10446f);
        material = new THREE.MeshBasicMaterial({ map: tex, side: THREE.DoubleSide });
        entry.disposables.push(tex, material); signMats.set(label, material);
      }
      const pole = new THREE.Mesh(streetSignPoleGeo, streetSignPoleMat);
      pole.position.set(x, STREET_SIGN_POLE_HEIGHT / 2, z); group.add(pole);
      const board = new THREE.Mesh(UNIT_PLANE_XY, material);
      board.scale.set(12 * STREET_SIGN_SCALE, 2, 1);
      board.rotation.y = axis === 'x' ? Math.PI / 2 : 0;
      board.position.set(x, STREET_SIGN_POLE_HEIGHT - 1.1, z); group.add(board);
    };
    const signSlide = (axis, gi, m) => {                              // slide a name board along its road, clear of every doorway on its (+) side
      const c = Math.floor(m / ROAD_SPACING), a = c * ROAD_SPACING;
      const doors = doorSpansForRoad(axis, gi, c).filter(r => r.side === 1).map(r => [r.a0, r.a1]);
      const q = freeSpot(m, a + aveHalfG(a) + CORNER_PAD + 2, a + ROAD_SPACING - aveHalfG(a + ROAD_SPACING) - CORNER_PAD - 2, doors, 3.5);
      return q === null ? m : q;
    };
    const SIGN_AT = ROAD_SPACING * 0.75;                                // 3/4 along each block: clear of the middle where garage entrances / shelters sit
    const firstMid = lo => (Math.ceil((lo - SIGN_AT) / ROAD_SPACING) * ROAD_SPACING) + SIGN_AT;   // first sign position >= lo
    for (let gx = Math.ceil(x0 / ROAD_SPACING) * ROAD_SPACING; gx < x1 && gx >= -5180 && gx <= 5180; gx += ROAD_SPACING)
      for (let m = firstMid(z0); m < z1 && Math.abs(m) < 5180; m += ROAD_SPACING) {
        if (!roadLive('x', Math.round(gx / ROAD_SPACING), m, 6)) continue;      // no name board beside a closed road
        addStreetNameSign(streetName('x', Math.round(gx / ROAD_SPACING)), gx + signOff(gx), signSlide('x', Math.round(gx / ROAD_SPACING), m), 'x');
      }
    for (let gz = Math.ceil(z0 / ROAD_SPACING) * ROAD_SPACING; gz < z1 && gz >= -5180 && gz <= 5180; gz += ROAD_SPACING)
      for (let m = firstMid(x0); m < x1 && Math.abs(m) < 5180; m += ROAD_SPACING) {
        if (!roadLive('z', Math.round(gz / ROAD_SPACING), m, 6)) continue;
        addStreetNameSign(streetName('z', Math.round(gz / ROAD_SPACING)), signSlide('z', Math.round(gz / ROAD_SPACING), m), gz + signOff(gz), 'z');
      }
  });
}

function unloadChunk(key) {
  const ch = loadedChunks.get(key);
  if (!ch) return;
  ch.dead = true;
  // Drop unfinished jobs immediately. Otherwise queued closures keep unloaded
  // chunks, their builders and geometry buffers alive while the player travels.
  for (let i = taskQueue.length - 1; i >= 0; i--) if (taskQueue[i].entry === ch) taskQueue.splice(i, 1);
  EXP.unloadChunk(ch);
  scene.remove(ch.group);
  ch.group.traverse(o => { if (o.isInstancedMesh) { tlLampMeshes.delete(o); o.dispose(); } });   // frees instance buffers; shared geometry/materials stay
  for (const d of ch.disposables) d.dispose();                         // per-chunk sign textures + materials
  loadedChunks.delete(key);
}

function distToChunk(cx, cz) {
  const x0 = cx * CHUNK_SIZE, z0 = cz * CHUNK_SIZE, px = player.position.x, pz = player.position.z;
  return Math.hypot(Math.max(x0 - px, 0, px - x0 - CHUNK_SIZE), Math.max(z0 - pz, 0, pz - z0 - CHUNK_SIZE));
}
const buildQueue = [];
let lastPcx = Infinity, lastPcz = Infinity;
function updateStreamedChunks(force = false) {
  const pcx = Math.floor(player.position.x / CHUNK_SIZE), pcz = Math.floor(player.position.z / CHUNK_SIZE);
  if (!force && pcx === lastPcx && pcz === lastPcz) return;
  lastPcx = pcx; lastPcz = pcz;
  buildQueue.length = 0;
  const range = Math.ceil(LOAD_RADIUS / CHUNK_SIZE);
  for (let dx = -range; dx <= range; dx++) for (let dz = -range; dz <= range; dz++) {
    const cx = pcx + dx, cz = pcz + dz;
    if (loadedChunks.has(chunkKey(cx, cz))) continue;
    const d = distToChunk(cx, cz);
    if (d <= LOAD_RADIUS) buildQueue.push({ cx, cz, d });
  }
  buildQueue.sort((a, b) => a.d - b.d);
  for (const [key, ch] of loadedChunks) if (distToChunk(ch.cx, ch.cz) > UNLOAD_RADIUS) unloadChunk(key);
}
function pumpChunks(budgetMs, minTasks = 1) {   // run queued chunk jobs until the frame budget is spent
  const t0 = performance.now();
  let n = 0;
  for (;;) {
    if (n >= minTasks && performance.now() - t0 >= budgetMs) break;
    if (!taskQueue.length) {
      if (!buildQueue.length) break;
      const c = buildQueue.shift(); buildChunkContent(c.cx, c.cz); continue;
    }
    const t = taskQueue.shift();
    if (!t.entry.dead) t.fn();
    n++;
  }
}

// ============================================================================
// AVATAR
// ============================================================================
let body;
const avatarDefaults = { gender: 'male', skin: '#70452f', hair: '#171513', style: 'Low cut', top: '#16834a', bottom: '#263d35', shoes: '#f3f3e9', name: 'New Lagosian' };
let avatarSettings = { ...avatarDefaults };
const AV = {};   // shared avatar geometries (created once)
const fallbackAvatar = new THREE.Group();
function avPart(geoKey, make, material, x, y, z, sx = 1, sy = 1, sz = 1) {
  const mesh = new THREE.Mesh(AV[geoKey] || (AV[geoKey] = make()), material);
  mesh.position.set(x, y, z); mesh.scale.set(sx, sy, sz); fallbackAvatar.add(mesh);
  return mesh;
}
function rebuildAvatar(opts = avatarSettings) {
  avatarSettings = { ...opts };
  fallbackAvatar.clear();
  const skin = mat(avatarSettings.skin, 0.72), hairMat = mat(avatarSettings.hair, 0.92), shirt = mat(avatarSettings.top);
  const trousers = mat(avatarSettings.bottom), shoe = mat(avatarSettings.shoes);
  body = avPart('body', () => new THREE.CapsuleGeometry(0.34, 0.72, 6, 12), shirt, 0, 1.08, 0, 1.05, 1, 0.72);
  avPart('neck', () => new THREE.CylinderGeometry(0.105, 0.12, 0.22, 12), skin, 0, 1.72, 0);
  avPart('head', () => new THREE.SphereGeometry(0.29, 20, 16), skin, 0, 2.02, 0, 0.88, 1.12, 0.9);
  avPart('hair', () => new THREE.SphereGeometry(0.295, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), hairMat, 0, 2.18, -0.005, 1, 0.7, 1);
  for (const side of [-1, 1]) {
    avPart('arm', () => new THREE.CapsuleGeometry(0.105, 0.53, 4, 8), skin, side * 0.39, 1.12, 0, 1, 1, 0.95).rotation.z = side * -0.12;
    avPart('leg', () => new THREE.CapsuleGeometry(0.135, 0.52, 4, 8), trousers, side * 0.16, 0.39, 0, 1, 1, 0.9);
    avPart('shoe', () => UNIT_BOX, shoe, side * 0.16, 0.105, -0.075, 0.22, 0.13, 0.38);
  }
}
player.add(fallbackAvatar);

// ----------------------------------------------------------------------------
// CHARACTER (GLB) TEXTURE BUDGET
// A 4K/8K texture decodes to 64-256 MB each (plus mipmaps on the GPU), so a single
// character can cost gigabytes. Textures are capped BEFORE they are decoded (Chrome/Android
// path), with a post-decode shrink as the fallback (Safari/iOS path).
// ----------------------------------------------------------------------------
const AVATAR_TEX_MAX = 512;   // memory budget (PERFORMANCE-BUDGET.md)
function imageSizeOf(b) {   // read width/height from the file header without decoding the pixels
  if (b[0] === 0x89 && b[1] === 0x50)   // PNG
    return { w: ((b[16] << 24) | (b[17] << 16) | (b[18] << 8) | b[19]) >>> 0, h: ((b[20] << 24) | (b[21] << 16) | (b[22] << 8) | b[23]) >>> 0 };
  if (b[0] === 0xff && b[1] === 0xd8) {   // JPEG: walk the markers to the first SOF
    let i = 2;
    while (i + 9 < b.length) {
      if (b[i] !== 0xff) { i++; continue; }
      const m = b[i + 1];
      if (m === 0xff) { i++; continue; }
      if (m === 0x01 || (m >= 0xd0 && m <= 0xd9)) { i += 2; continue; }
      if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { h: (b[i + 5] << 8) | b[i + 6], w: (b[i + 7] << 8) | b[i + 8] };
      i += 2 + ((b[i + 2] << 8) | b[i + 3]);
    }
    return null;
  }
  if (b[0] === 0x52 && b[1] === 0x49 && b[8] === 0x57) {   // WebP
    const t = String.fromCharCode(b[12], b[13], b[14], b[15]);
    if (t === 'VP8X') return { w: 1 + (b[24] | (b[25] << 8) | (b[26] << 16)), h: 1 + (b[27] | (b[28] << 8) | (b[29] << 16)) };
    if (t === 'VP8 ') return { w: (b[26] | (b[27] << 8)) & 0x3fff, h: (b[28] | (b[29] << 8)) & 0x3fff };
    if (t === 'VP8L') return { w: 1 + (b[21] | ((b[22] & 0x3f) << 8)), h: 1 + ((b[22] >> 6) | (b[23] << 2) | ((b[24] & 0x0f) << 10)) };
  }
  return null;
}
let capDepth = 0;   // how many model loads currently use the decode cap (the local character and other players' characters can overlap)
function capImageDecode(max) {   // while the GLB loads, decode oversized textures at a reduced size; returns an undo function
  const native = window.createImageBitmap;
  if (!native) return () => {};
  if (capDepth++ > 0) return () => { capDepth--; };   // the cap is already installed by another load: share it, the last one to finish removes it
  window.createImageBitmap = async function (src, opts) {
    try {
      if (src instanceof Blob) {
        const s = imageSizeOf(new Uint8Array(await src.slice(0, 262144).arrayBuffer()));
        if (s && s.w && s.h && Math.max(s.w, s.h) > max) {
          const k = max / Math.max(s.w, s.h);
          return await native.call(window, src, { ...(opts || {}), resizeWidth: Math.max(1, Math.round(s.w * k)), resizeHeight: Math.max(1, Math.round(s.h * k)), resizeQuality: 'medium' });
        }
      }
    } catch (_e) { /* fall through to a normal decode */ }
    return native.call(window, src, opts);
  };
  return () => { if (--capDepth === 0) window.createImageBitmap = native; };
}
function shrinkTexture(tex, max) {   // post-decode fallback (Safari/iOS decode on their own)
  const img = tex?.image;
  if (!img || !img.width || Math.max(img.width, img.height) <= max) return;
  const k = max / Math.max(img.width, img.height), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(img.width * k)); cv.height = Math.max(1, Math.round(img.height * k));
  cv.getContext('2d').drawImage(img, 0, 0, cv.width, cv.height);
  img.close?.();
  tex.image = cv; tex.needsUpdate = true;
}

let avatarMixer = null, avatarModel = null, avatarActions = {}, activeAvatarAction = null;
const avatarTemplates = {};   // gender -> { model, clips, baseY }: loaded character models that other players' characters are copied from
let avatarGroundAlignElapsed = 0;
try {
  const saved = JSON.parse(localStorage.getItem('til-character') || 'null');
  if (saved) {
    avatarSettings = { ...avatarDefaults, ...saved };
    const nameEl = document.querySelector('.player-name');
    if (nameEl) nameEl.textContent = saved.name || 'New Lagosian';
  }
} catch (_e) {}
player.position.set(0, 0, 5);

// Supabase persistence bridge. This exposes only the live character state; it does
// not change movement, map streaming, camera behaviour, or the character model.
window.tilGetGameState = () => ({
  appearance: { ...avatarSettings },
  position: {
    x: Number(player.position.x.toFixed(3)),
    y: ride ? 0 : Number(player.position.y.toFixed(3)),   // (never save the height of a bus floor)
    z: Number(player.position.z.toFixed(3)),
    rotationY: Number(player.rotation.y.toFixed(4))
  }
});
window.tilApplyGameState = state => {
  if (!state || typeof state !== 'object') return;
  if (state.appearance && typeof state.appearance === 'object') {
    const previousGender = avatarSettings.gender || 'male';
    avatarSettings = { ...avatarDefaults, ...state.appearance };
    rebuildAvatar(avatarSettings);
    try { localStorage.setItem('til-character', JSON.stringify(avatarSettings)); } catch (_) {}
    const nameEl = document.querySelector('.player-name');
    if (nameEl) nameEl.textContent = avatarSettings.name || 'New Lagosian';
    // Swap the rigged GLB only when the authenticated/saved gender changes.
    if ((avatarSettings.gender || 'male') !== previousGender && typeof window.tilLoadAvatarGender === 'function') {
      window.tilLoadAvatarGender(avatarSettings.gender || 'male');
    }
  }
  const p = state.position || {};
  const x = Number(p.x), z = Number(p.z);
  if (Number.isFinite(x) && Number.isFinite(z)) {
    player.position.set(
      Math.max(-WORLD_LIM, Math.min(WORLD_LIM, x)),
      Number.isFinite(Number(p.y)) ? Number(p.y) : 0,
      Math.max(-WORLD_LIM, Math.min(WORLD_LIM, z))
    );
    if (Number.isFinite(Number(p.rotationY))) player.rotation.y = Number(p.rotationY);
    updateStreamedChunks(true);
    updateCamera();
  }
};
window.dispatchEvent(new CustomEvent('til-game-ready'));

// The simple built-in character is shown straight away, so there is always a visible player
// (even while a big GLB downloads, or if it fails on a phone). The GLB replaces it when ready.
rebuildAvatar(avatarSettings);
player.visible = true;

const loadingBadge = document.createElement('div');
loadingBadge.id = 'modelLoading'; loadingBadge.textContent = 'Loading your character…';
document.body.appendChild(loadingBadge);

const AVATAR_FULL = './models/The_Miami_Dealer_mobile.glb';   // memory budget: the light model on every device
const AVATAR_MOBILE = './models/The_Miami_Dealer_mobile.glb';
const FEMALE_AVATAR = './models/Athletic_woman.glb'; // one optimised GLB serves desktop and mobile
const FEMALE_ANIM_SPEED = 0.85;   // playback speed of the female walk/run/idle animations (1 = original; lower = slower)
const AVATAR_MAX_BYTES = IS_MOBILE ? 12 * 1048576 : Infinity;
let avatarInfo = 'not loaded yet';
let avatarLoadToken = 0;
let avatarFetchController = null;
let loadedAvatarGender = null;
// Downloads the model while counting the REAL (decompressed) bytes, and stops as soon as the limit is passed.
// (Content-Length / xhr.total are the gzip size, which is why the old progress showed values like 380%.)
async function fetchCapped(url, maxBytes, onBytes, signal) {
  const r = await fetch(url, { signal });
  if (!r.ok) { const e = new Error('HTTP ' + r.status); e.missing = true; throw e; }
  const reader = r.body.getReader(), parts = [];
  let got = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    got += value.length;
    if (got > maxBytes) { reader.cancel(); const e = new Error('too big'); e.tooBig = true; throw e; }
    parts.push(value); onBytes?.(got);
  }
  const buf = new Uint8Array(got); let o = 0;
  for (const p of parts) { buf.set(p, o); o += p.length; }
  return buf.buffer;
}

const avatarTexReport = new Set();   // texture sizes actually in memory (shown in ?debug)
function attachAvatar(gltf, gender = 'male') {
  const model = gltf.scene;
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  model.scale.setScalar(2.35 / (size.y || 2.3));
  model.position.y -= new THREE.Box3().setFromObject(model).min.y;
  model.traverse(o => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = false;
    o.frustumCulled = false;   // skinned meshes can be culled wrongly by their bind-pose bounds
    // Face morph targets are never driven by this game, and three builds a float texture for them PER material
    // (the original GLB: 24 materials x 34 targets = ~2 GB). Strip them if an unoptimised GLB is ever used.
    if (o.geometry?.morphAttributes && Object.keys(o.geometry.morphAttributes).length) o.geometry.morphAttributes = {};
    o.morphTargetInfluences = undefined; o.morphTargetDictionary = undefined;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      if (IS_MOBILE) {   // phones: no normal/AO maps (small on screen, costly in memory and fill-rate)
        for (const k of ['normalMap', 'aoMap']) if (m[k]) { m[k].image?.close?.(); m[k] = null; m.needsUpdate = true; }
      }
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) {
        if (!m[k]) continue;
        shrinkTexture(m[k], AVATAR_TEX_MAX);
        avatarTexReport.add(k + ' ' + (m[k].image?.width || '?') + 'x' + (m[k].image?.height || '?'));
        if (IS_MOBILE && k === 'map') { m[k].generateMipmaps = false; m[k].minFilter = THREE.LinearFilter; }
      }
    }
  });
  fallbackAvatar.visible = false; body = undefined;
  avatarModel = model;
  player.add(avatarModel);
  buildFootSamples(model);
  avatarTemplates[gender] = { model, clips: gltf.animations || [], baseY: model.position.y, gender };   // other players of this gender are cloned from it
  if (gltf.animations?.length) {
    avatarMixer = new THREE.AnimationMixer(avatarModel);
    for (const clip of gltf.animations) {
      clip.tracks = clip.tracks.filter(t => !/^root.position(?:\(.*\))?$/i.test(t.name) && !/morphTargetInfluences/.test(t.name));
      avatarActions[clip.name.toLowerCase()] = avatarMixer.clipAction(clip);
    }
    activeAvatarAction = avatarActions[Object.keys(avatarActions).find(n => n.includes('idle')) || Object.keys(avatarActions)[0]];
    activeAvatarAction?.play();
  }
}


// FOOT GROUND ALIGNMENT (performance): the old code measured the character with Box3.setFromObject(model, true) every
// 80 ms. "precise" skins EVERY vertex of EVERY mesh on the CPU - with the female model that was millions of vertices
// per measurement and made the whole game stutter. Instead, pick the few vertices near the feet once, and skin only those.
let avatarFootSamples = [];
function buildFootSamples(model) {
  avatarFootSamples = [];
  model.updateMatrixWorld(true);
  const meshes = [], v = new THREE.Vector3();
  let minY = Infinity, maxY = -Infinity;
  model.traverse(o => { if (o.isMesh && o.geometry?.attributes?.position) meshes.push(o); });
  for (const m of meshes) {
    const n = m.geometry.attributes.position.count, step = Math.max(1, Math.floor(n / 4000));
    for (let i = 0; i < n; i += step) {
      (m.isSkinnedMesh ? m.getVertexPosition(i, v) : v.fromBufferAttribute(m.geometry.attributes.position, i)).applyMatrix4(m.matrixWorld);
      if (v.y < minY) minY = v.y; if (v.y > maxY) maxY = v.y;
    }
  }
  const limit = minY + (maxY - minY) * 0.12;   // lowest 12% of the body = feet / shoes
  for (const m of meshes) {
    const n = m.geometry.attributes.position.count, idx = [];
    for (let i = 0; i < n; i++) {
      (m.isSkinnedMesh ? m.getVertexPosition(i, v) : v.fromBufferAttribute(m.geometry.attributes.position, i)).applyMatrix4(m.matrixWorld);
      if (v.y <= limit) idx.push(i);
    }
    const keep = Math.max(1, Math.ceil(idx.length / 150));   // at most ~150 sample vertices per mesh
    const picked = idx.filter((_, k) => k % keep === 0);
    if (picked.length) avatarFootSamples.push({ mesh: m, idx: Int32Array.from(picked) });
  }
}
const _footV = new THREE.Vector3();
function measureFeetY() {
  if (!avatarModel || !avatarFootSamples.length) return NaN;
  avatarModel.updateMatrixWorld(true);
  let y = Infinity;
  for (const { mesh, idx } of avatarFootSamples) {
    for (let k = 0; k < idx.length; k++) {
      (mesh.isSkinnedMesh ? mesh.getVertexPosition(idx[k], _footV) : _footV.fromBufferAttribute(mesh.geometry.attributes.position, idx[k])).applyMatrix4(mesh.matrixWorld);
      if (_footV.y < y) y = _footV.y;
    }
  }
  return y;
}

function disposeCurrentAvatar() {
  if (avatarMixer) avatarMixer.stopAllAction();
  avatarMixer = null; avatarActions = {}; activeAvatarAction = null;
  loadedAvatarGender = null; avatarTexReport.clear(); avatarFootSamples = [];
  if (avatarModel) {
    player.remove(avatarModel);
    const isTemplate = Object.values(avatarTemplates).some(t => t.model === avatarModel);   // other players' characters share its geometry and textures: keep them alive
    if (!isTemplate) avatarModel.traverse(o => {
      if (o.geometry) o.geometry.dispose();
      for (const m of (Array.isArray(o.material) ? o.material : [o.material])) {
        if (!m) continue;
        for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) m[k]?.dispose?.();
        m.dispose?.();
      }
    });
    avatarModel = null;
  }
  fallbackAvatar.visible = true;
}

async function loadAvatarForGender(gender = 'male') {
  gender = String(gender).toLowerCase() === 'female' ? 'female' : 'male';
  if (loadedAvatarGender === gender && avatarModel) return;
  const token = ++avatarLoadToken;
  if (avatarFetchController) avatarFetchController.abort();
  avatarFetchController = new AbortController();
  disposeCurrentAvatar();
  const url = gender === 'female' ? FEMALE_AVATAR : (IS_MOBILE ? AVATAR_MOBILE : AVATAR_FULL);
  avatarInfo = 'downloading ' + url;
  loadingBadge.style.display = 'block';
  loadingBadge.textContent = 'Loading your character…';
  let buf;
  try {
    buf = await fetchCapped(url, AVATAR_MAX_BYTES, n => {
      if (token === avatarLoadToken) loadingBadge.textContent = 'Loading your character… ' + (n / 1048576).toFixed(1) + ' MB';
    }, avatarFetchController.signal);
  } catch (err) {
    if (token !== avatarLoadToken || err?.name === 'AbortError') return;
    avatarInfo = err.tooBig ? 'skipped: over ' + Math.round(AVATAR_MAX_BYTES / 1048576) + ' MB real size, too big for phone ' + url : err.missing ? 'missing ' + url : 'download failed ' + url;
    console.warn('Character model not used:', url, err.message);
    loadingBadge.textContent = 'Using simple character preview';
    setTimeout(() => { if (token === avatarLoadToken) loadingBadge.remove(); }, 2600);
    return;
  }
  if (token !== avatarLoadToken) return;
  avatarInfo = (buf.byteLength / 1048576).toFixed(1) + ' MB real size ' + url;
  const restoreDecode = capImageDecode(AVATAR_TEX_MAX);
  let settled = false;
  const fail = err => {
    if (settled) return; settled = true; restoreDecode();
    if (token !== avatarLoadToken) return;
    avatarInfo = 'failed ' + url; console.warn('Character model failed:', url, err);
    loadingBadge.textContent = 'Using simple character preview';
    setTimeout(() => { if (token === avatarLoadToken) loadingBadge.remove(); }, 2600);
  };
  new GLTFLoader().parse(buf, url.slice(0, url.lastIndexOf('/') + 1), gltf => {
    if (settled) return;
    if (token !== avatarLoadToken) {
      gltf.scene.traverse(o => { o.geometry?.dispose?.(); for (const m of (Array.isArray(o.material) ? o.material : [o.material])) m?.dispose?.(); });
      settled = true; restoreDecode(); return;
    }
    try { attachAvatar(gltf, gender); } catch (err) { fail(err); return; }
    if (gender === 'female') for (const a of Object.values(avatarActions)) a.setEffectiveTimeScale(FEMALE_ANIM_SPEED);
    settled = true; restoreDecode();
    loadedAvatarGender = gender;
    avatarInfo += ' - loaded; textures: ' + ([...avatarTexReport].join(', ') || 'none');
    loadingBadge.remove();
    toast(gender === 'female' ? 'Female character loaded' : 'Male character loaded');
  }, fail);
}

// ============================================================================
// OTHER PLAYERS' CHARACTERS (shared online world)
// Same-gender players are copies of the already loaded character model (shared geometry and textures: almost no extra memory).
// The other gender is loaded once on desktop. Until a model is available (and on phones for the other gender) a simple
// figure in the player's own colours is shown.
// ============================================================================
const remoteTemplateLoads = {};
function prepareRemoteModel(gltf) {
  const model = gltf.scene;
  const size = new THREE.Box3().setFromObject(model).getSize(new THREE.Vector3());
  model.scale.setScalar(2.35 / (size.y || 2.3));
  model.position.y -= new THREE.Box3().setFromObject(model).min.y;
  model.traverse(o => {
    if (!o.isMesh) return;
    o.frustumCulled = false;
    if (o.geometry?.morphAttributes && Object.keys(o.geometry.morphAttributes).length) o.geometry.morphAttributes = {};
    o.morphTargetInfluences = undefined; o.morphTargetDictionary = undefined;
    for (const m of Array.isArray(o.material) ? o.material : [o.material]) {
      if (!m) continue;
      if (IS_MOBILE) for (const k of ['normalMap', 'aoMap']) if (m[k]) { m[k].image?.close?.(); m[k] = null; m.needsUpdate = true; }   // phones: same savings as the local character
      for (const k of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'emissiveMap', 'aoMap']) if (m[k]) {
        shrinkTexture(m[k], AVATAR_TEX_MAX);
        if (IS_MOBILE && k === 'map') { m[k].generateMipmaps = false; m[k].minFilter = THREE.LinearFilter; }
      }
    }
  });
  for (const clip of gltf.animations || []) clip.tracks = clip.tracks.filter(t => !/^root.position(?:\(.*\))?$/i.test(t.name) && !/morphTargetInfluences/.test(t.name));
  return model;
}
// ---- the bus driver: a copy of the player's own character model (the male one), dressed in a navy uniform instead of the player's outfit.
// Geometry and textures are shared with the template (a copy only costs its bones); the materials are cloned so the recolouring never touches the player.
let driverTemplateAsked = false;
function makeBusDriverModel() {
  if (NO_AVATAR) return null;
  const t = avatarTemplates.male;
  if (!t) { if (!driverTemplateAsked) { driverTemplateAsked = true; loadRemoteTemplate('male').catch(() => { driverTemplateAsked = false; }); } return null; }
  const clone = SkeletonUtils.clone(t.model);
  const dress = m => {
    const c = m.clone(), n = (m.name || '').toLowerCase();
    if (/chain|aviator|watch|cross/.test(n)) c.visible = false;                         // no jewellery or sunglasses on duty
    else if (n === 'outfit') { c.map = null; c.color.set(0x1f3b64); }                    // navy uniform
    else if (/glove/.test(n)) { c.map = null; c.color.set(0x15181d); }
    else if (/sneaker leather/.test(n)) { c.map = null; c.color.set(0x0c0c0d); }        // black work shoes
    c.userData.cloned = true; return c;
  };
  clone.traverse(o => { if (!o.isMesh) return; o.frustumCulled = false; o.castShadow = o.receiveShadow = false; o.material = Array.isArray(o.material) ? o.material.map(dress) : dress(o.material); });
  return clone;
}
function freeBusDriverModel(model) {
  model.traverse(o => { if (!o.isMesh) return; o.skeleton?.dispose?.(); for (const m of Array.isArray(o.material) ? o.material : [o.material]) if (m?.userData?.cloned) m.dispose(); });
}
function loadRemoteTemplate(gender) {
  if (avatarTemplates[gender]) return Promise.resolve(avatarTemplates[gender]);
  if (NO_AVATAR) return Promise.resolve(null);
  if (remoteTemplateLoads[gender]) return remoteTemplateLoads[gender];
  const url = gender === 'female' ? FEMALE_AVATAR : (IS_MOBILE ? AVATAR_MOBILE : AVATAR_FULL);
  return remoteTemplateLoads[gender] = (async () => {
    let restore = null;
    try {
      const buf = await fetchCapped(url, AVATAR_MAX_BYTES, () => {}, new AbortController().signal);
      restore = capImageDecode(AVATAR_TEX_MAX);
      const gltf = await new Promise((res, rej) => new GLTFLoader().parse(buf, url.slice(0, url.lastIndexOf('/') + 1), res, rej));
      const model = prepareRemoteModel(gltf);
      avatarTemplates[gender] = { model, clips: gltf.animations || [], baseY: model.position.y, gender };
      return avatarTemplates[gender];
    } catch (e) {
      console.warn('Other players\' character model not loaded:', gender, e?.message || e);
      return null;
    } finally { restore?.(); delete remoteTemplateLoads[gender]; }
  })();
}
function buildFigure(ap) {
  const g = new THREE.Group();
  const d = avatarDefaults, skin = mat(ap.skin || d.skin, 0.72), hairM = mat(ap.hair || d.hair, 0.92), shirt = mat(ap.top || d.top);
  const trousers = mat(ap.bottom || d.bottom), shoe = mat(ap.shoes || d.shoes);
  const part = (key, make, material, x, y, z, sx = 1, sy = 1, sz = 1) => {
    const m = new THREE.Mesh(AV[key] || (AV[key] = make()), material); m.position.set(x, y, z); m.scale.set(sx, sy, sz); g.add(m); return m;
  };
  part('body', () => new THREE.CapsuleGeometry(0.34, 0.72, 6, 12), shirt, 0, 1.08, 0, 1.05, 1, 0.72);
  part('neck', () => new THREE.CylinderGeometry(0.105, 0.12, 0.22, 12), skin, 0, 1.72, 0);
  part('head', () => new THREE.SphereGeometry(0.29, 20, 16), skin, 0, 2.02, 0, 0.88, 1.12, 0.9);
  part('hair', () => new THREE.SphereGeometry(0.295, 16, 12, 0, Math.PI * 2, 0, Math.PI / 2), hairM, 0, 2.18, -0.005, 1, 0.7, 1);
  const arms = [], legs = [];
  for (const side of [-1, 1]) {
    const a = part('arm', () => new THREE.CapsuleGeometry(0.105, 0.53, 4, 8), skin, side * 0.39, 1.12, 0, 1, 1, 0.95); a.rotation.z = side * -0.12; arms.push(a);
    legs.push(part('leg', () => new THREE.CapsuleGeometry(0.135, 0.52, 4, 8), trousers, side * 0.16, 0.39, 0, 1, 1, 0.9));
    part('shoe', () => UNIT_BOX, shoe, side * 0.16, 0.105, -0.075, 0.22, 0.13, 0.38);
  }
  g.position.y = -0.2;   // the local character's feet stand on the ground slab top (y = -0.2)
  return { group: g, arms, legs };
}
function createRemoteAvatar(ap) {
  ap = ap || {};
  const gender = String(ap.gender).toLowerCase() === 'female' ? 'female' : 'male';
  const object = new THREE.Group();
  const st = { mixer: null, actions: {}, cur: null, anim: -1, clone: null, dead: false, tries: 0, timer: 0, t: 0, want: false };
  const figure = buildFigure(ap);
  object.add(figure.group);
  const pick = (anim, force) => {
    if (anim === st.anim && !force) return;
    st.anim = anim;
    if (!st.mixer) return;
    const names = Object.keys(st.actions);
    const idle = names.find(n => n.includes('idle')), walk = names.find(n => n.includes('walk')), run = names.find(n => n.includes('run'));
    const next = st.actions[anim === 0 ? (idle || names[0]) : anim === 2 ? (run || walk) : (walk || run)] || st.actions[names[0]];
    if (next && next !== st.cur) { next.reset().fadeIn(0.2).play(); st.cur?.fadeOut(0.2); st.cur = next; }
  };
  const useTemplate = t => {
    if (st.dead || !t || st.clone || !st.want) return;
    const clone = SkeletonUtils.clone(t.model);   // geometry and textures are shared with the template: a copy only costs its own bones
    clone.position.y = t.baseY - 0.2;   // same foot height as the local character
    object.add(clone); st.clone = clone; figure.group.visible = false;
    st.mixer = new THREE.AnimationMixer(clone);
    for (const clip of t.clips) {
      const a = st.mixer.clipAction(clip);
      if (gender === 'female') a.setEffectiveTimeScale(FEMALE_ANIM_SPEED);
      st.actions[clip.name.toLowerCase()] = a;
    }
    pick(Math.max(st.anim, 0), true);
  };
  const dropClone = () => {   // player is far away / outside the model budget: back to the light figure, bones released
    if (!st.clone) return;
    st.mixer?.stopAllAction(); st.mixer?.uncacheRoot?.(st.clone);
    st.clone.traverse(o => o.skeleton?.dispose?.());
    object.remove(st.clone);
    st.clone = null; st.mixer = null; st.actions = {}; st.cur = null; figure.group.visible = true;
  };
  const tryModel = async () => {
    if (st.dead || st.clone || !st.want || NO_AVATAR) return;
    let t = avatarTemplates[gender];
    const mineNow = (avatarSettings.gender || 'male') === gender;
    if (!t && !mineNow) t = await loadRemoteTemplate(gender);   // the other gender: loaded once for everybody (also on phones)
    if (st.dead || !st.want) return;
    if (t) useTemplate(t);
    else if (mineNow && ++st.tries < 40) st.timer = setTimeout(tryModel, 1500);   // our own model of that gender is still loading
  };
  return {
    object,
    setAnim: pick.bind(null),
    wantReal(on) {
      on = !!on;
      if (on === st.want) return;
      st.want = on; clearTimeout(st.timer); st.tries = 0;
      if (on) tryModel(); else dropClone();
    },
    update(dt) {
      if (st.mixer) { st.mixer.update(dt); return; }
      st.t += dt * (st.anim === 2 ? 10 : 6);
      const sw = st.anim ? Math.sin(st.t) * (st.anim === 2 ? 0.8 : 0.55) : 0;
      figure.legs[0].rotation.x = sw; figure.legs[1].rotation.x = -sw; figure.arms[0].rotation.x = -sw * 0.8; figure.arms[1].rotation.x = sw * 0.8;
    },
    dispose() {
      st.dead = true; clearTimeout(st.timer);
      dropClone();
      object.removeFromParent();
    }
  };
}

window.tilLoadAvatarGender = loadAvatarForGender;
if (NO_AVATAR) loadingBadge.remove(); else loadAvatarForGender(avatarSettings.gender || 'male');

// ============================================================================
// WEATHER, CAMERA, DAY/NIGHT
// ============================================================================
const rainGroup = new THREE.Group();
scene.add(rainGroup);
const RAIN_COUNT = IS_MOBILE ? 160 : 350;
const rainGeo = new THREE.BufferGeometry();
const rainPositions = new Float32Array(RAIN_COUNT * 3);
for (let i = 0; i < RAIN_COUNT; i++) {
  rainPositions[i * 3] = (Math.random() - 0.5) * 140; rainPositions[i * 3 + 1] = Math.random() * 35; rainPositions[i * 3 + 2] = (Math.random() - 0.5) * 140;
}
rainGeo.setAttribute('position', new THREE.BufferAttribute(rainPositions, 3));
const rainPoints = new THREE.Points(rainGeo, new THREE.PointsMaterial({ color: 0xd9efff, size: 0.35, transparent: true, opacity: 0.65 }));
rainPoints.frustumCulled = false;
rainGroup.add(rainPoints);
rainGroup.visible = false;

let ride = null;          // { routeId, m, lx, lz, rel, prevYaw, prevCam } while the player is inside a bus (lx across, lz along, world units, in the bus's own frame)
let busSysRef = null;     // the BRT bus system (set once it exists); buses are solid boxes for walkers and cars
let cameraMode = 0, weather = 'Clear', worldMinutes = LT.lagosMinutesOfDay(), lookAngle = 0, lookPitch = 0.12, cameraDistance = 120;
const CAMERA_DISTANCE_DEFAULT = 120, CAMERA_DISTANCE_MIN = 12, CAMERA_DISTANCE_MAX = CAMERA_DISTANCE_DEFAULT * 20;
function syncZoomControl() {
  const slider = document.getElementById('zoomSlider');
  if (!slider) return;
  const t = Math.log(cameraDistance / CAMERA_DISTANCE_MIN) /
    Math.log(CAMERA_DISTANCE_MAX / CAMERA_DISTANCE_MIN);
  slider.value = String(Math.round((1 - t) * 100));
}
function setCameraZoom(distance) {
  if (cameraMode === 1 || cameraMode === 3) setCameraMode(0);
  cameraDistance = Math.max(CAMERA_DISTANCE_MIN, Math.min(CAMERA_DISTANCE_MAX, distance));
  updateCamera();
  syncZoomControl();
}
function changeZoom(factor) {
  setCameraZoom(cameraDistance * factor);
}
// Default first person view on board a bus: just behind the driver, looking over the dash screen at the road.
// x / z are in the bus's own frame (x + is left, z + is forward), y is above the passenger's feet; world units.
const BUS_EYE = { x: -0.457, z: 9.809, y: 4.87, yaw: 0.05, pitch: 0.11 };
const modes = ['THIRD PERSON', 'FIRST PERSON', 'ISOMETRIC', 'IN-CAR VIEW'];
// 1 = first person (on foot) / DRIVER VIEW (in a car, through the driver's eyes); 3 = IN-CAR VIEW (cabin camera watching the driver and wheel)
function camLabel(m = cameraMode) { return m === 1 && activeVehicle ? 'DRIVER VIEW' : modes[m]; }
function setCameraMode(m) {
  cameraMode = m;
  camera.near = nearFor(m, cameraDistance); camera.updateProjectionMatrix();
  if ((m === 1 || m === 3) && activeVehicle) { lookAngle = player.rotation.y + Math.PI; lookPitch = 0.12; }   // start looking level, along the car
  const sm = document.querySelector('#cameraBtn small');
  if (sm) sm.textContent = camLabel(m);
  updateCamera();
}
const keys = {};

// Vehicle visuals: detailed Mercedes-Benz GLE GLB for GLE stock; lightweight fallback for other catalogue vehicles.
const vehicleBodyGeo = new THREE.BoxGeometry(2.15, 0.62, 4.25);
const vehicleCabinGeo = new THREE.BoxGeometry(1.68, 0.82, 2.15);
const vehicleWheelGeo = new THREE.CylinderGeometry(0.39, 0.39, 0.28, 12);
const vehicleGlassMat = new THREE.MeshStandardMaterial({ color: 0x8db9c9, roughness: 0.22, metalness: 0.12 });
const vehicleWheelMat = new THREE.MeshStandardMaterial({ color: 0x17191b, roughness: 0.9 });
const vehicleLightMat = new THREE.MeshBasicMaterial({ color: 0xfff0b0 });
// All vehicles are drawn at VEHICLE_SCALE x their real-world metre size so they match the oversized city
// (showroom door = 26 wide x 13 high, avenue = 48 wide). 4 -> GLE Coupe is ~20 long / ~8.6 wide / ~6.9 tall and fits the door and the lanes.
const VEHICLE_SCALE = 3.2;   // was 5, then 4: cars are now 36% smaller than the original so they fit the 48-wide avenues properly
const VEHICLE_ENTER_RANGE = 3.4 * VEHICLE_SCALE;     // how close (to the car's centre) you must stand to press E
const VEHICLE_HALF_W = Math.max(1.05, GLE_DIMENSIONS.width / 2) * VEHICLE_SCALE, VEHICLE_HALF_L = Math.max(2.4, GLE_DIMENSIONS.length / 2) * VEHICLE_SCALE;   // collision footprint = the full body of the car, so no part of it can enter anything
function makeVehicleVisual(color = 0x234f83, scale = 1, vehicleName = '') {
  const root = new THREE.Group();
  if (/gle|mercedes|benz|coupe/i.test(String(vehicleName))) {
    const gle = makeGLECoupe(color);                   // Mercedes-Benz GLE Coupe, built procedurally (see vehicles.js)
    root.add(gle);
    root.userData.wheels = gle.userData.wheels;        // the driving code reads wheels / lamps from the wrapper group
    root.userData.setLights = gle.userData.setLights;
    root.userData.setOccupant = gle.userData.setOccupant;   // cabin + steering wheel (without these the driving code never sees them)
    root.userData.setSteer = gle.userData.setSteer;
    root.userData.setSpeed = gle.userData.setSpeed;
    root.userData.setPedals = gle.userData.setPedals;
    root.userData.setTopSpeed = gle.userData.setTopSpeed;
    root.userData.eye = gle.userData.eye;
    root.userData.realisticModelLoaded = true;
  } else {
    const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.38, metalness: 0.42 });
    const bodyMesh = new THREE.Mesh(vehicleBodyGeo, paint); bodyMesh.position.y = 0.82; root.add(bodyMesh);
    const glass = vehicleGlassMat.clone();                    // own copy: it turns see-through while somebody is inside
    const cabin = new THREE.Mesh(vehicleCabinGeo, glass); cabin.position.set(0, 1.48, -0.22); root.add(cabin);   // glass greenhouse
    const roofSlab = new THREE.Mesh(new THREE.BoxGeometry(1.74, 0.07, 2.2), paint); roofSlab.position.set(0, 1.92, -0.22); root.add(roofSlab);
    for (const px of [-0.84, 0.84]) for (const pz of [-1.27, 0.83]) { const pil = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.84, 0.08), paint); pil.position.set(px, 1.48, pz); root.add(pil); }
    attachCabin(root, paint, glass, new THREE.MeshStandardMaterial({ color: 0xd7dade, roughness: 0.2, metalness: 0.9 }), { scale: 0.8, x: 0, y: 0.27, z: -0.14 });
    for (const x of [-1.06, 1.06]) for (const z of [-1.35, 1.35]) {
      const wheel = new THREE.Mesh(vehicleWheelGeo, vehicleWheelMat); wheel.rotation.z = Math.PI / 2; wheel.position.set(x, 0.42, z); root.add(wheel);
    }
    for (const x of [-0.72, 0.72]) { const lamp = new THREE.Mesh(new THREE.BoxGeometry(0.34,0.16,0.08), vehicleLightMat); lamp.position.set(x,0.83,2.14); root.add(lamp); }
    const lampRig = makeLampRig(root, { headX: 0.72, headY: 0.83, headZ: 2.16, tailX: 0.72, tailY: 0.83, tailZ: -2.16, tailBoxes: true, revX: 0.30, revY: 0.62, sigX: 0.98, sigFY: 0.83, sigFZ: 2.14, sigRY: 0.83, sigRZ: -2.14 });
    root.userData.setLights = (o = {}) => { lampRig.update(o); root.userData.setDash?.(o); };
  }
  root.scale.setScalar(scale * VEHICLE_SCALE);
  return root;
}
let dealerCatalogue = [], dealerDisplayGroups = [], displayVehicles = [], parkedVehicles = [], activeVehicle = null, vehicleSpeed = 0;
let headlightsOn = false, vehSteer = 0, vehPrevYaw = 0, vehBraking = false;
let signalMode = 0, sigTurned = false;   // turn signals: 0 off, 1 left, 2 right, 3 hazards
const sigLit = (mode) => { const on = (Math.floor(performance.now() / 350) & 1) === 0; return { sigL: on && (mode === 1 || mode === 3), sigR: on && (mode === 2 || mode === 3) }; };   // everyone blinks in step
function setSignal(m) {
  signalMode = signalMode === m ? 0 : m; sigTurned = false;
  if (activeVehicle) toast(['Signals OFF', 'Left signal ON', 'Right signal ON', 'Hazard lights ON'][signalMode]);
}
const TYRE_LOCK = Math.PI / 3, WHEEL_LOCK = Math.PI * 2;   // front tyres turn 60 degrees each way (doubled) while the steering wheel turns a full 360 degrees each way (720 lock to lock)
// Chase camera: sits behind the car and keeps whatever angle the player drags to, while following the car's turns.
function chaseCamBehind(yaw) { lookAngle = yaw + Math.PI; vehPrevYaw = yaw; }
// Two real spot lights shared by whichever car is being driven (created once, so turning them on never recompiles shaders).
const carBeams = IS_MOBILE ? [] : [0, 1].map(() => { const L = new THREE.SpotLight(0xfff4e0, 0, 170, 0.5, 0.6, 1); scene.add(L, L.target); return L; });
function setHeadlights(on) {
  headlightsOn = !!on;
  if (activeVehicle) toast(headlightsOn ? 'Headlights ON · H to switch off' : 'Headlights OFF');
}
// ============================================================================
// VEHICLE PERFORMANCE (set by the admin for each model) + 5-DIGIT START PIN
// Only the numbers the admin sets change how a car performs: top speed, acceleration (1-100), braking (1-100) and
// engine power. Steering lock, turning angle and wheel turn are the Mercedes-Benz GLE 53 AMG Coupe's, for every car.
// Every owned car must be started with its PIN before it will move (showroom demo cars have no PIN).
// ============================================================================
const vehicleSpecs = new Map();   // catalogue id -> specs row set by the admin
const clampN = (x, a, b) => Math.max(a, Math.min(b, x));
function vehPerf(v) { const id = v?.catalogId || v?.catalogue?.id; return perfFromSpecs((id && vehicleSpecs.get(id)) || v?.specs || v?.catalogue); }   // the admin's live row for this model wins (top speed, acceleration, braking, power)
async function refreshSpecs(v) {   // re-read the model's row from the catalogue so what the admin sets IS how the car drives (and what the speedometer shows)
  const id = v?.catalogId || v?.catalogue?.id, sb = window.tilSupabase; if (!id || !sb) return;
  try { const { data } = await sb.from('til_vehicle_catalog').select('*').eq('id', id).maybeSingle(); if (data) { vehicleSpecs.set(id, data); if (v.catalogue && v.catalogue.id === id) Object.assign(v.catalogue, data); v.specs = data; } } catch (_) {}
}   // owned car: its model's specs; showroom demo car: the catalogue row
async function loadOwnedSpecs() {
  const sb = window.tilSupabase;
  const ids = [...new Set((window.tilPlayerData?.ownedVehicles || []).map(r => r.catalog_vehicle_id).filter(Boolean))];
  if (!sb || !ids.length) return;
  try { const { data } = await sb.from('til_vehicle_catalog').select('*').in('id', ids); (data || []).forEach(r => vehicleSpecs.set(r.id, r)); } catch (_) {}
}
window.addEventListener('til-player-data-loaded', () => { if (window.tilGetUserId?.()) loadOwnedSpecs(); });

const pinEl = document.createElement('div');
pinEl.id = 'startPinWindow';
document.head.insertAdjacentHTML('beforeend', `<style>
#startPinWindow{position:fixed;left:50%;bottom:90px;transform:translate(-50%,16px);width:min(300px,calc(100vw - 20px));box-sizing:border-box;padding:14px;border-radius:18px;background:rgba(16,40,66,.78);color:#fff;border:1px solid rgba(160,205,255,.5);box-shadow:0 10px 30px rgba(0,0,0,.35);backdrop-filter:blur(8px);-webkit-backdrop-filter:blur(8px);font:13px/1.35 "DM Sans",system-ui,sans-serif;z-index:1600;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;text-align:center;-webkit-user-select:none;user-select:none}
#startPinWindow.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#startPinWindow .sp-eyebrow{font-size:9px;font-weight:800;letter-spacing:1.6px;color:#cfe6ff}
#startPinWindow .sp-title{font-size:16px;font-weight:800;margin:2px 0 8px}
#startPinWindow .sp-dots{font-size:26px;letter-spacing:10px;margin:4px 0;min-height:34px}
#startPinWindow .sp-msg{min-height:18px;font-size:12px;color:#ffd9a6;font-weight:700;margin-bottom:6px}
#startPinWindow .sp-pad{display:grid;grid-template-columns:repeat(3,1fr);gap:7px}
#startPinWindow .sp-pad button{height:46px;border:0;border-radius:11px;background:rgba(255,255,255,.2);color:#fff;font:800 19px system-ui,sans-serif;cursor:pointer;padding:0}
#startPinWindow .sp-pad button:active{background:rgba(255,255,255,.38)}
#startPinWindow .sp-out{margin-top:9px;width:100%;border:0;border-radius:10px;padding:10px;background:rgba(0,20,50,.5);color:#fff;font:700 12px system-ui,sans-serif;cursor:pointer}
#startPinWindow .sp-hint{font-size:10px;color:#cfe6ff;margin-top:7px}
@media(max-width:700px){#startPinWindow{bottom:150px}}
</style>`);
document.body.appendChild(pinEl);
let pinVeh = null, pinBuf = '', pinMsg = '', pinFails = 0, pinLockUntil = 0, pinBusy = false;
function renderPin() {
  if (!pinVeh) return;
  const name = String(pinVeh.name || 'your car').replace(/[&<>"']/g, '');
  pinEl.innerHTML = `<div class="sp-eyebrow">START THE ENGINE${pinVeh.carId ? ' · ' + String(pinVeh.carId).replace(/[^A-Za-z0-9-]/g, '') : ''}</div><div class="sp-title">${name}</div>
    <div class="sp-dots">${[0, 1, 2, 3, 4].map(i => i < pinBuf.length ? '●' : '○').join('')}</div><div class="sp-msg">${pinMsg || (pinVeh.foreign ? 'Enter the 5-digit PIN the owner gave you' : 'Enter your 5-digit start PIN')}</div>
    <div class="sp-pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-k="${n}">${n}</button>`).join('')}<button type="button" data-k="del" aria-label="Delete">⌫</button><button type="button" data-k="0">0</button><button type="button" data-k="cancel" aria-label="Cancel">✕</button></div>
    <button class="sp-out" type="button" data-k="cancel">${pinVeh.foreign ? 'Cancel' : 'Get out of the car'}</button><div class="sp-hint">${pinVeh.foreign ? 'This car belongs to another player. Ask them for its PIN.' : 'The PIN was mailed to you when you bought the car.'}</div>`;
}
function askStartPin(v) { pinVeh = v; pinBuf = ''; pinMsg = ''; renderPin(); pinEl.classList.add('show'); }
function hideStartPin() { pinEl.classList.remove('show'); pinVeh = null; pinBuf = ''; pinMsg = ''; }
function pinPress(k) {
  if (!pinVeh) return;
  if (k === 'cancel') { if (pinVeh.foreign) { hideStartPin(); return; } exitVehicle(); return; }
  if (pinBusy) return;
  if (Date.now() < pinLockUntil) { pinMsg = 'Too many wrong tries. Wait a moment.'; renderPin(); return; }
  if (k === 'del') pinBuf = pinBuf.slice(0, -1);
  else if (/^[0-9]$/.test(k) && pinBuf.length < 5) pinBuf += k;
  pinMsg = '';
  if (pinBuf.length === 5) {
    if (pinVeh.foreign) { checkBorrowPin(); return; }   // another player's car: the server checks the PIN
    if (pinBuf === String(pinVeh.pin)) {
      const v = pinVeh; v.engineOn = true; pinFails = 0; hideStartPin(); toast('Engine started · WASD to drive · E to exit'); return;
    }
    pinFails++; pinBuf = ''; pinMsg = 'Wrong PIN. Try again.';
    if (pinFails >= 5) { pinFails = 0; pinLockUntil = Date.now() + 30000; pinMsg = 'Too many wrong tries. Wait 30 seconds.'; }
  }
  renderPin();
}
pinEl.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) pinPress(b.dataset.k); });
window.addEventListener('keydown', e => {   // while the PIN window is open the keyboard types the PIN and nothing else
  if (!pinVeh) return;
  const k = e.key;
  if (/^[0-9]$/.test(k)) pinPress(k); else if (k === 'Backspace') pinPress('del'); else if (k === 'Escape') pinPress('cancel');
  e.preventDefault(); e.stopPropagation();
}, true);
function colorInt(hex) { return /^#[0-9a-f]{6}$/i.test(hex || '') ? parseInt(hex.slice(1), 16) : 0x234f83; }

// ---- 5-minute test drive of showroom demo cars: the car returns to the shop and the driver is put out automatically ----
const TEST_DRIVE_MS = 5 * 60 * 1000;
const testBanner = document.createElement('div');
testBanner.style.cssText = 'position:fixed;left:50%;top:64px;transform:translateX(-50%);z-index:1500;display:none;padding:7px 16px;border-radius:999px;background:rgba(18,76,134,.82);color:#fff;border:1px solid rgba(160,205,255,.6);font:800 12px/1.2 system-ui,sans-serif;letter-spacing:.04em;box-shadow:0 6px 20px rgba(0,0,0,.3);pointer-events:none';
document.body.appendChild(testBanner);
setInterval(() => {
  const v = activeVehicle;
  if (!v || !v.display || !v.testEndsAt) { testBanner.style.display = 'none'; return; }
  const left = v.testEndsAt - Date.now();
  if (left <= 0) { testBanner.style.display = 'none'; v.timedOut = true; exitVehicle(); return; }
  const m = Math.floor(left / 60000), sec = String(Math.floor((left % 60000) / 1000)).padStart(2, '0');
  testBanner.textContent = `TEST DRIVE · ${m}:${sec} LEFT`;
  testBanner.style.background = left < 30000 ? 'rgba(170,40,40,.88)' : 'rgba(18,76,134,.82)';
  testBanner.style.display = 'block';
}, 250);

// ---- the Account page changed an owned car (sold it / changed its PIN) ----
async function syncParkedVehicles() {   // a car that was sold (or transferred) must disappear from the seller's world
  const sb = window.tilSupabase;
  if (!sb || !window.tilGetUserId?.() || !parkedVehicles.length) return;
  try {
    const { data, error } = await sb.from('til_owned_vehicles').select('id');
    if (error || !Array.isArray(data)) return;   // never remove anything on a failed check
    const mine = new Set(data.map(r => r.id));
    for (const pv of [...parkedVehicles]) {
      if (pv.world || mine.has(pv.id) || String(pv.id).startsWith('owned-')) continue;
      if (activeVehicle === pv) exitVehicle();
      scene.remove(pv.root); parkedVehicles.splice(parkedVehicles.indexOf(pv), 1);
    }
  } catch (_) {}
}
window.addEventListener('til-player-data-loaded', () => {
  syncParkedVehicles();
  const rows = window.tilPlayerData?.ownedVehicles || [];
  for (const pv of parkedVehicles) { const r = rows.find(x => x.id === pv.id); if (r) { pv.pin = r.start_pin || pv.pin; pv.carId = r.unit_id || pv.carId; } }
});
window.addEventListener('til-vehicle-transferred', e => {
  const i = parkedVehicles.findIndex(x => x.id === e.detail?.id);
  if (i < 0) return;
  const pv = parkedVehicles[i];
  if (activeVehicle === pv) exitVehicle();
  scene.remove(pv.root); parkedVehicles.splice(i, 1);
});

function clearDealerDisplays() { stockedShops.clear(); stockOnShow = []; for (const g of dealerDisplayGroups) { scene.remove(g); g.traverse(o=>{ if(o.material && o.material!==vehicleGlassMat && o.material!==vehicleWheelMat && o.material!==vehicleLightMat) o.material.dispose?.(); }); } dealerDisplayGroups=[]; displayVehicles=[]; }
function renderDealerDisplays(catalogue) {
  clearDealerDisplays();
  const display = catalogue.filter(v=>v.active && Number(v.total_stock)>Number(v.sold_count||0));
  if (!display.length) return;
  // One display car per catalogue model (only while stock remains: total_stock > sold_count), same on all 20 branches.
  // 6 cars per row, 2 rows (cars are ~25 long); every display car can be entered with E and test-driven.
  stockOnShow = display; spawnNearDisplays();
}
let stockOnShow = []; const stockedShops = new Set();
function spawnNearDisplays() {
  for (const shop of dealerShops) if (!stockedShops.has(shop) && Math.hypot(shop.x - player.position.x, shop.z - player.position.z) < 900) { stockedShops.add(shop); stockShop(shop); }
}
function stockShop(shop) {
  stockOnShow.slice(0, 12).forEach((v,i)=>{
    const col = v.display_color ? colorInt(v.display_color) : [0x234f83,0x8a2028,0x777777,0xddd4bd,0x1d563e,0x282828][i%6];
    const g = makeVehicleVisual(col,1,v.name);
    g.position.set(shop.x + (-50 + (i%6)*20), 0.3, shop.z - 20 + Math.floor(i/6)*34);
    g.rotation.y = Math.PI; g.userData.shop = shop; g.userData.home = { x:g.position.x, y:g.position.y, z:g.position.z, ry:Math.PI }; g.visible = false;   // cars face the entrance (-Z)
    scene.add(g); dealerDisplayGroups.push(g);
    displayVehicles.push({ id:`display-${shop.id}-${v.id||i}`, name:v.name, root:g, display:true, catalogue:v, color:'#'+col.toString(16).padStart(6,'0') });
  });
}
// Showroom cars only exist visually while their showroom is near (otherwise they would hover over empty ground).
setInterval(() => { spawnNearDisplays(); const px = player.position.x, pz = player.position.z; for (const g of dealerDisplayGroups) { const s = g.userData.shop; if (s) g.visible = !g.userData.remoteTest && (g.userData.driven || (Math.abs(s.x - px) < 420 && Math.abs(s.z - pz) < 420)); } }, 700);
function currencyNGN(n) { return '₦'+Number(n||0).toLocaleString('en-NG'); }
async function fetchDealerCatalogue() {
  const sb=window.tilSupabase; if(!sb || !window.tilGetUserId?.()) throw new Error('Please sign in to view the vehicle catalogue.');
  const {data,error}=await sb.from('til_vehicle_catalog').select('*').eq('active',true).order('name');
  if(error) throw error; dealerCatalogue=data||[]; renderDealerDisplays(dealerCatalogue); return dealerCatalogue;
}
function spawnPurchasedVehicle(vehicle, shop) {
  // The new car waits on the forecourt in front of the entrance (facing the road). The buyer steps out beside it and must
  // get in (E) and enter the start PIN that was mailed to them before it will move.
  const point=[shop.x,shop.z-GARAGE_D/2-20]; const car=makeVehicleVisual(colorInt(vehicle.color),1,vehicle.name||vehicle.vehicle_name);
  car.position.set(point[0],0.3,point[1]); car.rotation.y=Math.PI; scene.add(car);
  const owned={id:vehicle.id||vehicle.owned_vehicle_id||('owned-'+Date.now()),name:vehicle.name||vehicle.vehicle_name,root:car,carId:vehicle.carId||null,color:vehicle.color,pin:vehicle.pin||null,catalogId:vehicle.catalogId,specs:vehicle.specs||vehicleSpecs.get(vehicle.catalogId)};
  parkedVehicles.push(owned);
  saveParking(owned, point[0], point[1], Math.PI);
  player.position.set(point[0]+VEHICLE_HALF_W+4,0,point[1]); player.rotation.y=-Math.PI/2; lookAngle=player.rotation.y; player.visible=true;
  toast('Your new car is on the forecourt. Press E beside it, then enter the start PIN from your mail.');
}
// Solid cars: is the point (x,z) inside any parked / showroom car's footprint? (the car being driven is skipped)
// ============================================================================
// COLLISION (shape based, see collision.js)
// Walking players are circles, cars are oriented boxes (their full body), buildings / walls / trees / poles / pitches are boxes.
// Nothing may overlap anything else, not even by a corner. Other players and the cars they drive are solid too.
// ============================================================================
let mp = null;                 // the multiplayer world (created at the end of this file)
let netAnim = 0;               // 0 idle, 1 walking, 2 running: sent to other players
const WALKER_R = 0.5, SKIN = 0.06;
const _rects = [];
function staticRectsNear(x, z, rad) {   // every fixed box (buildings, walls, trees, poles, pitches, shelters) near a point
  _rects.length = 0;
  const x0 = x - rad, x1 = x + rad, z0 = z - rad, z1 = z + rad;
  for (let bi = Math.floor(x0 / ROAD_SPACING); bi <= Math.floor(x1 / ROAD_SPACING); bi++)
    for (let bj = Math.floor(z0 / ROAD_SPACING); bj <= Math.floor(z1 / ROAD_SPACING); bj++) { const r = infillAt(bi, bj); if (r) _rects.push(r); }
  for (let gx = Math.floor(x0 / CELL); gx <= Math.floor(x1 / CELL); gx++)
    for (let gz = Math.floor(z0 / CELL); gz <= Math.floor(z1 / CELL); gz++) { const l = detailGrid.get(gx + ',' + gz); if (l) for (const b of l) _rects.push(b); }
  for (let gx = Math.floor(x0 / STREET_BLOCK_CELL); gx <= Math.floor(x1 / STREET_BLOCK_CELL); gx++)
    for (let gz = Math.floor(z0 / STREET_BLOCK_CELL); gz <= Math.floor(z1 / STREET_BLOCK_CELL); gz++) { const l = streetBlockGrid.get(gx + ',' + gz); if (l) for (const b of l) _rects.push(b); }
  for (const b of amenityColliders) if (b.maxX >= x0 && b.minX <= x1 && b.maxZ >= z0 && b.minZ <= z1) _rects.push(b);
  return _rects;
}
const carObb = v => ({ x: v.root.position.x, z: v.root.position.z, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L, yaw: v.root.rotation.y });
function forEachSolidCar(x, z, rad, skip, fn) {   // parked, showroom and other players' cars near a point
  for (const list of [parkedVehicles, displayVehicles]) for (const v of list) {
    if (v === skip || !v.root.visible) continue;
    if (Math.abs(v.root.position.x - x) > rad || Math.abs(v.root.position.z - z) > rad) continue;
    fn(v);
  }
  taxiSys?.forEachSolid(x, z, rad, v => { if (v !== skip) fn(v); });
}
const sameLevel = q => Math.abs((q.y || 0) - player.position.y) < 8;   // same deck / ground level as the player
const trainBoxes = () => (EXP.trainBoxes || []).filter(sameLevel);
// How deep a walking player standing at (x, z) would be inside something: > 0 = overlapping, <= 0 = clear.
function walkerPenetration(x, z) {
  let pen = -Infinity;
  for (const b of staticRectsNear(x, z, WALKER_R + 2)) { const p = circleVsAabb(x, z, WALKER_R, b, SKIN); if (p > pen) pen = p; }
  forEachSolidCar(x, z, VEHICLE_HALF_L + 3, activeVehicle, v => { const p = circleVsObb(x, z, WALKER_R, carObb(v), SKIN); if (p > pen) pen = p; });
  if (busSysRef && !ride) busSysRef.forEachBox(x, z, WALKER_R + 4, q => { if (!sameLevel(q)) return; const p = circleVsObb(x, z, WALKER_R, q, SKIN); if (p > pen) pen = p; });   // a bus is solid
  for (const q of trainBoxes()) { const p = circleVsObb(x, z, WALKER_R, q, SKIN); if (p > pen) pen = p; }   // a train is solid
  if (mp) for (const w of mp.walkers()) { const p = circleVsCircle(x, z, WALKER_R, w.x, w.z, w.r, SKIN); if (p > pen) pen = p; }
  if (Math.abs(x) > 5000 || Math.abs(z) > 5000 || player.position.y > 0.5 || Math.abs(Math.abs(x) - 1890) < 60 || Math.abs(Math.abs(z) - 1890) < 60) { const p = EXP.walkerPen(x, z, WALKER_R, player.position.y); if (p > pen) pen = p; }   // rivers, sea, bridges, flyovers, new-city buildings
  return pen;
}
// Would a car with its centre at (cx, cz) and heading yaw overlap anything?
function carBlockedObb(cx, cz, yaw, skip) {
  const o = { x: cx, z: cz, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L, yaw }, reach = Math.hypot(o.hw, o.hl) + 1;
  for (const b of staticRectsNear(cx, cz, reach)) if (obbVsAabb(o, b, SKIN)) return true;
  let hit = false;
  forEachSolidCar(cx, cz, reach * 2, skip, v => { if (!hit && obbVsObb(o, carObb(v), SKIN)) hit = true; });
  if (hit) return true;
  if (busSysRef) busSysRef.forEachBox(cx, cz, reach, q => { if (!hit && sameLevel(q) && obbVsObb(o, q, SKIN)) hit = true; });   // a bus is solid
  if (hit) return true;
  if (trainBoxes().some(q => obbVsObb(o, q, SKIN))) return true;
  if (mp) for (const w of mp.walkers()) if (obbVsCircle(o, w.x, w.z, w.r, SKIN)) return true;
  if (EXP.carBlocked(cx, cz, yaw, o.hw, o.hl, player.position.y)) return true;
  return false;
}
function nearestVehicle() {   // closest parked OR showroom display car within reach
  let best = null, bd = VEHICLE_ENTER_RANGE;
  for (const v of [...parkedVehicles, ...displayVehicles]) {
    if (!v.root.visible || v.remoteDriver || v.temp) continue;   // a car another player is driving (or test-driving) cannot be entered
    const d = Math.hypot(v.root.position.x - player.position.x, v.root.position.z - player.position.z);
    if (d < bd) { bd = d; best = v; }
  }
  return best;
}

// ---- driving another player's car: the owner tells you the car's PIN, the server checks it, the car stays theirs ----
function askBorrowPin(v) { pinVeh = v; pinBuf = ''; pinMsg = ''; pinBusy = false; renderPin(); pinEl.classList.add('show'); }
async function checkBorrowPin() {
  const v = pinVeh, pin = pinBuf;
  pinBusy = true; pinMsg = 'Checking PIN…'; renderPin();
  const r = mp ? await mp.claimCar(v, pin) : { ok: false, reason: 'network' };
  pinBusy = false;
  if (pinVeh !== v) {   // the window was closed while the server was checking
    if (r.ok) { const p = v.root.position; mp.saveDriven(v, p.x, p.z, v.root.rotation.y, null, true); }
    return;
  }
  if (r.ok) { hideStartPin(); v.pin = null; enterVehicle(v); v.engineOn = true; return; }
  pinBuf = '';
  pinMsg = r.reason === 'wrong_pin' ? `Wrong PIN. ${r.attempts_left ?? ''} ${r.attempts_left === 1 ? 'try' : 'tries'} left.`
    : r.reason === 'locked' ? `Too many wrong tries. Wait ${r.retry_seconds || 30} seconds.`
    : r.reason === 'in_use' ? 'Someone else is driving this car.'
    : r.reason === 'not_found' ? 'This car no longer exists.'
    : r.reason === 'setup_missing' ? 'Car sharing is not set up yet (run multiplayer-world-setup.sql in Supabase).'
    : 'Could not check the PIN. Check your connection.';
  renderPin();
}
function tryEnterVehicle(v) {
  if (!v || activeVehicle || taxiRiding()) return;
  if (v.remoteDriver) { toast('Another player is driving this car.'); return; }
  if (v.display || !mp || !mp.isRunning()) { enterVehicle(v); return; }
  if (v.foreign) { askBorrowPin(v); return; }
  enterVehicle(v);   // my own car: take it at once, the server confirms (nobody else may be driving it)
  v.claimed = true;
  mp.claimCar(v, null).then(r => {
    if (r && r.ok === false && r.reason === 'in_use' && activeVehicle === v) { v.claimed = false; v.noSave = true; hideStartPin(); exitVehicle(); v.noSave = false; toast('Another player is driving your car right now.'); }
    else if (r && r.ok === false) v.claimed = false;
  });
}
// ---- cars of other players (parked, or being driven by someone else) ----
function createWorldCar(info) {
  if (!info || !info.id) return null;
  const have = parkedVehicles.find(c => c.id === info.id);
  if (have) return have;
  const myId = window.tilGetUserId?.() || null, mine = !!info.owner && info.owner === myId;
  const root = makeVehicleVisual(colorInt(info.color), 1, info.name || '');
  root.rotation.y = Number(info.yaw) || 0; root.position.set(Number(info.x) || 0, 0, Number(info.z) || 0); root.position.y = carRestY(root, root.position.x, root.position.z, root.rotation.y); scene.add(root);
  const row = mine ? (window.tilPlayerData?.ownedVehicles || []).find(r => r.id === info.id) : null;
  const car = { id: info.id, name: info.name || 'Car', root, carId: null, color: info.color, pin: mine ? (row?.start_pin || null) : null, catalogId: info.catalogId,
                specs: vehicleSpecs.get(info.catalogId), ownerId: info.owner || null, foreign: !mine, world: true, temp: !!info.temp };
  parkedVehicles.push(car);
  warmCarShaders(car);
  return car;
}
function removeTempCar(car) {   // a showroom car somebody test-drove: it went back to the shop, so the visitor's copy disappears
  if (!car) return;
  const i = parkedVehicles.indexOf(car); if (i >= 0) parkedVehicles.splice(i, 1);
  scene.remove(car.root);
  car.root.traverse(o => { o.geometry?.dispose?.(); for (const m of (Array.isArray(o.material) ? o.material : [o.material])) if (m && m !== vehicleGlassMat && m !== vehicleWheelMat && m !== vehicleLightMat) m.dispose?.(); });
}
function setDisplayRemote(id, on) { const d = displayVehicles.find(x => x.id === id); if (d) { d.root.userData.remoteTest = !!on; if (on) d.root.visible = false; } }
function pruneWorldCars(x, z, maxDist, keep) {   // forget other players' cars that are far away (or all of them, maxDist < 0)
  for (let i = parkedVehicles.length - 1; i >= 0; i--) {
    const c = parkedVehicles[i];
    if (!c.world || c.claimed || c === activeVehicle || c.remoteDriver) continue;
    if (maxDist >= 0 && (keep.has(c.id) || Math.hypot(c.root.position.x - x, c.root.position.z - z) <= maxDist)) continue;
    scene.remove(c.root); parkedVehicles.splice(i, 1);
  }
}
// The first time anybody sits in a car the cabin is built and the body/glass materials are recompiled (clipped body, see-through glass).
// Done on the spot that froze the camera for a moment. Do it once, quietly, right after the first car appears; every later car reuses the compiled shaders.
let carShadersWarm = false;
function warmCarShaders(car) {
  if (carShadersWarm || !car?.root?.userData?.setOccupant) return;
  setTimeout(() => {
    if (carShadersWarm || car === activeVehicle || !car.root.parent) return;
    carShadersWarm = true;
    const u = car.root.userData;
    try {
      u.setOccupant(true, false, true);
      if (renderer.compileAsync) renderer.compileAsync(scene, camera).catch(() => {}); else renderer.compile(scene, camera);
      u.setOccupant(false, false);
    } catch (_) { try { u.setOccupant(false, false); } catch (__) {} }
  }, 1200);
}
function applyRemoteCar(car, s, dt, final) {   // wheels, steering wheel, lamps and driver of a car somebody else is driving
  const u = car.root.userData, e = s.e || {}, wh = u.wheels;
  if (wh) {
    const roll = ((e.v || 0) / VEHICLE_SCALE) / wh.radius * dt;
    for (let i = 0; i < wh.spin.length; i++) wh.spin[i].rotation.x += roll;
    for (const p of wh.steer) p.rotation.y = e.s || 0;
  }
  u.setOccupant?.(!final, false);
  u.setSteer?.((e.s || 0) * (WHEEL_LOCK / TYRE_LOCK));
  u.setTopSpeed?.(vehPerf(car).topKmh);
  u.setSpeed?.(Math.abs(e.v || 0) * 1.125);
  u.setLights?.({ head: !!e.h, brake: !!e.b, reverse: (e.v || 0) < -0.3, ...sigLit(e.g || 0) });
}
function tiltCar(v) {   // rest a car on its wheels on a ramp: pitch it, and raise it enough that neither bumper nor floor goes into the road
  const r = v.root, p = r.position, u = r.userData, y = p.y - 0.3 - (p.y === u.liftedY ? u.lift : 0);
  const sx = Math.sin(r.rotation.y), cz = Math.cos(r.rotation.y), axle = 1.46 * VEHICLE_SCALE;
  const at = l => { const h = EXP.heightAt(p.x + sx * l, p.z + cz * l, y); return Math.abs(h - y) < 3 ? h : y; };
  const hf = at(axle), hr = at(-axle), slope = (hf - hr) / (2 * axle), mid = (hf + hr) / 2;
  let top = mid;
  for (const l of [-VEHICLE_HALF_L, -0.8 * VEHICLE_HALF_L, -axle, -0.4 * axle, 0, 0.4 * axle, axle, 0.8 * VEHICLE_HALF_L, VEHICLE_HALF_L]) top = Math.max(top, mid + at(l) - (mid + slope * l) - (Math.abs(l) > axle ? 0.3 : 0));
  r.rotation.order = 'YXZ'; r.rotation.x = -Math.atan(slope);
  if (Math.abs(top - y) > 0.01) { p.y = 0.3 + top; u.lift = top - y; u.liftedY = p.y; } else { p.y = 0.3 + y; u.lift = 0; u.liftedY = p.y; }
}
function enterVehicle(v) { if(!v)return;if(v.root.userData)v.root.userData.driven=true;activeVehicle=v;v.engineOn=!v.pin;vehicleSpeed=0;vehSteer=0;v.escaping=undefined;player.position.set(v.root.position.x,v.root.position.y-0.3,v.root.position.z);player.rotation.y=v.root.rotation.y;chaseCamBehind(player.rotation.y);player.visible=false;setCameraMode(cameraMode);if(v.display){v.testEndsAt=Date.now()+TEST_DRIVE_MS;v.timedOut=false;toast('Test drive: you have 5 minutes. WASD to drive · E to exit.');}else if(v.pin)askStartPin(v);else toast('Engine started · WASD to drive · E to exit'); }
function createOwnedCar(v, x, z, yaw) {   // a car the player owns, placed in the city (parked)
  const root=makeVehicleVisual(colorInt(v.color),1,v.vehicle_name||v.name);root.position.set(x,0.3,z);root.rotation.y=yaw||0;scene.add(root);
  const car={id:v.id,name:v.vehicle_name||v.name,root,carId:v.unit_id||null,color:v.color,pin:v.start_pin||null,catalogId:v.catalog_vehicle_id,specs:vehicleSpecs.get(v.catalog_vehicle_id),ownerId:window.tilGetUserId?.()||null,foreign:false};
  parkedVehicles.push(car); warmCarShaders(car); return car;
}
// Bridges are solid ground for parked cars too: the height is remembered on this device, else taken from the deck the car lines up with.
const CAR_H = 'til-car-height:';
function restCarsOnDecks() {
  for (const v of parkedVehicles) {
    if (v === activeVehicle || v.display || !v.root) continue;
    const p = v.root.position; let h = null;
    try { const m = JSON.parse(localStorage.getItem(CAR_H + v.id)); if (m && Math.hypot(m.x - p.x, m.z - p.z) < 2) h = m.h; } catch (_) {}
    if (h === null) h = carDeckY(p.x, p.z, v.root.rotation.y);
    if (Math.abs(h) > 0.05 && Math.abs(p.y - 0.3 - h) > 1.5) p.y = 0.3 + h;   // (small differences are tiltCar's job)
  }
}
setInterval(restCarsOnDecks, 500);
function saveParking(pv, x, z, yaw, release) {
  if (pv?.id && pv.root) { try { localStorage.setItem(CAR_H + pv.id, JSON.stringify({ x, z, h: pv.root.position.y - 0.3 })); } catch (_) {} }   // the car's position is saved at once, like the character's position (release = the driver is getting out)
  if (!pv || pv.noSave || pv.display || !pv.id || String(pv.id).startsWith('owned-') || !window.tilSupabase || !window.tilGetUserId?.()) return;
  let label = null;
  try { label = `${navStreet(x, z)}, ${mapNearestDistrict(x, z)}`; } catch (_) {}
  pv.savedX = x; pv.savedZ = z; pv.savedAt = Date.now();
  if (mp && mp.isRunning() && (pv.claimed || pv.foreign)) mp.saveDriven(pv, x, z, yaw, label, !!release);   // one request at a time, newest position wins; also renews the driver lease
  else try { Promise.resolve(window.tilSupabase.rpc('til_park_vehicle', { p_owned_id: pv.id, p_x: x, p_z: z, p_yaw: yaw, p_label: label })).catch(() => {}); } catch (_) {}
  const row = (window.tilPlayerData?.ownedVehicles || []).find(r => r.id === pv.id);
  if (row) { row.park_x = x; row.park_z = z; row.park_yaw = yaw; if (label) row.park_label = label; }
}
// While a car is driven its position is saved every second (as soon as it has moved), and again the moment the page is hidden / closed.
function saveDrivenCar(force) {
  const v = activeVehicle;
  if (!v || v.display) return;
  const x = v.root.position.x, z = v.root.position.z;
  const stale = !v.savedAt || Date.now() - v.savedAt > 5000;   // standing still: still tell the server every 5 s that someone is in the car
  if (!force && !stale && v.savedX !== undefined && Math.hypot(x - v.savedX, z - v.savedZ) < 0.4) return;
  saveParking(v, x, z, v.root.rotation.y);
}
setInterval(() => saveDrivenCar(false), 500);   // 2 saves a second while driving (live movement for other players goes over Realtime, not the database)
window.addEventListener('pagehide', () => saveDrivenCar(true));
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') saveDrivenCar(true); });
function spawnOwnedVehicle(v) { const id=v.id; let existing=parkedVehicles.find(x=>x.id===id); if(existing){existing.pin=v.start_pin||existing.pin;existing.specs=existing.specs||vehicleSpecs.get(v.catalog_vehicle_id);enterVehicle(existing);return;} const p=navFree(player.position.x+20,player.position.z+20); existing=createOwnedCar(v,p[0],p[1],player.rotation.y); saveParking(existing,p[0],p[1],player.rotation.y); enterVehicle(existing); }
// Owned cars are streamed in near the player at the spot where they were left (at most 6 at once, so memory stays low)
function streamOwnedCars() {
  const rows = window.tilPlayerData?.ownedVehicles;
  if (!window.tilGetUserId?.() || !Array.isArray(rows)) return;
  const px = player.position.x, pz = player.position.z;
  let live = parkedVehicles.filter(v => !v.display && !v.world).length;
  for (const r of rows) {
    if (r.park_x == null || r.park_z == null) {   // a car bought before locations were saved: it is left beside the player once, then its spot is saved
      if (!dealerBusy && !parkedVehicles.some(v => v.id === r.id) && live < 6) { const p = navFree(px + 20, pz + 20); const car = createOwnedCar(r, p[0], p[1], player.rotation.y); saveParking(car, p[0], p[1], player.rotation.y); live++; }
      continue;
    }
    const d = Math.hypot(r.park_x - px, r.park_z - pz), have = parkedVehicles.find(v => v.id === r.id);
    if (!have && d < 260 && live < 6) { createOwnedCar(r, r.park_x, r.park_z, r.park_yaw || 0); live++; }
    else if (have && have !== activeVehicle && !have.world && !have.remoteDriver && !have.claimed && d > 420) { scene.remove(have.root); parkedVehicles.splice(parkedVehicles.indexOf(have), 1); live--; }
  }
}
setInterval(streamOwnedCars, 1500);
function exitVehicle() { if(!activeVehicle)return;const was=activeVehicle;was.engineOn=false;hideStartPin();activeVehicle=null;was.root.userData.setLights?.({});was.root.userData.setOccupant?.(false);setCameraMode(cameraMode===3?0:cameraMode);{const ry=was.root.rotation.y,o=VEHICLE_HALF_W+3.5,cx=player.position.x,cz=player.position.z;   // step out beside the car, on a side that is free
    for(const [sx,sz] of [[Math.cos(ry),-Math.sin(ry)],[-Math.cos(ry),Math.sin(ry)],[-Math.sin(ry),-Math.cos(ry)],[Math.sin(ry),Math.cos(ry)]]){const tx=cx+sx*o,tz=cz+sz*o;if(walkerPenetration(tx,tz)<=0){player.position.x=tx;player.position.z=tz;break;}}}lookAngle=player.rotation.y;for(const L of carBeams)L.intensity=0;
  if(was.display){ mp?.announceParked({ id:'td-'+(window.tilGetUserId?.()||''), root:was.root, name:was.name, color:was.color, catalogId:was.catalogue?.id, ownerId:null, td:1, dsp:was.id }); const h=was.root.userData.home; was.root.position.set(h.x,h.y,h.z); was.root.rotation.y=h.ry; was.root.userData.driven=false; toast(was.timedOut ? 'Your 5-minute test drive is over. The car has returned to the showroom.' : 'Test drive ended. The car has returned to the showroom.'); was.testEndsAt=0; vehicleSpeed=0; player.visible=true; return; }vehicleSpeed=0;player.visible=true;saveParking(was,was.root.position.x,was.root.position.z,was.root.rotation.y,true);mp?.announceParked(was);toast('You have exited the vehicle. Your car stays parked here. Press E near it to get in.'); }
const vehicleActionButton=document.createElement('button');   // "enter / start" prompt shown on foot next to a car (the exit button lives in the driving pad)
vehicleActionButton.id='tilVehicleAction';vehicleActionButton.type='button';vehicleActionButton.textContent='ENTER VEHICLE';
vehicleActionButton.style.cssText='position:fixed;left:50%;transform:translateX(-50%);bottom:76px;z-index:1500;display:none;border:1px solid rgba(255,255,255,.35);border-radius:12px;padding:12px 16px;background:#174c86;color:#fff;font:800 12px system-ui;letter-spacing:.04em;box-shadow:0 6px 20px rgba(0,0,0,.35);cursor:pointer';
document.body.appendChild(vehicleActionButton);
// DRIVING PAD (replaces every walking button while in a car): left = exit / lights / brake, right = accelerate / steer / reverse. Fixed grid, no overlaps.
const carPad=document.createElement('div');carPad.id='tilCarPad';
carPad.innerHTML='<div class="cp-left"><div class="cp-ctrl"></div><div class="cp-steer"><button type="button" data-dir="left" aria-label="Steer left">◀</button><button type="button" data-dir="right" aria-label="Steer right">▶</button></div></div><div class="cp-right"><div class="cp-drive"><button type="button" data-dir="up" aria-label="Accelerate">▲</button><button type="button" data-dir="down" aria-label="Reverse">▼</button><button type="button" class="cp-brake">BRAKE</button></div></div>';
carPad.addEventListener('contextmenu',e=>e.preventDefault());
document.body.appendChild(carPad);
// EXIT and LIGHTS live in the right-hand icon column (with PLAYER / MAIL / ALERTS), at the bottom, only while driving.
const SIG_L_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M2 12 L12 3 V8.5 H22 V15.5 H12 V21 Z"/></svg>',SIG_R_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M22 12 L12 3 V8.5 H2 V15.5 H12 V21 Z"/></svg>',HAZ_SVG='<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 2 L23 21 H1 Z M12 8 L6.5 18 H17.5 Z" fill-rule="evenodd"/></svg>';
const miniBtn=(cls,label,html,fn)=>{const b=document.createElement('button');b.type='button';b.className='cp-mini '+cls;b.setAttribute('aria-label',label);b.title=label;b.innerHTML=html;b.addEventListener('click',fn);return b;};
const vehicleExitButton=miniBtn('cp-exit','Exit vehicle','<span>🚪</span>',()=>{if(activeVehicle)exitVehicle();});
const vehicleLightsButton=miniBtn('cp-lights','Headlights','<span>💡</span>',()=>{if(activeVehicle)setHeadlights(!headlightsOn);});
const vehicleSigLButton=miniBtn('cp-sig cp-sigl','Left signal (Q)',SIG_L_SVG,()=>{if(activeVehicle)setSignal(1);});
const vehicleHazButton=miniBtn('cp-haz','Hazard lights (X)',HAZ_SVG,()=>{if(activeVehicle)setSignal(3);});
const vehicleSigRButton=miniBtn('cp-sig cp-sigr','Right signal (R)',SIG_R_SVG,()=>{if(activeVehicle)setSignal(2);});
const ctrlRow=carPad.querySelector('.cp-ctrl');[vehicleExitButton,vehicleLightsButton,vehicleSigLButton,vehicleHazButton,vehicleSigRButton].forEach(b=>ctrlRow.appendChild(b));
function placeCarIcons(){}   // EXIT / LIGHTS / SIGNALS now sit in the small control row above the steering buttons
const vehicleBrakeButton=carPad.querySelector('.cp-brake');
// STEERING: normal left / right buttons (hold to steer, release to centre) - handled by the data-dir hold buttons below.
const holdBtn=(el,key)=>{el.addEventListener('pointerdown',e=>{e.preventDefault();touchDirs[key]=true;try{el.setPointerCapture(e.pointerId);}catch(_){}});for(const ev of ['pointerup','pointerleave','pointercancel','lostpointercapture'])el.addEventListener(ev,()=>{touchDirs[key]=false;});};
holdBtn(vehicleBrakeButton,'brake');
carPad.querySelectorAll('[data-dir]').forEach(b=>holdBtn(b,b.dataset.dir));
vehicleActionButton.addEventListener('click',()=>{if(activeVehicle){exitVehicle();return;}tryEnterVehicle(nearestVehicle());});
let carUiOn=false;
function syncCarUi(){const on=!!activeVehicle;if(on!==carUiOn){carUiOn=on;if(on)placeCarIcons();document.body.classList.toggle('in-car',on);if(!on){for(const k of ['up','down','left','right','brake'])touchDirs[k]=false;signalMode=0;sigTurned=false;}}}
function updateVehicleActionButton(){syncCarUi();vehicleLightsButton.classList.toggle('on',headlightsOn);vehicleSigLButton.classList.toggle('on',signalMode===1||signalMode===3);vehicleSigRButton.classList.toggle('on',signalMode===2||signalMode===3);vehicleHazButton.classList.toggle('on',signalMode===3);if(activeVehicle||ride||taxiRiding()){vehicleActionButton.style.display='none';return;}const near=nearestVehicle();vehicleActionButton.style.display=near?'block':'none';vehicleActionButton.textContent=near&&near.display?'START CAR (E)':near&&near.foreign?'DRIVE · NEEDS PIN (E)':'ENTER VEHICLE (E)';}
window.addEventListener('til-player-data-loaded', () => { if (window.tilGetUserId?.()) fetchDealerCatalogue().catch(e=>console.warn('Grand Garage catalogue:',e.message)); else { activeVehicle=null; vehicleSpeed=0; player.visible=true; parkedVehicles.forEach(v=>scene.remove(v.root)); parkedVehicles=[]; vehicleActionButton.style.display='none'; clearDealerDisplays(); } });

function showDealerCatalogue(shop) {
  fetchDealerCatalogue().then(list=>{
    const available=list.filter(v=>Number(v.total_stock)>Number(v.sold_count||0));
    const w0=window.tilPlayerData?.wallet,cash=(Number(w0?.deposited_available_kobo||0)+Number(w0?.earned_available_kobo||0))/100;
    const rows=available.length?available.map(v=>`<div style="padding:12px;border:1px solid rgba(255,255,255,.15);border-radius:12px;margin:8px 0"><div style="display:flex;justify-content:space-between;gap:12px"><b>${String(v.name).replace(/[&<>"']/g,'')}</b><b>${currencyNGN(v.price_ngn)}</b></div><div style="font-size:12px;opacity:.72;margin:5px 0">${v.vehicle_type} · ${v.top_speed} km/h · ${v.power_hp} HP · ${Math.max(0,v.total_stock-v.sold_count)} available citywide</div><button data-buy-vehicle="${v.id}">Purchase vehicle</button></div>`).join(''):'<p>No vehicles are currently available. Check back later.</p>';
    modal(shop.name,`<p>One display vehicle per model. All ${dealerShops.length} dealerships share the same stock.</p><p><b>Your wallet balance:</b> ${currencyNGN(cash)}</p><div style="max-height:48vh;overflow:auto">${rows}</div>`,[['Close',null,true]]);
    document.querySelectorAll('[data-buy-vehicle]').forEach(btn=>btn.onclick=async()=>{
      const vehicle=list.find(v=>v.id===btn.dataset.buyVehicle);if(!vehicle)return;
      if(!window.tilGetUserId?.()){toast('Sign in before purchasing a vehicle.');return;}
      btn.disabled=true;btn.textContent='Processing…';
      try{const {data,error}=await window.tilSupabase.rpc('til_purchase_vehicle',{p_vehicle_id:vehicle.id,p_dealer_name:shop.name});if(error)throw error;
        await window.tilRefreshPlayerData?.();
        vehicleSpecs.set(vehicle.id,vehicle);
        const owned={id:data?.owned_vehicle_id,name:vehicle.name,vehicle_name:vehicle.name,pin:data?.start_pin,carId:data?.car_id,color:data?.color,catalogId:vehicle.id,specs:vehicle};
        closeModal();spawnPurchasedVehicle(owned,shop);await fetchDealerCatalogue();
      }catch(e){btn.disabled=false;btn.textContent='Purchase vehicle';alert(e.message||'Purchase could not be completed.');}
    });
  }).catch(e=>modal('Grand Garage',`<p>${String(e.message||e)}</p><p>To activate online dealership purchases, run <b>vehicle-dealership-setup.sql</b> in the Supabase SQL Editor and sign in to your player account.</p>`,[['Close',null,true]]));
}
// ============================================================================
// GRAND GARAGE DOOR WINDOW
// Appears by itself when the player reaches the front door of ANY dealership (or is inside the showroom):
// dealership number, location, district, every model with the quantity still for sale, browse with < >, and a
// Purchase button. Stock and prices come from the admin's vehicle catalogue; all ${dealerShops.length} dealerships share one stock pool.
// The price is deducted from the player's game balance by the server function til_purchase_vehicle (one transaction).
// ============================================================================
const DEALER_SHOW = 15, DEALER_HIDE = 22, DEALER_REFRESH_MS = 20000;   // metres from the entrance centre / ms between stock refreshes
const dealerEl = document.createElement('div');
dealerEl.id = 'dealerWindow';
document.head.insertAdjacentHTML('beforeend', `<style>
#dealerWindow{position:fixed;left:50%;bottom:58px;transform:translate(-50%,16px);width:min(520px,calc(100vw - 20px));box-sizing:border-box;padding:12px 14px;border-radius:16px;background:rgba(18,76,134,.38);color:#fff;text-shadow:0 1px 2px rgba(0,25,55,.9);border:1px solid rgba(160,205,255,.5);box-shadow:0 8px 24px rgba(0,0,0,.22);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);font:12px/1.35 "DM Sans",system-ui,sans-serif;z-index:900;opacity:0;pointer-events:none;transition:opacity .2s,transform .2s;max-height:calc(100vh - 90px);overflow-y:auto}
#dealerWindow.show{opacity:1;transform:translate(-50%,0);pointer-events:auto}
#dealerWindow .dw-x{position:absolute;top:8px;right:8px;width:28px;height:28px;border:0;border-radius:50%;background:rgba(0,30,70,.5);color:#fff;font:700 15px/28px system-ui,sans-serif;cursor:pointer;padding:0}
#dealerWindow .dw-eyebrow{font-size:9px;font-weight:800;letter-spacing:1.6px;color:#cfe6ff}
#dealerWindow .dw-title{font-size:17px;font-weight:800;margin:2px 34px 6px 0}
#dealerWindow .dw-grid{display:grid;grid-template-columns:1fr 1fr;gap:4px 12px}
#dealerWindow .dw-grid span{color:#cfe6ff;font-size:10px;display:block}
#dealerWindow .dw-grid b{font-size:12px}
#dealerWindow .dw-card{margin-top:10px;padding:10px;border-radius:12px;background:rgba(0,30,70,.34);border:1px solid rgba(160,205,255,.3)}
#dealerWindow .dw-row{display:flex;align-items:center;gap:8px}
#dealerWindow .dw-nav{flex:none;width:38px;height:38px;border:0;border-radius:10px;background:rgba(255,255,255,.2);color:#fff;font:800 20px/38px system-ui,sans-serif;cursor:pointer;padding:0}
#dealerWindow .dw-nav:disabled{opacity:.35;cursor:default}
#dealerWindow .dw-info{flex:1;min-width:0;text-align:center}
#dealerWindow .dw-name{font-size:16px;font-weight:800;overflow-wrap:anywhere}
#dealerWindow .dw-sub{font-size:11px;color:#dcecff;margin-top:2px}
#dealerWindow .dw-price{font-size:15px;font-weight:800;margin-top:4px}
#dealerWindow .dw-qty{display:inline-block;margin-top:4px;padding:2px 9px;border-radius:999px;background:rgba(255,255,255,.2);font-size:11px;font-weight:700}
#dealerWindow .dw-buy{width:100%;margin-top:10px;border:0;border-radius:10px;padding:11px;background:#14a35a;color:#fff;font:inherit;font-weight:800;font-size:13px;cursor:pointer}
#dealerWindow .dw-buy.confirm{background:#e08a00}
#dealerWindow .dw-buy:disabled{background:rgba(255,255,255,.22);color:#eaf3ff;cursor:default}
#dealerWindow .dw-msg{margin-top:10px;padding:10px;border-radius:10px;background:rgba(0,30,70,.34);text-align:center}
#dealerWindow .dw-err{margin-top:8px;color:#ffd6d6;font-weight:700}
@media(max-width:700px){#dealerWindow{bottom:176px;font-size:11px;max-height:calc(100vh - 200px)}}
</style>`);
document.body.appendChild(dealerEl);

let dealerShown = null, dealerDismissed = null, dealerList = [], dealerIdx = 0, dealerBusy = false, dealerConfirm = null,
    dealerError = '', dealerFetchedAt = 0, dealerLoading = false;
const dEsc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const walletKobo = () => { const w = window.tilPlayerData?.wallet; return Number(w?.deposited_available_kobo || 0) + Number(w?.earned_available_kobo || 0); };   // the wallet that vouchers fill
const dealerBalance = () => walletKobo() / 100;
const dealerQty = v => Math.max(0, Number(v.total_stock) - Number(v.sold_count || 0));
function dealerStreetName(shop) {   // the road the showroom's front entrance faces (same naming as building addresses)
  if (shop.newCity) { const a = XD.buildingAt(shop.x, shop.z, 6); if (a) return a.number + ' ' + a.street; }
  const part = Math.floor(shop.x / ROAD_SPACING) + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0;
  return streetName('z', Math.floor(shop.z / ROAD_SPACING), part);
}
function dealerDist(shop) {   // 0 inside the showroom, otherwise metres from the centre of the front entrance
  const px = player.position.x, pz = player.position.z;
  if (Math.abs(px - shop.x) < GARAGE_W / 2 + 2 && Math.abs(pz - shop.z) < GARAGE_D / 2 + 2) return 0;
  return Math.hypot(px - shop.x, pz - (shop.z - GARAGE_D / 2));
}
function hideDealerWindow() { dealerEl.classList.remove('show'); dealerShown = null; dealerConfirm = null; dealerError = ''; }

function renderDealerWindow() {
  const shop = dealerShown; if (!shop) return;
  const num = shop.name.replace('Grand Garage ', ''), total = dealerList.reduce((s, v) => s + dealerQty(v), 0), n = dealerList.length;
  const v = dealerList[dealerIdx], bal = dealerBalance();
  let browse;
  if (!window.tilGetUserId?.()) browse = '<div class="dw-msg">Sign in to see the cars for sale and buy one.</div>';
  else if (dealerLoading && !n) browse = '<div class="dw-msg">Loading the stock…</div>';
  else if (!n) browse = `<div class="dw-msg">${dealerError ? dEsc(dealerError) : 'No cars are for sale right now. The administrator adds new stock regularly.'}</div>`;
  else {
    const price = Number(v.price_ngn), qty = dealerQty(v), short = price - bal;
    const label = dealerBusy ? 'Processing…' : qty <= 0 ? 'Sold out' : short > 0 ? `Not enough balance · need ${currencyNGN(short)} more` : dealerConfirm === v.id ? `Tap again to confirm · ${currencyNGN(price)}` : `Purchase · ${currencyNGN(price)}`;
    browse = `<div class="dw-card"><div class="dw-row"><button class="dw-nav" data-dw="prev" aria-label="Previous car" ${n < 2 ? 'disabled' : ''}>‹</button>
      <div class="dw-info"><div class="dw-eyebrow">CAR ${dealerIdx + 1} OF ${n}</div><div class="dw-name">${dEsc(v.name)}</div>
      <div class="dw-sub">${dEsc(v.vehicle_type)} · ${Number(v.top_speed)} km/h top speed · ${Number(v.power_hp)} HP</div><div class="dw-sub">Acceleration ${Number(v.acceleration)}/100 · Braking ${Number(v.braking)}/100</div>
      <div class="dw-price">${currencyNGN(price)}</div><span class="dw-qty">${qty} available (shared by all ${dealerShops.length} dealerships)</span></div>
      <button class="dw-nav" data-dw="next" aria-label="Next car" ${n < 2 ? 'disabled' : ''}>›</button></div>
      <button class="dw-buy${dealerConfirm === v.id && !dealerBusy ? ' confirm' : ''}" data-dw="buy" ${dealerBusy || qty <= 0 || short > 0 ? 'disabled' : ''}>${label}</button>
      ${dealerError ? `<div class="dw-err">${dEsc(dealerError)}</div>` : ''}</div>`;
  }
  dealerEl.innerHTML = `<button class="dw-x" type="button" aria-label="Close">✕</button><div class="dw-eyebrow">GRAND GARAGE DEALERSHIP</div><div class="dw-title">${dEsc(shop.name)}</div>
    <div class="dw-grid"><div><span>Dealership number</span><b>${dEsc(num)} of ${dealerShops.length}</b></div><div><span>District</span><b>${dEsc(nearestDistrictFor(shop.x, shop.z)[0])}</b></div>
    <div><span>Location</span><b>${dEsc(dealerStreetName(shop))}</b></div><div><span>Your balance</span><b>${currencyNGN(bal)}</b></div>
    <div><span>Cars for sale (all dealerships)</span><b>${total}</b></div><div><span>Models available</span><b>${n}</b></div></div>${browse}`;
}

async function fetchDealerStock() {
  if (dealerLoading) return;
  dealerLoading = true;
  try {
    const sb = window.tilSupabase;
    if (!sb || !window.tilGetUserId?.()) throw new Error('Sign in to see the cars for sale.');
    const { data, error } = await sb.from('til_vehicle_catalog').select('*').eq('active', true).order('name');
    if (error) throw error;
    dealerList = (data || []).filter(v => dealerQty(v) > 0);
    if (dealerIdx >= dealerList.length) dealerIdx = 0;
    if (dealerConfirm && !dealerList.some(v => v.id === dealerConfirm)) dealerConfirm = null;
    if (!dealerBusy) dealerError = '';
  } catch (e) {
    dealerList = [];
    dealerError = /relation|does not exist|schema cache/i.test(e.message || '') ? 'The dealership database is not set up yet (run vehicle-dealership-setup.sql).' : (e.message || String(e));
  } finally {
    dealerLoading = false; dealerFetchedAt = Date.now();
    if (dealerShown) renderDealerWindow();
  }
}

async function dealerBuy() {
  const v = dealerList[dealerIdx], shop = dealerShown;
  if (!v || !shop || dealerBusy) return;
  if (dealerQty(v) <= 0 || Number(v.price_ngn) > dealerBalance()) { renderDealerWindow(); return; }
  if (dealerConfirm !== v.id) {   // first tap arms the purchase, second tap confirms (guards against accidental taps)
    dealerConfirm = v.id; renderDealerWindow();
    setTimeout(() => { if (dealerConfirm === v.id && !dealerBusy) { dealerConfirm = null; if (dealerShown) renderDealerWindow(); } }, 5000);
    return;
  }
  dealerBusy = true; dealerError = ''; renderDealerWindow();
  try {
    const { data, error } = await window.tilSupabase.rpc('til_purchase_vehicle', { p_vehicle_id: v.id, p_dealer_name: shop.name });
    if (error) throw error;
    await window.tilRefreshPlayerData?.();
    dealerBusy = false; hideDealerWindow(); dealerDismissed = shop.id;
    vehicleSpecs.set(v.id, v);
    spawnPurchasedVehicle({ id: data?.owned_vehicle_id, name: v.name, vehicle_name: v.name, pin: data?.start_pin, carId: data?.car_id, color: data?.color, catalogId: v.id, specs: v }, shop);
    toast(`${v.name} bought for ${currencyNGN(v.price_ngn)}, deducted from your balance. Your Car ID and start PIN are in your mail. Press E beside the car to start it.`);
    fetchDealerCatalogue().catch(() => {});   // refresh the showroom display cars
    dealerFetchedAt = 0;
  } catch (e) {
    dealerBusy = false; dealerConfirm = null;
    dealerError = /could not find the function|schema cache/i.test(e.message || '') ? 'Car purchases need the latest database update (run vehicle-pin-performance-setup.sql in Supabase).' : (e.message || 'Purchase could not be completed.');
    await fetchDealerStock();
    if (dealerShown) renderDealerWindow();
  }
}

dealerEl.addEventListener('click', e => {
  if (!dealerShown) return;
  if (e.target.closest('.dw-x')) { dealerDismissed = dealerShown.id; hideDealerWindow(); return; }   // stays closed until the player walks away and comes back
  const b = e.target.closest('[data-dw]'); if (!b || b.disabled) return;
  if (b.dataset.dw === 'prev' || b.dataset.dw === 'next') {
    const n = dealerList.length; if (n < 2) return;
    dealerIdx = (dealerIdx + (b.dataset.dw === 'next' ? 1 : n - 1)) % n; dealerConfirm = null; dealerError = ''; renderDealerWindow();
  } else if (b.dataset.dw === 'buy') dealerBuy();
});
window.addEventListener('til-player-data-loaded', () => { if (dealerShown) renderDealerWindow(); });

function updateDealerWindow() {
  if (activeVehicle) { if (dealerShown) hideDealerWindow(); return; }
  let best = null, bd = Infinity;
  for (const s of dealerShops) { const d = dealerDist(s); if (d < bd) { bd = d; best = s; } }
  const limit = dealerShown ? DEALER_HIDE : DEALER_SHOW;
  if (!best || bd > limit) {
    if (dealerShown) hideDealerWindow();
    if (!best || bd > DEALER_HIDE) dealerDismissed = null;   // walked away: it may appear again next time
    return;
  }
  if (best.id === dealerDismissed) return;
  if (dealerShown && dealerShown.id === best.id) { if (Date.now() - dealerFetchedAt > DEALER_REFRESH_MS) fetchDealerStock(); return; }
  dealerShown = best; dealerIdx = 0; dealerConfirm = null; dealerError = '';
  renderDealerWindow(); dealerEl.classList.add('show'); fetchDealerStock();
}
// ============================================================================
// CAMERA ADJUST: shift the camera forward / backward, up / down, left / right in every view; the panel hides itself
// ============================================================================
const camAdj = {}, camHold = { x: 0, y: 0, z: 0 };   // offsets per view (camera-local metres), buttons currently held
const camKeysDown = {};
let camAdjLast = performance.now(), camAdjModeKey = null, camAdjHideTimer = 0;
const camAdjKey = () => cameraMode + (activeVehicle ? 'v' : ride ? 'b' : '');   // the bus keeps its own adjustments
const camAdjUnit = () => cameraMode === 0 ? cameraDistance * 0.06 : cameraMode === 2 ? 1.6 : (activeVehicle ? 0.4 : 0.24);   // world units per second while held (5x slower than before)
(() => {
  const st = document.createElement('style');
  st.textContent = `#camAdj{position:fixed;left:12px;bottom:84px;z-index:1600;font:700 11px "DM Sans",system-ui,sans-serif;color:#fff;user-select:none;-webkit-user-select:none;touch-action:none}
#camAdjHandle{width:38px;height:38px;border-radius:12px;border:1px solid rgba(255,255,255,.35);background:#174c86;color:#fff;font-size:18px;cursor:pointer;box-shadow:0 6px 18px rgba(0,0,0,.35);opacity:.9;transition:opacity .4s}
#camAdj.idle #camAdjHandle{opacity:.28}
#camAdjPanel{margin-bottom:8px;padding:10px;border-radius:14px;background:rgba(10,24,44,.82);border:1px solid rgba(255,255,255,.25);box-shadow:0 8px 24px rgba(0,0,0,.4);backdrop-filter:blur(6px);-webkit-backdrop-filter:blur(6px);transition:opacity .35s,transform .35s;transform-origin:bottom left}
#camAdj.hidden #camAdjPanel{opacity:0;transform:scale(.9);pointer-events:none}
#camAdjPanel .ttl{letter-spacing:.06em;font-size:10px;opacity:.85;margin-bottom:6px;text-align:center}
#camAdjPanel .pad{display:grid;grid-template-columns:repeat(3,36px);grid-auto-rows:34px;gap:4px;justify-content:center}
#camAdjPanel button{border:1px solid rgba(255,255,255,.3);border-radius:9px;background:#174c86;color:#fff;font:800 13px system-ui;cursor:pointer;touch-action:none}
#camAdjPanel button:active,#camAdjPanel button.on{background:#2a7bd1}
#camAdjPanel .depth{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin-top:6px}
#camAdjPanel .depth button{height:30px;font-size:10px;letter-spacing:.04em}
#camAdjPanel .hint{margin-top:6px;font-weight:500;font-size:9px;opacity:.7;text-align:center;line-height:1.35}`;
  document.head.appendChild(st);
  const box = document.createElement('div'); box.id = 'camAdj'; box.className = 'hidden idle';
  box.innerHTML = `<div id="camAdjPanel"><div class="ttl">CAMERA · <span id="camAdjMode"></span></div>
<div class="pad"><span></span><button data-a="y+" title="Up (I)">▲</button><span></span>
<button data-a="x-" title="Left (J)">◀</button><button data-a="reset" title="Reset (0)">⟲</button><button data-a="x+" title="Right (L)">▶</button>
<span></span><button data-a="y-" title="Down (K)">▼</button><span></span></div>
<div class="depth"><button data-a="z+" title="Forward (U)">FORWARD</button><button data-a="z-" title="Back (O)">BACK</button></div>
<div class="hint">keys: J L left/right · I K up/down · U O fwd/back · 0 reset</div></div>
<button id="camAdjHandle" title="Camera adjust">🎥</button>`;
  document.body.appendChild(box);
  const panelOpen = (open, stay = 3500) => {
    clearTimeout(camAdjHideTimer);
    box.classList.toggle('hidden', !open); box.classList.remove('idle');
    if (open) camAdjHideTimer = setTimeout(() => { if (Object.values(camHold).some(v => v) || box.matches(':hover')) return panelOpen(true, 1500); box.classList.add('hidden', 'idle'); }, stay);
    else box.classList.add('idle');
  };
  window.camAdjShow = () => panelOpen(true);
  window.camAdjToggle = () => panelOpen(box.classList.contains('hidden'), 6000);
  // a button in the right-hand button column (next to the camera button) that brings the panel up
  const camBtn = document.querySelector('#cameraBtn');
  if (camBtn && camBtn.parentNode) {
    const b = camBtn.cloneNode(true); b.id = 'camAdjBtn'; b.removeAttribute('title');
    const small = b.querySelector('small');
    if (small) { small.textContent = 'CAM ADJUST'; const icon = [...b.childNodes].find(n => n !== small && (n.textContent || '').trim()); if (icon) icon.textContent = '🎥'; }
    else b.textContent = '🎥 CAM ADJUST';
    b.addEventListener('click', e => { e.stopPropagation(); window.camAdjToggle(); });
    camBtn.parentNode.insertBefore(b, camBtn.nextSibling);
  }
  box.querySelector('#camAdjHandle').addEventListener('click', () => panelOpen(box.classList.contains('hidden')));
  box.addEventListener('pointerenter', () => { if (!box.classList.contains('hidden')) panelOpen(true); });
  const axis = { 'x+': ['x', 1], 'x-': ['x', -1], 'y+': ['y', 1], 'y-': ['y', -1], 'z+': ['z', 1], 'z-': ['z', -1] };
  box.querySelectorAll('#camAdjPanel button').forEach(btn => {
    const a = btn.dataset.a;
    const stop = () => { if (axis[a]) camHold[axis[a][0]] = 0; btn.classList.remove('on'); };
    btn.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); panelOpen(true);
      if (a === 'reset') { camAdj[camAdjKey()] = { x: 0, y: 0, z: 0 }; return; }
      camHold[axis[a][0]] = axis[a][1]; btn.classList.add('on'); try { btn.setPointerCapture(e.pointerId); } catch (_) {}
    });
    for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture']) btn.addEventListener(ev, stop);
  });
  const keyAxis = { j: ['x', -1], l: ['x', 1], i: ['y', 1], k: ['y', -1], u: ['z', 1], o: ['z', -1] };
  const typing = () => { const t = document.activeElement; return t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName); };
  window.addEventListener('keydown', e => {
    if (typing() || e.ctrlKey || e.metaKey || e.altKey) return;
    const k = (e.key || '').toLowerCase();
    if (keyAxis[k]) { camKeysDown[k] = true; panelOpen(true); }
    else if (k === '0') { camAdj[camAdjKey()] = { x: 0, y: 0, z: 0 }; panelOpen(true); }
  });
  window.addEventListener('keyup', e => { delete camKeysDown[(e.key || '').toLowerCase()]; });
  window.addEventListener('blur', () => { for (const k in camKeysDown) delete camKeysDown[k]; camHold.x = camHold.y = camHold.z = 0; });
})();
function applyCamAdjust() {
  const now = performance.now(), dt = Math.min(0.1, (now - camAdjLast) / 1000); camAdjLast = now;
  const key = camAdjKey(), box = document.querySelector('#camAdj');
  if (key !== camAdjModeKey) {   // view changed: show the panel for a moment, labelled with the new view
    camAdjModeKey = key;
    const lbl = document.querySelector('#camAdjMode'); if (lbl) lbl.textContent = (camLabel() || '').toUpperCase();
    if (box && window.camAdjShow) window.camAdjShow();
  }
  const o = camAdj[key] || (camAdj[key] = { x: 0, y: 0, z: 0 }), u = camAdjUnit(), lim = u * 20;   // the reachable range is unchanged; only the speed is lower
  let dx = camHold.x, dy = camHold.y, dz = camHold.z;
  for (const k in camKeysDown) { const a = { j: ['x', -1], l: ['x', 1], i: ['y', 1], k: ['y', -1], u: ['z', 1], o: ['z', -1] }[k]; if (a) { if (a[0] === 'x') dx += a[1]; else if (a[0] === 'y') dy += a[1]; else dz += a[1]; } }
  o.x = Math.max(-lim, Math.min(lim, o.x + Math.max(-1, Math.min(1, dx)) * u * dt));
  o.y = Math.max(-lim, Math.min(lim, o.y + Math.max(-1, Math.min(1, dy)) * u * dt));
  o.z = Math.max(-lim, Math.min(lim, o.z + Math.max(-1, Math.min(1, dz)) * u * dt));
  if (o.x) camera.translateX(o.x);
  if (o.y) camera.translateY(o.y);
  if (o.z) camera.translateZ(-o.z);   // forward = along the view direction
}
camera.rotation.order = 'YXZ';
const CAM_MIN_ABOVE_GROUND = 0.6;   // lowest the camera may go above the ground the player stands on
// Third-person view: the camera is never allowed inside (or right against) a car, or that side of the car would be cut away.
const CAR_CAM_GAP = 2.5, CAR_CAM_NEAR = 1.5;
function keepCameraOutOfCars(focusY) {
  const c = camera.position, V = VEHICLE_SCALE, halfW = GLE_DIMENSIONS.width / 2 * V + CAR_CAM_GAP, halfL = GLE_DIMENSIONS.length / 2 * V + CAR_CAM_GAP;
  let lift = -Infinity, close = false;
  forEachSolidCar(c.x, c.z, 40, null, v => {
    if (v.isTaxi && taxiRiding() && Math.hypot(v.root.position.x - player.position.x, v.root.position.z - player.position.z) < 4) return;   // the taxi I am sitting in
    const p = v.root.position, ry = v.root.rotation.y, dx = c.x - p.x, dz = c.z - p.z, top = p.y + GLE_DIMENSIONS.height * V + CAR_CAM_GAP;
    const side = Math.abs(dx * Math.cos(ry) - dz * Math.sin(ry)) - halfW, along = Math.abs(dx * Math.sin(ry) + dz * Math.cos(ry)) - halfL;
    if (side < 8 && along < 8 && c.y < top + 8) close = true;
    if (side < 0 && along < 0 && c.y < top && c.y > p.y - 4) lift = Math.max(lift, top);
  });
  if (lift > -Infinity) { c.y = lift; camera.lookAt(player.position.x, player.position.y + focusY, player.position.z); }
  if (close && camera.near > CAR_CAM_NEAR) { camera.near = CAR_CAM_NEAR; camera.updateProjectionMatrix(); }
}
function updateCamera() {
  if (!!activeVehicle !== carUiOn) syncCarUi();
  // Extend camera clipping/fog for zoom-out without expanding streamed chunk memory.
  const requiredFar = Math.max(LOAD_RADIUS * 1.05, cameraDistance + LOAD_RADIUS * 1.15);
  const wantNear = nearFor(cameraMode, cameraDistance);
  if (Math.abs(camera.far - requiredFar) > 1 || Math.abs(camera.near - wantNear) > 0.05) {
    camera.far = requiredFar; camera.near = wantNear;
    camera.updateProjectionMatrix();
  }
  if (scene.fog) scene.fog.far = Math.max(FOG_FAR, cameraDistance + LOAD_RADIUS * 1.15);
  const px = player.position.x, py = player.position.y, pz = player.position.z;
  if (cameraMode === 0) {
    const horizontal = Math.cos(lookPitch) * cameraDistance;
    const focusY = activeVehicle ? 1.6 * VEHICLE_SCALE : 1.18;   // look at the middle of the car, not its wheels
    // v61: the camera never dips below ground level (the player's feet): looking up from the ground or zooming out far can no longer show the underside of the world
    camera.position.set(px + Math.sin(lookAngle) * horizontal, Math.max(py + CAM_MIN_ABOVE_GROUND, py + focusY + Math.sin(lookPitch) * cameraDistance), pz + Math.cos(lookAngle) * horizontal);
    camera.lookAt(px, py + focusY, pz);
  } else if ((cameraMode === 1 || cameraMode === 3) && taxiRiding()) {
    // LagTaxi: the passenger's eyes on the rear seat (kerb side), behind the driver's cabin; drag to look around
    const yaw = player.rotation.y, c = Math.cos(yaw), sn = Math.sin(yaw), V = VEHICLE_SCALE, lx = -0.45 * V, ly = 1.33 * V, lz = -0.9 * V;
    camera.position.set(px + c * lx + sn * lz, py + 0.3 + ly, pz - sn * lx + c * lz);
    camera.rotation.set(-(lookPitch - 0.02), lookAngle, 0);
  } else if (cameraMode === 1) {
    if (activeVehicle) {   // DRIVER VIEW: the driver's eyes (left-hand drive), steering wheel and dashboard in front; drag to look around
      const yaw = player.rotation.y, c = Math.cos(yaw), sn = Math.sin(yaw), V = VEHICLE_SCALE, eye = activeVehicle.root.userData.eye || [0.4, 1.30, -0.06], lx = eye[0] * V, ly = eye[1] * V, lz = eye[2] * V;
      camera.position.set(px + c * lx + sn * lz, py + 0.3 + ly, pz - sn * lx + c * lz);
      camera.rotation.set(-(lookPitch - 0.12), lookAngle + Math.PI * 2, 0);
    } else if (ride) {   // PASSENGER'S EYES inside a bus: the camera follows the character about, at the height set in BUS_EYE
      camera.position.set(px, py + BUS_EYE.y, pz);
      camera.rotation.set(-lookPitch, lookAngle, 0);
    } else {
    camera.position.set(px, py + 1.68, pz);
    camera.rotation.set(-lookPitch, lookAngle, 0);   // same facing convention as the other views (was + PI)
    }
  } else if (cameraMode === 3 && activeVehicle) {
    // IN-CAR VIEW: camera on the rear passenger seat, looking at the driver and the steering wheel; drag to look around the cabin
    const yaw = player.rotation.y, c = Math.cos(yaw), sn = Math.sin(yaw), V = VEHICLE_SCALE, lx = -0.5 * V, ly = 1.3 * V, lz = -0.95 * V;
    camera.position.set(px + c * lx + sn * lz, py + 0.3 + ly, pz - sn * lx + c * lz);
    let off = ((lookAngle - (yaw + Math.PI) + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    off = Math.max(-1.3, Math.min(1.3, off));
    camera.rotation.set(-(0.1 + lookPitch - 0.12), yaw + 0.64 + Math.PI + off, 0);
  } else {
    camera.position.set(px + 12, py + 15, pz + 12);
    camera.lookAt(px, py + 0.8, pz);
  }
  if (ride) {   // on a bus: eye view = his own eyes (his body is not drawn, so the head never fills the screen); any other view = roof taken off so he can be seen
    player.visible = cameraMode !== 1;
  }
  applyCamAdjust();
  if (camera.position.y < py + CAM_MIN_ABOVE_GROUND) camera.position.y = py + CAM_MIN_ABOVE_GROUND;   // v61: also after any manual camera adjustment
  if (cameraMode === 0) keepCameraOutOfCars(activeVehicle ? 1.6 * VEHICLE_SCALE : 1.18);
}

const SKY_NIGHT = new THREE.Color(0x101d37), SKY_DAY = new THREE.Color(0x9fc9d4), SKY_DUSK = new THREE.Color(0x25324c);
function updateStreetLighting(level) {
  lampGlow.emissiveIntensity = 0.12 + level * 3.4;
  slPoolMat.opacity = level * 0.85;
  slPoolMat.visible = false;   // no painted glow on the road: the lamps light surfaces for real
  if (level <= 0.01) { for (const L of slRealLights) L.intensity = 0; return; }
  const ax = Math.round(player.position.x / 210) * 210, az = Math.round(player.position.z / 210) * 210, cand = [];
  const headOff = 24 + POLE_LINE - AVE_ARM * 0.9;   // lamp heads hang over the kerb side of the walkway
  const add = (x, z) => cand.push({ x, z, d: (x - player.position.x) ** 2 + (z - player.position.z) ** 2 });
  for (const q of furnitureAlong(ax, player.position.z - 320, player.position.z + 320, 'x').poles) for (const sd of [-1, 1]) add(ax + sd * headOff, q);
  for (const q of furnitureAlong(az, player.position.x - 320, player.position.x + 320, 'z').poles) for (const sd of [-1, 1]) add(q, az + sd * headOff);
  cand.sort((a, b) => a.d - b.d);
  slRealLights.forEach((L, i) => { if (!cand[i]) { L.intensity = 0; return; } L.position.set(cand[i].x, cand[i].y || STREETLIGHT_HEIGHT - 1, cand[i].z); L.intensity = L.userData.peak * level; });
}
const worldTimeEl = document.querySelector('#worldTime');
// darkness by the Lagos clock: [minute of day, how dark 0..1]
const NIGHT_PLAN = [[0, 1], [300, 1], [330, 0.5], [360, 0.25], [390, 0], [1080, 0], [1110, 0.25], [1140, 0.5], [1200, 1], [1440, 1]];
function darkness(ms = LT.nowMs()) {
  const m = LT.lagosMinutesOfDay(ms), k = Math.max(1, NIGHT_PLAN.findIndex(p => p[0] >= m)), [a, u] = NIGHT_PLAN[k - 1], [b, v] = NIGHT_PLAN[k];
  return u + (v - u) * Math.max(0, Math.min(1, (m - a) / (b - a)));
}
const NIGHT_BLACK = new THREE.Color(0x010103);
let skyLight = null;
// One bulb, one spot: light comes only from bulbs that are drawn (street heads, door bulbs, wall bulbs).
let bulbs = null, lampAt = 0, lampJob = null, lampKey = '', lampCarsAt = 0, lampEnd = 0, lampSpare = null;
const lampLate = () => performance.now() > lampEnd;   // this frame's share of lamp work is used up
const LAMP_REACH = LAMP_AREA / 2 + 40, BULB_MAX = IS_MOBILE ? 7000 : 12000;   // lights reach everything streamed in that can be seen
const shown = o => { for (; o; o = o.parent) { if (!o.visible) return false; if (o === scene) return true; } return false; };
function updateNightSpots(n) {
  if (!bulbs) {
    const make = (geo, mat) => { const m = new THREE.InstancedMesh(geo, mat, BULB_MAX); m.frustumCulled = false; scene.add(m); return m; };
    bulbs = [
      make(new THREE.BoxGeometry(0.6, 0.6, 2.4).translate(0, 1.1, -1.0), new THREE.MeshBasicMaterial({ color: 0x0b0b0c })),       // black bracket
      make(new THREE.SphereGeometry(0.95, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe2a0, toneMapped: false })),             // bulb
      make(new THREE.CylinderGeometry(0.4, 3, 1, 10, 1, true).translate(0, -0.5, 0), new THREE.MeshBasicMaterial({ color: 0xffd28a, transparent: true, opacity: 0.07, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })),
      make(new THREE.ConeGeometry(1.7, 1.3, 12, 1, true).translate(0, 1.0, 0), new THREE.MeshBasicMaterial({ color: 0x0b0b0c, side: THREE.DoubleSide }))   // black shade
    ];
  }
  bulbs[2].visible = n > 0.01;   // fixtures stay on the walls all day; they only shine at night
  bulbs[1].material.color.setHex(0xffe2a0).multiplyScalar(0.35 + 0.65 * n);
  const px = player.position.x, pz = player.position.z;
  setLampNight(n);
  const now = performance.now();
  if (now - lampCarsAt > 1500) {   // cars that have just streamed in
    lampCarsAt = now;
    forEachSolidCar(px, pz, 400, activeVehicle, v => lampObject(v.root));
    if (activeVehicle) lampObject(activeVehicle.root);
  }
  if (lampJob || now - lampAt < 400) return;
  lampAt = now;
  // rebuild only when the city around the player changed: standing still does no light work
  const key = [Math.round(px / LAMP_TILE), Math.round(pz / LAMP_TILE), lastPcx, lastPcz, loadedChunks.size, taskQueue.length > 0, dealerShops.length, parkSpots.length, n > 0].join();
  if (key === lampKey) return;
  lampKey = key;
  lampJob = lampStages();   // run by stepLamps(), a couple of milliseconds per frame
}
function* lampStages() {
  const px = player.position.x, pz = player.position.z;
  const spots = [], near = (x, z, d = LAMP_REACH) => Math.abs(x - px) < d && Math.abs(z - pz) < d;
  const head = (x, z, ux, uz) => spots.push({ x: x + ux * 5, z: z + uz * 5, ux, uz, road: true });   // wide white pool, thrown toward the road
  const junction = t => spots.push({ x: t.tx, z: t.tz, ux: 1, uz: 0, road: true, r: t.tr });   // a round pool on the centre of the junction
  const specs = new Set();   // every building on screen
  const stack = [scene]; let seen = 0;
  const visit = o => {   // old-city street lamps: exactly the heads that are on screen
    if (o.userData.specs) for (const b of o.userData.specs) specs.add(b);
    if (o.geometry === juncHeadGeo && o.userData.targets) for (const t of o.userData.targets) if (near(t.tx, t.tz)) junction(t);
    if (!o.isInstancedMesh || (o.geometry !== headGeo && o.geometry !== topHeadGeo)) return;
    const e = o.instanceMatrix.array;
    for (let i = 0; i < o.count; i++) { const k = i * 16, l = Math.hypot(e[k], e[k + 2]) || 1; if (near(e[k + 12], e[k + 14])) head(e[k + 12], e[k + 14], e[k] / l, e[k + 2] / l, o.geometry === topHeadGeo); }
  };
  while (stack.length) {
    const o = stack.pop();
    if (!o.visible) continue;   // hidden things hide their children too
    visit(o);
    for (const c of o.children) stack.push(c);
    if (++seen % 64 === 0 && lampLate()) yield;
  }
  for (const mesh of [...(EXP.lampHeads || [])]) {   // new-city street lamps
    if (lampLate()) yield;
    if (!mesh.parent) { EXP.lampHeads.delete(mesh); continue; }
    if (!shown(mesh)) continue;
    if (mesh.userData.targets) { for (const t of mesh.userData.targets) if (near(t.tx, t.tz)) junction(t); continue; }
    const e = mesh.instanceMatrix.array;
    for (let i = 0; i < mesh.count; i++) { const k = i * 16, l = Math.hypot(e[k], e[k + 2]) || 1; if (near(e[k + 12], e[k + 14])) head(e[k + 12], e[k + 14], e[k] / l, e[k + 2] / l, e[k + 13] > 34); }
  }
  yield;
  const live = EXP.loaded ? [...EXP.loaded()] : [], rects = [], doors = [];
  for (const b of specs) if (near(b.x, b.z)) rects.push({ minX: b.x - b.w / 2 - 2, maxX: b.x + b.w / 2 + 2, minZ: b.z - b.d / 2 - 2, maxZ: b.z + b.d / 2 + 2 });   // the ground-floor podium is the outer wall
  const corners = new Map(), cell = v => Math.floor(v / 3);   // lookup by corner, so duplicates are found without scanning every building
  const note = r => { const k = cell(r.minX) + ',' + cell(r.minZ); let l = corners.get(k); if (!l) corners.set(k, l = []); l.push(r); };
  const known = c => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) if (corners.get((cell(c.minX) + i) + ',' + (cell(c.minZ) + j))?.some(r => Math.abs(r.minX - c.minX) < 3 && Math.abs(r.minZ - c.minZ) < 3)) return true; return false; };
  rects.forEach(note);
  for (const st of live) {
    for (const c of st.colliders) if (c.bld && c.maxX - c.minX > 6 && c.maxZ - c.minZ > 6 && near(c.minX, c.minZ) && !known(c)) { rects.push(c); note(c); }
    if (lampLate()) yield;
  }
  const addDoor = r => { const along = (r.a0 + r.a1) / 2, face = r.rAxis === 'z' ? (r.side < 0 ? r.minZ : r.maxZ) : (r.side < 0 ? r.minX : r.maxX); doors.push(r.rAxis === 'z' ? { x: along, z: face, dx: 0, dz: -r.side } : { x: face, z: along, dx: -r.side, dz: 0 }); };
  let built = 0;
  for (const b of specs) { if (++built % 64 === 0 && lampLate()) yield; const r = doorCorridorOfBuilding(b); addDoor({ ...r, minX: r.minX - 2, maxX: r.maxX + 2, minZ: r.minZ - 2, maxZ: r.maxZ + 2 }); }
  for (const f of dealerShops) addDoor(doorCorridorOfGarage(f));
  for (const st of live) { doors.push(...(st.doors || [])); }
  yield;
  const m = new THREE.Matrix4(); let count = 0;   // written to spare arrays first, so the bulbs on screen stay whole meanwhile
  const next = lampSpare ||= bulbs.map(() => new Float32Array(BULB_MAX * 16));   // reused, so no memory clean-up pauses
  const bulb = (x, z, dx, dz, y) => {   // on the wall at (x, z), facing (dx, dz)
    if (count >= BULB_MAX || !near(x, z)) return;
    const bx = x + dx * 2.1, bz = z + dz * 2.1, gy = EXP.heightAt ? EXP.heightAt(bx, bz, 0) : 0;
    m.makeRotationY(Math.atan2(dx, dz)).setPosition(bx, gy + y, bz); m.toArray(next[0], count * 16); m.toArray(next[1], count * 16); m.toArray(next[3], count * 16);
    m.makeScale(1, y - 0.5, 1).setPosition(bx, gy + y, bz); m.toArray(next[2], count++ * 16);
    spots.push({ x: x + dx * 3, z: z + dz * 3, ux: dx, uz: dz, w: 2.8, l: 2.4 });
  };
  // nearest first (so any limit only ever drops the farthest), and a grid so the wall test stays quick with many more buildings
  const far = r => Math.hypot((r.minX + r.maxX) / 2 - px, (r.minZ + r.maxZ) / 2 - pz); rects.sort((a, b) => far(a) - far(b));
  yield;
  const grid = new Map(), G = 100;
  for (const r of rects) for (let i = Math.floor(r.minX / G); i <= Math.floor(r.maxX / G); i++) for (let j = Math.floor(r.minZ / G); j <= Math.floor(r.maxZ / G); j++) { let l = grid.get(i + ',' + j); if (!l) grid.set(i + ',' + j, l = []); l.push(r); }
  for (const d of doors) bulb(d.x, d.z, d.dx, d.dz, 12.8);
  yield;
  let walls = 0;
  for (const r of rects) for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    if (++walls % 32 === 0 && lampLate()) yield;
    const len = dx ? r.maxZ - r.minZ : r.maxX - r.minX, num = Math.max(3, Math.ceil(len / 30));
    for (let i = 0; i < num; i++) {
      const t = (i + 0.5) / num, x = dx ? (dx > 0 ? r.maxX : r.minX) : r.minX + len * t, z = dz ? (dz > 0 ? r.maxZ : r.minZ) : r.minZ + len * t;
      if ((grid.get(Math.floor((x + dx) / G) + ',' + Math.floor((z + dz) / G)) || []).some(o => o !== r && x + dx > o.minX && x + dx < o.maxX && z + dz > o.minZ && z + dz < o.maxZ)) continue;   // that wall is inside another block
      bulb(x, z, dx, dz, 12.8);
    }
  }
  yield;
  bulbs.forEach((b, i) => { b.instanceMatrix.array.set(next[i].subarray(0, count * 16)); b.count = count; b.instanceMatrix.needsUpdate = true; });
  yield;
  for (const s of parkSpots) spots.push(s);
  if (darkness() > 0) yield* paintLamps(spots, px, pz, lampLate, renderer);   // by day the light map is not used
}
function stepLamps() {
  if (lampJob) {
    lampEnd = performance.now() + (IS_MOBILE ? 1.5 : 2.5);
    do if (lampJob.next().done) { lampJob = null; break; } while (!lampLate());
  }
  stepParkLamps();
}
// Four-bulb park lamps on green ground beside roads. Each place is tested once (is the ground there green?) and remembered.
const parkSeen = new Map(), PARK_GAP = 80, parkRay = new THREE.Raycaster();
const PARK_RANGE = LOAD_RADIUS - 10;   // as far out as ground is loaded, where the fog hides new poles
let park = null, parkSpots = [], parkQueue = [], parkTest = null, parkAt = 0, parkKey = '', parkNew = false;
// number = height of green ground, null = not green, undefined = no ground there (yet)
let parkGround = [];
function listGround() {
  parkGround = [];
  scene.traverseVisible(o => {
    if (!o.isMesh || o.isSkinnedMesh || o.userData.park) return;
    if (o.isInstancedMesh) {
      const g = o.geometry; if (!g.boundingBox) g.computeBoundingBox();
      if (g.boundingBox.max.y - g.boundingBox.min.y > 3) return;
    }
    parkGround.push(o);
  });
}
function greenAt(x, z) {
  parkRay.set(new THREE.Vector3(x, 8, z), new THREE.Vector3(0, -1, 0)); parkRay.far = 12; parkRay.camera = camera;
  const h = parkRay.intersectObjects(parkGround, false).find(i => i.face && shown(i.object));
  if (!h) return undefined;
  const o = h.object, mt = [o.material].flat()[h.face.materialIndex || 0] || o.material, c = new THREE.Color().copy(mt.color || new THREE.Color(1, 1, 1));
  const vc = mt.vertexColors && o.geometry.attributes.color;
  if (vc) c.multiply(new THREE.Color().fromBufferAttribute(vc, h.face.a));
  return c.g > c.r * 1.15 && c.g > c.b * 1.1 ? h.point.y : null;
}
// true once every chunk around the point has finished building
function parkGroundReady(x, z) {
  for (const dx of [-26, 26]) for (const dz of [-26, 26]) {
    const ch = loadedChunks.get(chunkKey(Math.floor((x + dx) / CHUNK_SIZE), Math.floor((z + dz) / CHUNK_SIZE)));
    if (!ch || taskQueue.some(t => t.entry === ch)) return false;
  }
  return true;
}
// Tests one grid place. It pauses after every ray so the work can be spread over frames.
function* parkTester(i, j) {
  const x = i * PARK_GAP, z = j * PARK_GAP, key = i + ',' + j;
  for (const [ox, oz] of [[0, 0], [22, 0], [-22, 0], [0, 22], [0, -22]]) {
    let ok = true, y = 0;
    for (const [u, v] of [[0, 0], [4, 0], [-4, 0], [0, 4], [0, -4]]) {
      const h = greenAt(x + ox + u, z + oz + v);
      yield;
      if (h === undefined) return;   // ground not there: try again later
      if (h === null || (!u && !v && onRoad(x + ox, z + oz, 3))) { ok = false; break; }
      if (!u && !v) y = h;
    }
    if (ok) { parkSeen.set(key, { x: x + ox, y, z: z + oz }); return; }
  }
  parkSeen.set(key, null);
}
function parkNearRoad(x, z) {
  return Math.abs(x - Math.round(x / 210) * 210) < 90 || Math.abs(z - Math.round(z / 210) * 210) < 90 || onRoad(x, z, 60);
}
// Where more than 4 lamps stand in one 3 x 3 block of places, only 2 in every 5 are kept (60 % fewer).
// The choice depends only on the place, so a lamp that has appeared is never taken away again.
function parkKeep(i, j) {
  if ((((i + 2 * j) % 5) + 5) % 5 < 2) return true;
  let found = 0, unknown = 0;
  for (let a = i - 1; a <= i + 1; a++) for (let b = j - 1; b <= j + 1; b++) {
    const s = parkSeen.get(a + ',' + b);
    if (s) found++; else if (s === undefined && parkNearRoad(a * PARK_GAP, b * PARK_GAP)) unknown++;
  }
  return found + unknown <= 4;
}
function refreshParkLamps(px, pz) {
  listGround();
  if (!park) {
    const make = (geo, mat, max) => { const m = new THREE.InstancedMesh(geo, mat, max); m.frustumCulled = false; m.userData.park = true; m.count = 0; scene.add(m); return m; };
    const dark = new THREE.MeshLambertMaterial({ color: 0x1b1d20 });
    park = [make(new THREE.CylinderGeometry(0.4, 0.75, 41, 8).translate(0, 20.5, 0), dark, 300),
      make(new THREE.BoxGeometry(10, 0.45, 0.45).translate(0, 40.4, 0), dark, 600),
      make(new THREE.SphereGeometry(1.5, 10, 8), new THREE.MeshBasicMaterial({ color: 0xffe2a0, toneMapped: false }), 1200)];
  }
  park[2].material.color.setHex(0xffe2a0).multiplyScalar(0.35 + 0.65 * darkness());
  const m = new THREE.Matrix4(), r = Math.ceil(PARK_RANGE / PARK_GAP), ci = Math.round(px / PARK_GAP), cj = Math.round(pz / PARK_GAP);
  let n = 0, a = 0, b = 0;
  const todo = [], spots = [];
  for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
    const x = i * PARK_GAP, z = j * PARK_GAP, d = Math.hypot(x - px, z - pz), key = i + ',' + j;
    if (d > PARK_RANGE) continue;
    const y = parkSeen.get(key);
    if (y === undefined) {
      if (!parkNearRoad(x, z)) parkSeen.set(key, null);
      else if (parkGroundReady(x, z)) todo.push({ i, j, d });
      continue;
    }
    if (!y || n >= 300 || !parkKeep(i, j)) continue;
    m.makeTranslation(y.x, y.y, y.z); park[0].setMatrixAt(n++, m);
    park[1].setMatrixAt(a++, m); m.makeRotationY(Math.PI / 2).setPosition(y.x, y.y, y.z); park[1].setMatrixAt(a++, m);
    for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      m.makeTranslation(y.x + dx * 5, y.y + 39.6, y.z + dz * 5); park[2].setMatrixAt(b++, m);
      spots.push({ x: y.x + dx * 17, z: y.z + dz * 17, ux: 1, uz: 0, w: 6, l: 6, round: true });
    }
  }
  park[0].count = n; park[1].count = a; park[2].count = b;
  for (const q of park) q.instanceMatrix.needsUpdate = true;
  parkSpots = spots;
  parkQueue = todo.sort((p, q) => q.d - p.d);   // nearest is taken first (from the end)
  if (parkSeen.size > 4000) for (const key of parkSeen.keys()) {   // forget only far places
    const [i, j] = key.split(',');
    if (Math.hypot(i * PARK_GAP - px, j * PARK_GAP - pz) > PARK_RANGE * 3) parkSeen.delete(key);
  }
}
function stepParkLamps() {   // every frame: a few milliseconds of ground checks at most
  const now = performance.now();
  if (park) park[2].material.color.setHex(0xffe2a0).multiplyScalar(0.35 + 0.65 * darkness());
  if (now - parkAt > 400) {   // only when blocks changed, the player moved, or new lamp places were found
    parkAt = now;
    const px = player.position.x, pz = player.position.z, key = [loadedChunks.size, taskQueue.length > 0, lastPcx, lastPcz, Math.round(px / PARK_GAP), Math.round(pz / PARK_GAP)].join();
    if (key !== parkKey || parkNew) { parkKey = key; parkNew = false; refreshParkLamps(px, pz); }
  }
  const budget = now < 20000 ? 6 : 2;   // a bit more while the city is first loading
  do {
    if (!parkTest) {
      const c = parkQueue.pop();
      if (!c) return;
      if (parkSeen.has(c.i + ',' + c.j)) continue;
      parkTest = parkTester(c.i, c.j);
    }
    if (parkTest.next().done) { parkTest = null; parkNew = true; }
  } while (performance.now() - now < budget);
}
function setDay() {
  const ms = LT.nowMs(), n = darkness(ms), day = 1 - n, elev = LT.sunElevation(ms);
  const level = Math.min(1, n * 2);                                    // lamps reach full strength when it is half dark
  SKY.lerpColors(NIGHT_BLACK, SKY_DAY, day);
  if (elev < 12 && n > 0 && n < 0.8) SKY.lerp(SKY_DUSK, 0.3 * day);
  scene.fog.color.copy(SKY);
  scene.fog.near = FOG_FAR * 0.4 + n * (LOAD_RADIUS * 0.85 - FOG_FAR * 0.4);   // at night the fog is black: keep it at the far edge only
  skyLight ||= scene.children.find(o => o.isHemisphereLight);
  skyLight.intensity = 0.03 + 1.97 * day;
  sun.intensity = 0.02 + 2.4 * day;
  sun.color.setHex(day > 0.3 ? 0xffe7c2 : 0x9bb8ed);
  renderer.toneMappingExposure = 0.95 + 0.15 * day;
  for (const mt of basicCache.values()) if (mt.polygonOffset) lampPaint(mt);   // unlit road paint
  lampPaint(busLaneMarkMat);
  if (worldTimeEl) worldTimeEl.textContent = LT.dayPart(ms);
  updateStreetLighting(level);
  for (const f of facadeMatCache.values()) f.side.emissiveIntensity = 0.9 * n;
  EXP.setNight(n);
  updateNightSpots(n);
}

// ============================================================================
// UI
// ============================================================================
function toast(s) {
  const t = document.querySelector('#toast');
  if (!t) return;
  t.textContent = s; t.classList.add('show');
  setTimeout(() => t.classList.remove('show'), 1800);
}
function modal(title, bodyHtml, actions = []) {
  const t = document.querySelector('#modalTitle'), b = document.querySelector('#modalBody'), a = document.querySelector('#modalActions'), bd = document.querySelector('#modalBackdrop');
  if (!t || !b || !a || !bd) return;
  t.textContent = title; b.innerHTML = bodyHtml; a.innerHTML = '';
  actions.forEach(([label, fn, secondary]) => {
    const btn = document.createElement('button');
    btn.textContent = label;
    if (secondary) btn.className = 'secondary';
    btn.onclick = () => { closeModal(); fn?.(); };
    a.appendChild(btn);
  });
  bd.classList.remove('hidden');
}
function closeModal() { document.querySelector('#modalBackdrop')?.classList.add('hidden'); }
const on = (sel, fn) => document.querySelector(sel)?.addEventListener('click', fn);
on('#closeModal', closeModal);
on('#cameraBtn', () => {
  const order = activeVehicle || taxiRiding() ? [0, 1, 3, 2] : [0, 1, 2];   // in a car: third person -> driver view -> in-car view -> isometric
  setCameraMode(order[(order.indexOf(cameraMode) + 1) % order.length]);
  toast('Camera: ' + camLabel().toLowerCase());
});
on('#weatherBtn', () => {
  weather = weather === 'Clear' ? 'Rain' : 'Clear';
  rainGroup.visible = weather === 'Rain';
  const wl = document.querySelector('#weatherLabel');
  if (wl) wl.textContent = weather === 'Rain' ? '🌧 Rain' : '☀ Clear';
  toast('Weather changed to ' + weather.toLowerCase());
});
on('#activityBtn', () => document.querySelector('#activityPanel')?.classList.toggle('panel-open'));
on('#feedClose', () => document.querySelector('#activityPanel')?.classList.remove('panel-open'));
on('#transportBtn', () => modal('Transport', 'Select Taxi, Danfo, Okada, or Boat to travel across Lagos.', [['Close', null, true]]));
on('#dealerBtn', () => {
  const nearest = [...dealerShops].sort((a,b)=>Math.hypot(a.x-player.position.x,a.z-player.position.z)-Math.hypot(b.x-player.position.x,b.z-player.position.z));
  const closeShop=nearest.find(d=>Math.hypot(d.x-player.position.x,d.z-player.position.z)<150);
  if(closeShop){showDealerCatalogue(closeShop);return;}
  const rows = nearest.map(d=>`<div style="display:flex;justify-content:space-between;align-items:center;gap:10px;padding:10px;border:1px solid rgba(255,255,255,.13);border-radius:10px;margin:7px 0"><div><b>${d.name}</b><div style="opacity:.7;font-size:12px">${mapNearestDistrict(d.x,d.z)} · ${Math.round(Math.hypot(d.x-player.position.x,d.z-player.position.z))} m away</div></div><button data-dealer-go="${d.id}" style="padding:8px 11px">Navigate</button></div>`).join('');
  modal(`${dealerShops.length} Grand Garage Dealerships`, `<p>${dealerShops.length} showrooms are distributed across the city. All branches share one vehicle inventory and stock pool. Visit a showroom to browse and purchase.</p><div style="max-height:48vh;overflow:auto">${rows}</div>`, [['Close', null, true]]);
  document.querySelectorAll('[data-dealer-go]').forEach(b=>b.onclick=()=>{const d=dealerShops.find(x=>x.id===b.dataset.dealerGo);closeModal();if(d){const dest=navFree(d.x,d.z);navPlanTo({name:d.name,x:dest[0],z:dest[1]});}});
});
on('#vehiclesBtn', () => {
  const rows = [...(window.tilPlayerData?.ownedVehicles || []), ...(window.tilPlayerData?.vehicles || [])];
  const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const owned = window.tilPlayerData?.ownedVehicles || [];
  const body = rows.length ? `<div style="display:grid;gap:9px">${rows.map(v => `<div style="padding:11px;border:1px solid rgba(255,255,255,.14);border-radius:11px;background:rgba(255,255,255,.06)"><b>${esc(v.vehicle_name || v.name || 'Vehicle')}</b><div style="opacity:.75;font-size:12px;margin-top:4px">${esc(v.vehicle_type || 'Vehicle')} · ${esc(v.status || v.ownership_status || 'Owned')}</div>${v.registration_number ? `<div style="font-size:12px;margin-top:3px">Plate: ${esc(v.registration_number)}</div>` : ''}${v.catalog_vehicle_id ? `<button data-drive-owned="${esc(v.id)}">Drive this vehicle</button>` : ''}</div>`).join('')}</div>` : '<p>No vehicles are saved to your account yet. Purchase a vehicle from any Grand Garage showroom to add it here.</p>';
  modal('Vehicle Garage', body, [['Close', null, true]]);
  document.querySelectorAll('[data-drive-owned]').forEach(b=>b.onclick=()=>{const v=owned.find(x=>x.id===b.dataset.driveOwned);if(v){closeModal();spawnOwnedVehicle(v);}});
});
on('#menuBtn', () => modal('THIS IS LAGOS', 'Mobile-optimized Lagos city prototype. Use WASD / touch pad to move and drag to look around.', [['Continue', null]]));

// ============================================================================
// CITY MAP: Google-Maps style, drawn live from the real world data.
// Drag to pan, wheel / pinch / +- to zoom, double-click to zoom in, tap a building or ground for details, search for places.
// It follows the player (blue dot + direction beam + trail) until you drag away; the ◎ button snaps back to you.
// Shows the lagoon, avenues (named), junctions with zebra crossings + stop lines, bus stops and shelters,
// sports grounds / market / car park, and every building with its real footprint, setback tiers and entrance.
// ============================================================================
const MAP_MIN_SCALE = 0.02, MAP_MAX_SCALE = 8, MAP_DEFAULT_SCALE = 0.9;
const mapStyleEl = document.createElement('style');
mapStyleEl.textContent = `
#cityMapPanel{position:fixed;left:50%;top:84px;bottom:20px;width:min(1100px,calc(100vw - 24px));transform:translateX(-50%);z-index:11999;border-radius:18px;overflow:hidden;background:#dfe3e8;box-shadow:0 18px 60px rgba(0,0,0,.45);display:none;font:13px/1.35 "DM Sans",system-ui,sans-serif;color:#202124;user-select:none;-webkit-user-select:none}
#cityMapPanel.open{display:block}
#cityMapCanvas{position:absolute;left:0;top:0;width:100%;height:100%;display:block;touch-action:none;cursor:grab}
#cityMapCanvas.grabbing{cursor:grabbing}
.mapChip{position:absolute;background:#fff;box-shadow:0 2px 8px rgba(60,64,67,.35);z-index:2}
#mapSearchBox{left:12px;top:12px;width:min(340px,calc(100% - 76px));height:44px;border-radius:24px;display:flex;align-items:center;padding:0 12px}
#mapSearchBox input{flex:1;min-width:0;border:0;outline:0;background:transparent;font:inherit;font-size:14px;color:#202124;padding:0 8px}
#mapResults{position:absolute;left:12px;top:62px;width:min(340px,calc(100% - 76px));background:#fff;border-radius:14px;box-shadow:0 4px 16px rgba(60,64,67,.4);display:none;overflow-x:hidden;overflow-y:auto;max-height:calc(100% - 80px);z-index:3}
#mapResults button{display:block;width:100%;text-align:left;border:0;border-top:1px solid #f1f3f4;background:#fff;padding:9px 14px;font:inherit;color:#202124;cursor:pointer}
#mapResults button:first-child{border-top:0}#mapResults button:hover{background:#f1f3f4}#mapResults small{display:block;color:#70757a;font-size:11px}
#cityMapClose{position:absolute;right:12px;top:12px;width:44px;height:44px;border-radius:50%;border:0;background:#fff;box-shadow:0 2px 8px rgba(60,64,67,.35);font-size:24px;line-height:1;color:#5f6368;cursor:pointer;z-index:2}
#mapCtl{right:12px;bottom:84px;border-radius:12px;overflow:hidden;display:flex;flex-direction:column}
#mapCtl button,#mapLocate{width:44px;height:44px;border:0;background:#fff;font-size:22px;line-height:1;color:#5f6368;cursor:pointer}
#mapCtl button+button{border-top:1px solid #e8eaed}
#mapLocate{right:12px;bottom:28px;border-radius:50%;box-shadow:0 2px 8px rgba(60,64,67,.35);position:absolute;z-index:2;font-size:24px}
#mapLocate.on{color:#1a73e8}
#mapCompass{right:12px;top:66px;width:44px;height:44px;border-radius:50%;display:grid;place-items:center;font-weight:800;font-size:11px;color:#d93025;letter-spacing:.5px}
#mapFoot{left:12px;bottom:12px;max-width:calc(100% - 84px);padding:7px 12px;border-radius:12px;font-size:11.5px;color:#3c4043;display:flex;flex-direction:column;gap:4px}
#mapScaleRow{display:flex;align-items:center;gap:8px;color:#5f6368;font-size:11px}
#mapScaleBar{height:6px;border:2px solid #5f6368;border-top:0;display:inline-block;width:80px}
#mapCard{left:12px;bottom:78px;width:min(330px,calc(100% - 84px));padding:14px 16px;border-radius:14px;display:none;z-index:3}
#mapCard h4{margin:0 26px 2px 0;font-size:15px}#mapCard p{margin:3px 0;color:#5f6368;font-size:12px}#mapCard b{color:#202124}
#mapCardX{position:absolute;right:8px;top:6px;border:0;background:transparent;font-size:20px;color:#5f6368;cursor:pointer}
#mapCardGo{margin-top:8px;border:0;border-radius:18px;background:#1a73e8;color:#fff;padding:7px 14px;font:700 12px "DM Sans",system-ui,sans-serif;cursor:pointer}
#mapOpenBtn{background:#fff!important;color:#138344!important;border:1.5px solid #138344!important;display:flex;align-items:center;justify-content:center;gap:7px}
@media(max-width:700px){#cityMapPanel{left:8px;right:8px;top:70px;bottom:8px;width:auto;transform:none}#mapCard{bottom:84px}}`;
document.head.appendChild(mapStyleEl);

const cityMapPanel = document.createElement('section');
cityMapPanel.id = 'cityMapPanel'; cityMapPanel.setAttribute('aria-label', 'City map');
cityMapPanel.innerHTML = `<canvas id="cityMapCanvas"></canvas>
<div class="mapChip" id="mapSearchBox"><span>🔎</span><input id="mapSearch" type="text" placeholder="Search places, streets, e.g. 11 Allen Avenue" autocomplete="off" spellcheck="false"></div>
<div id="mapResults"></div>
<button id="cityMapClose" type="button" aria-label="Close map">×</button>
<div class="mapChip" id="mapCompass" title="North is up">▲N</div>
<div class="mapChip" id="mapCtl"><button id="mapZoomIn" type="button" aria-label="Zoom in">＋</button><button id="mapZoomOut" type="button" aria-label="Zoom out">−</button></div>
<button id="mapLocate" type="button" class="on" aria-label="My location">◎</button>
<div class="mapChip" id="mapCard"><button id="mapCardX" type="button" aria-label="Close">×</button><h4 id="mapCardTitle"></h4><div id="mapCardBody"></div><button id="mapCardGo" type="button">Centre here</button></div>
<div class="mapChip" id="mapFoot"><div id="mapScaleRow"><span id="mapScaleBar"></span><span id="mapScaleText"></span></div><div id="mapStatus">Locating…</div></div>`;
document.body.appendChild(cityMapPanel);
const mapOpenBtn = document.createElement('button');
mapOpenBtn.id = 'mapOpenBtn'; mapOpenBtn.type = 'button'; mapOpenBtn.className = 'panel-button';
mapOpenBtn.innerHTML = '🗺 Map view';
// Lives inside the character panel (not floating), so it can never sit on top of another button.
(document.querySelector('.left-panel') || document.body).appendChild(mapOpenBtn);

const mapEl = id => cityMapPanel.querySelector('#' + id);
const cityMapCanvas = mapEl('cityMapCanvas'), mapCtx = cityMapCanvas.getContext('2d');
const mapSearchEl = mapEl('mapSearch'), mapResultsEl = mapEl('mapResults'), mapCardEl = mapEl('mapCard'), mapLocateEl = mapEl('mapLocate');
const mapView = { cx: 0, cz: 0, scale: MAP_DEFAULT_SCALE, follow: true };
let cityMapOpen = false, mapW = 800, mapH = 600, mapDpr = 1, mapDirty = true, mapSelected = null, mapPulse = 0, mapLastX = NaN, mapLastZ = NaN, mapLastR = NaN;
const mapTrail = [];

// ---- look-ups ---------------------------------------------------------------
const MAP_KIND_LABEL = { office: 'Office tower', apartment: 'Apartment tower', mixed: 'Mixed-use tower', residential: 'Residential tower', tenement: 'Residential block', shop: 'Retail building', duplex: 'Duplex block', market: 'Market building' };
const MAP_FACADE_LABEL = { curtain: 'Glass curtain wall', fins: 'Glass with vertical fins', ribbon: 'Ribbon windows', punched: 'Punched windows', grid: 'Deep window grid', bands: 'Glazed bands' };
const MAP_FACILITY_LABEL = { football: 'Football arena', tennis: 'Tennis courts', basketball: 'Basketball court', sportscomplex: 'Sports centre', market: 'Market', parking: 'Car park', dealer: 'Vehicle dealership' };
const MAP_FACE_NAME = ['south', 'north', 'east', 'west'];
const mapHexCss = h => '#' + h.toString(16).padStart(6, '0');
const mapBlend = (hex, mixHex, t, f = 1) => { const a = [(hex >> 16) & 255, (hex >> 8) & 255, hex & 255], b = [(mixHex >> 16) & 255, (mixHex >> 8) & 255, mixHex & 255]; return `rgb(${a.map((v, i) => Math.min(255, Math.round((v + (b[i] - v) * t) * f))).join(',')})`; };
const mapPresetCache = new Map();
function mapPresetColors(pi) {   // soft map tones taken from the real facade of each tower
  let c = mapPresetCache.get(pi);
  if (!c) {
    const p = FACADE_PRESETS[pi], base = p.glassy ? p.glass : p.wall;
    c = { tiers: [0.9, 0.84, 0.78, 0.72].map(f => mapBlend(base, 0xe9e5db, 0.5, f)), edge: mapBlend(base, 0x9a958a, 0.45) };
    mapPresetCache.set(pi, c);
  }
  return c;
}
const mapFacilityStyle = {
  football: ['#cdebc2', '#9fd18f'], tennis: ['#cdebc2', '#9fd18f'], basketball: ['#cdebc2', '#9fd18f'], sportscomplex: ['#d4edc9', '#a8d79a'],
  market: ['#fbe6c2', '#e9c98b'], parking: ['#d9e6f8', '#a9c3ea'], dealer: ['#d9e9f5', '#4b83ad']
};
const mapFacilityIcon = { football: '⚽', tennis: '🎾', basketball: '🏀', sportscomplex: '🏟', market: '🛍', parking: 'P', dealer: '🚘' };

// ---- view helpers -----------------------------------------------------------
function mapResize() {
  const r = cityMapCanvas.getBoundingClientRect();
  mapW = Math.max(1, Math.round(r.width)); mapH = Math.max(1, Math.round(r.height));
  mapDpr = Math.min(2, window.devicePixelRatio || 1);
  cityMapCanvas.width = Math.round(mapW * mapDpr); cityMapCanvas.height = Math.round(mapH * mapDpr);
  mapDirty = true;
}
const mapClampScale = s => Math.max(MAP_MIN_SCALE, Math.min(MAP_MAX_SCALE, s));
function mapZoomAt(px, py, factor) {
  if (mapView.follow) { px = mapW / 2; py = mapH / 2; }          // while following, zoom around the player
  const wx = mapView.cx + (px - mapW / 2) / mapView.scale, wz = mapView.cz + (py - mapH / 2) / mapView.scale;
  mapView.scale = mapClampScale(mapView.scale * factor);
  mapView.cx = wx - (px - mapW / 2) / mapView.scale; mapView.cz = wz - (py - mapH / 2) / mapView.scale;
  mapDirty = true;
}
function mapSetFollow(on) {
  mapView.follow = on; mapLocateEl.classList.toggle('on', on); mapDirty = true;
}
function mapFlyTo(x, z, scale) {
  mapSetFollow(false);
  mapView.cx = x; mapView.cz = z;
  if (scale) mapView.scale = mapClampScale(scale);
  mapDirty = true;
}
function mapNearestDistrict(x, z) {
  let best = null, bd = 1e12;
  for (const d of baseDistrictDefs) { const dd = Math.hypot(d[1] - x, d[2] - z); if (dd < bd) { bd = dd; best = d[0]; } }
  return best;
}

// ============================================================================
// NAVIGATION: Google-Maps style directions on top of the city map.
//   tap / search a place -> "Directions" -> pick Walk / Bus / Drive (time, distance, arrival clock) -> "Start".
// Start shrinks the map into a corner mini-map that follows the player. The route stays drawn as a blue line from the
// player to the destination, and a banner shows the next turn, remaining time / distance and the arrival time.
// Routes follow the real road network (closed roads and dead ends are avoided; ROAD_SPACING grid). Walk uses the normal walking pace; Bus and Drive raise the player's
// travel speed while navigating (NAV_SPEEDS, metres per second) so the estimated time matches what you actually experience.
// ============================================================================
const NAV_SPEEDS = { walk: 2.3, bus: 9, car: 16 };
const NAV_MODES = ['walk', 'bus', 'car'];
const NAV_MODE_INFO = { walk: ['🚶', 'Walk'], bus: ['🚌', 'Bus'], car: ['🚗', 'Drive'] };
const NAV_MINI_SCALE = { walk: 0.8, bus: 0.45, car: 0.32 };          // zoom of the corner mini-map per mode
const NAV_ROAD_MAX = 24, NAV_ARRIVE_R = 22, NAV_OFF_ROUTE = 80, NAV_BUS_SPACING = ROAD_SPACING * BUS_STOP_EVERY;
const nav = { active: false, tr: null, plan: null, mode: 'car', lastMode: 'car', dest: null, route: null, line: null, remain: 0, arrived: false, arriveT: 0, offT: 0, uiT: 1, mini: false };
let mapSelDest = null, mapMiniAcc = 0;
// Mini-map orientation while navigating. navMapTurn: 0 = AUTO (the top of the map is whatever the game screen faces, and it
// turns with the camera), 1..4 = fixed compass side on top (North, East, South, West). The turn button cycles through them.
let mapRot = 0, mapRotCur = 0, mapRotSnap = true, navMapTurn = 0;
const NAV_TURN_LABELS = ['AUTO', 'N', 'E', 'S', 'W'];
const NAV_TURN_TOAST = ['Map follows your screen', 'Map: North on top', 'Map: East on top', 'Map: South on top', 'Map: West on top'];
const _mapDirV = new THREE.Vector3();
function navMapTargetRot() {          // canvas rotation that puts the wanted direction at the top of the mini-map
  if (navMapTurn === 0) {
    camera.getWorldDirection(_mapDirV);                       // where the game screen is looking (horizontal part)
    if (_mapDirV.x * _mapDirV.x + _mapDirV.z * _mapDirV.z < 1e-6) return mapRotCur;
    return -Math.PI / 2 - Math.atan2(_mapDirV.z, _mapDirV.x); // map x = world x, map y = world z (north = -z)
  }
  return -(navMapTurn - 1) * Math.PI / 2;
}
function mapUpright(ctx, x, y, fn) {  // draw something at (x,y) that must stay upright while the map is turned
  ctx.save(); ctx.translate(x, y); if (mapRot) ctx.rotate(-mapRot); fn(); ctx.restore();
}

// <nav-pure>
const navClampIdx = i => Math.max(-NAV_ROAD_MAX, Math.min(NAV_ROAD_MAX, i));
const navClampPos = v => Math.max(-NAV_ROAD_MAX * ROAD_SPACING, Math.min(NAV_ROAD_MAX * ROAD_SPACING, v));
// Nearest point of road line (axis, i) that really exists (junction squares + open / stub stretches) to along-road coordinate q.
function navLiveQ(axis, i, q) {
  let best = q, bd = Infinity;
  for (const [a, b] of roadRuns(axis, i, q - 2 * ROAD_SPACING, q + 2 * ROAD_SPACING)) {
    const c = Math.max(a, Math.min(b, q)), d = Math.abs(c - q);
    if (d < bd) { bd = d; best = c; }
  }
  return navClampPos(best);
}
// The roads beside a point (two lines each side, snapped onto road that exists), nearest first. axis 'x' = road at x = i*210 (runs along z).
function navSnaps(x, z) {
  const out = [], X0 = Math.floor(x / ROAD_SPACING), Z0 = Math.floor(z / ROAD_SPACING);
  for (const ix of [X0, X0 + 1]) { const i = navClampIdx(ix), q = navLiveQ('x', i, z); out.push({ axis: 'x', i, x: i * ROAD_SPACING, z: q, d: Math.hypot(x - i * ROAD_SPACING, z - q) }); }
  for (const iz of [Z0, Z0 + 1]) { const i = navClampIdx(iz), q = navLiveQ('z', i, x); out.push({ axis: 'z', i, x: q, z: i * ROAD_SPACING, d: Math.hypot(x - q, z - i * ROAD_SPACING) }); }
  out.sort((a, b) => a.d - b.d);
  return out;
}
const navSnap = (x, z) => navSnaps(x, z)[0];
function navFree(x, z) {   // a walkable point: if (x,z) is inside a building, use the nearest road point instead
  // A Grand Garage destination = its forecourt, just outside the wide glass entrance (not the middle of the showroom).
  for (const d of dealerShops) if (Math.abs(x - d.x) < GARAGE_W / 2 + 2 && Math.abs(z - d.z) < GARAGE_D / 2 + 2) return [d.x, d.z - GARAGE_D / 2 - 14];
  if (Math.abs(x) > 5200 || Math.abs(z) > 5200) return EXP.freePoint(x, z);   // a point in the new city (not in a river or the sea): must be tested BEFORE any clamping, or every new-city tap is pulled back to the old city edge
  if (!collidesWithBuilding(x, z)) return [x, z];
  const s = navSnap(x, z); return [s.x, s.z];
}
const navStreet = (x, z) => { const s = navSnap(x, z), along = s.axis === 'x' ? s.z : s.x; return streetName(s.axis, s.i, Math.floor(along / ROAD_SPACING) + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0); };
function streetAtPoint(x, z) {   // name of the road beside any point of the map
  if (!outsideOld(x, z)) return navStreet(x, z);
  if (Math.abs(Math.max(Math.abs(x), Math.abs(z)) - 5350) < 60) return XD.PERIMETER_NAME;
  return EXP.streetAt(x, z) || nearestDistrictFor(x, z)[0];
}
const NAV_DIRS = ['north', 'north-east', 'east', 'south-east', 'south', 'south-west', 'west', 'north-west'];

// ---- junction graph: 49 x 49 junctions, an edge for every road stretch that is fully open (closed roads and dead-end stubs lead nowhere) ----
const navNodeId = (ni, nj) => (ni + 24) * 49 + (nj + 24);
function navLoc(s) {   // where a snapped point sits: on a junction square, or inside one road stretch (with the junctions it can reach)
  const S = ROAD_SPACING, ax = s.axis, q = ax === 'x' ? s.z : s.x, j = Math.round(q / S);
  const nodeOf = jj => ax === 'x' ? [s.i, jj] : [jj, s.i];
  if (Math.abs(q - j * S) <= aveHalfG(j * S)) return { ends: [{ n: nodeOf(j), d: Math.abs(q - j * S), dirs: [0, 1, 2, 3] }], part: 'n' + nodeOf(j).join(',') };
  const j0 = Math.floor(q / S), rec = roadSegs.get(segKey(ax, s.i, j0)), r = q - j0 * S;
  let low = true, high = true, part = 'o';
  if (rec) {
    const inLo = (r - aveHalfG(j0 * S)) <= rec.a, inHi = (S - aveHalfG((j0 + 1) * S) - r) <= rec.b;
    if (rec.k === 2) { high = false; part = 'l'; } else if (rec.k === 3) { low = false; part = 'h'; }
    else if (rec.k === 4) { if (inLo || !inHi) { high = false; part = 'l'; } else { low = false; part = 'h'; } }
    else { low = high = false; }
  }
  const ends = [];
  if (low) ends.push({ n: nodeOf(j0), d: q - j0 * S, dirs: [ax === 'x' ? 3 : 1] });         // heading toward lower coordinates
  if (high) ends.push({ n: nodeOf(j0 + 1), d: (j0 + 1) * S - q, dirs: [ax === 'x' ? 2 : 0] });
  return { ends, part: ax + s.i + ':' + j0 + part, q };
}
const NAV_TURN_COST = 70;   // a turn costs like 70 extra units of road, so routes prefer long straight runs over staircases
function navDijkstra(sources) {   // multi-source shortest paths over (junction, heading) states
  const N = 49 * 49 * 4, dist = new Float64Array(N).fill(Infinity), prev = new Int32Array(N).fill(-1), heap = [];
  const push = (d, id) => { let k = heap.length; heap.push([d, id]); while (k > 0) { const p = (k - 1) >> 1; if (heap[p][0] <= heap[k][0]) break; [heap[p], heap[k]] = [heap[k], heap[p]]; k = p; } };
  const pop = () => { const top = heap[0], last = heap.pop(); if (heap.length) { heap[0] = last; let k = 0; for (;;) { let m = k; const l = 2 * k + 1, r = l + 1; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === k) break; [heap[m], heap[k]] = [heap[k], heap[m]]; k = m; } } return top; };
  for (const s of sources) for (const dr of s.dirs) { const id = navNodeId(s.n[0], s.n[1]) * 4 + dr; if (s.d < dist[id]) { dist[id] = s.d; push(s.d, id); } }
  const DIRS = [[1, 0], [-1, 0], [0, 1], [0, -1]];
  while (heap.length) {
    const [d, st] = pop(); if (d > dist[st]) continue;
    const id = st >> 2, dir = st & 3, ni = Math.floor(id / 49) - 24, nj = (id % 49) - 24;
    for (let nd2 = 0; nd2 < 4; nd2++) {
      if (nd2 === (dir ^ 1)) continue;                                                              // no U-turns
      const mi = ni + DIRS[nd2][0], mj = nj + DIRS[nd2][1]; if (mi < -24 || mi > 24 || mj < -24 || mj > 24) continue;
      const open = nd2 < 2 ? segOpen('z', nj, Math.min(ni, mi)) : segOpen('x', ni, Math.min(nj, mj));   // road along x at z-line nj / along z at x-line ni
      if (!open) continue;
      const m = navNodeId(mi, mj) * 4 + nd2, nd = d + ROAD_SPACING + (nd2 === dir ? 0 : NAV_TURN_COST);
      if (nd < dist[m]) { dist[m] = nd; prev[m] = st; push(nd, m); }
    }
  }
  return { dist, prev };
}
function navFinish(pts, names, dest) {
  if (pts.length < 2) { pts.push([dest.x + 0.01, dest.z]); names.push(null); }
  const n = pts.length, cum = [0];
  for (let k = 1; k < n; k++) cum.push(cum[k - 1] + Math.hypot(pts[k][0] - pts[k - 1][0], pts[k][1] - pts[k - 1][1]));
  // bus stops that lie on the road legs of the route (a shelter pair every 3rd block, mid-block) - only on fully open stretches
  const stops = [];
  for (let k = 0; k < names.length; k++) {
    if (!names[k]) continue;
    const x0 = pts[k][0], z0 = pts[k][1], x1 = pts[k + 1][0], z1 = pts[k + 1][1], vertical = Math.abs(x1 - x0) < 0.5;
    if ((!vertical && Math.abs(z1 - z0) > 0.5) || Math.max(Math.abs(x0), Math.abs(z0), Math.abs(x1), Math.abs(z1)) > 5250) continue;   // bus stops exist only on straight old-city legs
    const lo = vertical ? Math.min(z0, z1) : Math.min(x0, x1), hi = vertical ? Math.max(z0, z1) : Math.max(x0, x1), line = Math.round((vertical ? x0 : z0) / ROAD_SPACING);
    for (let m = Math.ceil((lo - ROAD_SPACING / 2) / NAV_BUS_SPACING), e = Math.floor((hi - ROAD_SPACING / 2) / NAV_BUS_SPACING); m <= e; m++) {
      const q = m * NAV_BUS_SPACING + ROAD_SPACING / 2;
      if (!segOpen(vertical ? 'x' : 'z', line, Math.floor(q / ROAD_SPACING))) continue;
      stops.push(vertical ? [x0, q] : [q, z0]);
    }
  }
  // turn-by-turn steps: v = index of the vertex where the manoeuvre happens
  const steps = [];
  for (let k = 1; k < n - 1; k++) {
    const d1x = pts[k][0] - pts[k - 1][0], d1z = pts[k][1] - pts[k - 1][1], d2x = pts[k + 1][0] - pts[k][0], d2z = pts[k + 1][1] - pts[k][1];
    const l1 = Math.hypot(d1x, d1z), l2 = Math.hypot(d2x, d2z); if (!l1 || !l2) continue;
    const dot = (d1x * d2x + d1z * d2z) / (l1 * l2), cross = (d1x * d2z - d1z * d2x) / (l1 * l2), road = names[k];   // map y points down, so cross > 0 = right turn
    if (dot > 0.93) { if (road && road !== names[k - 1]) steps.push({ v: k, icon: '⬆', text: 'Continue onto ' + road }); continue; }
    if (dot < -0.93) steps.push({ v: k, icon: '↩', text: 'Make a U-turn' + (road ? ' onto ' + road : '') });
    else steps.push({ v: k, icon: cross > 0 ? '↱' : '↰', text: (cross > 0 ? 'Turn right' : 'Turn left') + (road ? ' onto ' + road : ' toward ' + dest.name) });
  }
  steps.push({ v: n - 1, icon: '🏁', text: 'Arrive at ' + dest.name });
  let via = '', bestLeg = 0;
  for (let k = 0; k < names.length; k++) if (names[k] && cum[k + 1] - cum[k] > bestLeg) { bestLeg = cum[k + 1] - cum[k]; via = names[k]; }
  return { pts, names, cum, len: cum[n - 1], steps, stops, via };
}
// Route over the real road network: start -> its road -> junction to junction (shortest way round closed roads and dead ends) -> destination road -> destination.
function navRoute(from, dest, A, B, la, lb, D) {
  const S = ROAD_SPACING, pts = [[from[0], from[1]]], names = [];
  const add = (x, z, name) => { const l = pts[pts.length - 1]; if (Math.hypot(x - l[0], z - l[1]) < 0.5) return; pts.push([x, z]); names.push(name); };
  add(A.x, A.z, null);
  const nA = streetName(A.axis, A.i), nB = streetName(B.axis, B.i);
  if (la.part === lb.part) add(B.x, B.z, nA);                               // same stretch (or same junction square): straight there
  else {
    let best = Infinity, bestState = -1;
    for (const e of lb.ends) for (let dr = 0; dr < 4; dr++) { const st = navNodeId(e.n[0], e.n[1]) * 4 + dr, t = D.dist[st] + e.d; if (t < best) { best = t; bestState = st; } }
    if (bestState < 0) return null;
    const seq = []; let st = bestState;
    while (st !== -1) { const id = st >> 2; if (seq[seq.length - 1] !== id) seq.push(id); st = D.prev[st]; }
    seq.reverse();
    const P = id2 => [(Math.floor(id2 / 49) - 24) * S, ((id2 % 49) - 24) * S];
    let p = P(seq[0]); add(p[0], p[1], nA);                                 // along the start road to the first junction
    for (let k = 1; k < seq.length; k++) {
      const q = P(seq[k]);
      add(q[0], q[1], q[0] === p[0] ? streetName('x', p[0] / S) : streetName('z', p[1] / S));
      p = q;
    }
    add(B.x, B.z, nB);                                                      // along the destination road to the snapped point
  }
  add(dest.x, dest.z, null);
  return navFinish(pts, names, dest);
}
let worldGraph = null;
const getWorldGraph = () => worldGraph || (worldGraph = createWorldGraph({ open: segOpen, arm: armOpen, live: roadLive, name: (axis, i, q) => streetName(axis, i, Math.floor(q / ROAD_SPACING) + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0) }));
function navMakePath(from, dest) {
  if (outsideOld(from[0], from[1]) || outsideOld(dest.x, dest.z)) {   // a trip that touches the new city: route over the whole-map road graph
    const r = getWorldGraph().route(from, dest, (x, z) => navSnaps(x, z).slice(0, 3).map(A => ({ x: A.x, z: A.z, axis: A.axis, i: A.i, ends: navLoc(A).ends })), (x, z) => Math.abs(x) <= 5200 && Math.abs(z) <= 5200);
    return r ? navFinish(r.pts, r.names, dest) : null;
  }
  const sa = navSnaps(from[0], from[1]).slice(0, 3), sb = navSnaps(dest.x, dest.z).slice(0, 3), lbs = sb.map(navLoc);
  let best = null;
  for (const A of sa) {
    const la = navLoc(A), D = navDijkstra(la.ends);
    sb.forEach((B, k) => { const r = navRoute(from, dest, A, B, la, lbs[k], D); if (r && (!best || r.len < best.len - 0.5)) best = r; });
  }
  return best;
}
const navFmtDist = m => m < 950 ? Math.max(10, Math.round(m / 10) * 10) + ' m' : (m / 1000).toFixed(1) + ' km';
const navFmtDur = s => { const m = Math.max(1, Math.round(s / 60)); return m < 60 ? m + ' min' : Math.floor(m / 60) + ' h' + (m % 60 ? ' ' + (m % 60) + ' min' : ''); };
const navClock = s => LT.fmt12(LT.nowMs() + s * 1000);   // real Lagos clock: you travel in real time
// </nav-pure>

// ---- UI: styles, directions sheet, mini-map expand button, turn banner --------
const navStyleEl = document.createElement('style');
navStyleEl.textContent = `
#mapCardDir{margin-top:8px;margin-right:6px;border:0;border-radius:18px;background:#1a73e8;color:#fff;padding:7px 14px;font:700 12px "DM Sans",system-ui,sans-serif;cursor:pointer}
#mapCardGo{background:#fff;color:#1a73e8;border:1px solid #dadce0}
#mapDir{left:12px;bottom:78px;width:min(360px,calc(100% - 84px));padding:12px 14px 14px;border-radius:14px;display:none;z-index:3}
#mapDir h4{margin:0 26px 8px 0;font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#mapDirX{position:absolute;right:8px;top:6px;border:0;background:transparent;font-size:20px;color:#5f6368;cursor:pointer}
#mapDirTabs{display:flex;gap:6px}
#mapDirTabs button{flex:1;display:flex;flex-direction:column;align-items:center;gap:1px;border:1px solid #dadce0;background:#fff;border-radius:12px;padding:6px 2px;font:inherit;color:#3c4043;cursor:pointer}
#mapDirTabs button span{font-size:18px;line-height:1.1}#mapDirTabs button b{font-size:13px}#mapDirTabs button small{font-size:10.5px;color:#70757a}
#mapDirTabs button.on{background:#e8f0fe;border-color:#1a73e8;color:#1a73e8}#mapDirTabs button.on small{color:#1a73e8}
#mapDirInfo{margin:10px 0 0;color:#3c4043;font-size:12.5px;line-height:1.45}#mapDirInfo b{color:#188038}
#mapDirStart{margin-top:10px;width:100%;border:0;border-radius:20px;background:#1a73e8;color:#fff;padding:10px 14px;font:700 14px "DM Sans",system-ui,sans-serif;cursor:pointer}
#mapMiniExpand{display:none;position:absolute;right:6px;top:6px;width:34px;height:34px;border-radius:50%;border:0;background:#fff;box-shadow:0 2px 8px rgba(60,64,67,.45);font-size:17px;line-height:1;color:#1a73e8;cursor:pointer;z-index:5;pointer-events:auto}
#cityMapPanel.navigating #mapSearchBox,#cityMapPanel.navigating #mapResults{display:none!important}
#cityMapPanel.mini{left:auto;right:10px;top:78px;bottom:auto;width:220px;height:220px;transform:none;border-radius:16px;border:3px solid #fff;box-shadow:0 6px 22px rgba(0,0,0,.5);pointer-events:none}
#cityMapPanel.mini #mapSearchBox,#cityMapPanel.mini #mapResults,#cityMapPanel.mini #cityMapClose,#cityMapPanel.mini #mapCompass,#cityMapPanel.mini #mapCtl,#cityMapPanel.mini #mapLocate,#cityMapPanel.mini #mapCard,#cityMapPanel.mini #mapDir,#cityMapPanel.mini #mapFoot{display:none!important}
#cityMapPanel.mini #mapMiniExpand{display:block}
#mapMiniTurn{display:none;position:absolute;right:6px;bottom:6px;width:40px;height:40px;border-radius:50%;border:0;background:#fff;box-shadow:0 2px 8px rgba(60,64,67,.45);color:#1a73e8;cursor:pointer;z-index:5;pointer-events:auto;flex-direction:column;align-items:center;justify-content:center;gap:0;padding:0;font-family:\"DM Sans\",system-ui,sans-serif}
#mapMiniTurn span{font-size:16px;line-height:1}#mapMiniTurn small{font-size:9px;font-weight:800;line-height:1;letter-spacing:.3px}
#cityMapPanel.mini #mapMiniTurn{display:flex}
@media(max-width:700px){#cityMapPanel.mini{left:auto;right:8px;top:74px;bottom:auto;width:150px;height:150px}#mapDir{bottom:84px}}
#navBanner{position:fixed;left:50%;top:10px;transform:translateX(-50%);width:min(560px,calc(100vw - 16px));box-sizing:border-box;min-height:56px;display:none;align-items:center;gap:10px;padding:8px 10px 8px 10px;border-radius:16px;background:#0b6b46;color:#fff;box-shadow:0 6px 22px rgba(0,0,0,.45);z-index:12001;font:13px/1.3 "DM Sans",system-ui,sans-serif}
#navBanner.on{display:flex}
#navIcon{flex:none;width:40px;text-align:center;font-size:30px;line-height:1}
#navTxt{flex:1;min-width:0}
#navMain{display:block;font-size:16px;font-weight:700;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#navSub{display:block;font-size:12px;opacity:.92;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#navExit{flex:none;border:0;border-radius:18px;background:#fff;color:#0b6b46;font:700 12px "DM Sans",system-ui,sans-serif;padding:8px 14px;cursor:pointer}`;
document.head.appendChild(navStyleEl);
cityMapPanel.insertAdjacentHTML('beforeend', `<div class="mapChip" id="mapDir"><button id="mapDirX" type="button" aria-label="Close directions">×</button><h4 id="mapDirTitle"></h4>
<div id="mapDirTabs"><button type="button" data-mode="walk"></button><button type="button" data-mode="bus"></button><button type="button" data-mode="car"></button></div>
<p id="mapDirInfo"></p><button id="mapDirStart" type="button">▶ Start</button></div>
<button id="mapMiniExpand" type="button" aria-label="Expand map" title="Expand map">⤢</button>
<button id="mapMiniTurn" type="button" aria-label="Turn map" title="Turn map: Auto, North, East, South, West"><span>⟳</span><small>AUTO</small></button>`);
const mapDirEl = mapEl('mapDir');
const navBannerEl = document.createElement('div');
navBannerEl.id = 'navBanner';
navBannerEl.innerHTML = '<div id="navIcon">⬆</div><div id="navTxt"><b id="navMain"></b><span id="navSub"></span></div><button id="navExit" type="button">End</button>';
document.body.appendChild(navBannerEl);
const navQ = id => navBannerEl.querySelector('#' + id);
const mapCardDirBtn = document.createElement('button');
mapCardDirBtn.id = 'mapCardDir'; mapCardDirBtn.type = 'button'; mapCardDirBtn.textContent = 'Directions';
mapCardEl.insertBefore(mapCardDirBtn, mapEl('mapCardGo'));

// ---- planning (directions sheet) -------------------------------------------------
function navRefreshSheet() {
  const p = nav.plan; if (!p) return;
  mapEl('mapDirTitle').textContent = 'To ' + p.dest.name;
  mapEl('mapDirTabs').querySelectorAll('button').forEach(b => {
    const m = b.dataset.mode;
    b.classList.toggle('on', m === p.mode);
    const secs = m === 'bus' ? (p.transit ? p.transit.tEnd - p.transit.t0 : null) : p.route.len / NAV_SPEEDS[m];
    b.innerHTML = `<span>${NAV_MODE_INFO[m][0]}</span><b>${secs == null ? '–' : navFmtDur(secs)}</b><small>${NAV_MODE_INFO[m][1]}</small>`;
  });
  if (p.mode === 'bus') { mapEl('mapDirInfo').innerHTML = p.transit ? transitSheetHtml(p.transit) : `No bus trip reaches this place from here right now. <b>Walking: ${navFmtDur(p.route.len / NAV_SPEEDS.walk)}</b>`; return; }
  const sec = p.route.len / NAV_SPEEDS[p.mode];
  mapEl('mapDirInfo').innerHTML = `<b>Arrive ${navClock(sec)}</b> · ${navFmtDist(p.route.len)}` + (p.route.via ? ` · via ${p.route.via}` : '');
}
function navPlanTo(dest) {
  const route = navMakePath([player.position.x, player.position.z], dest);
  if (!route) { mapCardEl.style.display = 'none'; mapDirEl.style.display = 'none'; alert('No passable road route is available to this destination. Choose a destination beside an open road.'); return; }
  nav.plan = { dest, route, mode: nav.lastMode, transit: navTransitPlan(player.position.x, player.position.z, dest) };
  mapCardEl.style.display = 'none';
  navRefreshSheet(); mapDirEl.style.display = 'block';
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;           // fit the whole route in view
  for (const p of route.pts) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); z0 = Math.min(z0, p[1]); z1 = Math.max(z1, p[1]); }
  const sc = Math.min(Math.max(100, mapW - 140) / Math.max(60, x1 - x0), Math.max(100, mapH - 240) / Math.max(60, z1 - z0), 1.3);
  mapFlyTo((x0 + x1) / 2, (z0 + z1) / 2 + 40 / Math.max(sc, 0.04), mapClampScale(sc));
}
function navCancelPlan() {
  if (!nav.plan) return;
  nav.plan = null; mapDirEl.style.display = 'none'; mapDirty = true;
}

// ---- driving the navigation ---------------------------------------------------------
function setMapMini(on) {
  nav.mini = on; cityMapPanel.classList.toggle('mini', on); mapRotSnap = true;
  mapResultsEl.style.display = 'none';
  mapSetFollow(true);
  mapView.scale = on ? NAV_MINI_SCALE[nav.mode] : MAP_DEFAULT_SCALE;
  mapResize(); mapDirty = true; drawCityMap();
}
function navStart() {
  const p = nav.plan; if (!p) return;
  nav.active = true; nav.mode = nav.lastMode = p.mode; nav.dest = p.dest; nav.tr = null;
  if (p.mode === 'bus' && p.transit) {                                           // bus trip: legs on the real timetable (see the TRANSIT block below)
    nav.route = null; nav.tr = { plan: navTransitPlan(player.position.x, player.position.z, p.dest) || p.transit, cur: 0, cool: 0, riding: !!ride };
  } else {
    if (p.mode === 'bus') { nav.mode = 'walk'; toast('No bus trip found: walking directions instead.'); }
    nav.route = navMakePath([player.position.x, player.position.z], p.dest);
    if (!nav.route) { alert('The route is no longer available. Please choose another destination.'); nav.active = false; return; }
  }
  nav.plan = null; nav.arrived = false; nav.offT = 0; nav.uiT = 1; nav.line = null;
  mapDirEl.style.display = 'none'; mapCardEl.style.display = 'none'; mapSelDest = null;
  mapTrail.length = 0; navMapTurn = 0; navMapTurnRefresh();
  cityMapPanel.classList.add('navigating'); navBannerEl.classList.add('on');
  updateNav(0);
  setMapMini(true);
}
function navEnd() {
  navMapTurn = 0; navMapTurnRefresh();
  trHideOffer(); nav.active = false; nav.route = nav.line = nav.dest = nav.tr = null; nav.arrived = false;
  navBannerEl.classList.remove('on'); cityMapPanel.classList.remove('navigating');
  if (nav.mini) { nav.mini = false; cityMapPanel.classList.remove('mini'); setCityMapOpen(false); }
  mapDirty = true;
}
function updateNav(dt) {
  if (!nav.active) return;
  if (nav.arrived) { if ((nav.arriveT -= dt) <= 0) navEnd(); return; }
  if (nav.tr) { updateTransitNav(dt); return; }
  const P = nav.route, dest = nav.dest, px = player.position.x, pz = player.position.z;
  let bd = Infinity, bi = 0, bt = 0, qx = px, qz = pz;                               // closest point of the route to the player
  for (let k = 0; k < P.pts.length - 1; k++) {
    const ax = P.pts[k][0], az = P.pts[k][1], dx = P.pts[k + 1][0] - ax, dz = P.pts[k + 1][1] - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)), cx = ax + dx * t, cz = az + dz * t, d = (px - cx) ** 2 + (pz - cz) ** 2;
    if (d < bd) { bd = d; bi = k; bt = t; qx = cx; qz = cz; }
  }
  const off = Math.sqrt(bd), along = P.cum[bi] + bt * (P.cum[bi + 1] - P.cum[bi]);
  nav.remain = Math.max(0, P.len - along) + (off > 8 ? off : 0);
  const line = [[px, pz]];                                                           // blue line: player -> route -> destination
  if (off > 8) line.push([qx, qz]);
  for (let k = bi + 1; k < P.pts.length; k++) line.push(P.pts[k]);
  nav.line = line;

  if (Math.hypot(px - dest.x, pz - dest.z) < NAV_ARRIVE_R) {                         // arrived
    nav.arrived = true; nav.arriveT = 4; nav.remain = 0;
    navQ('navIcon').textContent = '🏁'; navQ('navMain').textContent = 'You have arrived'; navQ('navSub').textContent = dest.name;
    return;
  }
  if (off > NAV_OFF_ROUTE) { if ((nav.offT += dt) > 1.5) { const reroute = navMakePath([px, pz], dest); if (reroute) nav.route = reroute; nav.offT = 0; } } else nav.offT = 0;   // wandered off: re-route

  if ((nav.uiT += dt) >= 0.2) {
    nav.uiT = 0;
    const st = P.steps.find(s => s.v > bi) || P.steps[P.steps.length - 1];
    const toStep = Math.max(0, P.cum[st.v] - along) + (off > 8 ? off : 0), sec = nav.remain / NAV_SPEEDS[nav.mode];
    navQ('navIcon').textContent = st.icon; navQ('navMain').textContent = st.text;
    navQ('navSub').textContent = `in ${navFmtDist(toStep)} · ${navFmtDur(sec)} · ${navFmtDist(nav.remain)} · Arrive ${navClock(sec)}`;
  }
}

// ---- drawing: blue route line (dotted when walking), bus stops, destination pin ------------
function drawNavRoute(ctx, X, Y, S) {
  if (drawTransitRoute(ctx, X, Y, S)) return;
  const mode = nav.active ? nav.mode : nav.plan ? nav.plan.mode : null;
  const route = nav.active ? nav.route : nav.plan ? nav.plan.route : null;
  const line = nav.active ? nav.line : route ? route.pts : null;
  const ex = mapRot ? (Math.hypot(mapW, mapH) - mapW) / 2 : 0, ey = mapRot ? (Math.hypot(mapW, mapH) - mapH) / 2 : 0;
  if (line && line.length > 1) {
    const w = Math.max(5, Math.min(10, 12 * S + 2));
    ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); line.forEach((p, i) => { if (i) ctx.lineTo(X(p[0]), Y(p[1])); else ctx.moveTo(X(p[0]), Y(p[1])); });
    if (mode === 'walk') ctx.setLineDash([0.01, w * 1.7]);
    ctx.strokeStyle = '#fff'; ctx.lineWidth = w + 4; ctx.stroke();
    ctx.strokeStyle = '#1a73e8'; ctx.lineWidth = w; ctx.stroke();
    ctx.restore();
    if (mode === 'bus' && route && S >= 0.2) {
      ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '11px system-ui, sans-serif';
      for (const st of route.stops) {
        const sx = X(st[0]), sy = Y(st[1]); if (sx < -20 - ex || sx > mapW + 20 + ex || sy < -20 - ey || sy > mapH + 20 + ey) continue;
        ctx.fillStyle = '#fff'; ctx.strokeStyle = '#1a73e8'; ctx.lineWidth = 2; ctx.beginPath(); ctx.arc(sx, sy, 9, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        mapUpright(ctx, sx, sy, () => { ctx.fillStyle = '#1a73e8'; ctx.fillText('🚌', 0, 0.5); });
      }
    }
  }
  const d = nav.active ? nav.dest : nav.plan ? nav.plan.dest : mapSelDest;
  if (d) {
    const px = X(d.x), py = Y(d.z);
    if (px > -30 - ex && px < mapW + 30 + ex && py > -40 - ey && py < mapH + 30 + ey) {
      mapUpright(ctx, px, py, () => {   // the pin always stands upright, tip on the destination
        ctx.fillStyle = '#ea4335'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
        ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(-4, -8, -12, -14, -12, -22); ctx.arc(0, -22, 12, Math.PI, 0); ctx.bezierCurveTo(12, -14, 4, -8, 0, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
        ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -22, 4.5, 0, Math.PI * 2); ctx.fill();
      });
    }
  }
}

// =====================================================================================================================
// TRANSIT: door-to-door bus trips on the REAL timetable (transit.js does the maths, buses.js knows where every bus is).
//   walk -> stop -> BUS a -> stop (change) -> BUS b -> stop -> walk.  Every bus colour/number/time comes from the shared Lagos clock.
//   Miss a bus, wander off, or board the wrong one and the plan is rebuilt from where you are, at the current time.
// =====================================================================================================================
let transitNet = null;
const transitWalkCache = new Map();
function transitWalk(ax, az, bx, bz) {                       // exact road walk (cached for this plan): { len, pts }
  const key = [ax, az, bx, bz].map(v => Math.round(v)).join(',');
  let r = transitWalkCache.get(key);
  if (!r) {
    const nr = navMakePath([ax, az], { x: bx, z: bz, name: 'the stop' });
    r = nr ? { len: nr.len, pts: nr.pts } : { len: Math.abs(ax - bx) + Math.abs(az - bz), pts: [[ax, az], [bx, bz]] };
    transitWalkCache.set(key, r);
  }
  return r;
}
function navTransitPlan(fx, fz, dest, onboard) {
  if (!busSystem.ready ) return null;   // old and new city lines together
  const lines = busSystem.transitLines();
  if (!transitNet || transitNet.lines !== lines) transitNet = TR.makeNetwork(lines);
  const t0 = LT.nowSec();
  if (transitWalkCache.size > 400) transitWalkCache.clear();
  const raw = TR.plan(transitNet, { from: { x: fx, z: fz }, to: { x: dest.x, z: dest.z }, ref: dest.ref || { x: dest.x, z: dest.z }, t0, onboard });   // always ends at the shelter closest to the destination (a building: to its entrance door)
  if (!raw) return null;
  const plan = TR.retime(transitNet, raw, l => transitWalk(l.ax, l.az, l.bx, l.bz).len);   // real road lengths; a bus that can no longer be caught moves to the next one
  for (const l of plan.legs) {
    if (l.kind === 'walk') l.pts = transitWalk(l.ax, l.az, l.bx, l.bz).pts;
    else { const line = transitNet.lines[l.li]; l.pts = busSystem.routePath(line.id, l.i, l.j); }
  }
  plan.lines = lines;
  return plan;
}
const trLine = (plan, l) => plan.lines[l.li];
const trStopName = (plan, l, k) => brtStopName(plan.lines[l.li].stops[k].ref);
const trLate = s => s >= 5 ? ` · ${Math.round(s)} s late` : s <= -5 ? ` · ${Math.round(-s)} s early` : '';
const trLive = (id, m, j) => busSystem.eta(id, m, j);
function trRefresh(plan, cur, riding, walkLeft) {
  return TR.liveRetime(transitNet, plan, { cur, now: LT.nowSec(), riding, walkLeft, live: trLive });
}
// small button, shown for 6 s after a missed connection
let trOfferEl = null, trOfferTimer = 0;
function trHideOffer() { clearTimeout(trOfferTimer); if (trOfferEl) trOfferEl.style.display = 'none'; }
function trOffer(T, alt, save) {
  if (!trOfferEl) { trOfferEl = document.createElement('button'); trOfferEl.style.cssText = 'position:fixed;left:50%;top:calc(110px + env(safe-area-inset-top,0px));transform:translateX(-50%);z-index:9999;padding:8px 14px;border:1px solid #fff;border-radius:18px;background:#0b66d9;color:#fff;font:600 13px system-ui,sans-serif;white-space:nowrap'; document.body.appendChild(trOfferEl); }
  trHideOffer();
  trOfferEl.textContent = `Faster route: arrive ${LT.fmt12(alt.tEnd * 1000)} (save ${navFmtDur(save)}) · Switch`;
  trOfferEl.onclick = () => { trHideOffer(); if (!nav.active || nav.tr !== T) return; T.plan = alt; T.cur = 0; T.riding = !!ride; nav.uiT = 1; T.liveAt = 0; mapDirty = true; };
  trOfferEl.style.display = 'block'; trOfferTimer = setTimeout(trHideOffer, 6000);
}
function trLiveUpdate(T, leg, px, pz) {
  const res = trRefresh(T.plan, T.cur, !!ride, leg.kind === 'walk' ? Math.abs(px - leg.bx) + Math.abs(pz - leg.bz) : 0);
  T.plan = res.plan;
  if (!res.missed) return;
  let onboard;
  if (ride) { const ns = busSystem.nextStop(ride.routeId, ride.m), li = T.plan.lines.findIndex(x => x.id === ride.routeId); if (ns && li >= 0) { const n = T.plan.lines[li].stops.length; onboard = { li, i: (ns.nextIndex - 1 + n) % n, m: ride.m }; } }
  const alt = navTransitPlan(px, pz, nav.dest, onboard);
  if (alt && alt.tEnd < res.plan.tEnd - 30) trOffer(T, alt, res.plan.tEnd - alt.tEnd);
}
setInterval(() => {   // the route preview follows delays too
  const p = nav.plan;
  if (nav.active || !p || p.mode !== 'bus' || !p.transit || !transitNet) return;
  p.transit = trRefresh(p.transit, 0, !!ride, p.transit.legs[0].len).plan;
  mapEl('mapDirInfo').innerHTML = transitSheetHtml(p.transit);
}, 3000);
const trChip = (line, t) => `<span style="display:inline-block;min-width:26px;text-align:center;padding:1px 6px;border-radius:7px;background:${busHex(line.color)};color:#fff;font-weight:800;border:1px solid #fff;box-shadow:0 0 0 1px rgba(0,0,0,.25);text-shadow:0 1px 1px rgba(0,0,0,.5)">${line.id}</span>`;
function transitSheetHtml(p) {
  const rows = [];
  for (const l of p.legs) {
    if (l.kind === 'walk') { rows.push(`🚶 Walk ${navFmtDist(l.len)} · ${navFmtDur(l.len / TR.WALK_SPEED)}`); continue; }
    const line = trLine(p, l), later = [1, 2].map(k => LT.fmt12((l.t0 + k * line.T / line.fleet) * 1000)).join(', ');
    rows.push(`${trChip(line)} <b>BUS ${line.id}</b> from ${l.onboard ? 'your bus' : trStopName(p, l, l.i)} · arrives <b>${LT.fmt12(l.t0 * 1000, true)}</b> (${LT.fmtIn(Math.max(0, l.t0 - LT.nowSec()))})${trLate(l.late)} ${l.onboard ? '' : `<small>(next: ${later})</small>`}<br>&nbsp;&nbsp;&nbsp;→ get off at <b>${trStopName(p, l, l.j)}</b> ${LT.fmt12(l.t1 * 1000)} · ${l.nStops} stop${l.nStops === 1 ? '' : 's'}`);
  }
  const sum = TR.summary(p);
  return `<b>Arrive ${LT.fmt12(p.tEnd * 1000)}</b> · ${navFmtDur(sum.duration)} · ${sum.transfers ? sum.transfers + ' change' + (sum.transfers > 1 ? 's' : '') : 'no change'}` +
    (p.walkFaster ? `<br><small>Walking would be quicker (${navFmtDur(p.walkOnlySec)}).</small>` : '') + '<div style="margin-top:6px;line-height:1.7">' + rows.join('<br>') + '</div>';
}
// ---- following the trip
function transitCurrentLeg(T) { return T.plan.legs[Math.min(T.cur, T.plan.legs.length - 1)]; }
function navTransitReplan(why, onboard) {
  const T = nav.tr; if (!T) return;
  const np = navTransitPlan(player.position.x, player.position.z, nav.dest, onboard);
  T.cool = 4;
  if (!np) { toast('No bus connection found from here. Switching to walking directions.'); nav.mode = 'walk'; nav.tr = null; nav.route = navMakePath([player.position.x, player.position.z], nav.dest); if (!nav.route) navEnd(); return; }
  T.plan = np; T.cur = 0; T.riding = !!onboard; nav.uiT = 1;
  toast(why + ' · new plan: ' + TR.summary(np).buses + ' bus' + (TR.summary(np).buses === 1 ? '' : 'es') + ', arrive ' + LT.fmt12(np.tEnd * 1000));
  mapDirty = true;
}
function navOnBoard(b) {            // called by boardBus()
  const T = nav.active && nav.tr; if (!T) return;
  const legs = T.plan.legs;
  for (let k = T.cur; k < legs.length; k++) {
    const l = legs[k];
    if (l.kind === 'bus' && !l.onboard && trLine(T.plan, l).id === b.routeId && l.m === b.m) { T.cur = k; T.riding = true; nav.uiT = 1; return; }   // the planned bus
  }
  const ns = busSystem.nextStop(b.routeId, b.m), lines = busSystem.transitLines(), li = lines.findIndex(x => x.id === b.routeId);
  navTransitReplan('That bus is not on your plan', ns && li >= 0 ? { li, i: Math.max(0, ns.atIndex), m: b.m } : undefined);
}
function navOnAlight(was) {         // called by alightBus()
  const T = nav.active && nav.tr; if (!T) return;
  T.riding = false;
  const l = T.plan.legs[T.cur], ns = busSystem.nextStop(was.routeId, was.m);
  if (l && l.kind === 'bus' && trLine(T.plan, l).id === was.routeId && ns && ns.atIndex === l.j) { T.cur++; nav.uiT = 1; return; }   // got off at the planned stop
  navTransitReplan('You got off at a different stop');
}
function updateTransitNav(dt) {
  const T = nav.tr;
  if (!(LT.nowSec() - T.liveAt < 3)) {   // every 3 s: new bus times for the whole trip
    T.liveAt = LT.nowSec();
    trLiveUpdate(T, T.plan.legs[Math.min(T.cur, T.plan.legs.length - 1)], player.position.x, player.position.z);
  }
  const P = T.plan, legs = P.legs, now = LT.nowSec(), px = player.position.x, pz = player.position.z, dest = nav.dest;
  T.cool = Math.max(0, T.cool - dt);
  const doneArrive = () => { nav.arrived = true; nav.arriveT = 4; navQ('navIcon').textContent = '🏁'; navQ('navMain').textContent = 'You have arrived'; navQ('navSub').textContent = dest.name; nav.line = null; };
  if (!ride && Math.hypot(px - dest.x, pz - dest.z) < NAV_ARRIVE_R) { doneArrive(); return; }
  let leg = legs[Math.min(T.cur, legs.length - 1)];
  // on foot: finish a walk leg when its end is reached
  if (!ride && leg.kind === 'walk' && Math.hypot(px - leg.bx, pz - leg.bz) < NAV_ARRIVE_R) { if (T.cur < legs.length - 1) { T.cur++; leg = legs[T.cur]; } }
  // the next bus we still need to catch, and whether it has gone
  if (!ride) {
    const nb = legs.findIndex((l, k) => k >= T.cur && l.kind === 'bus' && !l.onboard);
    if (leg.kind === 'walk' && T.cool <= 0) {                                       // wandered away from the walking line
      let bd = Infinity; const pts = leg.pts;
      for (let k = 0; k < pts.length - 1; k++) { const ax = pts[k][0], az = pts[k][1], dx = pts[k + 1][0] - ax, dz = pts[k + 1][1] - az, l2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)); bd = Math.min(bd, Math.hypot(px - ax - dx * t, pz - az - dz * t)); }
      if (bd > NAV_OFF_ROUTE) { navTransitReplan('You left the route'); return; }
    }
  }
  if ((nav.uiT += dt) < 0.2) return;
  nav.uiT = 0;
  const line = leg.kind === 'bus' ? trLine(P, leg) : null, nextBus = legs.slice(T.cur + (leg.kind === 'bus' ? 1 : 0)).find(l => l.kind === 'bus');
  const rest = nextBus ? ` · then BUS ${trLine(P, nextBus).id} ${LT.fmt12(nextBus.t0 * 1000)}${trLate(nextBus.late)}` : '';
  let icon, main, sub;
  const arrive = 'Arrive ' + LT.fmt12(P.tEnd * 1000);
  if (leg.kind === 'walk') {
    const toBus = legs.slice(T.cur).find(l => l.kind === 'bus'), d = Math.hypot(px - leg.bx, pz - leg.bz);
    icon = '🚶'; main = toBus ? `Walk to ${trStopName(P, toBus, toBus.i)} for BUS ${trLine(P, toBus).id}` : 'Walk to ' + dest.name;
    sub = (toBus ? `BUS ${trLine(P, toBus).id} arrives ${LT.fmt12(toBus.t0 * 1000, true)} (${LT.fmtIn(toBus.t0 - now)})${trLate(toBus.late)} · ` : '') + `${navFmtDist(d)} · ${arrive}`;
  } else if (!ride) {
    const g = busSystem.boardable(px, pz), wait = leg.t0 - now;
    icon = '🚏'; main = g && g.routeId === line.id ? `Board BUS ${line.id} now` : `Wait for BUS ${line.id} at ${trStopName(P, leg, leg.i)}`;
    sub = `arrives ${LT.fmt12(leg.t0 * 1000, true)} (${LT.fmtIn(wait)})${trLate(leg.late)} · get off at ${trStopName(P, leg, leg.j)} ${LT.fmt12(leg.t1 * 1000)} · ${arrive}`;
  } else {
    const ns = busSystem.nextStop(ride.routeId, ride.m), here = ns && ns.atIndex === leg.j, left = Math.max(0, leg.t1 - now);
    icon = '🚌'; main = here ? `Get off now at ${trStopName(P, leg, leg.j)}` : `Stay on BUS ${line.id} · get off at ${trStopName(P, leg, leg.j)}`;
    sub = `${left > 3 ? LT.fmtIn(left) + ' (' + LT.fmt12(leg.t1 * 1000) + ')' : 'now'}${trLate(leg.late)}${rest} · ${arrive}`;
  }
  navQ('navIcon').textContent = icon; navQ('navMain').textContent = main; navQ('navSub').textContent = sub;
  nav.line = null; mapDirty = true;
}
// the part of a walking line that is still ahead: from the closest point on the line to the player, on to the end (the walked part disappears)
function navTrimFromPlayer(pts, px, pz) {
  let bd = Infinity, bi = 0, qx = px, qz = pz;
  for (let k = 0; k < pts.length - 1; k++) {
    const ax = pts[k][0], az = pts[k][1], dx = pts[k + 1][0] - ax, dz = pts[k + 1][1] - az, l2 = dx * dx + dz * dz || 1;
    const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l2)), cx = ax + dx * t, cz = az + dz * t, d = (px - cx) ** 2 + (pz - cz) ** 2;
    if (d < bd) { bd = d; bi = k; qx = cx; qz = cz; }
  }
  const out = [[px, pz]];
  if (bd > 64) out.push([qx, qz]);                                  // more than 8 units off the line: join it at the closest point
  for (let k = bi + 1; k < pts.length; k++) out.push(pts[k]);
  return out;
}
// ---- drawing the trip: each bus in its own colour, walking dotted, number chips and times at the boarding stops
function drawTransitRoute(ctx, X, Y, S) {
  const T = nav.active ? nav.tr : null, planned = !nav.active && nav.plan && nav.plan.mode === 'bus' ? nav.plan.transit : null;
  const P = T ? T.plan : planned; if (!P) return false;
  const first = T ? Math.min(T.cur, P.legs.length - 1) : 0, w = Math.max(5, Math.min(10, 12 * S + 2));
  const ex = mapRot ? (Math.hypot(mapW, mapH) - mapW) / 2 : 0, ey = mapRot ? (Math.hypot(mapW, mapH) - mapH) / 2 : 0;
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  for (let k = first; k < P.legs.length; k++) {
    const l = P.legs[k]; let pts = l.pts; if (!pts || pts.length < 2) continue;
    if (T && k === first && l.kind === 'walk') pts = navTrimFromPlayer(pts, player.position.x, player.position.z);   // only what is still ahead of the player
    ctx.beginPath(); pts.forEach((p, i) => { if (i) ctx.lineTo(X(p[0]), Y(p[1])); else ctx.moveTo(X(p[0]), Y(p[1])); });
    if (l.kind === 'walk') { ctx.setLineDash([0.01, w * 1.7]); ctx.strokeStyle = '#fff'; ctx.lineWidth = w + 4; ctx.stroke(); ctx.strokeStyle = '#3c4043'; ctx.lineWidth = w; ctx.stroke(); ctx.setLineDash([]); }
    else { ctx.strokeStyle = '#fff'; ctx.lineWidth = w + 5; ctx.stroke(); ctx.strokeStyle = busHex(trLine(P, l).color); ctx.lineWidth = w; ctx.stroke(); }
  }
  ctx.restore();
  const vis = (x, y) => x > -40 - ex && x < mapW + 40 + ex && y > -40 - ey && y < mapH + 40 + ey;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.font = '700 11px system-ui, sans-serif';
  for (let k = first; k < P.legs.length; k++) {
    const l = P.legs[k]; if (l.kind !== 'bus' || !l.pts || !l.pts.length) continue;
    const line = trLine(P, l), col = busHex(line.color), a = l.pts[0], b = l.pts[l.pts.length - 1], mid = l.pts[l.pts.length >> 1];
    const ax = X(a[0]), ay = Y(a[1]), bx = X(b[0]), by = Y(b[1]), mx = X(mid[0]), my = Y(mid[1]);
    if (vis(bx, by)) mapUpright(ctx, bx, by, () => { ctx.fillStyle = '#fff'; ctx.strokeStyle = col; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke(); });   // get off here
    if (vis(mx, my) && S >= 0.06) mapUpright(ctx, mx, my, () => { ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-14, -9, 28, 18, 6); ctx.fill(); ctx.stroke(); ctx.fillStyle = '#fff'; ctx.fillText(String(line.id), 0, 1); });
    if (vis(ax, ay) && !l.onboard) mapUpright(ctx, ax, ay, () => {   // board here: number + the real arrival time
      const txt = LT.fmt12(l.t0 * 1000), tw = ctx.measureText(txt).width + 10;
      ctx.fillStyle = col; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2; ctx.beginPath(); ctx.roundRect(-16, -34, 32, 18, 6); ctx.fill(); ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.fillText(String(line.id), 0, -24.5);
      ctx.fillStyle = 'rgba(32,33,36,.92)'; ctx.beginPath(); ctx.roundRect(-tw / 2, -15, tw, 15, 5); ctx.fill(); ctx.fillStyle = '#fff'; ctx.font = '600 10px system-ui, sans-serif'; ctx.fillText(txt, 0, -7.5); ctx.font = '700 11px system-ui, sans-serif';
    });
  }
  return drawTransitDest(ctx, X, Y, ex, ey);
}
function drawTransitDest(ctx, X, Y, ex, ey) {
  const d = nav.active ? nav.dest : nav.plan ? nav.plan.dest : null; if (!d) return true;
  const px = X(d.x), py = Y(d.z);
  if (px > -30 - ex && px < mapW + 30 + ex && py > -40 - ey && py < mapH + 30 + ey) mapUpright(ctx, px, py, () => {
    ctx.fillStyle = '#ea4335'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(0, 0); ctx.bezierCurveTo(-4, -8, -12, -14, -12, -22); ctx.arc(0, -22, 12, Math.PI, 0); ctx.bezierCurveTo(12, -14, 4, -8, 0, 0); ctx.closePath(); ctx.fill(); ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(0, -22, 4.5, 0, Math.PI * 2); ctx.fill();
  });
  return true;
}

mapCardDirBtn.addEventListener('click', () => { if (mapSelDest) navPlanTo(mapSelDest); });
mapEl('mapDirTabs').addEventListener('click', e => { const b = e.target.closest('button'); if (!b || !nav.plan) return; nav.plan.mode = b.dataset.mode; navRefreshSheet(); mapDirty = true; });
mapEl('mapDirX').addEventListener('click', navCancelPlan);
mapEl('mapDirStart').addEventListener('click', navStart);
mapEl('mapMiniExpand').addEventListener('click', () => setMapMini(false));
function navMapTurnRefresh() { const b = mapEl('mapMiniTurn'); if (b) b.querySelector('small').textContent = NAV_TURN_LABELS[navMapTurn]; }
mapEl('mapMiniTurn').addEventListener('click', e => {
  e.stopPropagation();
  navMapTurn = (navMapTurn + 1) % NAV_TURN_LABELS.length;     // AUTO -> N -> E -> S -> W -> AUTO
  navMapTurnRefresh(); mapDirty = true; toast(NAV_TURN_TOAST[navMapTurn]);
});
navQ('navExit').addEventListener('click', navEnd);


// ---- drawing ----------------------------------------------------------------
function drawCityMap() {
  const ctx = mapCtx, W = mapW, H = mapH, S = mapView.scale, cx = mapView.cx, cz = mapView.cz;
  ctx.setTransform(mapDpr, 0, 0, mapDpr, 0, 0);
  ctx.setLineDash([]); ctx.globalAlpha = 1; ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
  mapRot = nav.mini ? mapRotCur : 0;                  // only the navigation mini-map turns; the full map stays north-up
  const D = Math.hypot(W, H), eX = mapRot ? (D - W) / 2 : 0, eY = mapRot ? (D - H) / 2 : 0;   // extra area that turns into view
  ctx.save();
  if (mapRot) { ctx.translate(W / 2, H / 2); ctx.rotate(mapRot); ctx.translate(-W / 2, -H / 2); }
  const X = x => (x - cx) * S + W / 2, Y = z => (z - cz) * S + H / 2;
  const wx0 = cx - (W / 2 + eX) / S, wx1 = cx + (W / 2 + eX) / S, wz0 = cz - (H / 2 + eY) / S, wz1 = cz + (H / 2 + eY) / S;
  const vis = (x, z, hw, hd) => x + hw >= wx0 && x - hw <= wx1 && z + hd >= wz0 && z - hd <= wz1;
  const placed = [];                                   // label collision boxes
  const label = (text, x, y, w, h) => {
    if (x + w / 2 < -eX || x - w / 2 > W + eX || y + h / 2 < -eY || y - h / 2 > H + eY) return false;
    for (const b of placed) if (Math.abs(b[0] - x) < (b[2] + w) / 2 && Math.abs(b[1] - y) < (b[3] + h) / 2) return false;
    placed.push([x, y, w, h]); return true;
  };
  const halo = (text, x, y, color, size, weight = 600, letter = 0, up = true) => {
    if (up && mapRot) { mapUpright(ctx, x, y, () => halo(text, 0, 0, color, size, weight, letter, false)); return; }
    ctx.font = `${weight} ${size}px "DM Sans", system-ui, sans-serif`; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    if ('letterSpacing' in ctx) ctx.letterSpacing = letter + 'px';
    ctx.lineWidth = 3.5; ctx.strokeStyle = 'rgba(255,255,255,.92)'; ctx.lineJoin = 'round'; ctx.strokeText(text, x, y);
    ctx.fillStyle = color; ctx.fillText(text, x, y);
    if ('letterSpacing' in ctx) ctx.letterSpacing = '0px';
    ctx.lineJoin = 'miter';
  };

  // 1. ground, beach, lagoon
  ctx.fillStyle = '#dfe3e8'; ctx.fillRect(-eX, -eY, W + 2 * eX, H + 2 * eY);
  ctx.fillStyle = '#f2efe9'; ctx.fillRect(X(-CITY_HALF), Y(-CITY_HALF), CITY_HALF * 2 * S, CITY_HALF * 2 * S);
  ctx.fillStyle = '#f3e6c0'; ctx.fillRect(X(590 - 360), Y(805 - 17), 720 * S, 34 * S);
  ctx.fillStyle = '#aadaff'; ctx.fillRect(X(610 - 345), Y(930 - 115), 690 * S, 230 * S);
  { const ev = { X, Y, S, wx0, wx1, wz0, wz1, vis, label, halo }; EXP.drawMapGround(ctx, ev); EXP.drawMapRoads(ctx, ev); }   // the 7 new blocks: land, sea, rivers, roads, bridges, flyovers, trams, names

  // 2. parks / sports grounds / market / car park (ground fills)
  for (const f of cityMapFacilities) {
    if (!vis(f.x, f.z, f.w / 2, f.d / 2)) continue;
    const st = mapFacilityStyle[f.type] || mapFacilityStyle.sportscomplex, w = f.w * S, h = f.d * S;
    if (w < 1 && h < 1) continue;
    ctx.fillStyle = st[0]; ctx.fillRect(X(f.x) - w / 2, Y(f.z) - h / 2, w, h);
    const selF = mapSelected && mapSelected.f === f;
    if (S >= 0.2 || selF) { ctx.strokeStyle = selF ? '#ea4335' : st[1]; ctx.lineWidth = selF ? 3 : 1.5; ctx.strokeRect(X(f.x) - w / 2, Y(f.z) - h / 2, w, h); }
    if (S >= 0.6 && (f.type === 'football' || f.type === 'tennis' || f.type === 'basketball')) {   // pitch markings
      ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.lineWidth = Math.max(1, 0.5 * S);
      const iw = w * 0.9, ih = h * 0.88, x = X(f.x), y = Y(f.z);
      ctx.strokeRect(x - iw / 2, y - ih / 2, iw, ih);
      ctx.beginPath();
      if (f.type === 'football') { if (w >= h) { ctx.moveTo(x, y - ih / 2); ctx.lineTo(x, y + ih / 2); } else { ctx.moveTo(x - iw / 2, y); ctx.lineTo(x + iw / 2, y); } ctx.moveTo(x + Math.min(iw, ih) * 0.14, y); ctx.arc(x, y, Math.min(iw, ih) * 0.14, 0, Math.PI * 2); }
      else if (f.type === 'tennis') { ctx.moveTo(x - iw / 2, y); ctx.lineTo(x + iw / 2, y); }
      else { ctx.moveTo(x + Math.min(iw, ih) * 0.16, y); ctx.arc(x, y, Math.min(iw, ih) * 0.16, 0, Math.PI * 2); }
      ctx.stroke();
    }
  }

  // 3. green fields where roads were closed, then roads (only road that really exists): walkways, casings, fills, lane detail when zoomed in
  const kx0 = Math.max(-24, Math.ceil((wx0 - 40) / ROAD_SPACING)), kx1 = Math.min(24, Math.floor((wx1 + 40) / ROAD_SPACING));
  const kz0 = Math.max(-24, Math.ceil((wz0 - 40) / ROAD_SPACING)), kz1 = Math.min(24, Math.floor((wz1 + 40) / ROAD_SPACING));
  const isMajor = k => ((k % 3) + 3) % 3 === 0;
  const zLo = Math.max(wz0 - 60, -CITY_HALF), zHi = Math.min(wz1 + 60, CITY_HALF), xLo = Math.max(wx0 - 60, -CITY_HALF), xHi = Math.min(wx1 + 60, CITY_HALF);
  if (S >= 0.04) {
    const fields = fieldRectsIn(wx0 - 60, wx1 + 60, wz0 - 60, wz1 + 60);
    ctx.fillStyle = '#cde6bd';
    for (const r of fields) ctx.fillRect(X(r.x0), Y(r.z0), (r.x1 - r.x0) * S, (r.z1 - r.z0) * S);
    if (S >= 0.7) {
      ctx.fillStyle = '#a6cf92';
      for (const r of fields) for (const b of fieldItems(r).bushes) { if (!vis(b.x, b.z, 4, 4)) continue; ctx.beginPath(); ctx.arc(X(b.x), Y(b.z), Math.max(1.5, b.sx * S * 0.9), 0, 6.283); ctx.fill(); }
    }
  }
  const roadBand = (axis, k, wd, ext = 0) => {   // one road line as a band, broken wherever the road is closed; ext pads dead ends (the red cap)
    const g = k * ROAD_SPACING, w = Math.max(wd * S, 1.4);
    for (const [a, b, dl, dh] of roadRuns(axis, k, axis === 'x' ? zLo : xLo, axis === 'x' ? zHi : xHi)) {
      const a2 = a - (dl ? ext : 0), b2 = b + (dh ? ext : 0);
      if (axis === 'x') ctx.fillRect(X(g) - w / 2, Y(a2), w, (b2 - a2) * S); else ctx.fillRect(X(a2), Y(g) - w / 2, (b2 - a2) * S, w);
    }
  };
  if (S >= 0.3) {
    ctx.fillStyle = '#e8dccf';
    for (let k = kx0; k <= kx1; k++) roadBand('x', k, 2 * (aveHalfG(k * ROAD_SPACING) + WALK_W), WALK_W);
    for (let k = kz0; k <= kz1; k++) roadBand('z', k, 2 * (aveHalfG(k * ROAD_SPACING) + WALK_W), WALK_W);
  }
  const casing = S < 0.3 ? 1.2 / S : 2.2 / S;
  for (const major of [false, true]) {
    ctx.fillStyle = major ? '#e5c46f' : '#cfd3d8';
    for (let k = kx0; k <= kx1; k++) if (isMajor(k) === major) roadBand('x', k, 2 * aveHalfG(k * ROAD_SPACING) + casing);
    for (let k = kz0; k <= kz1; k++) if (isMajor(k) === major) roadBand('z', k, 2 * aveHalfG(k * ROAD_SPACING) + casing);
  }
  for (const major of [false, true]) {
    ctx.fillStyle = major ? '#fde293' : '#ffffff';
    for (let k = kx0; k <= kx1; k++) if (isMajor(k) === major) roadBand('x', k, 2 * aveHalfG(k * ROAD_SPACING));
    for (let k = kz0; k <= kz1; k++) if (isMajor(k) === major) roadBand('z', k, 2 * aveHalfG(k * ROAD_SPACING));
  }
  const detail = Math.max(0, Math.min(1, (S - 0.55) / 0.4));
  if (detail > 0.01) {                                  // real asphalt + paint fade in as you zoom
    ctx.globalAlpha = detail; ctx.fillStyle = '#50565a';
    for (let k = kx0; k <= kx1; k++) roadBand('x', k, 2 * aveHalfG(k * ROAD_SPACING));
    for (let k = kz0; k <= kz1; k++) roadBand('z', k, 2 * aveHalfG(k * ROAD_SPACING));
    ctx.lineCap = 'butt';
    const yellowW = Math.max(1, 1.06 * S), whiteW = Math.max(1, 0.15 * S);
    const marks = (axis, k, lo, hi, fn) => { for (const [s0, e0, dl, dh] of liveSpans(axis, k, lo, hi, false)) fn(dl ? s0 + 4 : s0 + WALK_W, dh ? e0 - 4 : e0 - WALK_W); };   // paint stops short of junctions / dead ends
    for (let k = kx0; k <= kx1; k++) {                  // roads along z (constant x = g)
      const g = k * ROAD_SPACING;
      marks('x', k, wz0 - 5, wz1 + 5, (m0, m1) => {
        ctx.setLineDash([]); ctx.strokeStyle = '#f1c84b'; ctx.lineWidth = yellowW;
        ctx.beginPath(); ctx.moveTo(X(g), Y(m0)); ctx.lineTo(X(g), Y(m1)); ctx.stroke();
        const q0 = Math.ceil((m0 + 2) / 14) * 14 - 2;
        ctx.strokeStyle = '#f4f2df'; ctx.lineWidth = whiteW; ctx.setLineDash([4 * S, 10 * S]);
        for (const sd of [-12, 12]) { ctx.beginPath(); ctx.moveTo(X(g + sd), Y(q0)); ctx.lineTo(X(g + sd), Y(m1)); ctx.stroke(); }
        ctx.setLineDash([]);
      });
    }
    for (let k = kz0; k <= kz1; k++) {                  // roads along x (constant z = g)
      const g = k * ROAD_SPACING;
      marks('z', k, wx0 - 5, wx1 + 5, (m0, m1) => {
        ctx.setLineDash([]); ctx.strokeStyle = '#f1c84b'; ctx.lineWidth = yellowW;
        ctx.beginPath(); ctx.moveTo(X(m0), Y(g)); ctx.lineTo(X(m1), Y(g)); ctx.stroke();
        const q0 = Math.ceil((m0 + 2) / 14) * 14 - 2;
        ctx.strokeStyle = '#f4f2df'; ctx.lineWidth = whiteW; ctx.setLineDash([4 * S, 10 * S]);
        for (const sd of [-12, 12]) { ctx.beginPath(); ctx.moveTo(X(q0), Y(g + sd)); ctx.lineTo(X(m1), Y(g + sd)); ctx.stroke(); }
        ctx.setLineDash([]);
      });
    }
    // junctions: zebra crossings and stop lines only on arms that exist; yellow box only on real crossroads
    const ZT = 0.9, ZW_ = WALK_W, ZN = Math.floor((2 * AVE_HALF - ZT) / (2 * ZT)) + 1, ZP = (2 * AVE_HALF - ZT) / (ZN - 1), SLT = 1.2, GAPM = 0.6;
    for (let a = kx0; a <= kx1; a++) for (let b = kz0; b <= kz1; b++) {
      const ix = a * ROAD_SPACING, iz = b * ROAD_SPACING, hw = AVE_HALF;
      const aN = armOpen('x', a, b, -1), aS = armOpen('x', a, b, 1), aW = armOpen('z', b, a, -1), aE = armOpen('z', b, a, 1);
      const nOpen = (aN ? 1 : 0) + (aS ? 1 : 0) + (aW ? 1 : 0) + (aE ? 1 : 0), tH = nOpen === 3 && (!aN || !aS), tV = nOpen === 3 && (!aW || !aE);
      const sN = aN && !tV, sS = aS && !tV, sW = aW && !tH, sE = aE && !tH;     // crossings only on the side road of a T
      if (tH || tV) {                                                           // centre + lane lines continue straight through the T
        const c0 = (tH ? ix : iz) - AVE_HALF - WALK_W, c1 = (tH ? ix : iz) + AVE_HALF + WALK_W, q0 = Math.ceil((c0 + 2) / 14) * 14 - 2;
        ctx.setLineDash([]); ctx.strokeStyle = '#f1c84b'; ctx.lineWidth = yellowW; ctx.beginPath();
        if (tH) { ctx.moveTo(X(c0), Y(iz)); ctx.lineTo(X(c1), Y(iz)); } else { ctx.moveTo(X(ix), Y(c0)); ctx.lineTo(X(ix), Y(c1)); }
        ctx.stroke(); ctx.strokeStyle = '#f4f2df'; ctx.lineWidth = whiteW; ctx.setLineDash([4 * S, 10 * S]);
        for (const sd of [-12, 12]) { ctx.beginPath(); if (tH) { ctx.moveTo(X(q0), Y(iz + sd)); ctx.lineTo(X(c1), Y(iz + sd)); } else { ctx.moveTo(X(ix + sd), Y(q0)); ctx.lineTo(X(ix + sd), Y(c1)); } ctx.stroke(); }
        ctx.setLineDash([]);
      }
      ctx.strokeStyle = '#f4f2df'; ctx.lineWidth = ZW_ * S; ctx.setLineDash([ZT * S, (ZP - ZT) * S]);
      for (const sg of [-1, 1]) {
        if (sg < 0 ? sN : sS) { ctx.beginPath(); ctx.moveTo(X(ix - hw), Y(iz + sg * (hw + ZW_ / 2))); ctx.lineTo(X(ix + hw), Y(iz + sg * (hw + ZW_ / 2))); ctx.stroke(); }   // arms along z
        if (sg < 0 ? sW : sE) { ctx.beginPath(); ctx.moveTo(X(ix + sg * (hw + ZW_ / 2)), Y(iz - hw)); ctx.lineTo(X(ix + sg * (hw + ZW_ / 2)), Y(iz + hw)); ctx.stroke(); }   // arms along x
      }
      ctx.setLineDash([]); ctx.fillStyle = '#f4f2df';
      const so = hw + ZW_ + GAPM + SLT / 2 + 0.2, sl = Math.max(SLT * S, 1.2);
      if (sN) ctx.fillRect(X(ix - hw), Y(iz - so) - sl / 2, (hw - GAPM) * S, sl);
      if (sS) ctx.fillRect(X(ix + GAPM), Y(iz + so) - sl / 2, (hw - GAPM) * S, sl);
      if (sW) ctx.fillRect(X(ix - so) - sl / 2, Y(iz + GAPM), sl, (hw - GAPM) * S);
      if (sE) ctx.fillRect(X(ix + so) - sl / 2, Y(iz - hw), sl, (hw - GAPM) * S);
      if (S >= 1.0 && aN && aS && aW && aE) {
        const e = hw - 0.8;
        ctx.strokeStyle = '#f1c84b'; ctx.lineWidth = Math.max(1, 0.3 * S);
        ctx.strokeRect(X(ix - e), Y(iz - e), 2 * e * S, 2 * e * S);
        ctx.beginPath(); ctx.moveTo(X(ix - e), Y(iz - e)); ctx.lineTo(X(ix + e), Y(iz + e)); ctx.moveTo(X(ix + e), Y(iz - e)); ctx.lineTo(X(ix - e), Y(iz + e)); ctx.stroke();
      }
    }
    ctx.globalAlpha = 1; ctx.setLineDash([]);
  }
  if (S >= 0.5) {                                       // dead-end caps: a small red bar across the end of the road
    ctx.fillStyle = '#c9362b';
    for (const d of deadEnds) {
      const ex = d.axis === 'x' ? d.g : d.q, ez = d.axis === 'x' ? d.q : d.g; if (!vis(ex, ez, 30, 30)) continue;
      if (d.axis === 'x') ctx.fillRect(X(d.g - AVE_HALF), Y(d.q) - 1.5, 2 * AVE_HALF * S, 3); else ctx.fillRect(X(d.q) - 1.5, Y(d.g - AVE_HALF), 3, 2 * AVE_HALF * S);
    }
  }

  // 4. bus stops (shelters) along the avenues
  const stopPts = [];
  if (S >= 0.45) {
    for (let k = kx0; k <= kx1; k++) { const g = k * ROAD_SPACING; for (const q of furnitureAlong(g, wz0 - 40, wz1 + 40, 'x').stops) for (const sd of [-1, 1]) stopPts.push([g + sd * (aveHalfG(g) + SHELTER_OFFSET), q, SHELTER_DEPTH, SHELTER_LEN]); }
    for (let k = kz0; k <= kz1; k++) { const g = k * ROAD_SPACING; for (const q of furnitureAlong(g, wx0 - 40, wx1 + 40, 'z').stops) for (const sd of [-1, 1]) stopPts.push([q, g + sd * (aveHalfG(g) + SHELTER_OFFSET), SHELTER_LEN, SHELTER_DEPTH]); }
  }

  // 5. buildings: real footprints, set-back tiers, entrance canopy
  const drawSpec = b => {
    const pw = (b.w + 4) * S, pd = (b.d + 4) * S, bx = X(b.x), by = Y(b.z);
    if (bx + pw / 2 < -eX || bx - pw / 2 > W + eX || by + pd / 2 < -eY || by - pd / 2 > H + eY) return;
    const col = mapPresetColors(b.preset), sel = mapSelected && mapSelected.b === b;
    if (pw < 1.5 && pd < 1.5) { ctx.fillStyle = col.tiers[0]; ctx.fillRect(bx - 1, by - 1, 2, 2); return; }
    if (S < 0.3) { ctx.fillStyle = col.tiers[0]; ctx.fillRect(bx - pw / 2, by - pd / 2, pw, pd); }
    else {
      ctx.fillStyle = '#e6e2d9'; ctx.fillRect(bx - pw / 2, by - pd / 2, pw, pd);                  // glazed podium
      ctx.strokeStyle = col.edge; ctx.lineWidth = 1; ctx.strokeRect(bx - pw / 2, by - pd / 2, pw, pd);
      b.tiers.forEach((t, i) => {
        const tw = t.w * S, td = t.d * S, tx = X(t.x) - tw / 2, ty = Y(t.z) - td / 2;
        ctx.fillStyle = col.tiers[Math.min(i, 3)]; ctx.fillRect(tx, ty, tw, td);
        ctx.strokeRect(tx, ty, tw, td);
      });
      if (S >= 0.7) {                                                                             // entrance canopy on the street face
        const d = b.door, hw = (b.w + 4) / 2, hd = (b.d + 4) / 2, f = d.face;
        let ex, ez, ew, ed;
        if (f === 0) { ex = b.x + d.off; ez = b.z + hd + 4; ew = 18; ed = 8; }
        else if (f === 1) { ex = b.x - d.off; ez = b.z - hd - 4; ew = 18; ed = 8; }
        else if (f === 2) { ex = b.x + hw + 4; ez = b.z - d.off; ew = 8; ed = 18; }
        else { ex = b.x - hw - 4; ez = b.z + d.off; ew = 8; ed = 18; }
        ctx.fillStyle = mapHexCss(d.canopy); ctx.globalAlpha = 0.85; ctx.fillRect(X(ex) - ew * S / 2, Y(ez) - ed * S / 2, ew * S, ed * S); ctx.globalAlpha = 1;
      }
    }
    if (sel) { ctx.strokeStyle = '#ea4335'; ctx.lineWidth = 3; ctx.strokeRect(bx - pw / 2 - 1, by - pd / 2 - 1, pw + 2, pd + 2); }
  };
  {
    const bi0 = Math.max(-BLOCK_N, Math.floor(wx0 / ROAD_SPACING)), bi1 = Math.min(BLOCK_N - 1, Math.floor(wx1 / ROAD_SPACING));
    const bj0 = Math.max(-BLOCK_N, Math.floor(wz0 / ROAD_SPACING)), bj1 = Math.min(BLOCK_N - 1, Math.floor(wz1 / ROAD_SPACING));
    for (let bi = bi0; bi <= bi1; bi++) for (let bj = bj0; bj <= bj1; bj++) { const r = infillAt(bi, bj); if (r) drawSpec(r); }
    for (const b of cityMapSpecs) if (vis(b.x, b.z, b.w / 2 + 2, b.d / 2 + 2)) drawSpec(b);
  }

  // 6. bus stop symbols on top of the buildings' ground
  for (const [x, z, sw, sd] of stopPts) {
    const px = X(x), py = Y(z);
    if (px < -20 - eX || px > W + 20 + eX || py < -20 - eY || py > H + 20 + eY) continue;
    if (S >= 1.2) {
      ctx.fillStyle = 'rgba(138,180,248,.75)'; ctx.fillRect(px - sw * S / 2, py - sd * S / 2, sw * S, sd * S);
      ctx.strokeStyle = '#4285f4'; ctx.lineWidth = 1.2; ctx.strokeRect(px - sw * S / 2, py - sd * S / 2, sw * S, sd * S);
    }
    const r = S >= 1.2 ? 8 : 5.5;
    ctx.fillStyle = '#1a73e8'; ctx.beginPath(); ctx.arc(px, py, r, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
    ctx.fillStyle = '#fff'; ctx.fillRect(px - r * 0.45, py - r * 0.5, r * 0.9, r * 0.7); ctx.fillStyle = '#1a73e8'; ctx.fillRect(px - r * 0.33, py - r * 0.38, r * 0.66, r * 0.26);
    ctx.fillStyle = '#fff'; ctx.fillRect(px - r * 0.35, py + r * 0.28, r * 0.2, r * 0.2); ctx.fillRect(px + r * 0.15, py + r * 0.28, r * 0.2, r * 0.2);
  }

  // Dealerships stay discoverable even at the full-city overview zoom.
  if (S < 0.15) {
    for (const f of cityMapFacilities) if (f.type === 'dealer' && vis(f.x, f.z, 8, 8)) {
      const px = X(f.x), py = Y(f.z);
      ctx.beginPath(); ctx.arc(px, py, 5, 0, Math.PI * 2); ctx.fillStyle = '#174c86'; ctx.fill();
      ctx.lineWidth = 1.5; ctx.strokeStyle = '#ffffff'; ctx.stroke();
      if (S >= 0.075) { ctx.font = '10px system-ui'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillStyle = '#174c86'; ctx.fillText('🚘', px, py - 10); }
    }
  }

  // 7. labels (priority order: districts, places, water, street names)
  const dAlpha = S < 0.35 ? 1 : Math.max(0, 1 - (S - 0.35) / 0.45);
  if (dAlpha > 0.02) {
    ctx.globalAlpha = dAlpha;
    for (const d of districtDefs) {
      const isBase = baseDistrictDefs.indexOf(d) >= 0;
      if (!isBase && (S < 0.16 || S > 0.35)) continue;   // the repeated tile districts only appear at mid zoom, so the overview stays clean
      if (d[1] < wx0 - 400 || d[1] > wx1 + 400 || d[2] < wz0 - 100 || d[2] > wz1 + 100) continue;
      const px = X(d[1]), py = Y(d[2]), size = isBase ? 12 : 10;
      ctx.font = `700 ${size}px "DM Sans", system-ui, sans-serif`;
      const w = ctx.measureText(d[0]).width + 8;
      if (label(d[0], px, py, w, size + 6)) halo(d[0], px, py, isBase ? '#5f6368' : '#80868b', size, 700, 1);
    }
    ctx.globalAlpha = 1;
  }
  if (S >= 0.15) {
    for (const f of cityMapFacilities) {
      if (!vis(f.x, f.z, 20, 20)) continue;
      if (f.type === 'sportscomplex' && S < 0.5) continue;
      const px = X(f.x), py = Y(f.z);
      const ic = mapFacilityIcon[f.type] || '•';
      ctx.fillStyle = f.type === 'parking' ? '#4285f4' : f.type === 'market' ? '#f29900' : f.type === 'dealer' ? '#174c86' : '#34a853';
      if (label(ic, px, py, 18, 18)) {
        ctx.beginPath(); ctx.arc(px, py, 9, 0, Math.PI * 2); ctx.fill();
        ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5; ctx.stroke();
        mapUpright(ctx, px, py, () => {
          ctx.fillStyle = '#fff'; ctx.font = '12px system-ui, "Apple Color Emoji", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(ic, 0, 0.5);
          if (S >= 0.5 && f.label) { ctx.font = '600 10.5px "DM Sans", system-ui, sans-serif'; const w = ctx.measureText(f.label).width + 6; if (label(f.label, px, py + 19, w, 13)) halo(f.label, 0, 19, '#188038', 10.5, 600, 0, false); }
        });
      }
    }
  }
  if (vis(610, 930, 345, 115) && S >= 0.06) { const px = X(610), py = Y(930); if (label('Lagos Lagoon', px, py, 110, 14)) halo('Lagos Lagoon', px, py, '#4a7ba7', 12, 600, 1); }
  if (S >= 0.07) {
    ctx.font = '600 11px "DM Sans", system-ui, sans-serif';
    const drawName = (name, px, py, vertical) => {
      const tw = ctx.measureText(name).width + 6;
      if (!label(name, px, py, vertical ? 14 : tw, vertical ? tw : 14)) return;
      let ra = vertical ? -Math.PI / 2 : 0;
      if (Math.cos(ra + mapRot) < -1e-4) ra += Math.PI;   // keep street names readable when the map is turned
      ctx.save(); ctx.translate(px, py); if (ra) ctx.rotate(ra);
      halo(name, 0, 0, '#5f6368', 11, 600, 0, false); ctx.restore();
    };
    for (let k = kx0; k <= kx1; k++) {
      if (S < 0.25 && !isMajor(k)) continue;
      const name = streetName('x', k), tw = ctx.measureText(name).width, step = Math.max(1, Math.ceil((tw + 50) / (ROAD_SPACING * S)));
      for (let m = Math.floor(wz0 / ROAD_SPACING); m * ROAD_SPACING < wz1; m++) { if (m < -24 || m > 23 || ((m % step) + step) % step || !segOpen('x', k, m)) continue; drawName(name, X(k * ROAD_SPACING), Y(m * ROAD_SPACING + 105), true); }
    }
    for (let k = kz0; k <= kz1; k++) {
      if (S < 0.25 && !isMajor(k)) continue;
      const name = streetName('z', k), tw = ctx.measureText(name).width, step = Math.max(1, Math.ceil((tw + 50) / (ROAD_SPACING * S)));
      for (let m = Math.floor(wx0 / ROAD_SPACING); m * ROAD_SPACING < wx1; m++) { if (m < -24 || m > 23 || ((m % step) + step) % step || !segOpen('z', k, m)) continue; drawName(name, X(m * ROAD_SPACING + 105), Y(k * ROAD_SPACING), false); }
    }
  }

  drawBrtLines(ctx, X, Y, S);   // BRT bus lines (colour per route)
  drawNavRoute(ctx, X, Y, S);   // navigation: blue route line, bus stops, destination pin
  drawMyCarTrackers(ctx, X, Y);   // GPS tracker: every car the player owns blinks as a tiny dot (only the player's own cars)

  // 8. live player: trail, direction beam, pulsing blue dot
  const pl = player.position, pxp = X(pl.x), pyp = Y(pl.z);
  if (mapTrail.length > 1 && !nav.active) {
    ctx.strokeStyle = 'rgba(26,115,232,.45)'; ctx.lineWidth = 4; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
    ctx.beginPath(); mapTrail.forEach((p, i) => { const tx = X(p[0]), ty = Y(p[1]); if (i) ctx.lineTo(tx, ty); else ctx.moveTo(tx, ty); });
    ctx.lineTo(pxp, pyp); ctx.stroke(); ctx.lineJoin = 'miter'; ctx.lineCap = 'butt';
  }
  if (pxp > -60 && pxp < W + 60 && pyp > -60 && pyp < H + 60) {
    const pulse = 0.5 + 0.5 * Math.sin(performance.now() / 450), ang = Math.PI - player.rotation.y - Math.PI / 2;   // facing (sin,cos) in (x,z) -> screen angle
    const gr = ctx.createRadialGradient(pxp, pyp, 4, pxp, pyp, 44);
    gr.addColorStop(0, 'rgba(26,115,232,.45)'); gr.addColorStop(1, 'rgba(26,115,232,0)');
    ctx.fillStyle = gr; ctx.beginPath(); ctx.moveTo(pxp, pyp); ctx.arc(pxp, pyp, 44, ang - 0.62, ang + 0.62); ctx.closePath(); ctx.fill();
    ctx.fillStyle = `rgba(26,115,232,${0.14 + 0.1 * pulse})`; ctx.beginPath(); ctx.arc(pxp, pyp, 17 + 5 * pulse, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(pxp, pyp, 9.5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1a73e8'; ctx.beginPath(); ctx.arc(pxp, pyp, 6.8, 0, Math.PI * 2); ctx.fill();
  } else {                                                                                       // player is off-screen: arrow on the edge
    const dx = pxp - W / 2, dy = pyp - H / 2, k = Math.min((W / 2 - 24) / Math.abs(dx || 1e-6), (H / 2 - 24) / Math.abs(dy || 1e-6)), ex = W / 2 + dx * k, ey = H / 2 + dy * k, a = Math.atan2(dy, dx);
    ctx.save(); ctx.translate(ex, ey); ctx.rotate(a);
    ctx.fillStyle = '#1a73e8'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-8, -9); ctx.lineTo(-4, 0); ctx.lineTo(-8, 9); ctx.closePath(); ctx.fill(); ctx.stroke(); ctx.restore();
  }

  ctx.restore();   // end of the (possibly turned) map layer

  // 8b. compass for the turned mini-map: red end of the needle (and the N) points to real north
  if (nav.mini) {
    const kx = 26, ky = 26, kr = 15, na = -Math.PI / 2 + mapRot;
    ctx.save(); ctx.translate(kx, ky);
    ctx.fillStyle = 'rgba(255,255,255,.93)'; ctx.strokeStyle = 'rgba(60,64,67,.35)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.arc(0, 0, kr, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.rotate(na + Math.PI / 2);
    ctx.fillStyle = '#d93025'; ctx.beginPath(); ctx.moveTo(0, -kr + 3); ctx.lineTo(4.5, 1); ctx.lineTo(-4.5, 1); ctx.closePath(); ctx.fill();
    ctx.fillStyle = '#9aa0a6'; ctx.beginPath(); ctx.moveTo(0, kr - 3); ctx.lineTo(4.5, -1); ctx.lineTo(-4.5, -1); ctx.closePath(); ctx.fill();
    ctx.restore();
    ctx.font = '800 10px "DM Sans", system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    const nx = kx + Math.cos(na) * (kr + 8), ny = ky + Math.sin(na) * (kr + 8);
    ctx.lineWidth = 3; ctx.strokeStyle = 'rgba(255,255,255,.95)'; ctx.strokeText('N', nx, ny); ctx.fillStyle = '#d93025'; ctx.fillText('N', nx, ny);
  }

  // 9. HUD text: scale bar + live position
  const nice = [5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000];
  let L = nice[0]; for (const n of nice) if (n * S <= 130) L = n;
  mapEl('mapScaleBar').style.width = Math.max(20, L * S) + 'px';
  mapEl('mapScaleText').textContent = L >= 1000 ? (L / 1000) + ' km' : L + ' m';
  mapEl('mapStatus').textContent = `📍 You: ${Math.round(pl.x)}, ${Math.round(pl.z)} · near ${mapNearestDistrict(pl.x, pl.z)}`;
}

// ---- GPS tracker: each car the player owns shows on the map as a tiny blinking dot, wherever it was left (or is being driven)
function myCarPositions() {
  const out = [], rows = window.tilPlayerData?.ownedVehicles;
  if (!window.tilGetUserId?.() || !Array.isArray(rows)) return out;
  for (const r of rows) {
    const live = parkedVehicles.find(v => v.id === r.id && !v.display && !v.foreign);       // the car is in the world right now: its real position
    if (live && live.root) out.push([live.root.position.x, live.root.position.z]);
    else if (r.park_x != null && r.park_z != null) out.push([r.park_x, r.park_z]);          // otherwise the spot where it was last saved
  }
  return out;
}
function drawMyCarTrackers(ctx, X, Y) {
  const cars = myCarPositions(); if (!cars.length) return;
  const on = (performance.now() % 1000) < 550, ex = mapRot ? (Math.hypot(mapW, mapH) - mapW) / 2 : 0, ey = mapRot ? (Math.hypot(mapW, mapH) - mapH) / 2 : 0;
  for (const [wx, wz] of cars) {
    const x = X(wx), y = Y(wz); if (x < -10 - ex || x > mapW + 10 + ex || y < -10 - ey || y > mapH + 10 + ey) continue;
    ctx.fillStyle = on ? '#e8212b' : 'rgba(232,33,43,.25)'; ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.5;
    ctx.beginPath(); ctx.arc(x, y, 3, 0, Math.PI * 2); ctx.fill(); if (on) ctx.stroke();      // tiny dot, blinking
  }
}
// ---- picking + info card -----------------------------------------------------
function mapPick(wx, wz) {
  for (const f of cityMapFacilities) if (Math.abs(wx - f.x) <= f.w / 2 && Math.abs(wz - f.z) <= f.d / 2) return { f };
  const inside = b => Math.abs(wx - b.x) <= (b.w + 4) / 2 && Math.abs(wz - b.z) <= (b.d + 4) / 2;
  const r = infillAt(Math.floor(wx / ROAD_SPACING), Math.floor(wz / ROAD_SPACING));
  if (r && inside(r)) return { b: r };
  for (const b of cityMapSpecs) if (inside(b)) return { b };
  if (outsideOld(wx, wz)) { try { const e = expBuildingNear(wx, wz, 0); if (e) return { b: e }; } catch (err) { /* no building: the tap becomes a pin */ } }   // new-city buildings
  return null;
}
function mapShowCard(hit) {
  mapSelected = hit; mapDirty = true; mapSelDest = null;
  if (hit) navCancelPlan();
  if (!hit) { mapCardEl.style.display = 'none'; return; }
  const title = mapEl('mapCardTitle'), body = mapEl('mapCardBody');
  if (hit.b) {
    const b = hit.b, bi = Math.floor(b.x / ROAD_SPACING), bj = Math.floor(b.z / ROAD_SPACING), p = FACADE_PRESETS[b.preset];
    title.textContent = MAP_KIND_LABEL[b.kind] || 'Building';
    const ad = buildingAddress(b);
    body.innerHTML = `<p><b>${ad.number}</b> ${ad.street}</p><p>${ad.district} · ${ad.apartments} apartments · ${naira(APARTMENT_PRICE)} each</p>
      <p><b>${b.floors}</b> floors · <b>${Math.round(b.h)}</b> m tall${b.tiers.length > 1 ? ' · ' + b.tiers.length + ' stepped tiers' : ''}</p>
      <p>Footprint ${Math.round(b.w + 4)} × ${Math.round(b.d + 4)} m</p>
      <p>${p.glassy ? 'Glass tower' : 'Solid facade'} · ${MAP_FACADE_LABEL[p.style]}</p>
      <p>Entrance on the ${MAP_FACE_NAME[b.door.face]} side</p>
      ${outsideOld(b.x, b.z) ? `<p>House ${ad.number} of ${XD.streetHouseCount(XD.addressOfBuilding(b.x, b.z).k, XD.addressOfBuilding(b.x, b.z).part)} on ${ad.street}</p>` : `<p>Block of ${streetName('x', bi)}, ${streetName('x', bi + 1)}, ${streetName('z', bj)} and ${streetName('z', bj + 1)}</p>`}`;
    mapCardEl._go = [b.x, b.z, Math.max(mapView.scale, 0.9)];
    const dd = b.door, hw = (b.w + 4) / 2, hd = (b.d + 4) / 2, lo = 9;   // a point just outside the entrance
    const dp = dd.face === 0 ? [b.x + dd.off, b.z + hd + lo] : dd.face === 1 ? [b.x - dd.off, b.z - hd - lo] : dd.face === 2 ? [b.x + hw + lo, b.z - dd.off] : [b.x - hw - lo, b.z + dd.off];
    const door = entrancePoint(b, -2);   // the entrance door itself (in the wall): the closest bus shelter is measured from here
    mapSelDest = { name: ad.number + ' ' + ad.street, x: dp[0], z: dp[1], ref: { x: door[0], z: door[1] } };
  } else if (hit.f) {
    const f = hit.f;
    title.textContent = f.label || MAP_FACILITY_LABEL[f.type];
    body.innerHTML = `<p>${MAP_FACILITY_LABEL[f.type] || f.type} · ${Math.round(f.w)} × ${Math.round(f.d)} m</p><p>On ${streetAtPoint(f.x, f.z)} · near ${outsideOld(f.x, f.z) ? (EXP.districtAt(f.x, f.z) || 'Outer Lagos') : mapNearestDistrict(f.x, f.z)}</p>${f.type === 'dealer' ? '<p>Shared citywide vehicle stock · Browse and purchase at the showroom</p>' : ''}`;
    mapCardEl._go = [f.x, f.z, Math.max(mapView.scale, 1.2)];
    const fp = navFree(f.x, f.z); mapSelDest = { name: title.textContent, x: fp[0], z: fp[1] };
  } else if (hit.s) {                                           // a search result (district, facility or street)
    const it = hit.s, sx = it.x === null ? mapView.cx : it.x, sz = it.z === null ? mapView.cz : it.z, sp = navFree(sx, sz);
    title.textContent = it.name;
    body.innerHTML = `<p>${it.sub}</p><p>Near ${mapNearestDistrict(sx, sz)}</p>`;
    mapCardEl._go = [sx, sz, it.s];
    mapSelDest = { name: it.name, x: sp[0], z: sp[1] };
  } else if (hit.pin) {                                         // a tap on open ground / a road: dropped pin
    let pp = [hit.pin[0], hit.pin[1]], wet = false, near = 'this spot', area = '';
    try { pp = navFree(hit.pin[0], hit.pin[1]); } catch (e) { /* keep the tapped point */ }
    try { wet = outsideOld(hit.pin[0], hit.pin[1]) && EXP.isWater(hit.pin[0], hit.pin[1]); } catch (e) {}
    try { const nb = outsideOld(pp[0], pp[1]) ? XD.buildingAt(pp[0], pp[1], 40) : null; near = nb ? nb.number + ' ' + nb.street : streetAtPoint(pp[0], pp[1]); } catch (e) {}   // nearest address
    try { area = outsideOld(pp[0], pp[1]) ? (EXP.districtAt(pp[0], pp[1]) || 'Outer Lagos') : mapNearestDistrict(pp[0], pp[1]) + ' area'; } catch (e) {}
    title.textContent = 'Dropped pin';
    body.innerHTML = `<p>Near ${near}</p><p>${area}${wet ? ' · on the water: directions lead to the nearest shore' : ''}</p>`;
    mapCardEl._go = [pp[0], pp[1], Math.max(mapView.scale, 0.9)];
    mapSelDest = { name: 'Dropped pin near ' + near, x: pp[0], z: pp[1] };
  }
  mapCardEl.style.display = 'block';
}

// ---- search -----------------------------------------------------------------
let mapSearchIndex = null;
const MAP_KIND_WORDS = { office: 'office tower', apartment: 'apartment tower', mixed: 'mixed use tower', residential: 'residential tower', tenement: 'residential block', shop: 'retail shop building', duplex: 'duplex block', market: 'market building' };
const SEARCH_HINT_WORDS = ['street', 'road', 'avenue', 'way', 'crescent', 'drive', 'expressway', 'lane', 'district', 'lagoon', 'river', 'beach', 'sports centre', 'football', 'tennis', 'basketball', 'market', 'car park', 'tower', 'apartment', 'office'];
function searchLev(a, b) {   // tiny edit distance, for close-spelling suggestions
  const m = a.length, n = b.length; if (Math.abs(m - n) > 1) return 2;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) { const cur = [i]; for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); prev = cur; }
  return prev[n];
}
function mapSearchBuild() {
  mapSearchIndex = [];
  for (const d of districtDefs) mapSearchIndex.push({ type: 'place', name: d[0], sub: 'District', x: d[1], z: d[2], s: 0.3 });
  for (const f of cityMapFacilities) if (f.label) mapSearchIndex.push({ type: 'place', name: f.label, alias: f.type === 'dealer' ? 'car dealership grand garage cars vehicle dealer' : '', sub: MAP_FACILITY_LABEL[f.type] || 'Place', x: f.x, z: f.z, s: 1.4 });
  mapSearchIndex.push({ type: 'place', name: 'Lagos Lagoon', alias: 'river water creek sea waterfront', sub: 'Lagoon · river', x: 610, z: 930, s: 0.4 });
  for (const p of EXP.places()) mapSearchIndex.push({ type: 'place', ...p });
  for (const st of XD.allStreets()) mapSearchIndex.push({ type: 'nstreet', name: st.name, sub: st.t === 'R' ? 'Ring road' : st.hwy ? 'Expressway \u00b7 New Lagos' : 'Street \u00b7 New Lagos', rec: st });   // every named street of the new city (all of its stretches)
  mapSearchIndex.push({ type: 'place', name: 'Lagoon Beach', alias: 'sand shore waterfront river', sub: 'Beach', x: 590, z: 805, s: 0.9 });
  for (const axis of ['x', 'z']) for (let idx = -24; idx <= 24; idx++) for (let part = 0; part < 2; part++)
    mapSearchIndex.push({ type: 'street', name: streetName(axis, idx, part), sub: 'Street', axis, idx, part });
}
function mapSearchMatch(it, toks) {   // null = no match, lower = better
  const words = it._w || (it._w = (it.name + ' ' + (it.alias || '')).toLowerCase().split(/[\s\-.]+/).filter(Boolean));
  let sc = 0;
  for (const t of toks) {
    let best = 9;
    for (const w of words) {
      if (w.startsWith(t)) best = Math.min(best, w === t ? 0 : 0.5);
      else if (w.includes(t)) best = Math.min(best, 1.5);
      else if (t.length >= 4 && w.length >= 3 && (searchLev(w.slice(0, t.length), t) <= 1 || searchLev(w.slice(0, t.length + 1), t) <= 1)) best = Math.min(best, 2.5);   // close spelling
    }
    if (best === 9) return null; sc += best;
  }
  return sc - (it.name.toLowerCase().startsWith(toks.join(' ')) ? 1 : 0);
}
function mapStreetCentre(it) {   // the point on that named street nearest to the middle of the current map view
  const lo = (it.part === 0 ? -BLOCK_N : STREET_SPLIT_BLOCKS - BLOCK_N) * ROAD_SPACING, hi = (it.part === 0 ? STREET_SPLIT_BLOCKS - BLOCK_N : BLOCK_N) * ROAD_SPACING;
  return it.axis === 'x' ? [it.idx * ROAD_SPACING, Math.max(lo, Math.min(hi, mapView.cz))] : [Math.max(lo, Math.min(hi, mapView.cx)), it.idx * ROAD_SPACING];
}
function nStreetCentre(rec) {   // the point on that new-city street nearest to the middle of the map view
  let best = rec.anchors[0], bd = Infinity;
  for (const a of rec.anchors) { const d = Math.hypot(a[0] - mapView.cx, a[1] - mapView.cz); if (d < bd) { bd = d; best = a; } }
  return best;
}
const mapSearchDist = it => { const [x, z] = it.type === 'street' ? mapStreetCentre(it) : it.type === 'nstreet' ? nStreetCentre(it.rec) : [it.x, it.z]; return Math.hypot(x - mapView.cx, z - mapView.cz); };
function buildingFromKey(key) {
  const [x, z] = key.split(',').map(v => +v / 10);
  const b = infillAt(Math.floor(x / ROAD_SPACING), Math.floor(z / ROAD_SPACING));
  return b && bKey(b) === key ? b : cityMapSpecs.find(c => bKey(c) === key) || null;
}
function mapSearchItems(q) {
  if (!mapSearchIndex) mapSearchBuild();
  q = q.trim().toLowerCase().replace(/[,#]/g, ' ').replace(/\bno\.?\s*(?=\d)/g, '');   // "No. 11 Allen Avenue" works too
  if (!q) return [];
  const toks = q.split(/\s+/).filter(Boolean), numTok = toks.find(t => /^\d+$/.test(t)), words = toks.filter(t => t !== numTok);
  const out = [], seen = new Set(), push = it => { const k = it.name + '|' + it.sub; if (!seen.has(k)) { seen.add(k); out.push(it); } };
  const ranked = (items, ts) => items.map(it => [mapSearchMatch(it, ts), it]).filter(e => e[0] !== null).sort((a, b) => a[0] - b[0] || mapSearchDist(a[1]) - mapSearchDist(b[1]));
  // a place whose own name has that number ("Grand Garage 04" or "grand garage 4") comes first, ahead of house addresses
  if (numTok && words.length) for (const [, it] of ranked(mapSearchIndex.filter(it => it.type === 'place' && (it.name.match(/\d+/g) || []).some(d => +d === +numTok)), words)) push(it);
  if (numTok) {   // an address: a house number plus the start of a street name (or just a number: nearest streets)
    const streets = mapSearchIndex.filter(it => it.type === 'street' || (words.length && it.type === 'nstreet' && it.rec.numbered));
    const hits = words.length ? ranked(streets, words).slice(0, 12).map(e => e[1]) : streets.filter(it => it.type === 'street').filter(it => { const c = mapStreetCentre(it); return Math.abs((it.axis === 'x' ? c[0] : c[1]) - (it.axis === 'x' ? mapView.cx : mapView.cz)) < ROAD_SPACING * 3; }).sort((a, b) => mapSearchDist(a) - mapSearchDist(b)).slice(0, 5);
    for (const st of hits) push({ type: 'addr', name: `${+numTok} ${st.name}`, sub: 'Address', st, n: +numTok });
  }
  if (words.length) {
    for (const [, it] of ranked(mapSearchIndex, words).slice(0, 60)) push(it);
    const kinds = Object.keys(MAP_KIND_WORDS).filter(k => mapSearchMatch({ name: MAP_KIND_WORDS[k] }, words) !== null);
    if (kinds.length) {   // structures: the nearest hand-built towers / blocks of that kind
      cityMapSpecs.filter(b => kinds.includes(b.kind)).sort((a, b) => Math.hypot(a.x - mapView.cx, a.z - mapView.cz) - Math.hypot(b.x - mapView.cx, b.z - mapView.cz)).slice(0, 3)
        .forEach(b => { const ad = buildingAddress(b); push({ type: 'bldg', b, name: `${ad.kindLabel} · No. ${ad.number} ${ad.street}`, sub: 'Building' }); });
    }
  }
  if (!out.length && words.length) {   // nothing close: offer the nearest-looking keywords
    const last = words[words.length - 1], hints = SEARCH_HINT_WORDS.filter(h => h.startsWith(last[0]) || searchLev(h.slice(0, last.length), last) <= 2).slice(0, 4);
    hints.forEach(h => push({ type: 'hint', name: [...words.slice(0, -1), h].join(' '), sub: 'Did you mean…' }));
  }
  return out.slice(0, 60);   // the lists scroll
}
function mapGoSearch(it) {
  if (it.type === 'hint') { mapSearchEl.value = it.name; mapSearchEl.dispatchEvent(new Event('input')); return; }
  mapResultsEl.style.display = 'none'; mapSearchEl.blur();
  if (it.type === 'addr' && it.st.type === 'nstreet') {   // an address in the new city
    const rec = it.st.rec, hit = XD.buildingByNumber(rec.idx, rec.hwy ? 0 : rec.part, it.n);
    mapSearchEl.value = it.name;
    const sp = hit && expSpecOf(XD.buildingAt(hit.x, hit.z, 0.5));
    if (sp) { mapFlyTo(sp.x, sp.z, 1.0); mapShowCard({ b: sp }); return; }
    const c = nStreetCentre(rec), cnt = XD.streetHouseCount(rec.idx, rec.hwy ? 0 : rec.part);
    mapFlyTo(hit ? hit.x : c[0], hit ? hit.z : c[1], hit ? 1.0 : 0.5);
    mapShowCard({ s: { name: hit ? it.name : rec.name, sub: hit ? 'Grand Garage showroom' : cnt ? `No. ${it.n} does not exist. This street has house numbers 1 to ${cnt}.` : 'No buildings on this street', x: hit ? hit.x : c[0], z: hit ? hit.z : c[1], s: hit ? 1.0 : 0.5 } });
    return;
  }
  if (it.type === 'nstreet') {
    const rec = it.rec, c = nStreetCentre(rec); mapSearchEl.value = it.name;
    const cnt = rec.numbered ? XD.streetHouseCount(rec.idx, rec.hwy ? 0 : rec.part) : 0;
    mapFlyTo(c[0], c[1], rec.hwy || rec.t === 'R' ? 0.3 : 0.5);
    mapShowCard({ s: { name: it.name, sub: cnt ? `${it.sub} · house numbers 1 to ${cnt}` : it.sub, x: c[0], z: c[1], s: 0.5 } });
    return;
  }
  if (it.type === 'addr') {
    const st = { axis: it.st.axis, idx: it.st.idx, part: it.st.part, key: it.st.axis + it.st.idx + ':' + it.st.part };
    const nums = streetNumbers.get(st.key) || numberStreet(st);
    let key = null; for (const [k, v] of nums) if (v === it.n) { key = k; break; }
    mapSearchEl.value = it.name;
    const b = key && buildingFromKey(key);
    if (b) { mapFlyTo(b.x, b.z, 1.0); mapShowCard({ b }); return; }
    const c = mapStreetCentre(it.st);   // no such house: show the street and how many houses it has
    mapFlyTo(c[0], c[1], 0.5);
    mapShowCard({ s: { name: it.st.name, sub: nums.size ? `No. ${it.n} does not exist. This street has house numbers 1 to ${nums.size}.` : 'No buildings on this street', x: c[0], z: c[1], s: 0.5 } });
    return;
  }
  if (it.type === 'bldg') { mapSearchEl.value = it.name; mapFlyTo(it.b.x, it.b.z, 1.0); mapShowCard({ b: it.b }); return; }
  mapSearchEl.value = it.name;
  if (it.type === 'street') {
    const c = mapStreetCentre(it), st = { axis: it.axis, idx: it.idx, part: it.part, key: it.axis + it.idx + ':' + it.part };
    const n = (streetNumbers.get(st.key) || numberStreet(st)).size;
    mapFlyTo(c[0], c[1], 0.5);
    mapShowCard({ s: { name: it.name, sub: n ? `Street · house numbers 1 to ${n}` : 'Street', x: c[0], z: c[1], s: 0.5 } });
    return;
  }
  mapFlyTo(it.x, it.z, it.s);
  mapShowCard({ s: it });
}
mapSearchEl.addEventListener('input', () => {
  const items = mapSearchItems(mapSearchEl.value);
  mapResultsEl.innerHTML = '';
  items.forEach(it => { const b = document.createElement('button'); b.type = 'button'; b.innerHTML = `${it.name}<small>${it.sub}</small>`; b.addEventListener('click', () => mapGoSearch(it)); mapResultsEl.appendChild(b); });
  if (!items.length && mapSearchEl.value.trim()) { const d = document.createElement('div'); d.style.cssText = 'padding:10px 14px;color:#5f6368;font-size:13px'; d.textContent = 'No places or addresses found. Try a street, district, car dealership, sports centre or an address such as "1 Allen Avenue".'; mapResultsEl.appendChild(d); }
  mapResultsEl.style.display = items.length || mapSearchEl.value.trim() ? 'block' : 'none';
});
mapSearchEl.addEventListener('keydown', e => {
  e.stopPropagation();                                   // typing must not move the player
  if (e.key === 'Enter') { const it = mapSearchItems(mapSearchEl.value)[0]; if (it) mapGoSearch(it); }
  if (e.key === 'Escape') { mapSearchEl.value = ''; mapResultsEl.style.display = 'none'; mapSearchEl.blur(); }
});
mapSearchEl.addEventListener('keyup', e => e.stopPropagation());

// ---- gestures: drag to pan, wheel / pinch to zoom, tap to inspect ------------
const mapPtrs = new Map();
let mapGesture = null;
const mapLocal = e => { const r = cityMapCanvas.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
cityMapCanvas.addEventListener('pointerdown', e => {
  e.preventDefault();
  try { cityMapCanvas.setPointerCapture(e.pointerId); } catch (_) { /* synthetic pointers */ }
  mapPtrs.set(e.pointerId, mapLocal(e)); mapResultsEl.style.display = 'none';
  const pts = [...mapPtrs.values()];
  if (pts.length === 1) mapGesture = { type: 'pan', x0: pts[0].x, y0: pts[0].y, cx0: mapView.cx, cz0: mapView.cz, moved: 0, t0: performance.now() };
  else if (pts.length === 2) {
    const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2;
    mapGesture = { type: 'pinch', d0: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1, s0: mapView.scale, wx: mapView.cx + (mx - mapW / 2) / mapView.scale, wz: mapView.cz + (my - mapH / 2) / mapView.scale, moved: 99 };
    mapSetFollow(false);
  }
});
cityMapCanvas.addEventListener('pointermove', e => {
  if (!mapPtrs.has(e.pointerId)) return;
  mapPtrs.set(e.pointerId, mapLocal(e));
  const pts = [...mapPtrs.values()];
  if (mapGesture && mapGesture.type === 'pan' && pts.length === 1) {
    const dx = pts[0].x - mapGesture.x0, dy = pts[0].y - mapGesture.y0;
    mapGesture.moved = Math.max(mapGesture.moved, Math.hypot(dx, dy));
    if (mapGesture.moved > 4) { if (mapView.follow) mapSetFollow(false); cityMapCanvas.classList.add('grabbing'); mapView.cx = mapGesture.cx0 - dx / mapView.scale; mapView.cz = mapGesture.cz0 - dy / mapView.scale; mapDirty = true; }
  } else if (mapGesture && mapGesture.type === 'pinch' && pts.length >= 2) {
    const mx = (pts[0].x + pts[1].x) / 2, my = (pts[0].y + pts[1].y) / 2, d = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y);
    mapView.scale = mapClampScale(mapGesture.s0 * d / mapGesture.d0);
    mapView.cx = mapGesture.wx - (mx - mapW / 2) / mapView.scale; mapView.cz = mapGesture.wz - (my - mapH / 2) / mapView.scale; mapDirty = true;
  }
});
const mapPointerEnd = e => {
  if (!mapPtrs.has(e.pointerId)) return;
  const p = mapPtrs.get(e.pointerId);
  mapPtrs.delete(e.pointerId); cityMapCanvas.classList.remove('grabbing');
  if (mapGesture && mapGesture.type === 'pan' && e.type === 'pointerup' && mapGesture.moved < 6 && performance.now() - mapGesture.t0 < 600)
  { const wx = mapView.cx + (p.x - mapW / 2) / mapView.scale, wz = mapView.cz + (p.y - mapH / 2) / mapView.scale;
    mapShowCard(mapPick(wx, wz) || (Math.abs(wx) < WORLD_LIM && Math.abs(wz) < WORLD_LIM ? { pin: [wx, wz] } : null)); }   // a pin can be dropped anywhere on the map
  const rest = [...mapPtrs.values()];
  mapGesture = rest.length === 1 ? { type: 'pan', x0: rest[0].x, y0: rest[0].y, cx0: mapView.cx, cz0: mapView.cz, moved: 99, t0: 0 } : null;
};
cityMapCanvas.addEventListener('pointerup', mapPointerEnd);
cityMapCanvas.addEventListener('pointercancel', mapPointerEnd);
cityMapCanvas.addEventListener('wheel', e => { e.preventDefault(); const p = mapLocal(e); mapZoomAt(p.x, p.y, Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016))); }, { passive: false });
cityMapCanvas.addEventListener('dblclick', e => { const p = mapLocal(e); mapZoomAt(p.x, p.y, 2); });
mapEl('mapZoomIn').addEventListener('click', () => mapZoomAt(mapW / 2, mapH / 2, 1.6));
mapEl('mapZoomOut').addEventListener('click', () => mapZoomAt(mapW / 2, mapH / 2, 1 / 1.6));
mapLocateEl.addEventListener('click', () => { mapSetFollow(true); if (mapView.scale < 0.3) mapView.scale = MAP_DEFAULT_SCALE; });
mapEl('mapCardX').addEventListener('click', () => mapShowCard(null));
mapEl('mapCardGo').addEventListener('click', () => { const g = mapCardEl._go; if (g) mapFlyTo(g[0], g[1], g[2]); });

// ---- open / close / per-frame update ----------------------------------------
function setCityMapOpen(open) {
  cityMapOpen = open; cityMapPanel.classList.toggle('open', open);
  if (!open && nav.active) { setMapMini(true); return; }   // while navigating, closing just minimises
  if (!open) { mapResultsEl.style.display = 'none'; navCancelPlan(); mapSelDest = null; return; }
  mapResize();
  mapView.cx = player.position.x; mapView.cz = player.position.z; mapSetFollow(true);
  mapTrail.length = 0; mapLastX = mapLastZ = mapLastR = NaN;
  mapShowCard(null); mapDirty = true; drawCityMap();
}
function updateCityMap(dt) {
  const p = player.position;
  if (nav.mini) {                                        // turn the mini-map smoothly towards the wanted side
    const tgt = navMapTargetRot(), d = Math.atan2(Math.sin(tgt - mapRotCur), Math.cos(tgt - mapRotCur));
    if (mapRotSnap) { mapRotCur = tgt; mapRotSnap = false; mapDirty = true; }
    else if (Math.abs(d) > 0.0008) { mapRotCur += d * Math.min(1, dt * 12); mapDirty = true; }
  }
  if (mapView.follow) {                                  // glide to the player's live position
    const k = Math.min(1, dt * 20), nx = mapView.cx + (p.x - mapView.cx) * k, nz = mapView.cz + (p.z - mapView.cz) * k;
    if (Math.abs(nx - mapView.cx) > 0.001 || Math.abs(nz - mapView.cz) > 0.001) mapDirty = true;
    mapView.cx = nx; mapView.cz = nz;
  }
  if (p.x !== mapLastX || p.z !== mapLastZ || player.rotation.y !== mapLastR) {
    mapLastX = p.x; mapLastZ = p.z; mapLastR = player.rotation.y; mapDirty = true;
    const last = mapTrail[mapTrail.length - 1];
    if (!last || Math.hypot(last[0] - p.x, last[1] - p.z) > 4) { mapTrail.push([p.x, p.z]); if (mapTrail.length > 300) mapTrail.shift(); }
  }
  if ((mapPulse += dt) > 0.1) { mapPulse = 0; mapDirty = true; }   // keeps the blue dot pulsing
  if (mapDirty && (!nav.mini || (mapMiniAcc += dt) >= (IS_MOBILE ? 0.08 : 0.033))) { mapMiniAcc = 0; mapDirty = false; drawCityMap(); }   // mini-map redraws a little less often
}
mapOpenBtn.addEventListener('click', () => { if (nav.active) setMapMini(!nav.mini); else setCityMapOpen(!cityMapOpen); });
mapEl('cityMapClose').addEventListener('click', () => { if (nav.active) setMapMini(true); else setCityMapOpen(false); });
window.addEventListener('resize', () => { if (cityMapOpen) mapResize(); });
window.addEventListener('keydown', e => {
  if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'TEXTAREA')) return;
  const k = (e.key || '').toLowerCase();
  if (k === 'm') { if (nav.active) setMapMini(!nav.mini); else setCityMapOpen(!cityMapOpen); }
  else if (k === 'escape' && cityMapOpen) { if (nav.active) setMapMini(true); else setCityMapOpen(false); }
});

// Use the single original zoom panel already defined in index.html.
const zoomInBtn = document.getElementById('zoomInBtn');
const zoomOutBtn = document.getElementById('zoomOutBtn');
const zoomResetBtn = document.getElementById('zoomResetBtn');
const zoomSlider = document.getElementById('zoomSlider');
zoomInBtn?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); changeZoom(1 / 1.25); });
zoomOutBtn?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); changeZoom(1.25); });
zoomResetBtn?.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); setCameraZoom(CAMERA_DISTANCE_DEFAULT); });
zoomSlider?.addEventListener('input', e => {
  const t = 1 - (Number(e.target.value) / 100);
  setCameraZoom(CAMERA_DISTANCE_MIN * Math.pow(CAMERA_DISTANCE_MAX / CAMERA_DISTANCE_MIN, t));
});
syncZoomControl();
renderer.domElement.addEventListener('wheel', e => {
  e.preventDefault();
  changeZoom(e.deltaY > 0 ? 1.12 : 1 / 1.12);
}, { passive: false });

// Zoom panel drops out: it shrinks to a small magnifier button when the cursor leaves (or a few seconds after a touch), reopens on
// hover / tap, and also closes the moment you start walking or driving so it never sits in the way.
{
  const panel = document.querySelector('.zoom-panel');
  if (panel) {
    const st = document.createElement('style');
    st.textContent = '.zoom-panel.zp-closed{padding:0;gap:0;width:42px;height:42px;justify-content:center}' +
      '.zoom-panel.zp-closed>:not(#zoomToggleBtn){display:none}' +
      '#zoomToggleBtn{display:none;width:38px;height:38px;border:0;border-radius:10px;background:transparent;color:#fff;font-size:19px;cursor:pointer;touch-action:manipulation}' +
      '.zoom-panel.zp-closed #zoomToggleBtn{display:block}';
    document.head.appendChild(st);
    const tgl = document.createElement('button');
    tgl.id = 'zoomToggleBtn'; tgl.type = 'button'; tgl.setAttribute('aria-label', 'Zoom controls'); tgl.textContent = '🔍';
    panel.prepend(tgl);
    let timer = null, dragging = false;
    const open = () => { clearTimeout(timer); panel.classList.remove('zp-closed'); };
    const closeSoon = ms => { clearTimeout(timer); timer = setTimeout(() => { if (!dragging) panel.classList.add('zp-closed'); }, ms); };
    const closeNow = () => { clearTimeout(timer); dragging = false; panel.classList.add('zp-closed'); };
    panel.classList.add('zp-closed');
    panel.addEventListener('pointerenter', e => { if (e.pointerType === 'mouse') open(); });
    panel.addEventListener('pointerleave', e => { if (e.pointerType === 'mouse') closeSoon(500); });
    tgl.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); open(); closeSoon(4000); });
    panel.addEventListener('pointerdown', e => { if (e.target !== tgl) { dragging = true; open(); } });
    window.addEventListener('pointerup', e => { if (!dragging) return; dragging = false; closeSoon(e.pointerType === 'mouse' ? 500 : 2500); });
    window.addEventListener('keydown', e => { if (/^(w|a|s|d|arrowup|arrowdown|arrowleft|arrowright)$/i.test(e.key || '')) closeNow(); });
    document.querySelectorAll('.mobile-pad button').forEach(b => b.addEventListener('pointerdown', closeNow));   // on-screen walk / drive buttons
  }
}

// ============================================================================
// INPUT
// ============================================================================
window.addEventListener('keydown', e => { const k = (e.key || '').toLowerCase(); keys[k] = true; if(k==='e'&&!e.repeat){if(taxiRiding()||taxiSys?.boarding())taxiSys.interact();else busInteract()||taxiSys?.interact()||(activeVehicle?exitVehicle():tryEnterVehicle(nearestVehicle()));} if (k === ' ' && activeVehicle) e.preventDefault(); if (k === 'h' && !e.repeat && activeVehicle) setHeadlights(!headlightsOn); if (!e.repeat && activeVehicle) { if (k === 'q') setSignal(1); else if (k === 'r') setSignal(2); else if (k === 'x') setSignal(3); } if (k === 'c') document.querySelector('#cameraBtn')?.click(); if (k === '+' || k === '=') changeZoom(1 / 1.25); if (k === '-' || k === '_') changeZoom(1.25); });
window.addEventListener('keyup', e => { keys[(e.key || '').toLowerCase()] = false; });
let pointer = null;
renderer.domElement.style.touchAction = 'none';
renderer.domElement.addEventListener('pointerdown', e => {
  if (e.pointerType === 'mouse' && e.button !== 0) return;
  pointer = { x: e.clientX, y: e.clientY, id: e.pointerId };
  e.preventDefault();
});
window.addEventListener('pointermove', e => {
  if (!pointer || pointer.id !== e.pointerId) return;
  lookAngle -= (e.clientX - pointer.x) * 0.008;
  const inCarLook = cameraMode === 1 && (activeVehicle || ride || taxiRiding());   // driver view: look freely all around, up at the roof and down at the pedals
  lookPitch = Math.max(inCarLook ? -1.2 : -0.18, Math.min(inCarLook ? 1.4 : 0.72, lookPitch + (e.clientY - pointer.y) * 0.006));
  pointer.x = e.clientX; pointer.y = e.clientY;
});
window.addEventListener('pointerup', e => { if (pointer && pointer.id === e.pointerId) pointer = null; });
window.addEventListener('pointercancel', () => { pointer = null; });
const touchDirs = {};
document.querySelectorAll('.mobile-pad button').forEach(b => {
  const d = b.dataset.dir;
  b.addEventListener('pointerdown', e => { e.preventDefault(); touchDirs[d] = true; });
  ['pointerup', 'pointerleave', 'pointercancel'].forEach(ev => b.addEventListener(ev, () => { touchDirs[d] = false; }));
});

// ============================================================================
// MAIN LOOP
// ============================================================================
let dbgEl = null;
if (DEBUG) {
  dbgEl = document.createElement('div');
  dbgEl.style.cssText = 'position:fixed;left:6px;top:6px;z-index:13000;background:rgba(0,0,0,.7);color:#9f9;font:11px/1.35 monospace;padding:6px 8px;border-radius:6px;pointer-events:none;white-space:pre';
  document.body.appendChild(dbgEl);
}
const clockEl = document.querySelector('#clock'), districtEl = document.querySelector('.stat-row b');
let uiUpdateElapsed = 1, fpsSampleTime = 0, fpsFrames = 0, slowSamples = 0, fastSamples = 0;
const clock = new THREE.Clock();
const applyResolution = () => { renderer.setPixelRatio(MAX_DPR * renderScale); updatePixelK(camera, renderer); };   // also resizes the buffer

function animate() {
  requestAnimationFrame(animate);
  stepLamps();
  if (document.hidden) return;
  tilFrameT = LT.nowSec();   // one shared instant per frame: buses, riders and the camera all use it
  const rawDt = clock.getDelta(), frameDt = Math.min(rawDt, 0.25), uiDt = Math.min(rawDt, 0.1);

  fpsSampleTime += rawDt; fpsFrames++;
  if (fpsSampleTime >= 2) {   // adaptive resolution: drops when slow, recovers when there is headroom
    const fps = fpsFrames / fpsSampleTime;
    if (dbgEl) dbgEl.textContent = `fps ${fps.toFixed(0)}  scale ${renderScale.toFixed(2)}\ncalls ${renderer.info.render.calls}  tris ${(renderer.info.render.triangles / 1000).toFixed(0)}k\ngeometries ${renderer.info.memory.geometries}  textures ${renderer.info.memory.textures}\nchunks ${loadedChunks.size}  jobs ${taskQueue.length}\nJS heap ${performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB' : 'n/a'}\nv0.76  avatar: ${avatarInfo}`;
    fpsSampleTime = 0; fpsFrames = 0;
    if (fps < 26) { slowSamples++; fastSamples = 0; } else if (fps > 45) { fastSamples++; slowSamples = 0; } else slowSamples = fastSamples = 0;
    if (slowSamples >= 2 && renderScale > MIN_SCALE) { renderScale = Math.max(MIN_SCALE, renderScale - 0.1); applyResolution(); slowSamples = 0; }
    else if (fastSamples >= 10 && renderScale < 1) { renderScale = Math.min(1, renderScale + 0.1); applyResolution(); fastSamples = 0; }
  }

  worldMinutes = LT.lagosMinutesOfDay();   // game time = real Lagos time (no fast-forward)
  EXP.update(uiDt, player.position.x, player.position.z);   // rivers, signals, trams
  uiUpdateElapsed += uiDt;
  if (nav.active) updateNav(uiDt);
  if (cityMapOpen) updateCityMap(uiDt);
  if (uiUpdateElapsed >= 0.3) {
    uiUpdateElapsed = 0;
    if (clockEl) { clockEl.textContent = LT.fmt24(LT.nowMs(), true); clockEl.title = 'Lagos time (WAT)'; }
    if (districtEl) {
      const n = nearestDistrictFor(player.position.x, player.position.z);
      const ed = (Math.abs(player.position.x) > CITY_HALF || Math.abs(player.position.z) > CITY_HALF) ? EXP.districtAt(player.position.x, player.position.z) : null;
      districtEl.textContent = ed || n[0];
    }
    updateEntranceWindow();
    updateDealerWindow();
    updateVehicleActionButton();
    updateBusUi();
    setDay();
  }

  const forward = (keys.w || keys.arrowup || touchDirs.up ? 1 : 0) - (keys.s || keys.arrowdown || touchDirs.down ? 1 : 0);
  const side = Math.max(-1, Math.min(1, (keys.d || keys.arrowright || touchDirs.right ? 1 : 0) - (keys.a || keys.arrowleft || touchDirs.left ? 1 : 0) + (touchDirs.steer || 0)));   // touchDirs.steer = analog steering slider (-1 left .. +1 right)
  const moving = !!(forward || side), running = moving && !!(keys.shift || touchDirs.run);
  netAnim = moving ? (running ? 2 : 1) : 0;
  mp?.update(frameDt);   // other players and their cars: interpolate, animate, update their collision circles

  if (avatarMixer && !activeVehicle) {
    const names = Object.keys(avatarActions);
    const idleName = names.find(n => n.includes('idle')), walkName = names.find(n => n.includes('walk')), runName = names.find(n => n.includes('run'));
    const strafeRightName = names.find(n => n.includes('strafe right') || n.includes('straferight'));
    const strafeLeftName = names.find(n => n.includes('strafe left') || n.includes('strafeleft'));
    const strafeOnly = moving && !forward && side !== 0;
    // The player model turns to face the direction it is moving (including left/right), so the sideways "strafe" clips
    // made the legs open and close like swimming. Use the normal walk / run clip for every direction instead.
    const desired = !moving ? (idleName || names[0]) : (running ? (runName || walkName) : (walkName || runName));
    const next = avatarActions[desired] || avatarActions[names[0]];
    if (next && next !== activeAvatarAction) { next.reset().fadeIn(0.2).play(); activeAvatarAction?.fadeOut(0.2); activeAvatarAction = next; }
    avatarMixer.update(frameDt);
    // Keep the animated character's feet on the top of the world ground slab.
    // The ground slab top is y = -0.20 (not the player's y = 0 origin).
    // Use precise bounds so animated/skinned meshes are measured after the animation update.
    if (avatarModel && (avatarGroundAlignElapsed += frameDt) >= 0.08) {
      avatarGroundAlignElapsed = 0;
      const feetY = measureFeetY();
      const groundY = player.position.y - 0.20;
      if (Number.isFinite(feetY)) avatarModel.position.y += groundY - feetY;
    }
  }

  if (activeVehicle) {
    player.visible = false;   // the driver is inside the car: never draw (or animate) the character while driving
    const engineOk = activeVehicle.engineOn !== false;   // a car with a PIN does not move until it has been started
    const throttle = engineOk ? forward : 0;
    // BRAKE: Space, or S while rolling forward / W while reversing. Handbrake (Space) is stronger.
    const handbrake = !!(keys[' '] || keys.space || touchDirs.brake);
    const braking = handbrake || (vehicleSpeed > 1 && forward < 0) || (vehicleSpeed < -1 && forward > 0);
    vehBraking = handbrake || (braking && Math.abs(vehicleSpeed) > 0.3);   // brake lights stay on for as long as the brake is held, even when stopped
    if (!activeVehicle._specAt || performance.now() - activeVehicle._specAt > 15000) { activeVehicle._specAt = performance.now(); refreshSpecs(activeVehicle); }   // pick up admin changes on entering and every 15 s
    const P = vehPerf(activeVehicle);   // top speed / acceleration / braking / engine power as set by the admin for this model
    vehicleSpeed = advanceSpeed(P, vehicleSpeed, throttle, braking, handbrake, frameDt);   // the same function the Admin Portal uses for its preview
    const prevYaw = player.rotation.y;
    vehSteer += (((engineOk ? -side : 0) * TYRE_LOCK) - vehSteer) * Math.min(1, frameDt * 2.4);   // steering angle follows the key gradually and self-centres on release
    // footprint test: 16 points around the car outline (corners, edges) so thin walls / posts cannot slip between sample points
    const carBlockedAt = (cx, cz, yaw) => carBlockedObb(cx, cz, yaw, activeVehicle);   // true box-against-box / box-against-wall / box-against-player test
    // a car that was placed touching something may drive out of it freely until it is clear once
    if (activeVehicle.escaping === undefined) activeVehicle.escaping = carBlockedAt(player.position.x, player.position.z, prevYaw);
    // REAL-CAR STEERING: the car turns about a point on the line of the REAR AXLE (kinematic "bicycle" model), not about its own centre,
    // so it follows the front tyres straight away instead of sweeping forward first. At full lock the turn radius at the rear axle
    // shrinks to half the track width: the inner rear tyre stops and the car pivots around it while the outer tyre does the moving.
    const WB = 2.92 * VEHICLE_SCALE, HALF_TRACK = 0.93 * VEHICLE_SCALE, REAR_OFF = 1.46 * VEHICLE_SCALE;   // wheelbase, half track, centre -> rear axle
    const TURN_RATE_SCALE = 0.211;
    let curv = 0;                                                       // signed curvature of the rear-axle path (1 / turn radius)
    if (Math.abs(vehSteer) > 0.002) {
      const fullLockR = WB / Math.tan(TYRE_LOCK) - HALF_TRACK;
      const R = Math.max(HALF_TRACK, WB / Math.tan(Math.abs(vehSteer)) - fullLockR);   // equals HALF_TRACK at full lock
      curv = Math.sign(vehSteer) / R * TURN_RATE_SCALE;   // TURN_RATE_SCALE 0.211 = 35% less than 0.325 (1 = full pivot at max lock)
      const vAbs = Math.abs(vehicleSpeed);
      if (vAbs > 1) curv = Math.sign(curv) * Math.min(Math.abs(curv), 45 / (vAbs * vAbs));   // at speed the car cannot corner as tightly (limits yaw rate)
    }
    const yawStart = player.rotation.y;
    const dist = vehicleSpeed * frameDt;
    const steps = Math.max(1, Math.ceil(Math.abs(dist) / 0.25), Math.ceil(Math.abs(dist * curv) / 0.03));
    const x0 = player.position.x, z0 = player.position.z;
    let yawNow = yawStart;
    for (let i = 0; i < steps; i++) {
      const ds = dist / steps;
      const yawN = yawNow + ds * curv, mid = (yawNow + yawN) / 2;
      // rear axle centre of the car, advance it along the path, then place the body centre ahead of it again
      const rearX = player.position.x - Math.sin(yawNow) * REAR_OFF, rearZ = player.position.z - Math.cos(yawNow) * REAR_OFF;
      const nrx = rearX + Math.sin(mid) * ds, nrz = rearZ + Math.cos(mid) * ds;
      const nx = Math.max(-WORLD_LIM, Math.min(WORLD_LIM, nrx + Math.sin(yawN) * REAR_OFF));
      const nz = Math.max(-WORLD_LIM, Math.min(WORLD_LIM, nrz + Math.cos(yawN) * REAR_OFF));
      if (activeVehicle.escaping || !carBlockedAt(nx, nz, yawN)) { player.position.x = nx; player.position.z = nz; yawNow = yawN; }
      else if (!carBlockedAt(nx, player.position.z, yawN)) { player.position.x = nx; yawNow = yawN; }
      else if (!carBlockedAt(player.position.x, nz, yawN)) { player.position.z = nz; yawNow = yawN; }
      else if (!carBlockedAt(nx, nz, yawNow)) { player.position.x = nx; player.position.z = nz; }   // turning would clip something: keep heading
      else { vehicleSpeed *= 0.8; break; }
    }
    player.rotation.y = yawNow;
    if (activeVehicle.escaping && !carBlockedAt(player.position.x, player.position.z, yawNow)) activeVehicle.escaping = false;
    const moved = Math.hypot(player.position.x - x0, player.position.z - z0), wanted = Math.abs(dist);
    if (wanted > 0.02 && moved < wanted * 0.4) vehicleSpeed = moved < wanted * 0.1 ? 0 : vehicleSpeed * 0.25;   // hit something: a full stop on a head-on hit, otherwise lose most of the speed
    // wheels roll with the real ground speed and the front wheels steer
    const wh = activeVehicle.root.userData.wheels;
    if (wh) {
      const roll = (vehicleSpeed / VEHICLE_SCALE) / wh.radius * frameDt;
      // each tyre rolls at its own speed: on a turn the inner ones slow down (the inner rear one stops at full lock), the outer ones speed up
      for (let i = 0; i < wh.spin.length; i++) {
        let ratio = 1;
        if (Math.abs(curv) > 1e-6) {
          const Rr = 1 / Math.abs(curv), sg = (i % 2) ? 1 : -1, zrel = i < 2 ? WB : 0;
          ratio = Math.hypot(Rr - Math.sign(curv) * sg * HALF_TRACK, zrel) / Rr;
        }
        wh.spin[i].rotation.x += roll * ratio;
      }
      for (const p of wh.steer) p.rotation.y = vehSteer;
    }
    activeVehicle.root.userData.setOccupant?.(true, cameraMode === 1, cameraMode === 1 || cameraMode === 3);   // cabin + driver appear; body opens only for the views inside the car
    activeVehicle.root.userData.setPedals?.(!braking && throttle > 0 && vehicleSpeed > -1 || (throttle < 0 && vehicleSpeed < 1 && !braking) ? 1 : 0, braking ? 1 : 0);   // accelerator / brake pedals move with the keys
    activeVehicle.root.userData.setTopSpeed?.(P.topKmh);   // speedometer scale = this car's top speed
    activeVehicle.root.userData.setSpeed?.(Math.abs(vehicleSpeed) * 1.125);   // km/h on the speedometer (1 world unit = 0.31 m)
    activeVehicle.root.userData.setSteer?.(vehSteer * (WHEEL_LOCK / TYRE_LOCK));   // steering wheel: 360 degrees each way when the tyres are at 30 degrees
    // lamps: headlights (H), brake lights (braking), reverse lamps
    if ((signalMode === 1 && vehSteer > TYRE_LOCK * 0.3) || (signalMode === 2 && vehSteer < -TYRE_LOCK * 0.3)) sigTurned = true;   // turn made ...
    else if (sigTurned && Math.abs(vehSteer) < TYRE_LOCK * 0.08 && (signalMode === 1 || signalMode === 2)) { signalMode = 0; sigTurned = false; }   // ... wheel back to centre: the signal cancels itself
    activeVehicle.root.userData.setLights?.({ head: headlightsOn, brake: vehBraking, reverse: vehicleSpeed < -0.3, ...sigLit(signalMode) });
    {
      const fx = Math.sin(yawNow), fz = Math.cos(yawNow), rx = Math.cos(yawNow), rz = -Math.sin(yawNow);
      carBeams.forEach((L, i) => {
        const sg = i ? 1 : -1, px0 = player.position.x + fx * 2.40 * VEHICLE_SCALE + rx * sg * 0.66 * VEHICLE_SCALE, pz0 = player.position.z + fz * 2.40 * VEHICLE_SCALE + rz * sg * 0.66 * VEHICLE_SCALE;
        L.position.set(px0, 0.3 + 0.86 * VEHICLE_SCALE, pz0); L.target.position.set(px0 + fx * 60, 0.5, pz0 + fz * 60); L.target.updateMatrixWorld();
        L.intensity = headlightsOn ? 1400 : 0;
      });
    }
    player.position.y = EXP.heightAt(player.position.x, player.position.z, player.position.y);   // up the ramps of flyovers and bridges
    activeVehicle.root.position.set(player.position.x,0.3 + player.position.y,player.position.z); activeVehicle.root.rotation.y=player.rotation.y; lookAngle += player.rotation.y - vehPrevYaw; vehPrevYaw = player.rotation.y;
  } else if (ride) {
    rideStep(frameDt, forward, side, moving, running);   // walking about inside a bus: the player lives in the bus's own frame
  } else if (moving && !taxiRiding() && !taxiSys?.boarding()) {
    // The camera sits on the +lookAngle side of the player and looks back at it, so "forward" is the opposite direction
    // (this was reversed before: W / the forward button walked toward the camera). Left / right are unchanged.
    let ix = -Math.sin(lookAngle) * forward + Math.cos(lookAngle) * side;
    let iz = -Math.cos(lookAngle) * forward - Math.sin(lookAngle) * side;
    const len = Math.hypot(ix, iz) || 1;
    ix /= len; iz /= len;
    const rideSpeed = nav.active && nav.mode !== 'bus' && NAV_SPEEDS[nav.mode] > NAV_SPEEDS.walk ? NAV_SPEEDS[nav.mode] : 0;   // (the Bus tab uses the real buses now)
    const distance = (rideSpeed || (running ? 5.0 : 2.3)) * frameDt, dx = ix * distance, dz = iz * distance;
    const steps = Math.max(1, Math.ceil(distance / 0.2));
    let pen = walkerPenetration(player.position.x, player.position.z);   // > 0 only if something already overlaps (e.g. just spawned inside it): then only moves that do not go deeper are allowed
    for (let i = 0; i < steps; i++) {
      const nextX = Math.max(-WORLD_LIM, Math.min(WORLD_LIM, player.position.x + dx / steps));
      const nextZ = Math.max(-WORLD_LIM, Math.min(WORLD_LIM, player.position.z + dz / steps));
      const penX = walkerPenetration(nextX, player.position.z);
      if (penX <= 0 || penX <= pen) { player.position.x = nextX; pen = penX; }
      const penZ = walkerPenetration(player.position.x, nextZ);
      if (penZ <= 0 || penZ <= pen) { player.position.z = nextZ; pen = penZ; }
    }
    player.rotation.y = Math.atan2(dx, dz);
    player.position.y = EXP.heightAt(player.position.x, player.position.z, player.position.y);
    if (body) body.position.y = 1.05 + Math.sin(performance.now() * 0.012) * 0.045;
  }
  pushFromTrains();
  pushFromBuses();   // a bus that drives into a walker / a driven car shoves it clear at once (never the other way round: every screen shows the same bus)

  if (weather === 'Rain') {
    rainGroup.position.set(player.position.x, 0, player.position.z);   // rain box follows the player
    const pos = rainGeo.attributes.position.array;
    for (let i = 0; i < RAIN_COUNT; i++) {
      pos[i * 3 + 1] -= uiDt * 18;
      if (pos[i * 3 + 1] < 0) { pos[i * 3] = (Math.random() - 0.5) * 140; pos[i * 3 + 1] = 35; pos[i * 3 + 2] = (Math.random() - 0.5) * 140; }
    }
    rainGeo.attributes.position.needsUpdate = true;
  }

  updateStreamedChunks();
  pumpChunks(IS_MOBILE ? 3 : 6, 1);
  busSystem.update();
  taxiSys?.update(frameDt);   // taxis drive, the passenger rides with his taxi
  updateTrafficLights();
  updateCamera();
  if (EXP.heightAt) { forEachSolidCar(player.position.x, player.position.z, 300, activeVehicle, tiltCar); if (activeVehicle) tiltCar(activeVehicle); }
  if (!contextLost) renderer.render(scene, camera);
}

// ============================================================================
// SHARED ONLINE WORLD: start when a player is signed in, stop when they sign out
// ============================================================================
function netLocal() {
  const car = activeVehicle || null;   // showroom test drives are broadcast as well (as a temporary car)
  return {
    x: player.position.x, z: player.position.z, yaw: player.rotation.y, anim: car || taxiRiding() ? 0 : netAnim, appearance: { ...avatarSettings },
    hide: taxiRiding(),   // sitting in a LagTaxi: other screens do not draw him standing in the road
    b: ride ? [ride.routeId, ride.m, Math.round(ride.lx * 10), Math.round(ride.lz * 10), Math.round(ride.rel * 100)] : null,   // passenger: bus + place inside it (so every screen puts him inside the same bus)
    car: car && car.display ? { id: 'td-' + (window.tilGetUserId?.() || ''), x: car.root.position.x, z: car.root.position.z, yaw: car.root.rotation.y, v: vehicleSpeed, steer: vehSteer, head: headlightsOn, brake: vehBraking, sg: signalMode,
                 name: car.name, color: car.color, cat: car.catalogue?.id, owner: null, td: 1, dsp: car.id } : car ? { id: car.id, x: car.root.position.x, z: car.root.position.z, yaw: car.root.rotation.y, v: vehicleSpeed, steer: vehSteer, head: headlightsOn, brake: vehBraking, sg: signalMode,
                 name: car.name, color: car.color, cat: car.catalogId, owner: car.ownerId } : null
  };
}
mp = createMultiplayer({
  THREE, scene,
  getLocal: netLocal,
  getUserId: () => window.tilGetUserId?.() || null,
  getActiveCar: () => activeVehicle,
  ridePlace: (b, out) => ridePlaceRemote(b, out),
  busDynOut: () => busSysRef ? busSysRef.dynOut() : null,
  busDynIn: (l, u) => busSysRef && busSysRef.dynIn(l, u),
  getCar: id => parkedVehicles.find(c => c.id === id) || null,
  createWorldCar, pruneWorldCars, applyRemoteCar, carRestY, createRemoteAvatar, removeTempCar, setDisplayRemote,
  realAvatarLimit: IS_MOBILE ? { max: 4, dist: 110 } : { max: 10, dist: 220 }   // how many other players get the full character model at once
});
{
  const syncWorld = () => { const id = window.tilGetUserId?.(); if (id) setTimeout(() => { if (window.tilGetUserId?.() === id) mp.start(id); }, 1500); else mp.stop(); };
  window.addEventListener('til-player-data-loaded', syncWorld);
  syncWorld();
}

updateStreamedChunks(true);
pumpChunks(0, 30);       // first jobs immediately, the rest are spread across frames
setDay();
updateCamera();
// ---- BRT buses: planned in the background (a few ms per frame), then drawn for every player from the shared clock
// ---- the bus driver's centre screen: the city map round the bus, turned so the way the bus is heading is always UP, with this line's route, its stops and the bus's live position
const cabRouteCache = new Map();
function cabRouteInfo(routeId) {
  let r = cabRouteCache.get(routeId);
  if (!r) {
    const line = busSysRef.transitLines().find(l => l.id === routeId), col = line ? line.color : 0x3b82f6;
    r = { path: busSysRef.routePath(routeId, 0, 0, 24), color: typeof col === 'number' ? '#' + col.toString(16).padStart(6, '0') : String(col), stops: line ? line.stops : [] };
    cabRouteCache.set(routeId, r);
  }
  return r;
}
function drawCabMap(c, W, H, p) {
  const S = 0.78, ax = W / 2, ay = H * 0.72, R = 480, ri = cabRouteInfo(p.routeId);
  c.setTransform(1, 0, 0, 1, 0, 0); c.setLineDash([]); c.globalAlpha = 1;
  c.fillStyle = '#0e151c'; c.fillRect(0, 0, W, H);
  c.save(); c.translate(ax, ay); c.rotate(p.yaw + Math.PI); c.scale(S, S); c.translate(-p.x, -p.z);   // the bus is at the anchor, its heading points up the screen
  const x0 = p.x - R, x1 = p.x + R, z0 = p.z - R, z1 = p.z + R;
  const kx0 = Math.max(-24, Math.ceil(x0 / ROAD_SPACING)), kx1 = Math.min(24, Math.floor(x1 / ROAD_SPACING)), kz0 = Math.max(-24, Math.ceil(z0 / ROAD_SPACING)), kz1 = Math.min(24, Math.floor(z1 / ROAD_SPACING));
  for (const pass of [0, 1]) {                                                                  // 0: road edges, 1: road surface
    c.fillStyle = pass ? '#2c3640' : '#52606c'; const e = pass ? 0 : 2.5 / S;
    for (let k = kx0; k <= kx1; k++) { const g = k * ROAD_SPACING; for (const [a, b] of roadRuns('x', k, z0, z1)) c.fillRect(g - aveHalfG(g) - e, a - e, 2 * aveHalfG(g) + 2 * e, b - a + 2 * e); }
    for (let k = kz0; k <= kz1; k++) { const g = k * ROAD_SPACING; for (const [a, b] of roadRuns('z', k, x0, x1)) c.fillRect(a - e, g - aveHalfG(g) - e, b - a + 2 * e, 2 * aveHalfG(g) + 2 * e); }
  }
  c.strokeStyle = 'rgba(190,200,210,.35)'; c.lineWidth = 1.4 / S;                                // road centre lines
  for (let k = kx0; k <= kx1; k++) { const g = k * ROAD_SPACING; for (const [a, b] of roadRuns('x', k, z0, z1)) { c.beginPath(); c.moveTo(g, a); c.lineTo(g, b); c.stroke(); } }
  for (let k = kz0; k <= kz1; k++) { const g = k * ROAD_SPACING; for (const [a, b] of roadRuns('z', k, x0, x1)) { c.beginPath(); c.moveTo(a, g); c.lineTo(b, g); c.stroke(); } }
  const path = ri.path;                                                                        // this line's whole route
  if (path.length > 1) {
    c.lineCap = c.lineJoin = 'round'; c.strokeStyle = ri.color; c.globalAlpha = 0.95; c.lineWidth = 9; c.beginPath(); let pen = false;
    for (const [x, z] of path) { if (Math.abs(x - p.x) > R || Math.abs(z - p.z) > R) { pen = false; continue; } if (pen) c.lineTo(x, z); else { c.moveTo(x, z); pen = true; } }
    c.stroke(); c.globalAlpha = 1;
  }
  const nx = busSysRef.nextStop(p.routeId, p.m);
  ri.stops.forEach((s, i) => {
    if (Math.abs(s.x - p.x) > R || Math.abs(s.z - p.z) > R) return;
    const next = nx && nx.nextIndex === i;
    c.fillStyle = next ? '#35e07a' : '#ffffff'; c.strokeStyle = '#0e151c'; c.lineWidth = 2.5; c.beginPath(); c.arc(s.x, s.z, next ? 12 : 7.5, 0, 6.283); c.fill(); c.stroke();
  });
  c.restore();
  // the bus itself (always at the anchor, pointing up) with a soft ring
  c.fillStyle = 'rgba(80,170,255,.18)'; c.beginPath(); c.arc(ax, ay, 24, 0, 6.283); c.fill();
  c.fillStyle = '#ffffff'; c.strokeStyle = '#0b66d9'; c.lineWidth = 3; c.beginPath(); c.moveTo(ax, ay - 17); c.lineTo(ax + 11, ay + 12); c.lineTo(ax, ay + 6); c.lineTo(ax - 11, ay + 12); c.closePath(); c.fill(); c.stroke();
  // compass: N turns round as the bus turns
  const a = p.yaw + Math.PI, cx = W - 30, cy = 30;
  c.fillStyle = 'rgba(8,14,20,.8)'; c.beginPath(); c.arc(cx, cy, 20, 0, 6.283); c.fill(); c.strokeStyle = 'rgba(255,255,255,.4)'; c.lineWidth = 1.5; c.stroke();
  c.fillStyle = '#ff5a4f'; c.font = 'bold 15px system-ui, sans-serif'; c.textAlign = 'center'; c.textBaseline = 'middle'; c.fillText('N', cx + Math.sin(a) * 11, cy - Math.cos(a) * 11);
  // top bar: line + next stop + time to it
  c.fillStyle = 'rgba(8,14,20,.82)'; c.fillRect(0, 0, W - 62, 44);
  c.fillStyle = ri.color; c.fillRect(0, 0, 8, 44);
  c.fillStyle = '#ffffff'; c.textAlign = 'left'; c.font = 'bold 17px system-ui, sans-serif'; c.fillText('BUS ' + p.routeId, 18, 14);
  if (nx) {
    const nm = brtStopName(nx.next); c.font = '600 15px system-ui, sans-serif'; c.fillStyle = '#9eeeff';
    let t = 'Next: ' + nm; while (c.measureText(t).width > W - 150 && t.length > 8) t = t.slice(0, -2); c.fillText(t + (t.length < ('Next: ' + nm).length ? '…' : ''), 18, 33);
    c.textAlign = 'right'; c.fillStyle = '#35e07a'; c.font = 'bold 17px system-ui, sans-serif'; c.fillText(Math.max(0, Math.round(nx.inSec)) + ' s · ' + LT.fmt12(LT.nowMs() + nx.inSec * 1000, true), W - 70, 14);
    if (Math.abs(nx.late) >= 5) { c.fillStyle = '#ffb020'; c.font = 'bold 13px system-ui, sans-serif'; c.fillText(Math.round(Math.abs(nx.late)) + (nx.late > 0 ? ' s late' : ' s early'), W - 70, 33); }
  }
}
// height of the bridge / flyover a vehicle at (x, z) heading yaw is driving ON (0 = ground): its own road only, same direction (within ~8 degrees) and inside the deck width
const deckRide = createDeckRide({ D: EXPD, U: UNDER, sampleAt }), busFit = {};
const BUS_AXLES = () => ({ rear: -3.3 * BUS_LEN * BUS_SC, front: 4.3 * BUS_LEN * BUS_SC, half: BUS_DIMENSIONS.length / 2 * BUS_SC });
let busAxles = null;
// A bus on a timetable follows the decks of its own line (deck-ride.js). Anything else: the deck it lines up with (within ~14 degrees), inside the deck width.
function busDeckY(x, z, yaw, route) {
  if (route) return deckRide.heightAt(x, z, yaw, route);
  let h = 0; const sn = Math.sin(yaw), cs = Math.cos(yaw);
  for (const d of EXPD.decksAt(x, z) || []) {
    const aligned = Math.abs(sn * d.sp.dx + cs * d.sp.dz) > 0.97;
    if (!d.sp.tram && aligned && Math.abs(d.o) < (d.sp.info?.hw ?? 12) + 3 && d.y > h) h = d.y;
  }
  return h || -UNDER.depthAt(x, z);
}
// a parked car: also stays on a deck when it stands across it, wherever there is no room for it to be underneath (a low deck, or water below)
function carDeckY(x, z, yaw) {
  const h = busDeckY(x, z, yaw); if (h > 0) return h;
  let top = 0;
  for (const d of EXPD.decksAt(x, z) || []) {
    const river = EXPD.riverQuery(x, z);
    if (!d.sp.tram && d.y > top && Math.abs(d.o) < d.sp.hwid - 2 && (d.y < 9 || (river && river.sd < 0))) top = d.y;
  }
  return top || h;
}
// height for a car that somebody else is moving: it follows the ramps from where it was a moment ago
function carRestY(root, x, z, yaw) {
  const u = root.userData, m = u.deckAt;
  const h = m && Math.hypot(m.x - x, m.z - z) < 12 ? EXP.heightAt(x, z, m.h) : carDeckY(x, z, yaw);
  u.deckAt = { x, z, h }; return 0.3 + h;
}
function busBlockedBy(o) {   // anything a bus must not drive into: the player (on foot / in his car), other players, parked and remote cars - at the bus's own height (a car parked under a bridge is no obstacle on the bridge)
  const by = busDeckY(o.x, o.z, o.yaw), same = y => Math.abs((y || 0) - by) < 2.5;
  if (!ride && !taxiRiding() && same(player.position.y)) {
    if (activeVehicle) { if (obbVsObb(o, { x: player.position.x, z: player.position.z, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L, yaw: player.rotation.y }, 0)) return true; }
    else if (circleVsObb(player.position.x, player.position.z, WALKER_R, o, 0) > 0) return true;
  }
  if (mp) for (const w of mp.walkers()) if (same(w.y) && circleVsObb(w.x, w.z, w.r, o, 0) > 0) return true;
  let hit = false;
  forEachSolidCar(o.x, o.z, o.hl + 12, activeVehicle, v => { if (!hit && same(v.root.position.y) && obbVsObb(o, carObb(v), 0)) hit = true; });
  return hit;
}
function busSpotClear(x, z, fx, fz) {   // room for a whole bus beside the road? (fixed data only, so every player gets the same answer)
  for (let along = -20; along <= 20; along += 8) for (let side = -5; side <= 5; side += 5) {
    const px = x + fx * along - fz * side, pz = z + fz * along + fx * side;
    if (Math.abs(px) <= 5250 && Math.abs(pz) <= 5250) {
      const h = infillAt(Math.floor(px / ROAD_SPACING), Math.floor(pz / ROAD_SPACING)); if (h && px > h.minX && px < h.maxX && pz > h.minZ && pz < h.maxZ) return false;
      for (const b of detailGrid.get(Math.floor(px / CELL) + ',' + Math.floor(pz / CELL)) || []) if (px > b.minX && px < b.maxX && pz > b.minZ && pz < b.maxZ) return false;
      const gx = Math.round(px / ROAD_SPACING) * ROAD_SPACING, gz = Math.round(pz / ROAD_SPACING) * ROAD_SPACING;
      if (Math.abs(px - gx) < aveHalfG(gx) && Math.abs(pz - gz) < aveHalfG(gz)) return false;
    } else if (EXPD.onRoad(px, pz, 0) || EXPD.decksAt(px, pz) || EXPD.seaDepth(px, pz) > 0 || EXPD.tramDist(px, pz) < EXPD.TRAM.HALF + 4 || EXPD.buildingAt(px, pz, 1)) return false;
  }
  return true;
}
const busSystem = createBusSystem({
  clearAt: busSpotClear,
  scene, now: () => tilFrameT, player, IS_MOBILE, VEHICLE_SCALE,
  selfUid: () => String(mp?.uid?.() ?? window.tilGetUserId?.() ?? ''),
  blockedBy: o => busBlockedBy(o),   // is a walker / car in this box? (the bus brakes, goes round, pushes)
  drawCabMap: (c, W, H, p) => drawCabMap(c, W, H, p),   // the driver's centre screen: city map, heading up
  makeDriverModel: () => makeBusDriverModel(), freeDriverModel: m => freeBusDriverModel(m),   // the bus driver is the player's own character model in a uniform
  isDark: () => darkness() > 0.2,   // dusk / night: headlights on
  S: ROAD_SPACING, HALF: AVE_HALF, LANE: AVE_HALF - 6, hAt: aveHalfG,                                    // buses use the kerb lane (the one with the BUS legend)
  blockOpen: segOpen, armOpen, stopAt: (axis, gi, c) => furnBlock(axis, gi, c).stop, tl: t => tlStates(t),
  tramRed: (x, z) => !!EXP.tramActive?.(EXP.tramCrossingAt?.(x, z)),            // a tram near a junction turns every lamp there red
  routeEnds: r => brtRouteEnds(r),                                                      // front board: street of the first stop <-> street of the last stop
  stopLocations: () => { const o = []; for (const axis of ['x', 'z']) for (let gI = -24; gI <= 24; gI++) for (let c = -24; c <= 23; c++) if (segOpen(axis, gI, c) && furnBlock(axis, gI, c).stop != null) o.push(axis + ',' + gI + ',' + c); return o; },
  deckY: (x, z, yaw, route) => busDeckY(x, z, yaw, route),   // only the bridge on its own road
  fitBus: (x, z, yaw, route) => deckRide.fit(x, z, yaw, route, busAxles || (busAxles = BUS_AXLES()), busFit),
  onRouteReady: () => { brtBuildLegend(); brtNoticeSoon(); buildNewCityLines(busSystem, newCityBusCtx); }
});
busSysRef = busSystem;
// half width of the new-city road whose centre line passes through (x, z); used by LagTaxi so it never leaves the asphalt
const slantHalfCache = new Map();
function slantHalfAt(x, z) {
  let best = null, bd = 1e9;
  const ci = Math.floor(x / EXPD.CS), cj = Math.floor(z / EXPD.CS);
  for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
    const key = i + ',' + j; let n = slantHalfCache.get(key);
    if (!n) { slantHalfCache.set(key, n = EXPD.network(i, j).segs); if (slantHalfCache.size > 120) slantHalfCache.delete(slantHalfCache.keys().next().value); }
    for (const s of n) {
      const u = Math.max(0, Math.min(s.len, (x - s.ax) * s.dx + (z - s.az) * s.dz)), d = Math.hypot(x - s.ax - s.dx * u, z - s.az - s.dz * u);
      if (d < bd) { bd = d; best = s; }
    }
  }
  return best && bd < best.info.hw ? best.info.hw : 24;
}
const newCityBusCtx = {
  env: { tl: t => tlStates(t), armOpen },                                               // old-city junctions on a new-city line
  ringSignals: () => EXP.ringSignalJunctions(),
  path: (x1, z1, x2, z2) => getWorldGraph().route([x1, z1], { x: x2, z: z2 }, () => [], () => false)?.pts.slice(1, -1),
  halfAt: (x, z) => {
    if (Math.max(Math.abs(x), Math.abs(z)) <= 5250) { const onX = Math.abs(x - Math.round(x / ROAD_SPACING) * ROAD_SPACING) < 1; return aveHalfG(Math.round((onX ? x : z) / ROAD_SPACING) * ROAD_SPACING); }
    const k = Math.round(z / EXPD.DZ), m = Math.round(x / EXPD.HW_STEP);
    if (Math.abs(x - m * EXPD.HW_STEP) < 1) return EXPD.lineInfo('X', m).hw;
    if (Math.abs(z - k * EXPD.DZ) < 1) return EXPD.lineInfo('H', k).hw;
    return slantHalfAt(x, z);   // the other new-city streets: ask the road network for the real width
  },
  oldStop: (x, z) => {
    const S = ROAD_SPACING;
    for (const [axis, g, q] of [['x', x, z], ['z', z, x]]) {
      const gi = Math.round(g / S), c = Math.floor(q / S); if (Math.abs(g - gi * S) > 1 || !segOpen(axis, gi, c)) continue;
      const at = furnBlock(axis, gi, c).stop; if (at == null || Math.abs(at - q) > 10) continue;
      return { x: axis === 'x' ? g : at, z: axis === 'x' ? at : g, dx: axis === 'x' ? 0 : 1, dz: axis === 'x' ? 1 : 0, axis, gi, c };
    }
    return null;
  },
  streetAt: (x, z) => streetAtPoint(x, z),
  onAdded: () => brtBuildLegend(),
  playerPos: () => player.position,
  onDone: () => brtBuildLegend()
};
// ============================================================================
// LAGTAXI + PHONE
// ============================================================================
{
  const faceAlong = yaw => { if (cameraMode === 1 || cameraMode === 3) { lookAngle = yaw + Math.PI; lookPitch = 0.12; } else chaseCamBehind(yaw); };
  taxiSys = createTaxiSystem({
    THREE, scene, player, VEHICLE_SCALE, IS_MOBILE, HALF_W: VEHICLE_HALF_W, HALF_L: VEHICLE_HALF_L,
    nowSec: () => tilFrameT,
    getUserId: () => window.tilGetUserId?.() || null,
    ready: () => busSystem.routes.size > 0,   // after the buses are planned, so the two never compete while the game is loading
    graph: () => getWorldGraph().raw,
    halfAt: (x, z) => Math.abs(Math.max(Math.abs(x), Math.abs(z)) - 5350) < 30 ? 24 : newCityBusCtx.halfAt(x, z),
    lights: { S: ROAD_SPACING, armOpen, tlStates, D: EXPD, ringJunctions: () => EXP.ringSignalJunctions(), tramRed: (x, z) => !!EXP.tramActive?.(EXP.tramCrossingAt?.(x, z)) },
    busy: () => !!(activeVehicle || ride),
    toast, faceAlong, turnView: d => { lookAngle += d; }, cameraMode: () => cameraMode, sigLit,
    isDark: () => darkness() > 0.2,
    deckY: (x, z, yaw) => busDeckY(x, z, yaw),
    heightAt: (x, z, y) => EXP.heightAt(x, z, y),   // a moving taxi follows ramps like a car: it never jumps to a bridge overhead
    innerAt: (x, z) => {   // half width of the tram strip or raised median in the middle of the road
      if (Math.max(Math.abs(x), Math.abs(z)) <= 5250) { const onX = Math.abs(x - Math.round(x / ROAD_SPACING) * ROAD_SPACING) < 1; return stripG(Math.round((onX ? x : z) / ROAD_SPACING) * ROAD_SPACING); }
      const k = Math.round(z / EXPD.DZ), m = Math.round(x / EXPD.HW_STEP);
      return (Math.abs(x - m * EXPD.HW_STEP) < 1 ? EXPD.lineInfo('X', m).med : Math.abs(z - k * EXPD.DZ) < 1 ? EXPD.lineInfo('H', k).med : 0) / 2 || 0;
    },
    walkable: (x, z) => walkerPenetration(x, z) <= 0,
    obstaclesNear: (x, z, rad, level) => {   // everything a taxi must not drive into (other taxis are added by the taxi code)
      const list = [], same = y => Math.abs((y || 0) - level) < 4;
      forEachSolidCar(x, z, rad, null, v => { if (!v.isTaxi && same(v.root.position.y - 0.3)) list.push(carObb(v)); });
      busSystem.forEachBox(x, z, rad, q => { if (same(q.y)) list.push(q); });
      for (const w of mp?.walkers() || []) if (Math.abs(w.x - x) < rad && Math.abs(w.z - z) < rad) list.push({ x: w.x, z: w.z, yaw: 0, hw: w.r, hl: w.r });
      if (!taxiRiding() && !ride && !activeVehicle) list.push({ x: player.position.x, z: player.position.z, yaw: 0, hw: WALKER_R, hl: WALKER_R });
      else if (activeVehicle) list.push({ x: player.position.x, z: player.position.z, yaw: player.rotation.y, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L });
      return list;
    }
  });
  window.tilTaxi = taxiSys;
  createPhone({
    taxi: taxiSys,
    getUserId: () => window.tilGetUserId?.() || null,
    playerXZ: () => [player.position.x, player.position.z],
    hereName: () => streetAtPoint(player.position.x, player.position.z),
    roads: () => getWorldGraph().raw,
    // the city map's own address search, nearest to the player first
    search: q => withMapView(() => mapSearchItems(q)),
    choose: item => withMapView(() => {
      mapGoSearch(item);
      const dest = mapSelDest && { name: mapSelDest.name, x: mapSelDest.x, z: mapSelDest.z };
      const note = String(mapSelected?.s?.sub || '');
      mapShowCard(null);
      return dest && { ...dest, note: /does not exist|No buildings/.test(note) ? note : '' };
    })
  });
  function withMapView(fn) {   // borrow the map's search without disturbing what the player had on the map
    const keep = { ...mapView }, text = mapSearchEl.value, list = mapResultsEl.style.display;
    mapView.cx = player.position.x; mapView.cz = player.position.z;
    try { return fn(); }
    finally { mapSearchEl.value = text; mapResultsEl.style.display = list; mapSetFollow(keep.follow); Object.assign(mapView, keep); mapDirty = true; }
  }
}

// ============================================================================
// RIDING A BUS: board at a stop while the doors are open, walk about inside, get off at the next stop.
//  * Everything about the bus (where it is, when its doors open) comes from the shared Lagos clock, so a passenger is inside the same bus on every screen.
//  * A passenger is stored in the bus's own frame (ride.lx across, ride.lz along); his world position is rebuilt from the bus's pose every frame.
//  * Other players receive [route, bus, lx, lz, facing] and do the same (multiplayer.js), so nobody sees a passenger lag behind the bus.
// ============================================================================
const BUS_SC = busSystem.SCALE;                         // buses are 1.2 x the car scale
const RIDE_Y = busSystem.FLOOR_Y + 0.2;                  // feet on the bus floor (the world ground slab top is y = -0.2 below the player origin)
const RIDE_BOX = { x0: BUS_INTERIOR.xMin * BUS_SC + WALKER_R, x1: BUS_INTERIOR.xMax * BUS_SC - WALKER_R, z0: BUS_INTERIOR.zMin * BUS_SC + WALKER_R, z1: BUS_INTERIOR.zMax * BUS_SC - WALKER_R };
const rideTmp = {}, rideW = {};
const wrapPi = a => ((a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
function brtStopName(st) { return st.axis === 'n' ? streetAtPoint(st.gi, st.c) : streetName(st.axis, st.gi, st.c + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0); }
function boardBus(b) {
  if (ride || activeVehicle || taxiRiding() || !b) return;
  const bp = busSystem.getBusPose(b.routeId, b.m, {});
  if (!bp || !bp.atStop || bp.doorOpen < 0.2) { toast('The bus doors are closed. Board while they are open at a stop.'); return; }
  ride = { routeId: b.routeId, m: b.m, lx: BUS_EYE.x, lz: BUS_EYE.z, rel: wrapPi(player.rotation.y - bp.yaw), prevYaw: bp.yaw };
  busSystem.setRider(b.routeId, b.m);
  player.position.y = RIDE_Y + bp.y;
  if (typeof navOnBoard === 'function') navOnBoard(b);
  ride.prevCam = cameraMode; setCameraMode(1);          // eye camera inside the bus
  lookAngle = bp.yaw + Math.PI + BUS_EYE.yaw; lookPitch = BUS_EYE.pitch; ride.rel = 0;   // default view (drag to look around)
  delete camAdj['1b'];   // every boarding starts from exactly the default view
  toast('You boarded BUS ' + b.routeId + '. Walk about freely · camera button changes view · press E to exit at a stop.');
  updateBusUi();
}
function rideStep(dt, forward, side, moving, running) {
  const bp = busSystem.getBusPose(ride.routeId, ride.m, rideTmp);
  if (!bp) { rideAbort(); return; }
  if (moving) {                                                       // same camera-relative input as on foot, then into the bus's frame
    let ix = -Math.sin(lookAngle) * forward + Math.cos(lookAngle) * side, iz = -Math.cos(lookAngle) * forward - Math.sin(lookAngle) * side;
    const len = Math.hypot(ix, iz) || 1; ix /= len; iz /= len;
    const d = (running ? 5.0 : 2.3) * dt, sn = Math.sin(bp.yaw), cs = Math.cos(bp.yaw);
    ride.lx = clampN(ride.lx + (ix * cs - iz * sn) * d, RIDE_BOX.x0, RIDE_BOX.x1);
    ride.lz = clampN(ride.lz + (ix * sn + iz * cs) * d, RIDE_BOX.z0, RIDE_BOX.z1);
    ride.rel = wrapPi(Math.atan2(ix, iz) - bp.yaw);
    if (body) body.position.y = 1.05 + Math.sin(performance.now() * 0.012) * 0.045;
  }
  busSystem.localToWorld(bp, ride.lx, ride.lz, rideW);
  player.position.set(rideW.x, RIDE_Y + bp.y + bp.slope * ride.lz, rideW.z);
  player.rotation.y = bp.yaw + ride.rel;
  lookAngle += wrapPi(bp.yaw - ride.prevYaw); ride.prevYaw = bp.yaw;   // the view turns with the bus, like sitting in it
}
function rideAbort() { ride = null; busSystem.setRider(null); player.visible = true; player.position.y = 0; updateBusUi(); }
function alightBus() {
  if (!ride) return;
  const bp = busSystem.getBusPose(ride.routeId, ride.m, {});
  if (!bp) { rideAbort(); return; }
  if (!bp.atStop || bp.doorOpen < 0.2) { toast('The doors are closed. You can get off only while the bus is stopped at a stop.'); return; }
  const was = ride; ride = null; busSystem.setRider(null); player.visible = true;   // out of the ride first: the bus is solid again for the walk test below
  const near = Math.abs(was.lz / BUS_SC - BUS_DOOR_Z[0]) <= Math.abs(was.lz / BUS_SC - BUS_DOOR_Z[1]) ? [0, 1] : [1, 0], w = {};
  let placed = false;
  for (const di of near) for (const out of [3, 5, 8, 12]) {
    busSystem.localToWorld(bp, -(busSystem.HW_U + out), BUS_DOOR_Z[di] * BUS_SC, w);
    if (walkerPenetration(w.x, w.z) <= 0) { player.position.set(w.x, 0, w.z); player.rotation.y = bp.yaw - Math.PI / 2; placed = true; break; }
  }
  if (!placed) { busSystem.localToWorld(bp, -(busSystem.HW_U + 3), BUS_DOOR_Z[near[0]] * BUS_SC, w); player.position.set(w.x, bp.y, w.z); }
  player.position.y = 0;
  if (was.prevCam != null) setCameraMode(was.prevCam);   // back to the camera he used before boarding
  if (typeof navOnAlight === 'function') navOnAlight(was);
  toast('You got off BUS ' + was.routeId + '.');
  updateBusUi();
}
function busInteract() {   // the E key: get off, board, or (false) fall through to the car code
  if (ride) { alightBus(); return true; }
  if (activeVehicle) return false;
  const b = busSystem.boardable(player.position.x, player.position.z);
  if (b) { boardBus(b); return true; }
  return false;
}
function pushFromTrains() {   // a train that runs into a walker / driven car shoves it clear
  if (ride || taxiRiding()) return;
  let x = player.position.x, z = player.position.z, hit = false;
  for (const q of trainBoxes()) {
    if (activeVehicle) { const mt = obbMtv({ x, z, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L, yaw: player.rotation.y }, q, 0); if (mt) { x += mt.dx; z += mt.dz; hit = true; } }
    else { const pp = pushCircleSideways(x, z, WALKER_R, q); if (pp) { x = pp.x; z = pp.z; hit = true; } }
  }
  if (!hit) return;
  player.position.x = x; player.position.z = z;
  if (activeVehicle) { vehicleSpeed *= 0.4; activeVehicle.root.position.set(x, 0.3 + player.position.y, z); }
}
function pushFromBuses() {
  if (ride || taxiRiding() || !busSysRef) return;
  if (activeVehicle) {
    const o = { x: player.position.x, z: player.position.z, hw: VEHICLE_HALF_W, hl: VEHICLE_HALF_L, yaw: player.rotation.y };
    let hit = false;
    busSysRef.forEachBox(o.x, o.z, 40, q => { if (!sameLevel(q)) return; const mt = obbMtv(o, q, 0); if (mt) { o.x += mt.dx; o.z += mt.dz; hit = true; } });
    if (hit) { player.position.x = o.x; player.position.z = o.z; vehicleSpeed *= 0.4; activeVehicle.root.position.set(o.x, 0.3 + player.position.y, o.z); }
  } else {
    let x = player.position.x, z = player.position.z, hit = false;
    busSysRef.forEachBox(x, z, 8, q => { if (!sameLevel(q)) return; const pp = pushCircleSideways(x, z, WALKER_R, q); if (pp) { x = pp.x; z = pp.z; hit = true; } });
    if (hit) { player.position.x = x; player.position.z = z; }
  }
}
function ridePlaceRemote(b, out) {   // another player's passenger packet -> where to draw him (inside the bus, on this screen's bus)
  const bp = busSystem.getBusPose(b[0], b[1], rideTmp); if (!bp) return false;
  busSystem.localToWorld(bp, b[2] / 10, b[3] / 10, rideW);
  out.x = rideW.x; out.z = rideW.z; out.y = RIDE_Y + bp.y; out.r = bp.yaw + b[4] / 100;
  return true;
}
// ---- the boarding / get-off bar
document.head.insertAdjacentHTML('beforeend', `<style>
#tilBusUi{position:fixed;left:50%;transform:translateX(-50%);bottom:76px;z-index:1501;display:none;align-items:center;gap:10px;max-width:calc(100vw - 20px);box-sizing:border-box;padding:8px 10px 8px 8px;border-radius:16px;background:rgba(10,20,34,.94);color:#fff;border:1px solid rgba(255,255,255,.28);font:600 12px "DM Sans",system-ui,sans-serif;box-shadow:0 6px 22px rgba(0,0,0,.45)}
#tilBusUi.on{display:flex}
body.on-bus .mobile-pad .pad-right{flex-direction:row!important;align-items:flex-end!important}
body.on-bus .mobile-pad .pad-right>div{align-items:flex-end}
#tilBusUi .chip{flex:none;min-width:46px;height:34px;border-radius:9px;display:flex;align-items:center;justify-content:center;font:800 14px "DM Sans",system-ui,sans-serif;color:#fff;border:2px solid #fff;text-shadow:0 1px 2px rgba(0,0,0,.6)}
#tilBusUi .txt{min-width:0}#tilBusUi .txt b{display:block;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}#tilBusUi .txt small{display:block;opacity:.85;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#tilBusUi button{flex:none;border:0;border-radius:12px;padding:11px 14px;background:#1a9e55;color:#fff;font:800 12px "DM Sans",system-ui,sans-serif;cursor:pointer}
#tilBusUi button[disabled]{background:#4a5568;opacity:.8}
</style>`);
const busUiEl = document.createElement('div'); busUiEl.id = 'tilBusUi';
busUiEl.innerHTML = '<div class="chip"></div><div class="txt"><b></b><small></small></div><button type="button"></button>';
document.body.appendChild(busUiEl);
const busUiQ = sel => busUiEl.querySelector(sel);
busUiQ('button').addEventListener('click', () => { if (ride) alightBus(); else { const b = busSystem.boardable(player.position.x, player.position.z); if (b) boardBus(b); } });
const busHex = c => '#' + c.toString(16).padStart(6, '0');
function busToward(routeId, m) { const r = busSystem.routes.get(routeId), g = busSystem.getBus(routeId, m); return r && g && r.ends ? (g.outbound ? r.ends[1] : r.ends[0]) : ''; }
function updateBusUi() {
  document.body.classList.toggle('on-bus', !!ride);   // mobile: the forward button moves down beside the others while riding (see the CSS below)
  let route = null, title = '', info = '', label = '', enabled = true;
  if (ride) {
    route = busSystem.routes.get(ride.routeId);
    const bp = busSystem.getBusPose(ride.routeId, ride.m, {}), ns = busSystem.nextStop(ride.routeId, ride.m);
    title = `BUS ${ride.routeId} → ${busToward(ride.routeId, ride.m)}`;
    if (bp && bp.atStop) { info = `At ${ns && ns.at ? brtStopName(ns.at) : 'the stop'} · doors open ${Math.max(0, Math.ceil(bp.secondsOfDoors))} s`; enabled = bp.doorOpen >= 0.2; label = `E — EXIT (${Math.max(1, Math.ceil(bp.secondsOfDoors))})`; }
    else { info = ns ? `Next stop: ${brtStopName(ns.next)} · ${LT.fmtIn(ns.inSec)} (${LT.fmt12(LT.nowMs() + ns.inSec * 1000)})${trLate(ns.late)}` : 'Riding'; enabled = false; label = 'EXIT AT STOP'; }
  } else if (!activeVehicle && !taxiRiding()) {
    const b = busSystem.boardable(player.position.x, player.position.z);
    if (b) { route = b.route; title = `BUS ${b.routeId} → ${busToward(b.routeId, b.m)}`; info = `Doors open: ${Math.max(0, Math.ceil(b.secondsOfDoors))} s left · bus ${b.m + 1} of ${b.route.fleet}`; label = `E — ENTER (${Math.max(1, Math.ceil(b.secondsOfDoors))})`; }
  }
  busUiEl.classList.toggle('on', !!route);
  if (!route) return;
  const chip = busUiQ('.chip'); chip.textContent = route.id; chip.style.background = busHex(route.color);
  busUiQ('.txt b').textContent = title; busUiQ('.txt small').textContent = info;
  const btn = busUiQ('button'); btn.textContent = label; btn.disabled = !enabled;
}
// ---- "buses are running" notice: waits until the player is inside the city (welcome / login screen gone), stays 20 s, can be closed
document.head.insertAdjacentHTML('beforeend', `<style>
#brtNotice{position:fixed;left:50%;top:72px;transform:translateX(-50%);z-index:400;width:min(540px,calc(100vw - 24px));box-sizing:border-box;padding:10px 38px 10px 14px;border-radius:14px;background:rgba(8,28,18,.93);color:#fff;border:1px solid rgba(120,255,180,.4);font:14px/1.4 "DM Sans",sans-serif;box-shadow:0 8px 24px rgba(0,0,0,.4);display:none}
#brtNotice b.t{display:block;margin-bottom:4px;font-size:15px;color:#9dffc6}
#brtNotice .r{margin:5px 0;padding-left:2px}#brtNotice .c{display:inline-block;width:12px;height:12px;border-radius:50%;margin-right:7px;vertical-align:-1px;border:1px solid #fff}
#brtNotice small{display:block;opacity:.8}#brtNotice button{position:absolute;right:8px;top:6px;border:0;background:transparent;color:#fff;font-size:20px;cursor:pointer;line-height:1}
</style>`);
const brtNoticeEl = document.createElement('div'); brtNoticeEl.id = 'brtNotice'; document.body.appendChild(brtNoticeEl);
let brtNoticeTimer = 0, brtNoticePoll = 0;
function brtRouteEnds(r) {   // street of the first stop <-> street of the stop at the far end of the line (loops: the last stop before the loop closes)
  const nm = st => streetName(st.axis, st.gi, st.c + BLOCK_N >= STREET_SPLIT_BLOCKS ? 1 : 0);
  return [nm(r.stops[0]), nm(r.stops[r.farStop >= 0 ? r.farStop : r.stops.length - 1])];
}
function showBrtNotice(seconds = 20) {
  if (!busSystem.routes.size) { brtNoticeEl.innerHTML = '<b class="t">🚌 BRT buses</b>The buses are still being planned. Try again in a few seconds.<button aria-label="Close">×</button>'; }
  else if (busSystem.routes.size > 3) {
    brtNoticeEl.innerHTML = '<b class="t">🚌 BRT buses are running</b><div class="r"><small>Each line keeps its own fixed timetable and stops 5 seconds with its doors open. Lines near you are ready first; the rest of the city follows while you play.</small></div><small>🗺 Map view → 🚌 Bus lines shows every route in its colour.</small><button aria-label="Close">×</button>';
  } else {
    brtNoticeEl.innerHTML = '<b class="t">🚌 BRT buses are running</b>' + [...busSystem.routes.values()].map(r => {
      const [a, b] = brtRouteEnds(r), hex = '#' + r.color.toString(16).padStart(6, '0');
      return `<div class="r"><span class="c" style="background:${hex}"></span><b>${r.name}</b> · ${r.colorName} · ${r.fleet} buses · ${r.stops.length} stops<small>A bus about every ${+(r.T / r.fleet / 60).toFixed(1)} min at each stop, doors open 5 s · ${a} ⇄ ${b}</small></div>`;
    }).join('') + '<small>Console: tilBuses.toBus(10, 0) takes you next to a bus.</small><button aria-label="Close">×</button>';
  }
  brtNoticeEl.style.display = 'block';
  brtNoticeEl.querySelector('button').onclick = () => { brtNoticeEl.style.display = 'none'; };
  clearTimeout(brtNoticeTimer); brtNoticeTimer = setTimeout(() => { brtNoticeEl.style.display = 'none'; }, seconds * 1000);
}
function brtNoticeSoon() {   // show it as soon as the welcome / login screen is gone, once only (not again after a reload of this tab)
  try { if (sessionStorage.getItem('tilBrtNotice')) return; } catch (_) {}
  clearInterval(brtNoticePoll);
  brtNoticePoll = setInterval(() => {
    const w = document.querySelector('#tilWelcome');
    if (w && getComputedStyle(w).display !== 'none') return;
    clearInterval(brtNoticePoll); showBrtNotice(20); try { sessionStorage.setItem('tilBrtNotice', '1'); } catch (_) {}
  }, 1000);
}
busSystem.info = () => showBrtNotice(30);
// ---- BRT lines on the map: every route in its own colour; pick a route in "Bus lines" to see it alone with its stops
const brtMap = { on: true, sel: 0 };
const brtHex = c => '#' + c.toString(16).padStart(6, '0');
function simplifyLoop(X, Z, N, tol) {   // Douglas-Peucker: the fewest points that stay within `tol` of the real path
  const keep = new Uint8Array(N); keep[0] = keep[N >> 1] = keep[N - 1] = 1;
  const stack = [[0, N >> 1], [N >> 1, N - 1]];
  while (stack.length) {
    const [a, b] = stack.pop(), dx = X[b] - X[a], dz = Z[b] - Z[a], l = Math.hypot(dx, dz) || 1; let far = -1, fd = tol;
    for (let k = a + 1; k < b; k++) { const d = Math.abs((X[k] - X[a]) * dz - (Z[k] - Z[a]) * dx) / l; if (d > fd) { fd = d; far = k; } }
    if (far >= 0) { keep[far] = 1; stack.push([a, far], [far, b]); }
  }
  const out = []; for (let k = 0; k < N; k++) if (keep[k]) out.push(X[k], Z[k]);
  out.push(X[0], Z[0]); return out;
}
function brtPoly(r) {   // the stored path points ARE the line's corners and bends
  if (r.poly) return r.poly; const a = []; for (let k = 0; k < r.X.length; k++) a.push(r.X[k], r.Z[k]); return (r.poly = a); }
function drawBrtLines(ctx, X, Y, S) {          // called from drawCityMap
  const bs = window.tilBuses; if (!brtMap.on || !bs || !bs.routes.size) return;
  const sel = brtMap.sel; if (nav.mini && !sel) return;
  ctx.save(); ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.setLineDash([]);
  for (const r of bs.routes.values()) {
    if (nav.mini && r.id !== sel) continue;
    const pts = brtPoly(r), hi = !sel || r.id === sel, w = hi ? Math.max(2.2, Math.min(7, 7 * S + 1.4)) : 1.6;
    ctx.globalAlpha = hi ? 1 : 0.2; ctx.beginPath();
    for (let i = 0; i < pts.length; i += 2) { if (i) ctx.lineTo(X(pts[i]), Y(pts[i + 1])); else ctx.moveTo(X(pts[i]), Y(pts[i + 1])); }
    if (hi) { ctx.strokeStyle = '#fff'; ctx.lineWidth = w + 3; ctx.stroke(); }
    ctx.strokeStyle = brtHex(r.color); ctx.lineWidth = w; ctx.stroke();
    if (hi && r.color2 !== r.color) { ctx.strokeStyle = brtHex(r.color2); ctx.lineWidth = w * 0.4; ctx.stroke(); }
  }
  if (sel && bs.routes.get(sel)) {              // the chosen route: its stops and number
    const r = bs.routes.get(sel); ctx.globalAlpha = 1;
    for (let k = 0; k < r.stops.length; k++) { const p = bs.stopPosition(sel, k); if (!p) continue; ctx.beginPath(); ctx.arc(X(p.x), Y(p.z), Math.max(3, Math.min(6, 5 * S + 2)), 0, 6.283); ctx.fillStyle = '#fff'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = brtHex(r.color); ctx.stroke(); }
    const p0 = bs.stopPosition(sel, 0); if (p0) { ctx.font = 'bold 12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; const t = 'BUS ' + sel + ' start'; const w = ctx.measureText(t).width + 12; ctx.fillStyle = brtHex(r.color); ctx.fillRect(X(p0.x) - w / 2, Y(p0.z) - 28, w, 18); ctx.fillStyle = '#fff'; ctx.fillText(t, X(p0.x), Y(p0.z) - 19); }
  }
  ctx.restore();
}
document.head.insertAdjacentHTML('beforeend', `<style>
#brtBtn{position:absolute;right:12px;top:62px;z-index:4;border:0;border-radius:18px;padding:8px 13px;background:#138344;color:#fff;font:700 13px "DM Sans",system-ui,sans-serif;cursor:pointer;box-shadow:0 3px 10px rgba(0,0,0,.3)}
#cityMapPanel.mini #brtBtn,#cityMapPanel.mini #brtLegend{display:none!important}
#brtLegend{position:absolute;left:12px;top:70px;bottom:96px;width:min(320px,calc(100% - 90px));overflow:auto;z-index:4;display:none;background:rgba(255,255,255,.97);border-radius:14px;padding:8px;box-shadow:0 6px 22px rgba(0,0,0,.35);font:13px "DM Sans",system-ui,sans-serif;color:#111}
#brtLegend .h{display:flex;gap:6px;margin-bottom:6px}#brtLegend .h button{flex:1;border:1px solid #138344;background:#fff;color:#138344;border-radius:8px;padding:6px;font-weight:700;cursor:pointer}
#brtLegend .row{display:flex;gap:8px;align-items:center;padding:6px;border-radius:8px;cursor:pointer}#brtLegend .row:hover{background:#eef6f0}#brtLegend .row.sel{background:#dff3e6;outline:2px solid #138344}
#brtLegend .chip{flex:none;width:34px;height:22px;border-radius:5px;border:1px solid #0003;overflow:hidden;display:flex;flex-direction:column}#brtLegend .chip i{flex:1}
#brtLegend b{font-size:13px}#brtLegend small{display:block;color:#555;line-height:1.25}
</style>`);
cityMapPanel.insertAdjacentHTML('beforeend', '<button id="brtBtn" type="button" aria-label="Bus lines">🚌 Bus lines</button><div id="brtLegend"></div>');
const brtLegendEl = cityMapPanel.querySelector('#brtLegend');
cityMapPanel.querySelector('#brtBtn').addEventListener('click', () => { brtLegendEl.style.display = brtLegendEl.style.display === 'block' ? 'none' : 'block'; brtBuildLegend(); });
function brtBuildLegend() {
  if (brtLegendEl.style.display !== 'block') return;   // over a thousand rows: only built while the list is open
  const rs = [...busSystem.routes.values()].sort((a, b) => a.id - b.id);
  brtLegendEl.innerHTML = '<div class="h"><button data-a="all">Show all lines</button><button data-a="hide">Hide lines</button></div>' + rs.map(r => {
    const two = r.color2 !== r.color;
    return `<div class="row${brtMap.sel === r.id ? ' sel' : ''}" data-id="${r.id}"><span class="chip"><i style="background:${brtHex(two ? r.color2 : r.color)}"></i><i style="background:${brtHex(r.color)}"></i></span><span><b>BUS ${r.id}</b> · ${r.colorName}<small>${r.ends[0]} ⇄ ${r.ends[1]}</small><small>${r.fleet} buses · ${r.stops.length} stops · bus every ${r.H / 60} min</small></span></div>`;
  }).join('');
}
brtLegendEl.addEventListener('click', e => {
  const btn = e.target.closest('button'), row = e.target.closest('.row');
  if (btn) { brtMap.on = btn.dataset.a !== 'hide'; brtMap.sel = 0; brtLegendEl.querySelectorAll('.row').forEach(x => x.classList.remove('sel')); mapDirty = true; return; }
  if (!row) return;
  const id = +row.dataset.id; brtMap.on = true; brtMap.sel = brtMap.sel === id ? 0 : id;
  brtLegendEl.querySelectorAll('.row').forEach(x => x.classList.toggle('sel', +x.dataset.id === brtMap.sel));
  const rt = brtMap.sel && busSystem.routes.get(id);
  if (rt) {                                            // zoom so the whole route fits
    const pts = brtPoly(rt); let x0 = 1e9, x1 = -1e9, z0 = 1e9, z1 = -1e9;
    for (let i = 0; i < pts.length; i += 2) { x0 = Math.min(x0, pts[i]); x1 = Math.max(x1, pts[i]); z0 = Math.min(z0, pts[i + 1]); z1 = Math.max(z1, pts[i + 1]); }
    mapView.follow = false; mapView.cx = (x0 + x1) / 2; mapView.cz = (z0 + z1) / 2;
    mapView.scale = mapClampScale(Math.min(mapView.scale, 0.85 * Math.min(mapW / Math.max(1, x1 - x0), mapH / Math.max(1, z1 - z0))));
  }
  mapDirty = true;
});
busSystem.start();
// Console helpers for testing:  tilBuses.go(10, 3) -> jump to stop #3 of BUS 10;  tilBuses.describe() -> route facts
window.tilBuses = busSystem;
busSystem.toBus = (routeId = 10, m = 0, front = false, dist = 70) => {   // stand about 70 units behind bus m (or in front of it with front = true) and face it
  const b = busSystem.getBus(routeId, m); if (!b) return 'routes are still being planned, try again in a few seconds';
  const f = front ? dist : -dist, lat = Math.min(30, dist * 0.45), sx = Math.sin(b.yaw), cz = Math.cos(b.yaw);
  player.position.set(b.x + sx * f + cz * lat, 0, b.z + cz * f - sx * lat);
  lookAngle = front ? b.yaw : b.yaw + Math.PI; player.rotation.y = lookAngle;
  return { bus: m, x: Math.round(b.x), z: Math.round(b.z), speed: +b.speed.toFixed(1), atStop: b.atStop };
};
busSystem.go = (routeId = 10, k = 0) => { const p = busSystem.stopPosition(routeId, k); if (!p) return 'routes are still being planned, try again in a few seconds'; player.position.set(p.x, 0, p.z); return p.stop; };
animate();

window.addEventListener('resize', () => {
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
  renderer.setPixelRatio(MAX_DPR * renderScale);
  renderer.setSize(innerWidth, innerHeight);
  updatePixelK(camera, renderer);
});
document.addEventListener('visibilitychange', () => { if (!document.hidden) clock.getDelta(); });
