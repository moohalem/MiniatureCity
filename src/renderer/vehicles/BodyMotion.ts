/**
 * Visual suspension of the vehicle bodies (Phase 6C): the body matrix carries the interpolated
 * roll, pitch and heave of `VehicleDynamics`; the wheels (`VehicleWheels`) keep their own matrices
 * on the road, so the body moves over its wheels and the arch gaps open and close.
 *
 * M_body = T(x, heave, z) · R_yaw · T(p) · R_x(roll) · R_z(−pitch) · T(−p)
 * with the pivot p = (pitch pivot x, roll-centre height, 0) in the vehicle frame.
 * Conventions as in VehicleDynamics: roll > 0 leans the top to the right (+z); pitch > 0 is nose
 * down; heave < 0 lowers the body.
 */
import type { VehicleMechanics } from '../../simulation/traffic/VehicleMechanics';
import { pitchPivotX } from './WheelLayout';

/** Suspension pivot of a body: x along the body and height, m. */
export function bodyPivot(m: VehicleMechanics): { x: number; y: number } {
  return { x: pitchPivotX(m), y: m.rollCentreHeight };
}

/** Write a body's matrix (column-major 4×4) into `out` at offset `o`. */
export function bodyMatrix(
  out: Float32Array | number[],
  o: number,
  x: number,
  z: number,
  hx: number,
  hz: number,
  roll: number,
  pitch: number,
  heave: number,
  pivotX: number,
  pivotY: number,
): void {
  const cr = Math.cos(roll);
  const sr = Math.sin(roll);
  const cp = Math.cos(pitch);
  const sp = Math.sin(pitch);
  // R = R_x(roll) · R_z(−pitch), columns in the vehicle frame
  const ax = cp;
  const ay = -sp * cr;
  const az = -sp * sr;
  const bx = sp;
  const by = cp * cr;
  const bz = cp * sr;
  const cy = -sr;
  const cz = cr;
  // t = p − R·p, p = (pivotX, pivotY, 0)
  const tx = pivotX - (ax * pivotX + bx * pivotY);
  const ty = pivotY - (ay * pivotX + by * pivotY);
  const tz = -(az * pivotX + bz * pivotY);
  // yaw: (u, v, w) → (hx·u − hz·w, v, hz·u + hx·w)
  out[o] = hx * ax - hz * az;
  out[o + 1] = ay;
  out[o + 2] = hz * ax + hx * az;
  out[o + 3] = 0;
  out[o + 4] = hx * bx - hz * bz;
  out[o + 5] = by;
  out[o + 6] = hz * bx + hx * bz;
  out[o + 7] = 0;
  out[o + 8] = -hz * cz;
  out[o + 9] = cy;
  out[o + 10] = hx * cz;
  out[o + 11] = 0;
  out[o + 12] = x + hx * tx - hz * tz;
  out[o + 13] = heave + ty;
  out[o + 14] = z + hz * tx + hx * tz;
  out[o + 15] = 1;
}
