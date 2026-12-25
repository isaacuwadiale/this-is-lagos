// This Is Lagos - EXPANSION lots: every lot becomes a different building (or park / bushland), generated from its own seed.
// Floors run from 1 to 120. Every building with an entrance gets 4 painted car bays in front of the door.
import * as D from './expansion-data.js';
import { rgb, hsl, tint } from './expansion-gfx.js';
import { orientedBox } from './expansion-roads.js';

const PLAYER_H = 8.2;   // the character as it appears on screen (measured from a game screenshot) - change this one number to rescale every floor and door
const FH = 1.4 * PLAYER_H, DOOR_H = 1.25 * PLAYER_H, DOOR_HW = 3.6, T = [36, FH * 4], PODIUM = FH * 2;   // floor = 1.4 x the player, door = 1.25 x the player
const WHITE = [0.96, 0.95, 0.9], APRON = [0.03, 0.038, 0.036], GROUND = [0.55, 0.62, 0.45];
const ROOFC = [[0.6, 0.3, 0.22], [0.5, 0.52, 0.5], [0.35, 0.45, 0.35], [0.62, 0.42, 0.3], [0.7, 0.66, 0.58], [0.4, 0.42, 0.52]];
const pick = (R, a) => a[Math.floor(R() * a.length) % a.length];
const STY = { tower: [0, 1, 2, 10, 1, 0], highrise: [0, 2, 3, 10, 7], mid: [3, 4, 5, 6, 7, 0], low: [4, 5, 6, 8, 11], shop: [8, 6, 4, 11], ind: [9, 9, 3] };

export function emitLot(st, lot) {
  const R = D.hashRng(lot.seed);
  if (lot.type === 'dealer') { if (lot.acc0) st.A.quad([lot.cx - 13, 0.05, lot.z0 - lot.acc0], [lot.cx + 13, 0.05, lot.z0 - lot.acc0], [lot.cx + 13, 0.05, lot.z0 + 1], [lot.cx - 13, 0.05, lot.z0 + 1], [0, 1, 0], APRON); return; }
  if (D.isBuilt(lot.type)) return paved(st, lot, R);   // buildings come from the old-city generator in game.js
  switch (lot.type) {
    case 'park': return;   // gardens removed: the plot stays plain empty ground (it may now carry a new building, see lotSpec)
    case 'bush': return D.bushAt(lot.cx, lot.cz) ? bushland(st, lot, R) : undefined;   // scattered garden-like patches removed (plain grass); only the big bushland areas keep their plants
    case 'tower': case 'highrise': case 'hotel': case 'hospital': case 'mall': case 'mid': return block(st, lot, R);
    case 'house': return house(st, lot, R, 1);
    case 'compound': return house(st, lot, R, 3 + Math.floor(R() * 4));
    case 'shop': return shops(st, lot, R);
    case 'market': return market(st, lot, R);
    case 'school': return school(st, lot, R);
    case 'church': return church(st, lot, R);
    case 'mosque': return mosque(st, lot, R);
    case 'warehouse': return warehouse(st, lot, R);
    case 'fuel': return fuel(st, lot, R);
  }
}

// ---------------------------------------------------------------- helpers
function fbox(st, style, x0, x1, y0, y1, z0, z1, col, uo, roof) {
  st.F[style].box(x0, x1, y0, y1, z0, z1, col, { tile: T, uo, vo: 0, top: false });
  st.S.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], roof || [0.5, 0.52, 0.54]);
}
function fprism(st, style, cx, cz, rx, rz, y0, y1, n, rot, col, uo, roof) {
  st.F[style].prism(cx, cz, rx, rz, y0, y1, n, rot, col, { tile: T, uo, vo: 0, top: false });
  const pts = []; for (let q = 0; q < n; q++) { const a = rot + q / n * Math.PI * 2; pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz]); }
  st.S.fanUp(pts, y1, roof || [0.5, 0.52, 0.54]);
}
const solid = (st, x0, x1, y0, y1, z0, z1, col) => st.S.box(x0, x1, y0, y1, z0, z1, col);
const collide = (st, x0, x1, z0, z1) => st.colliders.push({ minX: x0, maxX: x1, minZ: z0, maxZ: z1, bld: 1 });
function plant(st, x, z, R, kind) {
  const k = kind || (R() < 0.5 ? 'tree' : R() < 0.5 ? 'palm' : 'bush'), s = 0.8 + R() * 0.5;
  if (k === 'flower') { const c = Math.floor(R() * 6), f = 1.5 + R() * 0.9; st.inst.flower[c].push({ x, y: 0, z, ry: R() * 6.28, sx: f, sy: f * (0.8 + R() * 0.5), sz: f, r: 0.95 + R() * 0.1, g: 0.95 + R() * 0.1, b: 0.95 + R() * 0.1 }); return; }
  if (k === 'bloom') { const c = Math.floor(R() * 4), f = 0.85 + R() * 0.5; st.inst.bloom[c].push({ x, y: 0, z, ry: R() * 6.28, sx: f, sy: f * (0.85 + R() * 0.3), sz: f, r: 0.95 + R() * 0.1, g: 0.95 + R() * 0.1, b: 0.95 + R() * 0.1 }); return; }
  st.inst[k].push({ x, y: 0, z, ry: R() * 6.28, sx: s, sy: s * (0.85 + R() * 0.4), sz: s, r: 0.8 + R() * 0.3, g: 0.85 + R() * 0.25, b: 0.8 + R() * 0.25 });
  if (k !== 'bush') st.colliders.push({ minX: x - 0.7, maxX: x + 0.7, minZ: z - 0.7, maxZ: z + 0.7 });
}
function groundPatch(st, x0, x1, z0, z1, col, y = -0.16) { st.G.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], [0, 1, 0], col); }
// The entrance: door + canopy on the face towards the road, a short path, and 4 PAINTED CAR BAYS (perpendicular, 8.4 x 16) in front of it.
export const DOOR_LIGHTS = new Map();   // new-city doors, lit at night
function entrance(st, lot, R, fz, ex, zFace, doorCol = [0.1, 0.16, 0.22], canopy) {
  const zf = fz < 0 ? lot.z0 : lot.z1, dir = -fz;                       // dir points from the road edge into the lot
  const exc = Math.max(lot.x0 + 19, Math.min(lot.x1 - 19, ex));
  { const ac = (fz < 0 ? lot.acc0 : lot.acc1) || 40, za = Math.min(zf, zf - dir * ac) - 2, zb = Math.max(zf, zf - dir * ac) + 2;   // palms never stand in a car-park driveway
    for (const arr of [st.inst.palmOld0, st.inst.palmOld1]) if (arr) for (let i = arr.length - 1; i >= 0; i--) { const p = arr[i]; if (Math.abs(p.x - exc) < 15 && p.z > za && p.z < zb) arr.splice(i, 1); }
    for (let i = st.colliders.length - 1; i >= 0; i--) { const c = st.colliders[i]; if (c.sh && c.maxX - c.minX < 1.5 && Math.abs((c.minX + c.maxX) / 2 - exc) < 15 && (c.minZ + c.maxZ) / 2 > za && (c.minZ + c.maxZ) / 2 < zb) st.colliders.splice(i, 1); } }
  const pz0 = zf, pz1 = zf + dir * 16.6;
  const q = (mb, xa, xb, za, zb, y, col) => mb.quad([xa, y, za], [xb, y, za], [xb, y, zb], [xa, y, zb], [0, 1, 0], col);
  q(st.A, exc - 18.5, exc + 18.5, Math.min(pz0, pz1), Math.max(pz0, pz1) + 0.0, 0.05, APRON);
  // Two-lane driveway (24 wide) from the car park straight out to the road edge / service lane, flush with the road surface.
  // There are no raised walkways or kerbs on the expansion roads, so nothing stands between the carriageway and the bays.
  const reach = (fz < 0 ? lot.acc0 : lot.acc1);
  if (reach > 0) { const roadEnd = zf + fz * (reach + 0.4); q(st.A, exc - 12, exc + 12, Math.min(zf, roadEnd), Math.max(zf, roadEnd), 0.05, APRON); }
  for (let i = 0; i <= 4; i++) { const x = exc - 16.8 + i * 8.4; q(st.P, x - 0.27, x + 0.27, Math.min(pz0, pz1), Math.max(pz0, pz1), 0.14, WHITE); }
  q(st.P, exc - 16.8, exc + 16.8, pz1 - 0.27 * (dir > 0 ? 1 : -1), pz1 + 0.27 * (dir > 0 ? 1 : -1), 0.14, WHITE);
  // path from the bays to the door
  q(st.A, exc - 2.6, exc + 2.6, Math.min(pz1, zFace), Math.max(pz1, zFace), 0.1, [0.62, 0.635, 0.65]);
  // door and canopy on the building face
  const out = fz;   // direction from the building face towards the road
  if (doorCol !== null) {
  DOOR_LIGHTS.set(Math.round(exc) + ',' + Math.round(zFace), { x: exc, z: zFace, dx: 0, dz: out, yaw: 0 });
  st.S.box(exc - DOOR_HW, exc + DOOR_HW, 0, DOOR_H, zFace - 0.2 + (out > 0 ? 0 : -0.4), zFace + 0.2 + (out > 0 ? 0.4 : 0), doorCol);
  const cc = canopy || tint(hsl(R(), 0.5, 0.45), 1);
  st.S.box(exc - 6, exc + 6, DOOR_H + 0.4, DOOR_H + 1.1, Math.min(zFace, zFace + out * 5), Math.max(zFace, zFace + out * 5), cc);
  }
  st.entrances = (st.entrances || 0) + 1;
  (st.drives || (st.drives = [])).push({ x: exc, zf, fz, reach });   // driveway record (used by the access test)
  return exc;
}
// footprint of the building inside the lot, leaving room (18) at the front for the bays
function footprint(lot, R, fz, frac = 1) {
  const ix = 3 + R() * 5, front = 19 + R() * 3, back = 3 + R() * 5;
  let x0 = lot.x0 + ix, x1 = lot.x1 - ix, z0, z1;
  if (fz < 0) { z0 = lot.z0 + front; z1 = lot.z1 - back; } else { z0 = lot.z0 + back; z1 = lot.z1 - front; }
  if (frac < 1) { const w = (x1 - x0) * frac, cx = (x0 + x1) / 2 + (R() - 0.5) * ((x1 - x0) - w) * 0.8; x0 = cx - w / 2; x1 = cx + w / 2; const d = (z1 - z0) * Math.max(frac, 0.6), cz = (z0 + z1) / 2; z0 = cz - d / 2; z1 = cz + d / 2; }
  return { x0, x1, z0, z1, w: x1 - x0, d: z1 - z0 };
}
// The front always faces a side with a way out: a road, or a service lane. (-1 = north edge z0, +1 = south edge z1)
const frontOf = (lot, R) => lot.acc0 && !lot.acc1 ? -1 : lot.acc1 && !lot.acc0 ? 1 : (D.hash(lot.seed, 9) < 0.5 ? -1 : 1);
function bodyTint(R, base = 0.82) { const h = R(); return hsl(h, 0.12 + R() * 0.25, base + R() * 0.16); }

// ---------------------------------------------------------------- red brick walkways round the lot (same colour as the old city) + the car park; the driveway is laid over the walkway
const BRICK = [0.392, 0.06, 0.028];
function paved(st, lot, R) {
  const fz = D.frontOfLot(lot), y = -0.15, n = lot.acc0 || 14, s = lot.acc1 || 14, E = 34;
  st.G.quad([lot.x0 - E, y, lot.z0 - n], [lot.x1 + E, y, lot.z0 - n], [lot.x1 + E, y, lot.z1 + s], [lot.x0 - E, y, lot.z1 + s], [0, 1, 0], BRICK);
  entrance(st, lot, R, fz, lot.cx, fz < 0 ? lot.z0 + 21 : lot.z1 - 21, null);
}
// (previous procedural tower grid, no longer used)
// ---------------------------------------------------------------- dense high-rise blocks
const MUTED = [[0.86, 0.86, 0.85], [0.8, 0.77, 0.72], [0.74, 0.76, 0.79], [0.9, 0.87, 0.82], [0.72, 0.68, 0.64], [0.95, 0.95, 0.94]];
function dense(st, lot, R) {
  const fz = frontOf(lot, R), gy = FH;
  entrance(st, lot, R, fz, lot.cx, fz < 0 ? lot.z0 + 19 : lot.z1 - 19, null);
  groundPatch(st, lot.x0, lot.x1, lot.z0, lot.z1, [0.42, 0.42, 0.41]);
  for (const b of D.towersOf(lot)) {
    const x1 = b.x0 + b.w, z1 = b.z0 + b.d, cx = b.x0 + b.w / 2, H = b.floors * FH;
    const style = Math.floor(R() * 12), col = pick(R, MUTED);
    // stone / glass lobby floor, then the tower above it
    solid(st, b.x0, x1, 0, gy, b.z0, z1, tint(col, 0.55));
    st.F[style].box(b.x0, x1, gy, H, b.z0, z1, col, { tile: T, uo: Math.floor(R() * 3) / 3, vo: -0.25, top: false });
    st.S.quad([b.x0, H, b.z0], [x1, H, b.z0], [x1, H, z1], [b.x0, H, z1], [0, 1, 0], [0.33, 0.34, 0.35]);
    solid(st, cx - 2.5, cx + 2.5, H, H + 1.8 + b.h * 2, b.z0 + 3, b.z0 + 7, [0.55, 0.56, 0.57]);   // lift / plant room
    // glazed double door with frame and canopy on the side facing the road
    const zf = fz < 0 ? b.z0 : z1, n = [0, 0, fz];
    const panel = (hw, h, out, c) => st.S.quad([cx - hw, 0, zf + fz * out], [cx + hw, 0, zf + fz * out], [cx + hw, h, zf + fz * out], [cx - hw, h, zf + fz * out], n, c);
    panel(DOOR_HW, DOOR_H, 0.04, [0.7, 0.7, 0.68]); panel(DOOR_HW - 0.35, DOOR_H - 0.5, 0.07, [0.07, 0.1, 0.13]); panel(0.1, DOOR_H - 0.5, 0.1, [0.7, 0.7, 0.68]);
    solid(st, cx - 5, cx + 5, DOOR_H + 0.3, DOOR_H + 1.1, Math.min(zf, zf + fz * 4), Math.max(zf, zf + fz * 4), [0.2, 0.21, 0.23]);
    collide(st, b.x0, x1, b.z0, z1);
  }
}

// ---------------------------------------------------------------- crowns
function crown(st, R, cx, cz, hx, hz, y, big) {
  const kind = Math.floor(R() * (big ? 6 : 4));
  const par = [0.55, 0.56, 0.58];
  solid(st, cx - hx, cx + hx, y, y + 1.4, cz - hz, cz - hz + 0.8, par); solid(st, cx - hx, cx + hx, y, y + 1.4, cz + hz - 0.8, cz + hz, par);
  solid(st, cx - hx, cx - hx + 0.8, y, y + 1.4, cz - hz, cz + hz, par); solid(st, cx + hx - 0.8, cx + hx, y, y + 1.4, cz - hz, cz + hz, par);
  for (let q = 0, n = 1 + Math.floor(R() * 3); q < n; q++) { const ux = cx + (R() - 0.5) * hx, uz = cz + (R() - 0.5) * hz; solid(st, ux - 2, ux + 2, y, y + 2.2 + R() * 2, uz - 1.6, uz + 1.6, [0.7, 0.72, 0.74]); }
  if (kind === 1) { const h = (big ? 30 : 10) + R() * (big ? 70 : 14); solid(st, cx - 0.5, cx + 0.5, y, y + h, cz - 0.5, cz + 0.5, [0.75, 0.2, 0.2]); }          // antenna
  else if (kind === 2 && big) { st.S.prism(cx, cz, Math.min(hx, hz) * 0.6, Math.min(hx, hz) * 0.6, y, y + 0.5, 16, 0, [0.35, 0.37, 0.4]); st.S.prism(cx, cz, Math.min(hx, hz) * 0.45, Math.min(hx, hz) * 0.45, y + 0.5, y + 0.55, 16, 0, [0.95, 0.95, 0.95]); }   // helipad
  else if (kind === 3) { const r = Math.min(hx, hz) * 0.35; st.S.prism(cx + hx * 0.4, cz - hz * 0.3, r, r, y, y + 5, 10, 0, [0.5, 0.45, 0.4]); }   // water tank
  else if (kind === 4 && big) { for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(st, cx + sx * hx * 0.8 - 0.7, cx + sx * hx * 0.8 + 0.7, y, y + 9, cz + sz * hz * 0.8 - 0.7, cz + sz * hz * 0.8 + 0.7, [0.8, 0.8, 0.82]); solid(st, cx - hx * 0.82, cx + hx * 0.82, y + 9, y + 10, cz - hz * 0.82, cz + hz * 0.82, [0.8, 0.8, 0.82]); }   // crown frame
  else if (kind === 5 && big) { const r = Math.min(hx, hz) * 0.5; for (let q = 0; q < 6; q++) { const rr = r * (1 - q / 6); st.S.prism(cx, cz, rr, rr, y + q * 5, y + q * 5 + 5, 8, 0, [0.7, 0.72, 0.75]); } solid(st, cx - 0.3, cx + 0.3, y + 30, y + 52 + R() * 30, cz - 0.3, cz + 0.3, [0.8, 0.8, 0.82]); }   // spire
}

// ---------------------------------------------------------------- high-rise / mid-rise / hotel / hospital / mall
function block(st, lot, R) {
  const fz = frontOf(lot, R), type = lot.type, F = lot.floors;
  const fp = footprint(lot, R, fz, type === 'tower' ? 0.62 + R() * 0.3 : type === 'mall' ? 1 : 0.7 + R() * 0.3);
  const set = type === 'tower' ? STY.tower : type === 'highrise' || type === 'hotel' ? STY.highrise : STY.mid;
  const style = pick(R, set), pstyle = pick(R, STY.shop), col = bodyTint(R, type === 'tower' ? 0.8 : 0.78), uo = R() * 4;
  const round = type === 'tower' && R() < 0.2 && fp.w > 40 && fp.d > 40;
  const cx = (fp.x0 + fp.x1) / 2, cz = (fp.z0 + fp.z1) / 2;
  entrance(st, lot, R, fz, cx + (R() - 0.5) * fp.w * 0.3, fz < 0 ? fp.z0 : fp.z1, undefined, type === 'hospital' ? [0.85, 0.15, 0.15] : undefined);
  collide(st, fp.x0, fp.x1, fp.z0, fp.z1);
  const podiumH = type === 'mall' ? F * FH : PODIUM + (R() < 0.4 ? FH : 0);
  const pcol = tint(bodyTint(R, 0.7), 1);
  if (type === 'mall') {   // big shed with a coloured band + a parking lot with MANY painted bays beside it
    fbox(st, pstyle, fp.x0, fp.x1, 0, podiumH, fp.z0, fp.z1, pcol, uo, [0.45, 0.47, 0.5]);
    const band = hsl(R(), 0.6, 0.5); solid(st, fp.x0 - 0.3, fp.x1 + 0.3, podiumH - 4, podiumH, fp.z0 - 0.3, fp.z1 + 0.3, band);
    crown(st, R, cx, cz, fp.w / 2, fp.d / 2, podiumH, false); return;
  }
  fbox(st, pstyle, fp.x0 - 1.5, fp.x1 + 1.5, 0, PODIUM, fp.z0 - 1.5, fp.z1 + 1.5, pcol, uo + 1, [0.4, 0.42, 0.45]);
  let y = PODIUM, left = F, tiers = type === 'tower' ? 1 + Math.floor(R() * 3) : type === 'highrise' ? 1 + Math.floor(R() * 2) : 1;
  let hx = fp.w / 2, hz = fp.d / 2, ccx = cx, ccz = cz;
  const shape = !round && type !== 'tower' && F > 3 ? Math.floor(R() * 4) : 0;   // 0 box, 1 L, 2 twin slabs, 3 box + side wing
  for (let t = 0; t < tiers && left > 0; t++) {
    const fl = t === tiers - 1 ? left : Math.max(2, Math.floor(left * (0.4 + R() * 0.3))); left -= fl;
    const h = fl * FH, roof = [0.45 + R() * 0.12, 0.47 + R() * 0.1, 0.5];
    const c2 = t % 2 ? tint(col, 0.93) : col;
    if (round) fprism(st, style, ccx, ccz, hx, hz, y, y + h, 14 + Math.floor(R() * 6), 0, c2, uo, roof);
    else if (shape === 1 && t === 0) { fbox(st, style, ccx - hx, ccx + hx * 0.1, y, y + h, ccz - hz, ccz + hz, c2, uo, roof); fbox(st, style, ccx - hx, ccx + hx, y, y + h * (0.5 + R() * 0.4), ccz - hz, ccz - hz * 0.1, c2, uo + 2, roof); }
    else if (shape === 2 && t === 0) { fbox(st, style, ccx - hx, ccx - hx * 0.15, y, y + h, ccz - hz, ccz + hz, c2, uo, roof); fbox(st, style, ccx + hx * 0.15, ccx + hx, y, y + h * (0.7 + R() * 0.3), ccz - hz, ccz + hz, c2, uo + 1, roof); }
    else if (shape === 3 && t === 0) { fbox(st, style, ccx - hx * 0.7, ccx + hx * 0.7, y, y + h, ccz - hz, ccz + hz, c2, uo, roof); fbox(st, style, ccx + hx * 0.7, ccx + hx, y, y + h * 0.45, ccz - hz * 0.6, ccz + hz * 0.6, tint(c2, 0.9), uo + 3, roof); }
    else fbox(st, style, ccx - hx, ccx + hx, y, y + h, ccz - hz, ccz + hz, c2, uo, roof);
    y += h;
    if (t < tiers - 1) { const k = 0.72 + R() * 0.16; hx *= k; hz *= k; ccx += (R() - 0.5) * hx * 0.3; ccz += (R() - 0.5) * hz * 0.3; }
  }
  if (type === 'hospital') { solid(st, cx - 1.2, cx + 1.2, y, y + 6, cz - 4, cz + 4, [0.9, 0.12, 0.12]); solid(st, cx - 4, cx + 4, y + 2, y + 4, cz - 1.2, cz + 1.2, [0.9, 0.12, 0.12]); }
  if (type === 'hotel') solid(st, cx - hx * 0.8, cx + hx * 0.8, y, y + 5, cz - 0.4, cz + 0.4, hsl(R(), 0.7, 0.5));
  crown(st, R, ccx, ccz, hx, hz, y, F >= 30);
}

// ---------------------------------------------------------------- houses and compounds
function house(st, lot, R, n) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1);
  const wallC = hsl(R(), 0.25 + R() * 0.3, 0.72 + R() * 0.2), roofC = pick(R, ROOFC), style = pick(R, STY.low), uo = R() * 4;
  // compound wall with a gate gap where the bays are
  // The gate gap in the front wall sits exactly where the car park (and the door) is, so the bays are never walled in.
  const wc = [0.78, 0.76, 0.7], zf = fz < 0 ? lot.z0 : lot.z1, zb = fz < 0 ? lot.z1 : lot.z0;
  const cols0 = Math.min(n, Math.max(1, Math.floor(fp.w / 34))), gate = Math.max(lot.x0 + 21, Math.min(lot.x1 - 21, fp.x0 + fp.w / cols0 / 2));
  const wz = (z0, z1) => [Math.min(z0, z1), Math.max(z0, z1)];
  const [fa, fb] = wz(zf - 0.4, zf + 0.4);
  solid(st, lot.x0 + 1, gate - 20, 0, 4.2, fa, fb, wc); solid(st, gate + 20, lot.x1 - 1, 0, 4.2, fa, fb, wc);
  const [ba, bb] = wz(zb - 0.4, zb + 0.4); solid(st, lot.x0 + 1, lot.x1 - 1, 0, 4.2, ba, bb, wc);
  const [sa, sb] = wz(lot.z0 + 1, lot.z1 - 1); solid(st, lot.x0 + 1, lot.x0 + 1.8, 0, 4.2, sa, sb, wc); solid(st, lot.x1 - 1.8, lot.x1 - 1, 0, 4.2, sa, sb, wc);
  collide(st, lot.x0 + 1, gate - 20, fa, fb); collide(st, gate + 20, lot.x1 - 1, fa, fb); collide(st, lot.x0 + 1, lot.x1 - 1, ba, bb);
  collide(st, lot.x0 + 1, lot.x0 + 1.8, sa, sb); collide(st, lot.x1 - 1.8, lot.x1 - 1, sa, sb);
  groundPatch(st, lot.x0 + 1.8, lot.x1 - 1.8, Math.min(zf, zb), Math.max(zf, zb), [0.5, 0.6, 0.4]);
  const hz0 = Math.min(fp.z0, fp.z1), hz1 = Math.max(fp.z0, fp.z1);
  const cols = Math.min(n, Math.max(1, Math.floor(fp.w / 34))), rows = n > cols ? 2 : 1;
  let placed = 0;
  for (let r = 0; r < rows && placed < n; r++) for (let c = 0; c < cols && placed < n; c++, placed++) {
    const cw = fp.w / cols, rd = (hz1 - hz0) / rows;
    const w = Math.min(cw - 6, 22 + R() * 16), d = Math.min(rd - 5, 18 + R() * 12); if (w < 12 || d < 10) continue;
    const hx = fp.x0 + c * cw + cw / 2, hz = hz0 + r * rd + rd / 2;
    const fl = 1 + Math.floor(R() * (n === 1 ? 3 : 2)), h = fl * FH + 2, pitched = R() < 0.7;
    const wc2 = tint(wallC, 0.9 + R() * 0.2);
    st.F[style].box(hx - w / 2, hx + w / 2, 0, h, hz - d / 2, hz + d / 2, wc2, { tile: T, uo: R() * 5, top: false });
    if (pitched) st.S.gable(hx - w / 2 - 1, hx + w / 2 + 1, hz - d / 2 - 1, hz + d / 2 + 1, h, 4 + R() * 3, roofC, R() < 0.5, tint(roofC, 0.85));
    else { st.S.quad([hx - w / 2, h, hz - d / 2], [hx + w / 2, h, hz - d / 2], [hx + w / 2, h, hz + d / 2], [hx - w / 2, h, hz + d / 2], [0, 1, 0], [0.55, 0.55, 0.57]); solid(st, hx - 2, hx + 2, h, h + 2.5, hz - 2, hz + 2, [0.45, 0.45, 0.5]); }
    collide(st, hx - w / 2, hx + w / 2, hz - d / 2, hz + d / 2);
    if (placed === 0) entrance(st, lot, R, fz, gate, fz < 0 ? hz - d / 2 : hz + d / 2, [0.35, 0.22, 0.12], tint(roofC, 1.1));
  }
  if (placed === 0) entrance(st, lot, R, fz, gate, fz < 0 ? lot.z0 + 22 : lot.z1 - 22);
  for (let q = 0, k = 1 + Math.floor(R() * 4); q < k; q++) { const u = R(); plant(st, lot.x0 + 4 + R() * (lot.w - 8), (zb + (zf - zb) * (0.1 + R() * 0.3)), R, u < 0.34 ? 'tree' : u < 0.58 ? 'palm' : u < 0.76 ? 'bloom' : u < 0.88 ? 'flower' : 'bush'); }
}

// ---------------------------------------------------------------- shops, market, school, worship, industry, fuel
function shops(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1), n = Math.max(2, Math.min(5, Math.floor(fp.w / 24)));
  const style = pick(R, STY.shop); let x = fp.x0;
  const zFront = fz < 0 ? fp.z0 : fp.z1;
  for (let q = 0; q < n; q++) {
    const w = fp.w / n * (0.9 + R() * 0.2), x1 = Math.min(fp.x1, x + w), fl = 1 + Math.floor(R() * 2), h = fl * FH + 3, col = bodyTint(R, 0.75);
    fbox(st, pick(R, STY.shop), x, x1 - 0.4, 0, h, fp.z0, fp.z1, col, R() * 4, [0.5, 0.5, 0.52]);
    const aw = hsl(R(), 0.65, 0.5), zA = fz < 0 ? zFront - 3.5 : zFront, zB = fz < 0 ? zFront : zFront + 3.5;
    solid(st, x + 1, x1 - 1.4, 6.2, 6.7, zA, zB, aw);                      // awning
    solid(st, x + 2, x1 - 2.4, h - 3, h, Math.min(zFront, zFront + fz * 0.8) - 0.1, Math.max(zFront, zFront + fz * 0.8) + 0.1, hsl(R(), 0.5, 0.35));   // sign board
    x = x1;
  }
  collide(st, fp.x0, fp.x1, fp.z0, fp.z1);
  entrance(st, lot, R, fz, (fp.x0 + fp.x1) / 2, zFront);
}
function market(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1);
  groundPatch(st, fp.x0, fp.x1, fp.z0, fp.z1, [0.5, 0.45, 0.38], -0.15);
  const cols = Math.floor(fp.w / 11), rows = Math.floor(fp.d / 9);
  for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    if (R() < 0.18) continue;
    const x = fp.x0 + c * 11 + 5.5 + (R() - 0.5) * 1.5, z = fp.z0 + r * 9 + 4.5 + (R() - 0.5), tarp = hsl(R(), 0.7, 0.5), h = 5 + R() * 2;
    solid(st, x - 3.5, x + 3.5, 0, 1.1, z - 2.4, z + 2.4, [0.5 + R() * 0.2, 0.35, 0.2]);
    for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(st, x + sx * 3.4 - 0.15, x + sx * 3.4 + 0.15, 0, h, z + sz * 2.3 - 0.15, z + sz * 2.3 + 0.15, [0.4, 0.3, 0.2]);
    solid(st, x - 4, x + 4, h, h + 0.35, z - 3, z + 3, tarp);
    collide(st, x - 3.6, x + 3.6, z - 2.5, z + 2.5);
  }
  entrance(st, lot, R, fz, (fp.x0 + fp.x1) / 2, fz < 0 ? fp.z0 : fp.z1, [0.15, 0.2, 0.15], [0.85, 0.5, 0.15]);
}
function school(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1), fl = 2 + Math.floor(R() * 2), h = fl * FH + 2, col = bodyTint(R, 0.82), style = pick(R, [3, 4, 6]);
  const bd = Math.min(fp.d * 0.45, 30), z0 = fz < 0 ? fp.z0 : fp.z1 - bd, z1 = z0 + bd;
  fbox(st, style, fp.x0, fp.x1, 0, h, z0, z1, col, R() * 3, [0.5, 0.35, 0.3]);
  const wing = Math.min(fp.w * 0.3, 34), wz0 = fz < 0 ? z0 : z0 - 0, wz1 = fz < 0 ? Math.min(fp.z1, z0 + fp.d * 0.8) : z1;
  if (fp.d > bd + 24) { const a = fz < 0 ? z1 : fp.z0 + 0, b = fz < 0 ? fp.z1 : z0; fbox(st, style, fp.x0, fp.x0 + wing, 0, h, Math.min(a, b), Math.max(a, b), col, 2, [0.5, 0.35, 0.3]); collide(st, fp.x0, fp.x0 + wing, Math.min(a, b), Math.max(a, b)); }
  collide(st, fp.x0, fp.x1, z0, z1);
  const fy0 = fz < 0 ? z1 + 2 : fp.z0, fy1 = fz < 0 ? fp.z1 : z0 - 2;
  if (fy1 - fy0 > 14) { groundPatch(st, fp.x0 + wing + 3, fp.x1, Math.min(fy0, fy1), Math.max(fy0, fy1), [0.75, 0.5, 0.35], -0.14); st.P.quad([fp.x0 + wing + 6, 0.15, Math.min(fy0, fy1) + 3], [fp.x1 - 3, 0.15, Math.min(fy0, fy1) + 3], [fp.x1 - 3, 0.15, Math.max(fy0, fy1) - 3], [fp.x0 + wing + 6, 0.15, Math.max(fy0, fy1) - 3], [0, 1, 0], [0.3, 0.55, 0.3]); }
  solid(st, fp.x1 - 4, fp.x1 - 3.4, 0, 18, z0 + 2, z0 + 2.6, [0.85, 0.85, 0.85]);
  entrance(st, lot, R, fz, (fp.x0 + fp.x1) / 2, fz < 0 ? z0 : z1, [0.2, 0.25, 0.4], [0.15, 0.4, 0.7]);
}
function church(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 0.8), cx = (fp.x0 + fp.x1) / 2, style = pick(R, [4, 6, 8]), col = bodyTint(R, 0.85);
  const hw = Math.min(fp.w / 2, 22), h = 16 + R() * 6;
  st.F[style].box(cx - hw, cx + hw, 0, h, fp.z0, fp.z1, col, { tile: T, top: false });
  st.S.gable(cx - hw - 1, cx + hw + 1, fp.z0 - 1, fp.z1 + 1, h, 9, pick(R, ROOFC), false, [0.5, 0.3, 0.25]);
  const zt = fz < 0 ? fp.z0 + 5 : fp.z1 - 5, th = 34 + R() * 18;
  st.F[style].box(cx - 5, cx + 5, 0, th, zt - 5, zt + 5, tint(col, 0.95), { tile: T, top: false });
  st.S.gable(cx - 5.4, cx + 5.4, zt - 5.4, zt + 5.4, th, 10, [0.45, 0.3, 0.28], true, [0.4, 0.28, 0.25]);
  solid(st, cx - 0.4, cx + 0.4, th + 9, th + 16, zt - 0.4, zt + 0.4, [0.95, 0.9, 0.7]); solid(st, cx - 2, cx + 2, th + 13, th + 14, zt - 0.4, zt + 0.4, [0.95, 0.9, 0.7]);
  collide(st, cx - hw, cx + hw, fp.z0, fp.z1);
  entrance(st, lot, R, fz, cx, fz < 0 ? fp.z0 : fp.z1, [0.35, 0.2, 0.12], [0.6, 0.2, 0.2]);
}
function mosque(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 0.85), cx = (fp.x0 + fp.x1) / 2, cz = (fp.z0 + fp.z1) / 2, col = [0.93 + R() * 0.05, 0.9, 0.82];
  const s = Math.min(fp.w, fp.d) / 2 * 0.9, h = 14 + R() * 4;
  st.F[4].box(cx - s, cx + s, 0, h, cz - s, cz + s, col, { tile: T, top: false }); st.S.quad([cx - s, h, cz - s], [cx + s, h, cz - s], [cx + s, h, cz + s], [cx - s, h, cz + s], [0, 1, 0], [0.8, 0.8, 0.78]);
  for (let q = 0; q < 7; q++) { const r = s * 0.75 * Math.cos(q / 7 * 1.45), y = h + q * s * 0.11; st.S.prism(cx, cz, r, r, y, y + s * 0.11, 16, 0, q % 2 ? [0.2, 0.55, 0.4] : [0.16, 0.5, 0.36]); }
  const mx = fp.x1 - 4, mz = fz < 0 ? fp.z0 + 4 : fp.z1 - 4;
  st.S.prism(mx, mz, 2.2, 2.2, 0, 44 + R() * 10, 8, 0.4, [0.93, 0.92, 0.86]); st.S.prism(mx, mz, 3.2, 3.2, 38, 40, 8, 0.4, [0.2, 0.55, 0.4]);
  collide(st, cx - s, cx + s, cz - s, cz + s);
  entrance(st, lot, R, fz, cx, fz < 0 ? cz - s : cz + s, [0.15, 0.4, 0.3], [0.15, 0.5, 0.35]);
}
function warehouse(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1), h = 20 + R() * 14, col = bodyTint(R, 0.85);
  st.F[9].box(fp.x0, fp.x1, 0, h, fp.z0, fp.z1, col, { tile: T, uo: R() * 3, top: false });
  st.S.gable(fp.x0 - 0.5, fp.x1 + 0.5, fp.z0 - 0.5, fp.z1 + 0.5, h, 4.5, [0.55, 0.57, 0.6], fp.w > fp.d, [0.5, 0.52, 0.55]);
  const zFront = fz < 0 ? fp.z0 : fp.z1;
  for (let q = 0, n = 2 + Math.floor(R() * 3); q < n; q++) { const x = fp.x0 + (q + 0.5) * fp.w / n; solid(st, x - 5, x + 5, 0, 12, Math.min(zFront, zFront + fz * 0.5), Math.max(zFront, zFront + fz * 0.5), hsl(R(), 0.4, 0.4)); }
  collide(st, fp.x0, fp.x1, fp.z0, fp.z1);
  entrance(st, lot, R, fz, (fp.x0 + fp.x1) / 2, zFront, [0.2, 0.2, 0.22], [0.8, 0.6, 0.1]);
}
function fuel(st, lot, R) {
  const fz = frontOf(lot, R), fp = footprint(lot, R, fz, 1), cx = (fp.x0 + fp.x1) / 2, zc = (fp.z0 + fp.z1) / 2, brand = hsl(R(), 0.7, 0.45);
  groundPatch(st, fp.x0, fp.x1, fp.z0, fp.z1, [0.3, 0.31, 0.32], -0.12);
  const cw = Math.min(fp.w * 0.8, 44), cd = Math.min(fp.d * 0.5, 22), czz = zc + (fz < 0 ? 4 : -4);
  solid(st, cx - cw / 2, cx + cw / 2, 12, 13.2, czz - cd / 2, czz + cd / 2, brand);
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) { solid(st, cx + sx * (cw / 2 - 2) - 0.6, cx + sx * (cw / 2 - 2) + 0.6, 0, 12, czz + sz * (cd / 2 - 2) - 0.6, czz + sz * (cd / 2 - 2) + 0.6, [0.85, 0.85, 0.85]); collide(st, cx + sx * (cw / 2 - 2) - 0.7, cx + sx * (cw / 2 - 2) + 0.7, czz + sz * (cd / 2 - 2) - 0.7, czz + sz * (cd / 2 - 2) + 0.7); }
  for (const sx of [-0.5, 0.5]) { solid(st, cx + sx * cw * 0.5 - 1, cx + sx * cw * 0.5 + 1, 0, 5, czz - 1.5, czz + 1.5, [0.8, 0.15, 0.15]); collide(st, cx + sx * cw * 0.5 - 1, cx + sx * cw * 0.5 + 1, czz - 1.5, czz + 1.5); }
  const kz = fz < 0 ? fp.z1 - 8 : fp.z0 + 8; st.F[8].box(fp.x0 + 3, fp.x0 + 3 + Math.min(24, fp.w * 0.3), 0, 12, kz - 6, kz + 6, [0.95, 0.95, 0.9], { tile: T, top: false });
  st.S.quad([fp.x0 + 3, 12, kz - 6], [fp.x0 + 3 + Math.min(24, fp.w * 0.3), 12, kz - 6], [fp.x0 + 3 + Math.min(24, fp.w * 0.3), 12, kz + 6], [fp.x0 + 3, 12, kz + 6], [0, 1, 0], brand);
  collide(st, fp.x0 + 3, fp.x0 + 3 + Math.min(24, fp.w * 0.3), kz - 6, kz + 6);
  solid(st, fp.x1 - 4, fp.x1 - 3, 0, 26, fz < 0 ? fp.z0 + 1 : fp.z1 - 2, fz < 0 ? fp.z0 + 2 : fp.z1 - 1, [0.8, 0.8, 0.8]); solid(st, fp.x1 - 8, fp.x1 + 1, 22, 27, fz < 0 ? fp.z0 + 0.7 : fp.z1 - 2.3, fz < 0 ? fp.z0 + 2.3 : fp.z1 - 0.7, brand);
  entrance(st, lot, R, fz, fp.x0 + 3 + Math.min(24, fp.w * 0.3) / 2, fz < 0 ? kz - 6 : kz + 6, [0.15, 0.2, 0.25], brand);
}

// ---------------------------------------------------------------- park and bushland
function park(st, lot, R) {
  groundPatch(st, lot.x0, lot.x1, lot.z0, lot.z1, [0.36 + R() * 0.06, 0.62 + R() * 0.1, 0.3], -0.14);
  const cx = lot.cx, cz = lot.cz;
  const path = [0.72, 0.7, 0.64];
  st.A.quad([lot.x0, 0.03, cz - 2.2], [lot.x1, 0.03, cz - 2.2], [lot.x1, 0.03, cz + 2.2], [lot.x0, 0.03, cz + 2.2], [0, 1, 0], path);
  st.A.quad([cx - 2.2, 0.03, lot.z0], [cx + 2.2, 0.03, lot.z0], [cx + 2.2, 0.03, lot.z1], [cx - 2.2, 0.03, lot.z1], [0, 1, 0], path);
  const kind = Math.floor(R() * 3);
  if (kind === 0) { for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) solid(st, cx + sx * 5 - 0.4, cx + sx * 5 + 0.4, 0, 8, cz + sz * 5 - 0.4, cz + sz * 5 + 0.4, [0.85, 0.82, 0.7]); solid(st, cx - 7, cx + 7, 8, 8.6, cz - 7, cz + 7, [0.55, 0.3, 0.25]); collide(st, cx - 6, cx + 6, cz - 6, cz + 6); }
  else if (kind === 1) { st.S.prism(cx, cz, 7, 7, 0, 1.1, 16, 0, [0.6, 0.6, 0.6]); st.S.prism(cx, cz, 5.8, 5.8, 1.1, 1.2, 16, 0, [0.3, 0.6, 0.75]); collide(st, cx - 7, cx + 7, cz - 7, cz + 7); }
  else { for (let q = 0; q < 6; q++) { const x = cx - 14 + q * 5.6, h = 3 + R() * 4; solid(st, x - 1.2, x + 1.2, 0, h, cz + 8, cz + 10, hsl(R(), 0.7, 0.5)); } }
  for (let q = 0; q < 4; q++) { const x = lot.x0 + 8 + R() * (lot.w - 16), z = R() < 0.5 ? cz - 5.5 : cz + 5.5; solid(st, x - 2.2, x + 2.2, 0, 1.6, z - 0.7, z + 0.7, [0.45, 0.3, 0.18]); }
  const n = Math.floor(lot.w * lot.d / 280);
  for (let q = 0; q < n; q++) {
    const x = lot.x0 + 3 + R() * (lot.w - 6), z = lot.z0 + 3 + R() * (lot.d - 6);
    if (Math.abs(z - cz) < 5 || Math.abs(x - cx) < 5) continue;
    const u = R();   // a realistic mix: shade trees, palms, flowering shrubs, plain bushes and flower clumps
    plant(st, x, z, R, u < 0.36 ? 'tree' : u < 0.58 ? 'palm' : u < 0.74 ? 'bloom' : u < 0.86 ? 'bush' : 'flower');
  }
  // flower beds edging both paths (in colour blocks), flowering shrubs at the path crossing and round the central feature
  { const bed = R() * 6 | 0;
    for (let a = lot.x0 + 6; a < lot.x1 - 4; a += 5.5) { if (Math.abs(a - cx) < 6) continue; for (const o of [-4.8, 4.8]) { const c = (bed + Math.floor((a - lot.x0) / 22) + (o > 0 ? 3 : 0)) % 6, f = 1.6 + R() * 0.6; st.inst.flower[c].push({ x: a, y: 0, z: cz + o, ry: R() * 6.28, sx: f, sy: f, sz: f, r: 1, g: 1, b: 1 }); } }
    for (let a = lot.z0 + 6; a < lot.z1 - 4; a += 5.5) { if (Math.abs(a - cz) < 6) continue; for (const o of [-4.8, 4.8]) { const c = (bed + 2 + Math.floor((a - lot.z0) / 22) + (o > 0 ? 3 : 0)) % 6, f = 1.6 + R() * 0.6; st.inst.flower[c].push({ x: cx + o, y: 0, z: a, ry: R() * 6.28, sx: f, sy: f, sz: f, r: 1, g: 1, b: 1 }); } }
    for (const [ox, oz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) st.inst.bloom[(bed + (ox > 0 ? 1 : 0) + (oz > 0 ? 2 : 0)) % 4].push({ x: cx + ox * 9.5, y: 0, z: cz + oz * 9.5, ry: R() * 6.28, sx: 1, sy: 1, sz: 1, r: 1, g: 1, b: 1 });
  }
  for (let q = 0; q < 3; q++) { const x = lot.x0 + 5 + R() * (lot.w - 10), z = lot.z0 + 5 + R() * (lot.d - 10); if (Math.abs(z - cz) > 6 && Math.abs(x - cx) > 6) { groundPatch(st, x - 3, x + 3, z - 2, z + 2, [0.3, 0.55, 0.26], -0.12); for (const [fx, fz] of [[-1.8, -1], [0, 0.8], [1.8, -0.6], [-0.6, 1.2]]) plant(st, x + fx, z + fz, R, 'flower'); } }
}
function bushland(st, lot, R) {
  groundPatch(st, lot.x0, lot.x1, lot.z0, lot.z1, [0.3 + R() * 0.05, 0.46 + R() * 0.08, 0.24], -0.15);
  const n = Math.floor(lot.w * lot.d / 125);
  for (let q = 0; q < n; q++) { const u = R(); plant(st, lot.x0 + 2 + R() * (lot.w - 4), lot.z0 + 2 + R() * (lot.d - 4), R, u < 0.7 ? 'bush' : u < 0.78 ? 'flower' : u < 0.82 ? 'bloom' : u < 0.92 ? 'tree' : 'palm'); }
}
