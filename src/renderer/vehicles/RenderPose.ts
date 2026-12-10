/**
 * The drawn pose of a vehicle between two ticks: the render pose of `VehicleDynamics` (Phase 6D)
 * interpolated with the frame's α, or the traffic pose when the dynamics layer is off. Every part
 * of a vehicle (body, wheels, contact blob, headlight pool, wet-road glints) reads it from here so
 * they stay together.
 */
import type { TrafficSystem } from '../../simulation/traffic/TrafficSystem';
import type { Vehicle } from '../../simulation/traffic/Vehicle';
import { DYN, DYN_STRIDE } from '../../simulation/traffic/VehicleDynamics';

export interface Pose {
  x: number;
  z: number;
  /** Unit heading. */
  hx: number;
  hz: number;
}

/** Write vehicle `v`'s pose at `alpha` ∈ [0, 1] between the last two ticks into `out`. */
export function vehiclePose(traffic: TrafficSystem, v: Vehicle, alpha: number, out: Pose): Pose {
  const dyn = traffic.dynamics;
  let x: number;
  let z: number;
  let hx: number;
  let hz: number;
  if (dyn) {
    const o = v.id * DYN_STRIDE;
    const c = dyn.cur;
    const p = dyn.prev;
    const x0 = p[o + DYN.X] as number;
    const z0 = p[o + DYN.Z] as number;
    const hx0 = p[o + DYN.HX] as number;
    const hz0 = p[o + DYN.HZ] as number;
    x = x0 + ((c[o + DYN.X] as number) - x0) * alpha;
    z = z0 + ((c[o + DYN.Z] as number) - z0) * alpha;
    hx = hx0 + ((c[o + DYN.HX] as number) - hx0) * alpha;
    hz = hz0 + ((c[o + DYN.HZ] as number) - hz0) * alpha;
  } else {
    x = v.px + (v.x - v.px) * alpha;
    z = v.pz + (v.z - v.pz) * alpha;
    hx = v.phx + (v.hx - v.phx) * alpha;
    hz = v.phz + (v.hz - v.phz) * alpha;
  }
  const l = Math.hypot(hx, hz) || 1;
  out.x = x;
  out.z = z;
  out.hx = hx / l;
  out.hz = hz / l;
  return out;
}
