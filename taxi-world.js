// THIS IS LAGOS - LagTaxi in the 3D world: the 140 taxis near the player are drawn (the rest are only numbers, to stay inside the
// memory budget), they overtake / give way locally, and the passenger boards and leaves them with E, like the BRT buses.
// Bookings and the wallet charge live in Supabase (lagtaxi-setup.sql). game.js passes everything needed through `ctx`.
import { createTaxiEngine, makeTaxiLights, TAXI_COUNT, V_BOOKED, V_PATROL, UNIT_KMH, BRAKE, HARD_BRAKE, TURN_V, TURN_BRAKE, accelAt } from './taxi-core.js';
import { makeGLECoupe } from './vehicles.js';
import { lagosMinutesOfDay } from './lagos-time.js';

const FARE_NGN = 50, POLL_MS = 3000, BOARD_SECONDS = 2, AUTO_EXIT_S = 60;
const number = id => String(id + 1).padStart(2, '0');   // the taxi's ID as painted on it: 01, 02, ... 140
const code = id => 'Taxi ' + number(id);

export function createTaxiSystem(ctx) {
  const { THREE, scene, player } = ctx;
  const VS = ctx.VEHICLE_SCALE, POOL = ctx.IS_MOBILE ? 4 : 6, DRAW_R = ctx.IS_MOBILE ? 330 : 460;
  const sb = () => window.tilSupabase;
  let E = null, uid = null, riding = false, boarding = null, dirty = true;
  let rows = [], byTaxi = new Map(), mine = null, setupMissing = false, pollBusy = false, pollAt = 0, coarseAt = 0, warm = 0;
  let near = [], leaving = false, frames = 0, lastYaw = null, doneSince = 0, busy = false;
  const trips = new Map(), pool = [];
  let cam = null;
  const view = new THREE.Frustum(), viewM = new THREE.Matrix4(), ball = new THREE.Sphere();
  const canSee = (x, y, z) => {   // could this spot be on the player's screen? When unsure, the answer is yes
    if (!cam) return true;
    view.setFromProjectionMatrix(viewM.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    ball.center.set(x, y + 4, z); ball.radius = 20;
    return view.intersectsSphere(ball);
  };

  // ---------------------------------------------------------------- engine (built when first needed)
  function engine() {
    if (!E) {
      const g = ctx.graph(), lightAt = makeTaxiLights({ nx: g.nx, nz: g.nz, halfAt: ctx.halfAt, ...ctx.lights });
      E = createTaxiEngine(g, { halfAt: ctx.halfAt, lightAt, decksAt: ctx.lights?.D?.decksAt });
    }
    return E;
  }
  const now = () => ctx.nowSec();

  // ---------------------------------------------------------------- what every taxi is doing, from the booking rows
  function offsetOf(id) {
    const r = byTaxi.get(id);
    if (!r) return 0;
    return r.completed_at != null ? r.free_at : r.patrol_offset;
  }
  function makeDispatch(r) {
    const e = engine(), from = e.patrolPosition(r.taxi, r.patrol_offset, r.booked_at), to = e.snap(r.px, r.pz);
    return e.planTrip(from, to, { start: r.booked_at, vmax: V_BOOKED, pullIn: true, fromPoint: from });
  }
  function makeRide(r, dispatch) {
    const e = engine(), from = e.tripPosition(dispatch, Math.min(dispatch.dur, r.boarded_at - r.booked_at));
    return e.planTrip(from, e.snap(r.dx, r.dz), { start: r.boarded_at + BOARD_SECONDS, vmax: V_BOOKED, pullIn: true, pullOut: true, fromPoint: from });
  }
  function makeReturn(taxi, fromTrip, t, start) {
    const e = engine(), from = e.tripPosition(fromTrip, t);
    return e.planTrip(from, e.homeSpot(taxi), { start, vmax: V_BOOKED, pullOut: from.along > 0, fromPoint: from });
  }
  function tripsFor(r) {
    const key = r.id + ':' + (r.boarded_at || 0) + ':' + (r.completed_at || 0);
    let t = trips.get(key);
    if (t) return t;
    t = { key };
    t.dispatch = makeDispatch(r);
    if (r.boarded_at != null) t.ride = makeRide(r, t.dispatch);
    if (r.completed_at != null) {
      const base = t.ride || t.dispatch, began = t.ride ? r.boarded_at + BOARD_SECONDS : r.booked_at;
      t.back = makeReturn(r.taxi, base, Math.max(0, Math.min(base.dur, r.completed_at - began)), r.completed_at);
    }
    for (const k of trips.keys()) if (k.startsWith(r.id + ':')) trips.delete(k);
    trips.set(key, t);
    return t;
  }
  // { kind: 'patrol' | 'dispatch' | 'ride' | 'return', trip, t, r, delayRef }
  function activity(id, at = now()) {
    const r = byTaxi.get(id);
    if (r && (r.completed_at == null || at < r.free_at)) {
      const tr = tripsFor(r);
      if (r.completed_at != null && tr.back) {
        const span = Math.max(1, r.free_at - r.completed_at);
        return { kind: 'return', trip: tr.back, t: (at - r.completed_at) * tr.back.dur / span, r, tr };
      }
      if (r.boarded_at != null && tr.ride) return { kind: 'ride', trip: tr.ride, t: at - r.boarded_at - BOARD_SECONDS, r, tr };
      if (tr.dispatch) return { kind: 'dispatch', trip: tr.dispatch, t: at - r.booked_at, r, tr };
    }
    return { kind: 'patrol', offset: offsetOf(id), r: null };
  }
  // The shared timetable says where a taxi is when nobody is near it. A taxi that is being drawn (and always your own) is then
  // driven here like a car: it obeys the lights on the real clock, stays solid, queues, changes lane, reverses and re-routes.
  // Because it reacts to what is around it on this screen, two players can see it in slightly different places.
  function poseOf(id, at, out = {}) {
    const a = activity(id, at), e = engine();
    if (a.kind === 'patrol') e.patrolAt(id, a.offset, at, out);
    else e.tripAt(a.trip, a.t, out);
    out.kind = a.kind; out.a = a;
    return out;
  }

  // ---------------------------------------------------------------- the car: the game's own Mercedes, white, "LagTaxi" in yellow on both sides
  // each drawn taxi has its own small side panel: "LagTaxi" and the taxi's number, both yellow. Repainted when the car is reused.
  function paintBrand(s) {
    const g = s.brand.getContext('2d');
    g.clearRect(0, 0, 512, 128); g.textAlign = 'center'; g.textBaseline = 'middle'; g.lineJoin = 'round'; g.lineWidth = 9; g.strokeStyle = '#4a3900';
    g.font = 'italic 900 92px "DM Sans", system-ui, sans-serif';
    g.strokeText('LagTaxi', 178, 68, 340); g.fillStyle = '#ffd000'; g.fillText('LagTaxi', 178, 68, 340);
    g.fillRect(364, 20, 140, 92); g.strokeRect(364, 20, 140, 92);
    g.font = '900 76px "DM Sans", system-ui, sans-serif'; g.fillStyle = '#2b2100'; g.fillText(number(s.id), 434, 70, 124);
    s.brandTex.needsUpdate = true;
  }
  // ---------------------------------------------------------------- the yellow TAXI sign on the roof, glowing day and night
  // One set of shapes, textures and materials shared by every taxi, and no real light, so it costs almost no memory.
  let signParts = null;
  function makeSignParts() {
    const curved = (w, top, h, r, depth, bevel) => {   // wide at the bottom, narrower at the top, rounded top corners
      const q = new THREE.Shape();
      q.moveTo(-w / 2, 0); q.lineTo(w / 2, 0); q.lineTo(top / 2 + r * 0.2, h - r);
      q.quadraticCurveTo(top / 2, h, top / 2 - r, h); q.lineTo(-top / 2 + r, h);
      q.quadraticCurveTo(-top / 2, h, -top / 2 - r * 0.2, h - r); q.closePath();
      const g = new THREE.ExtrudeGeometry(q, { depth, bevelEnabled: true, bevelThickness: bevel, bevelSize: bevel, bevelSegments: 2, curveSegments: 6 });
      g.translate(0, 0, -depth / 2);
      return g;
    };
    const canvas = (w, h, draw) => {
      const c = document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'));
      const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; return t;
    };
    const text = canvas(256, 80, g => {
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = '#0b0b0b';
      g.font = '900 72px "DM Sans", system-ui, sans-serif'; g.fillText('TAXI', 128, 44, 244);
    });
    const halo = canvas(64, 64, g => {
      const f = g.createRadialGradient(32, 32, 4, 32, 32, 32);
      f.addColorStop(0, 'rgba(255,214,0,.75)'); f.addColorStop(0.5, 'rgba(255,200,0,.3)'); f.addColorStop(1, 'rgba(255,190,0,0)');
      g.fillStyle = f; g.fillRect(0, 0, 64, 64);
    });
    return {
      body: curved(0.50, 0.40, 0.19, 0.06, 0.13, 0.018),
      base: new THREE.BoxGeometry(0.56, 0.06, 0.20),
      label: new THREE.PlaneGeometry(0.36, 0.1125),
      yellow: new THREE.MeshBasicMaterial({ color: 0xffd400, toneMapped: false }),
      side: new THREE.MeshBasicMaterial({ color: 0xe6ad00, toneMapped: false }),
      dark: new THREE.MeshBasicMaterial({ color: 0x17181a }),
      text: new THREE.MeshBasicMaterial({ map: text, transparent: true, alphaTest: 0.3, toneMapped: false }),
      halo: new THREE.SpriteMaterial({ map: halo, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, toneMapped: false, opacity: 0.7 }),
    };
  }
  function makeRoofSign() {
    const P = signParts || (signParts = makeSignParts()), sign = new THREE.Group();
    const base = new THREE.Mesh(P.base, P.dark); base.position.y = 0.03;
    const body = new THREE.Mesh(P.body, [P.yellow, P.side]); body.position.y = 0.075;
    body.onBeforeRender = (renderer, sc, camera) => { if (camera.isPerspectiveCamera) cam = camera; };
    sign.add(base, body);
    for (const sg of [1, -1]) {   // TAXI on the front and on the back
      const m = new THREE.Mesh(P.label, P.text); m.position.set(0, 0.17, sg * 0.085); m.rotation.y = sg > 0 ? 0 : Math.PI; sign.add(m);
    }
    const glow = new THREE.Sprite(P.halo); glow.position.y = 0.17; glow.scale.set(0.95, 0.55, 1); sign.add(glow);
    sign.scale.setScalar(0.65);   // 35% smaller than first made
    sign.position.set(0, 1.66, -0.05);   // front of the roof, in the middle
    return sign;
  }
  function makeCar() {
    const root = new THREE.Group(), car = makeGLECoupe(0xffffff);
    root.add(car);
    const brand = document.createElement('canvas'); brand.width = 512; brand.height = 128;
    const brandTex = new THREE.CanvasTexture(brand); brandTex.colorSpace = THREE.SRGBColorSpace; brandTex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: brandTex, transparent: true, alphaTest: 0.2, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 });
    for (const sg of [1, -1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.375), mat);   // on the two doors, clear of the wheel arches
      m.position.set(sg * 1.022, 0.74, -0.1); m.rotation.y = sg * Math.PI / 2; root.add(m);
    }
    root.add(makeRoofSign());
    root.scale.setScalar(VS); root.visible = false; scene.add(root);
    return { root, car, brand, brandTex, isTaxi: true, id: -1, occ: null, stopped: false, speed: 0 };
  }
  const slotOf = id => pool.find(s => s.id === id);
  function assign() {
    const px = player.position.x, pz = player.position.z, me = mine && mine.completed_at == null ? mine.taxi : -1;
    const dist = id => { const p = livePose(id); return Math.hypot(p.x - px, p.z - pz); };
    // a taxi that is already drawn stays drawn while it is in range, so cars do not pop in and out in front of the player
    const want = pool.filter(s => s.id >= 0 && dist(s.id) < DRAW_R * 1.25).map(s => s.id);
    if (me >= 0 && (riding || dist(me) < 700) && !want.includes(me)) { want.unshift(me); if (want.length > POOL) want.pop(); }
    for (const n of near) {
      if (want.length >= POOL || n.d >= DRAW_R) break;
      if (want.includes(n.id)) continue;
      const p = livePose(n.id);                                              // never appear inside another vehicle or a person
      if (!hits(body(p.x, p.z, p.yaw), obstacles(p.x, p.z, null, ctx.deckY(p.x, p.z, p.yaw)))) want.push(n.id);
    }
    for (const s of pool) if (s.id >= 0 && !want.includes(s.id)) { s.root.visible = false; s.car.userData.setOccupant?.(false); s.car.userData.setCabinLight?.(false); s.occ = null; s.lit = false; if (s.id !== me) lives.delete(s.id); s.id = -1; }
    for (const id of want) {
      if (slotOf(id)) continue;
      let s = pool.find(q => q.id < 0);
      if (!s) { if (pool.length >= POOL) continue; s = makeCar(); pool.push(s); }
      Object.assign(s, { id, stopped: false, speed: 0 });
      paintBrand(s);
    }
    for (const id of lives.keys()) if (id !== me && !slotOf(id)) lives.delete(id);
  }
  function coarse() {
    const px = player.position.x, pz = player.position.z, list = [];
    for (let id = 0; id < warm; id++) { const p = livePose(id); const d = Math.hypot(p.x - px, p.z - pz); if (d < 900) list.push({ id, d }); }
    near = list.sort((a, b) => a.d - b.d);
    assign();
  }

  // ---------------------------------------------------------------- the taxi as a solid box, and what is in its way
  const body = (x, z, yaw) => ({ x, z, yaw, hw: ctx.HALF_W, hl: ctx.HALF_L });
  const overlap = (a, b) => {   // two turned rectangles (separating axis test)
    const dx = b.x - a.x, dz = b.z - a.z;
    for (const o of [a, b]) {
      const sn = Math.sin(o.yaw), cs = Math.cos(o.yaw);
      for (const [ax, az] of [[cs, -sn], [sn, cs]]) {
        const reach = q => q.hw * Math.abs(Math.cos(q.yaw) * ax - Math.sin(q.yaw) * az) + q.hl * Math.abs(Math.sin(q.yaw) * ax + Math.cos(q.yaw) * az);
        if (Math.abs(dx * ax + dz * az) > reach(a) + reach(b)) return false;
      }
    }
    return true;
  };
  const hits = (box, list) => list.some(o => overlap(box, o));
  const fromBox = (o, x, z) => {   // distance from a point to a turned rectangle
    const dx = x - o.x, dz = z - o.z, sn = Math.sin(o.yaw), cs = Math.cos(o.yaw);
    return Math.hypot(Math.max(0, Math.abs(dx * cs - dz * sn) - o.hw), Math.max(0, Math.abs(dx * sn + dz * cs) - o.hl));
  };
  function obstacles(x, z, self, y) {
    const list = ctx.obstaclesNear(x, z, 280, y);
    for (const s of pool) if (s !== self && s.id >= 0 && s.root.visible && Math.abs(s.root.position.x - x) < 280 && Math.abs(s.root.position.z - z) < 280)
      list.push(body(s.root.position.x, s.root.position.z, s.root.rotation.y));
    return list;
  }

  // ---------------------------------------------------------------- lanes: only real lanes of the same direction
  const WHEELBASE = 2.92 * VS, REVERSE_V = 9, BACK_S = 40;   // reverse only when the obstacle has stayed this many seconds
  const offsetAt = (c, q) => { const k = Math.max(0, Math.min(1, (q - c.s0) / c.len)); return c.from + (c.to - c.from) * k * k * (3 - 2 * k); };
  function laneOk(p, o) {   // is there a lane `o` units beside the normal one, here? (never the tram strip, median or walkway)
    if (o === 0) return true;
    if (p.half < 24) return false;
    const x = p.half - 18 + (p.pulled || 0) + o;
    return x + 6 <= p.half + 0.5 && x - 6 >= (ctx.innerAt?.(p.x, p.z) || 0) - 0.5;
  }
  const laneAlong = (path, o, from, to) => { for (let q = from; q <= to + 7; q += 8) if (!laneOk(engine().pointAt(path, Math.min(path.len, q)), o)) return false; return true; };
  function place(path, change, q) {   // a point of the route, `q` units along it, including the lane the taxi is in there
    const e = engine(), inside = Math.max(0, Math.min(path.len, q)), p = e.pointAt(path, inside), over = q - inside;
    const lat = Math.min(offsetAt(change, q), p.half >= 24 ? 12 - (p.pulled || 0) : 0);   // never past the bus lane, so never off the road
    return { x: p.x + Math.sin(p.yaw) * over - Math.cos(p.yaw) * lat, z: p.z + Math.cos(p.yaw) * over + Math.sin(p.yaw) * lat };
  }
  function pose(path, change, s) {
    const front = place(path, change, s + WHEELBASE / 2), rear = place(path, change, s - WHEELBASE / 2);
    return { x: (front.x + rear.x) / 2, z: (front.z + rear.z) / 2, yaw: Math.atan2(front.x - rear.x, front.z - rear.z), front };
  }
  // free road ahead (or behind, dir = -1) along the line the taxi would follow; returns { gap, what }
  function clear(path, change, s, list, dist, dir = 1) {
    let what = null;
    for (let d = 2; d <= dist + ctx.HALF_L; d += 3) {
      const q = s + dir * d;
      if (q > path.len + ctx.HALF_L || q < -ctx.HALF_L) break;
      const p = place(path, change, q);
      what = list.find(o => fromBox(o, p.x, p.z) < ctx.HALF_W + 0.5);
      if (what) return { gap: Math.max(0, d - ctx.HALF_L), what };
    }
    return { gap: Infinity, what };
  }
  // is the lane `o` empty beside and in front of the taxi?
  const laneFree = (path, o, s, list, ahead) => { const c = { from: o, to: o, s0: 0, len: 1 }; return clear(path, c, s, list, ahead).gap === Infinity && clear(path, c, s, list, 22, -1).gap === Infinity; };

  // ---------------------------------------------------------------- the live driver
  const lives = new Map();   // taxi -> { base, trip, loop, s, v, change, y, ... }
  const straight = (o = 0) => ({ from: o, to: o, s0: 0, len: 1 });
  function livePose(id, at = now()) {
    const L = lives.get(id);
    if (!L) return poseOf(id, at);
    const a = activity(id, at), path = L.trip.path, p = engine().pointAt(path, L.s), q = pose(path, L.change, L.s);
    const done = !L.loop && (a.kind === 'patrol' || a.trip.path === L.base) && (L.stopHere || path.len - L.s < 4 || (path.len - L.s < 30 && L.v < 0.5));
    return { x: q.x, z: q.z, yaw: q.yaw, s: L.s, v: L.v, bus: p.bus, half: p.half, path, kind: a.kind, a, done, live: L };
  }
  function goTo(L, trip, loop) { Object.assign(L, { trip, loop, s: 0, change: straight(), hold: null, going: null, back: null, wait: 0, guard: 0, box: null, stopHere: false }); }
  const latNow = L => offsetAt(L.change, L.s);
  // bring the taxi up to date with its booking: a new job starts from where the car really is, never with a jump
  function sync(id, t) {
    const e = engine(), p = poseOf(id, t), a = p.a, base = p.path;
    let L = lives.get(id);
    if (!L) {
      L = { base, trip: a.kind === 'patrol' ? { path: base } : a.trip, loop: a.kind === 'patrol', s: p.s, v: p.v, change: straight(), y: ctx.deckY(p.x, p.z, p.yaw), wait: 0 };
      lives.set(id, L); return L;
    }
    if (L.base === base) { L.next = null; return L; }
    // A new job. The route is prepared first and the car keeps to its old road until the new one can be joined exactly
    // where the car is. A car on screen is never moved to another place.
    const ms = performance.now();
    if (L.next === base && ms < L.retryAt) return L;
    L.next = base; L.retryAt = ms + 1500;
    const loop = a.kind === 'patrol', here = pose(L.trip.path, L.change, L.s);
    // where does the new route pass the car, going the same way?
    const nearest = (path, upTo) => {
      let best = null;
      for (let s = 0; s <= Math.min(path.len, upTo); s += 1) {
        const q = e.pointAt(path, s), d = Math.hypot(q.x - here.x, q.z - here.z);
        if ((!best || d < best.d) && Math.cos(q.yaw - here.yaw) > 0.8) best = { s, d, q, along: Math.abs((here.x - q.x) * Math.sin(q.yaw) + (here.z - q.z) * Math.cos(q.yaw)) };
      }
      return best && best.d < 22 && best.along < 3 ? best : null;
    };
    // a moving car is not handed a turn whose light is red when it is already too close to stop for it: it waits for a better moment
    const fair = (trip, at) => { const h = trip.holds.find(q => q.s >= at.s - 1.5); return !h || h.open(t) || L.v * L.v / (2 * HARD_BRAKE) <= h.s - at.s + 1 || L.v < 1; };
    const join = (trip, isLoop, at, then) => {
      const lat = -(here.x - at.q.x) * Math.cos(at.q.yaw) + (here.z - at.q.z) * Math.sin(at.q.yaw), v = L.v;
      goTo(L, trip, isLoop); L.s = at.s; L.v = v; L.base = base; L.then = then; L.next = null;
      if (Math.abs(lat) > 0.5) L.change = { from: lat, to: 0, s0: at.s + 4, len: Math.max(18, Math.min(60, turnAhead(trip.path, at.s + 4) - 6)) };
    };
    const direct = nearest(base, 260);
    if (direct && fair(base, direct)) join(loop ? { path: base } : a.trip, loop, direct, null);
    else {
      const goal = loop ? e.homeSpot(id) : e.legAt(base, base.len);
      const trip = e.planTrip(e.legAt(L.trip.path, L.s), goal, { start: t, vmax: V_BOOKED, pullIn: !loop && a.kind !== 'return' });
      const at = trip && nearest(trip.path, 80);
      if (at && fair(trip.path, at)) join(trip, false, at, loop ? base : null);
      else if (!slotOf(id)) { goTo(L, loop ? { path: base } : a.trip, loop); L.s = p.s; L.base = base; L.then = null; L.next = null; }   // out of sight only
    }
    return L;
  }
  function turnAhead(path, s) { let d = Infinity; for (const q of path.turns) if (q.s1 > s) d = Math.min(d, Math.max(0, q.s0 - s)); return d; }
  // one step of driving; list = what is solid around it (empty when the taxi is too far away to be drawn)
  function step(id, dt, list) {
    const e = engine(), t = now(), L = sync(id, t), path = L.trip.path;
    if (dt <= 0) return L;
    const vmax = L.loop ? V_PATROL : V_BOOKED, end = L.loop ? Infinity : path.len - L.s, seen = list.length > 0;
    const before = pose(path, L.change, L.s), s0 = L.s;
    let redLight = false;

    if (L.back != null) {   // reversing: slowly, along its own track, and only if nothing is behind
      const room = clear(path, L.change, L.s, list, 16, -1).gap;
      L.v = room < 4 ? 0 : Math.min(REVERSE_V, L.v + 5 * dt);
      L.guard = room < 4 ? L.guard + dt : 0;
      if (L.guard > 1) { L.back = L.s; L.guard = 0; }                        // something is behind: stop reversing and think again
      L.s = Math.max(L.back, L.s - L.v * dt);
      if (L.s <= L.back + 0.1) { L.back = null; L.v = 0; L.wait = 0; if (L.reroute) reroute(id, L); }
    } else {
      let lim = vmax;
      if (!L.loop) lim = Math.min(lim, L.then ? V_PATROL : Math.sqrt(2 * BRAKE * Math.max(0, end)));   // no stop before rejoining the patrol
      for (const q of path.turns) if (q.s1 > L.s && q.s0 < L.s + 520) lim = Math.min(lim, Math.sqrt((q.v || TURN_V) ** 2 + 2 * TURN_BRAKE * Math.max(0, q.s0 - L.s)));
      // red lights, on the clock as it is now. The taxi waits BEHIND the stop line, and only goes on if it can clear the junction.
      const hold = path.holds.find(h => h.s >= L.s - 1.5);
      let atLight = false;
      if (hold) {
        const d = hold.s - L.s;
        if (L.going === hold && d > 1 && L.v < 1) L.going = null;             // held up before the line: look at the light again
        if (L.going !== hold && d < L.v * L.v / (2 * BRAKE) + 40) {
          const reach = Math.max(0, d + 9) / Math.max(L.v, 14);
          let go = !hold.tram?.() && hold.open(t) && hold.open(t + reach);
          if (go && seen && d < 30) {                                         // is something standing in the junction or just past it?
            const c = clear(path, L.change, L.s, list, d + hold.span), w = c.what;
            if (w && c.gap > d + 2) {
              if (!L.box || Math.hypot(w.x - L.box.x, w.z - L.box.z) > 1) L.box = { x: w.x, z: w.z, t: 0 };
              else L.box.t += dt;
              if (L.box.t > 0.4 && L.box.t < 6) go = false;                    // wait at the line, not in the middle (6 s at most)
            } else L.box = null;
          }
          const cannotStop = L.v * L.v / (2 * HARD_BRAKE) > d + 3;
          if ((go && d <= 1.5) || (!go && cannotStop)) L.going = hold;
          if (!go && L.going !== hold) { const bd = BRAKE * dt; lim = Math.min(lim, Math.max(0, Math.sqrt(bd * bd + 2 * BRAKE * Math.max(0, d)) - bd)); atLight = d < 90; redLight = atLight; }
        }
      }
      for (const q of path.holds) {   // lights further on that will be red: slow for them in good time
        const d = q.s - L.s;
        if (q !== hold && d > 0 && d < 520 && (!hold || q.s > hold.s) && !q.open(t + d / Math.max(L.v, 14))) { const bd = BRAKE * dt; lim = Math.min(lim, Math.sqrt(bd * bd + 2 * BRAKE * d) - bd); }
      }
      // what is in the way, and which lane to use
      if (seen) {
        const c = L.change, changing = c.from !== c.to && L.s < c.s0 + c.len;
        const look = 40 + L.v * 2.2, ahead = clear(path, c, L.s, list, look);
        if (changing) lim = Math.min(lim, Math.max(24, Math.min(85, c.len * 0.8)));   // change lane without losing much speed
        else {
          const lane = c.to;
          if (lane !== 0 && !laneAlong(path, lane, L.s, L.s + 90)) {             // this lane ends ahead (narrower road or corner): move back
            if (laneFree(path, 0, L.s, list, 50)) L.change = { from: lane, to: 0, s0: L.s + 3, len: 60 };
            else lim = Math.min(lim, Math.sqrt(2 * BRAKE * 20));
          } else if (ahead.gap < look && end > 90 && ahead.gap >= 16) {          // go round, if a real lane beside is free
            const len = Math.max(34, Math.min(110, (ahead.gap - 2) / 0.65));
            for (const o of [0, 12, -12]) if (Math.abs(o - lane) === 12 && laneAlong(path, o, L.s, L.s + len + 40) && turnAhead(path, L.s) > len && laneFree(path, o, L.s, list, Math.max(70, ahead.gap + 30))) { L.change = { from: lane, to: o, s0: L.s + 3, len }; L.wait = 0; break; }
          } else if (lane !== 0 && laneFree(path, 0, L.s, list, look + 30)) L.change = { from: lane, to: 0, s0: L.s + 6, len: 66 };
        }
        const gap = clear(path, L.change, L.s, list, look).gap;
        // if there is a lane to overtake in, hang back far enough to pull out into it (not when queuing at a red light)
        const passable = !redQueue(L, t) && [12, -12].some(o => Math.abs(L.change.to + o) <= 12 && laneAlong(path, L.change.to + o, L.s, L.s + 90));
        lim = Math.min(lim, Math.sqrt(2 * BRAKE * Math.max(0, gap - (passable ? 20 : 4))));   // queue behind it; off again as soon as it is clear
        // stuck behind something that does not move: make room to change lane, or go back and take another road
        const what = ahead.what;
        if (what && ahead.gap < 26 && L.v < 1 && !atLight) {
          if (!L.still || Math.hypot(what.x - L.still[0], what.z - L.still[1]) > 2) { L.still = [what.x, what.z]; L.wait = 0; }
          if (!redQueue(L, t)) L.wait += dt;
          if (L.wait > 1.5) {
            if (end < 90 && !L.loop && !L.then) L.stopHere = true;                          // nearly there: wait behind the bus or obstacle, on the asphalt, and let the passenger walk over
            else if (L.wait > BACK_S && ahead.gap < 22 && [12, -12].some(o => laneAlong(path, L.change.to + o, L.s - 20, L.s + 70) && Math.abs(L.change.to + o) <= 12 && laneFree(path, L.change.to + o, L.s - 20, list, 70))) { L.back = Math.max(0, L.s - (30 - ahead.gap)); L.reroute = null; }
            else if (L.wait > BACK_S) { planBack(L); L.wait = BACK_S - 4; }
          }
        } else L.wait = 0;
      }
      if (L.stopHere) { lim = 0; if (seen && clear(path, L.change, L.s, list, 30).gap === Infinity) L.stopHere = false; }
      // smooth: the throttle comes in gradually, then the car builds up speed
      if (lim > L.v) { L.acc = Math.min(accelAt(L.v, vmax), (L.acc || 1) + (vmax > V_PATROL + 1 ? 16 : 6) * dt); L.v = Math.min(lim, L.v + L.acc * dt); }
      else { L.acc = 1; L.v = Math.max(lim, L.v - HARD_BRAKE * dt); }
      L.s = Math.min(path.len, L.s + L.v * dt);
    }
    // collision guard: never move into anything solid
    if (seen && L.s !== s0) {
      const after = pose(path, L.change, L.s), a = body(after.x, after.z, after.yaw), b = body(before.x, before.z, before.yaw);
      if (list.some(o => overlap(a, o) && !overlap(b, o))) {
        L.s = s0; L.v = 0;
        if (L.back == null) {   // a corner of the car would touch something: do not sit there for ever
          L.guard += dt;
          if (L.guard > BACK_S && clear(path, L.change, L.s, list, 16, -1).gap > 10) { L.back = Math.max(0, L.s - 14); L.reroute = null; L.guard = 0; L.tries = (L.tries || 0) + 1; if (L.tries > 2) { L.back = null; planBack(L); L.tries = 0; } }
        }
      } else if (L.back == null && L.v > 3) L.guard = L.tries = 0;
    }
    if (mine && mine.completed_at == null && mine.taxi === id && seen) unstick(id, L, dt, list, L.v < 1 && (redLight || redQueue(L, t)));
    else L.blocked = false;
    L.atLight = redLight && L.v < 1;
    if (L.loop && L.s >= path.len - 0.5) { L.s = 0; L.change = straight(); L.hold = L.going = null; }
    else if (!L.loop && L.then && path.len - L.s < 0.5) { const loop = L.then; goTo(L, { path: loop }, true); L.then = null; }
    const at = pose(L.trip.path, L.change, L.s);
    L.y = ctx.heightAt ? ctx.heightAt(at.x, at.z, L.y) : ctx.deckY(at.x, at.z, at.yaw);
    return L;
  }
  // a red light just ahead: whatever stands in front is queuing for the green, so that time does not count as being blocked
  const redQueue = (L, t) => L.trip.path.holds.some(h => h.s >= L.s - 1.5 && h.s - L.s < 220 && (h.tram?.() || !h.open(t)));
  // ---- stuck timer (the booked taxi only). "Stuck" = the car has not really got away from a spot for 8 s, red lights not counted.
  // Reversing and changing road do not restart it: it is measured from where the car is, not from the route.
  const STUCK_S = 8, AWAY = 40;
  function unstick(id, L, dt, list, atLight) {
    const path = L.trip.path, here = pose(path, L.change, L.s);
    const reset = () => { L.anchor = [here.x, here.z]; L.stuck = 0; L.tries = 0; L.stage = 0; L.blocked = false; };
    if (L.back != null) { L.revT = (L.revT || 0) + dt; if (L.revT > 6) { L.back = L.reroute = null; L.revT = 0; } }   // never reverse for ever
    else L.revT = 0;
    if (!L.anchor || Math.hypot(here.x - L.anchor[0], here.z - L.anchor[1]) > AWAY) return reset();
    if (L.stopHere || (!L.loop && !L.then && path.len - L.s < 30)) return reset();   // arrived
    if (atLight) return;
    L.stuck += dt;
    if (L.stuck < STUCK_S) return;
    L.stuck = 0; L.stage++;
    // nobody can see it: pass the blockage, but never through a red light
    if (!(riding && mine && mine.taxi === id) && !canSee(here.x, L.y, here.z)) {
      const red = path.holds.find(h => h.s >= L.s - 1.5 && (h.tram?.() || !h.open(now())));
      const end = Math.min(path.len, L.s + 300, red ? Math.max(L.s, red.s) : Infinity);
      for (let s = L.s + 20; s <= end; s += 8) {
        const q = pose(path, L.change, s);
        if (canSee(q.x, L.y, q.z) || hits(body(q.x, q.z, q.yaw), list) || clear(path, L.change, s, list, 12).gap < 12) continue;
        L.s = s; L.y = ctx.deckY(q.x, q.z, q.yaw); L.v = 0; L.back = L.reroute = L.going = null;   // keep the height of where it now is L.blocked = false; L.anchor = null; return;
      }
    }
    // somebody is watching (or there is no free spot yet): change lane, else reverse and take another road
    L.blocked = true;
    if (L.back != null) return;
    const lane = L.change.to, o = [0, 12, -12].find(q => Math.abs(q - lane) === 12 && laneAlong(path, q, L.s, L.s + 70) && laneFree(path, q, L.s, list, 50));
    const behind = clear(path, L.change, L.s, list, 24, -1).gap;
    if (o != null && L.stage % 2) L.change = { from: lane, to: o, s0: L.s + 3, len: 36 };
    else if (behind > 10 && L.stage * STUCK_S >= BACK_S) {
      planBack(L, 800);
      if (L.back == null) { L.reroute = null; L.back = Math.max(0, L.s - Math.min(16, behind - 4)); }
    }
  }
  // ---- time of arrival: worked out again every 5 s from where the taxi is now, with the lights as they will be
  let est = null;
  function eta(L) {
    const t = now();
    if (est && est.ride === riding && t - est.at < 5) return Math.max(0, est.secs - (t - est.at));
    const e = engine(), path = L.trip.path, at = L.s;
    let secs = null;
    if (L.loop || L.then) {   // not on the booked route yet (or on a way round): from here to where that route ends
      const goal = L.then || L.base, trip = e.planTrip(e.legAt(path, at), e.legAt(goal, goal.len), { start: t, vmax: V_BOOKED, pullIn: true });
      secs = trip?.dur;
    } else if (path.len - at > 1) {
      const rest = { len: path.len - at, holds: path.holds.filter(h => h.s >= at - 1.5).map(h => ({ ...h, s: h.s - at })), turns: path.turns.filter(q => q.s1 > at).map(q => ({ ...q, s0: q.s0 - at, s1: q.s1 - at })) };
      secs = e.simulate(rest, t, V_BOOKED).dur;
    } else secs = 0;
    if (secs == null) return null;
    est = { at: t, secs, ride: riding };
    return secs;
  }
  function planBack(L, far = 260) {   // the road is blocked with no way round: back up to the last junction
    const M = L.trip.path.marks, e = engine();
    let i = 0; while (i < M.length - 1 && L.s > M[i].s1) i++;
    if (i < 1 || L.s - M[i - 1].s1 > far) return;
    const c = pose(L.trip.path, L.change, L.s);
    if (mine && lives.get(mine.taxi) === L && !riding && !canSee(c.x, L.y, c.z)) return;   // unseen: the stuck timer passes the blockage instead
    const prev = M[i - 1], here = e.arcBetween(M[i].u, M[i].v), back = e.arcBetween(M[i].v, M[i].u);
    L.back = Math.max(0, prev.s1 - 6);
    L.reroute = { from: { arc: e.arcBetween(prev.u, prev.v), along: Math.max(1, prev.q1 - 6) }, avoid: new Set([here, back]) };
  }
  function reroute(id, L) {
    const e = engine(), r = L.reroute, loop = L.loop || !!L.then, goal = loop ? e.homeSpot(id) : e.legAt(L.trip.path, L.trip.path.len);
    const kind = activity(id).kind, trip = e.planTrip(r.from, goal, { start: now(), vmax: V_BOOKED, avoid: r.avoid, pullIn: !loop && kind !== 'return' });
    L.reroute = null;
    if (!trip) return;   // no other road: stay put until it clears
    const then = loop ? (L.then || L.trip.path) : null, y = L.y, lat = latNow(L);
    goTo(L, trip, false); L.then = then; L.y = y;
    if (Math.abs(lat) > 0.5) L.change = { from: lat, to: 0, s0: 4, len: 60 };
  }

  function drive(s, dt) {
    const id = s.id;
    let L = sync(id, now());
    const list = obstacles(s.root.visible ? s.root.position.x : pose(L.trip.path, L.change, L.s).x, s.root.visible ? s.root.position.z : pose(L.trip.path, L.change, L.s).z, s, L.y);
    if (!list.length) list.push({ x: 1e9, z: 1e9, yaw: 0, hw: 0, hl: 0 });
    L = step(id, dt, list);
    const path = L.trip.path, q = pose(path, L.change, L.s), p = engine().pointAt(path, L.s);
    const back = L.back != null, v = back ? -L.v : L.v;
    // the front wheels point the way the front of the car is going
    const nose = place(path, L.change, L.s + WHEELBASE / 2 + 3);
    const turn = Math.atan2(nose.x - q.front.x, nose.z - q.front.z) - q.yaw;
    const steer = Math.max(-0.62, Math.min(0.62, Math.atan2(Math.sin(turn), Math.cos(turn)) * 1.5));
    s.stopped = L.v < 0.5; s.speed = v;

    s.root.position.set(q.x, 0.3 + L.y, q.z);
    s.root.rotation.y = q.yaw;
    s.root.visible = true;

    const wh = s.car.userData.wheels;
    for (const w of wh.spin) w.rotation.x += v / VS / wh.radius * dt;
    for (const w of wh.steer) w.rotation.y = steer;
    const c = L.change;
    const on = turns => (path.signals || []).find(g => !!g.turn === turns && L.s >= g.s0 && L.s <= g.s1);
    const lamp = g => g ? (g.side === 'L' ? 1 : 2) : 0;
    let sig = lamp(on(true)) || (Math.abs(c.to - c.from) > 3 && L.s < c.s0 + c.len ? (c.to > c.from ? 2 : 1) : 0) || lamp(on(false));
    if (L.wait > 3 || back) sig = 3;
    s.car.userData.setLights({ head: ctx.isDark(), brake: !back && (L.v < 0.6 || (L.lastV ?? 0) - L.v > 4 * dt), reverse: back, ...ctx.sigLit(sig) });
    L.lastV = L.v;

    // only my own taxi builds a driver and cabin: building them for passing taxis made the game stutter
    const own = !!mine && mine.taxi === id, inside = riding && own;
    // saloon light, 6.30 pm to 6.30 am: on while the taxi stands waiting for its passenger and, at the destination, until the passenger gets out
    const m = lagosMinutesOfDay(), trip = livePose(id), lit = (m >= 18 * 60 + 30 || m < 6 * 60 + 30) && (trip.kind === 'dispatch' || trip.kind === 'ride') && !!trip.done;
    const occ = !own ? (lit ? 'on' : 'off') : inside && (ctx.cameraMode() === 1 || ctx.cameraMode() === 3) ? 'open' : 'on';
    if (occ !== s.occ) { s.occ = occ; s.car.userData.setOccupant?.(occ !== 'off', false, occ === 'open'); s.lit = null; }   // windows see-through so the light shows
    if (lit !== s.lit) { s.lit = lit; s.car.userData.setCabinLight?.(lit); }
    if (own) { s.car.userData.setSteer?.(steer * 3); s.car.userData.setSpeed?.(Math.abs(v) * UNIT_KMH); }
  }

  // ---------------------------------------------------------------- server
  const missing = e => !!e && (e.code === 'PGRST202' || e.code === 'PGRST205' || e.code === '42883' || /could not find|does not exist/i.test(e.message || ''));
  async function rpc(name, args) {
    const { data, error } = await sb().rpc(name, args);
    if (error) { if (missing(error)) setupMissing = true; throw error; }
    return data;
  }
  async function poll() {
    if (pollBusy || !sb() || !uid) return;
    pollBusy = true;
    try {
      const data = await rpc('til_taxi_state');
      setupMissing = false;
      apply(data?.rows || []);
    } catch (e) { if (!missing(e)) console.warn('LagTaxi:', e.message || e); }
    finally { pollBusy = false; pollAt = performance.now(); }
  }
  function apply(list) {
    const had = mine;
    rows = list.map(r => ({ ...r, taxi: r.taxi_id - 1 }));
    byTaxi = new Map(rows.map(r => [r.taxi, r]));
    mine = rows.filter(r => r.mine && r.completed_at == null).sort((a, b) => b.booked_at - a.booked_at)[0] || null;
    if (mine && mine.boarded_at != null && !riding && !boarding) startRiding();            // page was reloaded in mid-journey
    if (riding && !mine) { const r = had && byTaxi.get(had.taxi); finishRiding(!leaving && r && r.id === had.id ? 'Your journey has ended.' : null); }
    const live = new Set(rows.map(r => String(r.id)));
    for (const k of trips.keys()) if (!live.has(k.split(':')[0])) trips.delete(k);
    dirty = true;
  }

  // ---------------------------------------------------------------- booking (used by the phone)
  const freeIds = t => { const out = []; for (let id = 0; id < TAXI_COUNT; id++) { const r = byTaxi.get(id); if (!r || (r.completed_at != null && t >= r.free_at)) out.push(id); } return out; };
  function candidates(pickup) {
    const e = engine(), t = now(), pick = e.snap(pickup.x, pickup.z);
    if (!pick) return [];
    const list = e.nearest(pick, freeIds(t), id => e.patrolPosition(id, offsetOf(id), t)).slice(0, 4);
    for (const c of list) { const from = e.patrolPosition(c.id, offsetOf(c.id), t); c.trip = e.planTrip(from, pick, { start: t, vmax: V_BOOKED, pullIn: true, fromPoint: from }); c.eta = c.trip ? c.trip.dur : 1e9; }
    return list.filter(c => c.trip).sort((a, b) => a.eta - b.eta);                        // shortest DRIVING TIME, red lights included
  }
  async function book(dest, pickupLabel) {
    if (busy) return { ok: false, message: 'Your booking is already being sent.' };
    if (!uid || !sb()) return { ok: false, message: 'Sign in to book a LagTaxi.' };
    if (riding || mine) return { ok: false, message: 'You already have a taxi.' };
    if (ctx.busy()) return { ok: false, message: 'Get out of your car or bus before booking.' };
    busy = true;
    try {
      await poll();
      if (setupMissing) return { ok: false, message: 'LagTaxi is not switched on yet (database setup not installed).' };
      const pickup = { x: player.position.x, z: player.position.z };
      const request = crypto.randomUUID();                                                 // the same id on every retry: one charge only
      for (const c of candidates(pickup)) {
        const res = await rpc('til_taxi_book', { p_request_id: request, p_taxi_id: c.id + 1, p_pickup_x: pickup.x, p_pickup_z: pickup.z, p_dest_x: dest.x, p_dest_z: dest.z, p_pickup_label: pickupLabel || null, p_dest_label: dest.name || null, p_eta_seconds: Math.ceil(c.eta) });
        if (res?.ok) { await poll(); try { window.tilRefreshPlayerData?.(); } catch (_) {} return { ok: true, taxi: code(c.id), eta: c.eta }; }
        if (res?.reason === 'taxi_taken') { await poll(); continue; }
        return { ok: false, reason: res?.reason, message: res?.reason === 'insufficient' ? `Insufficient balance. The fare is ₦${FARE_NGN}. Nothing was taken from your wallet.` : res?.reason === 'already_booked' ? 'You already have a taxi.' : res?.reason === 'wallet_blocked' ? 'Your wallet is restricted, so a taxi cannot be booked.' : res?.reason === 'no_wallet' ? 'Your wallet is not ready yet.' : 'The booking could not be made.' };
      }
      return { ok: false, message: 'No free taxi can reach you right now. Nothing was charged.' };
    } catch (e) { return { ok: false, message: 'Network problem: ' + (e.message || e) + '. Press PAY again; you cannot be charged twice for this booking.' }; }
    finally { busy = false; }
  }
  async function finish() {   // ends my booking: after a journey, or a cancel before boarding
    if (!mine || busy) return { ok: false };
    busy = true;
    try {
      const tr = tripsFor(mine), a = activity(mine.taxi);
      const base = a.trip || tr.dispatch, t = now();
      const L = lives.get(mine.taxi), e = engine();
      const back = L ? e.planTrip(e.legAt(L.trip.path, L.s), e.homeSpot(mine.taxi), { start: t, vmax: V_BOOKED }) : makeReturn(mine.taxi, base, Math.max(0, Math.min(base.dur, a.t)), t);
      const res = await rpc('til_taxi_finish', { p_booking: mine.id, p_return_seconds: Math.ceil(back?.dur || 60) });
      await poll();
      if (res?.refunded) { try { window.tilRefreshPlayerData?.(); } catch (_) {} }
      return res || { ok: false };
    } catch (e) { return { ok: false, message: e.message || String(e) }; }
    finally { busy = false; }
  }

  // ---------------------------------------------------------------- boarding and leaving (E), like the bus
  function myPose() { return mine ? livePose(mine.taxi) : null; }
  function arrived(p, slot) {
    if (!p || p.kind !== 'dispatch') return false;
    return !!p.done && !!slot;
  }
  function side(slot, dist, along = 0) {   // a point beside the car: dist > 0 = the kerb side (right), along > 0 = forward
    const r = slot.root, yaw = r.rotation.y, fx = Math.sin(yaw), fz = Math.cos(yaw);
    return [r.position.x - fz * dist + fx * along, r.position.z + fx * dist + fz * along];
  }
  function canBoard() {
    if (riding || boarding || !mine || mine.boarded_at != null || ctx.busy()) return null;
    const slot = slotOf(mine.taxi), p = myPose();
    if (!slot || !arrived(p, slot)) return null;
    return Math.hypot(slot.root.position.x - player.position.x, slot.root.position.z - player.position.z) < 34 ? slot : null;
  }
  async function board() {
    const slot = canBoard();
    if (!slot || busy) return false;
    busy = true;
    const door = side(slot, ctx.HALF_W + 1.4, -3);
    boarding = { from: [player.position.x, player.position.z], to: door, t: 0 };
    try {
      const rideGuess = makeRide({ ...mine, boarded_at: now() }, tripsFor(mine).dispatch);
      const res = await rpc('til_taxi_board', { p_booking: mine.id, p_ride_seconds: Math.ceil(rideGuess?.dur || 600) });
      if (!res?.ok) { boarding = null; ctx.toast('This taxi can no longer be boarded.'); await poll(); return true; }
      await poll();
      if (mine && mine.boarded_at != null) startRiding();
    } catch (e) { boarding = null; ctx.toast('Could not board: ' + (e.message || e)); }
    finally { busy = false; }
    return true;
  }
  function startRiding() {
    riding = true; lastYaw = null; doneSince = 0; player.visible = false;
    coarse();
    const p = myPose();
    if (p) ctx.faceAlong(p.yaw);
    ctx.toast('You are in your LagTaxi. Press E to get out when you arrive.');
  }
  function finishRiding(message) {
    const slot = pool.find(s => s.occ === 'open');
    if (slot) { slot.occ = null; }
    riding = false; boarding = null; player.visible = true; player.position.y = 0;
    if (message) ctx.toast(message);
  }
  async function leave() {
    if (!riding || !mine) return false;
    const p = myPose(), slot = slotOf(mine.taxi);
    const st = status();
    if (!p || p.kind !== 'ride' || (st.state !== 'completing' && !st.blocked)) { ctx.toast('You can get out when the taxi reaches your destination.'); return true; }
    const spots = slot ? [side(slot, ctx.HALF_W + 3), side(slot, ctx.HALF_W + 6), side(slot, -(ctx.HALF_W + 3)), side(slot, ctx.HALF_W + 3, -8)] : [[p.x, p.z]];
    leaving = true;
    const res = await finish();
    leaving = false;
    if (!res?.ok) { ctx.toast('Could not end the journey. Press E again.'); return true; }
    if (riding) finishRiding(null);
    const spot = spots.find(q => ctx.walkable(q[0], q[1])) || spots[0];
    player.position.set(spot[0], ctx.deckY(spot[0], spot[1], 0), spot[1]); player.visible = true;
    ctx.toast(st.state === 'completing' ? 'You have arrived. Thank you for riding LagTaxi.' : 'You left the taxi in traffic.');
    return true;
  }
  function interact() {   // the E key; false = nothing to do with a taxi
    if (riding) { leave(); return true; }
    if (boarding) return true;
    if (canBoard()) { board(); return true; }
    return false;
  }

  // ---------------------------------------------------------------- the E button on screen
  document.head.insertAdjacentHTML('beforeend', `<style>#tilTaxiUi{position:fixed;left:50%;transform:translateX(-50%);top:calc(58px + env(safe-area-inset-top));z-index:1502;display:none;align-items:center;gap:10px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:5px 6px 5px 14px;border-radius:999px;background:rgba(8,28,18,.92);color:#fff;font:13px/1.2 "DM Sans",system-ui,sans-serif;white-space:nowrap;box-shadow:0 4px 16px rgba(0,0,0,.35)}#tilTaxiUi.on{display:flex}#tilTaxiUi b{color:#ffd000}#tilTaxiUi small{font-size:13px;font-weight:700;overflow:hidden;text-overflow:ellipsis}#tilTaxiUi button{border:0;border-radius:999px;padding:8px 14px;background:#ffd000;color:#2b2100;font:800 12px "DM Sans",system-ui,sans-serif;cursor:pointer}</style>`);
  const ui = document.createElement('div'); ui.id = 'tilTaxiUi';
  ui.innerHTML = '<b></b><small></small><button type="button"></button>';
  document.body.appendChild(ui);
  ui.querySelector('button').addEventListener('click', () => interact());
  const mmss = s => { s = Math.max(0, Math.round(s)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; };
  function timeLeft(p) {   // driving time still to go along the route the car is really on
    if (!p) return 0;
    const trip = p.live ? p.live.trip : p.a.trip, S = trip?.samples;
    if (!S) return p.a.trip ? Math.max(0, p.a.trip.dur - Math.max(0, p.a.t)) : 0;
    if (p.done) return 0;
    let i = 0; while (i < S.length - 1 && S[i] < p.s) i++;
    return Math.max(0, trip.dur - i * 0.25);
  }
  function status() {
    if (!mine) return { state: 'none', setupMissing };
    const p = myPose(), slot = slotOf(mine.taxi), L = lives.get(mine.taxi);
    const left = p?.done ? 0 : (L && eta(L)) ?? timeLeft(p);
    // the line still to be driven, for the phone map: read from the route the car is on, so it changes with a re-route
    const route = L ? L.trip.path.P.filter(q => q.s >= L.s).map(q => [q.x, q.z]) : null;
    const base = { route, taxi: code(mine.taxi), dest: mine.dest_label || 'your destination', eta: left, pose: p, blocked: !!L?.blocked, light: !!L?.atLight };
    if (riding) return { ...base, state: p.kind === 'ride' && p.done ? 'completing' : 'occupied' };
    if (boarding) return { ...base, state: 'boarding' };
    return { ...base, state: arrived(p, slot) || (p?.done) ? 'arrived' : 'dispatched' };
  }
  function updateUi() {
    const st = status(), show = st.state !== 'none';
    ui.classList.toggle('on', show);
    if (!show) return;
    const btn = ui.querySelector('button'), t = mmss(st.eta);
    ui.querySelector('b').textContent = st.taxi;
    ui.querySelector('small').textContent = st.blocked && st.state === 'dispatched' ? `in traffic · arrives in ${t}` : st.blocked && st.state === 'occupied' ? `in traffic · destination in ${t}` : st.light && st.state === 'dispatched' ? `at a red light · arrives in ${t}` : st.light && st.state === 'occupied' ? `at a red light · destination in ${t}` : st.state === 'dispatched' ? `arrives in ${t}` : st.state === 'arrived' ? 'is here' : st.state === 'boarding' ? 'boarding…' : st.state === 'occupied' ? `destination in ${t}` : 'you have arrived';
    const action = !riding && canBoard() ? 'E · ENTER' : riding && (st.state === 'completing' || st.blocked) ? 'E · EXIT' : '';
    btn.textContent = action; btn.style.display = action ? '' : 'none';
  }

  // ---------------------------------------------------------------- per frame
  function update(dt) {
    const id = ctx.getUserId();
    if (id !== uid) {
      uid = id; rows = []; byTaxi = new Map(); mine = null; est = null; trips.clear(); lives.clear(); near = [];
      if (riding) finishRiding(null);
      for (const s of pool) { s.root.visible = false; s.id = -1; }
      ui.classList.remove('on');
      if (uid) poll();
    }
    if (!uid || !ctx.ready()) return;
    const e = engine(), ms = performance.now();
    if (warm < TAXI_COUNT && !(++frames % 4)) { e.patrolAt(warm, offsetOf(warm), now()); warm++; }   // one patrol every fourth frame: no freeze at start
    if (ms - pollAt > POLL_MS) poll();
    if (ms - coarseAt > 700 || dirty) { coarseAt = ms; dirty = false; coarse(); updateUi(); }
    for (const s of pool) if (s.id >= 0) drive(s, dt);
    if (mine && mine.completed_at == null && !slotOf(mine.taxi)) step(mine.taxi, dt, []);   // out of sight: my taxi still drives on
    if (boarding && !riding) {   // walk to the rear door before getting in
      boarding.t = Math.min(1, boarding.t + dt / 0.9);
      const k = boarding.t, x = boarding.from[0] + (boarding.to[0] - boarding.from[0]) * k, z = boarding.from[1] + (boarding.to[1] - boarding.from[1]) * k;
      player.rotation.y = Math.atan2(boarding.to[0] - boarding.from[0], boarding.to[1] - boarding.from[1]); player.position.x = x; player.position.z = z;
    }
    if (riding && mine) {
      const slot = slotOf(mine.taxi);
      if (slot) {
        boarding = null; player.visible = false;
        player.position.set(slot.root.position.x, slot.root.position.y - 0.3, slot.root.position.z); player.rotation.y = slot.root.rotation.y;
        if (lastYaw != null) ctx.turnView(Math.atan2(Math.sin(player.rotation.y - lastYaw), Math.cos(player.rotation.y - lastYaw)));
        lastYaw = player.rotation.y;
      }
      const st = status();
      if (st.state === 'completing') { if (!doneSince) doneSince = ms; else if (ms - doneSince > AUTO_EXIT_S * 1000) { doneSince = ms; leave(); } } else doneSince = 0;
    }
  }

  const api = {
    update, interact, book, cancel: finish, status, FARE_NGN, mmss,
    riding: () => riding, boarding: () => !!boarding,
    setupMissing: () => setupMissing, refresh: poll,
    forEachSolid(x, z, rad, fn) { for (const s of pool) if (s.id >= 0 && s.root.visible && Math.abs(s.root.position.x - x) <= rad && Math.abs(s.root.position.z - z) <= rad) fn(s); },
    engine, warmed: () => warm,
    // for the phone: the route from here to a destination
    preview(dest) {
      const e = engine(), from = e.snap(player.position.x, player.position.z), to = e.snap(dest.x, dest.z);
      if (!from || !to) return null;
      const trip = e.planTrip(from, to, { start: now(), vmax: V_BOOKED, pullIn: true });
      return trip ? { pts: trip.path.P.map(p => [p.x, p.z]), seconds: trip.dur, meters: trip.path.len * 0.31 } : null;
    },
    taxiXZ() { const p = myPose(); return p ? [p.x, p.z] : null; },
    live: id => lives.get(id), livePose
  };
  return api;
}
