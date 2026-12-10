import * as THREE from 'three';
import type { Rect } from '../world/City';

const _corners: THREE.Vector3[] = Array.from({ length: 8 }, () => new THREE.Vector3());
const _view = new THREE.Matrix4();
const _dir = new THREE.Vector3();
const _center = new THREE.Vector3();

/**
 * Fits the directional light's orthographic shadow camera tightly around the
 * city's bounding box as seen from the light, so the whole diorama is covered
 * with no wasted shadow-map texels.
 */
export function fitShadowCamera(light: THREE.DirectionalLight, dir: readonly [number, number, number], bounds: Rect, maxHeight: number, floorY = -1): void {
  _dir.set(dir[0], Math.max(dir[1], 0.08), dir[2]).normalize();
  _center.set((bounds.x0 + bounds.x1) / 2, maxHeight * 0.25, (bounds.z0 + bounds.z1) / 2);
  const reach = Math.hypot(bounds.x1 - bounds.x0, bounds.z1 - bounds.z0, maxHeight) + 50;
  light.position.copy(_center).addScaledVector(_dir, reach);
  light.target.position.copy(_center);
  light.target.updateMatrixWorld();
  light.updateMatrixWorld();

  _view.lookAt(light.position, _center, new THREE.Vector3(0, 1, 0));
  _view.setPosition(light.position);
  _view.invert();
  let i = 0;
  for (const x of [bounds.x0, bounds.x1])
    for (const y of [floorY, maxHeight])
      for (const z of [bounds.z0, bounds.z1]) (_corners[i++] as THREE.Vector3).set(x, y, z).applyMatrix4(_view);
  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const c of _corners) {
    minX = Math.min(minX, c.x);
    maxX = Math.max(maxX, c.x);
    minY = Math.min(minY, c.y);
    maxY = Math.max(maxY, c.y);
    minZ = Math.min(minZ, c.z);
    maxZ = Math.max(maxZ, c.z);
  }
  const cam = light.shadow.camera;
  cam.left = minX;
  cam.right = maxX;
  cam.bottom = minY;
  cam.top = maxY;
  cam.near = Math.max(0.5, -maxZ - 5);
  cam.far = -minZ + 5;
  cam.updateProjectionMatrix();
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
