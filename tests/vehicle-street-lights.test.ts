import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { VEHICLE_KINDS } from '../src/simulation/traffic/Vehicle';
import { MECH_VARIANTS, mechanicsFor } from '../src/simulation/traffic/VehicleMechanics';
import {
  HEADLIGHT_STEER_GAIN,
  HEADLIGHT_STEER_MAX,
  VEHICLE_LIGHT_SPECS,
  createEmergencySample,
  headlightAimInto,
  sampleEmergencyPattern,
  smoothBrakeState,
  streetLampActivation,
  vehicleLightSpecFor,
} from '../src/renderer/vehicles/VehicleLights';
import type { EmergencyPattern } from '../src/renderer/vehicles/VehicleLights';
import { vehicleGeometry } from '../src/renderer/VehicleModels';
import { DynamicLightPool } from '../src/renderer/DynamicLightPool';
import { Lighting } from '../src/renderer/Lighting';
import { QUALITY_PRESETS } from '../src/renderer/QualitySettings';
import { Materials } from '../src/renderer/Materials';
import { TrafficView } from '../src/renderer/TrafficView';
import { TrafficSystem } from '../src/simulation/traffic/TrafficSystem';
import { generateCity } from '../src/world/CityGenerator';
import { cloneConfig } from '../src/core/Config';
import { computeLighting, windowsLitAt } from '../src/environment/DayNight';

describe('Phase 7B · vehicle light metadata & body alignment', () => {
  it('defines valid headlight, taillight, and emergency mounts for all 10 vehicle classes', () => {
    const styles = Object.keys(VEHICLE_LIGHT_SPECS);
    expect(styles).toHaveLength(10);

    for (const kind of VEHICLE_KINDS) {
      const variants = MECH_VARIANTS[kind];
      for (let v = 0; v < variants; v++) {
        const mech = mechanicsFor(kind, v);
        const spec = vehicleLightSpecFor(kind, v);
        expect(spec.body).toBe(mech.body);

        // Headlights sit at the front nose, within body width and above wheel centre.
        expect(spec.headX).toBeGreaterThan(mech.length * 0.44);
        expect(spec.headX).toBeLessThanOrEqual(mech.length * 0.51);
        expect(spec.headY).toBeGreaterThan(0.5);
        expect(spec.headY).toBeLessThan(1.4);
        expect(spec.headZ).toBeGreaterThan(0.4);
        expect(spec.headZ).toBeLessThan(mech.width * 0.5);
        expect(spec.beamLength).toBeGreaterThan(9);
        expect(spec.beamWidth).toBeGreaterThan(3.5);
        expect(spec.spotDistance).toBeGreaterThan(15);

        // Taillights sit at the rear, symmetric left/right.
        expect(spec.tailX).toBeLessThan(-mech.length * 0.44);
        expect(spec.tailX).toBeGreaterThanOrEqual(-mech.length * 0.51);
        expect(spec.tailY).toBeGreaterThan(0.6);
        expect(spec.tailZ).toBeGreaterThan(0.4);
        expect(spec.tailZ).toBeLessThanOrEqual(mech.width * 0.5);

        // Verify the rendered 3D body geometry actually contains headlight (1) and taillight (2) emitters.
        const geo = vehicleGeometry(kind, v, 'high');
        const emit = geo.getAttribute('aEmit') as THREE.BufferAttribute;
        let hasHead = false;
        let hasTail = false;
        let hasRedBeacon = false;
        let hasBlueBeacon = false;
        for (let i = 0; i < emit.count; i++) {
          const e = emit.getX(i);
          if (e === 1) hasHead = true;
          else if (e === 2) hasTail = true;
          else if (e === 3) hasRedBeacon = true;
          else if (e === 5) hasBlueBeacon = true;
        }
        geo.dispose();
        expect(hasHead, `${spec.body} has headlight emitter`).toBe(true);
        expect(hasTail, `${spec.body} has taillight emitter`).toBe(true);

        const isEmerg = kind === 'police' || kind === 'ambulance' || kind === 'fire';
        if (isEmerg) {
          expect(spec.emergency).not.toBeNull();
          expect(hasRedBeacon, `${spec.body} has red beacon`).toBe(true);
          expect(hasBlueBeacon, `${spec.body} has blue beacon`).toBe(true);
          expect(spec.emergency!.lightY).toBeGreaterThan(1.4);
          expect(spec.emergency!.beacons.length).toBeGreaterThanOrEqual(2);
        } else {
          expect(spec.emergency).toBeNull();
        }
      }
    }
  });

  it('aligns headlight aim with vehicle heading and front-wheel steering angle', () => {
    const out = { hx: 0, hz: 0, steerAngle: 0 };

    // Straight ahead keeps exact heading.
    headlightAimInto(1, 0, 0, 0, out);
    expect(out.hx).toBeCloseTo(1, 6);
    expect(out.hz).toBeCloseTo(0, 6);
    expect(out.steerAngle).toBe(0);

    // Steering right (+steer) turns heading (+1, 0) toward +z right.
    headlightAimInto(1, 0, 0.3, 0.34, out);
    expect(out.hz).toBeGreaterThan(0.1);
    expect(Math.hypot(out.hx, out.hz)).toBeCloseTo(1, 6);
    expect(out.steerAngle).toBeCloseTo(0.32 * HEADLIGHT_STEER_GAIN, 5);

    // Steering left (-steer) turns heading (+1, 0) toward -z left.
    headlightAimInto(1, 0, -0.34, -0.3, out);
    expect(out.hz).toBeLessThan(-0.1);
    expect(Math.hypot(out.hx, out.hz)).toBeCloseTo(1, 6);

    // Clamps extreme steering inputs cleanly without NaN.
    headlightAimInto(0, -1, 1.5, 1.5, out);
    expect(out.steerAngle).toBeCloseTo(HEADLIGHT_STEER_MAX, 6);
    expect(Math.hypot(out.hx, out.hz)).toBeCloseTo(1, 6);
    expect(Number.isFinite(out.hx) && Number.isFinite(out.hz)).toBe(true);
  });

  it('transitions brake light state smoothly without inventing simulation braking', () => {
    let level = 0;
    // Parked vehicle stays off even if braking flag were set.
    expect(smoothBrakeState(0, false, true, -3, 0.016)).toBe(0);

    // Braking ramps up smoothly over several 60 Hz frames.
    const rise: number[] = [];
    for (let i = 0; i < 15; i++) {
      level = smoothBrakeState(level, true, true, -2.0, 1 / 60);
      rise.push(level);
    }
    expect(rise[0]!).toBeGreaterThan(0.1);
    expect(rise[0]!).toBeLessThan(0.5);
    expect(rise[rise.length - 1]!).toBeGreaterThan(0.95);
    for (let i = 1; i < rise.length; i++) expect(rise[i]!).toBeGreaterThanOrEqual(rise[i - 1]!);

    // Releasing brake eases off smoothly.
    const fall: number[] = [];
    for (let i = 0; i < 30; i++) {
      level = smoothBrakeState(level, true, false, 0.2, 1 / 60);
      fall.push(level);
    }
    expect(fall[0]!).toBeLessThan(rise[rise.length - 1]!);
    expect(fall[fall.length - 1]!).toBeLessThan(0.1);
  });

  it('produces distinct, deterministic emergency flash patterns for police, ambulance, and fire', () => {
    const patterns: EmergencyPattern[] = ['police', 'ambulance', 'fire'];
    const traces: Record<EmergencyPattern, number[]> = { police: [], ambulance: [], fire: [] };
    const sA = createEmergencySample();
    const sB = createEmergencySample();

    for (const p of patterns) {
      let maxRed = 0;
      let maxBlue = 0;
      for (let i = 0; i < 60; i++) {
        const t = i * 0.05;
        sampleEmergencyPattern(p, t, 7, sA);
        sampleEmergencyPattern(p, t, 7, sB);
        // Strictly deterministic
        expect(sA).toEqual(sB);
        expect(Number.isFinite(sA.intensity)).toBe(true);
        expect(sA.red).toBeGreaterThanOrEqual(0);
        expect(sA.red).toBeLessThanOrEqual(1);
        expect(sA.blue).toBeGreaterThanOrEqual(0);
        expect(sA.blue).toBeLessThanOrEqual(1);
        maxRed = Math.max(maxRed, sA.red);
        maxBlue = Math.max(maxBlue, sA.blue);
        traces[p].push(Math.round((sA.red - sA.blue) * 100));
      }
      expect(maxRed, `${p} flashes red`).toBeGreaterThan(0.8);
      expect(maxBlue, `${p} flashes blue`).toBeGreaterThan(0.8);
    }

    // All three classes have visibly distinct timing signatures.
    expect(traces.police).not.toEqual(traces.ambulance);
    expect(traces.police).not.toEqual(traces.fire);
    expect(traces.ambulance).not.toEqual(traces.fire);
  });
});

describe('Phase 7B · street lamps, windows, budgets, and pooled dynamic lights', () => {
  it('activates street lamps progressively across dusk and deactivates them in daylight', () => {
    expect(streetLampActivation(0, 0)).toBe(0);
    expect(streetLampActivation(1, 1)).toBe(1);

    // Sweep dusk: midday -> midnight
    let prev = streetLampActivation(computeLighting(12).night, computeLighting(12).night);
    for (let h = 12.2; h <= 24; h += 0.2) {
      const n = computeLighting(h).night;
      const a = streetLampActivation(n, n);
      expect(a).toBeGreaterThanOrEqual(prev - 1e-9);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThanOrEqual(1);
      prev = a;
    }
    expect(prev).toBe(1);

    // Sweep dawn: midnight -> noon
    for (let h = 0.2; h <= 12; h += 0.2) {
      const n = computeLighting(h).night;
      const a = streetLampActivation(n, n);
      expect(a).toBeLessThanOrEqual(prev + 1e-9);
      prev = a;
    }
    expect(prev).toBe(0);
  });

  it('preserves deterministic selective window illumination across dusk and dawn', () => {
    // Evening has higher occupancy than pre-dawn, and midnight wraps continuously.
    expect(windowsLitAt(19.5)).toBeGreaterThan(windowsLitAt(4.0) * 3);
    expect(windowsLitAt(0)).toBeCloseTo(windowsLitAt(24), 5);
    for (let h = 0; h < 24; h += 0.25) {
      const w = windowsLitAt(h);
      expect(Number.isFinite(w)).toBe(true);
      expect(w).toBeGreaterThan(0);
      expect(w).toBeLessThan(1);
    }
  });

  it('enforces strict per-quality dynamic light budgets with zero shadow-casting dynamic lights', () => {
    const low = QUALITY_PRESETS.low.dynamicLights;
    const med = QUALITY_PRESETS.medium.dynamicLights;
    const high = QUALITY_PRESETS.high.dynamicLights;
    const ultra = QUALITY_PRESETS.ultra.dynamicLights;

    const total = (b: typeof low) => b.maxHeadlights + b.maxPointLights;
    expect(total(low)).toBe(1);
    expect(total(med)).toBe(4);
    expect(total(high)).toBe(6);
    expect(total(ultra)).toBe(8);
    expect(total(low)).toBeLessThan(total(med));
    expect(total(med)).toBeLessThan(total(high));
    expect(total(high)).toBeLessThan(total(ultra));

    expect(low.windowQuality).toBe(0);
    expect(med.windowQuality).toBe(1);
    expect(high.windowQuality).toBe(2);
    expect(ultra.windowQuality).toBe(2);
  });

  it('reuses pooled light objects without per-frame creation and respects active budgets', () => {
    const cfg = cloneConfig();
    cfg.city.blocksX = cfg.city.blocksZ = 5;
    const city = generateCity(cfg.city);
    const traffic = new TrafficSystem(city, { density: 1.5, incidents: false });
    traffic.warmUp(35, 22, false);
    traffic.dispatch('police');
    traffic.dispatch('ambulance');
    for (let i = 0; i < 60; i++) traffic.step(1 / 30, 22, false);

    const lighting = new Lighting();
    lighting.setQuality(QUALITY_PRESETS.high, true);
    lighting.setStreetLamps(city.props.filter((p) => p.kind === 'lamp'), city.curbHeight);

    const pool: DynamicLightPool = lighting.dynamicLights;
    // Snapshot exact Three.js child light references before frame updates.
    const initialChildren = [...pool.group.children];
    expect(initialChildren.length).toBeGreaterThan(0);
    for (const child of initialChildren) {
      if (child instanceof THREE.Light) expect(child.castShadow).toBe(false);
    }

    const cam = new THREE.PerspectiveCamera(35, 1.6, 1, 2000);
    cam.position.set(140, 110, 140);
    cam.lookAt(0, 0, 0);
    cam.updateMatrixWorld();
    const target = new THREE.Vector3(0, 0, 0);

    // Daytime: fast-path zeroes all lights (except active sirens).
    pool.update({
      camera: cam,
      target,
      traffic,
      alpha: 0.5,
      simTimeSec: 10,
      night: 0,
      lights: 0,
      visibility: 1,
      fogDensity: 0,
      rain: 0,
    });
    expect(pool.stats.activeLamps).toBe(0);
    expect(pool.stats.activeHeadlights).toBe(0);
    expect(pool.stats.activeTotal).toBeLessThanOrEqual(pool.stats.maxTotal);

    // Nighttime: activates lamps, headlights, and emergency lights within budget.
    for (let f = 0; f < 10; f++) {
      pool.update({
        camera: cam,
        target,
        traffic,
        alpha: 0.5,
        simTimeSec: 10 + f * 0.1,
        night: 1,
        lights: 1,
        visibility: 0.9,
        fogDensity: 0.1,
        rain: 0,
      });
    }
    expect(pool.stats.activeLamps).toBeGreaterThan(0);
    expect(pool.stats.activeLamps + pool.stats.activeEmergency).toBeLessThanOrEqual(QUALITY_PRESETS.high.dynamicLights.maxPointLights);
    expect(pool.stats.activeHeadlights).toBeGreaterThan(0);
    expect(pool.stats.activeHeadlights).toBeLessThanOrEqual(QUALITY_PRESETS.high.dynamicLights.maxHeadlights);
    expect(pool.stats.activeTotal).toBeLessThanOrEqual(pool.stats.maxTotal);

    // Exact same object references reused (zero per-frame object creation/destruction).
    expect(pool.group.children.length).toBe(initialChildren.length);
    for (let i = 0; i < initialChildren.length; i++) {
      expect(pool.group.children[i]).toBe(initialChildren[i]);
    }

    // All light positions, colors, and intensities are finite.
    for (const child of pool.group.children) {
      if (child instanceof THREE.Light) {
        expect(Number.isFinite(child.intensity) && child.intensity >= 0).toBe(true);
        expect(Number.isFinite(child.position.x) && Number.isFinite(child.position.y) && Number.isFinite(child.position.z)).toBe(true);
      }
    }

    // Switching presets live updates budget cleanly without throwing.
    for (const q of ['low', 'medium', 'ultra', 'high'] as const) {
      lighting.setQuality(QUALITY_PRESETS[q], true);
      pool.update({
        camera: cam,
        target,
        traffic,
        alpha: 0.5,
        simTimeSec: 15,
        night: 1,
        lights: 1,
        visibility: 0.6,
        fogDensity: 0.5,
        rain: 0.5,
      });
      const b = QUALITY_PRESETS[q].dynamicLights;
      expect(pool.stats.maxTotal).toBe(b.maxHeadlights + b.maxPointLights);
      expect(pool.stats.activeTotal).toBeLessThanOrEqual(pool.stats.maxTotal);
    }

    // TrafficView integrates beams, spills, and quality switches cleanly without NaN.
    const mats = new Materials();
    const view = new TrafficView(traffic, mats, 'high');
    view.update(0.5, 1, 1 / 60, 15.2);
    view.setQuality('low');
    view.update(0.5, 1, 1 / 60, 15.4);
    view.setQuality('high');
    view.update(0.5, 0, 1 / 60, 15.6);
    view.dispose();
    mats.dispose();
    pool.dispose();
  });
});
