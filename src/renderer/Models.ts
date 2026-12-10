/** Small reusable meshes for instanced vegetation and street furniture (unit scale, metres). */
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { TreeKind } from '../world/City';
import { Rng, hashInt } from '../core/Random';

function blob(radius: number, x: number, y: number, z: number, sy: number, rng: Rng, detail = 1): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(radius, detail);
  const p = g.getAttribute('position') as THREE.BufferAttribute;
  // jitter keyed on the vertex position so shared corners move together (no cracks)
  const salt = rng.int(1, 1e6);
  for (let i = 0; i < p.count; i++) {
    const key = hashInt(salt ^ hashInt(Math.round(p.getX(i) * 1000) * 73856093 ^ Math.round(p.getY(i) * 1000) * 19349663 ^ Math.round(p.getZ(i) * 1000) * 83492791));
    const k = 1 + (key / 4294967295 - 0.5) * 0.22;
    p.setXYZ(i, p.getX(i) * k + x, p.getY(i) * k * sy + y, p.getZ(i) * k + z);
  }
  g.deleteAttribute('uv');
  g.computeVertexNormals();
  return g;
}

function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  g.deleteAttribute('uv');
  return g.index ? g.toNonIndexed() : g;
}

export interface TreeModel {
  canopy: THREE.BufferGeometry;
  /** Trunk height and radius for the shared trunk mesh (0 = no trunk). */
  trunkH: number;
  trunkR: number;
}

export function treeModels(): Record<TreeKind, TreeModel> {
  const rng = new Rng('tree-models');
  const round = mergeGeometries([
    blob(1.9, 0, 3.7, 0, 0.9, rng),
    blob(1.35, 0.9, 3.1, 0.5, 0.9, rng),
    blob(1.3, -0.8, 3.3, -0.6, 0.9, rng),
    blob(1.2, 0.1, 4.6, -0.2, 0.9, rng),
  ]);
  const cones: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 3; i++) {
    const c = new THREE.ConeGeometry(1.7 - i * 0.42, 2.6, 7);
    c.translate(0, 2.3 + i * 1.45, 0);
    cones.push(clean(c));
  }
  const conifer = mergeGeometries(cones);
  const poplar = blob(1.15, 0, 4.4, 0, 2.6, rng);
  const bush = mergeGeometries([blob(0.85, 0, 0.6, 0, 0.75, rng, 0), blob(0.6, 0.55, 0.5, 0.2, 0.75, rng, 0)]);
  return {
    round: { canopy: round, trunkH: 2.8, trunkR: 0.17 },
    conifer: { canopy: conifer, trunkH: 1.4, trunkR: 0.16 },
    poplar: { canopy: poplar, trunkH: 2.0, trunkR: 0.14 },
    bush: { canopy: bush, trunkH: 0, trunkR: 0 },
  };
}

/** Trunk of height 1, radius 1 (scaled per instance). */
export function trunkGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.75, 1, 1, 6, 1, true);
  g.translate(0, 0.5, 0);
  return clean(g);
}

/** Lamp post with arm towards +x; head at (1.1, 4.6). */
export function lampPostGeometry(): THREE.BufferGeometry {
  const pole = new THREE.CylinderGeometry(0.06, 0.09, 4.8, 6);
  pole.translate(0, 2.4, 0);
  const base = new THREE.CylinderGeometry(0.14, 0.16, 0.5, 6);
  base.translate(0, 0.25, 0);
  const arm = new THREE.BoxGeometry(1.2, 0.07, 0.07);
  arm.translate(0.55, 4.75, 0);
  return mergeGeometries([clean(pole), clean(base), clean(arm)]);
}

export function lampHeadGeometry(): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(0.55, 0.14, 0.3);
  g.translate(1.1, 4.66, 0);
  return clean(g);
}

/** Bench facing +x. */
export function benchGeometry(): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const seat = new THREE.BoxGeometry(0.5, 0.07, 1.8);
  seat.translate(0, 0.45, 0);
  const back = new THREE.BoxGeometry(0.07, 0.42, 1.8);
  back.translate(-0.24, 0.72, 0);
  parts.push(clean(seat), clean(back));
  for (const z of [-0.75, 0.75]) {
    const leg = new THREE.BoxGeometry(0.45, 0.45, 0.07);
    leg.translate(0, 0.22, z);
    parts.push(clean(leg));
  }
  return mergeGeometries(parts);
}

export function hydrantGeometry(): THREE.BufferGeometry {
  const body = new THREE.CylinderGeometry(0.13, 0.15, 0.6, 8);
  body.translate(0, 0.3, 0);
  const cap = new THREE.SphereGeometry(0.13, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2);
  cap.translate(0, 0.6, 0);
  const nozzle = new THREE.CylinderGeometry(0.05, 0.05, 0.4, 6);
  nozzle.rotateZ(Math.PI / 2);
  nozzle.translate(0, 0.4, 0);
  return mergeGeometries([clean(body), clean(cap), clean(nozzle)]);
}

export function binGeometry(): THREE.BufferGeometry {
  const g = new THREE.CylinderGeometry(0.26, 0.22, 0.85, 10);
  g.translate(0, 0.425, 0);
  return clean(g);
}

export function lightPoolGeometry(): THREE.BufferGeometry {
  const g = new THREE.PlaneGeometry(1, 1);
  g.rotateX(-Math.PI / 2);
  return g;
}

export const FOLIAGE_TINTS: readonly (readonly [number, number, number])[] = [
  [0.36, 0.56, 0.24],
  [0.3, 0.5, 0.22],
  [0.45, 0.6, 0.26],
  [0.26, 0.44, 0.24],
  [0.52, 0.62, 0.28],
  [0.4, 0.52, 0.2],
];
export const CONIFER_TINTS: readonly (readonly [number, number, number])[] = [
  [0.2, 0.38, 0.24],
  [0.17, 0.33, 0.22],
  [0.24, 0.42, 0.26],
  [0.2, 0.36, 0.2],
  [0.26, 0.4, 0.22],
  [0.18, 0.34, 0.25],
];
