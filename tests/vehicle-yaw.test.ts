/**
 * Phase 6D: the render pose (docs/phase-6-vehicle-architecture.md §14). Yaw follows the path, the
 * rear axle never slips sideways, lateral moves swing the body about its rear axle, and every
 * edge case (stop, reverse, park, teleport, steps in the traffic offset) stays continuous.
 */
import { describe, expect, it } from 'vitest';
import { DYN, DYN_STRIDE, LAT_YAW_MAX, maxBicycleSteer } from '../src/simulation/traffic/VehicleDynamics';
import { maxCurvature, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import { PARK_OFFSET } from '../src/simulation/traffic/TrafficNetwork';
import type { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import type { Vehicle } from '../src/simulation/traffic/Vehicle';
import { vehiclePose } from '../src/renderer/vehicles/RenderPose';
import { wheelMatrix } from '../src/renderer/vehicles/VehicleWheels';
import { wheelLayout } from '../src/renderer/vehicles/WheelLayout';
import { DT, Rig } from './support/pathRig';
import { world } from './support/world';

const DEG = Math.PI / 180;
const angle = (ax: number, az: number, bx: number, bz: number) => Math.atan2(ax * bz - az * bx, ax * bx + az * bz);
const smooth01 = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/**
 * Sideways slip of the drawn rear axle over the last tick, rad (0: it moved along the body). The
 * fixed-step tractrix moves the rear axle along the body as it is at the end of the tick, so that
 * is the heading it is measured against (against the mid-tick heading it reads half a yaw step).
 */
function rearSlip(r: Rig): number {
  const a = r.at(r.m.rearRefX, 0);
  const b = r.at(r.m.rearRefX, 1);
  const c = r.dyn.cur;
  const hx = c[DYN.HX] as number;
  const hz = c[DYN.HZ] as number;
  const dx = b.x - a.x;
  const dz = b.z - a.z;
  if (Math.hypot(dx, dz) < 1e-6) return 0;
  // forward or backward along the body is no slip
  const s = Math.abs(angle(hx, hz, dx, dz));
  return Math.min(s, Math.PI - s);
}

/** Heading change of the drawn pose over the last tick, rad. */
function yawStep(r: Rig): number {
  const p = r.dyn.prev;
  const c = r.dyn.cur;
  return angle(p[DYN.HX] as number, p[DYN.HZ] as number, c[DYN.HX] as number, c[DYN.HZ] as number);
}

describe('6D · yaw follows the path', () => {
  it('straight: the drawn pose is the traffic pose, heading fixed, wheels straight, no yaw', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 120; i++) {
      r.tick(10 * DT, 0);
      const p = r.pose();
      expect(p.x).toBeCloseTo(r.v.x, 4); // Float32 at 128 m
      expect(p.z).toBeCloseTo(r.v.z, 4);
      expect(p.psi).toBeCloseTo(0, 9);
      expect(r.dyn.bicycleSteer(0)).toBe(0);
      expect(rearSlip(r)).toBeLessThan(1e-6);
    }
  });

  for (const [name, kind, R] of [['gentle', 'car', 40], ['tight', 'car', 8], ['bus tight', 'bus', 14]] as const) {
    it(`${name} curve (R ${R} m): front axle on the lane, rear axle trails it without slip, steering asin(L/R)`, () => {
      const r = new Rig(kind, 0);
      const u = 6;
      for (let i = 0; i < 400; i++) r.tick(u * DT, (u * DT) / R);
      const L = r.m.wheelbase;
      // the lane is a circle of radius R; find its centre from two lane points
      const f = r.at(r.m.rearRefX + L);
      const rr = r.at(r.m.rearRefX);
      const lane = { x: 0, z: 0, hx: 0, hz: 0 };
      r.net.pointAt(0, r.v.s - r.m.frontOverhang, lane);
      const cx = lane.x - lane.hz * R;
      const cz = lane.z + lane.hx * R;
      expect(Math.hypot(f.x - cx, f.z - cz)).toBeCloseTo(R, 4);
      // the rear axle runs on the inner circle of a bicycle at that front radius
      expect(Math.hypot(rr.x - cx, rr.z - cz)).toBeCloseTo(Math.sqrt(R * R - L * L), 1);
      for (let i = 0; i < 30; i++) {
        r.tick(u * DT, (u * DT) / R);
        expect(rearSlip(r)).toBeLessThan(0.2 * DEG);
        expect(yawStep(r)).toBeCloseTo((u * DT) / R, 4);
      }
      expect(r.dyn.bicycleSteer(0)).toBeCloseTo(Math.asin(L / R), 2);
    });
  }

  it('a 90° turn: steering rises on entry and falls on exit within its rate, yaw continuous, rear never slips', () => {
    for (const [kind, R] of [['car', 6], ['taxi', 7], ['truck', 9], ['bus', 10], ['fire', 10]] as const) {
      const r = new Rig(kind, 0);
      const u = 4;
      const lim = r.m.steerRate * DT + 1e-9;
      const kMax = Math.tan(maxBicycleSteer(r.m)) / r.m.wheelbase;
      let prev = 0;
      let entryPeak = 0;
      let peak = 0;
      let maxSlip = 0;
      const turnLen = (Math.PI / 2) * R;
      const ticks = Math.round(turnLen / (u * DT));
      for (let i = 0; i < 60; i++) r.tick(u * DT, 0);
      for (let i = 0; i < ticks + 450; i++) {
        const inTurn = i < ticks;
        r.tick(u * DT, inTurn ? (Math.PI / 2) / ticks : 0);
        const d = r.dyn.bicycleSteer(0);
        expect(Math.abs(d - prev), kind).toBeLessThanOrEqual(lim);
        expect(Math.abs(d)).toBeLessThanOrEqual(maxBicycleSteer(r.m) + 1e-9);
        // the body never turns faster than its tightest curvature allows over the distance rolled
        expect(Math.abs(yawStep(r)), kind).toBeLessThanOrEqual(u * DT * kMax * 1.0001 + 1e-9);
        // entry (until the front axle, an overhang behind the bumper, is well into the arc): the wheel winds in
        if (i < (r.m.frontOverhang + 0.5) / (u * DT)) {
          expect(d).toBeGreaterThanOrEqual(prev - 1e-12);
          entryPeak = d;
        }
        maxSlip = Math.max(maxSlip, rearSlip(r));
        peak = Math.max(peak, d);
        prev = d;
      }
      expect(entryPeak).toBeGreaterThan(0.01);
      // a 90° corner of a few metres’ radius takes most of the lock
      expect(peak, kind).toBeGreaterThan(0.5 * maxBicycleSteer(r.m));
      expect(maxSlip, kind).toBeLessThan(0.2 * DEG);
      // 60 m out on the exit straight (the tractrix settles over a few wheelbases): wheels centred, body along the lane
      expect(Math.abs(r.dyn.bicycleSteer(0))).toBeLessThan(1e-3);
      expect(Math.abs(angle(Math.cos(r.net.headingAt(r.v.s)), Math.sin(r.net.headingAt(r.v.s)), r.pose().hx, r.pose().hz))).toBeLessThan(1e-3);
    }
  });

  it('stopping mid-turn holds the pose, the wheel and the spin; moving off continues without a jump', () => {
    const r = new Rig('car', 2);
    for (let i = 0; i < 40; i++) r.tick(5 * DT, (5 * DT) / 9);
    const p = r.pose();
    const d = r.dyn.bicycleSteer(0);
    for (let i = 0; i < 60; i++) {
      r.tick(0, 0);
      expect(r.pose()).toEqual(p);
      expect(r.dyn.bicycleSteer(0)).toBe(d);
      expect(r.f(DYN.DSpinF)).toBe(0);
      expect(r.f(DYN.DSpinR)).toBe(0);
      expect(r.dyn.motion[0]).toBeCloseTo(0, 10);
    }
    r.tick(0.05, 0.05 / 9);
    expect(Math.hypot(r.pose().x - p.x, r.pose().z - p.z)).toBeLessThan(0.06);
    expect(Math.abs(yawStep(r))).toBeLessThan(0.01);
  });

  it('reversing back along the path: rear axle still without slip, wheels roll backwards', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 60; i++) r.tick(4 * DT, (4 * DT) / 12);
    for (let i = 0; i < 40; i++) {
      r.tick(-1.5 * DT, 0);
      expect(rearSlip(r)).toBeLessThan(0.5 * DEG);
      expect(r.f(DYN.DSpinF)).toBeGreaterThan(0);
      expect(r.f(DYN.DSpinR)).toBeGreaterThan(0);
      for (let o = 0; o < DYN_STRIDE; o++) expect(Number.isFinite(r.f(o))).toBe(true);
    }
    // the body stays with the lane it backs along
    const lane = r.net.headingAt(r.v.s - r.m.frontOverhang);
    expect(Math.abs(angle(Math.cos(lane), Math.sin(lane), r.pose().hx, r.pose().hz))).toBeLessThan(12 * DEG);
  });
});

describe('6D · rear wheels and axles', () => {
  it('the rear axle rolls the inner, shorter circle: rear spin / front spin = cos δ in a steady turn', () => {
    const r = new Rig('car', 0);
    const R = 7;
    for (let i = 0; i < 300; i++) r.tick(5 * DT, (5 * DT) / R);
    const ratio = r.f(DYN.DSpinR) / r.f(DYN.DSpinF);
    // continuous bicycle: cos δ = √(R² − L²) / R; the fixed step runs the rear a little inside that
    expect(Math.abs(ratio - Math.sqrt(R * R - r.m.wheelbase ** 2) / R)).toBeLessThan(0.01);
    expect(ratio).toBeLessThan(1);
  });

  it('every mechanics entry keeps its rear axles unsteered (steering is the front axle’s alone)', () => {
    for (const kind of ['car', 'taxi', 'police', 'ambulance', 'bus', 'truck', 'fire'] as const) {
      const m = mechanicsFor(kind, 0);
      for (const ax of m.axles) if (!ax.steered) expect(ax.x).toBeLessThan(m.rearRefX + m.wheelbase - 0.5);
      expect(m.axles.some((a) => a.steered)).toBe(true);
    }
  });
});

describe('6D · lateral moves', () => {
  it('pull-in to a kerb slot: yaw by the lateral slope, rear axle without slip, ends parallel on the traffic pose', () => {
    for (const kind of ['car', 'taxi', 'truck'] as const) {
      const r = new Rig(kind, 0);
      for (let i = 0; i < 60; i++) r.tick(4 * DT, 0);
      const s0 = r.v.s;
      let maxPsi = 0;
      let maxSlip = 0;
      for (let i = 0; i < 120; i++) {
        r.v.lat = smooth01((r.v.s + 3 * DT - s0) / 9);
        r.tick(3 * DT, 0);
        maxPsi = Math.max(maxPsi, Math.abs(r.pose().psi));
        maxSlip = Math.max(maxSlip, rearSlip(r));
      }
      expect(maxPsi, kind).toBeGreaterThan(5 * DEG);
      expect(maxPsi, kind).toBeLessThanOrEqual(LAT_YAW_MAX + 1e-9);
      expect(maxSlip, kind).toBeLessThan(kind === 'truck' ? 6 * DEG : 2 * DEG);
      // settled: parallel to the lane, on the traffic pose
      expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
      expect(r.pose().x).toBeCloseTo(r.v.x, 4);
      expect(r.pose().z).toBeCloseTo(r.v.z, 4);
    }
  });

  it('a step in the traffic offset (a bus leaving its stop) is let out without a jump and ends on the traffic pose', () => {
    const r = new Rig('bus', 0);
    r.v.lat = 0.85;
    for (let i = 0; i < 60; i++) r.tick(3 * DT, 0);
    const z0 = r.pose().z;
    r.v.lat = 1; // a 0.35 m step in one tick
    r.tick(0.02, 0);
    expect(Math.abs(r.pose().z - z0)).toBeLessThan(0.02);
    let maxStep = 0;
    let last = r.pose().z;
    for (let i = 0; i < 200; i++) {
      r.tick(3 * DT, 0);
      maxStep = Math.max(maxStep, Math.abs(r.pose().z - last));
      last = r.pose().z;
    }
    expect(maxStep).toBeLessThan(0.05);
    expect(r.pose().z).toBeCloseTo(r.v.z, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
  });
});

describe('6D · bus pull-away, yield and large-vehicle continuity', () => {
  it('bus pulling away from a stop after a long dwell (including angled arrival): zero jump on resume, no rear slip, settles parallel', () => {
    const r = new Rig('bus', 0);
    const kMax = maxCurvature(r.m);
    // Approach stop from lane centre, stopping mid-approach so the bus dwells angled (like bus#231 in alpha)
    r.v.lat = 0.55;
    for (let i = 0; i < 45; i++) r.tick(2 * DT, 0);
    const dwellPose = r.pose();
    expect(Math.abs(dwellPose.psi)).toBeGreaterThan(2 * DEG);

    // Long stationary dwell at bus stop (300 ticks = 10 s)
    r.v.state = 'dwelling';
    r.v.lat = 0.85;
    for (let i = 0; i < 300; i++) {
      r.tick(0, 0);
      expect(r.pose()).toEqual(dwellPose);
    }

    // Resume via tryRejoin: state flips to driving on a tick with ds = 0, lat still 0.85
    r.v.state = 'driving';
    r.tick(0, 0);
    expect(r.pose()).toEqual(dwellPose);

    // Next tick: traffic sets lat = 1 - smooth01(t) starting at 1.0 while accelerating from 0
    const s0 = r.v.s;
    let maxSlip = 0;
    let maxYawStep = 0;
    let prevPos = r.pose();
    for (let i = 0; i < 360; i++) {
      const speed = Math.min(4, (i + 1) * 1.1 * DT);
      const d = speed * DT;
      const t = (r.v.s + d - s0) / 7;
      r.v.lat = t >= 1 ? 0 : 1 - smooth01(t);
      r.tick(d, 0);
      const cur = r.pose();
      const ys = Math.abs(yawStep(r));
      maxYawStep = Math.max(maxYawStep, ys);
      maxSlip = Math.max(maxSlip, rearSlip(r));
      expect(ys).toBeLessThanOrEqual(d * kMax + 1e-5);
      // No single-tick lateral jump on start or pull-out
      if (i < 5) expect(Math.abs(cur.z - prevPos.z)).toBeLessThan(0.01);
      prevPos = cur;
    }
    expect(maxSlip).toBeLessThan(0.2 * DEG);
    expect(maxYawStep).toBeLessThan(2 * DEG);
    expect(r.pose().z).toBeCloseTo(0, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
  });

  it('bus first tick after spawning near a stop (lat jumps on tick 0): no jump or rear slip', () => {
    const r = new Rig('bus', 0);
    const z0 = r.pose().z;
    // Traffic immediately sets a large bus-stop approach lat on tick 0 while ds is tiny
    r.v.lat = 0.5324;
    r.tick(0.0005, 0);
    expect(Math.abs(r.pose().z - z0)).toBeLessThan(0.005);
    expect(Math.abs(yawStep(r))).toBeLessThan(0.1 * DEG);
    expect(rearSlip(r)).toBeLessThan(0.2 * DEG);
    for (let i = 0; i < 60; i++) {
      r.v.lat = Math.min(0.85, 0.5324 + i * 0.005);
      r.tick(0.05, 0);
      expect(rearSlip(r)).toBeLessThan(0.2 * DEG);
    }
  });

  it('bus siren-yield ramp, 1.0 ↔ 0.98 oscillation and recovery (reproduces miniature bus#227): no 55° slip, bounded yaw', () => {
    const r = new Rig('bus', 0);
    const kMax = maxCurvature(r.m);
    for (let i = 0; i < 30; i++) r.tick(3 * DT, 0);
    let maxSlip = 0;
    let maxYaw = 0;
    // Phase 1: yieldT ramps 0 -> 1 at 1.1/s while slowing to 2.4 m/s
    for (let i = 0; i < 30; i++) {
      r.v.yieldT = Math.min(1, (i + 1) * DT * 1.1);
      r.v.lat = r.v.yieldT * 0.9;
      const d = (3.5 - i * 0.04) * DT;
      r.tick(d, 0);
      maxSlip = Math.max(maxSlip, rearSlip(r));
      const ys = Math.abs(yawStep(r));
      maxYaw = Math.max(maxYaw, ys);
      expect(ys).toBeLessThanOrEqual(d * kMax + 1e-5);
    }
    // Phase 2: yieldT oscillates 1.00 <-> 0.98 every tick (caused 54.9° slip before fix)
    for (let i = 0; i < 20; i++) {
      r.v.yieldT = i % 2 === 0 ? 0.98 : 1.0;
      r.v.lat = r.v.yieldT * 0.9;
      const d = 2.3 * DT;
      r.tick(d, 0);
      maxSlip = Math.max(maxSlip, rearSlip(r));
      const ys = Math.abs(yawStep(r));
      maxYaw = Math.max(maxYaw, ys);
      expect(ys).toBeLessThanOrEqual(d * kMax + 1e-5);
    }
    // Phase 3: siren passes, yieldT ramps 1 -> 0 at -0.6/s, then drives straight
    for (let i = 0; i < 300; i++) {
      r.v.yieldT = Math.max(0, 1 - (i + 1) * DT * 0.6);
      r.v.lat = r.v.yieldT * 0.9;
      const d = 2.4 * DT;
      r.tick(d, 0);
      maxSlip = Math.max(maxSlip, rearSlip(r));
      const ys = Math.abs(yawStep(r));
      maxYaw = Math.max(maxYaw, ys);
      expect(ys).toBeLessThanOrEqual(d * kMax + 1e-5);
    }
    expect(maxSlip).toBeLessThan(0.2 * DEG);
    expect(maxYaw).toBeLessThan(1.5 * DEG);
    expect(r.pose().z).toBeCloseTo(0, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
  });

  it('bus and truck 7 m pull-out transitions stay within steering curvature with zero rear slip and settle on lane centre', () => {
    for (const kind of ['bus', 'truck'] as const) {
      const r = new Rig(kind, 0);
      const kMax = maxCurvature(r.m);
      r.v.lat = 1;
      r.v.x = r.v.s - r.v.spec.length / 2;
      r.v.z = PARK_OFFSET;
      r.v.hx = 1;
      r.v.hz = 0;
      r.dyn.snap(0);
      r.dyn.step([r.v], r.ds, DT, r.net as never);
      const s0 = r.v.s;
      let maxSlip = 0;
      let maxPsi = 0;
      for (let i = 0; i < 300; i++) {
        const d = 3 * DT;
        r.v.lat = 1 - smooth01((r.v.s + d - s0) / 7);
        r.tick(d, 0);
        maxSlip = Math.max(maxSlip, rearSlip(r));
        maxPsi = Math.max(maxPsi, Math.abs(r.pose().psi));
        expect(Math.abs(yawStep(r)), kind).toBeLessThanOrEqual(d * kMax + 1e-5);
      }
      expect(maxSlip, kind).toBeLessThan(0.2 * DEG);
      expect(maxPsi, kind).toBeGreaterThan(5 * DEG);
      expect(maxPsi, kind).toBeLessThanOrEqual(LAT_YAW_MAX + 1e-6);
      expect(r.pose().z, kind).toBeCloseTo(0, 4);
      expect(Math.abs(r.pose().psi), kind).toBeLessThan(1e-6);
    }
  });
});

describe('6D · taxi short-trip continuity', () => {
  it('short same-lane trips (7 m and 4 m) where pull-out and pull-in meet at a kink stay smooth with aligned parking', () => {
    for (const span of [7, 4]) {
      const r = new Rig('taxi', 0);
      const kMax = maxCurvature(r.m);
      const s0 = r.v.s;
      r.v.lat = 1;
      r.v.x = s0 - r.v.spec.length / 2;
      r.v.z = PARK_OFFSET;
      r.v.hx = 1;
      r.v.hz = 0;
      r.v.route = [0];
      r.v.ri = 0;
      r.v.loop = false;
      r.v.departLane = 0;
      r.v.departFront = s0;
      r.v.destFront = s0 + span;
      r.v.destSlots = [0];
      r.dyn.snap(0);
      r.dyn.step([r.v], r.ds, DT, r.net as never);

      let maxSlip = 0;
      let prevYaw = 0;
      const ticks = Math.round(span / (2 * DT));
      for (let i = 0; i < ticks; i++) {
        const d = span / ticks;
        const nextS = r.v.s + d;
        const out = 1 - smooth01((nextS - s0) / 7);
        const inn = smooth01(1 - (s0 + span - nextS) / 9);
        r.v.lat = Math.max(out, inn); // kinked traffic profile
        r.tick(d, 0);
        const ys = yawStep(r);
        maxSlip = Math.max(maxSlip, rearSlip(r));
        expect(Math.abs(ys)).toBeLessThanOrEqual(d * kMax + 1e-5);
        // Smooth yaw derivative: no abrupt reversal spike at the midpoint
        expect(Math.abs(ys - prevYaw)).toBeLessThan(1.5 * DEG);
        prevYaw = ys;
      }
      expect(maxSlip, `span ${span}m`).toBeLessThan(0.2 * DEG);
      // Preserves final parking alignment at the destination slot
      expect(Math.abs(r.pose().z - PARK_OFFSET), `span ${span}m end z`).toBeLessThan(0.03);
      expect(Math.abs(r.pose().psi), `span ${span}m end psi`).toBeLessThan(2 * DEG);
    }
  });

  it('consecutive short lateral manoeuvres stay continuous without rear slip', () => {
    const r = new Rig('taxi', 0);
    const kMax = maxCurvature(r.m);
    for (let i = 0; i < 30; i++) r.tick(3 * DT, 0);
    let maxSlip = 0;
    // Pull in over 5 m, immediately pull out over 5 m, then pull in again over 9 m + settle
    const phases: [number, (t: number) => number][] = [
      [50, (t) => smooth01(t)],
      [50, (t) => 1 - smooth01(t)],
      [90, (t) => smooth01(t)],
      [60, () => 1],
    ];
    for (const [steps, fn] of phases) {
      for (let i = 0; i < steps; i++) {
        const d = 3 * DT;
        r.v.lat = fn((i + 1) / steps);
        r.tick(d, 0);
        maxSlip = Math.max(maxSlip, rearSlip(r));
        expect(Math.abs(yawStep(r))).toBeLessThanOrEqual(d * kMax + 1e-5);
      }
    }
    expect(maxSlip).toBeLessThan(0.2 * DEG);
    expect(r.pose().z).toBeCloseTo(PARK_OFFSET, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
  });
});

describe('6D · stationary yielding and rendered poses', () => {
  it('stationary vehicle yielding to a siren does not translate or rotate sideways, then steers smoothly on resumption', () => {
    const r = new Rig('car', 0);
    const kMax = maxCurvature(r.m);
    for (let i = 0; i < 30; i++) r.tick(4 * DT, 0);
    const stoppedPose = r.pose();
    const trafficShim = { dynamics: r.dyn } as unknown as TrafficSystem;
    const out = { x: 0, z: 0, hx: 1, hz: 0 };

    // Stopped at a red light while siren causes yieldT to ramp 0 -> 1 (lat 0 -> 0.9, 2.07 m)
    for (let i = 0; i < 45; i++) {
      r.v.yieldT = Math.min(1, (i + 1) * DT * 1.1);
      r.v.lat = r.v.yieldT * 0.9;
      r.tick(0, 0);
      expect(r.pose()).toEqual(stoppedPose);
      // Actual interpolated rendered pose must also stay completely stationary
      for (const a of [0, 0.5, 1]) {
        vehiclePose(trafficShim, r.v, a, out);
        expect(out.x).toBe(stoppedPose.x);
        expect(out.z).toBe(stoppedPose.z);
        expect(out.hx).toBe(stoppedPose.hx);
        expect(out.hz).toBe(stoppedPose.hz);
      }
    }

    // Movement resumes while still yielding: smoothly steers to the yielded offset with zero slip
    let maxSlip = 0;
    for (let i = 0; i < 150; i++) {
      const d = Math.min(3, (i + 1) * 0.15) * DT;
      r.tick(d, 0);
      maxSlip = Math.max(maxSlip, rearSlip(r));
      expect(Math.abs(yawStep(r))).toBeLessThanOrEqual(d * kMax + 1e-5);
    }
    expect(maxSlip).toBeLessThan(0.2 * DEG);
    expect(r.pose().z).toBeCloseTo(0.9 * PARK_OFFSET, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);

    // Siren passes: yieldT returns to 0 and vehicle smoothly rejoins lane centre
    for (let i = 0; i < 180; i++) {
      r.v.yieldT = Math.max(0, 1 - (i + 1) * DT * 0.6);
      r.v.lat = r.v.yieldT * 0.9;
      r.tick(3 * DT, 0);
      maxSlip = Math.max(maxSlip, rearSlip(r));
    }
    expect(maxSlip).toBeLessThan(0.2 * DEG);
    expect(r.pose().z).toBeCloseTo(0, 4);
    expect(Math.abs(r.pose().psi)).toBeLessThan(1e-6);
  });

  it('rendered poses and wheel matrices keep rear wheels aligned with chassis and front wheels steered naturally', () => {
    for (const kind of ['car', 'bus', 'truck'] as const) {
      const r = new Rig(kind, 0);
      const trafficShim = { dynamics: r.dyn } as unknown as TrafficSystem;
      const layout = wheelLayout(r.m);
      const M = new Float32Array(16);
      const p0 = { x: 0, z: 0, hx: 1, hz: 0 };
      const p1 = { x: 0, z: 0, hx: 1, hz: 0 };
      const s0 = r.v.s;
      let prevEnd = { x: 0, z: 0, hx: 1, hz: 0 };
      for (let i = 0; i < 120; i++) {
        const d = 3.5 * DT;
        // Combine a gentle curve with a lateral manoeuvre
        const dpsi = i >= 40 && i < 80 ? d / 12 : 0;
        r.v.lat = i < 40 ? smooth01((r.v.s + d - s0) / 9) : i >= 80 ? 1 - smooth01((i - 80) / 30) : 1;
        r.tick(d, dpsi);
        vehiclePose(trafficShim, r.v, 0, p0);
        if (i > 0) {
          expect(p0.x).toBeCloseTo(prevEnd.x, 5);
          expect(p0.z).toBeCloseTo(prevEnd.z, 5);
          expect(p0.hx).toBeCloseTo(prevEnd.hx, 5);
          expect(p0.hz).toBeCloseTo(prevEnd.hz, 5);
        }
        for (const a of [0.25, 0.5, 0.75, 1]) {
          vehiclePose(trafficShim, r.v, a, p1);
          expect(Number.isFinite(p1.x + p1.z + p1.hx + p1.hz)).toBe(true);
          const bodyPsi = Math.atan2(p1.hz, p1.hx);
          const sl = (r.dyn.prev[DYN.SteerL] as number) + ((r.dyn.cur[DYN.SteerL] as number) - (r.dyn.prev[DYN.SteerL] as number)) * a;
          const sr = (r.dyn.prev[DYN.SteerR] as number) + ((r.dyn.cur[DYN.SteerR] as number) - (r.dyn.prev[DYN.SteerR] as number)) * a;
          for (const wl of layout) {
            const steer = wl.steered ? (wl.side < 0 ? sl : sr) : 0;
            wheelMatrix(M, 0, p1.x, p1.z, p1.hx, p1.hz, wl.x, wl.y, wl.z, wl.radius, wl.width, steer, 0, wl.side);
            // Wheel axle is column 2 scaled by width; wheel forward roll direction is perpendicular in XZ
            const ax = (M[8] as number) / wl.width;
            const az = (M[10] as number) / wl.width;
            const rollX = wl.side * az;
            const rollZ = -wl.side * ax;
            const rel = angle(Math.cos(bodyPsi), Math.sin(bodyPsi), rollX, rollZ);
            if (!wl.steered) expect(Math.abs(rel), `${kind} rear wheel aligned`).toBeLessThan(1e-5);
            else expect(rel, `${kind} front wheel steered`).toBeCloseTo(steer, 5);
          }
        }
        prevEnd = { ...p1 };
      }
    }
  });
});

describe('6D · teleports and starts', () => {
  it('spawn: the drawn pose starts as the traffic pose', () => {
    const r = new Rig('ambulance', 0);
    const p = r.pose();
    expect(p.x).toBeCloseTo(r.v.x, 4);
    expect(p.z).toBeCloseTo(r.v.z, 4);
    expect(p.hx).toBeCloseTo(r.v.hx, 6);
  });

  it('snap (park, rescue, re-placement): the drawn pose jumps to the traffic pose with prev = cur, and restarts from it', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 60; i++) r.tick(8 * DT, (8 * DT) / 10);
    // teleport the traffic pose far away, heading reversed
    r.v.x = 500;
    r.v.z = -40;
    r.v.hx = -1;
    r.v.hz = 0;
    r.dyn.snap(0);
    r.dyn.step([r.v], r.ds, DT, r.net as never);
    const p = r.pose();
    expect(p.x).toBeCloseTo(500, 3);
    expect(p.z).toBeCloseTo(-40, 3);
    expect(p.hx).toBeCloseTo(-1, 6);
    for (let o = 0; o < DYN_STRIDE; o++) expect(r.dyn.prev[o]).toBe(r.dyn.cur[o]);
  });
});

describe('6D · in a running city', () => {
  it('rear axles do not slip in turns or lateral moves, stationary vehicles never slide, the drawn pose never jumps, parked poses are the traffic poses', () => {
    // miniature runs 4,300 ticks to cover bus#227 siren-yield oscillation (t=4216..4265);
    // alpha runs 3,600 ticks covering taxi#190 short trip (t=260..355) and bus#231 stop departure (t=0..410).
    for (const [seed, ticks] of [['miniature', 4300], ['alpha', 3600]] as const) {
      const w = world(seed, 8, 1, 7);
      const tr = w.tr;
      const d = tr.dynamics!;
      const dsBuf = (tr as unknown as { dsBuf: Float64Array }).dsBuf;
      const T = tr as unknown as Record<string, (v: Vehicle, ...a: unknown[]) => unknown>;
      const snapped = new Set<number>();
      for (const name of ['parkAt', 'placeOnLine']) {
        const f = (T[name] as (...a: unknown[]) => unknown).bind(tr);
        T[name] = (v: Vehicle, ...a: unknown[]) => {
          snapped.add(v.id);
          return f(v, ...a);
        };
      }
      const turnSlip: number[] = [];
      let maxAllSlip = 0;
      let stationarySlides = 0;
      let parked = 0;
      for (let t = 0; t < ticks; t++) {
        snapped.clear();
        w.sim.step();
        for (const v of tr.vehicles) {
          const o = v.id * DYN_STRIDE;
          const c = d.cur;
          const p = d.prev;
          for (let k = 0; k < DYN_STRIDE; k++) expect(Number.isFinite(c[o + k] as number)).toBe(true);
          const hx0 = p[o + DYN.HX] as number;
          const hz0 = p[o + DYN.HZ] as number;
          const hx1 = c[o + DYN.HX] as number;
          const hz1 = c[o + DYN.HZ] as number;
          const move = Math.hypot((c[o + DYN.X] as number) - (p[o + DYN.X] as number), (c[o + DYN.Z] as number) - (p[o + DYN.Z] as number));
          if (!snapped.has(v.id)) {
            expect(Math.abs(angle(hx0, hz0, hx1, hz1))).toBeLessThan(3 * DEG);
            expect(move).toBeLessThan(0.7);
            if (v.state === 'driving' && Math.abs(dsBuf[v.id] as number) <= 1e-5 && move > 1e-6) stationarySlides++;
          }
          if (v.state === 'parked') {
            expect(c[o + DYN.X]).toBe(Math.fround(v.x));
            expect(c[o + DYN.Z]).toBe(Math.fround(v.z));
            parked++;
          }
          if (v.state === 'driving') {
            // never far from the traffic pose
            expect(Math.hypot((c[o + DYN.X] as number) - v.x, (c[o + DYN.Z] as number) - v.z)).toBeLessThan(1.8);
            if (move * 30 > 0.5 && !snapped.has(v.id)) {
              const rx = mechanicsFor(v.kind, v.variant).rearRefX;
              const dx = (c[o + DYN.X] as number) + rx * hx1 - (p[o + DYN.X] as number) - rx * hx0;
              const dz = (c[o + DYN.Z] as number) + rx * hz1 - (p[o + DYN.Z] as number) - rx * hz0;
              if (Math.hypot(dx, dz) > 1e-5) {
                const s = Math.abs(angle(hx1, hz1, dx, dz));
                const slip = Math.min(s, Math.PI - s);
                if (slip > maxAllSlip) maxAllSlip = slip;
                if (tr.net.edge(v.edge).kind === 'turn' && move * 30 > 1) turnSlip.push(slip);
              }
            }
          }
        }
      }
      turnSlip.sort((a, b) => a - b);
      expect(turnSlip.length).toBeGreaterThan(5000);
      expect(turnSlip[Math.floor(turnSlip.length * 0.99)]!, seed).toBeLessThan(1.5 * DEG);
      expect(turnSlip[turnSlip.length - 1]!, seed).toBeLessThan(3 * DEG);
      expect(maxAllSlip, `${seed} max rear slip across all turns & lateral moves`).toBeLessThan(1 * DEG);
      expect(stationarySlides, `${seed} stationary vehicle slides`).toBe(0);
      expect(parked).toBeGreaterThan(1000);
    }
  }, 300000);
});
