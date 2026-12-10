/**
 * Phase 6A unit tests: the mechanical spec table and the maths of the derived dynamics
 * (Ackermann steering, wheel spin, body springs), driven by synthetic poses.
 */
import { describe, expect, it } from 'vitest';
import { SPECS, VEHICLE_KINDS } from '../src/simulation/traffic/Vehicle';
import type { VehicleKind } from '../src/simulation/traffic/Vehicle';
import { MECH_VARIANTS, maxCurvature, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import type { VehicleMechanics } from '../src/simulation/traffic/VehicleMechanics';
import { DYN, DYN_STRIDE, MOTION, ackermann, maxBicycleSteer, wrapPhase } from '../src/simulation/traffic/VehicleDynamics';
import type { TrafficNetwork } from '../src/simulation/traffic/TrafficNetwork';
import { Rig } from './support/pathRig';

const DEG = Math.PI / 180;
const DT = 1 / 30;

function allMechanics(): { kind: VehicleKind; variant: number; m: VehicleMechanics }[] {
  const out: { kind: VehicleKind; variant: number; m: VehicleMechanics }[] = [];
  for (const kind of VEHICLE_KINDS) for (let variant = 0; variant < MECH_VARIANTS[kind]; variant++) out.push({ kind, variant, m: mechanicsFor(kind, variant) });
  return out;
}

const cot = (a: number) => 1 / Math.tan(a);

/**
 * The vehicle runs on a recorded lane centre (tests/support/pathRig.ts): `tick(d, dψ)` drives d
 * metres turning by dψ, and the dynamics layer reads the path back as it does in the city.
 */

describe('6A · vehicle mechanics table', () => {
  it('covers every kind and variant with a body the size the simulation drives', () => {
    const list = allMechanics();
    expect(list.length).toBe(10);
    expect(MECH_VARIANTS.car).toBe(4);
    for (const { kind, variant, m } of list) {
      const tag = `${kind}/${variant} (${m.body})`;
      const spec = SPECS[kind];
      expect(Math.abs(m.length - spec.length), `${tag} length`).toBeLessThanOrEqual(0.1);
      expect(Math.abs(m.width - spec.width), `${tag} width`).toBeLessThanOrEqual(0.1);
      expect(m.wheelbase, `${tag} wheelbase`).toBeGreaterThan(1.5);
      expect(m.wheelRadius, tag).toBeGreaterThan(0.25);
      expect(m.wheelRadius, tag).toBeLessThan(0.6);
      expect(m.rimRatio, tag).toBeGreaterThan(0.4);
      expect(m.rimRatio, tag).toBeLessThan(0.8);
      expect(m.tyreWidth, tag).toBeGreaterThan(0.15);
      expect(m.axles.length, tag).toBeGreaterThanOrEqual(2);
      // the front axle steers, no rear axle does
      expect(m.axles[0]?.steered, tag).toBe(true);
      for (const a of m.axles.slice(1)) expect(a.steered, `${tag} rear axle at ${a.x}`).toBe(false);
      // axles front to back, wheels inside the body length, tyres inside the body width (+ 0.1 m)
      for (let i = 1; i < m.axles.length; i++) expect((m.axles[i] as { x: number }).x).toBeLessThan((m.axles[i - 1] as { x: number }).x);
      for (const a of m.axles) {
        expect(Math.abs(a.x) + m.wheelRadius, `${tag} axle ${a.x} inside the body`).toBeLessThanOrEqual(m.length / 2);
        expect(a.track + m.tyreWidth * (a.dual ? 2 : 1), `${tag} track`).toBeLessThanOrEqual(m.width + 0.1);
      }
      const rears = m.axles.slice(1).map((a) => a.x);
      expect(m.rearRefX).toBeCloseTo(rears.reduce((s, x) => s + x, 0) / rears.length, 9);
      expect(m.wheelbase).toBeCloseTo((m.axles[0] as { x: number }).x - m.rearRefX, 9);
      expect(m.frontOverhang).toBeCloseTo(m.length / 2 - (m.axles[0] as { x: number }).x, 9);
      expect(m.frontTrack).toBe(m.axles[0]?.track);
      // steering and suspension in sane ranges
      expect(m.maxSteer, tag).toBeGreaterThanOrEqual(35 * DEG);
      expect(m.maxSteer, tag).toBeLessThanOrEqual(50 * DEG);
      expect(m.steerRate, tag).toBeGreaterThan(30 * DEG);
      expect(m.suspensionHz, tag).toBeGreaterThanOrEqual(1);
      expect(m.suspensionHz, tag).toBeLessThanOrEqual(2);
      expect(m.damping, tag).toBeGreaterThan(0.4);
      expect(m.damping, tag).toBeLessThan(1);
      // Phase 6C: the soft SUV and pickup suspension allows a little more travel; every other body keeps the 6A limits
      const soft = m.body === 'suv' || m.body === 'pickup';
      expect(m.rollMax, tag).toBeLessThanOrEqual((soft ? 3 : 2.5) * DEG + 1e-12);
      expect(m.pitchMax, tag).toBeLessThanOrEqual((soft ? 2.3 : 2) * DEG + 1e-12);
      expect(m.rollCentreHeight, tag).toBeGreaterThan(0.2);
      expect(Object.isFrozen(m), `${tag} frozen`).toBe(true);
    }
  });

  it('matches the v0.5.2 models’ axles where the body length agrees', () => {
    expect(mechanicsFor('car', 0).wheelbase).toBeCloseTo(2.7, 9);
    expect(mechanicsFor('car', 0).frontTrack).toBeCloseTo(1.58, 9);
    expect(mechanicsFor('bus', 0).wheelbase).toBeCloseTo(6.0, 9);
    expect(mechanicsFor('truck', 0).wheelbase).toBeCloseTo(5.1, 9);
    expect(mechanicsFor('fire', 0).wheelbase).toBeCloseTo(5.8, 9);
    expect(mechanicsFor('ambulance', 0).wheelbase).toBeCloseTo(4.1, 9);
    expect(mechanicsFor('truck', 0).axles.map((a) => a.x)).toEqual([2.8, -1.7, -2.9]);
  });

  it('wraps out-of-range car variants and ignores the variant for other kinds', () => {
    expect(mechanicsFor('car', 4)).toBe(mechanicsFor('car', 0));
    expect(mechanicsFor('car', -1)).toBe(mechanicsFor('car', 3));
    expect(mechanicsFor('bus', 2)).toBe(mechanicsFor('bus', 0));
  });
});

describe('6A · Ackermann steering', () => {
  const out = { left: 0, right: 0 };

  it('keeps cot δ_out − cot δ_in = t_f / L for every vehicle and angle', () => {
    for (const { m } of allMechanics()) {
      const dMax = maxBicycleSteer(m);
      for (let k = 1; k <= 40; k++) {
        const d = (dMax * k) / 40;
        ackermann(d, m.wheelbase, m.frontTrack, out);
        expect(cot(out.left) - cot(out.right)).toBeCloseTo(m.frontTrack / m.wheelbase, 9);
        expect(out.right).toBeGreaterThan(out.left); // turning right: the right wheel is inside
        expect(out.right).toBeGreaterThan(d);
        expect(out.left).toBeLessThan(d);
        // the centre of rotation lies on the rear axle line, R = L / tan δ from the centre line
        const R = m.wheelbase / Math.tan(d);
        expect(Math.tan(out.right)).toBeCloseTo(m.wheelbase / (R - m.frontTrack / 2), 9);
        expect(Math.tan(out.left)).toBeCloseTo(m.wheelbase / (R + m.frontTrack / 2), 9);
      }
    }
  });

  it('mirrors left turns with negative angles, the left wheel inside', () => {
    const m = mechanicsFor('car', 0);
    for (const deg of [1, 5, 15, 25, 35]) {
      const r = { ...ackermann(deg * DEG, m.wheelbase, m.frontTrack, out) };
      const l = ackermann(-deg * DEG, m.wheelbase, m.frontTrack, out);
      expect(l.left).toBeCloseTo(-r.right, 12);
      expect(l.right).toBeCloseTo(-r.left, 12);
      expect(l.left).toBeLessThan(l.right); // more negative: the inner wheel turns more
      expect(l.left).toBeLessThan(0);
      expect(l.right).toBeLessThan(0);
    }
  });

  it('is straight at zero and reduces to the bicycle angle for a zero track', () => {
    ackermann(0, 2.7, 1.58, out);
    expect(out.left).toBe(0);
    expect(out.right).toBe(0);
    ackermann(0.4, 2.7, 0, out);
    expect(out.left).toBeCloseTo(0.4, 12);
    expect(out.right).toBeCloseTo(0.4, 12);
  });

  it('limits the inner wheel through the turning centre, not by clamping the wheels separately', () => {
    for (const { m } of allMechanics()) {
      const dMax = maxBicycleSteer(m);
      ackermann(dMax, m.wheelbase, m.frontTrack, out);
      expect(out.right).toBeCloseTo(m.maxSteer, 9); // inner wheel exactly at its limit
      // the outer wheel comes from the same centre, R = L / tan δ_max + t_f / 2
      const R = m.wheelbase / Math.tan(m.maxSteer) + m.frontTrack / 2;
      expect(R).toBeCloseTo(1 / maxCurvature(m), 9);
      expect(out.left).toBeCloseTo(Math.atan(m.wheelbase / (R + m.frontTrack / 2)), 9);
      expect(cot(out.left) - cot(out.right)).toBeCloseTo(m.frontTrack / m.wheelbase, 9);
    }
    // the worked example of the Phase 6 report: sedan, inner wheel at 40° → outer ≈ 29.4°
    const m = mechanicsFor('car', 0);
    const R = m.wheelbase / Math.tan(40 * DEG) + m.frontTrack / 2;
    expect(R).toBeCloseTo(4.01, 2);
    expect(Math.atan(m.wheelbase / (R + m.frontTrack / 2)) / DEG).toBeCloseTo(29.4, 1);
  });

  it('a turn tighter than the vehicle can steer holds the inner wheel at its limit with the identity intact', () => {
    for (const [kind, variant] of [['car', 0], ['car', 3], ['bus', 0], ['truck', 0]] as const) {
      const r = new Rig(kind, variant);
      const u = 5;
      // a lane 15 % tighter than the front axle's smallest circle L / sin δ_max
      const R = (0.85 * r.m.wheelbase) / Math.sin(maxBicycleSteer(r.m));
      for (let i = 0; i < 240; i++) r.tick(u * DT, (u * DT) / R);
      const left = r.f(DYN.SteerL);
      const right = r.f(DYN.SteerR);
      expect(right).toBeCloseTo(r.m.maxSteer, 5);
      expect(right).toBeLessThanOrEqual(r.m.maxSteer + 1e-6);
      expect(cot(left) - cot(right)).toBeCloseTo(r.m.frontTrack / r.m.wheelbase, 4);
    }
  });
});

describe('6A · steering from the pose', () => {
  it('follows a right-hand circle: both wheels right, the inner (right) one more, bicycle angle asin(L/R)', () => {
    const r = new Rig('car', 0);
    const u = 8;
    const R = 12;
    for (let i = 0; i < 120; i++) r.tick(u * DT, (u * DT) / R);
    // the lane centre is the front axle's circle: tan δ = L / R_rear, sin δ = L / R
    expect(r.dyn.bicycleSteer(0)).toBeCloseTo(Math.asin(r.m.wheelbase / R), 3);
    expect(r.f(DYN.SteerR)).toBeGreaterThan(r.f(DYN.SteerL));
    expect(r.f(DYN.SteerL)).toBeGreaterThan(0);
    // yaw rate u / R to the right, centripetal acceleration u² / R towards the right, steady speed
    expect(r.dyn.motion[MOTION.YawRate]).toBeCloseTo(u / R, 4);
    expect(r.dyn.motion[MOTION.ALat]).toBeCloseTo((u * u) / R, 3);
    expect(r.dyn.motion[MOTION.ALong]).toBeCloseTo(0, 4);
  });

  it('follows a left-hand circle with negative angles, the left wheel inside', () => {
    const r = new Rig('car', 1);
    const u = 6;
    const R = 9;
    for (let i = 0; i < 120; i++) r.tick(u * DT, -(u * DT) / R);
    expect(r.dyn.bicycleSteer(0)).toBeCloseTo(-Math.asin(r.m.wheelbase / R), 3);
    expect(r.f(DYN.SteerL)).toBeLessThan(r.f(DYN.SteerR));
    expect(r.f(DYN.SteerR)).toBeLessThan(0);
  });

  it('never turns the wheels faster than the steering rate', () => {
    const r = new Rig('car', 0);
    const lim = r.m.steerRate * DT + 1e-9;
    let prev = 0;
    for (let i = 0; i < 60; i++) {
      // an abrupt reversal from a hard right to a hard left
      r.tick(8 * DT, ((i < 30 ? 1 : -1) * 8 * DT) / 4);
      const d = r.dyn.bicycleSteer(0);
      expect(Math.abs(d - prev)).toBeLessThanOrEqual(lim);
      prev = d;
    }
  });

  it('holds the wheel at standstill mid-turn, and straightens with the path once rolling again', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 45; i++) r.tick(8 * DT, (8 * DT) / 10);
    const held = r.dyn.bicycleSteer(0);
    expect(held).toBeGreaterThan(0.1);
    // stopped mid-turn: the wheel, the pose and the wheels' phase stay exactly where they were
    const pose = r.pose();
    for (let i = 0; i < 90; i++) r.tick(0, 0);
    expect(r.dyn.bicycleSteer(0)).toBe(held);
    expect(r.pose()).toEqual(pose);
    // rolling away on a straight: the wheel returns to the centre, the body to the lane
    for (let i = 0; i < 150; i++) r.tick(6 * DT, 0);
    expect(Math.abs(r.dyn.bicycleSteer(0))).toBeLessThan(1e-3);
    expect(Math.abs(r.pose().psi - r.net.headingAt(r.v.s))).toBeLessThan(1e-3);
  });
});

describe('6A · wheel spin', () => {
  it('turns by −d / r for the distance actually travelled, wrapped to [0, 2π)', () => {
    for (const [kind, variant] of [['car', 0], ['car', 2], ['bus', 0], ['truck', 0], ['fire', 0]] as const) {
      const r = new Rig(kind, variant);
      let total = 0;
      let sum = 0;
      for (let i = 0; i < 300; i++) {
        const d = 0.05 + (i % 7) * 0.04;
        total += d;
        r.tick(d, 0);
        expect(r.f(DYN.DSpinF)).toBeCloseTo(-d / r.m.wheelRadius, 6);
        expect(r.f(DYN.DSpinR)).toBeCloseTo(r.f(DYN.DSpinF), 9); // on a straight both axles roll the same
        sum += r.f(DYN.DSpinF);
        expect(r.f(DYN.SpinF)).toBeGreaterThanOrEqual(0);
        expect(r.f(DYN.SpinF)).toBeLessThan(2 * Math.PI);
      }
      expect(sum).toBeCloseTo(-total / r.m.wheelRadius, 3);
      expect(r.f(DYN.SpinF)).toBeCloseTo(wrapPhase(-total / r.m.wheelRadius), 4);
      expect(r.f(DYN.SpinR)).toBeCloseTo(r.f(DYN.SpinF), 6);
    }
  });

  it('interpolates exactly across the wrap: prev + α·Δφ', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 1000; i++) {
      r.tick(0.3, 0);
      const prev = r.dyn.prev[DYN.SpinF] as number;
      const next = r.f(DYN.SpinF);
      const d = r.f(DYN.DSpinF);
      expect(wrapPhase(prev + d)).toBeCloseTo(wrapPhase(next), 4);
    }
  });

  it('does not turn while standing, and wrapPhase stays in range', () => {
    const r = new Rig('car', 0);
    r.tick(1, 0);
    const s = r.f(DYN.SpinF);
    for (let i = 0; i < 10; i++) r.tick(0, 0);
    expect(r.f(DYN.SpinF)).toBe(s);
    expect(r.f(DYN.DSpinF)).toBe(0);
    for (const a of [-1e6, -7, -2 * Math.PI, 0, 3, 2 * Math.PI, 1e6]) {
      const w = wrapPhase(a);
      expect(w).toBeGreaterThanOrEqual(0);
      expect(w).toBeLessThan(2 * Math.PI);
    }
    expect(r.f(DYN.Blur)).toBe(0);
  });

  it('blurs the spokes only when the wheel turns fast', () => {
    const r = new Rig('car', 0);
    r.tick(0.05, 0); // 1.5 m/s
    expect(r.f(DYN.Blur)).toBe(0);
    r.tick(11 * DT, 0); // 11 m/s: about 1.1 rad a tick
    expect(r.f(DYN.Blur)).toBeGreaterThan(0.5);
  });
});

describe('6A · body springs', () => {
  it('leans out of a right turn, dives under braking and squats under acceleration', () => {
    const r = new Rig('car', 0);
    const u = 8;
    const R = 15;
    for (let i = 0; i < 150; i++) r.tick(u * DT, (u * DT) / R);
    const aLat = (u * u) / R;
    expect(r.f(DYN.Roll)).toBeLessThan(0); // top leans left, outside of a right turn
    expect(r.f(DYN.Roll)).toBeCloseTo(Math.max(-r.m.rollMax, -r.m.rollGain * aLat), 4);
    // braking at 3 m/s²: nose down (positive pitch) and a small drop
    let v = u;
    for (let i = 0; i < 40; i++) {
      v -= 3 * DT;
      r.tick(v * DT, 0);
    }
    expect(r.f(DYN.Pitch)).toBeGreaterThan(0);
    expect(r.f(DYN.Pitch)).toBeLessThanOrEqual(r.m.pitchMax * 1.15);
    expect(r.f(DYN.Heave)).toBeLessThan(0);
    // accelerating: squat (negative pitch)
    for (let i = 0; i < 40; i++) {
      v += 1.5 * DT;
      r.tick(v * DT, 0);
    }
    expect(r.f(DYN.Pitch)).toBeLessThan(0);
  });

  it('stays bounded and finite for any plausible input over 10⁶ steps', () => {
    for (const [kind, variant] of [['car', 0], ['bus', 0], ['ambulance', 0]] as const) {
      const r = new Rig(kind, variant);
      let seed = 12345;
      const rnd = () => ((seed = (Math.imul(seed, 1103515245) + 12345) >>> 0) / 4294967296);
      let v = 5;
      let k = 0;
      let maxRoll = 0;
      let maxPitch = 0;
      let maxHeave = 0;
      const n = kind === 'car' ? 1_000_000 : 200_000;
      for (let i = 0; i < n; i++) {
        if (i % 15 === 0) {
          v = Math.max(0, Math.min(14, v + (rnd() - 0.6) * 8)); // accelerations of −12 to +4 m/s²
          k = (rnd() - 0.5) * 0.5; // curvature up to 1/4 m⁻¹
        }
        r.tick(v * DT, v * DT * k);
        maxRoll = Math.max(maxRoll, Math.abs(r.f(DYN.Roll)));
        maxPitch = Math.max(maxPitch, Math.abs(r.f(DYN.Pitch)));
        maxHeave = Math.max(maxHeave, Math.abs(r.f(DYN.Heave)));
      }
      for (let o = 0; o < DYN_STRIDE; o++) expect(Number.isFinite(r.f(o))).toBe(true);
      // a damped spring tracking clamped targets overshoots them by at most a few tens of percent
      expect(maxRoll, kind).toBeLessThanOrEqual(r.m.rollMax * 1.5);
      expect(maxPitch, kind).toBeLessThanOrEqual(r.m.pitchMax * 1.5);
      expect(maxHeave, kind).toBeLessThanOrEqual(r.m.heaveMax * 1.5);
      expect(Math.abs(r.dyn.bicycleSteer(0))).toBeLessThanOrEqual(maxBicycleSteer(r.m) + 1e-9);
    }
  });

  it('settles to rest within 3 s once parked, and holds the wheel while standing', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 60; i++) r.tick(8 * DT, (8 * DT) / 12);
    for (let i = 0; i < 20; i++) r.tick(Math.max(0, 8 - i * 0.6) * DT, 0);
    r.v.state = 'parked';
    for (let i = 0; i < 90; i++) r.tick(0, 0);
    expect(Math.abs(r.f(DYN.Roll))).toBeLessThan(1e-4);
    expect(Math.abs(r.f(DYN.Pitch))).toBeLessThan(1e-4);
    expect(Math.abs(r.f(DYN.Heave))).toBeLessThan(1e-5);
  });

  it('recovers from a corrupt pose without NaN', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 30; i++) r.tick(8 * DT, 0.01);
    r.v.hx = Number.NaN;
    r.ds[0] = Number.NaN;
    r.dyn.step([r.v], r.ds, DT, r.net as unknown as TrafficNetwork);
    for (let o = 0; o < DYN_STRIDE; o++) {
      expect(Number.isFinite(r.dyn.cur[o] as number)).toBe(true);
      expect(Number.isFinite(r.dyn.prev[o] as number)).toBe(true);
    }
    r.v.hx = 1;
    r.v.hz = 0;
    for (let i = 0; i < 30; i++) r.tick(8 * DT, 0.01);
    for (let o = 0; o < DYN_STRIDE; o++) expect(Number.isFinite(r.f(o))).toBe(true);
  });

  it('snap resets interpolation, steering and springs but keeps the spin phase', () => {
    const r = new Rig('car', 0);
    for (let i = 0; i < 60; i++) r.tick(8 * DT, (8 * DT) / 10);
    const spin = r.f(DYN.SpinF);
    r.dyn.snap(0);
    for (let o = 0; o < DYN_STRIDE; o++) expect(r.dyn.prev[o]).toBe(r.dyn.cur[o]);
    expect(r.f(DYN.SteerL)).toBe(0);
    expect(r.f(DYN.Roll)).toBe(0);
    expect(r.f(DYN.DSpinF)).toBe(0);
    expect(r.f(DYN.SpinF)).toBe(spin);
    // the next step (a teleport tick: heading jumped) does not integrate across the jump
    r.v.hx = -1;
    r.v.hz = 0;
    r.dyn.step([r.v], r.ds, DT, r.net as unknown as TrafficNetwork);
    for (let o = 0; o < DYN_STRIDE; o++) expect(r.dyn.prev[o]).toBe(r.dyn.cur[o]);
    expect(r.dyn.bicycleSteer(0)).toBe(0);
  });
});
