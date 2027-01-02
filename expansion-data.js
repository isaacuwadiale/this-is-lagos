// This Is Lagos - EXPANSION data layer (pure maths, no THREE, nothing stored per building).
// The original city (+-5250) is untouched. Seven extra city-sized blocks surround it (3x3 blocks, the south-middle block is the Atlantic).
// Everything here is deterministic from hashes, so every browser sees the same city and nothing is downloaded or stored.
import { HIGHWAY_NAMES, buildNamePool } from './expansion-names.js';

export const OLD_HALF = 5250, OLD_GATE = 5180, WORLD_HALF = 15750, BLOCK = 10500, CS = 300;
export const LANE_W = 12, WALK = 14, HW_WALK = 10;
export const ANG = 70 * Math.PI / 180, COT = 1 / Math.tan(ANG), VNORM = 1 / Math.sin(ANG);
export const DZ = 420, SHIFT = DZ * COT, SX = 300 / Math.sin(ANG), HW_STEP = 1680;   // 300 perpendicular spacing: ~60% of the old city's road density
export const BEACH = 150, RIVER_BANK = 26, RIVER_BLOCK = 16;
export const SEA_WATER = { x0: -OLD_HALF + BEACH, x1: OLD_HALF - BEACH, z0: OLD_HALF + BEACH };
const mod = (a, n) => ((a % n) + n) % n;
export const lineExists = (t, idx) => !((t === 'X' && Math.abs(idx) === 1) || (t === 'H' && Math.abs(idx) === 4));   // x/z = +-1680 belongs to the tram corridors
// ------------------------------------------------------------------ tram lines: 2 north-south + 2 east-west corridors, each a PAIR of tracks (one per direction).
// They sit on old-city avenues (x or z = +-1680, the avenues nearest to exact thirds of the old city; avenue lines are multiples of 210) so they run straight through the original city and on across the whole expansion.
export const TRAM = { HALF: 10, TRACK: 5.5, BALLAST: 11.5, CLEAR: 30, SPEED: 60, DWELL: 9, STRIP: 16, LINES: [] };   // STRIP: half-width of the tram strip in the middle of an old-city tram avenue (the two lane pairs lie outside it)
export const tramStripAt = g => Math.abs(Math.abs(g) - 1680) < 1 ? TRAM.STRIP : 0;   // an old-city avenue whose centre line is at g
{
  const E = 5330;   // north-south lines end at the beach terminus
  TRAM.LINES = [
    { id: 'T0', n: 0, ax: 'z', c: -1680, a0: -WORLD_HALF + 60, a1: E, name: 'Tram Line 1 (North-South West)', col: 0x2e9e5b },
    { id: 'T1', n: 1, ax: 'z', c: 1680, a0: -WORLD_HALF + 60, a1: E, name: 'Tram Line 2 (North-South East)', col: 0xd9483b },
    { id: 'T2', n: 2, ax: 'x', c: -1680, a0: -WORLD_HALF + 60, a1: WORLD_HALF - 60, name: 'Tram Line 3 (East-West North)', col: 0x2f6fd0 },
    { id: 'T3', n: 3, ax: 'x', c: 1680, a0: -WORLD_HALF + 60, a1: WORLD_HALF - 60, name: 'Tram Line 4 (East-West South)', col: 0xe0a21b },
  ];
  for (const L of TRAM.LINES) { L.len = L.a1 - L.a0; L.dx = L.ax === 'x' ? 1 : 0; L.dz = L.ax === 'z' ? 1 : 0; L.nst = Math.round(L.len / 1500); L.gap = L.len / L.nst; }
}
export const tramPoint = (L, u) => L.ax === 'z' ? [L.c, u] : [u, L.c];
export function tramDist(x, z) {   // distance to the nearest tram corridor centre line (1e9 if none)
  let d = 1e9;
  for (const L of TRAM.LINES) { const u = L.ax === 'z' ? z : x, c = L.ax === 'z' ? x : z; if (u > L.a0 - 30 && u < L.a1 + 30) d = Math.min(d, Math.abs(c - L.c)); }
  return d;
}
export function tramHitsRect(x0, x1, z0, z1, m) {
  for (const L of TRAM.LINES) {
    const lo = L.ax === 'z' ? x0 : z0, hi = L.ax === 'z' ? x1 : z1, ulo = L.ax === 'z' ? z0 : x0, uhi = L.ax === 'z' ? z1 : x1;
    if (hi > L.c - m && lo < L.c + m && uhi > L.a0 - 30 && ulo < L.a1 + 30) return true;
  }
  return false;
}
export function tramPointAt(L, s) { const u = L.a0 + s; return tramPoint(L, u); }


// ------------------------------------------------------------------ hashing / noise
export function hash(a, b = 0, c = 0, d = 0) {
  let h = Math.imul(a | 0, 0x27d4eb2d) ^ Math.imul(b | 0, 0x165667b1) ^ Math.imul(c | 0, 0x85ebca6b) ^ Math.imul(d | 0, 0xc2b2ae35);
  h ^= h >>> 15; h = Math.imul(h, 0x2c1b3c6d); h ^= h >>> 12; h = Math.imul(h, 0x297a2d39); h ^= h >>> 15;
  return (h >>> 0) / 4294967296;
}
export function rng(seed) {
  let s = (seed >>> 0) || 1;
  return () => { s = (s + 0x6D2B79F5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
export const hashRng = seed => rng(seed);
export function vnoise(x, z, seed = 0) {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi, u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi, seed), b = hash(xi + 1, zi, seed), c = hash(xi, zi + 1, seed), d = hash(xi + 1, zi + 1, seed);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}

// ------------------------------------------------------------------ land / sea
export const onMap = (x, z) => Math.abs(x) <= WORLD_HALF && Math.abs(z) <= WORLD_HALF;
export const inOld = (x, z) => Math.abs(x) <= OLD_HALF && Math.abs(z) <= OLD_HALF;
export const inSeaBlock = (x, z) => Math.abs(x) < OLD_HALF && z > OLD_HALF;
export const inSeaWater = (x, z) => x > SEA_WATER.x0 && x < SEA_WATER.x1 && z > SEA_WATER.z0;
export const isLand = (x, z) => onMap(x, z) && !inOld(x, z) && !inSeaBlock(x, z);
export function seaDepth(x, z) { return inSeaWater(x, z) ? Math.min(x - SEA_WATER.x0, SEA_WATER.x1 - x, z - SEA_WATER.z0) : 0; }

// ------------------------------------------------------------------ road lines
// H lines run east-west at z = k * 420; V lines meet them at 70/110 degrees; X lines are the north-south highways at x = m * 1680.
// Every 4th H line (z = h * 1680) and every X line is a HIGHWAY (4 / 6 / 10 lanes) and lines up with an old-city avenue, so they join the old city.
const lineCache = new Map();
export const hwLanes = n => mod(n, 3) === 0 ? 10 : mod(n, 2) === 0 ? 6 : 4;
export function lineInfo(t, idx) {
  const key = t + idx; let L = lineCache.get(key); if (L) return L;
  let hwy = false, lanes;
  if (t === 'X') { hwy = true; lanes = hwLanes(idx); }
  else if (t === 'H' && mod(idx, 4) === 0) { hwy = true; lanes = hwLanes(idx / 4); }
  else lanes = hash(t === 'H' ? 11 : 13, idx, 5) < 0.30 ? 2 : 4;   // 30% of the new development roads are 2-lane
  const med = hwy ? 8 : 0, hw = lanes * LANE_W / 2 + med / 2;
  L = { id: key, t, idx, lanes, hwy, med, hw, walk: hwy ? HW_WALK : WALK, speed: hwy ? (lanes >= 10 ? 100 : lanes >= 6 ? 80 : 70) : (lanes >= 4 ? 50 : 30) };
  lineCache.set(key, L); return L;
}
export const nodeXZ = (i, k) => [i * SX + k * SHIFT, k * DZ];
export function linePoint(t, idx, u) { return t === 'H' ? [u, idx * DZ] : t === 'V' ? [idx * SX + u * COT, u] : [idx * HW_STEP, u]; }
export const lineDir = t => t === 'H' ? [1, 0] : t === 'V' ? [COT / VNORM, 1 / VNORM] : [0, 1];
export const lineStation = (t, du) => t === 'V' ? du * VNORM : du;
export function lineParamOf(t, idx, x, z) { return t === 'H' ? x : z; }

// ------------------------------------------------------------------ names
let NAMES = null, HWN = HIGHWAY_NAMES;
export function initNames(used) { NAMES = buildNamePool(used); }
export function roadName(lineId, part = 0) {
  if (!NAMES) initNames([]);
  const t = lineId[0], idx = +lineId.slice(1);
  if (t === 'X') return HWN[mod(idx + 9, HWN.length)];   // entries 0..18; the east-west highways use 24..42, so no two highways share a name
  if (t === 'H' && mod(idx, 4) === 0) return HWN[mod(idx / 4 + 10 + 23, HWN.length)];
  if (t === 'H') return NAMES[mod((idx + 40) * 9 + part, 1100)];
  return NAMES[1100 + mod((idx + 80) * 7 + part, 1400)];   // step 7 (7 parts per line): every (line, part) has its own name
}
export function namePart(t, idx, u) {   // a long road changes name after a few km, like the old city
  if (t === 'H') return Math.floor((u + WORLD_HALF) / 4200);
  if (t === 'V') return Math.floor((u + WORLD_HALF) / 5200);
  return 0;
}

// ------------------------------------------------------------------ rivers
export const RIVERS = [];
const riverBuckets = new Map();
const bk = (a, b) => a + ',' + b;
function genRivers(seed) {
  RIVERS.length = 0; riverBuckets.clear();
  const R = rng(seed), blocks = [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]], starts = [];
  for (let n = 0; n < 20; n++) {
    const [bx, bz] = blocks[n % 7], south = bz === 1;
    let sx = 0, sz = 0, tries = 0;
    do { sx = bx * BLOCK + (R() - 0.5) * 7600; sz = bz * BLOCK + (R() - 0.5) * 7600; tries++; }
    while (tries < 80 && (!isLand(sx, sz) || Math.max(Math.abs(sx), Math.abs(sz)) < 6300 || starts.some(p => Math.hypot(p[0] - sx, p[1] - sz) < 2200)));
    starts.push([sx, sz]);
    let th = south ? Math.atan2(9800 - sz, -sx) + (R() - 0.5) * 0.5 : R() * Math.PI * 2;
    const steps = 22 + Math.floor(R() * 14), w1 = 30 + R() * 26, pts = [], ph = R() * 6.28, amp = 0.16 + R() * 0.2;
    let x = sx, z = sz, sea = false;
    for (let s = 0; s <= steps; s++) {
      const f = s / steps, w = 18 + (w1 - 18) * Math.pow(f, 0.7);
      pts.push({ x, z, w });
      th += amp * Math.sin(s * 0.33 + ph) * 0.9 + (R() - 0.5) * 0.25;
      x += Math.cos(th) * 92; z += Math.sin(th) * 92;
      if (!isLand(x, z) || (Math.abs(x) < OLD_HALF + 380 && Math.abs(z) < OLD_HALF + 380 && !south)) { sea = inSeaBlock(x, z); break; }
    }
    if (pts.length < 8) { n--; continue; }
    const last = pts[pts.length - 1];
    if (sea) last.w = Math.max(last.w, 56);   // estuary into the Atlantic
    else { const L2 = { x: last.x + Math.cos(th) * 70, z: last.z + Math.sin(th) * 70, w: last.w * 2.1 }; pts.push(L2, { x: L2.x + Math.cos(th) * 60, z: L2.z + Math.sin(th) * 60, w: last.w * 1.5 }); }   // ends in a pond
    RIVERS.push({ id: n, pts, sea });
  }
  // Majidun Creek is bent away from the Lagos-Ibadan Expressway bus shelter at z = -1575, so the shelter stands on solid ground
  for (const r of RIVERS) for (const p of r.pts) if (Math.hypot(p.x + 10000, p.z + 1551) < 5) { p.x = -9895; p.z = -1535; }
  RIVERS.forEach((r, ri) => {
    r.segs = [];
    for (let s = 0; s < r.pts.length - 1; s++) {
      const a = r.pts[s], b = r.pts[s + 1], pad = Math.max(a.w, b.w) + RIVER_BANK + 70;
      const seg = { ri, s, ax: a.x, az: a.z, bx: b.x, bz: b.z, wa: a.w, wb: b.w };
      r.segs.push(seg);
      for (let cx = Math.floor((Math.min(a.x, b.x) - pad) / CS); cx <= Math.floor((Math.max(a.x, b.x) + pad) / CS); cx++)
        for (let cz = Math.floor((Math.min(a.z, b.z) - pad) / CS); cz <= Math.floor((Math.max(a.z, b.z) + pad) / CS); cz++) {
          const k = bk(cx, cz); let l = riverBuckets.get(k); if (!l) riverBuckets.set(k, l = []); l.push(seg);
        }
    }
  });
}
// signed distance to the nearest water EDGE (negative = in the water) and the river it belongs to
export function riverQuery(x, z) {
  const l = riverBuckets.get(bk(Math.floor(x / CS), Math.floor(z / CS)));
  if (!l) return null;
  let best = 1e9, bs = null, bt = 0;
  for (const g of l) {
    const dx = g.bx - g.ax, dz = g.bz - g.az, L2 = dx * dx + dz * dz, t = Math.max(0, Math.min(1, ((x - g.ax) * dx + (z - g.az) * dz) / L2));
    const d = Math.hypot(x - g.ax - dx * t, z - g.az - dz * t) - (g.wa + (g.wb - g.wa) * t);
    if (d < best) { best = d; bs = g; bt = t; }
  }
  return bs && { sd: best, ri: bs.ri, w: bs.wa + (bs.wb - bs.wa) * bt, seg: bs };
}
export const riverBucket = (cx, cz) => riverBuckets.get(bk(cx, cz)) || null;
export const waterNear = (x, z) => { const q = riverQuery(x, z); return q ? q.sd : 1e9; };

// ------------------------------------------------------------------ edges
const edgeCache = new Map();
const cut = new Set();
export const isPresent = e => e.base && !cut.has(e.key);
function interval(ax, az, bx, bz, x0, x1, z0, z1) {   // Liang-Barsky: parameter range of the segment inside the box (or null)
  let t0 = 0, t1 = 1; const dx = bx - ax, dz = bz - az;
  for (const [p, q] of [[-dx, ax - x0], [dx, x1 - ax], [-dz, az - z0], [dz, z1 - az]]) {
    if (p === 0) { if (q < 0) return null; } else { const r = q / p; if (p < 0) { if (r > t1) return null; if (r > t0) t0 = r; } else { if (r < t0) return null; if (r < t1) t1 = r; } }
  }
  return t0 < t1 ? [t0, t1] : null;
}
// The expansion drops ~10% of its lateral road sections at random. A drop that touches a tram corridor leaves the road dead-ending at the tram line while its other part carries on
// beyond it, so such a gap is filled in (only when the road really carries on at both sides, so no new dead end is created).
const randomBase = (t, i, k) => hash(t === 'H' ? 21 : 23, i, k) < 0.9;
function tramGap(t, i, k) {
  if (t === 'X' || randomBase(t, i, k) || !lineExists(t, t === 'H' ? k : i)) return false;
  const at = n => t === 'H' ? [i + n, k] : [i, k + n];
  const touches = n => {
    const [ii, kk] = at(n), a = t === 'H' ? nodeXZ(ii, kk) : nodeXZ(ii, kk), b = t === 'H' ? nodeXZ(ii + 1, kk) : nodeXZ(ii, kk + 1), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
    for (let s = 0; s <= len; s += 15) { const f = s / len; if (tramDist(a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f) < TRAM.CLEAR + 60) return true; }
    return false;
  };
  // the run of consecutive dropped sections around this one (at most 3), bounded by kept sections on both sides
  let lo = -1, hi = 1;
  while (lo >= -4 && !randomBase(t, ...at(lo))) lo--;
  while (hi <= 4 && !randomBase(t, ...at(hi))) hi++;
  if (lo < -4 || hi > 4 || hi - lo - 1 > 3) return false;
  for (let n = lo + 1; n < hi; n++) if (touches(n)) return true;   // the run touches a tram corridor: the road is cut off there although it carries on beyond it
  return false;
}
export function makeEdge(t, i, k) {
  const key = t + i + ':' + k;
  let e = edgeCache.get(key); if (e) return e;
  let a, b, lineIdx;
  if (t === 'H') { a = nodeXZ(i, k); b = nodeXZ(i + 1, k); lineIdx = k; }
  else if (t === 'V') { a = nodeXZ(i, k); b = nodeXZ(i, k + 1); lineIdx = i; }
  else { a = [i * HW_STEP, k * DZ]; b = [i * HW_STEP, (k + 1) * DZ]; lineIdx = i; }
  const info = lineInfo(t, lineIdx), dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz), exists = lineExists(t, lineIdx);
  e = { key, t, i, k, ax: a[0], az: a[1], bx: b[0], bz: b[1], len, dx: dx / len, dz: dz / len, info, line: info.id, lineT: t, lineIdx,
        base: info.hwy || hash(t === 'H' ? 21 : 23, i, k) < 0.9 || tramGap(t, i, k), pieces: [] };
  // clip: stay on the map, stay out of the old city (highways stop at the old avenue ends = gateways) and out of the sea block
  const og = RING;   // every road ends exactly on the perimeter collector (a proper junction), never in a stub or taper short of it
  let pcs = [], inMap = !exists ? null : interval(a[0], a[1], b[0], b[1], -WORLD_HALF, WORLD_HALF, -WORLD_HALF, WORLD_HALF);
  if (inMap) {
    pcs = [inMap.slice()];
    for (const R of [[-og, og, -og, og, 'old'], [-OLD_HALF, OLD_HALF, OLD_HALF, 1e9, 'sea']]) {
      const next = [];
      for (const [p0, p1, g2, g3] of pcs) {   // g2 / g3: how the piece's start / end were cut by an earlier box (kept, so a ring end is never lost)
        const iv = interval(a[0] + dx * p0, a[1] + dz * p0, a[0] + dx * p1, a[1] + dz * p1, R[0], R[1], R[2], R[3]);
        if (!iv) { next.push([p0, p1, g2, g3]); continue; }
        const s0 = p0 + (p1 - p0) * iv[0], s1 = p0 + (p1 - p0) * iv[1];
        if (s0 - p0 > 1e-6) next.push([p0, s0, g2, R[4] === 'old' ? 'ring' : 'cap']);
        if (p1 - s1 > 1e-6) next.push([s1, p1, R[4] === 'old' ? 'ring' : 'cap', g3]);
      }
      pcs = next;
    }
  }
  for (const p of pcs) {
    if ((p[1] - p[0]) * len < 24) continue;
    const mapA = p[0] > 1e-6 && Math.abs(a[0] + dx * p[0]) > WORLD_HALF - 1 + 0 || p[0] > 1e-6 && Math.abs(a[1] + dz * p[0]) > WORLD_HALF - 1;
    const mapB = p[1] < 1 - 1e-6 && (Math.abs(a[0] + dx * p[1]) > WORLD_HALF - 1 || Math.abs(a[1] + dz * p[1]) > WORLD_HALF - 1);
    const sA = p[2] || (p[0] > 1e-6 ? 'cap' : null), sB = p[3] || (p[1] < 1 - 1e-6 ? 'cap' : null);
    e.pieces.push({ t0: p[0], t1: p[1], endA: sA === 'A' ? 'gate' : sA, endB: sB === 'B' ? 'gate' : sB, mapA, mapB });
  }
  edgeCache.set(key, e);
  if (edgeCache.size > 60000) { const keep = [...edgeCache.entries()].slice(-20000); edgeCache.clear(); for (const [k2, v] of keep) edgeCache.set(k2, v); }
  return e;
}
export function edgesInBox(x0, z0, x1, z1) {
  const out = [], seen = new Set(), push = e => { if (!seen.has(e.key)) { seen.add(e.key); out.push(e); } };
  const kLo = Math.floor(z0 / DZ) - 1, kHi = Math.ceil(z1 / DZ) + 1;
  for (let k = kLo; k <= kHi; k++) {
    const zk = k * DZ, ofs = k * SHIFT;
    if (zk >= z0 - 2 && zk <= z1 + 2) for (let i = Math.floor((x0 - ofs) / SX) - 1, e1 = Math.ceil((x1 - ofs) / SX); i <= e1; i++) { const x = i * SX + ofs; if (x + SX >= x0 && x <= x1) push(makeEdge('H', i, k)); }
    const z2 = zk + DZ; if (z2 < z0 || zk > z1) continue;
    for (let i = Math.floor((x0 - (k + 1) * SHIFT) / SX) - 1, e1 = Math.ceil((x1 - ofs) / SX) + 1; i <= e1; i++) {
      const xa = i * SX + ofs, xb = i * SX + ofs + SHIFT; if (Math.max(xa, xb) >= x0 && Math.min(xa, xb) <= x1) push(makeEdge('V', i, k));
    }
    for (let m = Math.floor(x0 / HW_STEP); m <= Math.ceil(x1 / HW_STEP); m++) { const x = m * HW_STEP; if (x >= x0 - 2 && x <= x1 + 2) push(makeEdge('X', m, k)); }
  }
  return out;
}
export function segInt(ax, az, bx, bz, cx, cz, dx, dz) {   // segment AB x CD -> [t, u] or null
  const r1 = bx - ax, r2 = bz - az, s1 = dx - cx, s2 = dz - cz, den = r1 * s2 - r2 * s1;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((cx - ax) * s2 - (cz - az) * s1) / den, u = ((cx - ax) * r2 - (cz - az) * r1) / den;
  return [t, u];
}

// ------------------------------------------------------------------ bridges (over rivers) and flyovers (road over road)
export const SPANS = [];
const spanBuckets = new Map(), spansByLine = new Map();
export const FLY = { H: 17, RL: 180, FLAT: 80, UNDER: 130 }, BRG = { H: 7.5, RL: 90 };
export function spanProfile(sp, s) {
  if (s <= 0 || sp.len - s <= 0) return 0;
  const g0 = sp.g0 || 0, g1 = sp.g1 || 0;   // g0 / g1: stretch at each end that stays level with the road (through a junction) before the ramp starts
  if (s <= g0 || sp.len - s <= g1) return 0;
  const x = Math.min(1, (s - g0) / (sp.rl0 || sp.rl), (sp.len - g1 - s) / (sp.rl1 || sp.rl)); return sp.h * x * x * (3 - 2 * x);   // rl0 / rl1: optional shorter ramp at the start / end
}
function addSpan(sp) {
  sp.id = SPANS.length; SPANS.push(sp);
  let l = spansByLine.get(sp.line); if (!l) spansByLine.set(sp.line, l = []); l.push(sp);
  const ex = Math.abs(sp.dx) * sp.len / 2 + Math.abs(sp.dz) * sp.hwid, ez = Math.abs(sp.dz) * sp.len / 2 + Math.abs(sp.dx) * sp.hwid;
  for (let cx = Math.floor((sp.cx - ex) / CS); cx <= Math.floor((sp.cx + ex) / CS); cx++) for (let cz = Math.floor((sp.cz - ez) / CS); cz <= Math.floor((sp.cz + ez) / CS); cz++) {
    const k = bk(cx, cz); let l2 = spanBuckets.get(k); if (!l2) spanBuckets.set(k, l2 = []); l2.push(sp);
  }
}
export const spansNearChunk = (cx, cz) => spanBuckets.get(bk(cx, cz)) || [];
export const spansOnLine = line => spansByLine.get(line) || [];
// ------------------------------------------------------------------ junction clearance
// A ramp must never run through a junction: the sloping deck, its solid embankment and its parapets would block the lanes of the crossing road.
// BRG_LOW = lowest deck that still counts as "on a bridge" (>2.2, so a car on it is not blocked by the river below); RAMP_MIN = shortest ramp that is still easy to drive up
// (rise 3.6 over 48 -> peak slope 0.11, a car's front probe 8 units ahead sees only ~0.9 of rise).
export const BRG_LOW = 3.6, RAMP_MIN = 48, RAMP_HWY = 36, JGAP = 2, SOLID_MAX = 11.2, FLY_RAMP_MIN = 60, FLY_LOW = 8, FLY_TARGET = 160;
let FLYS = [];   // flyover spans already decided (highways carried over a point are not 'in the way' of the road beneath)
// every present road whose centre line meets the span's axis (extended by ext at both ends); c = station of the crossing along the span, A = half length of its junction apron measured along the span
export function deckJunctions(sp, ext = 520) {
  const out = [], seen = new Set(), reach = sp.len / 2 + sp.hwid + ext + 200;
  for (const e of edgesInBox(sp.cx - reach, sp.cz - reach, sp.cx + reach, sp.cz + reach)) {
    if (e.line === sp.line || !e.pieces.length || !isPresent(e) || seen.has(e.key)) continue;
    const r = segInt(sp.px - sp.dx * ext, sp.pz - sp.dz * ext, sp.px + sp.dx * (sp.len + ext), sp.pz + sp.dz * (sp.len + ext), e.ax, e.az, e.bx, e.bz);
    const tol = 100 / e.len;   // a road that stops just short of the span's axis (its end node lies inside the deck footprint) still runs into the ramp
    if (!r || r[0] < 0 || r[0] > 1 || r[1] < -tol || r[1] > 1 + tol) continue;
    if (!e.pieces.some(p => r[1] >= p.t0 - tol && r[1] <= p.t1 + tol)) continue;   // the road is really there at the crossing
    seen.add(e.key);
    if (e.t === 'X') { const qx = sp.px + sp.dx * (-ext + r[0] * (sp.len + 2 * ext)), qz = sp.pz + sp.dz * (-ext + r[0] * (sp.len + 2 * ext)); if (FLYS.some(f => f.line === e.line && ((o) => o.s > 0 && o.s < f.len)(spanLocal(f, qx, qz)))) continue; }   // that highway rides over this road on a flyover
    const c = -ext + r[0] * (sp.len + 2 * ext), sinA = Math.max(0.3, Math.abs(sp.dx * e.dz - sp.dz * e.dx));
    out.push({ e, c, A: (e.info.hw + e.info.walk + 16) / sinA, sinA, cosA: Math.abs(sp.dx * e.dx + sp.dz * e.dz), rh: e.info.hw + e.info.walk + 16 });
  }
  return out.sort((a, b) => a.c - b.c);
}
// is any part of this junction's apron under a sloping, solid part of the deck (above the road, below the free-standing part)?
export const apronBlocked = (sp, j) => {
  for (let s = Math.max(0, j.c - j.A); s <= Math.min(sp.len, j.c + j.A); s += 4) { const y = spanProfile(sp, s); if (y > 0.4 && y <= (sp.solid || SOLID_MAX)) return true; }
  return false;
};
// two bridges whose decks / ramps overlap would wall each other in: sample a's footprint against b's
function footprintsMeet(a, b) {
  for (let s = -10; s <= a.len + 10; s += 12) for (const off of [-a.hwid, 0, a.hwid]) {
    const x = a.px + a.dx * s - a.dz * off, z = a.pz + a.dz * s + a.dx * off, q = spanLocal(b, x, z);
    if (q.s > -10 && q.s < b.len + 10 && Math.abs(q.o) < b.hwid + 4) return true;
  }
  return false;
}
// a river bridge whose ramp would run through a junction: the bridge keeps its size, but its deck is lowered and stays level with the road through the junction;
// the (shorter, low) ramp only starts once the junction is behind it. No road is ever closed for this.
function trimBridge(sp) {
  if (sp.kind !== 'bridge' || sp.tram) return sp;
  const full = BRG.RL;   // deck reaches full height at the river bank = station `full` from the start (and `len - full` from the end)
  let g0 = 0, g1 = 0;
  for (const j of deckJunctions(sp)) {
    const A = Math.max(j.A, j.rh / j.sinA + sp.hwid * j.cosA / j.sinA);   // junction apron, or (shallow road) how far its body runs inside the deck's footprint
    if (j.c + A < 0 || j.c - A > sp.len || (j.c > full && j.c < sp.len - full)) continue;
    if (j.c <= full) g0 = Math.max(g0, Math.min(j.c + A + JGAP, full - (j.e.info.hwy ? RAMP_HWY : RAMP_MIN)));
    else g1 = Math.max(g1, Math.min(sp.len - (j.c - A - JGAP), full - (j.e.info.hwy ? RAMP_HWY : RAMP_MIN)));
  }
  if (g0 <= 0 && g1 <= 0) return sp;
  STATS.trimmed = (STATS.trimmed || 0) + 1;
  return Object.assign(sp, { h: BRG_LOW, g0: Math.max(0, g0), g1: Math.max(0, g1), rl0: full - Math.max(0, g0), rl1: full - Math.max(0, g1) });
}
// A flyover whose ramp would run through a junction is LOWERED instead of closing roads: the deck stays level with the road through the junction, the ramp starts after it
// (shorter, so the whole deck is lower to keep the slope drivable) and roads beneath the top still pass under. A road that crosses at a shallow angle runs alongside the ramp for
// a long way (rh / sin + hwid / tan along the span): if even a lowered ramp cannot clear it the flyover is not built there (strict) - a road is never closed for a flyover.
function lowerFlyover(sp, strict) {
  if (sp.kind !== 'flyover') return sp;
  const full = FLY.RL, ysolid = sp.solid || SOLID_MAX;
  let g0 = 0, g1 = 0, bad = false;
  for (const j of deckJunctions(sp)) {
    const ext = j.rh / j.sinA + sp.hwid * j.cosA / j.sinA;   // how far along the span the road body is inside the deck's footprint
    let hits = false;
    for (let s = Math.max(0, j.c - ext); s <= Math.min(sp.len, j.c + ext); s += 4) { const y = spanProfile(sp, s); if (y > 0.4 && y <= ysolid) { hits = true; break; } }
    if (!hits) continue;
    if (j.c < sp.len / 2) g0 = Math.max(g0, j.c + ext + JGAP); else g1 = Math.max(g1, sp.len - (j.c - ext - JGAP));
  }
  if (g0 <= 0 && g1 <= 0) return sp;
  const cap = full - FLY_RAMP_MIN;
  if (g0 > cap || g1 > cap) { if (strict) return null; g0 = Math.min(g0, cap); g1 = Math.min(g1, cap); }
  const rl0 = full - Math.max(0, g0), rl1 = full - Math.max(0, g1), h = Math.min(FLY.H, Math.max(FLY_LOW, 0.1 * Math.min(rl0, rl1)));
  STATS.lowFly = (STATS.lowFly || 0) + 1;
  return Object.assign(sp, { g0: Math.max(0, g0), g1: Math.max(0, g1), rl0, rl1, h, solid: h < FLY.H ? Math.min(SOLID_MAX, 0.62 * h) : undefined });
}
function makeSpan(kind, t, idx, u0, u1, extra) {   // u0..u1 = parameter range along the line
  const info = lineInfo(t, idx), [px, pz] = linePoint(t, idx, u0), [dx, dz] = lineDir(t), len = lineStation(t, u1 - u0);
  const sp = { kind, line: info.id, t, idx, u0, u1, px, pz, dx, dz, len, cx: px + dx * len / 2, cz: pz + dz * len / 2,
               hwid: info.hw + info.walk + 2, info, h: kind === 'flyover' ? FLY.H : BRG.H, rl: kind === 'flyover' ? FLY.RL : BRG.RL, ...extra };
  return sp;
}
export function spanLocal(sp, x, z) { const rx = x - sp.px, rz = z - sp.pz; return { s: rx * sp.dx + rz * sp.dz, o: -rx * sp.dz + rz * sp.dx }; }
export function decksAt(x, z) {   // deck heights over (x,z): [{y, sp, s, o}]
  const l = spanBuckets.get(bk(Math.floor(x / CS), Math.floor(z / CS))); if (!l) return null;
  let out = null;
  // a stretch still level with the road is not a deck (two overlapping spans must not hide each other's ramp)
  for (const sp of l) {
    const q = spanLocal(sp, x, z); if (q.s < 0 || q.s > sp.len || Math.abs(q.o) > sp.hwid) continue;
    const y = spanProfile(sp, q.s); if (y < 0.02) continue;
    (out || (out = [])).push({ y, sp, s: q.s, o: q.o });
  }
  return out;
}
export const elevOnLine = (line, x, z) => {
  const l = spansByLine.get(line); if (!l) return 0;
  for (const sp of l) { const q = spanLocal(sp, x, z); if (q.s >= 0 && q.s <= sp.len) return spanProfile(sp, q.s); }
  return 0;
};
export const underFlyover = (m, z) => { const l = spansByLine.get('X' + m); if (!l) return false; for (const sp of l) if (sp.kind === 'flyover') { const s = z - sp.pz; if (Math.abs(s - sp.len / 2) <= FLY.UNDER) return true; } return false; };


// the present, built east-west edge of line H<idx> that covers x (null if there is none: cut, off the map, in the old city ...)
function D_edgeAt(hIdx, x) {
  const z = hIdx * DZ;
  for (const e of edgesInBox(x - 2, z - 2, x + 2, z + 2)) {
    if (e.t !== 'H' || e.lineIdx !== hIdx || !e.pieces.length || !isPresent(e)) continue;
    if (x >= Math.min(e.ax, e.bx) && x <= Math.max(e.ax, e.bx)) return e;
  }
  return null;
}

let ready = false;
export const STATS = { bridges: 0, flyovers: 0, hwBridges: 0, cutEdges: 0 };
export function initExpansion(usedNames, seed = 4242) {
  if (ready) return; ready = true;
  initNames(usedNames || []);
  genRivers(seed);
  // 1. every edge touching a river corridor
  const near = new Map();   // edgeKey -> {e, samples:[{t, sd}]}
  for (const r of RIVERS) for (const g of r.segs) {
    const pad = Math.max(g.wa, g.wb) + RIVER_BANK + 40;
    for (const e of edgesInBox(Math.min(g.ax, g.bx) - pad, Math.min(g.az, g.bz) - pad, Math.max(g.ax, g.bx) + pad, Math.max(g.az, g.bz) + pad)) {
      if (!e.pieces.length || near.has(e.key)) continue;
      let hit = false;
      for (let s = 0; s <= e.len; s += 8) { const q = riverQuery(e.ax + e.dx * s, e.az + e.dz * s); if (q && q.sd < RIVER_BANK) { hit = true; break; } }
      if (hit) near.set(e.key, e);
    }
  }
  // 2. group river-touching edges by road line. Highways MUST bridge; ordinary roads bridge only at chosen places.
  const lines = new Map();
  for (const e of near.values()) { let l = lines.get(e.line); if (!l) lines.set(e.line, l = { e0: e, edges: [] }); l.edges.push(e); }
  const crossingsOn = (t, idx, uLo, uHi) => {   // river corridor intervals along a whole line
    const out = []; let cur = null;
    for (let u = uLo; u <= uHi; u += 8) {
      const [x, z] = linePoint(t, idx, u), q = riverQuery(x, z);
      if (q && q.sd < RIVER_BANK) { if (!cur) cur = { a: u, b: u, w: q.w }; cur.b = u; cur.w = Math.max(cur.w, q.w); } else if (cur) { out.push(cur); cur = null; }
    }
    if (cur) out.push(cur); return out;
  };
  const rangeOfEdges = (t, edges) => { let lo = 1e9, hi = -1e9; for (const e of edges) for (const [x, z] of [[e.ax, e.az], [e.bx, e.bz]]) { const u = t === 'H' ? x : z; lo = Math.min(lo, u); hi = Math.max(hi, u); } return [lo - 60, hi + 60]; };
  const cand = [], mand = [];
  for (const [line, g] of lines) {
    const t = g.e0.lineT, idx = g.e0.lineIdx, [lo, hi] = rangeOfEdges(t, g.edges);
    for (const iv of crossingsOn(t, idx, lo, hi)) {
      const sp = makeSpan('bridge', t, idx, iv.a - BRG.RL / (t === 'V' ? VNORM : 1) , iv.b + BRG.RL / (t === 'V' ? VNORM : 1), { river: true, wMax: iv.w });
      if (g.e0.info.hwy) mand.push(sp);
      else if (iv.b - iv.a < 260) cand.push(sp);
    }
  }
  const spans = [];
  const overlaps = sp => spans.some(o => o.line === sp.line && Math.min(o.u1, sp.u1) > Math.max(o.u0, sp.u0) - 40);
  for (const sp of mand) if (!overlaps(sp)) spans.push(sp);
  STATS.hwBridges = spans.length;
  const ordered = cand.map(sp => [hash(sp.idx, Math.round(sp.u0), 77), sp]).sort((a, b) => a[0] - b[0]);
  for (const [, sp] of ordered) {
    if (spans.length >= 60) break;
    if (overlaps(sp)) continue;
    // an ordinary road may only bridge when the whole span lies on real, present, unclipped road and does not cross a highway
    let ok = true;
    const n = Math.ceil((sp.u1 - sp.u0) / 20);
    for (let s = 0; s <= n && ok; s++) {
      const u = sp.u0 + (sp.u1 - sp.u0) * s / n, [x, z] = linePoint(sp.t, sp.idx, u);
      if (!isLand(x, z) || Math.abs(x) > WORLD_HALF - 200 || Math.abs(z) > WORLD_HALF - 200) { ok = false; break; }
      const m = Math.round(x / HW_STEP); if (Math.abs(x - m * HW_STEP) < 130) ok = false;
      const k = Math.round(z / DZ); if (sp.t === 'V' && mod(k, 4) === 0 && Math.abs(z - k * DZ) < 140) ok = false;
      const kk = Math.floor(z / DZ), ii = sp.t === 'H' ? Math.floor((x - kk * SHIFT) / SX) : sp.idx;
      const e = sp.t === 'H' ? makeEdge('H', ii, sp.idx) : makeEdge('V', sp.idx, kk);
      if (!isPresent(e) || !e.pieces.length) ok = false;
    }
    if (ok) spans.push(sp);
  }
  // 2a. a north-south highway bridge that meets an east-west HIGHWAY (e.g. Obafemi Awolowo Expressway x Sagamu Interchange Highway):
  // rebuild it as one long, high flyover centred on the crossing, so the east-west highway runs underneath and carries on to its other side.
  for (let i = 0; i < spans.length; i++) {
    const sp = spans[i]; if (sp.t !== 'X' || sp.tram || sp.kind !== 'bridge') continue;
    for (let hh = Math.floor((sp.u0 - 200) / HW_STEP); hh <= Math.ceil((sp.u1 + 200) / HW_STEP); hh++) {
      const hIdx = hh * 4, zc = hIdx * DZ, xc = sp.idx * HW_STEP;
      if (!lineExists('H', hIdx) || zc < sp.u0 - 200 || zc > sp.u1 + 200) continue;
      // the east-west highway must really be there on both sides of the crossing
      const ex = D_edgeAt(hIdx, xc - 160), ey = D_edgeAt(hIdx, xc + 160); if (!ex || !ey) continue;
      const cross = D_edgeAt(hIdx, xc); if (!cross) continue;
      const half = Math.max(FLY.FLAT + FLY.RL, zc - sp.u0 + 60, sp.u1 - zc + 60), u0 = zc - half, u1 = zc + half;
      if (spans.some((o, j) => j !== i && o.line === sp.line && Math.min(o.u1, u1) > Math.max(o.u0, u0) - 40)) continue;
      let ok = true; for (let z = u0; z <= u1 && ok; z += 40) if (!isLand(xc, z) || Math.abs(z) > WORLD_HALF - 600) ok = false;
      if (!ok) continue;
      spans[i] = makeSpan('flyover', 'X', sp.idx, u0, u1, { crossKey: cross.key, river: true, wMax: sp.wMax });
      break;
    }
  }
  // 2b. every road that passes UNDER one of those new flyovers is lowered: a low deck (3.6 high instead of 7.5) on its normal long ramp,
  // so buses and cars can climb it easily and still drive under the flyover with plenty of headroom.
  for (const f of spans) {
    if (f.kind !== 'flyover' || !f.river) continue;
    const xc = f.px, halfW = f.hwid + 6;
    for (const g of spans) {
      if (g === f || g.kind !== 'bridge' || g.tram || g.line === f.line) continue;
      // where does road g meet the flyover's line, and how far along g (station) is the flyover's footprint?
      const along = g.dx * g.len;   // g runs from (px,pz) by (dx,dz)*len
      let sA, sB;
      if (Math.abs(g.dx) > 1e-6) { const sc = (xc - g.px) / g.dx, hw = halfW / Math.abs(g.dx); sA = sc - hw; sB = sc + hw; } else continue;
      const zAt = g.pz + g.dz * ((sA + sB) / 2); if (zAt < f.pz - 40 || zAt > f.pz + f.len + 40) continue;   // crossing must be inside the flyover's length
      if (sB < 0 || sA > g.len) continue;                                                                   // footprint does not touch this span at all
      g.h = Math.min(g.h, 3.6);   // keep the full-length ramp (90): a low deck on a long ramp is a gentle slope cars and buses climb easily
    }
  }
  // 2c. ramps must not run through junctions (e.g. a river bridge that starts a few metres past a crossroads): trim / shorten the bridge, or close the side road
  FLYS = spans.filter(x => x.kind === 'flyover');
  for (const x of FLYS) lowerFlyover(x, false);
  for (let i = 0; i < spans.length; i++) spans[i] = trimBridge(spans[i]);
  // Lagos-Ibadan Expressway river bridge north of Gani Fawehinmi Highway (this one only): equal 90-unit ramps, no level stretch
  for (const sp of spans) if (sp.line === 'X-6' && Math.abs(sp.pz + 582) < 2) Object.assign(sp, { g0: 0, g1: 0, rl0: 90, rl1: 90, h: BRG_LOW, fixed: true });
  // spans of the road lines that were chosen get registered; every other river-touching edge is closed at the river
  const bridged = new Set();
  for (const sp of spans) { addSpan(sp); for (let u = sp.u0; u <= sp.u1; u += 10) { const [x, z] = linePoint(sp.t, sp.idx, u); const kk = Math.floor(z / DZ); bridged.add(sp.t === 'H' ? 'H' + Math.floor((x - sp.idx * SHIFT) / SX) + ':' + sp.idx : sp.t === 'V' ? 'V' + sp.idx + ':' + kk : 'X' + sp.idx + ':' + kk); } }
  STATS.bridges = spans.length;
  for (const e of near.values()) if (!bridged.has(e.key) && e.t !== 'X' && !e.info.hwy) cut.add(e.key);
  // 2b. tram bridges: every time a tram corridor meets a river it rides a low bridge (60-unit ramps, deck 3.6 above the ground)
  STATS.tramBridges = 0;
  const tramSpans = [];
  for (const L of TRAM.LINES) {
    let cur = null; const ivs = [];
    for (let u = L.a0; u <= L.a1; u += 8) {
      const [x, z] = tramPoint(L, u), q = riverQuery(x, z);
      if (q && q.sd < RIVER_BANK + 10) { if (!cur) cur = { a: u, b: u }; cur.b = u; } else if (cur) { ivs.push(cur); cur = null; }
    }
    if (cur) ivs.push(cur);
    for (const iv of ivs) {
      const u0 = iv.a - 64, u1 = iv.b + 64, [px, pz] = tramPoint(L, u0), len = u1 - u0;
      const sp = { kind: 'bridge', tram: true, river: true, line: L.id, t: 'T', idx: L.n, u0, u1, px, pz, dx: L.dx, dz: L.dz, len, cx: px + L.dx * len / 2, cz: pz + L.dz * len / 2,
                   hwid: TRAM.HALF + 4, info: { id: L.id, t: 'T', idx: L.n, hw: TRAM.HALF, walk: 3, hwy: false }, h: 3.6, rl: 64 };
      // tram crossing on the Lagos-Ibadan Expressway (this one only): the track stays flat and wall-free across the whole road, the ramp starts past the kerb
      if (L.id === 'T2' && Math.abs(px + 10082) < 8) Object.assign(sp, { g0: -10000 - px, rl0: 30, h: 0.6, fixed: true });   // h 0.6 (not 3.6): an almost flat bridge the tram rolls straight over
      addSpan(sp); tramSpans.push(sp); STATS.tramBridges++;
    }
  }
  // 3. flyovers: a north-south highway rises over a crossing road; roads that would meet the ramps are closed
  const fly = [], flyCand = [];
  for (let m = -9; m <= 9; m++) {
    if (!lineExists('X', m)) continue;
    const x = m * HW_STEP;
    for (let k = -37; k <= 36; k++) {
      for (const e of edgesInBox(x - 400, k * DZ - 5, x + 400, (k + 1) * DZ + 5)) {
        if (e.t === 'X' || !e.pieces.length || !isPresent(e)) continue;
        const r = segInt(x, -1e5, x, 1e5, e.ax, e.az, e.bx, e.bz); if (!r || r[1] < 0.02 || r[1] > 0.98) continue;
        const z = -1e5 + r[0] * 2e5; if (Math.abs(z) > WORLD_HALF - 1400) continue;
        flyCand.push({ m, z, key: e.key });
      }
    }
  }
  const order = flyCand.map(c => [hash(c.m, Math.round(c.z), 91), c]).sort((a, b) => a[0] - b[0]).map(a => a[1]);
  const placed = [];
  for (const minD of [900, 650, 450, 340, 260]) {
    for (const c of order) {
      if (fly.length >= FLY_TARGET) break;
      if (placed.includes(c)) continue;
      const x = c.m * HW_STEP;
      if (placed.some(p => Math.hypot(p.m * HW_STEP - x, p.z - c.z) < minD)) continue;
      // a road that crosses at a shallow angle runs alongside the ramps for hundreds of units: such sites get a longer flat top so the deck stays high above it
      let sp = null;
      for (const flat of [FLY.FLAT, 200, 320, 460, 600]) {
        const half = flat + FLY.RL;
        let ok = !tramHitsRect(x - 140, x + 140, c.z - half - 60, c.z + half + 60, TRAM.CLEAR + 20);
        for (let s = -half - 60; s <= half + 60 && ok; s += 40) {
          const zz = c.z + s;
          if (!isLand(x, zz) || Math.abs(zz) > WORLD_HALF - 600 || (Math.abs(x) < OLD_HALF + 200 && Math.abs(zz) < OLD_HALF + 300) ) ok = false;
          const q = riverQuery(x, zz); if (q && q.sd < 160) ok = false;
          if (spans.some(sp => sp.line === 'X' + c.m && Math.abs(sp.pz + sp.len / 2 - zz) < sp.len / 2 + 60) || fly.some(f => f.line === 'X' + c.m && Math.abs(f.pz + f.len / 2 - zz) < f.len / 2 + 80)) ok = false;
        }
        if (!ok) break;   // a longer deck would run into water / the old city / a tram line as well
        sp = lowerFlyover(makeSpan('flyover', 'X', c.m, c.z - half, c.z + half, { crossKey: c.key }), true);   // crossing roads inside the ramps stay open: the flyover is lowered through their junctions
        if (sp) break;
      }
      if (!sp) continue;   // a road would stay walled in even by a lowered / longer flyover: build it somewhere else
      placed.push(c);
      fly.push(sp);
    }
    if (fly.length >= FLY_TARGET) break;
  }
  for (const sp of fly) addSpan(sp);
  STATS.flyovers = fly.length;
  // 4. roads that would meet a bridge ramp are closed too
  for (const sp of spans.concat(tramSpans)) {
    const ex = Math.abs(sp.dx) * sp.len / 2 + sp.hwid, ez = Math.abs(sp.dz) * sp.len / 2 + sp.hwid;
    for (const e of edgesInBox(sp.cx - ex, sp.cz - ez, sp.cx + ex, sp.cz + ez)) {
      if (e.line === sp.line || e.t === 'X' || !e.pieces.length) continue;
      const r = segInt(sp.px, sp.pz, sp.px + sp.dx * sp.len, sp.pz + sp.dz * sp.len, e.ax, e.az, e.bx, e.bz);
      if (r && sp.kind === 'flyover') continue;   // passes under the raised deck, or crosses the lowered ramp at road level: stays open
      if (r && r[0] > -0.02 && r[0] < 1.02 && r[1] > -0.02 && r[1] < 1.02) cut.add(e.key);
    }
  }
  // HEADROOM: raise the flyover decks only. No flyover or bridge is moved, lengthened or removed (bus routes use them).
  // Target 19 (16.2 under the deck, the bus is 13.8). A flyover with short ramps rises only as far as they stay drivable (peak slope about 0.16).
  for (const sp of SPANS) {
    if (sp.kind !== 'flyover') continue;
    const h = Math.max(sp.h, Math.min(19, 0.105 * Math.min(sp.rl0 || sp.rl, sp.rl1 || sp.rl)));
    if (sp.solid) sp.solid = Math.min(SOLID_MAX, 0.62 * h);
    sp.h = h;
  }
  STATS.cutEdges = cut.size;
}

// ------------------------------------------------------------------ road network of one chunk (segments, junctions with 70/110 degree fillets, dead ends)
const TAU = Math.PI * 2;
function solveCorner(a, b) {   // arms a (CCW side) and b (CW side): kerb-line corner P and station of P along each arm
  const rx = -(-a.dz * a.hw) - (-b.dz * b.hw), rz = -(a.dx * a.hw) - (b.dx * b.hw);   // -(n_a*hw_a) - (n_b*hw_b) with n = (-dz, dx)
  const det = -a.dx * b.dz + b.dx * a.dz; if (Math.abs(det) < 1e-6) return null;
  const s = (rx * -b.dz + b.dx * rz) / det, t = (a.dx * rz - a.dz * rx) / det;
  return { s, t };
}
export function network(cx, cz) {
  const x0 = cx * CS, z0 = cz * CS, x1 = x0 + CS, z1 = z0 + CS, M = 700;
  const edges = edgesInBox(x0 - M, z0 - M, x1 + M, z1 + M).filter(e => e.pieces.length && isPresent(e));
  const xs = edges.filter(e => e.t === 'X'), lat = edges.filter(e => e.t !== 'X');
  const coveredBy = (e, t, tol = 1e-6) => e.pieces.some(p => t >= p.t0 - tol && t <= p.t1 + tol);
  const J = new Map(), stations = new Map();   // junction key -> junction ; edge key -> [{t, jk}]
  const addSt = (e, t, jk) => { let l = stations.get(e.key); if (!l) stations.set(e.key, l = []); if (!l.some(s => s.jk === jk)) l.push({ t, jk }); };
  const junc = (key, x, z) => { let j = J.get(key); if (!j) J.set(key, j = { key, x, z, arms: [] }); return j; };
  // crossings of the north-south highways with ordinary roads
  for (const xe of xs) for (const le of lat) {
    if (Math.max(le.ax, le.bx) < xe.ax - 2 || Math.min(le.ax, le.bx) > xe.ax + 2) continue;
    const r = segInt(xe.ax, xe.az, xe.bx, xe.bz, le.ax, le.az, le.bx, le.bz); if (!r) continue;
    if (r[0] < -1e-6 || r[0] > 1 + 1e-6 || r[1] < 1e-4 || r[1] > 1 - 1e-4) continue;
    if (!coveredBy(xe, r[0]) || !coveredBy(le, r[1])) continue;
    const px = xe.ax, pz = xe.az + (xe.bz - xe.az) * r[0];
    if (underFlyover(xe.i, pz)) continue;
    const jk = 'C' + xe.i + ':' + le.key; junc(jk, px, pz); addSt(xe, r[0], jk); addSt(le, r[1], jk);
  }
  // sub-segments
  const segs = [];
  for (const e of edges) {
    const st = (stations.get(e.key) || []).sort((a, b) => a.t - b.t);
    for (const p of e.pieces) {
      const pts = [{ t: p.t0, end: p.t0 <= 1e-6 ? 'node' : p.endA }];
      for (const s of st) if (s.t > p.t0 + 1e-5 && s.t < p.t1 - 1e-5) pts.push({ t: s.t, jk: s.jk });
      pts.push({ t: p.t1, end: p.t1 >= 1 - 1e-6 ? 'node' : p.endB });
      for (let n = 0; n < pts.length - 1; n++) {
        const A = pts[n], B = pts[n + 1], ax = e.ax + (e.bx - e.ax) * A.t, az = e.az + (e.bz - e.az) * A.t, bx = e.ax + (e.bx - e.ax) * B.t, bz = e.az + (e.bz - e.az) * B.t;
        const len = (B.t - A.t) * e.len; if (len < 6) continue;
        const seg = { e, line: e.line, info: e.info, ax, az, bx, bz, dx: e.dx, dz: e.dz, len, ta: A.t, tb: B.t, A: {}, B: {}, trimA: { l: 0, r: 0 }, trimB: { l: 0, r: 0 }, mx: (ax + bx) / 2, mz: (az + bz) / 2 };
        const endRef = (pt, node, which) => { const end0 = which;
          if (pt.jk) return { j: pt.jk };
          if (pt.end === 'node') {
            if (e.t === 'X') { const jk = 'C' + e.i + ':' + 'H'; const here = which === 'A' ? e.az : e.bz; /* slab boundary: junction exists only if a crossing was registered there */
              for (const [k2, j] of J) if (k2[0] === 'C' && Math.abs(j.x - (which === 'A' ? ax : bx)) < 0.5 && Math.abs(j.z - (which === 'A' ? az : bz)) < 0.5) return { j: k2 };
              return { through: true }; }
            const i2 = which === 'A' ? e.i : (e.t === 'H' ? e.i + 1 : e.i), k2 = which === 'A' ? e.k : (e.t === 'V' ? e.k + 1 : e.k);
            const [nx, nz] = nodeXZ(i2, k2); if (!isLand(nx, nz) || (!e.info.hwy && (inOld(nx, nz) || false))) return { cap: true };
            return { j: 'N' + i2 + ':' + k2, nx, nz };
          }
          if (pt.end === 'ring') {   // junction with the perimeter collector: the road's own paint stops at the ring edge, the ring junction code does the rest
            const px = end0 === 'A' ? ax : bx, pz = end0 === 'A' ? az : bz, perp = Math.abs(Math.abs(px) - RING) < 2 ? Math.abs(e.dx) : Math.abs(e.dz);
            return { ring: true, ringClear: (RING_HALF + e.info.hw * Math.sqrt(Math.max(0, 1 - perp * perp))) / Math.max(perp, 0.3) + 4 };
          }
          return { cap: pt.end || true, gate: pt.end === 'gate' };
        };
        seg.A = endRef(A, null, 'A'); seg.B = endRef(B, null, 'B');
        segs.push(seg);
      }
    }
  }
  // A stub that ends in a dead end (barrier posts + round cap) INSIDE another road's carriageway would put posts in that road's lanes.
  // Such stubs (a side road that crosses a highway at a shallow angle next to a missing cross street) are dropped before junctions are built.
  {
    const cnt = new Map(); for (const s of segs) for (const end of ['A', 'B']) { const r = s[end]; if (r.j) cnt.set(r.j, (cnt.get(r.j) || 0) + 1); }
    for (const s of segs) for (const end of ['A', 'B']) {
      const r = s[end]; if (!r.j || cnt.get(r.j) !== 1) continue;
      const px = r.nx !== undefined ? r.nx : (end === 'A' ? s.ax : s.bx), pz = r.nz !== undefined ? r.nz : (end === 'A' ? s.az : s.bz);
      if (onRoad(px, pz, s.info.hw + 4, s.line)) s.drop = true;
    }
    for (let q = segs.length - 1; q >= 0; q--) if (segs[q].drop) segs.splice(q, 1);
  }
  // junction arms
  for (const s of segs) {
    for (const [end, other] of [['A', 'B'], ['B', 'A']]) {
      const r = s[end]; if (!r.j) continue;
      const px = end === 'A' ? s.ax : s.bx, pz = end === 'A' ? s.az : s.bz, sg = end === 'A' ? 1 : -1;
      const j = junc(r.j, r.nx !== undefined ? r.nx : px, r.nz !== undefined ? r.nz : pz);
      j.arms.push({ seg: s, end, dx: s.dx * sg, dz: s.dz * sg, hw: s.info.hw, hwy: s.info.hwy, lanes: s.info.lanes, line: s.line, info: s.info });
    }
  }
  const outJ = [];
  for (const j of J.values()) {
    const owned = j.x >= x0 && j.x < x1 && j.z >= z0 && j.z < z1;
    for (const a of j.arms) a.ang = Math.atan2(a.dz, a.dx);
    j.arms.sort((p, q) => p.ang - q.ang);
    j.corners = []; j.fans = []; j.caps = [];
    const n = j.arms.length;
    if (n === 1) { const a = j.arms[0]; a.seg[a.end].cap = 'dead'; j.caps.push(a); }
    for (let q = 0; n >= 2 && q < n; q++) {
      const a = j.arms[q], b = j.arms[(q + 1) % n]; let th = b.ang - a.ang; if (th <= 1e-6) th += TAU;
      if (n === 2 && Math.abs(th - Math.PI) < 0.02) continue;
      if (th > 2.9 && th < Math.PI + 0.2) continue;                      // straight side
      const wA = a.hw + (a.info.walk), wB = b.hw + b.info.walk;
      if (th > Math.PI + 0.2) {   // outside of a bend: the kerb lines meet BEHIND the node; extend both walkways back to that corner
        const cr = solveCorner(a, b); if (!cr || cr.s > 0 || cr.t > 0) continue;
        const ta = a.seg[a.end === 'A' ? 'trimA' : 'trimB'], tb = b.seg[b.end === 'A' ? 'trimA' : 'trimB'];
        ta.l = Math.min(ta.l, cr.s); tb.r = Math.min(tb.r, cr.t);
        j.fans.push({ a, b, s: cr.s, t: cr.t }); continue;
      }
      const c = solveCorner(a, b); if (!c || c.s < 0 || c.t < 0) continue;
      const R = 40 + 0.5 * Math.max(a.hw, b.hw), k = R / Math.tan(th / 2), mid = a.ang + th / 2;
      const P = [j.x + a.dx * c.s - a.dz * a.hw, j.z + a.dz * c.s + a.dx * a.hw];
      const Cc = [P[0] + Math.cos(mid) * R / Math.sin(th / 2), P[1] + Math.sin(mid) * R / Math.sin(th / 2)];
      const ta = c.s + k, tb = c.t + k;
      a.seg[a.end === 'A' ? 'trimA' : 'trimB'].l = Math.max(a.seg[a.end === 'A' ? 'trimA' : 'trimB'].l, ta);
      b.seg[b.end === 'A' ? 'trimA' : 'trimB'].r = Math.max(b.seg[b.end === 'A' ? 'trimA' : 'trimB'].r, tb);
      j.corners.push({ P, C: Cc, R, th, a, b, ta, tb });
    }
    let maxHW = 0; for (const a of j.arms) maxHW = Math.max(maxHW, a.hw + a.info.walk);
    for (const a of j.arms) {
      const tr = a.seg[a.end === 'A' ? 'trimA' : 'trimB'], L = a.seg.len;
      // the clear zone (zebra, stop line, signal gantry) must fit on the segment: fillets at shallow merge angles can be hundreds of units long
      tr.clear = Math.min(Math.max(tr.l, tr.r, maxHW * 1.05 + 10), Math.max(8, (L - 24) / 2 + 8));
    }
    if (owned) outJ.push(j);
  }
  // an arm whose junction is a dead end: mark; segments whose end is a cap keep it
  const own = segs.filter(s => s.mx >= x0 && s.mx < x1 && s.mz >= z0 && s.mz < z1);
  // side lanes: arms of a junction that also need to know their trim on the inbound side are read from seg.trimA/B
  return { segs: own, junctions: outJ };
}

// ------------------------------------------------------------------ zones, districts, lots
export const BUSH_AREAS = [];
function genBush() {
  if (BUSH_AREAS.length) return;
  const R = rng(9001);
  while (BUSH_AREAS.length < 50) {
    const x = (R() - 0.5) * 2 * (WORLD_HALF - 900), z = (R() - 0.5) * 2 * (WORLD_HALF - 900);
    if (!isLand(x, z) || Math.max(Math.abs(x), Math.abs(z)) < OLD_HALF + 700) continue;
    if (BUSH_AREAS.some(b => Math.hypot(b.x - x, b.z - z) < 1500)) continue;
    BUSH_AREAS.push({ x, z, r: 380 + R() * 420, id: BUSH_AREAS.length });
  }
}
export function bushAt(x, z) {
  genBush();
  for (const b of BUSH_AREAS) { const d = Math.hypot(x - b.x, z - z * 0 - b.z); if (d < b.r * (0.78 + 0.3 * vnoise(x / 120, z / 120, 5))) return b; }
  return null;
}
const centres = [];
function genCentres() {
  if (centres.length) return;
  const R = rng(515);
  for (const [bx, bz] of [[-1, -1], [0, -1], [1, -1], [-1, 0], [1, 0], [-1, 1], [1, 1]]) {
    centres.push({ x: bx * BLOCK + (R() - 0.5) * 3000, z: bz * BLOCK + (R() - 0.5) * 3000, r: 1500 + R() * 700, p: 1 });   // downtown of the block
    for (let n = 0; n < 3; n++) centres.push({ x: bx * BLOCK + (R() - 0.5) * 8000, z: bz * BLOCK + (R() - 0.5) * 8000, r: 800 + R() * 700, p: 0.55 + R() * 0.3 });
  }
}
export function urban(x, z) {
  genCentres();
  let u = 0.1 + 0.32 * vnoise(x / 2600, z / 2600, 3) + 0.2 * vnoise(x / 900, z / 900, 4);
  for (const c of centres) { const d = Math.hypot(x - c.x, z - c.z) / c.r; if (d < 1.6) u += c.p * 0.75 * Math.exp(-d * d * 1.7); }
  return Math.max(0, Math.min(1, u));
}
const BLOCK_NAMES = { '-1,-1': 'Ikeja Heights', '0,-1': 'Ogun Gateway', '1,-1': 'Ikorodu Ridge', '-1,0': 'Badagry Corridor', '1,0': 'Lekki-Epe Corridor', '-1,1': 'Amuwo Waterside', '1,1': 'Ibeju Coast' };
export function districtAt(x, z) {
  if (inOld(x, z)) return null;
  const bx = Math.round(x / BLOCK), bz = Math.round(z / BLOCK), nm = BLOCK_NAMES[bx + ',' + bz];
  if (!nm) return z > OLD_HALF ? 'Atlantic Ocean' : 'Outer Lagos';
  const u = urban(x, z), q = riverQuery(x, z);
  const part = bushAt(x, z) ? 'Bushland' : q && q.sd < 160 ? 'Creek Side' : u > 0.78 ? 'Central' : u > 0.5 ? 'Business District' : u > 0.28 ? 'Estates' : 'Outskirts';
  return nm + ' - ' + part;
}

const D_exists = (t, i) => lineExists(t, i);

// ------------------------------------------------------------------ keep-clear helpers (what may stand where)
// The perimeter collector (a square ring at +-5350, 24 half-width) and the old-city feeder roads that join it.
export const RING = 5350, RING_HALF = 24, FEED_STEP = 210;
export function rectHitsRing(x0, x1, z0, z1, m = 0) {
  const hw = RING_HALF + m, R = RING + hw;
  const bx = (x1 > RING - hw && x0 < RING + hw) || (x1 > -RING - hw && x0 < -RING + hw);
  const bz = (z1 > RING - hw && z0 < RING + hw) || (z1 > -RING - hw && z0 < -RING + hw);
  return (bx && z1 > -R && z0 < R) || (bz && x1 > -R && x0 < R);
}
export function rectHitsFeeder(x0, x1, z0, z1, m = 0) {   // old-city avenues (multiples of 210) running from the old gate to the ring (the tram avenues at +-1680 are wider by the tram strip)
  const w = RING_HALF + m;
  for (const [a, b] of [[OLD_GATE, RING - RING_HALF], [-RING + RING_HALF, -OLD_GATE]]) {
    if (x1 > a && x0 < b) { for (let j = Math.ceil((z0 - w) / FEED_STEP); j <= Math.floor((z1 + w) / FEED_STEP); j++) if (Math.abs(j * FEED_STEP) <= 5040) return true; for (const tc of [-1680, 1680]) if (z1 > tc - w - TRAM.STRIP && z0 < tc + w + TRAM.STRIP) return true; }
    if (z1 > a && z0 < b) { for (let j = Math.ceil((x0 - w) / FEED_STEP); j <= Math.floor((x1 + w) / FEED_STEP); j++) if (Math.abs(j * FEED_STEP) <= 5040) return true; for (const tc of [-1680, 1680]) if (x1 > tc - w - TRAM.STRIP && x0 < tc + w + TRAM.STRIP) return true; }
  }
  return false;
}
// Is (x, z) on (or within `margin` of) the carriageway of any road, or on the perimeter collector? `skipLine` = the road the caller belongs to.
const laneCache = new Map();
function lanesNear(cx, cz) {   // service lanes of one chunk (cached: onRoad asks very often)
  const k = cx + ',' + cz; let l = laneCache.get(k);
  if (!l) { if (laneCache.size > 600) laneCache.clear(); l = lanesInChunk(cx, cz); laneCache.set(k, l); }
  return l;
}
// Is (x, z) on a service lane (the minor two-lane roads between stacked blocks / green fields)?
export function onLane(x, z, margin = 0) {
  const cx = Math.floor(x / CS), cz = Math.floor(z / CS);
  for (let i = -2; i <= 2; i++) for (let k = -1; k <= 1; k++) for (const ln of lanesNear(cx + i, cz + k))
    if (z > ln.z0 - margin && z < ln.z1 + margin && x > ln.xa - margin && x < ln.xb + margin) return true;
  return false;
}
export function onRoad(x, z, margin = 0, skipLine = null) {
  const m = Math.max(Math.abs(x), Math.abs(z));
  if (skipLine !== 'RING' && Math.abs(m - RING) < RING_HALF + margin && m < RING + RING_HALF + margin + 1) return true;
  if (onLane(x, z, margin)) return true;
  if (skipLine !== 'FEEDER' && m > OLD_GATE - 30 && m < RING - RING_HALF + 30 && rectHitsFeeder(x, x, z, z, margin)) return true;   // the feeder roads between the old gate and the ring
  for (const e of edgesInBox(x - 150, z - 150, x + 150, z + 150)) {
    if (!e.pieces.length || !isPresent(e) || e.line === skipLine) continue;
    for (const p of e.pieces) {
      const ax = e.ax + (e.bx - e.ax) * p.t0, az = e.az + (e.bz - e.az) * p.t0, bx = e.ax + (e.bx - e.ax) * p.t1, bz = e.az + (e.bz - e.az) * p.t1;
      const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / L2));
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < e.info.hw + margin) return true;
    }
  }
  return false;
}
// Is the stretch xa..xb of east-west road line k really there (not cut at a river / flyover / map edge)?
function hRoadPresent(k, xa, xb) {
  for (const x of [xa, (xa + xb) / 2, xb]) {
    const i = Math.floor((x - k * SHIFT) / SX), e = makeEdge('H', i, k);
    if (!isPresent(e) || !e.pieces.length) return false;
    const t = (x - e.ax) / (e.bx - e.ax);
    if (!e.pieces.some(p => t >= p.t0 - 1e-6 && t <= p.t1 + 1e-6)) return false;
  }
  return true;
}

// ------------------------------------------------------------------ lots and service lanes
// A row of lots lies between two east-west roads. Blocks stacked inside one row are separated by a two-lane SERVICE LANE that joins the
// north-south roads at both ends, so every lot front (and its car park) always faces either a road or a service lane: nothing is walled in.
export const LANE_GAP = 28, LANE_ASPH = 24, LANE_EDGE = (LANE_GAP - LANE_ASPH) / 2;
function layoutRows(cx, cz) { const x0 = cx * CS, z0 = cz * CS; return layoutBox(x0, z0, x0 + CS, z0 + CS); }
function layoutBox(x0, z0, x1, z1) {   // every lot whose CENTRE lies in the box [x0, x1) x [z0, z1) (a chunk, or a whole stretch of street for addressing)
  const out = [], lanes = [];
  genBush();
  const kLo = Math.floor(z0 / DZ) - 1, kHi = Math.floor(z1 / DZ) + 1;
  for (let k = kLo; k <= kHi; k++) {
    const zA = k * DZ, zB = zA + DZ, lA = lineInfo('H', k), lB = lineInfo('H', k + 1);
    if (zB < z0 - 200 || zA > z1 + 200) continue;
    const exA = D_exists('H', k), exB = D_exists('H', k + 1);
    const mA = exA ? lA.hw + lA.walk + 18 : 20, mB = exB ? lB.hw + lB.walk + 18 : 20;
    for (let i = Math.floor((x0 - (k + 1) * SHIFT) / SX) - 1, e1 = Math.ceil((x1 - k * SHIFT) / SX) + 1; i <= e1; i++) {
      const lv0 = lineInfo('V', i), lv1 = lineInfo('V', i + 1), mL = (lv0.hw + lv0.walk + 18) * VNORM, mR = (lv1.hw + lv1.walk + 18) * VNORM;
      const xl = z => i * SX + z * COT, xr = z => (i + 1) * SX + z * COT;
      const H = DZ - mA - mB; if (H < 70) continue;
      let nb = H > 300 ? 1 + Math.floor(hash(i, k, 31) * 3) : H > 190 ? 1 + Math.floor(hash(i, k, 31) * 2) : 1;
      while (nb > 1 && (H - (nb - 1) * LANE_GAP) / nb < 70) nb--;
      const Hn = H - (nb - 1) * LANE_GAP;
      let zc = zA + mA; const blocks = [];
      for (let b = 0; b < nb; b++) {
        const bh = b === nb - 1 ? zA + DZ - mB - zc : Math.max(66, Hn / nb * (0.7 + 0.6 * hash(i, k, 32, b)));
        const za = zc, zb = Math.min(zc + bh, zB - mB); zc = zb + LANE_GAP;
        blocks.push({ za, zb, ok: zb - za >= 56, lane: null });
      }
      // ---- service lanes between consecutive blocks: asphalt from one north-south road edge to the other, cut at highways, tram corridors, rivers, bridges
      for (let b = 0; b < nb - 1; b++) {
        const A0 = blocks[b], A1 = blocks[b + 1]; if (!A0.ok || !A1.ok) continue;
        const zl0 = A0.zb + LANE_EDGE, zl1 = zl0 + LANE_ASPH, zm = (zl0 + zl1) / 2;
        let tramRow = false; for (const L of TRAM.LINES) if (L.ax === 'x' && zl1 > L.c - TRAM.CLEAR && zl0 < L.c + TRAM.CLEAR) tramRow = true;
        if (tramRow) continue;
        const xs = xl(zm) + lv0.hw * VNORM - 0.3, xe = xr(zm) - lv1.hw * VNORM + 0.3;
        // cut intervals: north-south highways + tram corridors
        let iv = [[xs, xe, 'V', 'V']];
        const cutBand = (c0, c1, kind) => { const nx2 = []; for (const [a, bb, ka, kb] of iv) { if (c1 <= a || c0 >= bb) { nx2.push([a, bb, ka, kb]); continue; } if (c0 > a) nx2.push([a, c0, ka, kind]); if (c1 < bb) nx2.push([c1, bb, kind, kb]); } iv = nx2; };
        for (let q = Math.floor((xs - 200) / HW_STEP); q <= Math.ceil((xe + 200) / HW_STEP); q++) { if (!lineExists('X', q)) continue; const xi = lineInfo('X', q); cutBand(q * HW_STEP - xi.hw, q * HW_STEP + xi.hw, 'X'); }
        for (const L of TRAM.LINES) if (L.ax === 'z') cutBand(L.c - TRAM.CLEAR, L.c + TRAM.CLEAR, 'C');
        // split further where the lane would run into water, off the land or under a bridge / flyover
        const good = x => { if (!isLand(x, zm)) return false; const q = riverQuery(x, zm); if (q && q.sd < RIVER_BANK + 14) return false;
          for (const sp of spansNearChunk(Math.floor(x / CS), Math.floor(zm / CS))) { const qa = spanLocal(sp, x, zm); if (qa.s > -60 && qa.s < sp.len + 60 && Math.abs(qa.o) < sp.hwid + 40) return false; } return true; };
        const pcs = [];
        for (const [a, bb, ka, kb] of iv) {
          let cur = null;
          for (let x = a; ; x += 20) { const xx = Math.min(x, bb), ok = good(xx);
            if (ok && !cur) cur = { a: xx === a ? a : xx, ka: xx === a ? ka : 'C' };
            if (!ok && cur) { pcs.push([cur.a, xx, cur.ka, 'C']); cur = null; }
            if (xx >= bb) break; }
          if (cur) pcs.push([cur.a, bb, cur.ka, kb]);
        }
        const keep = pcs.filter(p => p[1] - p[0] >= 40);
        A0.lane = keep;                                  // x-intervals (at the lane's middle) the lots on both sides can use
        A1.laneAbove = keep;
        for (const [a, bb, ka, kb] of keep) {
          // exact corners: the north-south road edges are slanted (70 degrees), every other end is a plain vertical cut
          const xa = (z) => ka === 'V' ? xl(z) + lv0.hw * VNORM - 0.3 : a, xb = (z) => kb === 'V' ? xr(z) - lv1.hw * VNORM + 0.3 : bb;
          const ccx = (a + bb) / 2; if (ccx < x0 || ccx >= x1 || zm < z0 || zm >= z1) continue;
          lanes.push({ pts: [[xa(zl0), zl0], [xb(zl0), zl0], [xb(zl1), zl1], [xa(zl1), zl1]], cx: ccx, cz: zm, xa: Math.min(xa(zl0), xa(zl1)), xb: Math.max(xb(zl0), xb(zl1)), z0: zl0, z1: zl1 });
        }
      }
      // ---- lots
      for (let b = 0; b < nb; b++) {
        const { za, zb, ok } = blocks[b]; if (!ok) continue;
        const L = xl(zb) + mL, Rr = xr(za) - mR, W = Rr - L; if (W < 56) continue;
        const nl = W > 250 ? 1 + Math.floor(hash(i, k, 33, b) * 3) : W > 150 ? 1 + Math.floor(hash(i, k, 33, b) * 2) : 1;
        const lw = (W - (nl - 1) * 8) / nl;
        for (let l = 0; l < nl; l++) {
          const a0 = L + l * (lw + 8), a1 = a0 + lw, seed = Math.floor(hash(i, k, b * 7 + l, 5) * 4294967295);
          const cxl = (a0 + a1) / 2, czl = (za + zb) / 2;
          if (cxl < x0 || cxl >= x1 || czl < z0 || czl >= z1) continue;
          if (!isLand(a0, za) || !isLand(a1, zb) || !isLand(a0, zb) || !isLand(a1, za)) continue;
          if (Math.abs(a0) < OLD_HALF + 5 && Math.abs(a1) < OLD_HALF + 5 && Math.abs(za) < OLD_HALF + 5 && Math.abs(zb) < OLD_HALF + 5) continue;
          // clear of the north-south highways, rivers, ramps, the perimeter collector and its feeder roads
          let bad = false;
          const mm = Math.round(((a0 + a1) / 2) / HW_STEP);
          for (let q = mm - 1; q <= mm + 1; q++) { if (!lineExists('X', q)) continue; const xi = lineInfo('X', q), cl = xi.hw + xi.walk + 12, hx = q * HW_STEP; if (a1 > hx - cl && a0 < hx + cl) bad = true; }
          if (bad || tramHitsRect(a0, a1, za, zb, TRAM.CLEAR)) continue;
          if (rectHitsRing(a0, a1, za, zb, 16) || rectHitsFeeder(a0, a1, za, zb, 16)) continue;
          for (const [px, pz] of [[a0, za], [a1, za], [a0, zb], [a1, zb], [cxl, czl]]) { const q = riverQuery(px, pz); if (q && q.sd < RIVER_BANK + 14) bad = true; }
          if (bad) continue;
          const sl = spansNearChunk(Math.floor(cxl / CS), Math.floor(czl / CS));
          for (const sp of sl) { const qa = spanLocal(sp, cxl, czl); if (qa.s > -80 && qa.s < sp.len + 80 && Math.abs(qa.o) < sp.hwid + Math.max(lw, zb - za) * 0.75 + 20) bad = true; }
          if (bad) continue;
          // how far is the lot's north / south edge from drivable surface (0 = no way out on that side)
          const inLane = (ivs) => !!ivs && ivs.some(p => a0 >= p[0] - 0.5 && a1 <= p[1] + 0.5);
          const acc0 = b === 0 ? (exA && hRoadPresent(k, a0, a1) ? mA - lA.hw : 0) : (inLane(blocks[b - 1].lane) ? LANE_EDGE : 0);
          const acc1 = b === nb - 1 ? (exB && hRoadPresent(k + 1, a0, a1) ? mB - lB.hw : 0) : (inLane(blocks[b].lane) ? LANE_EDGE : 0);
          if (!acc0 && !acc1) continue;                       // a lot that could not be reached by car is not built
          const spec = lotSpec(a0, a1, za, zb, seed); spec.acc0 = acc0; spec.acc1 = acc1; spec.k = k; spec.b = b; spec.nb = nb; out.push(spec);   // k = the row of lots (between east-west roads k and k+1), b = block in the row, nb = blocks in the row
        }
      }
    }
  }
  return { lots: out, lanes };
}
export const isBuilt = t => t !== 'park' && t !== 'bush' && t !== 'dealer';
export const frontOfLot = l => l.acc0 && !l.acc1 ? -1 : l.acc1 && !l.acc0 ? 1 : (hash(l.seed, 9) < 0.5 ? -1 : 1);   // -1 = north edge, +1 = south edge
// Old-city style buildings (up to 134 x 134) fill every built lot. The front 21 units keep the car park; bigger lots hold several buildings.
export function cellsOf(l) {
  const fz = frontOfLot(l), X0 = l.x0 + 2, X1 = l.x1 - 2, Z0 = l.z0 + (fz < 0 ? 21 : 3), Z1 = l.z1 - (fz < 0 ? 3 : 21), W = X1 - X0, Dd = Z1 - Z0;
  if (W < 40 || Dd < 40) return [];
  const nx = Math.ceil(W / 82), nz = Math.ceil(Dd / 82), cw = W / nx, cd = Dd / nz, out = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const g = hash(l.seed, i, j, 51), f = 0.82 + 0.18 * hash(l.seed, i, j, 52);
    const w = Math.min(80, (cw - (nx > 1 ? 8 : 0)) * f), d = Math.min(80, (cd - (nz > 1 ? 8 : 0)) * f);
    const u = l.u, k = u > 0.8 ? (g < 0.65 ? 'office' : 'apartment') : u > 0.62 ? (g < 0.4 ? 'office' : g < 0.8 ? 'apartment' : 'mixed') : u > 0.42 ? (g < 0.4 ? 'apartment' : g < 0.75 ? 'mixed' : 'residential') : u > 0.22 ? (g < 0.35 ? 'mixed' : g < 0.7 ? 'residential' : g < 0.88 ? 'tenement' : 'shop') : (g < 0.4 ? 'residential' : g < 0.7 ? 'tenement' : g < 0.88 ? 'shop' : 'duplex');
    const north = fz < 0 ? j < nz / 2 : j >= nz / 2 || nz === 1;   // rows face the nearer side with a way out
    out.push({ x: X0 + (i + 0.5) * cw, z: Z0 + (j + 0.5) * cd, w, d, x0: X0 + (i + 0.5) * cw - w / 2, z0: Z0 + (j + 0.5) * cd - d / 2, kind: k, seed: Math.floor(hash(l.seed, i, j, 53) * 1e6), face: nz === 1 ? (fz < 0 ? 1 : 0) : (north ? 1 : 0) });
  }
  return out;
}
export const DENSE = new Set(['tower', 'highrise', 'hotel', 'mid', 'mall', 'hospital', 'house', 'compound', 'shop', 'warehouse', 'market']);
export const DEALER_SITES = [[13033,-3220],[-11977,3500],[-10958,-6863],[-8819,-1005],[3997,-7864],[14735,13733],[-8748,10616],[-7891,-12472],[5633,14170],[-6894,14828],[10609,8528],[-12635,-14956],[5860,-14152],[-6038,-4750],[646,-13570],[-5924,4328],[-14147,8936],[13845,-9754],[-14698,-2261],[-2373,-8692],[9203,-9356],[14645,5588],[9647,12914],[6344,9082],[8875,1138],[-15487,13136],[-15575,-7304],[6404,-3928],[-3803,-15297],[14654,-15412]];
// Dense blocks: each built-up lot is split into a grid of separate high-rises; the front 19 units stay free for the car bays.
export function towersOf(l) {
  const front = l.acc0 ? 19 : 3, back = l.acc0 ? 3 : 19, x0 = l.x0 + 2, z0 = l.z0 + front, W = l.w - 4, D = l.d - front - back;
  const nx = Math.max(1, Math.floor(W / 20)), nz = Math.max(1, Math.floor(D / 20)), cw = W / nx, cd = D / nz, out = [];
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const h = hash(l.seed, i, j, 41), w = Math.min(cw - 3.5, 20), d = Math.min(cd - 3.5, 20);
    out.push({ x0: x0 + i * cw + (cw - w) / 2, z0: z0 + j * cd + (cd - d) / 2, w, d, floors: 8 + Math.floor(h * h * (12 + 50 * l.u)), h });
  }
  return out;
}
const markDealers = lots => { for (const l of lots) if (DEALER_SITES.some(([x, z]) => x > l.x0 && x < l.x1 && z > l.z0 && z < l.z1)) l.type = 'dealer'; return lots; };
export const lotsInChunk = (cx, cz) => markDealers(layoutRows(cx, cz).lots);
export const lotsInBox = (x0, z0, x1, z1) => markDealers(layoutBox(x0, z0, x1, z1).lots);
export const lanesInChunk = (cx, cz) => layoutRows(cx, cz).lanes;
function lotSpec(x0, x1, z0, z1, seed) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, u = urban(cx, cz), r = hash(seed, 1), r2 = hash(seed, 2), r3 = hash(seed, 3);
  const w = x1 - x0, d = z1 - z0;
  let type, floors = 1;
  const bush = bushAt(cx, cz), green = vnoise(cx / 1100, cz / 1100, 8);
  if (bush) type = r < 0.08 ? 'house' : 'bush';
  else if (green > 0.7 && r < 0.8) type = 'park';
  else if (r < 0.03 + 0.07 * (1 - u)) type = 'park';
  else if (r2 < 0.5 * Math.pow(1 - u, 2.2) + 0.03) type = 'bush';
  else if (u > 0.8) { type = r < 0.12 ? 'highrise' : r < 0.2 ? 'hotel' : 'tower'; floors = type === 'tower' ? (u > 0.9 && r3 > 0.6 ? 96 + Math.floor(r2 * 28) : 40 + Math.floor(r2 * 56)) : 18 + Math.floor(r2 * 22); }
  else if (u > 0.62) { type = r < 0.28 ? 'tower' : r < 0.45 ? 'hotel' : r < 0.55 ? 'hospital' : r < 0.62 ? 'mall' : 'highrise'; floors = type === 'tower' ? 36 + Math.floor(r2 * 28) : type === 'mall' ? 3 + Math.floor(r2 * 3) : 14 + Math.floor(r2 * 24); }
  else if (u > 0.42) { type = r < 0.14 ? 'school' : r < 0.22 ? 'church' : r < 0.3 ? 'mosque' : r < 0.4 ? 'market' : r < 0.47 ? 'fuel' : r < 0.55 ? 'warehouse' : r < 0.62 ? 'hotel' : 'mid'; floors = 4 + Math.floor(r2 * 13); }
  else if (u > 0.22) { type = r < 0.1 ? 'school' : r < 0.17 ? 'church' : r < 0.23 ? 'mosque' : r < 0.32 ? 'shop' : r < 0.4 ? 'market' : r < 0.46 ? 'warehouse' : r < 0.52 ? 'mid' : r < 0.62 ? 'compound' : 'house'; floors = type === 'mid' ? 4 + Math.floor(r2 * 5) : 1 + Math.floor(r2 * 3); }
  else { type = r < 0.35 ? 'house' : r < 0.5 ? 'compound' : r < 0.58 ? 'shop' : r < 0.64 ? 'church' : r < 0.7 ? 'warehouse' : 'bush'; floors = 1 + Math.floor(r2 * 2); }
  // NEW BUILDINGS (+40%): a share of the empty plots (scattered bush plots and the former garden plots; never the big bushland areas) now carries a building.
  // The choice is made from the lot's own seed, so every browser gets the same city and existing built lots stay exactly as they were.
  if ((type === 'park' || (type === 'bush' && !bush)) && hash(seed, 77) < NEW_BUILD_SHARE) {
    const q = hash(seed, 78), q2 = hash(seed, 79), q3 = hash(seed, 80);
    if (u > 0.8) { type = q < 0.12 ? 'highrise' : q < 0.2 ? 'hotel' : 'tower'; floors = type === 'tower' ? 40 + Math.floor(q2 * 56) : 18 + Math.floor(q2 * 22); }
    else if (u > 0.62) { type = q < 0.28 ? 'tower' : q < 0.45 ? 'hotel' : q < 0.55 ? 'hospital' : q < 0.62 ? 'mall' : 'highrise'; floors = type === 'tower' ? 36 + Math.floor(q2 * 28) : type === 'mall' ? 3 + Math.floor(q2 * 3) : 14 + Math.floor(q2 * 24); }
    else if (u > 0.42) { type = q < 0.14 ? 'school' : q < 0.22 ? 'church' : q < 0.3 ? 'mosque' : q < 0.4 ? 'market' : q < 0.47 ? 'fuel' : q < 0.55 ? 'warehouse' : q < 0.62 ? 'hotel' : 'mid'; floors = 4 + Math.floor(q2 * 13); }
    else if (u > 0.22) { type = q < 0.1 ? 'school' : q < 0.17 ? 'church' : q < 0.23 ? 'mosque' : q < 0.32 ? 'shop' : q < 0.4 ? 'market' : q < 0.46 ? 'warehouse' : q < 0.52 ? 'mid' : q < 0.62 ? 'compound' : 'house'; floors = type === 'mid' ? 4 + Math.floor(q2 * 5) : 1 + Math.floor(q2 * 3); }
    else { type = q < 0.4 ? 'house' : q < 0.56 ? 'compound' : q < 0.66 ? 'shop' : q < 0.72 ? 'church' : 'warehouse'; floors = 1 + Math.floor(q2 * 2); }
  }
  return { x0, x1, z0, z1, cx, cz, w, d, type, floors, seed, u };
}
const NEW_BUILD_SHARE = 0.75;   // share of empty plots that get a new building (tuned so the building count rises by about 40%)

// ------------------------------------------------------------------ map helpers
export function roadsForMap(x0, z0, x1, z1, hwyOnly) {
  const out = [];
  for (const e of edgesInBox(x0, z0, x1, z1)) {
    if (!e.pieces.length || !isPresent(e) || (hwyOnly && !e.info.hwy)) continue;
    for (const p of e.pieces) out.push({ ax: e.ax + (e.bx - e.ax) * p.t0, az: e.az + (e.bz - e.az) * p.t0, bx: e.ax + (e.bx - e.ax) * p.t1, bz: e.az + (e.bz - e.az) * p.t1, info: e.info, e });
  }
  return out;
}
let searchIdx = null;
export const RIVER_NAMES = ['Ogun River', 'Badagry Creek', 'Ikorodu Creek', 'Majidun Creek', 'Epe Lagoon Channel', 'Lekki Creek', 'Ologe Creek', 'Osun Creek', 'Ado Creek', 'Kuramo Water',
  'Five Cowrie Creek', 'Ogbe Creek', 'Mile 12 Creek', 'Agboyi Creek', 'Ibeshe Creek', 'Itoikin Creek', 'Ayetoro Creek', 'Yewa River', 'Oshun River', 'Ofin Creek'];
export function streetIndex() { searchStreets('zz'); return searchIdx || []; }
export function searchStreets(q) {
  if (!ready) return [];
  q = q.trim().toLowerCase(); if (q.length < 2) return [];
  if (!searchIdx) {
    searchIdx = [];
    const add = (t, idx, u0, u1) => {
      for (let u = u0; u < u1; u += t === 'V' ? 5200 : 4200) {
        const um = Math.min(u + 2100, u1 - 50), [x, z] = linePoint(t, idx, um); if (!isLand(x, z)) continue;
        const info = lineInfo(t, idx); searchIdx.push({ name: roadName(info.id, namePart(t, idx, um)), x, z, hwy: info.hwy });
      }
    };
    for (let k = -37; k <= 37; k++) if (lineExists('H', k)) add('H', k, -WORLD_HALF, WORLD_HALF);
    for (let i = -60; i <= 60; i++) add('V', i, -WORLD_HALF, WORLD_HALF);
    for (let m = -9; m <= 9; m++) if (lineExists('X', m)) add('X', m, -WORLD_HALF, WORLD_HALF);
  }
  const res = [], seen = new Set();
  for (const s of searchIdx) { if (s.name.toLowerCase().includes(q) && !seen.has(s.name)) { seen.add(s.name); res.push(s); if (res.length >= 8) break; } }
  return res;
}
export function streetAt(x, z) {   // name of the nearest expansion road (for the HUD)
  let best = null, bd = 90;
  for (const e of edgesInBox(x - 90, z - 90, x + 90, z + 90)) {
    if (!e.pieces.length || !isPresent(e)) continue;
    const t = Math.max(0, Math.min(1, ((x - e.ax) * (e.bx - e.ax) + (z - e.az) * (e.bz - e.az)) / (e.len * e.len)));
    const d = Math.hypot(x - e.ax - (e.bx - e.ax) * t, z - e.az - (e.bz - e.az) * t) - e.info.hw;
    if (d < bd) { bd = d; best = e; }
  }
  if (!best) return null;
  const u = best.lineT === 'H' ? x : z; return roadName(best.line, namePart(best.lineT, best.lineIdx, u));
}

// ================================================================================================================================
// STREET ADDRESSES for the new city (same rules as the old city, see game.js "ADDRESS REGISTRY"):
//   * every building has "<number> <street>"; the house numbers of one named street run 1, 2, 3 ... along it with no gaps and no repeats;
//   * the street is the named road the building's front (car park + entrance) faces. Lots behind a service lane take the nearer of the
//     two named roads of their row, so every address is on a road that has a name board and can be searched on the map;
//   * a long road changes its name every 4.2 km (see namePart): each named stretch is numbered from 1 again. Highways keep one name, one numbering.
// Nothing is stored up front: the list of one street is worked out the first time any of its houses is asked about, then cached.
// ================================================================================================================================
export const PART_W = 4200;
export function frontRoad(l) {   // index k of the east-west road (H line) a lot's address is on
  const fz = frontOfLot(l);
  let k = fz < 0 ? (l.b === 0 ? l.k : (l.b < l.nb / 2 ? l.k : l.k + 1)) : (l.b === l.nb - 1 ? l.k + 1 : (l.b < l.nb / 2 ? l.k : l.k + 1));
  if (!lineExists('H', k)) k = k === l.k ? l.k + 1 : l.k;
  return k;
}
export function streetOfCell(l, x) {
  const k = frontRoad(l), hwy = lineInfo('H', k).hwy, part = hwy ? 0 : namePart('H', k, x);
  return { k, part, hwy, name: roadName('H' + k, part), key: 'H' + k + ':' + part };
}
const cellKey = (x, z) => Math.round(x * 10) + ',' + Math.round(z * 10);
const frontCache = new Map();
function frontage(k, part) {   // every building on street (k, part), in house-number order
  const key = 'H' + k + ':' + part; let f = frontCache.get(key); if (f) return f;
  const hwy = lineInfo('H', k).hwy, xa = hwy ? -WORLD_HALF : part * PART_W - WORLD_HALF, xb = hwy ? WORLD_HALF : xa + PART_W;
  const items = [];
  for (const l of lotsInBox(xa - 500, (k - 1) * DZ, xb + 500, (k + 1) * DZ)) {
    if (frontRoad(l) !== k) continue;
    const side = l.k < k ? 0 : 1;   // 0 = lots north of the road, 1 = south of it
    const add = (x, z, cell) => { if (x < xa || x >= xb) return; items.push({ key: cellKey(x, z), x, z, side, cell, lot: l }); };
    if (l.type === 'dealer') add(l.cx, l.cz, null);
    else if (isBuilt(l.type)) for (const c of cellsOf(l)) add(c.x, c.z, c);
  }
  items.sort((a, b) => a.x - b.x || a.side - b.side || a.z - b.z || (a.key < b.key ? -1 : 1));
  f = { k, part, items, num: new Map(items.map((it, i) => [it.key, i + 1])) };
  if (frontCache.size > 120) frontCache.delete(frontCache.keys().next().value);
  frontCache.set(key, f);
  return f;
}
export const streetHouseCount = (k, part) => frontage(k, part).items.length;
export function buildingByNumber(k, part, n) { const f = frontage(k, part); return f.items[n - 1] || null; }

const lotTiles = new Map();
function lotsAround(x, z) {   // lots near a point, cached per 600 x 600 tile
  const tx = Math.floor(x / 600), tz = Math.floor(z / 600), key = tx + ',' + tz; let l = lotTiles.get(key);
  if (!l) { l = lotsInBox(tx * 600 - 450, tz * 600 - 450, tx * 600 + 1050, tz * 600 + 1050); if (lotTiles.size > 60) lotTiles.delete(lotTiles.keys().next().value); lotTiles.set(key, l); }
  return l;
}
// The building (cell of a built lot, or a Grand Garage lot) standing at a world point, with its address. margin = extra reach around the footprint.
export function buildingAt(x, z, margin = 2) {
  if (!onMap(x, z) || inOld(x, z)) return null;
  for (const l of lotsAround(x, z)) {
    if (x < l.x0 - margin || x > l.x1 + margin || z < l.z0 - margin || z > l.z1 + margin) continue;
    if (l.type === 'dealer') return addressOfItem({ x: l.cx, z: l.cz, cell: null, lot: l });
    if (!isBuilt(l.type)) continue;
    for (const c of cellsOf(l)) if (Math.abs(x - c.x) <= (c.w + 4) / 2 + margin && Math.abs(z - c.z) <= (c.d + 4) / 2 + margin) return addressOfItem({ x: c.x, z: c.z, cell: c, lot: l });
  }
  return null;
}
function addressOfItem(it) {
  const st = streetOfCell(it.lot, it.x), f = frontage(st.k, st.part);
  return { number: f.num.get(cellKey(it.x, it.z)) || 1, street: st.name, k: st.k, part: st.part, hwy: st.hwy, houses: f.items.length, x: it.x, z: it.z, cell: it.cell, lot: it.lot, district: districtAt(it.x, it.z) };
}
export const addressOfBuilding = (x, z) => buildingAt(x, z, 0.5);   // exact lookup by a building's own centre

// ------------------------------------------------------------------ every street, for search
// One record per NAMED street: { name, t ('H' | 'V' | 'X' | 'R'), idx, part, hwy, numbered, anchors: [[x, z] ...] } - anchors are points really on that road.
let streetsAll = null;
function edgeCovers(e, t) { return !!e && isPresent(e) && e.pieces.some(p => t >= p.t0 - 1e-6 && t <= p.t1 + 1e-6); }
export function roadExistsAt(t, idx, u) {
  const [x, z] = linePoint(t, idx, u); if (!onMap(x, z)) return false;
  if (t === 'H') { const i = Math.floor((x - idx * SHIFT) / SX), e = makeEdge('H', i, idx); return edgeCovers(e, (x - e.ax) / (e.bx - e.ax)); }
  const k = Math.floor(z / DZ), e = makeEdge(t, idx, k); return edgeCovers(e, (z - e.az) / DZ);
}
export function allStreets() {
  if (streetsAll) return streetsAll;
  const out = [];
  const make = (t, idx, part, u0, u1, step) => {
    const anchors = [];
    for (let u = u0 + step / 2; u < u1; u += step) if (roadExistsAt(t, idx, u)) anchors.push(linePoint(t, idx, u));
    if (!anchors.length) return;
    const info = lineInfo(t, idx);
    out.push({ name: roadName(info.id, part), t, idx, part, hwy: info.hwy, numbered: t === 'H', anchors });
  };
  for (let k = -40; k <= 40; k++) {
    if (!lineExists('H', k)) continue;
    if (lineInfo('H', k).hwy) make('H', k, 0, -WORLD_HALF, WORLD_HALF, 1050);
    else for (let p = 0; p * PART_W < 2 * WORLD_HALF; p++) make('H', k, p, p * PART_W - WORLD_HALF, Math.min(WORLD_HALF, (p + 1) * PART_W - WORLD_HALF), 420);
  }
  for (let i = -70; i <= 70; i++) for (let p = 0; p * 5200 < 2 * WORLD_HALF; p++) make('V', i, p, p * 5200 - WORLD_HALF, Math.min(WORLD_HALF, (p + 1) * 5200 - WORLD_HALF), 420);
  for (let m = -9; m <= 9; m++) if (lineExists('X', m)) make('X', m, 0, -WORLD_HALF, WORLD_HALF, 1050);
  out.push({ name: PERIMETER_NAME, t: 'R', idx: 0, part: 0, hwy: false, numbered: false, anchors: [[RING, 0], [-RING, 0], [0, RING], [0, -RING], [RING, RING], [-RING, RING], [RING, -RING], [-RING, -RING]] });
  streetsAll = out;
  return out;
}
export const PERIMETER_NAME = 'Lagos Perimeter Road';

// ------------------------------------------------------------------ tram LEVEL CROSSINGS and STATIONS (shared by the track builder, the trains, the signals and the old-city lights)
// A crossing = a road of the same level that meets a tram corridor. Everything is computed once per line from the road edges (new city), the ring road, and the old-city avenue grid.
export const OLDROAD = { live: () => false, spacing: 210, half: 24 };   // set by createExpansion: is old-city road (axis, index) open at position q?
export const TRAM_WARN = 6;      // seconds: the road lights go red this long before the tram reaches the crossing
export const TRAM_LEN = 94;      // three cars
const nodeArms = (i, k) => {     // how many present road edges meet grid node (i, k)
  let n = 0;
  for (const [t, ii, kk, atStart] of [['H', i, k, 1], ['H', i - 1, k, 0], ['V', i, k, 1], ['V', i, k - 1, 0]]) {
    const e = makeEdge(t, ii, kk); if (!e.pieces.length || !isPresent(e)) continue;
    if (e.pieces.some(p => atStart ? p.t0 <= 1e-6 : p.t1 >= 1 - 1e-6)) n++;
  }
  return n;
};
export function tramCrossings(L) {
  if (L.cross) return L.cross;
  const out = [], along = L.ax === 'z', c = L.c;
  const add = (px, pz, hw, rdx, rdz, kind, lit, line = null) => {
    const u = along ? pz : px, perp = Math.abs(along ? rdx : rdz); if (perp < 0.3) return;
    if (u < L.a0 + 40 || u > L.a1 - 6) return;
    if (elevOnLine(L.id, px, pz) > 0.1) return;                         // the tram is on a bridge here
    const dk = decksAt(px, pz); if (dk && dk.some(d => d.y >= 1.5 && d.sp.line !== L.id)) return;   // the road is on a bridge / flyover: not a level crossing
    const hu = Math.min(90, hw / perp), prev = out.find(q => Math.abs(q.u - u) < 24);
    if (prev) { prev.hw = Math.max(prev.hw, hw); prev.hu = Math.max(prev.hu, hu); prev.lit = prev.lit || lit; return; }
    out.push({ id: L.id + ':' + Math.round(u), L, u, px, pz, hw, hu, rdx, rdz, perp, kind, lit, line });
  };
  // new city: every present road edge piece that crosses the corridor
  const W = 2400;
  for (let w0 = L.a0; w0 < L.a1; w0 += W) {
    const w1 = Math.min(L.a1, w0 + W), es = along ? edgesInBox(c - 3, w0, c + 3, w1) : edgesInBox(w0, c - 3, w1, c + 3);
    for (const e of es) {
      if (!e.pieces.length || !isPresent(e)) continue;
      const da = along ? e.bx - e.ax : e.bz - e.az; if (Math.abs(da) < 1e-6) continue;
      const t = ((along ? c - e.ax : c - e.az)) / da;
      for (const p of e.pieces) {
        if (t < p.t0 || t > p.t1) continue;
        const px = e.ax + (e.bx - e.ax) * t, pz = e.az + (e.bz - e.az) * t, u = along ? pz : px;
        if (u < w0 || u >= w1) continue;
        if (Math.min((t - p.t0) * e.len, (p.t1 - t) * e.len) < 14) {   // the road's grid node sits ON the corridor: it is a crossing only if the road carries on at both sides (two edges meet there)
          const sx = e.dx * 26, sz = e.dz * 26;
          if (!onRoad(px - sx, pz - sz, 0) || !onRoad(px + sx, pz + sz, 0)) continue;
        }
        const q = riverQuery(px, pz); if (q && q.sd < 30) continue;
        // is a signalised junction (3+ roads) close by on this road?
        let lit = false;
        if (e.t !== 'X') for (const [flag, tt, dist] of [[p.endA, p.t0, (t - p.t0) * e.len], [p.endB, p.t1, (p.t1 - t) * e.len]]) {
          if (dist > 105 || (flag !== null && flag !== undefined) ) continue;
          const i2 = tt === p.t0 ? e.i : (e.t === 'H' ? e.i + 1 : e.i), k2 = tt === p.t0 ? e.k : (e.t === 'V' ? e.k + 1 : e.k);
          if (nodeArms(i2, k2) >= 3) lit = true;
        }
        add(px, pz, e.info.hw, e.dx, e.dz, 'new', lit, e.line);
      }
    }
  }
  // the perimeter collector (ring road)
  for (const s of [-1, 1]) {
    const u = s * RING;
    // v57: where an old-city feeder runs along this tram line into the ring, the ring junction's own lights already stop the road (they go red for the tram): no second road light there
    const feeder = OLDROAD.live(along ? 'x' : 'z', Math.round(c / 210), s * 5170, 8);
    if (along) add(c, u, RING_HALF, 1, 0, 'ring', feeder); else add(u, c, RING_HALF, 0, 1, 'ring', feeder);
  }
  // old city: every open cross avenue (a signalled junction of the old grid, the tram runs straight through it)
  for (let gi = -24; gi <= 24; gi++) {   // v64: the old avenues stand at exact multiples of 210 (the loop used to start at -5180, which put every crossing 70 units off its real junction)
    const g = gi * 210;
    if (along ? OLDROAD.live('z', gi, c, 7) : OLDROAD.live('x', gi, c, 7)) { if (along) add(c, g, OLDROAD.half + tramStripAt(g), 1, 0, 'old', true); else add(g, c, OLDROAD.half + tramStripAt(g), 0, 1, 'old', true); }
  }
  out.sort((a, b) => a.u - b.u);
  L.cross = out; return out;
}
// the crossing nearest to (x, z) within r units (null if none)
export function crossingNear(x, z, r) {
  let best = null, bd = r;
  for (const L of TRAM.LINES) {
    const along = L.ax === 'z', off = Math.abs((along ? x : z) - L.c); if (off > r) continue;
    const u = along ? z : x;
    for (const q of tramCrossings(L)) { if (q.u < u - r) continue; if (q.u > u + r) break; const d = Math.hypot(q.px - x, q.pz - z); if (d < bd) { bd = d; best = q; } }
  }
  return best;
}
// Station centres (u along the line). Every station is a free stretch between crossings (the tram stops only there), on level ground, away from rivers.
export function tramStations(L) {
  if (L.stn) return L.stn;
  const cr = tramCrossings(L), n = L.nst, lo = L.a0 + 80, hi = L.a1 - 80, out = [];
  // v63: a station keeps well clear of every road that crosses the line: the 110-long platform must end at least ~20 units before the crossing road's edge.
  // Tried with the widest clearance first (75 = 55 platform half-length + 20), then 68, then 62 only where a stretch is too short; it never settles on a junction while any clear spot exists within 3000 units.
  const okAt = (s, PLAT) => {
    if (s < lo || s > hi) return false;
    for (const q of cr) if (Math.abs(q.u - s) < q.hu + 2 + PLAT) return false;
    for (const e of [-62, 0, 62]) { const [x, z] = tramPoint(L, s + e); if (elevOnLine(L.id, x, z) > 0.05) return false; const rq = riverQuery(x, z); if (rq && rq.sd < 60) return false; }
    return true;
  };
  let prev = -1e9;
  for (let k = 0; k <= n; k++) {
    const nom = lo + (hi - lo) * k / n; let best = null;
    for (const PLAT of [75, 68, 62]) {
      for (let d = 0; d <= 3000 && best === null; d += 3) for (const sg of d ? [1, -1] : [1]) { const s = nom + sg * d; if (s - prev >= 500 && okAt(s, PLAT)) { best = s; break; } }
      if (best !== null) break;
    }
    if (best === null) best = Math.max(nom, prev + 500);
    out.push(best); prev = best;
  }
  L.stn = out; return out;
}
export const tramStationPoint = (L, k) => tramPoint(L, tramStations(L)[k]);

// ---- new-city traffic lights: ONE timing for the lamps and the buses, on the shared Lagos clock. 40 s cycle (divides the 240 s bus headway),
// two 20 s slots (one per road group): 4 s protected LEFT phase, then main green with the RIGHT bulb, then all red. Values: 0 red, 1 amber, 2 green.
export const SIG_CYCLE = 80;
// 40 s per road group: left 8 s green + 1 s amber, then everything red until 18 so turners clear before oncoming traffic; straight and right 18-31, amber, then red so the last bus clears.
const sigSlot = r => [r < 18 ? 0 : r < 31 ? 2 : r < 33 ? 1 : 0, r < 8 ? 2 : r < 9 ? 1 : 0, r < 18 ? 0 : r < 31 ? 2 : r < 33 ? 1 : 0];   // [main, left, right]
export const sigPhase = t => { t = ((t % SIG_CYCLE) + SIG_CYCLE) % SIG_CYCLE; return t < 40 ? [sigSlot(t), [0, 0, 0]] : [[0, 0, 0], sigSlot(t - 40)]; };
// Approaches that have NO traffic light: Tafawa Balewa Lane, both directions, where it meets Gani Fawehinmi Highway.
// Nothing is drawn there and buses and taxis do not stop there. To put the lights back, empty this function (return false).
// approaches whose light doubled another one facing the same way (rebuild this list if the road layout changes)
const DOUBLE_SIGNALS = new Set([
  "-1050,-5350:RING+RING+FEEDER:0",
  "-1260,-5350:RING+RING+FEEDER:180",
  "-1680,-5350:RING+RING+FEEDER:0",
  "-1890,-5350:RING+RING+FEEDER:180",
  "-2266,-5350:RING+RING+V-1:180",
  "-2310,-5350:RING+RING+FEEDER:0",
  "-2520,-5350:RING+RING+FEEDER:180",
  "-2905,-5350:RING+RING+V-3:180",
  "-2940,-5350:RING+RING+FEEDER:0",
  "-32,-5350:RING+RING+V6:180",
  "-351,-5350:RING+RING+V5:180",
  "-3544,-5350:RING+V-5:180",
  "-4200,-5350:RING+RING+FEEDER:0",
  "-4821,-5350:RING+V-9:180",
  "-5040,-5350:RING+RING+FEEDER:0",
  "-5140,-5350:RING+RING+V-10:180",
  "-5350,-1542:RING+RING+V-15:90",
  "-5350,-2419:RING+RING+V-14:90",
  "-5350,-4173:RING+RING+V-12:250",
  "-5350,-5050:RING+RING+V-11:90",
  "-5350,-665:RING+RING+V-16:90",
  "-5350,0:RING+RING+FEEDER:270",
  "-5350,0:RING+RING+FEEDER:90",
  "-5350,2844:RING+RING+V-20:90",
  "-5350,3721:RING+RING+V-21:90",
  "-5350,4620:RING+RING+FEEDER:90",
  "-5350,5040:RING+RING+FEEDER:270",
  "-5350,5040:RING+RING+FEEDER:90",
  "-630,-5350:RING+RING+FEEDER:180",
  "-989,-5350:RING+RING+V3:180",
  "0,-5350:RING+RING+FEEDER:0",
  "0,-5350:RING+RING+FEEDER:180",
  "3161,-5350:RING+V16:180",
  "3780,-5350:RING+RING+FEEDER:0",
  "4438,-5350:RING+V20:180",
  "5040,-5350:RING+RING+FEEDER:0",
  "5040,-5350:RING+RING+FEEDER:180",
  "5350,-3721:RING+RING+V21:270",
  "5350,-4620:RING+RING+FEEDER:270",
  "5350,-5040:RING+RING+FEEDER:270",
  "5350,-5040:RING+RING+FEEDER:90",
  "5350,0:RING+RING+FEEDER:270",
  "5350,0:RING+RING+FEEDER:90",
  "5350,1542:RING+RING+V15:270",
  "5350,2419:RING+RING+V14:270",
  "5350,5040:RING+RING+FEEDER:270",
  "5360,4200:V12+H10+V12:70",
]);
// one name per approach: junction position, the roads that meet there (two junctions can share a position) and the arm's direction
export const signalKey = (j, a) => Math.round(j.x) + ',' + Math.round(j.z) + ':' + j.arms.map(b => b.line ?? b.seg?.line).join('+') + ':' + (Math.round(Math.atan2(a.dz, a.dx) * 180 / Math.PI) + 360) % 360;
export const unsignalled = (j, a) => (Math.hypot(j.x + 8300.6, j.z) < 30 && Math.abs(a.dx) < 0.9) || DOUBLE_SIGNALS.has(signalKey(j, a));
export const sigOffset = (x, z) => Math.floor(hash(Math.round(x), Math.round(z), 17) * SIG_CYCLE * 4) / 4;
export const sigGroup = (arms, a) => { let d = Math.abs(((a.ang - arms[0].ang) % Math.PI + Math.PI) % Math.PI); if (d > Math.PI / 2) d = Math.PI - d; return d < 0.5 ? 0 : 1; };
