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

/**
 * Conformed 2-step street-lamp ground illumination pool in lamp-local space
 * (+x toward street, curb edge at x = +0.55 m, luminaire head at x = +1.10 m).
 *
 * - Road sheet sits at y = 0.016 m (4 mm above road markings, never slicing car tyres).
 * - Sidewalk sheet sits at y = curbHeight + 0.012 m and stops cleanly at x = -2.25 m
 *   (inside the 3.0 m sidewalk) with a smooth back-edge fade (`aBackFade`) so light
 *   never bleeds through building facades.
 * - Both sheets share the exact same radial UV centred at (1.55, 0) where the
 *   atmospheric scattering cone meets the road.
 */
export function streetLampPoolGeometry(curbHeight: number): THREE.BufferGeometry {
  const cx = 1.55;
  const radius = 6.2;
  const roadY = 0.016;
  const walkY = curbHeight + 0.012;

  const pos: number[] = [];
  const uv: number[] = [];
  const backFade: number[] = [];
  const idx: number[] = [];

  const addSheet = (x0: number, x1: number, z0: number, z1: number, y: number, f0: number, f1: number) => {
    const base = pos.length / 3;
    const pts: [number, number, number][] = [
      [x0, z0, f0],
      [x1, z0, f1],
      [x1, z1, f1],
      [x0, z1, f0],
    ];
    for (const [x, z, f] of pts) {
      pos.push(x, y, z);
      uv.push(0.5 + (x - cx) / (2 * radius), 0.5 + z / (2 * radius));
      backFade.push(f);
    }
    // CCW when viewed from +y (upward normal)
    idx.push(base, base + 3, base + 2, base, base + 2, base + 1);
  };

  // Road sheet: curb edge (+0.56 m) out into the street (+7.75 m)
  addSheet(0.56, cx + radius, -radius, radius, roadY, 1, 1);
  // Sidewalk sheet: two strips so illumination fades smoothly to 0 before the building wall
  addSheet(-1.15, 0.54, -4.8, 4.8, walkY, 0.72, 1);
  addSheet(-2.25, -1.15, -4.8, 4.8, walkY, 0, 0.72);

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aBackFade', new THREE.Float32BufferAttribute(backFade, 1));
  g.setIndex(idx);
  g.computeVertexNormals();
  g.computeBoundingSphere();
  return g;
}

/**
 * Restrained open-ended tapered atmospheric scattering cone in lamp-local space.
 * Anchored directly beneath the luminaire lens (1.10, curbHeight + 4.58, 0) and
 * terminating smoothly at the road illumination centre (1.55, 0.016, 0). Rear
 * edge at x = -1.50 m remains well clear of building facades (x <= -2.45 m).
 */
export function streetLampBeamGeometry(curbHeight: number, segments = 16): THREE.BufferGeometry {
  const topX = 1.1;
  const topY = curbHeight + 4.58;
  const topR = 0.24;
  const botX = 1.3;
  const botY = 0.016;
  const botR = 2.05;
  const rings = [0, 0.35, 0.7, 1];

  const pos: number[] = [];
  const nrm: number[] = [];
  const uv: number[] = [];
  const idx: number[] = [];

  const dy = topY - botY;
  const dr = botR - topR;
  const slopeLen = Math.hypot(dy, dr) || 1;
  const nyBase = dr / slopeLen;
  const nrBase = dy / slopeLen;

  for (let r = 0; r < rings.length; r++) {
    const h = rings[r]!;
    const cx = botX + (topX - botX) * h;
    const cy = botY + (topY - botY) * h;
    const rad = botR + (topR - botR) * h;
    for (let s = 0; s <= segments; s++) {
      const u = s / segments;
      const a = u * Math.PI * 2;
      const ca = Math.cos(a);
      const sa = Math.sin(a);
      pos.push(cx + ca * rad, cy, sa * rad);
      nrm.push(ca * nrBase, nyBase, sa * nrBase);
      uv.push(u, h);
    }
  }

  const stride = segments + 1;
  for (let r = 0; r < rings.length - 1; r++) {
    for (let s = 0; s < segments; s++) {
      const i0 = r * stride + s;
      const i1 = i0 + 1;
      const i2 = (r + 1) * stride + s;
      const i3 = i2 + 1;
      // Outward-facing CCW winding
      idx.push(i0, i2, i1, i1, i2, i3);
    }
  }

  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  g.computeBoundingSphere();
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
