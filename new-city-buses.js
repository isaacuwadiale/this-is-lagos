// New-city bus lines. Same buses and timetable engine as the old city; only the road geometry differs.
import * as D from './expansion-data.js';
import { shelterStops } from './expansion-roads.js';
import { HEADWAY, baseFit, resolveFit, simulate, countClashes, shelterList, addShelters } from './bus-planner.js';

// end points [x1, z1, x2, z2] (both in the new city), colour name, colour
const LINES = [
  [-15000, 0, 15000, 0, 'Green', 0x1e8e3e], [-15000, -3360, 15000, -3360, 'Light Green', 0x8bd66b],
  [-15000, 3360, 15000, 3360, 'Blue', 0x1a53c6], [0, -15000, -13440, 6720, 'Light Blue', 0x6ec6f5],
  [3360, -15000, 13440, 6720, 'Very Dark Green', 0x0b3d20], [-3360, -15000, -10080, 10080, 'Navy', 0x0d1f5c],
  [-15000, -10080, 15000, -10080, 'Teal', 0x0f8b8d], [-10080, -15000, -10080, 13440, 'Mint', 0x66e0b0],
  [10080, -15000, 10080, 13440, 'Sky Blue', 0x35a7ff], [-15000, -6720, 15000, -6720, 'Lime', 0xb5e61d],
  [-15000, -13440, 15000, -13440, 'Royal Blue', 0x4361ee], [-6720, -15000, -6720, 13440, 'Forest Green', 0x2d6a4f]
];
const wait = () => new Promise(r => setTimeout(r, 15));

function geometry(ctx, road) {   // out on the right-hand lane, turn round, back on the other side
  const side = pts => pts.map((p, i) => {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)], l = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    const off = ctx.halfAt(p[0], p[1]) - 6;
    return [p[0] - (b[1] - a[1]) / l * off, p[1] + (b[0] - a[0]) / l * off];
  });
  const dense = [];
  for (let i = 1; i < road.length; i++) { const a = road[i - 1], b = road[i], n = Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 20); for (let k = 0; k < n; k++) dense.push([a[0] + (b[0] - a[0]) * k / n, a[1] + (b[1] - a[1]) * k / n]); }
  dense.push(road[road.length - 1]);
  const loop = side(dense).concat(side(dense.slice().reverse())); loop.push(loop[0]);
  const cum = [0]; for (let i = 1; i < loop.length; i++) cum.push(cum[i - 1] + Math.hypot(loop[i][0] - loop[i - 1][0], loop[i][1] - loop[i - 1][1]));
  const L = cum[cum.length - 1], N = Math.round(L / 4), ds = L / N, X = new Float32Array(N), Z = new Float32Array(N);
  for (let k = 0, p = 0; k < N; k++) { const s = k * ds; while (p < cum.length - 2 && cum[p + 1] < s) p++; const f = (s - cum[p]) / (cum[p + 1] - cum[p] || 1); X[k] = loop[p][0] + (loop[p + 1][0] - loop[p][0]) * f; Z[k] = loop[p][1] + (loop[p + 1][1] - loop[p][1]) * f; }
  return { rs: { X, Z, N, ds }, L, dense };
}

async function shelters(ctx, dense, cache) {
  const out = [], keys = new Set();
  for (const [x, z] of dense) {
    if (Math.max(Math.abs(x), Math.abs(z)) <= D.OLD_HALF) { const s = ctx.oldStop(x, z); if (s) out.push(s); continue; }
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) keys.add((Math.floor(x / D.CS) + i) + ',' + (Math.floor(z / D.CS) + j));
  }
  let n = 0;
  for (const k of keys) {
    if (!cache.has(k)) { const found = []; for (const s of D.network(...k.split(',').map(Number)).segs) for (const q of shelterStops(s)) { const x = s.ax + s.dx * q.shel, z = s.az + s.dz * q.shel; found.push({ x, z, dx: s.dx, dz: s.dz, axis: 'n', gi: Math.round(x), c: Math.round(z) }); } cache.set(k, found); }
    out.push(...cache.get(k)); if (++n % 8 === 0) await wait();
  }
  return out;
}

function stopsOnLoop({ rs: { X, Z, N, ds }, L }, list) {
  const stops = [];
  for (const q of list) for (const dir of [0, 1]) {
    let best = -1, bd = 70;
    for (let k = dir ? N >> 1 : 0, e = dir ? N : N >> 1; k < e; k++) { const d = Math.hypot(X[k] - q.x, Z[k] - q.z); if (d < bd) { const j = (k + 1) % N; if (Math.abs((X[j] - X[k]) * q.dx + (Z[j] - Z[k]) * q.dz) > 0.9 * ds) { bd = d; best = k; } } }
    if (best >= 0) stops.push({ rel: best * ds, axis: q.axis, gi: q.gi, c: q.c, dir });
  }
  stops.sort((a, b) => a.rel - b.rel);
  const kept = stops.filter((s, i) => !i || s.rel - stops[i - 1].rel > 60), s0 = kept[0]?.rel;
  for (const s of kept) { s.rel -= s0; s.s = s.rel; }
  return { stops: kept, s0, L };
}

export async function buildNewCityLines(bus, ctx) {
  const registry = new Map(), cache = new Map();
  for (const r of bus.routes.values()) addShelters(registry, shelterList(r));
  let id = 500;
  for (const [x1, z1, x2, z2, colorName, color] of LINES) {
    try {
      const road = ctx.path(x1, z1, x2, z2); if (!road) { console.warn('[NEW BUS] no road', colorName); continue; }
      await wait();
      const g = geometry(ctx, road), { stops, s0 } = stopsOnLoop(g, await shelters(ctx, g.dense, cache));
      if (!stops.length) continue;
      const { X, Z, N, ds } = g.rs, ind = new Uint8Array(N), turns = [];
      for (let k = 0; k < N; k++) {   // corners: slow down and signal
        const h = j => Math.atan2(X[(k + j + 1 + N) % N] - X[(k + j + N) % N], Z[(k + j + 1 + N) % N] - Z[(k + j + N) % N]);
        const a = Math.atan2(Math.sin(h(6) - h(-6)), Math.cos(h(6) - h(-6))); if (Math.abs(a) < 0.5) continue;
        ind[k] = a > 0 ? 1 : 2; const rel = (k * ds - s0 + g.L) % g.L; turns.push({ rE: rel, rX: rel + ds, turn: a > 0 ? 'L' : 'R', v: Math.abs(a) > 2 ? 11 : 16 });
      }
      const P = { rs: g.rs, s0, L: g.L, stops, holds: [], passes: [], ind, turns };
      const lap = simulate(null, P, 40, 1e5, 0, false).L, fleet = Math.ceil((lap + 180) / HEADWAY);
      if (!(fleet <= 50)) { console.warn('[NEW BUS] too long', colorName, fleet); continue; }
      const spec = { id, name: 'BUS ' + id, color, fleet }, base = baseFit(spec, null, [], P, 150);
      const phases = [...Array(HEADWAY).keys()].map(p => [countClashes(stops, base.arr, p, registry), p]).sort((a, b) => a[0] - b[0]);
      let route = null;
      for (const [, p] of phases.slice(0, 6)) { route = resolveFit(base, registry, p); await wait(); if (route) break; }
      if (!route) {   // no clash-free timing found: run it at the best phase and report it
        const p = phases[0][1], r = simulate(null, P, base.vc, base.T, 0, true, base.h);
        console.warn('[NEW BUS] ' + spec.name + ' has ' + phases[0][0] + ' shared-shelter overlaps');
        route = { ...spec, phase: p, T: base.T, L: g.L, ...g.rs, s0, stops, holds: [], passes: [], ind, S: r.S, V: r.V, F: r.F, D: r.D, arr: r.arr };
      }
      const names = [stops[0], stops.filter(s => !s.dir).pop()].map(s => { const k = Math.floor(((s.rel + s0) % g.L) / ds) % N; return ctx.streetAt(X[k], Z[k]); });
      Object.assign(route, { newCity: true, turnRel: g.L / 2 - s0, farStop: -1, ends: names });
      addShelters(registry, shelterList(route));
      bus.addRoute(route, { colorName, color, color2: color }); id++;
      ctx.onAdded();
    } catch (e) { console.error('[NEW BUS]', colorName, e); }
  }
}
