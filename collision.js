// This Is Lagos - shape-based collision helpers.
// Everything that can block movement is one of three shapes:
//   circle  { x, z, r }                      walking players
//   obb     { x, z, hw, hl, yaw }            cars (hw = half width, hl = half length, yaw = heading about Y)
//   aabb    { minX, maxX, minZ, maxZ }       buildings, walls, sports pitches
// All tests use the true shape (not sample points), so no part of one object can enter another.

// Car heading convention used by the game: forward = (sin(yaw), cos(yaw)), right = (cos(yaw), -sin(yaw)).
export function toLocal(px, pz, o) {
  const dx = px - o.x, dz = pz - o.z, s = Math.sin(o.yaw), c = Math.cos(o.yaw);
  return { l: dx * s + dz * c, w: dx * c - dz * s };   // l = along the car, w = across the car
}

// How far (in world units) a circle is INSIDE a car box. > 0 means they overlap; <= 0 means clear.
export function circleVsObb(cx, cz, r, o, skin = 0) {
  const p = toLocal(cx, cz, o);
  const qx = Math.max(-o.hw, Math.min(o.hw, p.w)), ql = Math.max(-o.hl, Math.min(o.hl, p.l));
  const dw = p.w - qx, dl = p.l - ql;
  return r + skin - Math.hypot(dw, dl);
}

export function circleVsCircle(ax, az, ar, bx, bz, br, skin = 0) {
  return ar + br + skin - Math.hypot(ax - bx, az - bz);
}

export function circleVsAabb(cx, cz, r, b, skin = 0) {
  const qx = Math.max(b.minX, Math.min(b.maxX, cx)), qz = Math.max(b.minZ, Math.min(b.maxZ, cz));
  return r + skin - Math.hypot(cx - qx, cz - qz);
}

// Separating-axis test between a car box and an axis-aligned box. Returns true when they overlap.
export function obbVsAabb(o, b, skin = 0) {
  const hw = o.hw + skin, hl = o.hl + skin, s = Math.sin(o.yaw), c = Math.cos(o.yaw);
  const fx = s, fz = c, rx = c, rz = -s;                       // car forward and right axes in world space
  const bx = (b.minX + b.maxX) / 2, bz = (b.minZ + b.maxZ) / 2, bhx = (b.maxX - b.minX) / 2, bhz = (b.maxZ - b.minZ) / 2;
  const dx = bx - o.x, dz = bz - o.z;
  // world X axis, world Z axis
  const carExtX = Math.abs(rx) * hw + Math.abs(fx) * hl, carExtZ = Math.abs(rz) * hw + Math.abs(fz) * hl;
  if (Math.abs(dx) > carExtX + bhx) return false;
  if (Math.abs(dz) > carExtZ + bhz) return false;
  // car right axis, car forward axis
  const boxExtR = Math.abs(rx) * bhx + Math.abs(rz) * bhz, boxExtF = Math.abs(fx) * bhx + Math.abs(fz) * bhz;
  if (Math.abs(dx * rx + dz * rz) > hw + boxExtR) return false;
  if (Math.abs(dx * fx + dz * fz) > hl + boxExtF) return false;
  return true;
}

// Separating-axis test between two car boxes. Returns true when they overlap.
export function obbVsObb(a, b, skin = 0) {
  const axes = [];
  for (const o of [a, b]) { const s = Math.sin(o.yaw), c = Math.cos(o.yaw); axes.push([c, -s], [s, c]); }
  const ha = [a.hw + skin, a.hl + skin], hb = [b.hw + skin, b.hl + skin];
  const dx = b.x - a.x, dz = b.z - a.z;
  const sa = Math.sin(a.yaw), ca = Math.cos(a.yaw), sb = Math.sin(b.yaw), cb = Math.cos(b.yaw);
  const aR = [ca, -sa], aF = [sa, ca], bR = [cb, -sb], bF = [sb, cb];
  for (const [ax, az] of axes) {
    const ra = ha[0] * Math.abs(aR[0] * ax + aR[1] * az) + ha[1] * Math.abs(aF[0] * ax + aF[1] * az);
    const rb = hb[0] * Math.abs(bR[0] * ax + bR[1] * az) + hb[1] * Math.abs(bF[0] * ax + bF[1] * az);
    if (Math.abs(dx * ax + dz * az) > ra + rb) return false;
  }
  return true;
}

// Car box vs circle (a walking player). True when they overlap.
export function obbVsCircle(o, cx, cz, r, skin = 0) { return circleVsObb(cx, cz, r, o, skin) > 0; }

// ---------------------------------------------------------------- solid buses (BRT)
// A bus is an oriented box that follows the shared timetable, so it can never be moved by one player's browser (everybody must see the same bus).
// What gives way is whatever stands in its path:
//  * a walking player (circle) hit by a bus is shoved SIDEWAYS, out of the lane, just far enough to clear the side of the bus (never along the bus,
//    so nobody is pushed down the road in front of it),
//  * a driven car is separated along the shortest axis and loses speed.
// Returns the corrected centre { x, z }, or null if there is no overlap.
export function pushCircleSideways(cx, cz, r, o, skin = 0.12) {
  if (circleVsObb(cx, cz, r, o, 0) <= 0) return null;
  const p = toLocal(cx, cz, o), s = Math.sin(o.yaw), c = Math.cos(o.yaw), side = p.w >= 0 ? 1 : -1;
  const need = o.hw + r + skin - Math.abs(p.w);                       // across-the-bus axis in world space is (cos, -sin)
  return { x: cx + side * c * need, z: cz - side * s * need };
}

// Minimum translation that moves box `a` out of box `b` (separating-axis test). Returns { dx, dz, depth } or null when they do not overlap.
export function obbMtv(a, b, skin = 0) {
  const axes = []; for (const o of [a, b]) { const s = Math.sin(o.yaw), c = Math.cos(o.yaw); axes.push([c, -s], [s, c]); }
  const ha = [a.hw + skin, a.hl + skin], hb = [b.hw, b.hl], dx = a.x - b.x, dz = a.z - b.z;
  const sa = Math.sin(a.yaw), ca = Math.cos(a.yaw), sb = Math.sin(b.yaw), cb = Math.cos(b.yaw);
  const aR = [ca, -sa], aF = [sa, ca], bR = [cb, -sb], bF = [sb, cb];
  let best = null;
  for (const [ax, az] of axes) {
    const ra = ha[0] * Math.abs(aR[0] * ax + aR[1] * az) + ha[1] * Math.abs(aF[0] * ax + aF[1] * az);
    const rb = hb[0] * Math.abs(bR[0] * ax + bR[1] * az) + hb[1] * Math.abs(bF[0] * ax + bF[1] * az);
    const d = dx * ax + dz * az, ov = ra + rb - Math.abs(d);
    if (ov <= 0) return null;
    if (!best || ov < best.depth) best = { depth: ov, nx: d >= 0 ? ax : -ax, nz: d >= 0 ? az : -az };
  }
  return best && { dx: best.nx * best.depth, dz: best.nz * best.depth, depth: best.depth };
}
