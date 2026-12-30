// How high a bus sits on bridges and flyovers, and how it tips on the ramps.
// A bus is ON a deck when its own route drives onto it from road level and along it; it then stays on it until the deck ends, in whatever lane it is.
// A route that only passes underneath never counts, so a bus can neither sink into a bridge nor drop off one.
export const ENTRY_Y = 1.5;   // a deck can only be joined this low (the foot of its ramp)
export function createDeckRide({ D, U, sampleAt }) {
  const known = new WeakMap(), a = {}, b = {}, CELL = 16;
  const cell = (id, i, j) => id + ',' + i + ',' + j;
  // Where this route is up on a deck: small map squares along its way, each with the direction it drives there. Worked out once per line.
  // The same line may also pass UNDER that deck (another direction there): that does not count.
  function decksDriven(route) {
    let on = known.get(route); if (on) return on;
    known.set(route, on = new Map());
    const N = route.N; let now = new Set();
    for (let k = 0; k < 2 * N; k++) {   // twice round, so a loop that starts half way along a bridge is read correctly
      sampleAt(route, k % N, a);
      const dk = D.decksAt(a.x, a.z); if (!dk) { if (now.size) now = new Set(); continue; }
      sampleAt(route, (k + 2) % N, b);
      const hx = b.x - a.x, hz = b.z - a.z, l = Math.hypot(hx, hz) || 1, next = new Set();
      for (const d of dk) {
        if (d.sp.tram || !(now.has(d.sp.id) || (d.y < ENTRY_Y && Math.abs(hx * d.sp.dx + hz * d.sp.dz) / l > 0.9))) continue;   // joined at the foot of a ramp, then held to the end
        next.add(d.sp.id);
        const key = cell(d.sp.id, Math.floor(a.x / CELL), Math.floor(a.z / CELL)); let q = on.get(key); if (!q) on.set(key, q = []);
        if (!q.some(h => h[0] * hx / l + h[1] * hz / l > 0.995)) q.push([hx / l, hz / l]);
      }
      now = next;
    }
    return on;
  }
  // does the route drive on this deck (from D.decksAt) at (x, z), heading (sn, cs)?
  function rides(on, d, x, z, sn, cs) {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL);
    for (let p = -1; p <= 1; p++) for (let q = -1; q <= 1; q++) if (on.get(cell(d.sp.id, i + p, j + q))?.some(h => h[0] * sn + h[1] * cs > 0.95)) return true;
    return false;
  }
  // road height under a point of a bus on this route
  function heightAt(x, z, yaw, route) {
    let h = 0; const on = decksDriven(route), sn = Math.sin(yaw), cs = Math.cos(yaw);
    for (const d of D.decksAt(x, z) || []) if (d.y > h && !d.sp.tram && (d.y < ENTRY_Y || rides(on, d, x, z, sn, cs))) h = d.y;   // (nobody fits under a deck this low: stand on it)
    return h || -U.depthAt(x, z);
  }
  // Height and slope of the whole bus: it rests on its two axles, and is raised as far as needed for no part of it to go into the road.
  // rear / front = axle positions along the bus (from its centre), half = half its length, skirt = room under the overhanging ends.
  function fit(x, z, yaw, route, { rear, front, half, skirt = 0.6 }, out) {
    const sx = Math.sin(yaw), cz = Math.cos(yaw), at = l => heightAt(x + sx * l, z + cz * l, yaw, route);
    const hr = at(rear), hf = at(front), slope = (hf - hr) / (front - rear), mid = hr - slope * rear;
    let lift = 0;
    for (let k = 0; k <= 8; k++) {
      const l = -half + k * half / 4;
      lift = Math.max(lift, at(l) - (mid + slope * l) - (l < rear || l > front ? skirt : 0));
    }
    out.y = mid + lift; out.slope = slope; return out;
  }
  return { decksDriven, rides, heightAt, fit };
}
