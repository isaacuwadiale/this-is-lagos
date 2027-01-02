// Procedural Mercedes-Benz GLE Coupe (C167 style) built from lofted cross-sections.
// Units are metres, car sits on y = 0, FRONT of the car points to +Z, width along X.
// Real GLE Coupe: ~4.94 m long, ~2.0 m wide (2.16 with mirrors), ~1.72 m tall, 2.93 m wheelbase.
import * as THREE from 'three';

export const GLE_DIMENSIONS = { length: 4.94, width: 2.16, height: 1.72 };

// Squircle-ish ring: half-width w, from y0 (bottom) to y1 (top), n = squareness (2 = ellipse, 4 = rounded box)
function ringPoints(w, y0, y1, n, N) {
  const pts = [], ym = (y0 + y1) / 2, hh = (y1 - y0) / 2, e = 2 / n;
  for (let i = 0; i < N; i++) {
    const t = (i / N) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
    pts.push([Math.sign(c) * Math.pow(Math.abs(c), e) * w, ym + Math.sign(s) * Math.pow(Math.abs(s), e) * hh]);
  }
  return pts;
}

// stations: [z, halfWidth, yBottom, yTop]; closed at both ends with fan caps
function loft(stations, material, n = 4, N = 40) {
  const pos = [], idx = [];
  for (const [z, w, y0, y1] of stations) for (const [x, y] of ringPoints(w, y0, y1, n, N)) pos.push(x, y, z);
  for (let s = 0; s < stations.length - 1; s++) for (let i = 0; i < N; i++) {
    const a = s * N + i, b = s * N + (i + 1) % N, c = (s + 1) * N + i, d = (s + 1) * N + (i + 1) % N;
    idx.push(a, b, c, b, d, c);
  }
  for (const [si, flip] of [[0, true], [stations.length - 1, false]]) {
    const [z, , y0, y1] = stations[si], ci = pos.length / 3;
    pos.push(0, (y0 + y1) / 2, z);
    for (let i = 0; i < N; i++) { const a = si * N + i, b = si * N + (i + 1) % N; idx.push(...(flip ? [ci, b, a] : [ci, a, b])); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return new THREE.Mesh(g, material);
}

const box = (w, h, d, mat, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat); m.position.set(x, y, z); return m; };


// ---- lamp rig: glowing lamps, visible light beams + road light pool, brake / reverse glow and turn-signal lamps ----
let _glowTex = null;
function glowTexture() {
  if (_glowTex) return _glowTex;
  const cv = document.createElement('canvas'); cv.width = cv.height = 128;
  const c = cv.getContext('2d'), g = c.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)'); g.addColorStop(0.25, 'rgba(255,255,255,0.55)'); g.addColorStop(0.6, 'rgba(255,255,255,0.12)'); g.addColorStop(1, 'rgba(255,255,255,0)');
  c.fillStyle = g; c.fillRect(0, 0, 128, 128);
  _glowTex = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) _glowTex.colorSpace = THREE.SRGBColorSpace;
  return _glowTex;
}
// cfg (car-local metres, +z = front): headX/headY/headZ, tailX/tailY/tailZ, sigX (front + rear corner x), sigFY/sigFZ, sigRY/sigRZ, tailBoxes (add red tail lamps)
export function makeLampRig(root, cfg) {
  const AD = THREE.AdditiveBlending, glow = glowTexture();
  const halo = (color, size, x, y, z) => {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: glow, color, blending: AD, transparent: true, depthWrite: false, toneMapped: false }));
    s.scale.set(size, size, 1); s.position.set(x, y, z); s.visible = false; s.renderOrder = 20; root.add(s); return s;
  };
  const lampBox = (w, h, d, hex, x, y, z) => { const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshBasicMaterial({ color: hex, toneMapped: false })); m.position.set(x, y, z); root.add(m); return m; };
  const heads = [], tails = [], revs = [], sigs = { l: [], r: [] };
  const beamMat = new THREE.MeshBasicMaterial({ vertexColors: true, blending: AD, transparent: true, opacity: 0.104, depthWrite: false, side: THREE.DoubleSide, toneMapped: false });
  const beams = [], pools = [];
  for (const sg of [-1, 1]) {
    // headlight glow + a visible cone of light (fades out along its length)
    heads.push(halo(0xfff2cf, 0.8, sg * cfg.headX, cfg.headY, cfg.headZ + 0.12));
    const geo = new THREE.CylinderGeometry(1.55, 0.04, 15, 24, 1, true), pos = geo.attributes.position, col = [];
    for (let i = 0; i < pos.count; i++) { const k = pos.getY(i) > 0 ? 0 : 1; col.push(1.0 * k, 0.94 * k, 0.74 * k); }   // near end bright, far end black = invisible when additive
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.translate(0, 7.5, 0);                                  // the narrow end is now the pivot point: the beam grows out of the bulb itself
    const cone = new THREE.Mesh(geo, beamMat); cone.rotation.x = Math.PI / 2 + 0.04;
    cone.position.set(sg * cfg.headX, cfg.headY, cfg.headZ + 0.04); cone.visible = false; cone.renderOrder = 19; root.add(cone); beams.push(cone);
  }
  // light pool on the road ahead
  const poolMat = new THREE.MeshBasicMaterial({ map: glow, color: 0xfff0c8, blending: AD, transparent: true, opacity: 0.17, depthWrite: false, toneMapped: false, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 });
  const pool = new THREE.Mesh(new THREE.PlaneGeometry(7.5, 16), poolMat); pool.rotation.x = -Math.PI / 2; pool.position.set(0, 0.04, cfg.headZ + 9); pool.visible = false; pool.renderOrder = 18; root.add(pool);
  // rear: tail lamps (red), brake glow, reverse lamps (white)
  for (const sg of [-1, 1]) {
    if (cfg.tailBoxes) tails.push({ mesh: lampBox(0.34, 0.16, 0.06, 0x5a0a10, sg * cfg.tailX, cfg.tailY, cfg.tailZ) });
    tails.push({ halo: halo(0xff1a1a, 1.0, sg * cfg.tailX, cfg.tailY, cfg.tailZ - 0.12) });
    revs.push(halo(0xffffff, 0.8, sg * (cfg.revX || cfg.tailX + 0.3), cfg.revY || cfg.tailY - 0.3, cfg.tailZ - 0.1));
  }
  // turn signals: amber lamps at the four corners, they blink with the dashboard arrows
  const sigDim = 0x4a2d00, sigLit = 0xffa800;
  for (const [side, sg] of [['l', 1], ['r', -1]]) {          // car-local +x is the driver's left
    for (const [z, y, dz, name] of [[cfg.sigFZ, cfg.sigFY, 0.06, 'f'], [cfg.sigRZ, cfg.sigRY, -0.06, 'r']]) {
      const b = lampBox(0.16, 0.07, 0.05, sigDim, sg * cfg.sigX, y, z + dz); const h = halo(0xff9a00, 0.85, sg * cfg.sigX, y, z + dz * 3);
      sigs[side].push({ b, h });
    }
  }
  return {
    tailMeshes: tails.filter(t => t.mesh).map(t => t.mesh),
    update({ head = false, brake = false, reverse = false, sigL = false, sigR = false } = {}) {
      for (const h of heads) { h.visible = head; h.material.opacity = 0.24; }
      for (const b of beams) b.visible = head;
      pool.visible = head;
      for (const t of tails) {
        if (t.mesh) t.mesh.material.color.setHex(brake ? 0xff2a2a : head ? 0xb0121c : 0x5a0a10);
        if (t.halo) { t.halo.visible = brake || head; t.halo.scale.setScalar(brake ? 1.7 : 0.8); t.halo.material.opacity = brake ? 1 : 0.55; }
      }
      for (const r of revs) r.visible = reverse;
      for (const side of ['l', 'r']) { const on = side === 'l' ? sigL : sigR; for (const s of sigs[side]) { s.b.material.color.setHex(on ? sigLit : sigDim); s.h.visible = on; } }
    }
  };
}

export function makeGLECoupe(color = 0x234f83) {
  const root = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.05, metalness: 0.7 });
  // setOccupant changes these two materials (see-through glass, body cut open), so the night lamps must not swap them for copies
  for (const m of [paint, glass]) m.defines = { ...m.defines, LAMP_OBJECT: '' };
  const black = new THREE.MeshStandardMaterial({ color: 0x0b0c0e, roughness: 0.7, metalness: 0.2 });
  const chrome = new THREE.MeshStandardMaterial({ color: 0xd7dade, roughness: 0.18, metalness: 0.95 });
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xbfc4ca, roughness: 0.25, metalness: 0.9 });
  const tyreMat = new THREE.MeshStandardMaterial({ color: 0x141517, roughness: 0.92 });
  const headMat = new THREE.MeshBasicMaterial({ color: 0x9aa6ad });     // headlights: grey when off, bright white when on
  const tailMat = new THREE.MeshBasicMaterial({ color: 0x5a0a10 });     // tail lights: dark red off, red with lights on, bright red when braking
  const reverseMat = new THREE.MeshBasicMaterial({ color: 0x8a8f94 });  // reverse lamps: white when reversing

  // ---- lower body: bumpers, wide rear haunches, long high bonnet ----
  root.add(loft([
    [-2.47, 0.80, 0.44, 0.98], [-2.38, 0.90, 0.36, 1.08], [-2.00, 0.99, 0.32, 1.16], [-1.20, 1.00, 0.30, 1.13],
    [0.00, 1.00, 0.30, 1.08], [1.00, 0.99, 0.30, 1.06], [1.80, 0.97, 0.31, 1.03], [2.20, 0.94, 0.34, 0.94],
    [2.40, 0.89, 0.40, 0.84], [2.47, 0.82, 0.46, 0.72]
  ], paint, 4.5));

  // ---- coupe cabin: steeply raked windscreen, short roof, long sloping fastback ----
  const cabin = [
    [1.05, 0.80, 1.00, 1.10], [0.85, 0.80, 1.00, 1.27], [0.50, 0.79, 1.00, 1.50], [0.10, 0.78, 1.00, 1.66],
    [-0.40, 0.78, 1.00, 1.71], [-0.90, 0.77, 1.00, 1.64], [-1.40, 0.75, 1.00, 1.46], [-1.85, 0.72, 1.00, 1.27],
    [-2.15, 0.69, 1.00, 1.17]
  ];
  root.add(loft(cabin, glass, 3.2));
  // painted roof panel + fastback spoiler lip riding on top of the glass loft
  root.add(loft([[0.45, 0.70, 1.40, 1.52], [0.10, 0.74, 1.52, 1.68], [-0.40, 0.745, 1.56, 1.725], [-0.90, 0.735, 1.50, 1.665],
                 [-1.40, 0.715, 1.30, 1.485], [-1.85, 0.695, 1.13, 1.30], [-2.18, 0.67, 1.05, 1.19]], paint, 4));
  // B-pillars, C-pillars and door shut lines
  for (const sg of [-1, 1]) {
    root.add(box(0.05, 0.55, 0.14, paint, sg * 0.78, 1.32, -0.35));
    root.add(box(0.04, 0.50, 0.02, black, sg * 1.002, 0.72, 0.45));
    root.add(box(0.04, 0.50, 0.02, black, sg * 1.002, 0.72, -0.60));
    root.add(box(0.05, 0.06, 0.24, chrome, sg * 1.00, 1.04, 0.2));      // door handle strip
    // side window chrome trim
    root.add(box(0.03, 0.025, 2.0, chrome, sg * 0.795, 1.07, -0.55));
  }

  // ---- front: Mercedes grille with star, LED headlight strips, intakes ----
  root.add(box(0.86, 0.22, 0.10, black, 0, 0.56, 2.44));              // lower intake
  root.add(box(0.80, 0.20, 0.22, black, 0, 0.80, 2.385));               // main grille
  for (let i = -3; i <= 3; i++) root.add(box(0.012, 0.18, 0.02, chrome, i * 0.11, 0.80, 2.50)); // grille bars
  const starRing = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 28), chrome); starRing.position.set(0, 0.80, 2.52); root.add(starRing);
  for (let k = 0; k < 3; k++) { const a = Math.PI / 2 + k * (Math.PI * 2 / 3); const r = box(0.014, 0.075, 0.01, chrome, Math.cos(a) * 0.037, 0.80 + Math.sin(a) * 0.037, 2.53); r.rotation.z = a - Math.PI / 2; root.add(r); }
  for (const sg of [-1, 1]) {
    root.add(box(0.36, 0.10, 0.22, black, sg * 0.62, 0.84, 2.385));
    root.add(box(0.32, 0.035, 0.03, headMat, sg * 0.62, 0.855, 2.505));
    root.add(box(0.2, 0.16, 0.10, black, sg * 0.62, 0.56, 2.44));      // corner intake
  }

  // ---- rear: full-width LED light bar, exhaust tips, number plate ----
  root.add(box(1.10, 0.05, 0.08, tailMat, 0, 0.93, -2.465));   // joining light bar
  for (const sg of [-1, 1]) { root.add(box(0.40, 0.18, 0.14, tailMat, sg * 0.66, 0.93, -2.455)); }
  root.add(box(0.52, 0.12, 0.02, new THREE.MeshStandardMaterial({ color: 0xe9edf0 }), 0, 0.72, -2.485));
  for (const sg of [-1, 1]) root.add(box(0.14, 0.07, 0.08, reverseMat, sg * 0.66, 0.62, -2.465));   // reverse lamps
  root.add(box(1.3, 0.12, 0.08, black, 0, 0.46, -2.455));               // rear diffuser
  for (const sg of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 14), chrome); e.rotation.x = Math.PI / 2; e.position.set(sg * 0.55, 0.43, -2.50); root.add(e); }

  // ---- mirrors ----
  for (const sg of [-1, 1]) {
    root.add(box(0.44, 0.05, 0.09, paint, sg * 0.90, 1.03, 0.88));                // mirror arm: runs from inside the door / A-pillar base out to the housing, so it is fixed to the body
    root.add(box(0.10, 0.12, 0.22, paint, sg * 1.115, 1.07, 0.82));               // mirror housing
    root.add(box(0.09, 0.10, 0.012, chrome, sg * 1.115, 1.07, 0.706));            // mirror glass, facing the driver
  }

  // ---- wheels: wide tyres + multi-spoke rims, with dark arch discs behind them ----
  const wheelR = 0.40, wheelW = 0.32;
  const wheels = { spin: [], steer: [], radius: wheelR };   // spin = groups that roll, steer = front pivots that turn left/right
  for (const z of [1.46, -1.46]) for (const sg of [-1, 1]) {
    const arch = new THREE.Mesh(new THREE.CylinderGeometry(0.50, 0.50, 0.04, 28), black); arch.rotation.z = Math.PI / 2; arch.position.set(sg * 0.995, wheelR + 0.02, z); root.add(arch);
    const pivot = new THREE.Group(); pivot.position.set(sg * 0.93, wheelR, z);      // steering pivot (front wheels turn about Y)
    const w = new THREE.Group();                                                   // rolling group (spins about X)
    const tyre = new THREE.Mesh(new THREE.CylinderGeometry(wheelR, wheelR, wheelW, 28), tyreMat); tyre.rotation.z = Math.PI / 2; w.add(tyre);
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.29, 0.29, wheelW + 0.02, 24), rimMat); rim.rotation.z = Math.PI / 2; w.add(rim);
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.07, 0.07, wheelW + 0.05, 12), chrome); hub.rotation.z = Math.PI / 2; w.add(hub);
    for (let k = 0; k < 5; k++) { const sp = box(wheelW + 0.03, 0.04, 0.5, black, 0, 0, 0); sp.rotation.x = (k / 5) * Math.PI; w.add(sp); }
    pivot.add(w); root.add(pivot);
    wheels.spin.push(w); if (z > 0) wheels.steer.push(pivot);
  }
  root.userData.wheels = wheels;

  // lamp control: head (headlights + tail position lights), brake, reverse
  const lampRig = makeLampRig(root, { headX: 0.62, headY: 0.86, headZ: 2.47, tailX: 0.66, tailY: 0.93, tailZ: -2.46, revX: 0.66, revY: 0.62, sigX: 0.80, sigFY: 0.72, sigFZ: 2.42, sigRY: 0.80, sigRZ: -2.46 });
  root.userData.setLights = (o = {}) => {
    const { head = false, brake = false, reverse = false } = o;
    headMat.color.setHex(head ? 0xffffff : 0x9aa6ad);
    tailMat.color.setHex(brake ? 0xff2a2a : head ? 0xb0121c : 0x5a0a10);
    reverseMat.color.setHex(reverse ? 0xffffff : 0x8a8f94);
    lampRig.update(o);
    root.userData.setDash?.(o);       // dashboard indicator arrows
  };

  attachCabin(root, paint, glass, chrome);

  // underbody shadow block so nothing looks hollow from low angles
  root.add(box(1.6, 0.16, 3.2, black, 0, 0.30, 0));
  // The city's asphalt uses a polygon offset that makes it win depth tests at low camera angles and "swallow" the tyre bottoms.
  // Give every car material a stronger offset so the wheels always draw on top of the road.
  root.traverse(o => { const m = o.material; if (m) { m.polygonOffset = true; m.polygonOffsetFactor = -6; m.polygonOffsetUnits = -6; } });
  root.userData.dimensions = GLE_DIMENSIONS;
  return root;
}

// ---- interior: built only while somebody sits in the car, so parked cars stay cheap ----
// Adds root.userData.setOccupant(on, driverView) and root.userData.setSteer(angle). `fit` = { scale, x, y, z } to fit smaller cabins.
export function attachCabin(root, paint, glass, chrome, fit = { scale: 1, x: 0, y: 0, z: 0 }) {
  // Left-hand drive: the driver sits at local x = +0.4 (see game.js camera). Steering wheel turns with the front wheels.
  const cabinDark = new THREE.MeshStandardMaterial({ color: 0x131417, roughness: 0.85, side: THREE.DoubleSide });
  const leather = new THREE.MeshStandardMaterial({ color: 0x15100d, roughness: 0.48, metalness: 0.06 });   // very dark leather
  const liner = new THREE.MeshStandardMaterial({ color: 0x1d1e21, roughness: 0.9, side: THREE.DoubleSide });
  const wheelLeather = new THREE.MeshStandardMaterial({ color: 0x0b0a0a, roughness: 0.5, metalness: 0.05 });   // dark leather
  const stitchMat = new THREE.MeshStandardMaterial({ color: 0xd9c9a4, emissive: 0x3a2f1c, roughness: 0.9 });   // contrast thread
  const stitchGeo = new THREE.BoxGeometry(0.017, 0.0045, 0.004);
  const V3 = (x, y, z) => new THREE.Vector3(x, y, z);
  // stitches: collect little thread dashes along lines (in the space of matrix M), then build ONE instanced mesh
  const stitchLine = (list, M, a, b) => {
    const d = b.clone().sub(a), len = d.length(); d.normalize();
    const q = new THREE.Quaternion().setFromUnitVectors(V3(1, 0, 0), d), n = Math.max(2, Math.floor(len / 0.03));
    for (let i = 0; i < n; i++) list.push(M.clone().multiply(new THREE.Matrix4().compose(a.clone().addScaledVector(d, len * (i + 0.5) / n), q, V3(1, 1, 1))));
  };
  const stitchMesh = (list) => { const m = new THREE.InstancedMesh(stitchGeo, stitchMat, list.length); list.forEach((M, i) => m.setMatrixAt(i, M)); m.instanceMatrix.needsUpdate = true; m.frustumCulled = false; return m; };
  const screenMat = new THREE.MeshBasicMaterial({ color: 0x0f3b57 });
  const markerMat = new THREE.MeshBasicMaterial({ color: 0xd0342c });
  const skin = new THREE.MeshStandardMaterial({ color: 0x8d5a3b, roughness: 0.8 });
  const shirt = new THREE.MeshStandardMaterial({ color: 0x2f5d8a, roughness: 0.9 });
  const trousers = new THREE.MeshStandardMaterial({ color: 0x23262b, roughness: 0.9 });
  const limb = (a, b, r, mat) => {
    const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), len = d.length();
    const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 8), mat);
    m.position.copy(A).addScaledVector(d, 0.5); m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.normalize());
    return m;
  };
  // ---- instrument cluster: tachometer + speedometer face (drawn once on a canvas), live needles and a digital readout ----
  const makeClusterFace = (dialMax = 120) => {
    const cv = document.createElement('canvas'); cv.width = 2048; cv.height = 768;   // drawn at 4x so the figures stay sharp on phones
    const c = cv.getContext('2d'); c.scale(4, 4);
    c.fillStyle = '#02050a'; c.fillRect(0, 0, 512, 192);
    const dial = (cx, cy, r, max, step, minor, fmt, redFrom, title) => {
      const bg = c.createRadialGradient(cx, cy, r * 0.1, cx, cy, r + 8); bg.addColorStop(0, 'rgba(24,78,112,0.70)'); bg.addColorStop(0.75, 'rgba(10,30,46,0.85)'); bg.addColorStop(1, 'rgba(4,10,16,0.95)');
      c.fillStyle = bg; c.beginPath(); c.arc(cx, cy, r + 6, 0, Math.PI * 2); c.fill();
      c.shadowColor = '#46d4ff'; c.shadowBlur = 6; c.strokeStyle = '#8eeaff'; c.lineWidth = 1.5; c.beginPath(); c.arc(cx, cy, r + 6, 0, Math.PI * 2); c.stroke();
      c.textAlign = 'center'; c.textBaseline = 'middle';
      const ticks = []; for (let t = 0; t <= max + 1e-6; t += minor) ticks.push(t);
      if (Math.abs(ticks[ticks.length - 1] - max) > 1e-6) ticks.push(max);   // the scale always ends exactly at the top value
      let lastMajor = -1e9;
      for (const v of ticks) {
        const isEnd = Math.abs(v - max) < 1e-6, major = isEnd || Math.abs(v / step - Math.round(v / step)) < 0.001, a = (v / max * 270 - 135) * Math.PI / 180, red = v >= redFrom;
        const r0 = r - (major ? 10 : 5);
        c.shadowColor = red ? '#ff3a2a' : '#46d4ff'; c.shadowBlur = major ? 3 : 2;
        c.strokeStyle = red ? '#ff6a58' : '#eafcff'; c.lineWidth = major ? 2 : 1.1;
        c.beginPath(); c.moveTo(cx + Math.sin(a) * r0, cy - Math.cos(a) * r0); c.lineTo(cx + Math.sin(a) * (r - 2), cy - Math.cos(a) * (r - 2)); c.stroke();
        if (major && (isEnd || v - lastMajor > 0) && !(isEnd && v - lastMajor < step * 0.45 && lastMajor > -1e8 && Math.abs(v / step - Math.round(v / step)) > 0.001)) {
          lastMajor = v;
          const tx = cx + Math.sin(a) * (r - 22), ty = cy - Math.cos(a) * (r - 22);
          c.font = 'bold 12px "Segoe UI", Arial, sans-serif'; c.fillStyle = red ? '#ffb0a4' : '#f4fdff';
          c.shadowBlur = 4; c.fillText(fmt(v), tx, ty);
        }
      }
      c.shadowColor = '#46d4ff'; c.shadowBlur = 5; c.fillStyle = '#9eeeff'; c.font = 'bold 9px "Segoe UI", Arial, sans-serif'; c.fillText(title, cx, cy + r * 0.45);
      c.shadowBlur = 0;
    };
    let spStep = 0; for (const s of [10, 20, 25, 30, 40, 50, 60, 100]) { if (dialMax % s === 0 && dialMax / s >= 4 && dialMax / s <= 8) { spStep = s; break; } }
    if (!spStep) spStep = dialMax <= 60 ? 10 : dialMax <= 140 ? 20 : 50;
    const spMinor = spStep <= 10 || spStep === 25 ? 5 : 10;
    dial(130, 96, 80, 8, 1, 0.5, v => String(v), 6.5, 'x1000 rpm');
    dial(382, 96, 80, dialMax, spStep, spMinor, v => String(Math.round(v)), 99999, 'km/h');
    const t = new THREE.CanvasTexture(cv); if (THREE.SRGBColorSpace) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 16; return t;
  };
  const ndl = () => { const geo = new THREE.BoxGeometry(0.005, 0.058, 0.003); geo.translate(0, 0.029, 0); return geo; };
  let dashL = null, dashR = null, dashHead = null, dashState = {}, dialMax = 120, faceMat = null;
  const DASH_OFF = 0x0d2a14, DASH_ON = 0x3cff70;
  const applyDash = () => { if (dashL) dashL.material.color.setHex(dashState.sigL ? DASH_ON : DASH_OFF); if (dashR) dashR.material.color.setHex(dashState.sigR ? DASH_ON : DASH_OFF); if (dashHead) dashHead.material.color.setHex(dashState.head ? DASH_ON : DASH_OFF); };
  root.userData.setDash = (o = {}) => { dashState = o; applyDash(); };
  let interior = null, occupied = false, steerSpin = null, steerAngle = 0, speedNeedle = null, tachNeedle = null, digiCtx = null, digiTex = null, lastShown = -1, speedKmh = 0;
  const showSpeed = () => {
    if (!interior || !speedNeedle) return;
    speedNeedle.rotation.z = (Math.min(1, speedKmh / dialMax) * 270 - 135) * Math.PI / 180;       // clockwise as seen by the driver; full scale = the car's top speed
    // rev counter: six gears spread over the speed range, so it climbs to the red zone at top speed; pressing the accelerator also lifts it
    const span = dialMax / 6, gear = Math.min(5, Math.floor(speedKmh / span)), f = Math.min(1, (speedKmh - gear * span) / span);
    let rpm = (speedKmh < 1 ? 0.85 : 1.5 + f * 6.0) + throttleCur * (speedKmh < 1 ? 3.0 : 0.6);
    tachNeedle.rotation.z = (Math.min(1, Math.min(8, rpm) / 8) * 270 - 135) * Math.PI / 180;
    const r = Math.round(speedKmh);
    if (r !== lastShown) {
      lastShown = r;
      digiCtx.clearRect(0, 0, 128, 48);   // no backing patch: only the number shows
      digiCtx.shadowBlur = 0;
      digiCtx.fillStyle = '#ffffff'; digiCtx.font = 'bold 24px sans-serif'; digiCtx.textAlign = 'center'; digiCtx.textBaseline = 'middle'; digiCtx.fillText(String(r), 64, 20);
      digiCtx.fillStyle = '#ffffff'; digiCtx.font = 'bold 9px sans-serif'; digiCtx.fillText('km/h', 64, 38); digiCtx.shadowBlur = 0;
      digiTex.needsUpdate = true;
    }
  };
  // pedals: brake (centre, wide pad) and accelerator (right of it, tall organ pad) hang from under the dash and are pushed by setPedals
  let brakePedal = null, throttlePedal = null, brakeCur = 0, throttleCur = 0, brakeTgt = 0, throttleTgt = 0;
  const PEDAL_REST = 0.28;
  const posePedals = () => {
    if (brakePedal) brakePedal.rotation.x = PEDAL_REST - 0.24 * brakeCur;
    if (throttlePedal) throttlePedal.rotation.x = PEDAL_REST - 0.30 * throttleCur;
  };
  const buildInterior = () => {
    const g = new THREE.Group();
    const ventMat = new THREE.MeshStandardMaterial({ color: 0x353a40, roughness: 0.6 });
    const carpet = new THREE.MeshStandardMaterial({ color: 0x131416, roughness: 1, side: THREE.DoubleSide });
    const trim = new THREE.MeshStandardMaterial({ color: 0x1f2227, roughness: 0.45, metalness: 0.2 });
    const pedalMetal = new THREE.MeshStandardMaterial({ color: 0xa4abb2, roughness: 0.35, metalness: 0.85 });
    // ---- floor, carpet mat, head-liner (flat front part + two sloping parts under the fastback roof), sun visors, interior mirror ----
    g.add(box(1.48, 0.03, 3.0, carpet, 0, 0.44, -0.05));                         // floor
    g.add(box(0.52, 0.008, 0.46, wheelLeather, 0.4, 0.462, 0.33));                // driver's floor mat
    g.add(box(1.5, 0.03, 1.2, liner, 0, 1.48, -0.1));                           // head-liner
    { const l1 = box(1.40, 0.02, 0.72, liner, 0, 1.38, -1.05); l1.rotation.x = -0.25; g.add(l1);
      const l2 = box(1.30, 0.02, 0.54, liner, 0, 1.19, -1.66); l2.rotation.x = -0.36; g.add(l2); }
    for (const sg of [-1, 1]) g.add(box(0.34, 0.02, 0.2, liner, sg * 0.4, 1.455, 0.36));   // sun visors
    g.add(limb([0, 1.34, 0.70], [0, 1.45, 0.58], 0.012, cabinDark));              // rear-view mirror stalk
    g.add(box(0.24, 0.07, 0.03, cabinDark, 0, 1.34, 0.70));                       // rear-view mirror
    g.add(box(0.21, 0.05, 0.01, chrome, 0, 1.34, 0.683));
    // ---- doors, seen from inside: front + rear door cards with leather inserts, armrests, pull handles, window switches, speakers ----
    for (const sg of [-1, 1]) {
      for (const [zc, len] of [[0.175, 1.5], [-1.1, 0.9]]) {
        g.add(box(0.05, 0.62, len, cabinDark, sg * 0.765, 0.78, zc));              // door card (inner face at x = 0.74, flush with the cut in the body)
        g.add(box(0.02, 0.28, len - 0.2, leather, sg * 0.735, 0.70, zc));          // leather insert
        g.add(box(0.09, 0.06, len * 0.45, wheelLeather, sg * 0.715, 1.01, zc - 0.05));   // armrest
        g.add(box(0.045, 0.04, 0.26, chrome, sg * 0.73, 0.90, zc - 0.20));         // door pull handle
        g.add(box(0.012, 0.12, 0.12, ventMat, sg * 0.738, 0.56, zc + len * 0.25)); // speaker grille
        g.add(box(0.03, 0.03, 0.03, chrome, sg * 0.735, 1.075, zc + len * 0.30)); // lock pin
      }
      g.add(box(0.07, 0.015, 0.22, trim, sg * 0.715, 1.045, 0.42));                // window switches
      g.add(box(0.04, 0.55, 0.16, cabinDark, sg * 0.745, 1.32, -0.35));            // B-pillar trim
      g.add(box(0.04, 0.34, 0.22, cabinDark, sg * 0.69, 1.12, -1.74));             // C-pillar trim
      g.add(box(0.06, 0.02, 1.4, chrome, sg * 0.72, 0.47, 0.0));                   // scuff plate
      g.add(limb([sg * 0.76, 1.08, 1.0], [sg * 0.76, 1.47, 0.48], 0.03, cabinDark));   // A-pillar trim
    }
    // ---- dashboard: its driver-facing front is at z = 0.62, so the steering wheel (centre z 0.42) sits clear of it ----
    g.add(box(1.56, 0.40, 0.52, cabinDark, 0, 0.88, 0.88));                     // body
    g.add(box(1.54, 0.03, 0.50, wheelLeather, 0, 1.095, 0.89));                 // soft top pad
    g.add(box(1.50, 0.012, 0.012, leather, 0, 0.90, 0.616));                    // stitched trim along the face
    g.add(box(1.50, 0.26, 0.03, cabinDark, 0, 0.55, 0.605));                    // lower dash / kick panel above the footwell
    g.add(box(0.46, 0.20, 0.07, cabinDark, 0.4, 0.78, 0.58));                   // knee bolster under the steering column
    g.add(box(0.30, 0.28, 1.2, cabinDark, 0, 0.56, 0.0));                       // centre console
    g.add(box(0.16, 0.08, 0.42, leather, 0, 0.74, -0.18));                      // centre armrest
    g.add(box(0.05, 0.09, 0.12, wheelLeather, 0, 0.72, 0.18));                  // gear selector
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.03, 10, 8), chrome); knob.position.set(0, 0.78, 0.18); g.add(knob);
    for (const vx of [0.72, -0.30, -0.72]) g.add(box(0.10, 0.035, 0.012, ventMat, vx, 1.0, 0.614));   // air vents
    g.add(box(0.50, 0.17, 0.012, trim, -0.42, 0.92, 0.614));                    // glove box lid
    g.add(box(0.12, 0.015, 0.014, chrome, -0.42, 0.985, 0.608));                // glove box handle
    // centre display
    g.add(box(0.38, 0.17, 0.012, wheelLeather, 0, 1.0, 0.616));
    const scr = new THREE.Mesh(new THREE.PlaneGeometry(0.34, 0.13), screenMat); scr.rotation.y = Math.PI; scr.position.set(0, 1.0, 0.609); g.add(scr);
    // instrument cluster: mounted in the dash face directly behind the (smaller) steering wheel, entirely below the top of the dashboard (y 1.11)
    // (no housing box: the speedometer stands alone so nothing frames or covers it)
    const cl = new THREE.Group(); cl.position.set(0.4, 1.065, 0.60); cl.rotation.x = 0.2; cl.scale.setScalar(0.66); g.add(cl);
    const bezel = box(0.44, 0.17, 0.01, wheelLeather, 0, 0, 0.007); cl.add(bezel);
    faceMat = new THREE.MeshBasicMaterial({ map: makeClusterFace(dialMax), toneMapped: false });
    const face = new THREE.Mesh(new THREE.PlaneGeometry(0.40, 0.15), faceMat);
    face.rotation.y = Math.PI; cl.add(face);                                    // faces the driver (-z)
    const nMat = new THREE.MeshBasicMaterial({ color: 0xff5a36, toneMapped: false });
    tachNeedle = new THREE.Mesh(ndl(), nMat); tachNeedle.position.set((0.5 - 130 / 512) * 0.40, 0, -0.004); cl.add(tachNeedle);
    speedNeedle = new THREE.Mesh(ndl(), nMat); speedNeedle.position.set(-(382 / 512 - 0.5) * 0.40, 0, -0.004); cl.add(speedNeedle);
    const dcv = document.createElement('canvas'); dcv.width = 128; dcv.height = 48; digiCtx = dcv.getContext('2d');
    digiTex = new THREE.CanvasTexture(dcv); if (THREE.SRGBColorSpace) digiTex.colorSpace = THREE.SRGBColorSpace; lastShown = -1;
    const digi = new THREE.Mesh(new THREE.PlaneGeometry(0.075, 0.028), new THREE.MeshBasicMaterial({ map: digiTex, transparent: true, toneMapped: false }));
    digi.rotation.y = Math.PI; digi.position.set(0, 0.016, -0.003); cl.add(digi);
    // turn-signal indicator arrows between the two dials (green, blink with the signal lamps outside)
    const arrowShape = new THREE.Shape(); [[0.021, 0], [0.002, 0.019], [0.002, 0.008], [-0.021, 0.008], [-0.021, -0.008], [0.002, -0.008], [0.002, -0.019]].forEach(([x, y], i) => i ? arrowShape.lineTo(x, y) : arrowShape.moveTo(x, y));
    const arrowGeo = new THREE.ShapeGeometry(arrowShape);
    const mkArrow = (x, flip) => { const m = new THREE.Mesh(arrowGeo, new THREE.MeshBasicMaterial({ color: DASH_OFF, toneMapped: false, side: THREE.DoubleSide })); m.rotation.y = Math.PI; m.scale.set(flip ? -0.6 : 0.6, 0.6, 1); m.position.set(x, 0.047, -0.004); cl.add(m); return m; };
    dashL = mkArrow(0.026, true); dashR = mkArrow(-0.026, false);
    // headlamp indicator (green lamp symbol) between the two arrows
    const hc = document.createElement('canvas'); hc.width = hc.height = 64; const hx = hc.getContext('2d');
    hx.fillStyle = '#fff'; hx.strokeStyle = '#fff'; hx.lineWidth = 5; hx.lineCap = 'round';
    hx.beginPath(); hx.moveTo(34, 14); hx.bezierCurveTo(52, 14, 52, 50, 34, 50); hx.closePath(); hx.fill();
    for (const y of [18, 32, 46]) { hx.beginPath(); hx.moveTo(26, y); hx.lineTo(8, y); hx.stroke(); }
    const hTex = new THREE.CanvasTexture(hc); if (THREE.SRGBColorSpace) hTex.colorSpace = THREE.SRGBColorSpace;
    dashHead = new THREE.Mesh(new THREE.PlaneGeometry(0.022, 0.022), new THREE.MeshBasicMaterial({ map: hTex, color: DASH_OFF, transparent: true, toneMapped: false }));
    dashHead.rotation.y = Math.PI; dashHead.position.set(0, 0.047, -0.004); cl.add(dashHead); applyDash();
    // ---- pedals in the driver's footwell (left-hand drive: brake under the wheel, accelerator to its right = -x) ----
    const makePedal = (x, padW, padH) => {
      const pv = new THREE.Group(); pv.position.set(x, 0.80, 0.56); pv.rotation.x = PEDAL_REST;
      pv.add(box(0.03, 0.31, 0.025, pedalMetal, 0, -0.155, 0));                // pedal arm, hinged under the dash
      pv.add(box(padW, padH, 0.035, wheelLeather, 0, -0.31, 0));                 // rubber pad
      for (let i = -1; i <= 1; i++) pv.add(box(padW * 0.86, 0.006, 0.012, pedalMetal, 0, -0.31 + i * padH * 0.28, -0.02));   // grip ribs
      g.add(pv); return pv;
    };
    brakePedal = makePedal(0.40, 0.17, 0.07);
    throttlePedal = makePedal(0.21, 0.075, 0.19);
    const dead = box(0.19, 0.08, 0.02, pedalMetal, 0.62, 0.52, 0.575); dead.rotation.x = 0.55; g.add(dead);   // dead pedal / footrest
    posePedals();
    // ---- seats: driver (+x), passenger (-x), rear bench ----
    const driver = new THREE.Group();
    const ST = [], I4 = new THREE.Matrix4();
    const seat = (x, z0, driverSeat) => {
      g.add(box(0.5, 0.12, 0.52, leather, x, 0.56, z0));
      for (const sg of [-1, 1]) g.add(box(0.07, 0.15, 0.5, leather, x + sg * 0.235, 0.63, z0));   // side bolsters
      const back = box(0.5, 0.66, 0.11, leather, x, 0.93, z0 - 0.32); back.rotation.x = -0.12; g.add(back);
      for (const lx of [-0.12, 0.12]) stitchLine(ST, I4, V3(x + lx, 0.623, z0 - 0.22), V3(x + lx, 0.623, z0 + 0.22));              // cushion seams
      back.updateMatrix(); for (const lx of [-0.12, 0.12]) stitchLine(ST, back.matrix, V3(lx, -0.28, 0.057), V3(lx, 0.28, 0.057));   // backrest seams
      stitchLine(ST, back.matrix, V3(-0.2, 0.12, 0.057), V3(0.2, 0.12, 0.057));
      for (const sg of [-1, 1]) { const b = box(0.07, 0.6, 0.12, leather, x + sg * 0.235, 0.93, z0 - 0.30); b.rotation.x = -0.12; g.add(b); }
      (driverSeat ? driver : g).add(box(0.28, 0.16, 0.08, leather, x, 1.33, z0 - 0.36));      // head-rest (the driver's own one is hidden in the driver view so you can look back)
    };
    seat(0.4, 0.0, true); seat(-0.4, -0.1, false);
    g.add(box(1.4, 0.14, 0.5, leather, 0, 0.56, -1.1));
    const rb = box(1.4, 0.62, 0.12, leather, 0, 0.9, -1.38); rb.rotation.x = -0.12; g.add(rb);
    for (const lx of [-0.45, 0.45]) stitchLine(ST, I4, V3(lx, 0.634, -1.3), V3(lx, 0.634, -0.9));
    rb.updateMatrix(); for (const lx of [-0.45, -0.15, 0.15, 0.45]) stitchLine(ST, rb.matrix, V3(lx, -0.26, 0.061), V3(lx, 0.26, 0.061));
    for (const sg of [-1, 1]) for (const [zc, len] of [[0.175, 1.5], [-1.1, 0.9]]) for (const dy of [-0.11, 0.11]) stitchLine(ST, I4, V3(sg * 0.7235, 0.70 + dy, zc - (len - 0.3) / 2), V3(sg * 0.7235, 0.70 + dy, zc + (len - 0.3) / 2));   // door insert seams
    stitchLine(ST, I4, V3(-0.74, 0.90, 0.6075), V3(0.74, 0.90, 0.6075));                                                          // dash face seam
    g.add(stitchMesh(ST));
    for (const x of [-0.4, 0, 0.4]) g.add(box(0.28, 0.14, 0.08, leather, x, 1.28, -1.42));    // rear head-rests
    // ---- steering wheel: tilted group (rim, hub, spokes, top marker) that spins about its own axis; the column runs into the dashboard ----
    const col = new THREE.Group(); col.position.set(0.4, 1.085, 0.42); col.rotation.x = 0.38;
    const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.3, 10), cabinDark); stem.rotation.x = Math.PI / 2; stem.position.z = 0.15; col.add(stem);
    const spin = new THREE.Group(); spin.scale.setScalar(0.5632); col.add(spin);   // sized so the instrument cluster is seen inside the rim, above the hub
    spin.add(new THREE.Mesh(new THREE.TorusGeometry(0.185, 0.024, 8, 32), wheelLeather));
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.045, 0.05, 16), wheelLeather); hub.rotation.x = Math.PI / 2; spin.add(hub);
    spin.add(box(0.36, 0.035, 0.03, wheelLeather, 0, -0.01, 0));                // cross spoke
    spin.add(box(0.035, 0.17, 0.03, wheelLeather, 0, -0.09, 0));                // lower spoke
    spin.add(box(0.03, 0.05, 0.04, markerMat, 0, 0.185, 0));                    // 12 o'clock marker so the turn is visible
    { const WS = [], I = new THREE.Matrix4();   // stitched dark leather: thread along the rim and the spokes, on the driver's side
      for (let i = 0; i < 64; i++) { const t = i / 64 * Math.PI * 2; WS.push(I.clone().multiply(new THREE.Matrix4().compose(V3(Math.cos(t) * 0.185, Math.sin(t) * 0.185, -0.0245), new THREE.Quaternion().setFromAxisAngle(V3(0, 0, 1), t + Math.PI / 2), V3(1, 1, 1)))); }
      stitchLine(WS, I, V3(-0.17, -0.01, -0.0165), V3(-0.06, -0.01, -0.0165)); stitchLine(WS, I, V3(0.06, -0.01, -0.0165), V3(0.17, -0.01, -0.0165));
      stitchLine(WS, I, V3(0, -0.04, -0.0165), V3(0, -0.15, -0.0165));
      const ws = stitchMesh(WS); spin.add(ws); }
    const star = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 6, 18), chrome); star.position.z = -0.03; spin.add(star);
    spin.rotation.z = steerAngle; steerSpin = spin; g.add(col);
    // driver (hidden in the driver's own view)
    const torso = box(0.42, 0.52, 0.22, shirt, 0.4, 0.98, -0.2); torso.rotation.x = -0.12; driver.add(torso);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 14, 12), skin); head.position.set(0.4, 1.36, -0.19); driver.add(head);
    driver.add(box(0.4, 0.14, 0.46, trousers, 0.4, 0.68, 0.1));
    for (const sg of [-1, 1]) {
      driver.add(limb([0.4 + sg * 0.21, 1.15, -0.2], [0.4 + sg * 0.22, 0.93, 0.12], 0.05, shirt));    // upper arm
      driver.add(limb([0.4 + sg * 0.22, 0.93, 0.12], [0.4 + sg * 0.101, 1.09, 0.38], 0.04, shirt));    // forearm to the wheel
      driver.add(limb([0.4 + sg * 0.1, 0.66, 0.2], [0.4 + sg * 0.1, 0.5, 0.55], 0.06, trousers));       // leg
    }
    g.add(driver); g.userData.driver = driver;
    g.scale.setScalar(fit.scale); g.position.set(fit.x, fit.y, fit.z);
    return g;
  };
  // The body is a closed shell whose blue belt-line deck / floor would hide the whole cabin. While somebody is inside, a box-shaped
  // part of the body paint (the cabin footprint, between the door cards) is clipped away so the seats, pedals, doors and wheel show.
  const cabLo = [-0.78, 0.46, -1.55], cabHi = [0.78, 1.20, 1.14];   // covers the door panels and the whole dashboard
  const clipBase = [], clipWorld = [];
  for (let k = 0; k < 3; k++) for (const hi of [true, false]) {
    const n = new THREE.Vector3(); n.setComponent(k, hi ? 1 : -1);
    const p = new THREE.Vector3(); p.setComponent(k, (hi ? cabHi[k] : cabLo[k]) * fit.scale + [fit.x, fit.y, fit.z][k]);
    clipBase.push(new THREE.Plane().setFromNormalAndCoplanarPoint(n, p)); clipWorld.push(new THREE.Plane());
  }
  const updateClip = () => { for (let i = 0; i < clipBase.length; i++) clipWorld[i].copy(clipBase[i]).applyMatrix4(root.matrixWorld); };
  // on: somebody is in the car (glass turns see-through, cabin appears); driverView: hide the driver's own body;
  // inside: the camera is in the car, so the body is opened around the cabin (from outside it stays solid)
  let opened = false;
  root.userData.setOccupant = (on, driverView = false, inside = driverView) => {
    if (on !== occupied) {
      occupied = on;
      if (on) { if (!interior) interior = buildInterior(); root.add(interior); } else if (interior) root.remove(interior);
      glass.transparent = on; glass.depthWrite = !on;
      glass.side = on ? THREE.DoubleSide : THREE.FrontSide;
      glass.needsUpdate = true;
    }
    const open = on && inside;
    if (open !== opened) {
      opened = open;
      paint.side = open ? THREE.DoubleSide : THREE.FrontSide;
      paint.clippingPlanes = open ? clipWorld : null; paint.clipIntersection = open;
      paint.onBeforeRender = open ? updateClip : () => {};   // planes follow the moving car at render time (no one-frame lag)
      paint.needsUpdate = true;
    }
    if (occupied) updateClip();
    glass.opacity = occupied ? (driverView ? 0.08 : 0.3) : 1;   // almost clear glass in the driver's own view so the city is easy to see
    if (interior) interior.userData.driver.visible = !driverView;
  };
  // saloon light: 4 small white bulbs under the roof (two lines of 2); the cabin itself brightens with them
  let bulbs = null;
  root.userData.setCabinLight = lit => {
    if (lit && !bulbs) {
      bulbs = new THREE.Group();
      const geo = new THREE.SphereGeometry(0.035, 8, 6), mat = new THREE.MeshBasicMaterial({ color: 0xf4f9ff, toneMapped: false });
      for (const x of [-0.28, 0.28]) for (const z of [0.05, -0.75]) { const b = new THREE.Mesh(geo, mat); b.position.set(x, 1.49, z); bulbs.add(b); }
      bulbs.scale.setScalar(fit.scale); bulbs.position.set(fit.x, fit.y, fit.z); root.add(bulbs);
    }
    if (bulbs) bulbs.visible = lit;
    interior?.traverse(o => {
      for (const m of [].concat(o.material || [])) {
        if (!m.emissive || m === paint || m === glass || m === chrome) continue;
        if (m.userData.dark === undefined) m.userData.dark = [m.emissive.getHex(), m.emissiveIntensity];
        if (lit) { m.emissive.copy(m.color).lerp(new THREE.Color(0xeaf4ff), 0.35); m.emissiveIntensity = 0.55; }
        else { m.emissive.setHex(m.userData.dark[0]); m.emissiveIntensity = m.userData.dark[1]; }
      }
    });
  };
  // steering wheel angle in radians (positive = left turn)
  root.userData.setSteer = (a) => { steerAngle = -a; if (steerSpin) steerSpin.rotation.z = steerAngle; };
  // pedal positions 0..1 (throttle, brake): the pedals in the footwell are pushed down smoothly
  root.userData.setPedals = (throttle, brake) => {
    throttleCur += (throttle - throttleCur) * 0.3; brakeCur += (brake - brakeCur) * 0.3; posePedals();
  };
  // speed in km/h: moves the speedometer and tachometer needles and the digital readout
  root.userData.setSpeed = (kmh) => { speedKmh = kmh; showSpeed(); };
  // the speedometer scale always ends at the car's own top speed (km/h)
  root.userData.setTopSpeed = (kmh) => {
    const m = Math.max(20, Math.round(Number(kmh) || 120));
    if (m === dialMax) return;
    dialMax = m; if (faceMat) { if (faceMat.map) faceMat.map.dispose(); faceMat.map = makeClusterFace(dialMax); faceMat.needsUpdate = true; }
  };
  // where the driver's eyes are (car-local metres, already adjusted for `fit`) so the driver camera sits right in any car
  root.userData.eye = [0.4 * fit.scale + fit.x, 1.40 * fit.scale + fit.y, 0.04 * fit.scale + fit.z];
}
