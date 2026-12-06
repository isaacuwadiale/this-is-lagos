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
const INTERP_MS = 110;             // remote objects are drawn this far in the past
const MAX_EXTRAP_MS = 150;         // if a packet is late, keep moving at the last speed for at most this long
const PLAYER_TIMEOUT = 5000;       // no packet for this long: the player has left
const CAR_TIMEOUT = 4000;          // no packet from a driver for this long: the car is treated as parked
const WALKER_R = 0.5;              // collision radius of a walking player (shared with game.js)
const POLL_MS = 4000;              // nearby-cars lookup (parked cars of players who are offline or out of range)
const DB_SAVE_MS = 500;            // driver position save to the database while driving

const rad = (a, b) => { const d = ((b - a + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI; return d; };
const r2 = v => Math.round(v * 100) / 100;

class Track {
  constructor() { this.s = []; }
  push(t, x, z, r, e) {
    const s = this.s, last = s[s.length - 1];
    if (last && t <= last.t) return;
    s.push({ t, x, z, r, e: e || {} });
    if (s.length > 16) s.shift();
  }
  sample(now, out) {
    const s = this.s;
    if (!s.length) return false;
    const rt = now - INTERP_MS, last = s[s.length - 1];
    if (s.length === 1 || rt >= last.t) {
      const prev = s[s.length - 2];
      out.x = last.x; out.z = last.z; out.r = last.r; out.e = last.e;
      if (prev && last.t > prev.t) {
        const dt = Math.min(Math.max(rt - last.t, 0), MAX_EXTRAP_MS), k = dt / (last.t - prev.t);
        out.x += (last.x - prev.x) * k; out.z += (last.z - prev.z) * k;
      }
      return true;
    }
    if (rt <= s[0].t) { const f = s[0]; out.x = f.x; out.z = f.z; out.r = f.r; out.e = f.e; return true; }
    for (let i = s.length - 2; i >= 0; i--) {
      const a = s[i], b = s[i + 1];
      if (rt >= a.t) {
        const k = (rt - a.t) / (b.t - a.t || 1);
        out.x = a.x + (b.x - a.x) * k; out.z = a.z + (b.z - a.z) * k; out.r = a.r + rad(a.r, b.r) * k; out.e = b.e;
        return true;
      }
    }
    return false;
  }
}

export function createMultiplayer(ctx) {
  const THREE = ctx.THREE;
  const players = new Map();      // user id -> { track, avatar, label, name, apKey, seen, driving, pos }
  const carRecs = new Map();      // car id  -> { track, car, driver, seen, endAt }
  const channels = new Map();     // cell key -> realtime channel
  const walkerList = [];          // collision circles of walking remote players (rebuilt every frame)
  const tmp = { x: 0, z: 0, r: 0, e: null };
  let uid = null, running = false, ownCell = '', started = 0;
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
    p = { id, track: new Track(), group: new THREE.Group(), avatar: null, label: null, name: '', apKey: '', seen: 0, driving: null, anim: 0 };
    p.group.visible = false; ctx.scene.add(p.group);
    buildPlayerVisual(p, ap);
    players.set(id, p);
    return p;
  }

  // ---------------------------------------------------------------- incoming state
  function onState(m) {
    if (!m || !running || m.u === uid) return;
    const now = performance.now();
    let p = players.get(m.u);
    if (m.ap) {
      const key = JSON.stringify(m.ap);
      if (!p) { p = ensurePlayer(m.u, m.ap); p.apKey = key; }
      else if (p.apKey !== key) { p.apKey = key; buildPlayerVisual(p, m.ap); }
    }
    if (!p) p = ensurePlayer(m.u, null);
    p.seen = now; p.driving = m.d || null; p.anim = m.a || 0;
    p.track.push(now, m.x, m.z, m.r, { a: m.a || 0, d: m.d || null });
    if (m.c) onCar(m.c, now);
  }
  function onCar(c, now) {
    if (!c || !c.id) return;
    const active = ctx.getActiveCar();
    if (active && active.id === c.id) return;           // never let an echo move the car I am driving
    let car = ctx.getCar(c.id);
    if (!car) car = ctx.createWorldCar({ id: c.id, name: c.nm, color: c.col, catalogId: c.cat, owner: c.own, x: c.x, z: c.z, yaw: c.r });
    if (!car) return;
    let rec = carRecs.get(c.id);
    if (!rec) { rec = { id: c.id, track: new Track(), car, driver: null, seen: now, endAt: 0 }; carRecs.set(c.id, rec); }
    rec.car = car; rec.seen = now;
    rec.track.push(now, c.x, c.z, c.r, { v: c.v || 0, s: c.s || 0, h: !!c.h, b: !!c.b });
    if (c.dr) { rec.driver = c.dr; rec.endAt = 0; car.remoteDriver = c.dr; car.remoteSeen = now; }
    else if (!rec.endAt) rec.endAt = now + INTERP_MS + 60;   // driver got out: finish the movement, then park the car
  }
  function finishCar(rec) {
    const car = rec.car, s = rec.track.s[rec.track.s.length - 1];
    if (car && s) { car.root.position.set(s.x, 0.3, s.z); car.root.rotation.y = s.r; ctx.applyRemoteCar(car, { x: s.x, z: s.z, r: s.r, e: { v: 0, s: 0, h: false, b: false } }, 0, true); }
    if (car) { car.remoteDriver = null; car.dbDriver = null; }
    carRecs.delete(rec.id);
  }

  // ---------------------------------------------------------------- per-frame update (called from animate)
  function update(dt) {
    if (!running) return;
    const now = performance.now(), me = ctx.getLocal();
    walkerList.length = 0;
    for (const [id, p] of players) {
      if (now - p.seen > PLAYER_TIMEOUT) { removePlayer(id); continue; }
      if (!p.track.sample(now, tmp)) continue;
      const far = Math.hypot(tmp.x - me.x, tmp.z - me.z);
      p.group.position.set(tmp.x, 0, tmp.z);
      p.group.rotation.y = tmp.r;
      p.group.visible = !p.driving && far < 900;
      if (p.group.visible) {
        p.avatar?.setAnim(tmp.e?.a || 0);
        if (far < 160) p.avatar?.update(dt);
        walkerList.push({ x: tmp.x, z: tmp.z, r: WALKER_R, id });
      }
    }
    for (const [id, rec] of carRecs) {
      if (rec.endAt && now >= rec.endAt) { finishCar(rec); continue; }
      if (!rec.endAt && now - rec.seen > CAR_TIMEOUT) { finishCar(rec); continue; }
      if (rec.track.sample(now, tmp)) {
        rec.car.root.position.set(tmp.x, 0.3, tmp.z); rec.car.root.rotation.y = tmp.r;
        ctx.applyRemoteCar(rec.car, tmp, dt, false);
      }
    }
  }

  // ---------------------------------------------------------------- outgoing state
  function packCar(car, me) {
    const c = me.car;
    return { id: c.id, x: r2(c.x), z: r2(c.z), r: Math.round(c.yaw * 1000) / 1000, v: r2(c.v), s: Math.round(c.steer * 1000) / 1000, h: c.head ? 1 : 0, b: c.brake ? 1 : 0,
             nm: c.name, col: c.color, cat: c.cat, own: c.owner, dr: uid };
  }
  function tick(dtMs) {
    if (!running) return;
    const me = ctx.getLocal();
    if (!me || !Number.isFinite(me.x)) return;
    if (cellKey(cellOf(me.x), cellOf(me.z)) !== ownCell) syncChannels(me.x, me.z);
    const near = players.size, hz = near > 12 ? 10 : near > 6 ? 15 : 20;
    sendAcc += dtMs;
    if (sendAcc < 1000 / hz - 4) return;
    sendAcc = 0;
    const now = performance.now();
    const msg = { u: uid, x: r2(me.x), z: r2(me.z), r: Math.round(me.yaw * 1000) / 1000, a: me.anim | 0 };
    if (me.car) { msg.d = me.car.id; msg.c = packCar(null, me); }
    const apKey = JSON.stringify(me.appearance || {});
    const changed = !lastSent || Math.abs(lastSent.x - msg.x) > 0.02 || Math.abs(lastSent.z - msg.z) > 0.02 || Math.abs(lastSent.r - msg.r) > 0.01 || lastSent.a !== msg.a ||
                    (me.car && (!lastSent.c || Math.abs(lastSent.c.x - msg.c.x) > 0.02 || Math.abs(lastSent.c.z - msg.c.z) > 0.02 || Math.abs(lastSent.c.r - msg.c.r) > 0.01 || lastSent.c.v !== msg.c.v || lastSent.c.s !== msg.c.s || lastSent.c.h !== msg.c.h || lastSent.c.b !== msg.c.b)) || !!lastSent.d !== !!msg.d;
    if (!changed && now - lastSentAt < 1000) return;
    if (apKey !== lastApKey || now - lastApAt > 3000) { msg.ap = me.appearance; lastApKey = apKey; lastApAt = now; }
    lastSent = msg; lastSentAt = now;
    send('s', msg);
  }
  // the driver just got out: tell everybody right away (twice, in case one packet is lost)
  function announceParked(car) {
    if (!running || !car || !car.root) return;
    const me = ctx.getLocal();
    const c = { id: car.id, x: r2(car.root.position.x), z: r2(car.root.position.z), r: Math.round(car.root.rotation.y * 1000) / 1000, v: 0, s: 0, h: 0, b: 0,
                nm: car.name, col: car.color, cat: car.catalogId, own: car.ownerId, dr: 0 };
    const msg = { u: uid, x: r2(me.x), z: r2(me.z), r: Math.round(me.yaw * 1000) / 1000, a: 0, c };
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
          car.root.position.set(r.x, 0.3, r.z); car.root.rotation.y = r.yaw || 0;
        }
        if (car && r.driver_id && r.driver_id !== uid) car.dbDriver = r.driver_id; else if (car) car.dbDriver = null;
        continue;
      }
      let car = ctx.getCar(r.id);
      if (!car) car = ctx.createWorldCar({ id: r.id, name: r.vehicle_name, color: r.color, catalogId: r.catalog_vehicle_id, owner: r.owner_id, x: r.x, z: r.z, yaw: r.yaw });
      if (!car || car.claimed) continue;
      car.dbDriver = r.driver_id && r.driver_id !== uid ? r.driver_id : null;
      if (!carRecs.has(r.id) && !car.remoteDriver && Math.hypot(car.root.position.x - r.x, car.root.position.z - r.z) > 0.8) {
        car.root.position.set(r.x, 0.3, r.z); car.root.rotation.y = r.yaw || 0;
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
    WALKER_R
  };
}
