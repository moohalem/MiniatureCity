/**
 * A synthetic road for the dynamics tests: one edge whose lane centre is recorded as it is driven,
 * as a chain of exact arcs, and one vehicle driven along it by distance and heading change.
 * The dynamics layer reads the lane centre back through `pointAt`, as it does from the city's
 * network, so its render pose (Phase 6D) can be checked against exact circle geometry.
 */
import { makeVehicle } from '../../src/simulation/traffic/Vehicle';
import type { Vehicle, VehicleKind } from '../../src/simulation/traffic/Vehicle';
import type { VehicleMechanics } from '../../src/simulation/traffic/VehicleMechanics';
import { DYN, DYN_STRIDE, VehicleDynamics } from '../../src/simulation/traffic/VehicleDynamics';
import type { TrafficNetwork } from '../../src/simulation/traffic/TrafficNetwork';

export const DT = 1 / 30;

/** A lane centre made of arcs (curvature k, positive turning right, towards +z). */
export class PathNet {
  // segment i starts at path distance s0[i], at (x0, z0) with heading angle psi0 (towards +z)
  private s0: number[] = [-1e4];
  private x0: number[] = [-1e4];
  private z0: number[] = [0];
  private psi0: number[] = [0];
  private k: number[] = [0];
  /** Where the recorded path ends; beyond it the last arc continues. */
  end = 100;

  /** Extend the path by `d` metres turning by `dpsi` radians (an exact arc). */
  extend(d: number, dpsi: number): void {
    if (d <= 0) return;
    const p = { x: 0, z: 0, hx: 0, hz: 0 };
    this.pointAt(0, this.end, p);
    const k = dpsi / d;
    const last = this.k.length - 1;
    if (Math.abs((this.k[last] as number) - k) > 1e-15) {
      this.s0.push(this.end);
      this.x0.push(p.x);
      this.z0.push(p.z);
      this.psi0.push(Math.atan2(p.hz, p.hx));
      this.k.push(k);
    }
    this.end += d;
  }

  edge(): { length: number } {
    return { length: 1e6 };
  }

  pointAt(_e: number, s: number, out: { x: number; z: number; hx: number; hz: number }): void {
    let i = this.s0.length - 1;
    while (i > 0 && (this.s0[i] as number) > s) i--;
    const u = s - (this.s0[i] as number);
    const k = this.k[i] as number;
    const p0 = this.psi0[i] as number;
    const p1 = p0 + k * u;
    if (Math.abs(k) < 1e-12) {
      out.x = (this.x0[i] as number) + u * Math.cos(p0);
      out.z = (this.z0[i] as number) + u * Math.sin(p0);
    } else {
      out.x = (this.x0[i] as number) + (Math.sin(p1) - Math.sin(p0)) / k;
      out.z = (this.z0[i] as number) - (Math.cos(p1) - Math.cos(p0)) / k;
    }
    out.hx = Math.cos(p1);
    out.hz = Math.sin(p1);
  }

  /** The heading angle of the lane at path distance s. */
  headingAt(s: number): number {
    const p = { x: 0, z: 0, hx: 0, hz: 0 };
    this.pointAt(0, s, p);
    return Math.atan2(p.hz, p.hx);
  }
}

/** One vehicle on a `PathNet`: its front bumper at `v.s`, its traffic pose the bumper chord. */
export class Rig {
  readonly v: Vehicle;
  readonly dyn: VehicleDynamics;
  readonly net = new PathNet();
  readonly ds = new Float64Array(1);
  private readonly p = { x: 0, z: 0, hx: 0, hz: 0 };
  private readonly q = { x: 0, z: 0, hx: 0, hz: 0 };

  constructor(kind: VehicleKind = 'car', variant = 0) {
    this.v = makeVehicle(0, kind, [1, 1, 1]);
    this.v.variant = variant;
    this.v.state = 'driving';
    this.v.edge = 0;
    this.v.s = 100;
    this.trafficPose();
    this.v.px = this.v.x;
    this.v.pz = this.v.z;
    this.v.phx = this.v.hx;
    this.v.phz = this.v.hz;
    this.dyn = new VehicleDynamics([this.v]);
  }

  get m(): VehicleMechanics {
    return this.dyn.mech[0] as VehicleMechanics;
  }

  /** Drive `d` metres (negative: reverse along the recorded path) turning by `dpsi` (positive: right). */
  tick(d: number, dpsi = 0): void {
    const v = this.v;
    v.px = v.x;
    v.pz = v.z;
    v.phx = v.hx;
    v.phz = v.hz;
    if (d > 0) this.net.extend(d, dpsi);
    v.s += d;
    this.trafficPose();
    this.ds[0] = d;
    this.dyn.step([v], this.ds, DT, this.net as unknown as TrafficNetwork);
  }

  /** The traffic pose as `TrafficSystem.updatePose` builds it: the chord of the two bumpers. */
  private trafficPose(): void {
    const v = this.v;
    const y = v.lat * 2.3;
    this.net.pointAt(0, v.s, this.p);
    this.net.pointAt(0, v.s - v.spec.length, this.q);
    const fx = this.p.x - this.p.hz * y;
    const fz = this.p.z + this.p.hx * y;
    const rx = this.q.x - this.q.hz * y;
    const rz = this.q.z + this.q.hx * y;
    const l = Math.hypot(fx - rx, fz - rz) || 1;
    v.x = (fx + rx) / 2;
    v.z = (fz + rz) / 2;
    v.hx = (fx - rx) / l;
    v.hz = (fz - rz) / l;
  }

  f(k: number): number {
    return this.dyn.cur[k] as number;
  }

  /** The drawn pose at the end of the last tick. */
  pose(): { x: number; z: number; hx: number; hz: number; psi: number } {
    const c = this.dyn.cur;
    const hx = c[DYN.HX] as number;
    const hz = c[DYN.HZ] as number;
    return { x: c[DYN.X] as number, z: c[DYN.Z] as number, hx, hz, psi: Math.atan2(hz, hx) };
  }

  /** A body-frame point of the drawn pose at α (x forward from the body centre). */
  at(xb: number, alpha = 1): { x: number; z: number } {
    const a = this.dyn.prev;
    const c = this.dyn.cur;
    const lerp = (k: number) => (a[k] as number) + ((c[k] as number) - (a[k] as number)) * alpha;
    let hx = lerp(DYN.HX);
    let hz = lerp(DYN.HZ);
    const l = Math.hypot(hx, hz);
    hx /= l;
    hz /= l;
    return { x: lerp(DYN.X) + xb * hx, z: lerp(DYN.Z) + xb * hz };
  }
}

export { DYN, DYN_STRIDE };
