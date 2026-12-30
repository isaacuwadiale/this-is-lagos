// Fixed street and door lamps light whatever is within their reach, in its own colour. A top-down light map is
// painted once per refresh and read by every material, so any number of lamps costs the same (phones too).
import * as THREE from 'three';
// The map covers the whole visible streamed area (game.js LOAD_RADIUS) at the same 1.28 pixels per unit as before.
const MOBILE = /Mobi|Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || innerWidth < 768 || /[?&]low/.test(location.search);
export const LAMP_AREA = MOBILE ? 1125 : 1600;
const SIZE = MOBILE ? 1440 : 2048, AREA = LAMP_AREA, cv = document.createElement('canvas');
cv.width = cv.height = SIZE;
const g = cv.getContext('2d'), map = new THREE.CanvasTexture(cv);
map.flipY = false; map.generateMipmaps = false; map.minFilter = THREE.LinearFilter;
const U = { uLampMap: { value: map }, uLampBox: { value: new THREE.Vector3(0, 0, AREA) }, uLampNight: { value: 0 } };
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
let last = '';
/** spots: [{ x, z, ux, uz, w, l }] ; night 0..1 ; (px, pz) only picks which part of the city is painted */
export function setLamps(spots, night, px, pz) {
  U.uLampNight.value = night;
  if (!spots) return;
  const x0 = Math.round(px / 140) * 140 - AREA / 2, z0 = Math.round(pz / 140) * 140 - AREA / 2, k = SIZE / AREA;
  const sig = x0 + ',' + z0 + ',' + spots.length;
  if (sig === last) return;
  last = sig;
  g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
  g.globalCompositeOperation = 'lighten';
  for (const q of spots) {   // one spot for one bulb: a soft-edged patch straight under it
    g.save(); g.translate((q.x - x0) * k, (q.z - z0) * k); g.rotate(Math.atan2(q.uz, q.ux));
    if (q.road) {   // road lamp: long soft oval, wide enough to meet the next lamp's
      g.scale((q.r || 30) * k, (q.r || 44) * k);   // q.r: round pool in the middle of a junction
      const r = g.createRadialGradient(0, 0, 0, 0, 0, 1);
      r.addColorStop(0, 'rgb(0,0,170)'); r.addColorStop(0.55, 'rgb(0,0,110)'); r.addColorStop(1, '#000');
      g.fillStyle = r; g.fillRect(-1, -1, 2, 2); g.restore(); continue;
    }
    g.save(); g.scale(Math.max(q.w, 2.5) * 3 * k, Math.max(q.l, 2.5) * 4 * k);   // weak, short glow around the spot
    const h = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    h.addColorStop(0, 'rgb(0,85,0)'); h.addColorStop(0.55, 'rgb(0,45,0)'); h.addColorStop(1, '#000');
    g.fillStyle = h; g.fillRect(-1, -1, 2, 2); g.restore();
    if (q.round) { g.fillStyle = 'rgb(0,110,0)'; g.beginPath(); g.arc(0, 0, q.w * k + 1.5, 0, 7); g.fill(); g.fillStyle = '#0f0'; g.beginPath(); g.arc(0, 0, q.w * k, 0, 7); g.fill(); g.restore(); continue; }
    g.fillStyle = 'rgb(0,110,0)'; g.fillRect(-q.w * k - 1, -q.l * k - 1, 2 * q.w * k + 2, 2 * q.l * k + 2);
    g.fillStyle = '#0f0'; g.fillRect(-q.w * k, -q.l * k, 2 * q.w * k, 2 * q.l * k); g.restore();
  }
  U.uLampBox.value.set(x0, z0, AREA); map.needsUpdate = true;
}
