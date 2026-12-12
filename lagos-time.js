// THIS IS LAGOS - real Nigerian time (Africa/Lagos, WAT = UTC+1, no daylight saving).
//
// ONE rule for the whole game: game time IS Lagos time.
//   * 7 pm in Lagos is 7 pm in the game, 3 minutes in Lagos are 3 minutes in the game.
//   * Night in the game is night over Lagos (the real sun for Lagos, computed from the date), never a fast fake day.
//   * Traffic lights, BRT buses, the journey planner, arrival times and the on-screen clock all read nowMs() / nowSec() from here.
//
// nowMs() is the device clock corrected by an internet time server (millisecond precision) so every player - whatever their phone says -
// reads the same instant, and so sees the same buses in the same place. If no server can be reached the device clock is used.

export const LAGOS_TZ = 'Africa/Lagos';
export const LAGOS_OFFSET_S = 3600;                    // WAT = UTC+1 all year
export const LAGOS_LAT = 6.5244, LAGOS_LON = 3.3792;   // for the sun

let offsetMs = 0;                                      // true time - device time
const info = { source: 'device clock', rttMs: null, at: 0, synced: false, offsetMs: 0 };

export const nowMs = () => Date.now() + offsetMs;
export const nowSec = () => (Date.now() + offsetMs) / 1000;
export const syncInfo = () => ({ ...info, offsetMs });
/** test hook: pretend the clock is off by this many ms (used by the unit tests only) */
export function _setOffset(ms) { offsetMs = ms; }

const DAY = 86400;
const mod = (a, n) => ((a % n) + n) % n;

/** seconds since midnight in Lagos (0 <= x < 86400), with fractions */
export const lagosSecondsOfDay = (ms = nowMs()) => mod(ms / 1000 + LAGOS_OFFSET_S, DAY);
/** minutes since midnight in Lagos (0 <= x < 1440), with fractions */
export const lagosMinutesOfDay = (ms = nowMs()) => lagosSecondsOfDay(ms) / 60;
/** which Lagos calendar day (whole days since 1970-01-01 in Lagos) */
export const lagosDayNumber = (ms = nowMs()) => Math.floor((ms / 1000 + LAGOS_OFFSET_S) / DAY);

const p2 = n => String(n).padStart(2, '0');
/** "07:05" or "07:05:09" (24 hours) */
export function fmt24(ms = nowMs(), seconds = false) {
  const s = Math.floor(lagosSecondsOfDay(ms)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return p2(h) + ':' + p2(m) + (seconds ? ':' + p2(sec) : '');
}
/** "3:04 PM" or "3:04:09 PM" - the way Nigerians read the clock */
export function fmt12(ms = nowMs(), seconds = false) {
  const s = Math.floor(lagosSecondsOfDay(ms)), h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
  return ((h % 12) || 12) + ':' + p2(m) + (seconds ? ':' + p2(sec) : '') + ' ' + (h < 12 ? 'AM' : 'PM');
}
/** "in 2 min 10 s", "now", "3 min ago" */
export function fmtIn(sec) {
  const a = Math.abs(Math.round(sec)), m = Math.floor(a / 60), s = a % 60;
  if (a < 3) return 'now';
  const t = m ? (m >= 60 ? Math.floor(m / 60) + ' h ' + (m % 60) + ' min' : m + ' min' + (a < 600 && s ? ' ' + s + ' s' : '')) : a + ' s';
  return sec < 0 ? t + ' ago' : 'in ' + t;
}

// ---------------------------------------------------------------- the real sun over Lagos (NOAA / Meeus low-precision formulae, good to about a minute)
const RAD = Math.PI / 180;
/** sun elevation above the horizon over Lagos, in degrees (negative = below the horizon) */
export function sunElevation(ms = nowMs()) {
  const n = ms / 86400000 + 2440587.5 - 2451545.0;                    // days since J2000
  const L = mod(280.460 + 0.9856474 * n, 360), g = mod(357.528 + 0.9856003 * n, 360) * RAD;
  const lam = (L + 1.915 * Math.sin(g) + 0.020 * Math.sin(2 * g)) * RAD, eps = (23.439 - 0.0000004 * n) * RAD;
  const dec = Math.asin(Math.sin(eps) * Math.sin(lam)), ra = Math.atan2(Math.cos(eps) * Math.sin(lam), Math.cos(lam));
  const gmst = mod(18.697374558 + 24.06570982441908 * n, 24), ha = (gmst * 15 + LAGOS_LON) * RAD - ra, lat = LAGOS_LAT * RAD;
  return Math.asin(Math.sin(lat) * Math.sin(dec) + Math.cos(lat) * Math.cos(dec) * Math.cos(ha)) / RAD;
}
/** 0 at night ... 1 with the sun overhead. Same shape the old fast day used (sin of the sun's height), so the lighting keeps its look. */
export const daylight = (ms = nowMs()) => Math.max(0, Math.sin(sunElevation(ms) * RAD));
/** is it night over Lagos right now? (sun more than 3 degrees below the horizon: past the end of dusk's brightest part) */
export const isNight = (ms = nowMs()) => sunElevation(ms) < -3;
/** the part of the day, for the HUD */
export function dayPart(ms = nowMs()) {
  if (isNight(ms)) return 'Night';
  const h = lagosMinutesOfDay(ms) / 60;
  return h < 12 ? 'Morning' : h < 17 ? 'Afternoon' : 'Evening';
}
/** sunrise / sunset of the Lagos day that contains `ms`, as epoch ms (scans minute by minute; used for the info line and the tests) */
export function sunTimes(ms = nowMs()) {
  const start = (lagosDayNumber(ms) * DAY - LAGOS_OFFSET_S) * 1000;
  let rise = null, set = null, prev = sunElevation(start) + 0.833;   // 0.833 deg = atmospheric refraction + the sun's radius: that is what 'sunrise' means
  for (let k = 1; k <= 1440; k++) {
    const t = start + k * 60000, e = sunElevation(t) + 0.833;
    if (prev < 0 && e >= 0 && rise === null) rise = t;
    if (prev >= 0 && e < 0 && set === null) set = t;
    prev = e;
  }
  return { rise, set };
}

// ---------------------------------------------------------------- keeping the clock true
// 1) a time API with millisecond precision, best of 3 by round-trip time; 2) the web server's Date header (whole seconds, so several samples are
// taken and the moment the header second flips is used); 3) the device clock. Re-checked every 10 minutes (changes under 150 ms are ignored so
// network jitter never makes buses twitch).
async function fromTimeApi(url, parse) {
  let best = null;
  for (let k = 0; k < 3; k++) {
    const t0 = Date.now(), r = await fetch(url, { cache: 'no-store' }), t1 = Date.now();
    if (!r.ok) throw new Error('time api ' + r.status);
    const server = parse(await r.json()), rtt = t1 - t0;
    if (!Number.isFinite(server)) throw new Error('bad time');
    if (!best || rtt < best.rtt) best = { off: server + rtt / 2 - t1, rtt };
  }
  return best;
}
async function fromHeader() {
  const url = location.href.split('#')[0];
  let best = null;
  for (let k = 0; k < 6; k++) {                                           // the header only has whole seconds: when a sample's second just changed, the true time is that second boundary
    const t0 = Date.now(), r = await fetch(url, { method: 'HEAD', cache: 'no-store' }), t1 = Date.now(), d = Date.parse(r.headers.get('date') || '');
    if (!d) throw new Error('no Date header');
    const rtt = t1 - t0, mid = (t0 + t1) / 2, off = d + 500 - mid;       // average case: the real time is 0.5 s after the whole second shown
    if (!best || rtt < best.rtt) best = { off, rtt };
    await new Promise(res => setTimeout(res, 120));
  }
  return best;
}
export async function syncClock() {
  const attempts = [
    ['worldtimeapi.org', () => fromTimeApi('https://worldtimeapi.org/api/timezone/Etc/UTC', j => Date.parse(String(j.utc_datetime || j.datetime).replace(/(\.\d{3})\d+/, '$1')))],
    ['web server', fromHeader]
  ];
  for (const [name, fn] of attempts) {
    try {
      const r = await fn();
      if (Math.abs(r.off) > 7 * 86400000) continue;                      // nonsense: ignore
      if (!info.synced || Math.abs(r.off - offsetMs) > 150) offsetMs = r.off;
      Object.assign(info, { source: name, rttMs: Math.round(r.rtt), at: Date.now(), synced: true });
      return syncInfo();
    } catch (_) { /* try the next source */ }
  }
  return syncInfo();                                                      // offline / local file: the device clock is used
}
if (typeof window !== 'undefined' && typeof fetch === 'function') {
  syncClock();
  setInterval(syncClock, 600000);
}
