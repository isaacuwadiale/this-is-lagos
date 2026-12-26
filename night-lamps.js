// Fixed street and door lamps light whatever is within their reach, in its own colour. A top-down light map is
// painted once per refresh and read by every material, so any number of lamps costs the same (phones too).
import * as THREE from 'three';
const SIZE = 1024, AREA = 1400, cv = document.createElement('canvas');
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
C.fog_vertex += '\nvLampW = (mvPosition.xyz - viewMatrix[3].xyz) * mat3(viewMatrix);';
C.fog_pars_fragment += `
varying vec3 vLampW; uniform sampler2D uLampMap; uniform vec3 uLampBox; uniform float uLampNight;
vec3 lampLight() {
  vec2 uv = (vLampW.xz - uLampBox.xy) / uLampBox.z;
  if (uLampNight <= 0.0 || uv.x < 0.0 || uv.y < 0.0 || uv.x > 1.0 || uv.y > 1.0) return vec3(0.0);
  return vec3(1.0, 0.93, 0.82) * texture2D(uLampMap, uv).r * uLampNight * (1.0 - smoothstep(16.0, 34.0, vLampW.y));
}`;
C.lights_fragment_end += '\nreflectedLight.indirectDiffuse += diffuseColor.rgb * lampLight() * 1.05;';
C.fog_fragment += `
#ifdef LAMP_BASIC
gl_FragColor.rgb *= min(vec3(1.0), vec3(1.0 - 0.92 * uLampNight) + lampLight());
#endif`;
export const lampPaint = m => { if (!m.defines || !('LAMP_BASIC' in m.defines)) { m.defines = { ...m.defines, LAMP_BASIC: '' }; m.needsUpdate = true; } };   // unlit road paint
let last = '';
/** spots: [{ x, z, r }] ; night 0..1 ; (px, pz) only picks which part of the city is painted */
export function setLamps(spots, night, px, pz) {
  U.uLampNight.value = night;
  if (!spots) return;
  const x0 = Math.round(px / 140) * 140 - AREA / 2, z0 = Math.round(pz / 140) * 140 - AREA / 2, k = SIZE / AREA;
  const sig = x0 + ',' + z0 + ',' + spots.length;
  if (sig === last) return;
  last = sig;
  g.globalCompositeOperation = 'source-over'; g.fillStyle = '#000'; g.fillRect(0, 0, SIZE, SIZE);
  g.globalCompositeOperation = 'lighten';
  for (const s of spots) {
    const x = (s.x - x0) * k, y = (s.z - z0) * k, r = s.r * k;
    if (x < -r || y < -r || x > SIZE + r || y > SIZE + r) continue;
    const q = g.createRadialGradient(x, y, 0, x, y, r);
    q.addColorStop(0, '#fff'); q.addColorStop(0.22, '#a8a8a8'); q.addColorStop(0.48, '#262626'); q.addColorStop(0.75, '#0c0c0c'); q.addColorStop(1, '#000');
    g.fillStyle = q; g.fillRect(x - r, y - r, r * 2, r * 2);
  }
  U.uLampBox.value.set(x0, z0, AREA); map.needsUpdate = true;
}
