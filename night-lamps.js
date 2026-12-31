// Fixed street and door lamps light whatever is within their reach, in its own colour. A top-down light map is
// painted once per refresh and read by every material, so any number of lamps costs the same (phones too).
import * as THREE from 'three';
// The map covers the whole visible streamed area (game.js LOAD_RADIUS) at the same 1.28 pixels per unit as before.
const MOBILE = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || innerWidth < 768 || /[?&]low/.test(location.search);
export const LAMP_AREA = MOBILE ? 960 : 1280;   // lit square around the player: about 60 % of the streamed city, plus room to drive
const SIZE = MOBILE ? 768 : 1024, AREA = LAMP_AREA, ROWS = 64;   // ROWS = how much of the map goes to the graphics card per frame
// Two textures: the hidden one is filled a strip per frame, then swapped in, so no frame pays for a whole-map upload.
const blank = new Uint8Array(SIZE * SIZE * 4);
const makeMap = () => {
  const t = new THREE.DataTexture(blank, SIZE, SIZE);
  t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
};
let shown = makeMap(), hidden = makeMap(), renderer = null;
export function initLampMap(r) {
  renderer = r; r.initTexture(shown); r.initTexture(hidden);
  r.domElement.addEventListener('webglcontextrestored', () => { last = ''; });   // paint again after a graphics reset
}
function uploadStrip(ctx, y) {
  const gl = renderer.getContext(), h = Math.min(ROWS, SIZE - y), px = ctx.getImageData(0, y, SIZE, h).data;
  renderer.state.activeTexture(gl.TEXTURE0);
  renderer.state.bindTexture(gl.TEXTURE_2D, renderer.properties.get(hidden).__webglTexture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false); gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false); gl.pixelStorei(gl.UNPACK_ALIGNMENT, 4);
  gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, y, SIZE, h, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array(px.buffer));
  renderer.state.unbindTexture();
}
const U = { uLampMap: { value: shown }, uLampBox: { value: new THREE.Vector3(0, 0, AREA) }, uLampNight: { value: 0 } };
export function lampUniforms(sh) {   // hand the same live objects to each shader
  sh.uniforms.uLampMap = U.uLampMap; sh.uniforms.uLampBox = U.uLampBox; sh.uniforms.uLampNight = U.uLampNight;
}
THREE.Material.prototype.onBeforeCompile = lampUniforms;
const C = THREE.ShaderChunk;
C.fog_pars_vertex += '\nvarying vec3 vLampW;';
C.fog_pars_vertex += '\nvarying float vLampObj;';
C.fog_vertex += `
vLampW = (mvPosition.xyz - viewMatrix[3].xyz) * mat3(viewMatrix);
vLampObj = 0.0;
#if ( defined( USE_SKINNING ) || defined( LAMP_OBJECT ) ) && ! defined( USE_INSTANCING )
if (length(modelMatrix[3].xz) > 0.01) { vLampW = modelMatrix[3].xyz; vLampObj = 1.0; }
#endif`;
C.fog_pars_fragment += `
varying vec3 vLampW; varying float vLampObj; uniform sampler2D uLampMap; uniform vec3 uLampBox; uniform float uLampNight;
vec3 lampLight() {
  vec2 uv = (vLampW.xz - uLampBox.xy) / uLampBox.z;
  if (uLampNight <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  vec3 t = texture2D(uLampMap, uv).rgb;   // g: warm door / park lamps, b: white road lamps
  if (vLampObj > 0.5) {   // soft average around the object: no patch edges on its body, true colour at most
    vec2 d = vec2(7.0 / uLampBox.z);
    vec3 s = (t + texture2D(uLampMap, uv + d).rgb + texture2D(uLampMap, uv - d).rgb + texture2D(uLampMap, uv + vec2(d.x, -d.y)).rgb + texture2D(uLampMap, uv - vec2(d.x, -d.y)).rgb) / 5.0;
    float a = max(s.g, s.b);
    return vec3(min(1.0, a * 3.0) * uLampNight / 1.3);
  }
  return max(vec3(1.0, 0.93, 0.82) * t.g, vec3(0.9, 0.95, 1.0) * t.b) * 4.2 * uLampNight * (1.0 - smoothstep(21.0, 27.0, vLampW.y));   // high enough for flyover decks
}`;
C.lights_fragment_end += '\nreflectedLight.indirectDiffuse += diffuseColor.rgb * lampLight() * 1.05;';
C.fog_fragment += `
#ifdef LAMP_BASIC
gl_FragColor.rgb *= min(vec3(1.0), vec3(1.0 - 0.92 * uLampNight) + lampLight());
#endif`;
// vehicles get their own copy of each paint material, so nothing shared with roads or walls changes. Colour objects stay shared.
const copies = new WeakMap(), isCopy = new WeakSet();
const own = m => {
  if (!m || isCopy.has(m) || (m.defines && 'LAMP_OBJECT' in m.defines) || !(m.isMeshStandardMaterial || m.isMeshLambertMaterial || m.isMeshPhongMaterial) || (m.emissive && m.emissive.getHex())) return m;
  let c = copies.get(m);
  if (!c) { c = m.clone(); c.color = m.color; c.defines = { ...m.defines, LAMP_OBJECT: '' }; copies.set(m, c); isCopy.add(c); }
  return c;
};
export const lampObject = root => root.traverse(o => { if (o.isMesh && !o.isSkinnedMesh) o.material = Array.isArray(o.material) ? o.material.map(own) : own(o.material); });
export const lampPaint = m => { if (!m.defines || !('LAMP_BASIC' in m.defines)) { m.defines = { ...m.defines, LAMP_BASIC: '' }; m.needsUpdate = true; } };   // unlit road paint
const paint = document.createElement('canvas'); paint.width = paint.height = SIZE;
const pg = paint.getContext('2d', { willReadFrequently: true });   // drawn in ordinary memory, so reading a strip is cheap
let last = '';
// each soft glow is drawn once and then stamped, which is far cheaper than a new gradient for every lamp
const sprite = stops => {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d'), r = x.createRadialGradient(64, 64, 0, 64, 64, 64);
  for (const [at, col] of stops) r.addColorStop(at, col);
  x.fillStyle = r; x.fillRect(0, 0, 128, 128); return c;
};
const ROAD = sprite([[0, 'rgb(0,0,170)'], [0.55, 'rgb(0,0,110)'], [1, '#000']]), GLOW = sprite([[0, 'rgb(0,85,0)'], [0.55, 'rgb(0,45,0)'], [1, '#000']]);
export function setNight(night) { U.uLampNight.value = night; }
/** spots: [{ x, z, ux, uz, w, l }] ; (px, pz) only picks which part of the city is painted ; late() true = continue next frame */
export function* paintLamps(spots, px, pz, late) {
  const x0 = Math.round(px / 140) * 140 - AREA / 2, z0 = Math.round(pz / 140) * 140 - AREA / 2, k = SIZE / AREA;
  let sum = 0;   // does not depend on the order of the spots
  for (const q of spots) sum += Math.round(q.x * 7 + q.z * 13);
  const sig = x0 + ',' + z0 + ',' + spots.length + ',' + sum;
  if (sig === last) return;
  const g = pg;
  g.setTransform(1, 0, 0, 1, 0, 0); g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
  g.globalCompositeOperation = 'lighten';
  let done = 0;
  for (const q of spots) {   // one spot for one bulb: a soft-edged patch straight under it
    if (++done % 300 === 0 || (done % 32 === 0 && late())) yield;   // the count limit matters: canvas drawing is partly deferred
    g.save(); g.translate((q.x - x0) * k, (q.z - z0) * k); g.rotate(Math.atan2(q.uz, q.ux));
    if (q.road) {   // road lamp: long soft oval, wide enough to meet the next lamp's
      g.scale((q.r || 30) * k, (q.r || 44) * k);   // q.r: round pool in the middle of a junction
      g.drawImage(ROAD, -1, -1, 2, 2); g.restore(); continue;
    }
    g.save(); g.scale(Math.max(q.w, 2.5) * 3 * k, Math.max(q.l, 2.5) * 4 * k);   // weak, short glow around the spot
    g.drawImage(GLOW, -1, -1, 2, 2); g.restore();
    if (q.round) { g.fillStyle = 'rgb(0,110,0)'; g.beginPath(); g.arc(0, 0, q.w * k + 1.5, 0, 7); g.fill(); g.fillStyle = '#0f0'; g.beginPath(); g.arc(0, 0, q.w * k, 0, 7); g.fill(); g.restore(); continue; }
    g.fillStyle = 'rgb(0,110,0)'; g.fillRect(-q.w * k - 1, -q.l * k - 1, 2 * q.w * k + 2, 2 * q.l * k + 2);
    g.fillStyle = '#0f0'; g.fillRect(-q.w * k, -q.l * k, 2 * q.w * k, 2 * q.l * k); g.restore();
  }
  if (!renderer) return;
  for (let y = 0; y < SIZE; y += ROWS) { yield 'frame'; uploadStrip(g, y); }   // one strip per frame
  last = sig;
  [shown, hidden] = [hidden, shown]; U.uLampMap.value = shown;
  U.uLampBox.value.set(x0, z0, AREA);
}
