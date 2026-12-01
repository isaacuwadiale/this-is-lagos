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

export function makeGLECoupe(color = 0x234f83) {
  const root = new THREE.Group();
  const paint = new THREE.MeshStandardMaterial({ color, roughness: 0.28, metalness: 0.55 });
  const glass = new THREE.MeshStandardMaterial({ color: 0x0c1218, roughness: 0.05, metalness: 0.7 });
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
  root.add(box(0.86, 0.22, 0.04, black, 0, 0.56, 2.42));              // lower intake
  root.add(box(0.80, 0.20, 0.05, black, 0, 0.80, 2.40));               // main grille
  for (let i = -3; i <= 3; i++) root.add(box(0.012, 0.18, 0.055, chrome, i * 0.11, 0.80, 2.405)); // grille bars
  const starRing = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.012, 8, 28), chrome); starRing.position.set(0, 0.80, 2.43); root.add(starRing);
  for (let k = 0; k < 3; k++) { const a = Math.PI / 2 + k * (Math.PI * 2 / 3); const r = box(0.014, 0.075, 0.01, chrome, Math.cos(a) * 0.037, 0.80 + Math.sin(a) * 0.037, 2.44); r.rotation.z = a - Math.PI / 2; root.add(r); }
  for (const sg of [-1, 1]) {
    const hl = box(0.52, 0.10, 0.06, black, sg * 0.66, 0.84, 2.36); hl.rotation.y = sg * -0.18; root.add(hl);
    const led = box(0.46, 0.035, 0.07, headMat, sg * 0.66, 0.855, 2.365); led.rotation.y = sg * -0.18; root.add(led);
    root.add(box(0.2, 0.16, 0.05, black, sg * 0.72, 0.56, 2.43));      // corner intake
  }

  // ---- rear: full-width LED light bar, exhaust tips, number plate ----
  root.add(box(1.10, 0.05, 0.05, tailMat, 0, 0.95, -2.455));
  for (const sg of [-1, 1]) { const t = box(0.40, 0.18, 0.08, tailMat, sg * 0.66, 0.93, -2.44); t.rotation.y = sg * 0.12; root.add(t); }
  root.add(box(0.52, 0.12, 0.02, new THREE.MeshStandardMaterial({ color: 0xe9edf0 }), 0, 0.72, -2.485));
  for (const sg of [-1, 1]) root.add(box(0.14, 0.07, 0.05, reverseMat, sg * 0.98, 0.62, -2.40));   // reverse lamps
  root.add(box(1.3, 0.12, 0.06, black, 0, 0.46, -2.44));               // rear diffuser
  for (const sg of [-1, 1]) { const e = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.12, 14), chrome); e.rotation.x = Math.PI / 2; e.position.set(sg * 0.55, 0.43, -2.50); root.add(e); }

  // ---- mirrors ----
  for (const sg of [-1, 1]) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.1, 12, 10), paint); m.scale.set(1.0, 0.8, 1.6); m.position.set(sg * 1.07, 1.12, 0.78); root.add(m); }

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
  root.userData.setLights = ({ head = false, brake = false, reverse = false } = {}) => {
    headMat.color.setHex(head ? 0xffffff : 0x9aa6ad);
    tailMat.color.setHex(brake ? 0xff2a2a : head ? 0xb0121c : 0x5a0a10);
    reverseMat.color.setHex(reverse ? 0xffffff : 0x8a8f94);
  };

  // underbody shadow block so nothing looks hollow from low angles
  root.add(box(1.6, 0.16, 3.2, black, 0, 0.30, 0));
  // The city's asphalt uses a polygon offset that makes it win depth tests at low camera angles and "swallow" the tyre bottoms.
  // Give every car material a stronger offset so the wheels always draw on top of the road.
  root.traverse(o => { const m = o.material; if (m) { m.polygonOffset = true; m.polygonOffsetFactor = -6; m.polygonOffsetUnits = -6; } });
  root.userData.dimensions = GLE_DIMENSIONS;
  return root;
}
