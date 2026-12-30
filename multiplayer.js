// This Is Lagos - shared multiplayer world.
//
// How it works
//  * Live movement goes over Supabase Realtime BROADCAST (no database writes), up to 20 times a second per player.
//  * The world is cut into 1200-unit squares. A player sends to the channel of the square they stand in and listens to the
//    9 squares around them, so nobody receives traffic from players who are too far away to be seen.
//  * Received snapshots are buffered and drawn ~110 ms in the past, interpolated, so other players glide instead of jumping.
//  * Cars: whoever is driving a car broadcasts its position, speed and steering. Everyone else sees it drive.
//  * The database only keeps the LAST parked position (for logins), the driver lease and the PIN check (multiplayer-world-setup.sql).
//
// game.js passes in everything this module needs (scene access, avatar factory, car factory) through `ctx`.

const CELL = 1200;                 // world units per network square
const INTERP_MS = 160;             // remote objects are drawn this far in the past (must be longer than the slowest send interval, 100 ms)
const MAX_EXTRAP_MS = 120;         // if a packet is late, keep moving at the last speed for at most this long
const SNAP_DIST = 40;              // a jump bigger than this (teleport, entering a home) is not smoothed
const PLAYER_TIMEOUT = 5000;       // no packet for this long: the player has left
const CAR_TIMEOUT = 4000;          // no packet from a driver for this long: the car is treated as parked
const WALKER_R = 0.5;              // collision radius of a walking player (shared with game.js)
const POLL_MS = 4000;              // nearby-cars lookup (parked cars of players who are offline or out of range)
const DB_SAVE_MS = 500;            // driver position save to the database while driving

const rad = (a, b) => { const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return d; };
const r2 = v => Math.round(v * 100) / 100;

class Track {
  constructor() { this.s = []; this.avg = 100; }
  push(t, x, z, r, e) {
    const s = this.s, last = s[s.length - 1];
    if (last && t <= last.t) return;
    if (last && t - last.t < 1000) this.avg += ((t - last.t) - this.avg) * 0.15;   // how often packets really arrive
    s.push({ t, x, z, r, e: e || {} });
    if (s.length > 16) s.shift();
  }
  sample(now, out) {
    const s = this.s;
    if (!s.length) return false;
    const rt = now - Math.min(320, Math.max(INTERP_MS, this.avg * 1.8 + 30)), last = s[s.length - 1];
    if (s.length === 1 || rt >= last.t) {
      out.x = last.x; out.z = last.z; out.r = last.r; out.e = last.e;
      // late packet: carry on at the last speed, measured over at least 30 ms so two packets that arrived together cannot give a huge speed
      let prev = null;
      for (let i = s.length - 2; i >= 0; i--) if (last.t - s[i].t >= 30) { prev = s[i]; break; }
      if (prev && Math.hypot(last.x - prev.x, last.z - prev.z) < SNAP_DIST) {
        const dt = Math.min(Math.max(rt - last.t, 0), MAX_EXTRAP_MS), span = last.t - prev.t;
        out.x += (last.x - prev.x) / span * dt; out.z += (last.z - prev.z) / span * dt;
      }
      return true;
    }
    if (rt <= s[0].t) { const f = s[0]; out.x = f.x; out.z = f.z; out.r = f.r; out.e = f.e; return true; }
    for (let i = s.length - 2; i >= 0; i--) {
      const a = s[i], b = s[i + 1];
      if (rt >= a.t) {
        if (Math.hypot(b.x - a.x, b.z - a.z) > SNAP_DIST) { out.x = b.x; out.z = b.z; out.r = b.r; out.e = b.e; return true; }
        const k = (rt - a.t) / (b.t - a.t || 1);
        out.x = a.x + (b.x - a.x) * k; out.z = a.z + (b.z - a.z) * k; out.r = a.r + rad(a.r, b.r) * k; out.e = b.e;
        return true;
      }
    }
    return false;
  }
}

// Sender clock -> my clock. Packets carry the sender's own timestamp, so network jitter does not make the movement uneven.
class Clock {
  constructor() { this.off = null; }
  map(ts, now) {
    if (!Number.isFinite(ts)) return now;
    const raw = now - ts;
    if (this.off === null || raw < this.off) this.off = raw;         // the fastest packet shows the true offset
    else this.off += (raw - this.off) * 0.02;                          // follow slow clock drift
    return ts + this.off;
  }
}

export function createMultiplayer(ctx) {
  const THREE = ctx.THREE;
  const players = new Map();      // user id -> { track, avatar, label, name, apKey, seen, driving, pos }
  const carRecs = new Map();      // car id  -> { track, car, driver, seen, endAt }
  const channels = new Map();     // cell key -> realtime channel
  const walkerList = [];          // collision circles of walking remote players (rebuilt every frame)
  const tmp = { x: 0, z: 0, r: 0, e: null }, rideOut = { x: 0, y: 0, z: 0, r: 0 };
  let uid = null, running = false, ownCell = '', started = 0, busAcc = 0;
  let timers = [], lastSent = null, lastSentAt = 0, lastApAt = 0, lastApKey = '', sendAcc = 0, lastPoll = { x: 1e9, z: 1e9, t: 0 };
  let rpcMissing = false, setupWarned = false;
  const inflight = new Map();     // car id -> { busy, next } (one database write at a time per car, latest wins)
  let statusEl = null;

  const sb = () => window.tilSupabase;
  const cellOf = v => Math.floor(v / CELL);
  const cellKey = (cx, cz) => cx + '_' + cz;

  // ---------------------------------------------------------------- channels
  function syncChannels(x, z) {
    const cx = cellOf(x), cz = cellOf(z), own = cellKey(cx, cz), want = new Set();
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) want.add(cellKey(cx + i, cz + j));
    for (const [k, ch] of channels) if (!want.has(k)) { try { sb().removeChannel(ch); } catch (_) {} channels.delete(k); }
    for (const k of want) {
      if (channels.has(k)) continue;
      const ch = sb().channel('til-world-' + k, { config: { broadcast: { self: false, ack: false } } });
      ch.on('broadcast', { event: 's' }, m => { try { onState(m.payload); } catch (e) { console.warn('multiplayer state', e); } });
      ch.on('broadcast', { event: 'bd' }, m => { try { if (m.payload && m.payload.u !== uid) ctx.busDynIn?.(m.payload.l, m.payload.u); } catch (e) { console.warn('bus state', e); } });   // another game steering a bus
      ch.on('broadcast', { event: 'bye' }, m => { try { removePlayer(m.payload?.u); } catch (_) {} });
      ch.subscribe();
      channels.set(k, ch);
    }
    ownCell = own;
  }
  function send(event, payload) {
    const ch = channels.get(ownCell);
    if (!ch || ch.state !== 'joined') return;
    try { ch.send({ type: 'broadcast', event, payload }); } catch (_) {}
  }

  // ---------------------------------------------------------------- remote players
  function removePlayer(id) {
    const p = players.get(id);
    if (!p) return;
    p.avatar?.dispose?.(); if (p.label) { p.label.material.map?.dispose(); p.label.material.dispose(); }
    p.group && p.group.parent && p.group.parent.remove(p.group);
    players.delete(id);
  }
  function makeLabel(text) {
    const cv = document.createElement('canvas'); cv.width = 256; cv.height = 64;
    const g = cv.getContext('2d'); g.font = '700 30px system-ui,sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
    const t = String(text || 'Player').slice(0, 18), w = Math.min(248, g.measureText(t).width + 30);
    g.fillStyle = 'rgba(8,24,18,.66)'; g.beginPath(); g.roundRect ? g.roundRect(128 - w / 2, 10, w, 44, 14) : g.rect(128 - w / 2, 10, w, 44); g.fill();
    g.fillStyle = '#fff'; g.fillText(t, 128, 33);
    const tex = new THREE.CanvasTexture(cv); tex.colorSpace = THREE.SRGBColorSpace;
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthWrite: false }));
    sp.scale.set(5, 1.25, 1); sp.position.y = 3.5; sp.renderOrder = 5;
    return sp;
  }
  function buildLabelOnly(p, ap) {
    if (p.label) { p.group.remove(p.label); p.label.material.map?.dispose(); p.label.material.dispose(); }
    p.label = makeLabel(ap?.name || 'Player'); p.group.add(p.label); p.name = ap?.name || 'Player';
  }
  function buildPlayerVisual(p, ap) {
    p.avatar?.dispose?.(); if (p.label) { p.group.remove(p.label); p.label.material.map?.dispose(); p.label.material.dispose(); }
    p.avatar = ctx.createRemoteAvatar(ap || {});
    p.group.add(p.avatar.object);
    p.label = makeLabel(ap?.name || 'Player'); p.group.add(p.label);
    p.name = ap?.name || 'Player';
  }
  function ensurePlayer(id, ap) {
    let p = players.get(id);
    if (p) return p;
    p = { id, track: new Track(), clock: new Clock(), group: new THREE.Group(), avatar: null, label: null, name: '', apKey: '', gender: '', seen: 0, driving: null, anim: 0, sx: NaN, sz: NaN, sr: 0, far: 1e9 };
    p.group.visible = false; ctx.scene.add(p.group);
    if (ap) { buildPlayerVisual(p, ap); p.gender = genderOf(ap); }   // without the appearance there is nothing to draw yet (a guessed male figure used to appear first, then be replaced)
    players.set(id, p);
    return p;
  }
  const genderOf = ap => String(ap?.gender).toLowerCase() === 'female' ? 'female' : 'male';

  // ---------------------------------------------------------------- incoming state
  function onState(m) {
    if (!m || !running || m.u === uid) return;
    const now = performance.now();
    let p = players.get(m.u);
    if (m.ap) {
      const key = JSON.stringify(m.ap);
      if (!p) { p = ensurePlayer(m.u, m.ap); p.apKey = key; }
      else if (p.apKey !== key) {
        p.apKey = key;
        if (!p.avatar || p.gender !== genderOf(m.ap)) { buildPlayerVisual(p, m.ap); p.gender = genderOf(m.ap); }   // a different character is only built when the gender really changed
        else if (p.name !== (m.ap.name || 'Player')) buildLabelOnly(p, m.ap);
      }
    }
    if (!p) p = ensurePlayer(m.u, null);
    p.seen = now; p.driving = m.d || null; p.anim = m.a || 0;
    const t = p.clock.map(m.ts, now);
    p.track.push(t, m.x, m.z, m.r, { a: m.a || 0, d: m.d || null, b: Array.isArray(m.b) ? m.b : null });
    if (m.c) onCar(m.c, now, t);
  }
  function onCar(c, now, t) {
    if (!c || !c.id) return;
    const active = ctx.getActiveCar();
    if (active && active.id === c.id) return;           // never let an echo move the car I am driving
    let car = ctx.getCar(c.id);
    if (!car) car = ctx.createWorldCar({ id: c.id, name: c.nm, color: c.col, catalogId: c.cat, owner: c.own, x: c.x, z: c.z, yaw: c.r, temp: !!c.td });
    if (!car) return;
    if (c.td && c.dsp && c.dr) ctx.setDisplayRemote(c.dsp, true);   // the showroom copy of a car being test-driven is hidden while it drives
    let rec = carRecs.get(c.id);
    if (!rec) { rec = { id: c.id, track: new Track(), car, driver: null, seen: now, endAt: 0, sx: NaN, sz: NaN, sr: 0, dsp: c.td ? c.dsp : null }; carRecs.set(c.id, rec); }
    rec.car = car; rec.seen = now;
    rec.track.push(t == null ? now : t, c.x, c.z, c.r, { v: c.v || 0, s: c.s || 0, h: !!c.h, b: !!c.b, g: c.g || 0 });
    if (c.dr) { rec.driver = c.dr; rec.endAt = 0; car.remoteDriver = c.dr; car.remoteSeen = now; }
    else if (!rec.endAt) rec.endAt = now + INTERP_MS + 60;   // driver got out: finish the movement, then park the car
  }
  function finishCar(rec) {
    const car = rec.car, s = rec.track.s[rec.track.s.length - 1];
    if (car && s) { car.root.position.set(s.x, ctx.carRestY(car.root, s.x, s.z, s.r), s.z); car.root.rotation.y = s.r; ctx.applyRemoteCar(car, { x: s.x, z: s.z, r: s.r, e: { v: 0, s: 0, h: false, b: false } }, 0, true); }
    if (car) { car.remoteDriver = null; car.dbDriver = null; }
    if (rec.dsp) ctx.setDisplayRemote(rec.dsp, false);
    if (car && car.temp) ctx.removeTempCar(car);   // a test-drive car goes back to the showroom: nothing stays parked in the street
    carRecs.delete(rec.id);
  }

  // ---------------------------------------------------------------- per-frame update (called from animate)
  const ease = (cur, target, k) => Number.isFinite(cur) ? cur + (target - cur) * k : target;
  let lastRank = 0;
  function update(dt) {
    if (!running) return;
    const now = performance.now(), me = ctx.getLocal(), k = 1 - Math.exp(-dt * 22);   // tiny smoothing: hides the last bit of network jitter
    walkerList.length = 0;
    for (const [id, p] of players) {
      if (now - p.seen > PLAYER_TIMEOUT) { removePlayer(id); continue; }
      if (!p.track.sample(now, tmp)) continue;
      p.far = Math.hypot(tmp.x - me.x, tmp.z - me.z);
      if (!Number.isFinite(p.sx) || Math.hypot(tmp.x - p.sx, tmp.z - p.sz) > SNAP_DIST) { p.sx = tmp.x; p.sz = tmp.z; p.sr = tmp.r; }
      else { p.sx = ease(p.sx, tmp.x, k); p.sz = ease(p.sz, tmp.z, k); p.sr += rad(p.sr, tmp.r) * k; }
      p.riding = !!(tmp.e && tmp.e.b && ctx.ridePlace && ctx.ridePlace(tmp.e.b, rideOut));   // a passenger is placed from his bus's own pose, not from delayed coordinates
      if (p.riding) { p.sx = rideOut.x; p.sz = rideOut.z; p.sr = rideOut.r; p.group.position.set(rideOut.x, rideOut.y, rideOut.z); }
      else p.group.position.set(p.sx, 0, p.sz);
      p.group.rotation.y = p.sr;
      p.group.visible = !!p.avatar && !p.driving && p.far < 900;
      if (p.group.visible) {
        p.avatar.setAnim(tmp.e?.a || 0);
        if (p.far < 160) p.avatar.update(dt);
        if (!p.riding) walkerList.push({ x: p.sx, z: p.sz, r: WALKER_R, id });   // passengers are inside a bus: nobody can collide with them
      }
    }
    // Only the nearest few players get the full character model; everybody else is the light figure. 20 people in one place stay playable on a phone.
    if (now - lastRank > 400) {
      lastRank = now;
      const lim = ctx.realAvatarLimit || { max: 8, dist: 160 }, order = [];
      for (const p of players.values()) if (p.avatar) order.push(p);
      order.sort((a, b) => a.far - b.far);
      order.forEach((p, i) => p.avatar.wantReal(i < lim.max && p.far < lim.dist && !p.driving));
    }
    const mine = ctx.getActiveCar();
    for (const [id, rec] of carRecs) {
      if (mine && mine.id === id) { carRecs.delete(id); continue; }   // I am driving it now: nobody else's old movement may touch it
      if (rec.endAt && now >= rec.endAt) { finishCar(rec); continue; }
      if (!rec.endAt && now - rec.seen > CAR_TIMEOUT) { finishCar(rec); continue; }
      if (rec.track.sample(now, tmp)) {
        if (!Number.isFinite(rec.sx) || Math.hypot(tmp.x - rec.sx, tmp.z - rec.sz) > SNAP_DIST) { rec.sx = tmp.x; rec.sz = tmp.z; rec.sr = tmp.r; }
        else { rec.sx = ease(rec.sx, tmp.x, k); rec.sz = ease(rec.sz, tmp.z, k); rec.sr += rad(rec.sr, tmp.r) * k; }
        rec.car.root.position.set(rec.sx, ctx.carRestY(rec.car.root, rec.sx, rec.sz, rec.sr), rec.sz); rec.car.root.rotation.y = rec.sr;
        ctx.applyRemoteCar(rec.car, tmp, dt, false);
      }
    }
  }

  // ---------------------------------------------------------------- outgoing state
  function packCar(car, me) {
    const c = me.car;
    return { id: c.id, x: r2(c.x), z: r2(c.z), r: Math.round(c.yaw * 1000) / 1000, v: r2(c.v), s: Math.round(c.steer * 1000) / 1000, h: c.head ? 1 : 0, b: c.brake ? 1 : 0, g: c.sg || 0,
             nm: c.name, col: c.color, cat: c.cat, own: c.owner, dr: uid, td: c.td ? 1 : 0, dsp: c.dsp || null };
  }
  function tick(dtMs) {
    if (!running) return;
    const me = ctx.getLocal();
    if (!me || !Number.isFinite(me.x)) return;
    if (cellKey(cellOf(me.x), cellOf(me.z)) !== ownCell) syncChannels(me.x, me.z);
    busAcc += dtMs;
    if (busAcc >= 250) { busAcc = 0; const l = ctx.busDynOut?.(); if (l && l.length) send('bd', { u: uid, l }); }   // buses I am steering (delay / lane / speed): everyone nearby sees the same bus
    const near = players.size, hz = near > 12 ? 6 : near > 6 ? 8 : 10;
    sendAcc += dtMs;
    if (sendAcc < 1000 / hz - 4) return;
    sendAcc = 0;
    const now = performance.now();
    const msg = { u: uid, ts: Math.round(performance.now()), x: r2(me.x), z: r2(me.z), r: Math.round(me.yaw * 1000) / 1000, a: me.anim | 0 };
    if (me.b) msg.b = me.b;   // passenger: [route, bus, across, along, facing] - drawn inside that bus from the shared clock
    if (me.car) { msg.d = me.car.id; msg.c = packCar(null, me); }
    else if (me.hide) msg.d = 'taxi';   // passenger in a LagTaxi: not drawn on foot
    const apKey = JSON.stringify(me.appearance || {});
    const changed = !lastSent || Math.abs(lastSent.x - msg.x) > 0.02 || Math.abs(lastSent.z - msg.z) > 0.02 || Math.abs(lastSent.r - msg.r) > 0.01 || lastSent.a !== msg.a ||
                    (me.car && (!lastSent.c || Math.abs(lastSent.c.x - msg.c.x) > 0.02 || Math.abs(lastSent.c.z - msg.c.z) > 0.02 || Math.abs(lastSent.c.r - msg.c.r) > 0.01 || lastSent.c.v !== msg.c.v || lastSent.c.s !== msg.c.s || lastSent.c.h !== msg.c.h || lastSent.c.b !== msg.c.b)) || !!lastSent.d !== !!msg.d;
    if (!changed && now - lastSentAt < 1000) return;
    if (apKey !== lastApKey || now - lastApAt > 1500) { msg.ap = me.appearance; lastApKey = apKey; lastApAt = now; }
    lastSent = msg; lastSentAt = now;
    send('s', msg);
  }
  // the driver just got out: tell everybody right away (twice, in case one packet is lost)
  function announceParked(car) {
    if (!running || !car || !car.root) return;
    const me = ctx.getLocal();
    const c = { id: car.id, x: r2(car.root.position.x), z: r2(car.root.position.z), r: Math.round(car.root.rotation.y * 1000) / 1000, v: 0, s: 0, h: 0, b: 0,
                nm: car.name, col: car.color, cat: car.catalogId, own: car.ownerId, dr: 0, td: car.td ? 1 : 0, dsp: car.dsp || null };
    const msg = { u: uid, ts: Math.round(performance.now()), x: r2(me.x), z: r2(me.z), r: Math.round(me.yaw * 1000) / 1000, a: 0, c };
    send('s', msg); setTimeout(() => send('s', msg), 250);
    lastSent = null;
  }

  // ---------------------------------------------------------------- database (claim / save / release / nearby cars)
  const missing = e => !!e && (e.code === 'PGRST202' || e.code === '42883' || /could not find the function|does not exist/i.test(e.message || ''));
  async function claimCar(car, pin) {
    if (!sb() || !uid || !car?.id || String(car.id).startsWith('owned-')) return { ok: true, offline: true };
    try {
      const { data, error } = await sb().rpc('til_vehicle_claim', { p_owned_id: car.id, p_pin: pin == null ? null : String(pin) });
      if (error) {
        if (missing(error)) { rpcMissing = true; warnSetup(); return car.foreign ? { ok: false, reason: 'setup_missing' } : { ok: true, offline: true }; }
        return car.foreign ? { ok: false, reason: 'network' } : { ok: true, offline: true };
      }
      if (data?.ok) car.claimed = true;
      return data || { ok: false, reason: 'network' };
    } catch (_) { return car.foreign ? { ok: false, reason: 'network' } : { ok: true, offline: true }; }
  }
  function warnSetup() { if (setupWarned) return; setupWarned = true; console.warn('This Is Lagos: run multiplayer-world-setup.sql in Supabase to enable lending cars to other players.'); }
  // Save the driven car. One request at a time per car; if more arrive meanwhile only the newest is kept. A release always goes out.
  function saveDriven(car, x, z, yaw, label, release) {
    if (!sb() || !uid || !car?.id || String(car.id).startsWith('owned-')) return;
    let st = inflight.get(car.id);
    if (!st) { st = { busy: false, next: null }; inflight.set(car.id, st); }
    const job = { x, z, yaw, label, release: !!release };
    if (st.busy) { if (!st.next || job.release || !st.next.release) st.next = job; return; }
    run(car, st, job);
  }
  async function run(car, st, job) {
    st.busy = true;
    try {
      let ok = false;
      if (!rpcMissing) {
        const fn = job.release ? 'til_vehicle_release' : 'til_vehicle_sync';
        const { data, error } = await sb().rpc(fn, { p_owned_id: car.id, p_x: job.x, p_z: job.z, p_yaw: job.yaw, p_label: job.label || null });
        if (error && missing(error)) { rpcMissing = true; warnSetup(); }
        else if (!error) ok = data === true;
      }
      if (!ok && !car.foreign) {   // owner fallback: the original parking function (also used before the new SQL has been installed)
        await sb().rpc('til_park_vehicle', { p_owned_id: car.id, p_x: job.x, p_z: job.z, p_yaw: job.yaw, p_label: job.label || null });
      }
      if (job.release) car.claimed = false;
    } catch (_) {}
    st.busy = false;
    const n = st.next; st.next = null;
    if (n) run(car, st, n); else if (!car.claimed) inflight.delete(car.id);
  }

  async function pollWorldCars(force) {
    if (!running || !sb() || rpcMissing) return;
    const me = ctx.getLocal(), now = performance.now();
    if (!force && Math.hypot(me.x - lastPoll.x, me.z - lastPoll.z) < 60 && now - lastPoll.t < POLL_MS * 3) return;
    lastPoll = { x: me.x, z: me.z, t: now };
    let rows;
    try {
      const { data, error } = await sb().rpc('til_world_vehicles_near', { p_x: me.x, p_z: me.z, p_radius: 700 });
      if (error) { if (missing(error)) { rpcMissing = true; warnSetup(); } return; }
      rows = data;
    } catch (_) { return; }
    if (!Array.isArray(rows) || !running) return;
    const mine = window.tilPlayerData?.ownedVehicles || [];
    const seen = new Set();
    for (const r of rows) {
      seen.add(r.id);
      if (r.owner_id === uid) {   // keep the saved position of my own cars fresh (somebody may have driven one away)
        const row = mine.find(x => x.id === r.id);
        const car = ctx.getCar(r.id);
        if (row && !(car && (car.claimed || car.remoteDriver))) { row.park_x = r.x; row.park_z = r.z; row.park_yaw = r.yaw; }
        if (car && !car.claimed && !car.remoteDriver && !carRecs.has(r.id) && Math.hypot(car.root.position.x - r.x, car.root.position.z - r.z) > 0.8) {
          car.root.position.set(r.x, ctx.carRestY(car.root, r.x, r.z, r.yaw || 0), r.z); car.root.rotation.y = r.yaw || 0;
        }
        if (car && r.driver_id && r.driver_id !== uid) car.dbDriver = r.driver_id; else if (car) car.dbDriver = null;
        continue;
      }
      let car = ctx.getCar(r.id);
      if (!car) car = ctx.createWorldCar({ id: r.id, name: r.vehicle_name, color: r.color, catalogId: r.catalog_vehicle_id, owner: r.owner_id, x: r.x, z: r.z, yaw: r.yaw });
      if (!car || car.claimed) continue;
      car.dbDriver = r.driver_id && r.driver_id !== uid ? r.driver_id : null;
      if (!carRecs.has(r.id) && !car.remoteDriver && Math.hypot(car.root.position.x - r.x, car.root.position.z - r.z) > 0.8) {
        car.root.position.set(r.x, ctx.carRestY(car.root, r.x, r.z, r.yaw || 0), r.z); car.root.rotation.y = r.yaw || 0;
      }
    }
    ctx.pruneWorldCars(me.x, me.z, 1000, seen);
  }

  // ---------------------------------------------------------------- lifecycle
  function setStatus() {
    if (!statusEl) statusEl = document.getElementById('worldStatus');
    if (!statusEl) return;
    const n = [...players.values()].filter(p => performance.now() - p.seen < PLAYER_TIMEOUT).length;
    statusEl.textContent = running ? (n ? 'LIVE WORLD · ' + n + ' NEARBY' : 'LIVE WORLD') : 'LOCAL WORLD';
  }
  function start(userId) {
    if (running && uid === userId) return;
    stop();
    if (!userId || !sb()) return;
    uid = userId; running = true; started = performance.now(); lastSent = null; lastApKey = ''; lastApAt = 0; sendAcc = 0;
    const me = ctx.getLocal();
    syncChannels(me.x, me.z);
    let prev = performance.now();
    timers.push(setInterval(() => { const n = performance.now(); tick(n - prev); prev = n; }, 25));
    timers.push(setInterval(() => { pollWorldCars(false); setStatus(); }, POLL_MS));
    setTimeout(() => pollWorldCars(true), 1500);
    setStatus();
  }
  function stop() {
    if (running) { try { send('bye', { u: uid }); } catch (_) {} }
    running = false;
    for (const t of timers) clearInterval(t);
    timers = [];
    for (const id of [...players.keys()]) removePlayer(id);
    for (const rec of [...carRecs.values()]) { if (rec.car) { rec.car.remoteDriver = null; } }
    carRecs.clear();
    for (const [, ch] of channels) { try { sb()?.removeChannel(ch); } catch (_) {} }
    channels.clear(); ownCell = ''; uid = null; walkerList.length = 0;
    ctx.pruneWorldCars(0, 0, -1, new Set());
    setStatus();
  }
  window.addEventListener('pagehide', () => { if (running) send('bye', { u: uid }); });

  return {
    start, stop, update, claimCar, saveDriven, announceParked, pollWorldCars,
    walkers: () => walkerList,
    isRunning: () => running,
    uid: () => uid,
    WALKER_R
  };
}
