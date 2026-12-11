/**
 * Bounded, zero-allocation pool of Three.js SpotLights and PointLights for
 * nearby vehicle headlights, active emergency vehicles, and street lamps.
 *
 * Architecture:
 * - Fixed hard cap per quality preset (no unbounded per-vehicle or per-lamp lights).
 * - Emergency vehicles and street lamps share a single PointLight pool (active
 *   sirens claim priority up to `maxEmergency`; remaining slots illuminate the
 *   nearest street lamps). This avoids idle emergency light slots burning
 *   fragment-shader PBR ALU when no sirens are active.
 * - Light objects are allocated once per quality change and reused every frame.
 * - Zero shadow-casting dynamic lights (`castShadow = false`) to protect M1 Pro budgets.
 * - Frustum-culled and prioritized by proximity to the camera target.
 */
import * as THREE from 'three';
import type { TrafficSystem } from '../simulation/traffic/TrafficSystem';
import type { Vehicle } from '../simulation/traffic/Vehicle';
import { DYN, DYN_STRIDE } from '../simulation/traffic/VehicleDynamics';
import type { Pose } from './vehicles/RenderPose';
import { vehiclePose } from './vehicles/RenderPose';
import type { Aim2D, EmergencySample } from './vehicles/VehicleLights';
import {
  createEmergencySample,
  headlightAimInto,
  sampleEmergencyPattern,
  streetLampActivation,
  vehicleLightSpecFor,
} from './vehicles/VehicleLights';

export interface DynamicLightBudget {
  /** Hardware SpotLights for closest driving vehicle headlights. */
  readonly maxHeadlights: number;
  /** Shared hardware PointLights for emergency beacons (priority) + closest street lamps. */
  readonly maxPointLights: number;
  /** Maximum PointLight slots that active emergency sirens may claim from `maxPointLights`. */
  readonly maxEmergency: number;
  /** Headlight beam & pool range multiplier. */
  readonly headlightRangeScale: number;
  /** Street-lamp ground pool scale & intensity multiplier. */
  readonly streetPoolScale: number;
  /** Emergency light spill scale multiplier. */
  readonly emergencySpillScale: number;
  /** Window shader quality tier: 0 = reduced, 1 = standard, 2 = full. */
  readonly windowQuality: 0 | 1 | 2;
  /** Vehicle emitter / beam shader tier: 0 = reduced, 1 = standard, 2 = full. */
  readonly emitterTier: 0 | 1 | 2;
}

export interface DynamicLightStats {
  maxHeadlights: number;
  maxPointLights: number;
  maxEmergency: number;
  maxTotal: number;
  activeHeadlights: number;
  activeLamps: number;
  activeEmergency: number;
  activeTotal: number;
}

export interface DynamicLightUpdate {
  camera: THREE.Camera;
  target: THREE.Vector3;
  traffic: TrafficSystem | null;
  alpha: number;
  simTimeSec: number;
  night: number;
  lights: number;
  visibility: number;
  fogDensity: number;
  rain: number;
}

const DEFAULT_BUDGET: DynamicLightBudget = {
  maxHeadlights: 2,
  maxPointLights: 4,
  maxEmergency: 2,
  headlightRangeScale: 1,
  streetPoolScale: 1,
  emergencySpillScale: 1,
  windowQuality: 2,
  emitterTier: 2,
};

const MAX_POOL_CAP = 12;

export class DynamicLightPool {
  readonly group = new THREE.Group();
  private budget: DynamicLightBudget = DEFAULT_BUDGET;

  private readonly headlights: THREE.SpotLight[] = [];
  private readonly pointLights: THREE.PointLight[] = [];

  /** Cached world positions of city street-lamp heads: flat [x, y, z, x, y, z, ...]. */
  private lampCoords = new Float32Array(0);
  private lampCount = 0;

  // Pre-allocated scratch structures (zero per-frame allocations).
  private readonly frustum = new THREE.Frustum();
  private readonly projScreen = new THREE.Matrix4();
  private readonly tmpVec = new THREE.Vector3();
  private readonly tmpPose: Pose = { x: 0, z: 0, hx: 1, hz: 0 };
  private readonly tmpAim: Aim2D = { hx: 1, hz: 0, steerAngle: 0 };
  private readonly tmpEmerg: EmergencySample = createEmergencySample();

  // Top-K selection scratch arrays (size <= MAX_POOL_CAP).
  private readonly topDist = new Float64Array(MAX_POOL_CAP);
  private readonly topIdx = new Int32Array(MAX_POOL_CAP);

  readonly stats: DynamicLightStats = {
    maxHeadlights: 0,
    maxPointLights: 0,
    maxEmergency: 0,
    maxTotal: 0,
    activeHeadlights: 0,
    activeLamps: 0,
    activeEmergency: 0,
    activeTotal: 0,
  };

  constructor() {
    this.group.name = 'dynamic-lights';
    this.setBudget(DEFAULT_BUDGET);
  }

  get currentBudget(): DynamicLightBudget {
    return this.budget;
  }

  /** Cache world coordinates of existing city street-lamp heads once per city build. */
  setStreetLamps(lamps: readonly { x: number; y: number; z: number; rot: number }[], curbHeight: number): void {
    const n = lamps.length;
    if (this.lampCoords.length < n * 3) this.lampCoords = new Float32Array(n * 3);
    this.lampCount = n;
    for (let i = 0; i < n; i++) {
      const l = lamps[i]!;
      const o = i * 3;
      // Lamp arm extends 1.1 m toward local +x at height 4.6 m (Models.ts lampPostGeometry)
      this.lampCoords[o] = l.x + Math.cos(l.rot) * 1.1;
      this.lampCoords[o + 1] = curbHeight + 4.55;
      this.lampCoords[o + 2] = l.z - Math.sin(l.rot) * 1.1;
    }
  }

  /**
   * Resize the reusable light pools to match a quality preset's exact budget.
   * Existing light objects are preserved and reused; excess lights are removed cleanly.
   */
  setBudget(b: DynamicLightBudget): void {
    this.budget = b;
    this.resizeSpots(this.headlights, Math.min(MAX_POOL_CAP, Math.max(0, b.maxHeadlights)));
    this.resizePoints(this.pointLights, Math.min(MAX_POOL_CAP, Math.max(0, b.maxPointLights)));
    this.stats.maxHeadlights = this.headlights.length;
    this.stats.maxPointLights = this.pointLights.length;
    this.stats.maxEmergency = Math.min(this.pointLights.length, Math.max(0, b.maxEmergency));
    this.stats.maxTotal = this.headlights.length + this.pointLights.length;
  }

  private resizeSpots(list: THREE.SpotLight[], target: number): void {
    while (list.length > target) {
      const l = list.pop()!;
      this.group.remove(l, l.target);
      l.dispose();
    }
    while (list.length < target) {
      const l = new THREE.SpotLight(0xfff1d6, 0, 26, 0.44, 0.78, 2);
      l.castShadow = false;
      this.group.add(l, l.target);
      list.push(l);
    }
  }

  private resizePoints(list: THREE.PointLight[], target: number): void {
    while (list.length > target) {
      const l = list.pop()!;
      this.group.remove(l);
      l.dispose();
    }
    while (list.length < target) {
      const l = new THREE.PointLight(0xffc684, 0, 18, 2);
      l.castShadow = false;
      this.group.add(l);
      list.push(l);
    }
  }

  /** Update active pooled lights with zero heap allocations. */
  update(u: DynamicLightUpdate): void {
    const lampAct = streetLampActivation(u.night, u.lights);
    const headAct = Math.max(0, Math.min(1, u.lights * 1.05));
    const traffic = u.traffic;
    const vs = traffic ? traffic.vehicles : null;

    // Fast path: clear midday with no active sirens -> zero all pooled lights immediately.
    let anySiren = false;
    if (vs && this.stats.maxEmergency > 0) {
      for (let i = 0; i < vs.length; i++) {
        if (vs[i]!.siren) {
          anySiren = true;
          break;
        }
      }
    }
    if (lampAct < 0.005 && headAct < 0.005 && !anySiren) {
      this.zeroAll();
      return;
    }

    // Build camera frustum once per frame (zero allocations).
    u.camera.updateMatrixWorld();
    this.projScreen.multiplyMatrices(u.camera.projectionMatrix, u.camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.projScreen);

    const tx = u.target.x;
    const tz = u.target.z;
    const fogAtten = 0.55 + 0.45 * Math.max(0.15, Math.min(1, u.visibility));
    const rainBoost = 1 + 0.12 * Math.max(0, Math.min(1, u.rain));

    // ---- 1. Shared PointLight pool: emergency sirens first, then closest street lamps.
    let ptSlot = 0;
    let activeEmerg = 0;
    const maxPts = this.pointLights.length;
    const maxEmerg = this.stats.maxEmergency;
    if (maxEmerg > 0 && anySiren && traffic && vs) {
      const found = this.selectNearestEmergency(traffic, vs, u.alpha, tx, tz, maxEmerg);
      const a = Math.max(0, Math.min(1, u.alpha));
      const spillScale = this.budget.emergencySpillScale;
      const baseInt = (12 + 24 * Math.max(u.night, u.lights * 0.6)) * fogAtten * spillScale;

      for (let i = 0; i < found && ptSlot < maxPts; i++) {
        const vi = this.topIdx[i]!;
        const v = vs[vi]!;
        const spec = vehicleLightSpecFor(v.kind, v.variant);
        const em = spec.emergency;
        if (!em) continue;
        const ps = vehiclePose(traffic, v, a, this.tmpPose);
        const smp = sampleEmergencyPattern(em.pattern, u.simTimeSec, v.id, this.tmpEmerg);
        const pt = this.pointLights[ptSlot++]!;
        const lx = ps.x + ps.hx * em.lightX - ps.hz * em.lightZ;
        const lz = ps.z + ps.hz * em.lightX + ps.hx * em.lightZ;
        pt.position.set(lx, em.lightY + 0.55, lz);
        pt.color.setRGB(smp.r, smp.g, smp.b, THREE.SRGBColorSpace);
        pt.distance = em.lightDistance * (0.85 + 0.15 * spillScale);
        pt.intensity = baseInt * smp.intensity;
        activeEmerg++;
      }
    }

    let activeLamps = 0;
    const remLamps = maxPts - ptSlot;
    if (remLamps > 0 && lampAct > 0.005 && this.lampCount > 0) {
      const found = this.selectNearestLamps(tx, tz, remLamps);
      const baseInt = (16 + 20 * u.night) * lampAct * fogAtten * this.budget.streetPoolScale;
      const dist = 18.5 * (0.85 + 0.15 * this.budget.streetPoolScale) * (0.78 + 0.22 * u.visibility);
      for (let i = 0; i < found && ptSlot < maxPts; i++) {
        const li = this.topIdx[i]!;
        const o = li * 3;
        const light = this.pointLights[ptSlot++]!;
        light.position.set(this.lampCoords[o]!, this.lampCoords[o + 1]!, this.lampCoords[o + 2]!);
        // Deterministic subtle warm sodium / warm-LED variation per lamp index.
        const tint = ((li * 2654435761) >>> 0) / 4294967296;
        light.color.setRGB(1.0, 0.72 + 0.12 * tint, 0.42 + 0.14 * tint, THREE.SRGBColorSpace);
        light.distance = dist;
        light.intensity = baseInt;
        activeLamps++;
      }
    }
    for (let i = ptSlot; i < maxPts; i++) this.pointLights[i]!.intensity = 0;

    // ---- 2. Vehicle headlights (SpotLights)
    let activeHeads = 0;
    const maxHeads = this.headlights.length;
    if (maxHeads > 0 && headAct > 0.005 && traffic && vs && vs.length > 0) {
      const found = this.selectNearestHeadlights(traffic, vs, u.alpha, tx, tz, maxHeads);
      const dyn = traffic.dynamics;
      const a = Math.max(0, Math.min(1, u.alpha));
      const rangeScale = this.budget.headlightRangeScale * (0.78 + 0.22 * u.visibility);
      const baseInt = (24 + 34 * u.night) * headAct * fogAtten * rainBoost;

      for (let i = 0; i < found; i++) {
        const vi = this.topIdx[i]!;
        const v = vs[vi]!;
        const spec = vehicleLightSpecFor(v.kind, v.variant);
        const ps = vehiclePose(traffic, v, a, this.tmpPose);
        let steerL = 0;
        let steerR = 0;
        if (dyn) {
          const o = v.id * DYN_STRIDE;
          const sl0 = dyn.prev[o + DYN.SteerL]!;
          const sr0 = dyn.prev[o + DYN.SteerR]!;
          steerL = sl0 + (dyn.cur[o + DYN.SteerL]! - sl0) * a;
          steerR = sr0 + (dyn.cur[o + DYN.SteerR]! - sr0) * a;
        }
        const aim = headlightAimInto(ps.hx, ps.hz, steerL, steerR, this.tmpAim);
        const spot = this.headlights[i]!;
        const sx = ps.x + ps.hx * (spec.headX + 0.15);
        const sz = ps.z + ps.hz * (spec.headX + 0.15);
        spot.position.set(sx, spec.headY + 0.12, sz);
        const reach = 13.5 * rangeScale;
        spot.target.position.set(sx + aim.hx * reach, 0.12, sz + aim.hz * reach);
        spot.target.updateMatrixWorld();
        spot.color.setRGB(spec.beamColor[0], spec.beamColor[1], spec.beamColor[2], THREE.SRGBColorSpace);
        spot.distance = spec.spotDistance * rangeScale;
        spot.angle = 0.42 + 0.08 * u.fogDensity;
        spot.penumbra = 0.78;
        spot.intensity = baseInt * spec.beamIntensity;
        activeHeads++;
      }
    }
    for (let i = activeHeads; i < maxHeads; i++) this.headlights[i]!.intensity = 0;

    this.stats.activeLamps = activeLamps;
    this.stats.activeHeadlights = activeHeads;
    this.stats.activeEmergency = activeEmerg;
    this.stats.activeTotal = activeLamps + activeHeads + activeEmerg;
  }

  private zeroAll(): void {
    for (let i = 0; i < this.headlights.length; i++) this.headlights[i]!.intensity = 0;
    for (let i = 0; i < this.pointLights.length; i++) this.pointLights[i]!.intensity = 0;
    this.stats.activeHeadlights = 0;
    this.stats.activeLamps = 0;
    this.stats.activeEmergency = 0;
    this.stats.activeTotal = 0;
  }

  /** Insert candidate into top-K smallest distance array without allocating. */
  private insertTopK(count: number, k: number, distSq: number, idx: number): number {
    if (count < k) {
      let pos = count;
      while (pos > 0 && distSq < this.topDist[pos - 1]!) {
        this.topDist[pos] = this.topDist[pos - 1]!;
        this.topIdx[pos] = this.topIdx[pos - 1]!;
        pos--;
      }
      this.topDist[pos] = distSq;
      this.topIdx[pos] = idx;
      return count + 1;
    }
    if (distSq >= this.topDist[k - 1]!) return count;
    let pos = k - 1;
    while (pos > 0 && distSq < this.topDist[pos - 1]!) {
      this.topDist[pos] = this.topDist[pos - 1]!;
      this.topIdx[pos] = this.topIdx[pos - 1]!;
      pos--;
    }
    this.topDist[pos] = distSq;
    this.topIdx[pos] = idx;
    return count;
  }

  private selectNearestLamps(tx: number, tz: number, k: number): number {
    let count = 0;
    const coords = this.lampCoords;
    const n = this.lampCount;
    for (let i = 0; i < n; i++) {
      const o = i * 3;
      const x = coords[o]!;
      const y = coords[o + 1]!;
      const z = coords[o + 2]!;
      const dx = x - tx;
      const dz = z - tz;
      const d2 = dx * dx + dz * dz;
      if (count === k && d2 >= this.topDist[k - 1]!) continue;
      this.tmpVec.set(x, y, z);
      if (!this.frustum.containsPoint(this.tmpVec)) continue;
      count = this.insertTopK(count, k, d2, i);
    }
    return count;
  }

  private selectNearestHeadlights(
    traffic: TrafficSystem,
    vs: readonly Vehicle[],
    alpha: number,
    tx: number,
    tz: number,
    k: number,
  ): number {
    let count = 0;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      if (v.state !== 'driving') continue;
      const ps = vehiclePose(traffic, v, alpha, this.tmpPose);
      const dx = ps.x - tx;
      const dz = ps.z - tz;
      const d2 = dx * dx + dz * dz;
      if (count === k && d2 >= this.topDist[k - 1]!) continue;
      this.tmpVec.set(ps.x, 1.2, ps.z);
      if (!this.frustum.containsPoint(this.tmpVec)) continue;
      count = this.insertTopK(count, k, d2, i);
    }
    return count;
  }

  private selectNearestEmergency(
    traffic: TrafficSystem,
    vs: readonly Vehicle[],
    alpha: number,
    tx: number,
    tz: number,
    k: number,
  ): number {
    let count = 0;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      if (!v.siren) continue;
      const ps = vehiclePose(traffic, v, alpha, this.tmpPose);
      const dx = ps.x - tx;
      const dz = ps.z - tz;
      const d2 = dx * dx + dz * dz;
      if (count === k && d2 >= this.topDist[k - 1]!) continue;
      this.tmpVec.set(ps.x, 2.0, ps.z);
      if (!this.frustum.containsPoint(this.tmpVec)) continue;
      count = this.insertTopK(count, k, d2, i);
    }
    return count;
  }

  dispose(): void {
    this.resizeSpots(this.headlights, 0);
    this.resizePoints(this.pointLights, 0);
    this.group.removeFromParent();
  }
}
