import * as THREE from 'three';
import type { Rect } from '../world/City';

const _corners: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
const _view = new THREE.Matrix4();
const _dir = new THREE.Vector3();
const _center = new THREE.Vector3();
const _up = new THREE.Vector3(0, 1, 0);

/**
 * Fits the directional light's orthographic shadow camera tightly around the
 * city's bounding box as seen from the light, with optional shadow-texel
 * snapping to prevent shadow edges from swimming as the sun moves continuously.
 * Zero per-frame allocations. Returns world metres per shadow texel.
 */
export function fitShadowCamera(
  light: THREE.DirectionalLight,
  dir: readonly [number, number, number],
  bounds: Rect,
  maxHeight: number,
  floorY = -1,
  texelSnap = true,
): number {
  _dir.set(dir[0], Math.max(dir[1], 0.1), dir[2]).normalize();
  _center.set((bounds.x0 + bounds.x1) * 0.5, maxHeight * 0.25, (bounds.z0 + bounds.z1) * 0.5);
  const reach = Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0, maxHeight) + 50;
  light.position.copy(_center).addScaledVector(_dir, reach);
  light.target.position.copy(_center);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();

  _view.lookAt(light.position, _center, _up);
  _view.setPosition(light.position);
  _view.invert();

  // Transform all 8 AABB corners into light space without allocating arrays.
  _corners[0]!.set(bounds.x0, floorY, bounds.z0).applyMatrix4(_view);
  _corners[1]!.set(bounds.x0, floorY, bounds.z1).applyMatrix4(_view);
  _corners[2]!.set(bounds.x0, maxHeight, bounds.z0).applyMatrix4(_view);
  _corners[3]!.set(bounds.x0, maxHeight, bounds.z1).applyMatrix4(_view);
  _corners[4]!.set(bounds.x1, floorY, bounds.z0).applyMatrix4(_view);
  _corners[5]!.set(bounds.x1, floorY, bounds.z1).applyMatrix4(_view);
  _corners[6]!.set(bounds.x1, maxHeight, bounds.z0).applyMatrix4(_view);
  _corners[7]!.set(bounds.x1, maxHeight, bounds.z1).applyMatrix4(_view);

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < 8; i++) {
    const c = _corners[i]!;
    if (c.x < minX) minX = c.x;
    if (c.x > maxX) maxX = c.x;
    if (c.y < minY) minY = c.y;
    if (c.y > maxY) maxY = c.y;
    if (c.z < minZ) minZ = c.z;
    if (c.z > maxZ) maxZ = c.z;
  }

  const mapW = Math.max(1, light.shadow.mapSize.x);
  const mapH = Math.max(1, light.shadow.mapSize.y);
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const texelX = spanX / mapW;
  const texelY = spanY / mapH;

  if (texelSnap) {
    // Snap frustum centre to shadow-texel grid and pad half-extents by 1 texel.
    const cx = Math.round(((minX + maxX) * 0.5) / texelX) * texelX;
    const cy = Math.round(((minY + maxY) * 0.5) / texelY) * texelY;
    const hx = spanX * 0.5 + texelX;
    const hy = spanY * 0.5 + texelY;
    minX = cx - hx;
    maxX = cx + hx;
    minY = cy - hy;
    maxY = cy + hy;
  }

  const cam = light.shadow.camera;
  cam.left = minX;
  cam.right = maxX;
  cam.bottom = minY;
  cam.top = maxY;
  cam.near = Math.max(0.5, -maxZ - 5);
  cam.far = -minZ + 5;
  cam.updateProjectionMatrix();
  return (maxX - minX) / mapW;
}

/**
 * Compute texel- and elevation-aware shadow biases to prevent both shadow acne
 * (especially on grazing golden-hour angles and 1024px Low maps) and detached
 * shadows (peter-panning on 4096px High maps).
 */
export function shadowBiasFor(metresPerTexel: number, keyDirY: number): { bias: number; normalBias: number } {
  const grazing = 1 - Math.max(0, Math.min(1, (keyDirY - 0.1) / 0.35));
  const bias = -(0.00028 + 0.00022 * grazing);
  const normalBias = Math.max(0.18, Math.min(0.55, metresPerTexel * (0.85 + 0.25 * grazing)));
  return { bias, normalBias };
}

const SOFT_SAMPLES = 16;
let softInstalled = false;

/**
 * Three r187 filters PCF shadows with 5 rotated Vogel-disk taps, which looks grainy once the
 * radius is large enough to read as a soft penumbra. Raise it to 16 taps (each a hardware
 * 2×2 comparison) so wide penumbrae stay smooth. Patched once, before any shader compiles.
 */
export function installSoftShadows(): void {
  if (softInstalled) return;
  softInstalled = true;
  const chunk = THREE.ShaderChunk.shadowmap_pars_fragment;
  const start = chunk.indexOf('shadow = (\n\t\t\t\t\ttexture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( 0, 5, phi )');
  const endMarker = ') * 0.2;';
  const end = start >= 0 ? chunk.indexOf(endMarker, start) : -1;
  if (start < 0 || end < 0) {
    console.warn('[shadows] PCF chunk layout changed; keeping the default 5-tap filter');
    return;
  }
  const loop = `shadow = 0.0;
				for ( int i = 0; i < ${SOFT_SAMPLES}; i ++ ) {
					shadow += texture( shadowMap, vec3( shadowCoord.xy + vogelDiskSample( i, ${SOFT_SAMPLES}, phi ) * radius, shadowCoord.z ) );
				}
				shadow /= ${SOFT_SAMPLES}.0;`;
  THREE.ShaderChunk.shadowmap_pars_fragment = chunk.slice(0, start) + loop + chunk.slice(end + endMarker.length);
}
