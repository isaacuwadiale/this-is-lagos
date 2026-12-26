import { lampUniforms } from './night-lamps.js';
// This Is Lagos - RENDER FIXES: why road paint, sign posts and sign boards used to blink while the camera moved, and what stops it.
//
// 1. Thin things alias.  A yellow line 0.22 units wide is less than one screen pixel wide beyond ~250 units, so as the camera moves the
//    rasteriser keeps catching and missing it: it flashes.  Poles (0.3 wide) did the same.  keepVisible() widens a thing in the vertex
//    shader, only as far as needed to stay ~1.6 pixels wide at its distance.  Close up nothing changes (real width wins); far away the line
//    is a steady, slightly wider line instead of a flickering one.
// 2. Sign textures had no mipmaps, so lettering sparkled at a distance.  mipmapped() turns them on (with anisotropic filtering).
// 3. Depth precision.  A near plane of 0.3 - 1.0 with a far plane of 1000+ leaves ~0.05 units of depth resolution at 700 units, more than the
//    thickness of road paint.  nearFor() gives a larger near plane whenever the camera is not inside a cabin / at eye level.
import * as THREE from 'three';

// world units covered by ONE screen pixel at distance 1 (updated on resize): 2 * tan(fov / 2) / canvas height in pixels
export const PIXEL_K = { value: 0.0009 };
export function updatePixelK(camera, renderer) {
  PIXEL_K.value = 2 * Math.tan(camera.fov * Math.PI / 360) / Math.max(1, renderer.domElement.height);
}

const MIN_PX = 1.6;

// Instanced meshes (paint boxes, poles): widen the x / z axes of every instance that would be thinner than MIN_PX pixels.
// extX / extZ = the width of the un-scaled geometry along x / z (1 for a unit box, 2 * radius for a cylinder).
export function keepVisible(material, { extX = 1, extZ = 1, key = '' } = {}) {
  material.onBeforeCompile = sh => {
    lampUniforms(sh);   // road lines go dark away from the lamps
    sh.uniforms.uPixK = PIXEL_K;
    sh.vertexShader = 'uniform float uPixK;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
#ifdef USE_INSTANCING
  {
    vec4 icv = modelViewMatrix * instanceMatrix * vec4(0.0, 0.0, 0.0, 1.0);
    float minW = length(icv.xyz) * uPixK * ${MIN_PX.toFixed(2)};
    float wX = length(instanceMatrix[0].xyz) * ${extX.toFixed(4)};
    float wZ = length(instanceMatrix[2].xyz) * ${extZ.toFixed(4)};
    transformed.x *= max(1.0, minW / max(wX, 0.0001));
    transformed.z *= max(1.0, minW / max(wZ, 0.0001));
  }
#endif`);
  };
  material.customProgramCacheKey = () => 'keepVisible' + extX + '_' + extZ + key;
  material.needsUpdate = true;
  return material;
}

// Merged (non-instanced) paint meshes: every painted line vertex carries aLat = (lateral unit x * side, lateral unit z * side, half width).
// The vertex slides sideways just enough to keep the line MIN_PX pixels wide.  Vertices with aLat = 0 (arrows, zebra...) do not move.
export function keepVisibleLat(material) {
  material.onBeforeCompile = sh => {
    lampUniforms(sh);   // road lines go dark away from the lamps
    sh.uniforms.uPixK = PIXEL_K;
    sh.vertexShader = 'uniform float uPixK;\nattribute vec3 aLat;\n' + sh.vertexShader.replace('#include <begin_vertex>', `#include <begin_vertex>
  {
    float pd = length((modelViewMatrix * vec4(position, 1.0)).xyz);
    float need = 0.5 * pd * uPixK * ${MIN_PX.toFixed(2)};
    float extra = max(0.0, need - aLat.z);
    transformed.xz += aLat.xy * extra * step(0.0001, aLat.z);
  }`);
  };
  material.customProgramCacheKey = () => 'keepVisibleLat';
  material.needsUpdate = true;
  return material;
}

// Sign / label textures: mipmaps + anisotropy so lettering stays calm at a distance.
export function mipmapped(tex, aniso = 4) {
  tex.generateMipmaps = true;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.magFilter = THREE.LinearFilter;
  tex.anisotropy = aniso;
  tex.needsUpdate = true;
  return tex;
}

// Near plane. In a cabin / first person the camera must see things a few centimetres away, so it stays small there; everywhere else the
// camera is at least `distance` away from the player, so a near plane of a quarter of that costs nothing and buys a lot of depth precision.
export function nearFor(cameraMode, distance) {
  if (cameraMode === 1 || cameraMode === 3) return 0.3;
  return Math.max(1.5, Math.min(8, distance * 0.25));
}
