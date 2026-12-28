// THIS IS LAGOS - LagTaxi in the 3D world: the 140 taxis near the player are drawn (the rest are only numbers, to stay inside the
// memory budget), they overtake / give way locally, and the passenger boards and leaves them with E, like the BRT buses.
// Bookings and the wallet charge live in Supabase (lagtaxi-setup.sql). game.js passes everything needed through `ctx`.
import { createTaxiEngine, makeTaxiLights, TAXI_COUNT, V_BOOKED, UNIT_KMH } from './taxi-core.js';
import { makeGLECoupe } from './vehicles.js';

const FARE_NGN = 50, POLL_MS = 3000, BOARD_SECONDS = 2, AUTO_EXIT_S = 60;
const number = id => String(id + 1).padStart(2, '0');   // the taxi's ID as painted on it: 01, 02, ... 140
const code = id => 'Taxi ' + number(id);

export function createTaxiSystem(ctx) {
  const { THREE, scene, player } = ctx;
  const VS = ctx.VEHICLE_SCALE, POOL = ctx.IS_MOBILE ? 3 : 5, DRAW_R = ctx.IS_MOBILE ? 330 : 460;
  const sb = () => window.tilSupabase;
  let E = null, uid = null, riding = false, boarding = null, dirty = true;
  let rows = [], byTaxi = new Map(), mine = null, setupMissing = false, pollBusy = false, pollAt = 0, coarseAt = 0, warm = 0;
  let near = [], leaving = false, frames = 0, lastYaw = null, doneSince = 0, busy = false;
  const trips = new Map(), patrolDelay = new Map(), pool = [];

  // ---------------------------------------------------------------- engine (built when first needed)
  function engine() {
    if (!E) {
      const g = ctx.graph(), lightAt = makeTaxiLights({ nx: g.nx, nz: g.nz, ...ctx.lights });
      E = createTaxiEngine(g, { halfAt: ctx.halfAt, lightAt });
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
    t = { key, delay: 0 };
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
  function poseOf(id, at, delay, out = {}) {
    const a = activity(id, at), e = engine();
    if (a.kind === 'patrol') e.patrolAt(id, a.offset, at - delay, out);
    else e.tripAt(a.trip, a.t - (a.kind === 'return' ? 0 : delay), out);
    out.kind = a.kind; out.a = a;
    return out;
  }
  const delayOf = id => { const r = byTaxi.get(id); if (r && r.completed_at == null) return tripsFor(r).delay; return patrolDelay.get(id) || 0; };
  const setDelay = (id, v) => { const r = byTaxi.get(id); if (r && r.completed_at == null) tripsFor(r).delay = v; else if (v > 0) patrolDelay.set(id, v); else patrolDelay.delete(id); };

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
  function makeCar() {
    const root = new THREE.Group(), car = makeGLECoupe(0xffffff);
    root.add(car);
    const brand = document.createElement('canvas'); brand.width = 512; brand.height = 128;
    const brandTex = new THREE.CanvasTexture(brand); brandTex.colorSpace = THREE.SRGBColorSpace; brandTex.anisotropy = 4;
    const mat = new THREE.MeshBasicMaterial({ map: brandTex, transparent: true, alphaTest: 0.2, polygonOffset: true, polygonOffsetFactor: -10, polygonOffsetUnits: -10 });
    for (const sg of [1, -1]) {
      const m = new THREE.Mesh(new THREE.PlaneGeometry(2.0, 0.5), mat);
      m.position.set(sg * 1.022, 0.72, -0.08); m.rotation.y = sg * Math.PI / 2; root.add(m);
    }
    root.scale.setScalar(VS); root.visible = false; scene.add(root);
    return { root, car, brand, brandTex, isTaxi: true, id: -1, lat: 0, goal: 0, sigUntil: 0, occ: null, yaw: 0, blockedFor: 0, stopped: false };
  }
  const slotOf = id => pool.find(s => s.id === id);
  function assign() {
    const px = player.position.x, pz = player.position.z;
    const want = near.filter(n => n.d < DRAW_R).slice(0, POOL).map(n => n.id);
    if (mine && mine.completed_at == null) {
      const p = poseOf(mine.taxi, now(), delayOf(mine.taxi));
      if ((riding || Math.hypot(p.x - px, p.z - pz) < 700) && !want.includes(mine.taxi)) { want.unshift(mine.taxi); want.length = Math.min(want.length, POOL); }
    }
    for (const s of pool) if (s.id >= 0 && !want.includes(s.id)) { s.root.visible = false; s.car.userData.setOccupant?.(false); s.occ = null; s.id = -1; }
    for (const id of want) {
      if (slotOf(id)) continue;
      let s = pool.find(q => q.id < 0);
      if (!s) { if (pool.length >= POOL) continue; s = makeCar(); pool.push(s); }
      Object.assign(s, { id, lat: 0, goal: 0, sigUntil: 0, blockedFor: 0, stopped: false, yaw: null });
      paintBrand(s);
    }
  }
  function coarse() {
    const e = engine(), px = player.position.x, pz = player.position.z, t = now(), list = [];
    for (let id = 0; id < warm; id++) { const p = poseOf(id, t, delayOf(id)); const d = Math.hypot(p.x - px, p.z - pz); if (d < 900) list.push({ id, d }); }
    near = list.sort((a, b) => a.d - b.d);
    assign();
  }

  // ---------------------------------------------------------------- driving: look ahead, overtake in another same-direction lane, or slow down
  function obstacles(x, z, self) {
    const list = ctx.obstaclesNear(x, z, 90, self.root.position.y - 0.3);
    for (const s of pool) if (s !== self && s.id >= 0 && Math.abs(s.root.position.x - x) < 90 && Math.abs(s.root.position.z - z) < 90)
      list.push({ x: s.root.position.x, z: s.root.position.z, yaw: s.root.rotation.y, hw: ctx.HALF_W, hl: ctx.HALF_L });
    return list;
  }
  // free distance in front, in the lane `shift` units to the right of where the taxi is now (negative = left)
  function gapIn(list, p, shift, from, to) {
    const fx = Math.sin(p.yaw), fz = Math.cos(p.yaw), rx = -fz, rz = fx; let gap = Infinity;
    for (const o of list) {
      const dx = o.x - p.x, dz = o.z - p.z, along = dx * fx + dz * fz, side = dx * rx + dz * rz;
      const cos = Math.abs(Math.sin(o.yaw) * fx + Math.cos(o.yaw) * fz), ext = o.hl * cos + o.hw * (1 - cos), wide = o.hw * cos + o.hl * (1 - cos);
      if (Math.abs(side - shift) > wide + ctx.HALF_W + 0.6) continue;
      const g = along - ext - ctx.HALF_L;
      if (along + ext + ctx.HALF_L > from && g < to && along > -ctx.HALF_L) gap = Math.min(gap, Math.max(0, g));
    }
    return gap;
  }
  function drive(s, dt) {
    const t = now(), id = s.id;
    let delay = delayOf(id);
    const p = poseOf(id, t, delay), a = p.a;
    const remaining = a.trip ? a.trip.path.len - p.s : 1e9;
    const rx = -Math.cos(p.yaw), rz = Math.sin(p.yaw);
    const here = { x: p.x + rx * s.lat, z: p.z + rz * s.lat, yaw: p.yaw };
    const list = obstacles(here.x, here.z, s);
    const look = 10 + p.v * 1.1;
    const goalShift = s.goal - s.lat;
    let gap = gapIn(list, here, goalShift, -2, look + 20);
    const canChange = p.half >= 24 && !p.bus && remaining > 80;
    // lanes beside the normal one: further in on wide roads (left), otherwise the bus lane (right), which is only borrowed to get past
    const options = p.half >= 36 ? [0, -12, 12] : [0, 12];
    if (canChange && gap < look) {
      for (const o of options) {
        if (o === s.goal) continue;
        if (gapIn(list, here, o - s.lat, -28, 75) === Infinity) { s.goal = o; s.sigSide = o > s.lat ? 2 : 1; s.sigUntil = t + 2.2; s.moveAt = t + 0.6; break; }
      }
    } else if (s.goal !== 0 && gapIn(list, here, -s.lat, -28, 70) === Infinity && t > (s.moveAt || 0) + 1.2) {
      s.goal = 0; s.sigSide = s.lat > 0 ? 1 : 2; s.sigUntil = t + 2.2; s.moveAt = t + 0.6;
    }
    if (!canChange && s.goal !== 0 && remaining <= 80) { s.goal = 0; s.moveAt = 0; }
    if (t >= (s.moveAt || 0)) s.lat += Math.max(-8 * dt, Math.min(8 * dt, s.goal - s.lat));

    // slow or stop behind whatever is still in the way; wait at a red light if this taxi has fallen behind its plan
    gap = gapIn(list, here, 0, -2, look + 20);
    let hold = gap < 3 ? 1 : gap < look ? Math.max(0, 1 - gap / look) : 0;
    if (delay > 0.4 && a.trip) { const h = a.trip.path.holds.find(q => q.s >= p.s && q.s - p.s < 5); if (h && !h.open(t)) hold = 1; }
    s.blockedFor = hold >= 1 ? s.blockedFor + dt : 0;
    if (s.blockedFor > 25) hold = 0;                                                       // never stuck for ever (e.g. a car abandoned across the lane)
    if (a.kind !== 'return') {
      if (hold > 0 && p.v > 0.5) delay += dt * hold;
      else if (hold >= 1) delay += dt;
      else if (p.v < 0.5 && delay > 0 && !p.done) delay = Math.max(0, delay - dt);   // a planned stop absorbs the lost time
      setDelay(id, Math.min(delay, 600));
    }
    s.stopped = p.v < 0.5 || hold >= 1;

    const y = ctx.deckY(here.x, here.z, p.yaw);
    s.root.position.set(here.x, 0.3 + y, here.z);
    const lean = Math.max(-0.16, Math.min(0.16, -(s.goal - s.lat) * 0.03)) * (p.v > 3 ? 1 : 0);
    s.root.rotation.y = p.yaw + lean;
    s.root.visible = true;

    const wh = s.car.userData.wheels, turnRate = s.yaw == null || dt <= 0 ? 0 : Math.atan2(Math.sin(p.yaw - s.yaw), Math.cos(p.yaw - s.yaw)) / dt;
    s.yaw = p.yaw;
    const v = hold >= 1 ? 0 : p.v;
    for (const w of wh.spin) w.rotation.x += v / VS / wh.radius * dt;
    const steer = v > 2 ? Math.max(-0.6, Math.min(0.6, turnRate * 2.92 * VS / v)) : 0;
    for (const w of wh.steer) w.rotation.y = steer;
    let sig = t < s.sigUntil ? s.sigSide : p.sig;
    if (s.blockedFor > 4) sig = 3;                                                         // unexpected stop: hazards
    s.car.userData.setLights({ head: ctx.isDark(), brake: p.brake || hold > 0.2, reverse: false, ...ctx.sigLit(sig || 0) });

    // driver behind the wheel; only the nearest cars build the cabin interior
    const inside = riding && mine && mine.taxi === id;
    // (a cabin once built stays in memory, so only two of the drawn taxis ever get one, plus the player's own)
    const close = (inside || (mine && mine.taxi === id) || s.cabin || pool.filter(q => q.cabin).length < 2) && (inside || Math.hypot(here.x - player.position.x, here.z - player.position.z) < 70);
    if (close) s.cabin = true;
    const occ = !close ? 'off' : inside && (ctx.cameraMode() === 1 || ctx.cameraMode() === 3) ? 'open' : 'on';
    if (occ !== s.occ) { s.occ = occ; s.car.userData.setOccupant?.(occ !== 'off', false, occ === 'open'); }
    if (close) { s.car.userData.setSteer?.(steer * 3); s.car.userData.setSpeed?.(v * UNIT_KMH); }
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
      const back = makeReturn(mine.taxi, base, Math.max(0, Math.min(base.dur, a.t - (tr.delay || 0))), t);
      const res = await rpc('til_taxi_finish', { p_booking: mine.id, p_return_seconds: Math.ceil(back?.dur || 60) });
      await poll();
      if (res?.refunded) { try { window.tilRefreshPlayerData?.(); } catch (_) {} }
      return res || { ok: false };
    } catch (e) { return { ok: false, message: e.message || String(e) }; }
    finally { busy = false; }
  }

  // ---------------------------------------------------------------- boarding and leaving (E), like the bus
  function myPose() { return mine ? poseOf(mine.taxi, now(), delayOf(mine.taxi)) : null; }
  function arrived(p, slot) {
    if (!p || p.kind !== 'dispatch') return false;
    return p.done || (p.a.trip.path.len - p.s < 30 && !!slot && slot.stopped);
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
    if (!p || p.kind !== 'ride' || status().state !== 'completing') { ctx.toast('You can get out when the taxi reaches your destination.'); return true; }
    const spots = slot ? [side(slot, ctx.HALF_W + 3), side(slot, ctx.HALF_W + 6), side(slot, -(ctx.HALF_W + 3)), side(slot, ctx.HALF_W + 3, -8)] : [[p.x, p.z]];
    leaving = true;
    const res = await finish();
    leaving = false;
    if (!res?.ok) { ctx.toast('Could not end the journey. Press E again.'); return true; }
    if (riding) finishRiding(null);
    const spot = spots.find(q => ctx.walkable(q[0], q[1])) || spots[0];
    player.position.set(spot[0], ctx.deckY(spot[0], spot[1], 0), spot[1]); player.visible = true;
    ctx.toast('You have arrived. Thank you for riding LagTaxi.');
    return true;
  }
  function interact() {   // the E key; false = nothing to do with a taxi
    if (riding) { leave(); return true; }
    if (boarding) return true;
    if (canBoard()) { board(); return true; }
    return false;
  }

  // ---------------------------------------------------------------- the E button on screen
  document.head.insertAdjacentHTML('beforeend', `<style>#tilTaxiUi{position:fixed;left:50%;transform:translateX(-50%);bottom:128px;z-index:1502;display:none;align-items:center;gap:10px;max-width:calc(100vw - 20px);box-sizing:border-box;padding:8px 10px 8px 14px;border-radius:16px;background:rgba(8,28,18,.93);color:#fff;font:13px/1.3 "DM Sans",system-ui,sans-serif;box-shadow:0 6px 22px rgba(0,0,0,.4)}#tilTaxiUi.on{display:flex}#tilTaxiUi b{display:block}#tilTaxiUi small{opacity:.85}#tilTaxiUi button{border:0;border-radius:12px;padding:11px 14px;background:#ffd000;color:#2b2100;font:800 12px "DM Sans",system-ui,sans-serif;cursor:pointer;white-space:nowrap}#tilTaxiUi button[disabled]{background:#4a5568;color:#dde}</style>`);
  const ui = document.createElement('div'); ui.id = 'tilTaxiUi';
  ui.innerHTML = '<div><b></b><small></small></div><button type="button"></button>';
  document.body.appendChild(ui);
  ui.querySelector('button').addEventListener('click', () => interact());
  const mmss = s => { s = Math.max(0, Math.round(s)); return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s'; };
  function status() {
    if (!mine) return { state: 'none', setupMissing };
    const p = myPose(), slot = slotOf(mine.taxi), left = p?.a.trip ? Math.max(0, p.a.trip.dur - Math.max(0, p.a.t - delayOf(mine.taxi))) : 0;
    const base = { taxi: code(mine.taxi), dest: mine.dest_label || 'your destination', eta: left, pose: p };
    if (riding) return { ...base, state: left <= 0.5 || (p.a.trip && p.a.trip.path.len - p.s < 30 && slot?.stopped) ? 'completing' : 'occupied' };
    if (boarding) return { ...base, state: 'boarding' };
    return { ...base, state: arrived(p, slot) || (p?.done) ? 'arrived' : 'dispatched' };
  }
  function updateUi() {
    const st = status(), near_ = !!canBoard();
    const show = riding || near_;
    ui.classList.toggle('on', show);
    if (!show) return;
    const btn = ui.querySelector('button');
    ui.querySelector('b').textContent = `${st.taxi} · ${riding ? (st.state === 'completing' ? 'You have arrived' : 'To ' + st.dest) : 'Your LagTaxi is here'}`;
    ui.querySelector('small').textContent = riding ? (st.state === 'completing' ? '' : `Arriving in ${mmss(st.eta)}`) : 'Press E or tap to get in';
    btn.textContent = riding ? (st.state === 'completing' ? 'E — EXIT' : 'EXIT ON ARRIVAL') : 'E — ENTER';
    btn.disabled = riding && st.state !== 'completing';
  }

  // ---------------------------------------------------------------- per frame
  function update(dt) {
    const id = ctx.getUserId();
    if (id !== uid) {
      uid = id; rows = []; byTaxi = new Map(); mine = null; trips.clear(); near = [];
      if (riding) finishRiding(null);
      for (const s of pool) { s.root.visible = false; s.id = -1; }
      ui.classList.remove('on');
      if (uid) poll();
    }
    if (!uid || !ctx.ready()) return;
    const e = engine(), ms = performance.now();
    if (warm < TAXI_COUNT && (frames++ & 1)) { e.patrolAt(warm, offsetOf(warm), now()); warm++; }   // one patrol every other frame: no freeze at start
    if (ms - pollAt > POLL_MS) poll();
    if (ms - coarseAt > 700 || dirty) { coarseAt = ms; dirty = false; coarse(); updateUi(); }
    for (const s of pool) if (s.id >= 0) drive(s, dt);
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
    taxiXZ() { const p = myPose(); return p ? [p.x, p.z] : null; }
  };
  return api;
}
