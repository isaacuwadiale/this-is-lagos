// This Is Lagos - EXPANSION graphics toolkit: merged-mesh builder, procedural textures (no image downloads), shared materials + geometry.
import * as THREE from 'three';

// ------------------------------------------------------------------ merged mesh builder (one draw call per material per chunk)
export class MB {
  constructor() { this.p = []; this.n = []; this.c = []; this.u = []; this.i = []; this.l = []; this.hasLat = false; }   // l = aLat: lateral direction * side + half width of painted lines (see render-fixes.js)
  v(x, y, z, nx, ny, nz, r, g, b, u = 0, w = 0) { const k = this.p.length / 3; this.p.push(x, y, z); this.n.push(nx, ny, nz); this.c.push(r, g, b); this.u.push(u, w); this.l.push(0, 0, 0); return k; }
  get empty() { return !this.i.length; }
  // quad from 4 corners [x,y,z] with an outward hint normal; winding fixed automatically. col = [r,g,b]; uv = [[u,v]*4] optional
  quad(a, b, c, d, hint, col, uv, lat) {   // lat (optional) = [[sx, sz, halfWidth] x 4] for corners a, b, c, d: a painted line that render-fixes.js may keep >= 1.6 px wide
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    let P = [a, b, c, d], U = uv ? uv : [[0, 0], [1, 0], [1, 1], [0, 1]];
    let Lt = lat || null;
    if (nx * hint[0] + ny * hint[1] + nz * hint[2] < 0) { P = [a, d, c, b]; U = [U[0], U[3], U[2], U[1]]; if (Lt) Lt = [Lt[0], Lt[3], Lt[2], Lt[1]]; nx = -nx; ny = -ny; nz = -nz; }
    const k = this.v(P[0][0], P[0][1], P[0][2], hint[0], hint[1], hint[2], col[0], col[1], col[2], U[0][0], U[0][1]);
    this.v(P[1][0], P[1][1], P[1][2], hint[0], hint[1], hint[2], col[0], col[1], col[2], U[1][0], U[1][1]);
    this.v(P[2][0], P[2][1], P[2][2], hint[0], hint[1], hint[2], col[0], col[1], col[2], U[2][0], U[2][1]);
    this.v(P[3][0], P[3][1], P[3][2], hint[0], hint[1], hint[2], col[0], col[1], col[2], U[3][0], U[3][1]);
    if (Lt) { this.hasLat = true; for (let q = 0; q < 4; q++) { this.l[(k + q) * 3] = Lt[q][0]; this.l[(k + q) * 3 + 1] = Lt[q][1]; this.l[(k + q) * 3 + 2] = Lt[q][2]; } }
    this.i.push(k, k + 1, k + 2, k, k + 2, k + 3);
  }
  tri(a, b, c, hint, col) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const P = nx * hint[0] + ny * hint[1] + nz * hint[2] < 0 ? [a, c, b] : [a, b, c];
    const k = this.v(P[0][0], P[0][1], P[0][2], hint[0], hint[1], hint[2], col[0], col[1], col[2]);
    this.v(P[1][0], P[1][1], P[1][2], hint[0], hint[1], hint[2], col[0], col[1], col[2]);
    this.v(P[2][0], P[2][1], P[2][2], hint[0], hint[1], hint[2], col[0], col[1], col[2]);
    this.i.push(k, k + 1, k + 2);
  }
  // flat polygon fan (convex or star-shaped around pts[0]) facing up
  fanUp(pts, y, col) { for (let q = 1; q < pts.length - 1; q++) this.tri([pts[0][0], y, pts[0][1]], [pts[q][0], y, pts[q][1]], [pts[q + 1][0], y, pts[q + 1][1]], [0, 1, 0], col); }
  // axis-aligned box. faces: top always, sides optional. uvTile = [tw, th] to emit facade UVs on the sides (u along the face, v by height)
  box(x0, x1, y0, y1, z0, z1, col, opt = {}) {
    const side = opt.sides !== false, top = opt.top !== false, bottom = !!opt.bottom;
    if (top) this.quad([x0, y1, z0], [x1, y1, z0], [x1, y1, z1], [x0, y1, z1], [0, 1, 0], opt.topCol || col);
    if (bottom) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], [0, -1, 0], col);
    if (!side) return;
    const T = opt.tile, uo = opt.uo || 0, vo = opt.vo || 0;
    const faces = [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], [0, 0, 1], x0, x1],
                   [[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], [0, 0, -1], -x1, -x0],
                   [[x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [1, 0, 0], -z1, -z0],
                   [[x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [-1, 0, 0], z0, z1]];
    for (const f of faces) {
      const uv = T ? [[(f[5]) / T[0] + uo, y0 / T[1] + vo], [(f[6]) / T[0] + uo, y0 / T[1] + vo], [(f[6]) / T[0] + uo, y1 / T[1] + vo], [(f[5]) / T[0] + uo, y1 / T[1] + vo]] : null;
      this.quad(f[0], f[1], f[2], f[3], f[4], col, uv);
    }
  }
  // vertical prism with n sides (n >= 3), elliptical radii rx, rz; facade UVs along the perimeter
  prism(cx, cz, rx, rz, y0, y1, n, rot, col, opt = {}) {
    const T = opt.tile, uo = opt.uo || 0, vo = opt.vo || 0, pts = [];
    for (let q = 0; q <= n; q++) { const a = rot + q / n * Math.PI * 2; pts.push([cx + Math.cos(a) * rx, cz + Math.sin(a) * rz, a]); }
    let acc = 0;
    for (let q = 0; q < n; q++) {
      const A = pts[q], B = pts[q + 1], seg = Math.hypot(B[0] - A[0], B[1] - A[1]), am = (A[2] + B[2]) / 2, hint = [Math.cos(am), 0, Math.sin(am)];
      const uA = T ? acc / T[0] + uo : 0, uB = T ? (acc + seg) / T[0] + uo : 1; acc += seg;
      this.quad([A[0], y0, A[1]], [B[0], y0, B[1]], [B[0], y1, B[1]], [A[0], y1, A[1]], hint, col, T ? [[uA, y0 / T[1] + vo], [uB, y0 / T[1] + vo], [uB, y1 / T[1] + vo], [uA, y1 / T[1] + vo]] : null);
    }
    if (opt.top !== false) this.fanUp(pts.slice(0, n).map(p => [p[0], p[1]]), y1, opt.topCol || col);
  }
  // pitched (gable) roof over a box, ridge along x if alongX
  gable(x0, x1, z0, z1, y0, h, col, alongX = true, colB) {
    const cb = colB || col;
    if (alongX) {
      const zm = (z0 + z1) / 2;
      this.quad([x0, y0, z1], [x1, y0, z1], [x1, y0 + h, zm], [x0, y0 + h, zm], [0, 1, 1], col);
      this.quad([x1, y0, z0], [x0, y0, z0], [x0, y0 + h, zm], [x1, y0 + h, zm], [0, 1, -1], cb);
      this.tri([x0, y0, z0], [x0, y0, z1], [x0, y0 + h, zm], [-1, 0, 0], col); this.tri([x1, y0, z1], [x1, y0, z0], [x1, y0 + h, zm], [1, 0, 0], col);
    } else {
      const xm = (x0 + x1) / 2;
      this.quad([x1, y0, z0], [x1, y0, z1], [xm, y0 + h, z1], [xm, y0 + h, z0], [1, 1, 0], col);
      this.quad([x0, y0, z1], [x0, y0, z0], [xm, y0 + h, z0], [xm, y0 + h, z1], [-1, 1, 0], cb);
      this.tri([x0, y0, z1], [x1, y0, z1], [xm, y0 + h, z1], [0, 0, 1], col); this.tri([x1, y0, z0], [x0, y0, z0], [xm, y0 + h, z0], [0, 0, -1], col);
    }
  }
  mesh(material, shadow = false) {
    if (!this.i.length) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(this.u, 2));
    if (this.hasLat || (material && material.userData && material.userData.lat)) g.setAttribute('aLat', new THREE.Float32BufferAttribute(this.l, 3));
    g.setIndex(this.i); g.computeBoundingSphere();
    const m = new THREE.Mesh(g, material); m.matrixAutoUpdate = false; m.updateMatrix(); m.userData.geo = g; return m;
  }
}
export const rgb = hex => [((hex >> 16) & 255) / 255, ((hex >> 8) & 255) / 255, (hex & 255) / 255];
export const tint = (c, f) => [Math.min(1, c[0] * f), Math.min(1, c[1] * f), Math.min(1, c[2] * f)];
export function hsl(h, s, l) { const c = new THREE.Color().setHSL(((h % 1) + 1) % 1, s, l); return [c.r, c.g, c.b]; }

// ------------------------------------------------------------------ procedural textures
function canvas(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
function tex(c, repeat = true) {
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; } t.anisotropy = 2; return t;
}
// facade tile = 4 windows wide x 4 floors high. style table: wall colour, window colour, frame, layout
const FACADES = [
  { wall: '#3d6f8f', win: '#7fb6d6', lit: '#ffe9a8', layout: 'curtain', sp: '#2c556f' },   // 0 blue glass tower
  { wall: '#1f2a33', win: '#506a7c', lit: '#ffdf8a', layout: 'curtain', sp: '#161e25' },   // 1 dark mirror glass
  { wall: '#3f7a6d', win: '#8fcdbd', lit: '#fff0b5', layout: 'curtain', sp: '#2d5b52' },   // 2 green glass
  { wall: '#c9c5ba', win: '#4a5f6e', lit: '#ffe39a', layout: 'ribbon', sp: '#aaa69b' },    // 3 concrete ribbon windows
  { wall: '#efe9dc', win: '#52687a', lit: '#ffd98a', layout: 'punched', sp: '#d7cfbd' },   // 4 white plaster
  { wall: '#a8553f', win: '#37475a', lit: '#ffd27a', layout: 'punched', sp: '#8e4634' },   // 5 brick
  { wall: '#d9c39a', win: '#46576a', lit: '#ffdc94', layout: 'punched', sp: '#c3ab7e' },   // 6 sandstone
  { wall: '#b9bcbd', win: '#40525f', lit: '#ffe29c', layout: 'balcony', sp: '#9a9d9f' },   // 7 grey with balconies
  { wall: '#e4c04c', win: '#3e5163', lit: '#ffdf99', layout: 'punched', sp: '#caa73c' },   // 8 yellow plaster
  { wall: '#8c9aa1', win: '#6a7b84', lit: '#ffe6a6', layout: 'metal', sp: '#74828a' },     // 9 corrugated metal
  { wall: '#2f7d86', win: '#9ad2d6', lit: '#fff0c0', layout: 'spandrel', sp: '#226067' },  // 10 teal glass + spandrels
  { wall: '#e9a7a1', win: '#4a5666', lit: '#ffd88c', layout: 'punched', sp: '#d58b85' },   // 11 pink / pastel house
];
export const FACADE_COUNT = FACADES.length;
function drawFacade(ctx, F, W, H, emissive) {
  const cw = W / 3, ch = H / 4, glass = F.layout === 'curtain' || F.layout === 'spandrel';
  const rect = (x, y, w, h, c) => { ctx.fillStyle = c; ctx.fillRect(x, y, w, h); };
  rect(0, 0, W, H, emissive ? '#000' : F.wall);
  let n = 7; const rnd = () => (n = (n * 16807) % 2147483647) / 2147483647;
  if (!emissive) {   // weathered material: grain, brick / panel joints and rain streaks
    for (let i = 0; i < W * H / 6; i++) rect(rnd() * W, rnd() * H, 1.5, 1.5, rnd() < 0.5 ? 'rgba(0,0,0,.13)' : 'rgba(255,255,255,.09)');
    if (!glass) for (let y = 0; y < H; y += F.wall === '#a8553f' ? 4 : ch / 2) rect(0, y, W, 1, 'rgba(0,0,0,.18)');
    for (let i = 0; i < 14; i++) rect(rnd() * W, rnd() * H, 1 + rnd() * 2, ch * (0.4 + rnd()), 'rgba(30,25,20,.09)');
  }
  for (let r = 0; r < 4; r++) for (let c = 0; c < 3; c++) {
    const x = c * cw + cw * (glass ? 0.04 : 0.24), y = r * ch + ch * (glass ? 0.06 : 0.22), w = cw * (glass ? 0.92 : 0.52), h = ch * (glass ? 0.78 : 0.5);
    const lit = (r * 7 + c * 13 + (r ^ c) * 3) % 5 < 3;
    if (emissive) { if (lit) rect(x, y, w, h, F.lit); continue; }
    rect(x - 2, y - 2, w + 4, h + 4, '#2b2f33');
    const g = ctx.createLinearGradient(x, y, x + w, y + h);
    g.addColorStop(0, '#a9bfce'); g.addColorStop(0.35, F.win); g.addColorStop(0.7, '#1b2630'); g.addColorStop(1, F.win);
    rect(x, y, w, h, g);
    rect(x + w / 2 - 1, y, 1.5, h, '#3a4046');
    if (!glass) { rect(x - 4, y + h + 2, w + 8, 3, '#cfcabd'); rect(x - 4, y + h + 5, w + 8, 3, 'rgba(0,0,0,.35)'); }
    else rect(c * cw, r * ch + ch * 0.88, cw, ch * 0.12, F.sp);
  }
}
export function makeFacadeTextures(mobile) {
  const W = mobile ? 128 : 256, H = mobile ? 128 : 256, out = [];
  for (const F of FACADES) {
    const c = canvas(W, H), e = canvas(W, H);
    drawFacade(c.getContext('2d'), F, W, H, false); drawFacade(e.getContext('2d'), F, W, H, true);
    out.push({ map: tex(c), emi: tex(e) });
  }
  return out;
}
export function makeWaterTexture() {
  const c = canvas(128, 128), ctx = c.getContext('2d');
  ctx.fillStyle = '#9aa7ab'; ctx.fillRect(0, 0, 128, 128);
  for (let n = 0; n < 90; n++) {   // soft wave streaks, tileable (drawn with wrap-around copies)
    const x = Math.random() * 128, y = Math.random() * 128, w = 10 + Math.random() * 26, a = 0.05 + Math.random() * 0.12, light = Math.random() < 0.5;
    ctx.fillStyle = light ? `rgba(255,255,255,${a})` : `rgba(40,60,70,${a})`;
    for (const ox of [-128, 0, 128]) for (const oy of [-128, 0, 128]) { ctx.beginPath(); ctx.ellipse(x + ox, y + oy, w, 2 + Math.random() * 2, 0.2, 0, 6.3); ctx.fill(); }
  }
  const t = tex(c); return t;
}
// sign atlas: 4 x 4 cells of 64 px
export const SIGN_CELLS = { s30: 0, s40: 1, s50: 2, s60: 3, s70: 4, s80: 5, s90: 6, s100: 7, warn: 8, ped: 9, bus: 10, noentry: 11, stop: 12, junction: 13, merge: 14, hospital: 15 };
export function makeSignAtlas() {
  const c = canvas(256, 256), x = c.getContext('2d'); x.clearRect(0, 0, 256, 256);
  const cell = i => [(i % 4) * 64, Math.floor(i / 4) * 64];
  for (const sp of [30, 40, 50, 60, 70, 80, 90, 100]) {
    const [ox, oy] = cell(SIGN_CELLS['s' + sp]); x.fillStyle = '#fff'; x.beginPath(); x.arc(ox + 32, oy + 32, 29, 0, 6.3); x.fill();
    x.strokeStyle = '#d4202a'; x.lineWidth = 6; x.stroke(); x.fillStyle = '#111'; x.font = `bold ${sp >= 100 ? 24 : 28}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(String(sp), ox + 32, oy + 34);
  }
  const tri = (i, glyph) => { const [ox, oy] = cell(i); x.fillStyle = '#fff'; x.strokeStyle = '#d4202a'; x.lineWidth = 6; x.beginPath(); x.moveTo(ox + 32, oy + 6); x.lineTo(ox + 58, oy + 54); x.lineTo(ox + 6, oy + 54); x.closePath(); x.fill(); x.stroke(); x.fillStyle = '#111'; x.font = 'bold 26px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(glyph, ox + 32, oy + 40); };
  tri(SIGN_CELLS.warn, '!'); tri(SIGN_CELLS.junction, '+'); tri(SIGN_CELLS.merge, 'Y');
  const sq = (i, bg, fg, glyph, size = 30) => { const [ox, oy] = cell(i); x.fillStyle = bg; x.fillRect(ox + 4, oy + 4, 56, 56); x.strokeStyle = '#fff'; x.lineWidth = 3; x.strokeRect(ox + 6, oy + 6, 52, 52); x.fillStyle = fg; x.font = `bold ${size}px sans-serif`; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(glyph, ox + 32, oy + 34); };
  sq(SIGN_CELLS.ped, '#1c5fb8', '#fff', '', 30);
  { const [ox, oy] = cell(SIGN_CELLS.ped); x.fillStyle = x.strokeStyle = '#fff'; x.lineCap = x.lineJoin = 'round'; x.lineWidth = 5;   // white pedestrian pictogram on blue (no emoji colours)
    x.beginPath(); x.arc(ox + 34, oy + 16, 5.5, 0, 6.3); x.fill();
    x.beginPath(); x.moveTo(ox + 34, oy + 24); x.lineTo(ox + 30, oy + 40); x.moveTo(ox + 34, oy + 26); x.lineTo(ox + 42, oy + 34); x.moveTo(ox + 33, oy + 28); x.lineTo(ox + 25, oy + 35);
    x.moveTo(ox + 30, oy + 40); x.lineTo(ox + 38, oy + 49); x.lineTo(ox + 40, oy + 55); x.moveTo(ox + 30, oy + 40); x.lineTo(ox + 24, oy + 49); x.lineTo(ox + 20, oy + 55); x.stroke(); } sq(SIGN_CELLS.bus, '#1c5fb8', '#fff', 'BUS', 20); sq(SIGN_CELLS.hospital, '#1c5fb8', '#fff', 'H', 34);
  { const [ox, oy] = cell(SIGN_CELLS.noentry); x.fillStyle = '#d4202a'; x.beginPath(); x.arc(ox + 32, oy + 32, 29, 0, 6.3); x.fill(); x.fillStyle = '#fff'; x.fillRect(ox + 12, oy + 26, 40, 12); }
  { const [ox, oy] = cell(SIGN_CELLS.stop); x.fillStyle = '#d4202a'; x.beginPath(); for (let q = 0; q < 8; q++) { const a = Math.PI / 8 + q * Math.PI / 4; x.lineTo(ox + 32 + Math.cos(a) * 30, oy + 32 + Math.sin(a) * 30); } x.closePath(); x.fill(); x.fillStyle = '#fff'; x.font = 'bold 17px sans-serif'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText('STOP', ox + 32, oy + 34); }
  const t = tex(c, false); t.colorSpace = THREE.SRGBColorSpace; return t;
}
export function signCellGeo(cellIdx, w, h) {
  const g = new THREE.PlaneGeometry(w, h), uv = g.attributes.uv, ox = (cellIdx % 4) / 4, oy = 1 - (Math.floor(cellIdx / 4) + 1) / 4;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, ox + uv.getX(i) / 4, oy + uv.getY(i) / 4);
  return g;
}
// name board texture (street name, white on green or blue)
export function nameTexture(text, kind) {
  const c = canvas(512, 96), x = c.getContext('2d');
  const bg = kind === 'hwy' ? '#0b6b3a' : '#1f5fa8';
  x.fillStyle = bg; x.fillRect(0, 0, 512, 96); x.strokeStyle = '#fff'; x.lineWidth = 6; x.strokeRect(5, 5, 502, 86);
  let fs = 46; x.font = `bold ${fs}px sans-serif`; while (x.measureText(text).width > 470 && fs > 18) { fs -= 2; x.font = `bold ${fs}px sans-serif`; }
  x.fillStyle = '#fff'; x.textAlign = 'center'; x.textBaseline = 'middle'; x.fillText(text, 256, 50);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 2; return t;
}

// ------------------------------------------------------------------ shared geometry
export function boxBase() { const g = new THREE.BoxGeometry(1, 1, 1); g.translate(0, 0.5, 0); return g; }
export function makeTreeGeos() {
  // Richer vegetation (all vertex-coloured, instanced): broadleaf tree with flared roots, branching limbs and a layered crown of many leaf clumps;
  // coconut-style palm with a curved ringed trunk, drooping fronds and a nut cluster; bushes; flower clumps and flowering shrubs in several colours.
  const parts = (list) => {
    const pos = [], nor = [], col = [], idx = [];
    for (const g of list) {
      const base = pos.length / 3, p = g.geo.attributes.position;
      g.geo.applyMatrix4(g.m);
      for (let i = 0; i < p.count; i++) { pos.push(p.getX(i), p.getY(i), p.getZ(i)); const nn = g.geo.attributes.normal; nor.push(nn.getX(i), nn.getY(i), nn.getZ(i)); col.push(g.c[0], g.c[1], g.c[2]); }
      const ix = g.geo.index; if (ix) for (let i = 0; i < ix.count; i++) idx.push(base + ix.getX(i)); else for (let i = 0; i < p.count; i++) idx.push(base + i);
    }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); geo.setIndex(idx); return geo;
  };
  const V = (x, y, z) => new THREE.Vector3(x, y, z), Q = (rx, ry, rz) => new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz));
  const M = (x, y, z, sx = 1, sy = 1, sz = 1, rx = 0, rz = 0, ry = 0) => new THREE.Matrix4().compose(V(x, y, z), Q(rx, ry, rz), V(sx, sy, sz));
  const ico = () => new THREE.IcosahedronGeometry(1, 0);
  const shade = (c, k) => [c[0] * k, c[1] * k, c[2] * k];
  const bark = [0.33, 0.24, 0.17], barkLt = [0.42, 0.32, 0.23];
  // a limb from (x0,y0,z0) to (x1,y1,z1)
  const limb = (x0, y0, z0, x1, y1, z1, r0, r1, c) => {
    const dx = x1 - x0, dy = y1 - y0, dz = z1 - z0, L = Math.hypot(dx, dy, dz), q = new THREE.Quaternion().setFromUnitVectors(V(0, 1, 0), V(dx / L, dy / L, dz / L));
    return { geo: new THREE.CylinderGeometry(r1, r0, L, 5), m: new THREE.Matrix4().compose(V((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2), q, V(1, 1, 1)), c };
  };
  // ---- broadleaf shade tree (rain-tree / mango style): ~11 units tall, wide layered crown
  const greens = [[0.16, 0.40, 0.15], [0.21, 0.48, 0.18], [0.27, 0.55, 0.21], [0.19, 0.44, 0.17], [0.33, 0.60, 0.24], [0.24, 0.50, 0.19]];
  const broadList = [
    { geo: new THREE.CylinderGeometry(0.5, 0.95, 1.4, 7), m: M(0, 0.7, 0), c: shade(bark, 0.9) },                 // root flare
    { geo: new THREE.CylinderGeometry(0.42, 0.62, 5.6, 7), m: M(0, 3.9, 0), c: bark },                             // trunk
    limb(0, 5.8, 0, 2.7, 8.4, 1.1, 0.3, 0.14, barkLt), limb(0, 5.6, 0, -2.5, 8.1, -1.4, 0.3, 0.14, bark), limb(0, 6.2, 0, 0.4, 9.0, -2.6, 0.25, 0.12, barkLt), limb(0, 6.0, 0, -0.9, 8.6, 2.5, 0.25, 0.12, bark),
  ];
  const clumps = [[0, 10.2, 0, 3.6, 2.6], [3.2, 8.9, 1.5, 2.9, 2.2], [-3.0, 9.0, -1.8, 3.0, 2.3], [0.6, 9.4, -3.4, 2.7, 2.1], [-1.3, 9.2, 3.3, 2.8, 2.1], [2.3, 11.1, -0.9, 2.4, 1.8], [-2.1, 11.0, 0.8, 2.5, 1.9], [4.2, 8.0, -1.0, 2.0, 1.6], [-4.3, 7.9, 0.9, 2.1, 1.6], [0, 12.0, 0.2, 1.9, 1.4]];
  clumps.forEach((q, i) => broadList.push({ geo: ico(), m: M(q[0], q[1], q[2], q[3], q[4], q[3] * 0.95, 0.2 * (i % 3), 0.15 * (i % 4), i), c: greens[i % greens.length] }));
  const broad = parts(broadList);
  // ---- palm: curved, ringed trunk with a swelling base, 11 drooping fronds, a cluster of nuts
  const palmList = []; const H = 13.5, N = 7; let prev = [0, 0, 0];
  for (let i = 1; i <= N; i++) {
    const t = i / N, cur = [Math.sin(t * 1.6) * 0.9, H * t, Math.sin(t * 2.4) * 0.35];
    palmList.push(limb(prev[0], prev[1], prev[2], cur[0], cur[1], cur[2], 0.62 - 0.26 * (i - 1) / N + (i === 1 ? 0.18 : 0), 0.62 - 0.26 * i / N, i % 2 ? [0.5, 0.42, 0.33] : [0.42, 0.34, 0.26]));
    prev = cur;
  }
  const top = prev;
  palmList.push({ geo: ico(), m: M(top[0], top[1] + 0.1, top[2], 0.75, 0.55, 0.75), c: [0.35, 0.45, 0.2] });   // crown shaft
  for (const [nx, nz] of [[0.5, 0.3], [-0.4, 0.5], [0.1, -0.6]]) palmList.push({ geo: ico(), m: M(top[0] + nx, top[1] - 0.45, top[2] + nz, 0.42, 0.42, 0.42), c: [0.33, 0.45, 0.15] });
  const FR = 11;
  for (let f = 0; f < FR; f++) {   // each frond: 3 drooping segments + leaflet blade, thinning to the tip
    const a = f / FR * Math.PI * 2 + (f % 2) * 0.17, ca = Math.cos(a), sa = Math.sin(a), up = f % 3 === 0 ? 0.75 : f % 3 === 1 ? 0.4 : 0.1;
    let px = top[0], py = top[1] + 0.2, pz = top[2];
    for (let j = 0; j < 3; j++) {
      const L = 2.3 - j * 0.15, pitch = up - j * 0.6, dxz = Math.cos(pitch) * L, nx = px + ca * dxz, ny = py + Math.sin(pitch) * L, nz = pz + sa * dxz;
      palmList.push(limb(px, py, pz, nx, ny, nz, 0.1, 0.07, [0.4, 0.46, 0.2]));
      const w = 1.25 - j * 0.28, lc = j === 0 ? [0.2, 0.46, 0.17] : j === 1 ? [0.25, 0.54, 0.2] : [0.32, 0.6, 0.24];
      palmList.push({ geo: new THREE.BoxGeometry(L * 0.98, 0.06, w), m: new THREE.Matrix4().compose(V((px + nx) / 2, (py + ny) / 2 - 0.12, (pz + nz) / 2), Q(0, -a, pitch + 0.45 * (j + 1) * 0.0), V(1, 1, 1)), c: lc });
      px = nx; py = ny; pz = nz;
    }
  }
  const palm = parts(palmList);
  // ---- bush: dense mound of 5 clumps
  const bush = parts([[0, 1.0, 0, 2.2, 1.5, 0, [0.2, 0.46, 0.17]], [1.6, 0.8, 0.7, 1.5, 1.1, 1, [0.27, 0.54, 0.21]], [-1.5, 0.8, -0.5, 1.6, 1.2, 2, [0.18, 0.42, 0.16]], [0.3, 0.7, -1.5, 1.4, 1.0, 3, [0.3, 0.58, 0.23]], [-0.4, 1.5, 0.5, 1.4, 1.0, 4, [0.33, 0.6, 0.25]]]
    .map(q => ({ geo: ico(), m: M(q[0], q[1], q[2], q[3], q[4], q[3], 0.2 * q[5], 0.2 * q[5], q[5]), c: q[6] })));
  // ---- flower clump: 7 stems with blossoms and a leafy base
  const flowerClump = (petal, centre, seed) => {
    const L = [{ geo: ico(), m: M(0, 0.28, 0, 1.15, 0.45, 1.15), c: [0.2, 0.46, 0.17] }, { geo: ico(), m: M(0.5, 0.22, 0.3, 0.7, 0.32, 0.7), c: [0.27, 0.55, 0.2] }];
    for (let i = 0; i < 8; i++) {
      const a = (i + seed) * 2.399, r = 0.15 + 0.7 * ((i * 0.618 + seed * 0.37) % 1), h = 0.8 + 0.7 * (((i * 0.37 + seed * 0.53) % 1)), bx = Math.cos(a) * r, bz = Math.sin(a) * r;
      L.push(limb(bx * 0.4, 0.2, bz * 0.4, bx, h, bz, 0.06, 0.04, [0.22, 0.5, 0.18]));
      L.push({ geo: new THREE.OctahedronGeometry(0.27, 0), m: M(bx, h + 0.1, bz, 1, 0.55, 1), c: petal });
      L.push({ geo: ico(), m: M(bx, h + 0.2, bz, 0.1, 0.1, 0.1), c: centre });
    }
    return parts(L);
  };
  const flowers = [
    flowerClump([0.93, 0.18, 0.2], [0.98, 0.85, 0.2], 1),    // red
    flowerClump([0.98, 0.8, 0.12], [0.6, 0.35, 0.1], 2),     // yellow
    flowerClump([0.95, 0.5, 0.72], [0.98, 0.9, 0.3], 3),     // pink
    flowerClump([0.96, 0.96, 0.92], [0.95, 0.75, 0.15], 4),  // white
    flowerClump([0.98, 0.52, 0.12], [0.5, 0.25, 0.1], 5),    // orange
    flowerClump([0.62, 0.35, 0.85], [0.98, 0.9, 0.4], 6),    // purple
  ];
  // ---- flowering shrubs (bougainvillea / hibiscus / ixora style): a bush covered in blossom
  const bloomShrub = (petal, seed) => {
    const L = [[0, 1.1, 0, 2.1, 1.5, [0.2, 0.46, 0.17]], [1.4, 0.9, 0.6, 1.5, 1.1, [0.25, 0.52, 0.2]], [-1.3, 0.9, -0.5, 1.5, 1.1, [0.18, 0.42, 0.16]]].map((q, i) => ({ geo: ico(), m: M(q[0], q[1], q[2], q[3], q[4], q[3], 0.2 * i, 0.2 * i, i), c: q[5] }));
    for (let i = 0; i < 22; i++) {
      const a = (i + seed) * 2.399, e = 0.25 + 0.95 * ((i * 0.381 + seed * 0.29) % 1), r = 2.0 * Math.cos(e * 0.9) , x = Math.cos(a) * r, z = Math.sin(a) * r, y = 1.0 + 1.6 * Math.sin(e);
      L.push({ geo: new THREE.OctahedronGeometry(0.34, 0), m: M(x, y, z, 1, 0.7, 1, i, i * 0.5, i), c: i % 5 === 0 ? shade(petal, 0.82) : petal });
    }
    return parts(L);
  };
  const bloom = [bloomShrub([0.9, 0.2, 0.55], 1), bloomShrub([0.98, 0.45, 0.15], 2), bloomShrub([0.96, 0.95, 0.9], 3), bloomShrub([0.93, 0.15, 0.18], 4)];
  return { broad, palm, bush, flowers, bloom };
}
