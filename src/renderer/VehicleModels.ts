/**
 * Street furniture built from boxes (traffic signals, bus shelters, stop signs), and the entry point
 * for vehicle bodies, which are built by `vehicles/BodyStyles.ts`.
 * Box geometry per-vertex attributes:
 *   color   linear albedo
 *   aPaint  1 where the per-instance body colour applies
 *   aEmit   light kind (see TrafficView)
 */
import * as THREE from 'three';
import type { VehicleKind } from '../simulation/traffic/Vehicle';
import { MECH_VARIANTS, mechanicsFor } from '../simulation/traffic/VehicleMechanics';
import type { QualityName } from '../core/Config';
import { BODY_DETAIL } from './vehicles/BodyGeometry';
import { bodyGeometry } from './vehicles/BodyStyles';

type RGB = readonly [number, number, number];

interface BoxSpec {
  x: [number, number];
  y: [number, number];
  z: [number, number];
  c: RGB;
  paint?: boolean;
  emit?: number;
}

const toLinear = (c: RGB): [number, number, number] => {
  const t = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  return [t.r, t.g, t.b];
};

export function boxesGeometry(list: readonly BoxSpec[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const col: number[] = [];
  const paint: number[] = [];
  const emit: number[] = [];
  for (const b of list) {
    const [x0, x1] = b.x;
    const [y0, y1] = b.y;
    const [z0, z1] = b.z;
    const c = toLinear(b.c);
    const faces: [number[][], number[]][] = [
      [[[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]],
      [[[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]], [-1, 0, 0]],
      [[[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]],
      [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
      [[[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]],
    ];
    for (const [q, n] of faces) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(...(q[i] as number[]));
        nrm.push(...n);
        col.push(...c);
        paint.push(b.paint ? 1 : 0);
        emit.push(b.emit ?? 0);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setAttribute('aPaint', new THREE.Float32BufferAttribute(paint, 1));
  g.setAttribute('aEmit', new THREE.Float32BufferAttribute(emit, 1));
  g.computeBoundingSphere();
  return g;
}

const WHITE: RGB = [1, 1, 1];

/** Body styles for ordinary cars, indexed by `Vehicle.variant`. */
export const CAR_VARIANTS = MECH_VARIANTS.car;

/**
 * Body geometry of a vehicle kind and variant at a quality preset (Phase 6C bodies with curved
 * wheel arches, `vehicles/BodyStyles.ts`). Wheels are not part of it: `VehicleWheels` draws them.
 */
export function vehicleGeometry(kind: VehicleKind, variant = 0, quality: QualityName = 'high'): THREE.BufferGeometry {
  return bodyGeometry(mechanicsFor(kind, variant), BODY_DETAIL[quality]);
}

/**
 * Traffic signal on a mast arm, in the approach lane's frame: origin at the end of the
 * lane centre line, +x along travel, +z to the right. The pole stands on the corner of
 * the sidewalk; the head hangs over the lane facing approaching traffic.
 */
export function signalGeometry(curbOffset: number): THREE.BufferGeometry {
  const pz = curbOffset + 0.7;
  const pole: RGB = [0.22, 0.23, 0.25];
  return boxesGeometry([
    { x: [-0.7, -0.5], y: [0.15, 4.85], z: [pz - 0.1, pz + 0.1], c: pole },
    { x: [-0.66, -0.54], y: [4.6, 4.72], z: [0.55, pz], c: pole },
    { x: [-0.78, -0.42], y: [3.55, 4.62], z: [0.72, 1.18], c: [0.1, 0.1, 0.11] },
    { x: [-0.84, -0.78], y: [3.5, 4.67], z: [0.66, 1.24], c: [0.05, 0.05, 0.05] },
  ]);
}

/** One lamp of a signal head (red at y offset 0, amber −0.31, green −0.62 via instance matrix). */
export function signalLampGeometry(): THREE.BufferGeometry {
  return boxesGeometry([{ x: [-0.88, -0.84], y: [-0.12, 0.12], z: [0.83, 1.07], c: WHITE }]);
}

/** Bus shelter in a lane frame (+x along the street, +z away from the road). */
export function shelterGeometry(): THREE.BufferGeometry {
  const frame: RGB = [0.3, 0.32, 0.35];
  return boxesGeometry([
    { x: [-1.6, 1.6], y: [2.3, 2.42], z: [-0.75, 0.75], c: [0.85, 0.86, 0.88] },
    { x: [-1.6, 1.6], y: [0.3, 2.3], z: [0.62, 0.7], c: [0.55, 0.68, 0.75] },
    { x: [-1.6, -1.5], y: [0.15, 2.3], z: [-0.7, 0.7], c: frame },
    { x: [1.5, 1.6], y: [0.15, 2.3], z: [-0.7, 0.7], c: frame },
    { x: [-1.2, 1.2], y: [0.55, 0.62], z: [0.2, 0.6], c: [0.55, 0.38, 0.24] },
    { x: [2.3, 2.38], y: [0.15, 2.7], z: [-0.6, -0.52], c: frame },
    { x: [2.14, 2.54], y: [2.2, 2.75], z: [-0.6, -0.56], c: [0.15, 0.4, 0.85] },
  ]);
}

/** Stop sign on the right-hand corner of an approach (lane frame, like the signals). */
export function stopSignGeometry(curbOffset: number): THREE.BufferGeometry {
  const z = curbOffset + 0.6;
  const cy = 2.25;
  const RED: [number, number, number] = [0.82, 0.08, 0.07];
  const RIM: [number, number, number] = [0.95, 0.95, 0.95];
  // an octagon approximated by a square and a cross of plates, on a slightly larger white rim
  const plate = (r: number, x0: number, x1: number, c: [number, number, number]) => [
    { x: [x0, x1] as [number, number], y: [cy - r * 0.71, cy + r * 0.71] as [number, number], z: [z - r * 0.71, z + r * 0.71] as [number, number], c },
    { x: [x0, x1] as [number, number], y: [cy - r * 0.414, cy + r * 0.414] as [number, number], z: [z - r, z + r] as [number, number], c },
    { x: [x0, x1] as [number, number], y: [cy - r, cy + r] as [number, number], z: [z - r * 0.414, z + r * 0.414] as [number, number], c },
  ];
  return boxesGeometry([
    { x: [-0.6, -0.54], y: [0.15, cy], z: [z - 0.035, z + 0.035], c: [0.55, 0.56, 0.58] },
    ...plate(0.36, -0.64, -0.6, RIM),
    ...plate(0.32, -0.67, -0.63, RED),
    { x: [-0.68, -0.66], y: [cy - 0.055, cy + 0.055], z: [z - 0.21, z + 0.21], c: RIM },
  ]);
}
