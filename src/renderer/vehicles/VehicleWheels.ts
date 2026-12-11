/**
 * Every vehicle's wheels as separate instances: one InstancedMesh per wheel style (alloy, steel,
 * heavy), shared by all vehicles, so the whole fleet's wheels cost at most three draw calls. Each
 * instance scales the rim to its own rim ratio in the vertex shader.
 *
 * Each frame, every wheel gets its own matrix from the interpolated body pose, its mechanical
 * position (`WheelLayout`), its steering angle and its spin phase. Steering and spin come only
 * from `VehicleDynamics` (prev/cur interpolation); nothing here recomputes them, and nothing here
 * is read by the simulation.
 */
import * as THREE from 'three';
import type { TrafficSystem } from '../../simulation/traffic/TrafficSystem';
import type { Vehicle } from '../../simulation/traffic/Vehicle';
import { DYN, DYN_STRIDE } from '../../simulation/traffic/VehicleDynamics';
import type { VehicleMechanics, WheelStyle } from '../../simulation/traffic/VehicleMechanics';
import { mechanicsFor } from '../../simulation/traffic/VehicleMechanics';
import { STYLE_RIM, reflectionWheelGeometry, wheelGeometry } from './WheelGeometry';
import { wheelLayout } from './WheelLayout';
import type { Pose } from './RenderPose';
import { vehiclePose } from './RenderPose';

/** Per-wheel constants, stride LOCAL_STRIDE. */
const L_X = 0;
const L_Y = 1;
const L_Z = 2;
const L_R = 3;
const L_W = 4;
/** 0 not steered, 1 left steering angle, 2 right steering angle. */
const L_STEER = 5;
/** −1 for left wheels (geometry turned to face outwards), +1 for right wheels. */
const L_FLIP = 6;
/** 0 front axle spin, 1 rear axle spin. */
const L_SPIN = 7;
const LOCAL_STRIDE = 8;

/** Per-vehicle values interpolated once a frame, stride POSE_STRIDE. */
const P_X = 0;
const P_Z = 1;
const P_HX = 2;
const P_HZ = 3;
const P_SL = 4;
const P_SR = 5;
const P_SPF = 6;
const P_SPR = 7;
const P_BLUR = 8;
const POSE_STRIDE = 9;

const WHEEL_VERT_DECL = /* glsl */ `
attribute vec2 aMat;
attribute vec3 aBlur;
attribute float iBlur;
attribute float aRim;
attribute float iRim;
varying vec2 vMat;
`;
const WHEEL_FRAG_DECL = /* glsl */ `
varying vec2 vMat;
`;

interface WheelSet {
  style: WheelStyle;
  mesh: THREE.InstancedMesh;
  /** Simplified reflection-only wheel mesh sharing `mesh.instanceMatrix`, `blur`, `rim`, and `material`. */
  reflMesh: THREE.InstancedMesh;
  blur: THREE.InstancedBufferAttribute;
  /** Per wheel: its rim ratio / the style's geometry rim ratio. */
  rim: THREE.InstancedBufferAttribute;
  owner: Int32Array;
  local: Float32Array;
  count: number;
}

/**
 * Write the matrix of one wheel into `out` at offset `o` (column-major 4×4).
 * Body pose: centre (px, pz), heading (hx, hz). Wheel centre (lx, ly, lz) in the vehicle frame,
 * radius r, tyre width w; steering angle `steer` (positive turns the wheel towards +z, the right);
 * spin phase `spin` about the axle (negative rolls forwards); `flip` −1 turns the geometry's outer
 * face to −z for left-hand wheels.
 * M = T(pose) · R_yaw · T(wheel centre) · R_y(−steer) · R_z(spin) · [R_y(π) if flip] · S(r, r, w).
 */
export function wheelMatrix(
  out: Float32Array,
  o: number,
  px: number,
  pz: number,
  hx: number,
  hz: number,
  lx: number,
  ly: number,
  lz: number,
  r: number,
  w: number,
  steer: number,
  spin: number,
  flip: number,
): void {
  const c = Math.cos(steer);
  const s = Math.sin(steer);
  const cp = Math.cos(spin);
  const sp = Math.sin(spin);
  // columns in the vehicle frame
  const ax = c * cp * flip;
  const ay = sp * flip;
  const az = s * cp * flip;
  const bx = -c * sp;
  const by = cp;
  const bz = -s * sp;
  const cx = -s * flip;
  const cz = c * flip;
  // yaw into the world: (u, v, w) → (hx·u − hz·w, v, hz·u + hx·w)
  out[o] = (hx * ax - hz * az) * r;
  out[o + 1] = ay * r;
  out[o + 2] = (hz * ax + hx * az) * r;
  out[o + 3] = 0;
  out[o + 4] = (hx * bx - hz * bz) * r;
  out[o + 5] = by * r;
  out[o + 6] = (hz * bx + hx * bz) * r;
  out[o + 7] = 0;
  out[o + 8] = (hx * cx - hz * cz) * w;
  out[o + 9] = 0;
  out[o + 10] = (hz * cx + hx * cz) * w;
  out[o + 11] = 0;
  out[o + 12] = px + hx * lx - hz * lz;
  out[o + 13] = ly;
  out[o + 14] = pz + hz * lx + hx * lz;
  out[o + 15] = 1;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const t = x <= e0 ? 0 : x >= e1 ? 1 : (x - e0) / (e1 - e0);
  return t * t * (3 - 2 * t);
}

export class VehicleWheels {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly sets: WheelSet[] = [];
  private readonly pose: Float32Array;
  /** 1 once a vehicle's wheels were written in a pose that has not changed since. */
  private readonly still: Uint8Array;
  private readonly tmpPose: Pose = { x: 0, z: 0, hx: 1, hz: 0 };
  private segments: number;
  private reflSegments: number;
  private lastTime = Number.NaN;
  private shadows = false;
  /** Write every wheel on the next update (first frame, new geometry). */
  private force = true;

  constructor(
    private readonly traffic: TrafficSystem,
    segments: number,
    private readonly tickDt = 1 / 30,
    reflSegments = 10,
  ) {
    this.group.name = 'vehicle wheels';
    this.segments = segments;
    this.reflSegments = Math.max(6, reflSegments || 8);
    const vs = traffic.vehicles;
    this.pose = new Float32Array(vs.length * POSE_STRIDE);
    this.still = new Uint8Array(vs.length);

    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.9 });
    this.material.onBeforeCompile = (shader) => {
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${WHEEL_VERT_DECL}`)
        .replace('#include <color_vertex>', `#include <color_vertex>\n vColor.rgb = mix(vColor.rgb, aBlur, iBlur); vMat = aMat;`)
        // scale the rim, bead, face and hub radially to this wheel's own rim ratio
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n transformed.xy *= mix(1.0, iRim, aRim);`);
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${WHEEL_FRAG_DECL}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vMat.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vMat.y;');
    };
    this.material.customProgramCacheKey = () => 'vehicle-wheel-v1';

    // group every wheel of the fleet by style: one mesh (draw call) per style
    const looks = new Map<WheelStyle, { style: WheelStyle; wheels: [number, VehicleMechanics, ReturnType<typeof wheelLayout>[number]][] }>();
    for (const v of vs) {
      const m = mechanicsFor(v.kind, v.variant);
      let g = looks.get(m.wheelStyle);
      if (!g) looks.set(m.wheelStyle, (g = { style: m.wheelStyle, wheels: [] }));
      for (const wl of wheelLayout(m)) g.wheels.push([v.id, m, wl]);
    }
    for (const g of looks.values()) {
      const n = g.wheels.length;
      const owner = new Int32Array(n);
      const local = new Float32Array(n * LOCAL_STRIDE);
      const rim = new Float32Array(n);
      g.wheels.forEach(([id, m, wl], k) => {
        owner[k] = id;
        rim[k] = m.rimRatio / STYLE_RIM[g.style];
        const o = k * LOCAL_STRIDE;
        local[o + L_X] = wl.x;
        local[o + L_Y] = wl.y;
        local[o + L_Z] = wl.z;
        local[o + L_R] = wl.radius;
        local[o + L_W] = wl.width;
        local[o + L_STEER] = wl.steered ? (wl.side < 0 ? 1 : 2) : 0;
        local[o + L_FLIP] = wl.side;
        local[o + L_SPIN] = wl.axle === 0 ? 0 : 1;
      });
      const geo = wheelGeometry(g.style, STYLE_RIM[g.style], segments);
      const blur = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
      blur.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iBlur', blur);
      const rimAttr = new THREE.InstancedBufferAttribute(rim, 1);
      geo.setAttribute('iRim', rimAttr);
      const mesh = new THREE.InstancedMesh(geo, this.material, n);
      mesh.name = `wheels ${g.style}`;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);

      const reflGeo = reflectionWheelGeometry(g.style, STYLE_RIM[g.style], this.reflSegments);
      reflGeo.setAttribute('iBlur', blur);
      reflGeo.setAttribute('iRim', rimAttr);
      const reflMesh = new THREE.InstancedMesh(reflGeo, this.material, n);
      reflMesh.name = `wheels reflection ${g.style}`;
      // Share primary instanceMatrix zero-copy: identical world pose, Ackermann steering & spin, zero extra CPU/uploads
      reflMesh.instanceMatrix = mesh.instanceMatrix;
      reflMesh.frustumCulled = false;
      reflMesh.castShadow = false;
      reflMesh.receiveShadow = false;
      reflMesh.visible = false;
      this.group.add(reflMesh);

      this.sets.push({ style: g.style, mesh, reflMesh, blur, rim: rimAttr, owner, local, count: n });
    }
    this.update(1);
  }

  /** Number of wheels drawn. */
  get wheelCount(): number {
    let n = 0;
    for (const s of this.sets) n += s.count;
    return n;
  }

  /** The instanced meshes, one per wheel style. */
  get meshes(): readonly THREE.InstancedMesh[] {
    return this.sets.map((s) => s.mesh);
  }

  /** The simplified reflection-LOD instanced meshes (one per wheel style). */
  get reflectionMeshes(): readonly THREE.InstancedMesh[] {
    return this.sets.map((s) => s.reflMesh);
  }

  /** Rebuild the shared wheel geometries with a different number of segments around. */
  setSegments(segments: number): void {
    if (segments === this.segments) return;
    this.segments = segments;
    for (const s of this.sets) {
      const old = s.mesh.geometry;
      const geo = wheelGeometry(s.style, STYLE_RIM[s.style], segments);
      geo.setAttribute('iBlur', s.blur);
      geo.setAttribute('iRim', s.rim);
      s.mesh.geometry = geo;
      old.dispose();
    }
  }

  /** Rebuild the simplified reflection-LOD wheel geometries when quality preset changes. */
  setReflectionSegments(segments: number): void {
    if (segments <= 0) return;
    const next = Math.max(6, Math.round(segments));
    if (next === this.reflSegments) return;
    this.reflSegments = next;
    for (const s of this.sets) {
      const old = s.reflMesh.geometry;
      const geo = reflectionWheelGeometry(s.style, STYLE_RIM[s.style], next);
      geo.setAttribute('iBlur', s.blur);
      geo.setAttribute('iRim', s.rim);
      s.reflMesh.geometry = geo;
      old.dispose();
    }
  }

  /** Swap primary wheels for simplified reflection-LOD wheels during the planar reflection pass (zero allocations). */
  setReflectionPass(active: boolean): void {
    for (const s of this.sets) {
      s.mesh.visible = !active;
      s.reflMesh.visible = active;
    }
  }

  /** Wheels cast shadows only when asked (the body and contact blob ground them otherwise). */
  setShadowCasting(on: boolean): void {
    this.shadows = on;
    for (const s of this.sets) s.mesh.castShadow = on;
  }

  get castsShadows(): boolean {
    return this.shadows;
  }

  /** Write every wheel's matrix for the frame, `alpha` ∈ [0, 1] between the last two ticks. */
  update(alpha: number): void {
    const a = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
    const vs = this.traffic.vehicles;
    const dyn = this.traffic.dynamics;
    const pose = this.pose;
    const still = this.still;
    // simulation ticks shown since the last frame, for the spoke blur
    const now = this.traffic.time + a * this.tickDt;
    let ticks = Number.isFinite(this.lastTime) ? (now - this.lastTime) / this.tickDt : 0;
    ticks = ticks < 0 ? 0 : ticks > 64 ? 64 : ticks;
    this.lastTime = now;
    const n = vs.length;
    for (let i = 0; i < n; i++) {
      const v = vs[i] as Vehicle;
      const p = i * POSE_STRIDE;
      // the drawn pose: the body's (Phase 6D render pose), so the wheels stay under it
      const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
      const x = Math.fround(ps.x);
      const z = Math.fround(ps.z);
      const hx = Math.fround(ps.hx);
      const hz = Math.fround(ps.hz);
      // anything that changed since the matrices were last written (a teleport included)
      let moving = x !== pose[p + P_X] || z !== pose[p + P_Z] || hx !== pose[p + P_HX] || hz !== pose[p + P_HZ];
      pose[p + P_X] = x;
      pose[p + P_Z] = z;
      pose[p + P_HX] = hx;
      pose[p + P_HZ] = hz;
      if (dyn) {
        const cur = dyn.cur;
        const prev = dyn.prev;
        const o = i * DYN_STRIDE;
        const sl0 = prev[o + DYN.SteerL] as number;
        const sr0 = prev[o + DYN.SteerR] as number;
        const sl1 = cur[o + DYN.SteerL] as number;
        const sr1 = cur[o + DYN.SteerR] as number;
        const dF = cur[o + DYN.DSpinF] as number;
        const dR = cur[o + DYN.DSpinR] as number;
        const sl = Math.fround(sl0 + (sl1 - sl0) * a);
        const sr = Math.fround(sr0 + (sr1 - sr0) * a);
        const spf = Math.fround((prev[o + DYN.SpinF] as number) + dF * a);
        const spr = Math.fround((prev[o + DYN.SpinR] as number) + dR * a);
        const bl = Math.fround(smoothstep(0.5, 1.2, Math.abs(dF) * ticks));
        if (sl !== pose[p + P_SL] || sr !== pose[p + P_SR] || spf !== pose[p + P_SPF] || spr !== pose[p + P_SPR] || bl !== pose[p + P_BLUR]) moving = true;
        pose[p + P_SL] = sl;
        pose[p + P_SR] = sr;
        pose[p + P_SPF] = spf;
        pose[p + P_SPR] = spr;
        pose[p + P_BLUR] = bl;
      } else {
        pose[p + P_SL] = 0;
        pose[p + P_SR] = 0;
        pose[p + P_SPF] = 0;
        pose[p + P_SPR] = 0;
        pose[p + P_BLUR] = 0;
      }
      // a vehicle whose pose, steering and spin are unchanged keeps the matrices written last time
      still[i] = moving || this.force ? 0 : 1;
    }
    for (const s of this.sets) {
      const arr = s.mesh.instanceMatrix.array as Float32Array;
      const blur = s.blur.array as Float32Array;
      const owner = s.owner;
      const L = s.local;
      for (let k = 0; k < s.count; k++) {
        const i = owner[k] as number;
        if (still[i] === 1) continue;
        const p = i * POSE_STRIDE;
        const o = k * LOCAL_STRIDE;
        const sel = L[o + L_STEER] as number;
        const steer = sel === 0 ? 0 : sel === 1 ? (pose[p + P_SL] as number) : (pose[p + P_SR] as number);
        const spin = L[o + L_SPIN] === 0 ? (pose[p + P_SPF] as number) : (pose[p + P_SPR] as number);
        wheelMatrix(
          arr,
          k * 16,
          pose[p + P_X] as number,
          pose[p + P_Z] as number,
          pose[p + P_HX] as number,
          pose[p + P_HZ] as number,
          L[o + L_X] as number,
          L[o + L_Y] as number,
          L[o + L_Z] as number,
          L[o + L_R] as number,
          L[o + L_W] as number,
          steer,
          spin,
          L[o + L_FLIP] as number,
        );
        blur[k] = pose[p + P_BLUR] as number;
      }
      s.mesh.instanceMatrix.needsUpdate = true;
      s.blur.needsUpdate = true;
    }
    this.force = false;
  }

  dispose(): void {
    for (const s of this.sets) {
      s.mesh.geometry.dispose();
      s.reflMesh.geometry.dispose();
      s.mesh.dispose();
      s.reflMesh.dispose();
    }
    this.material.dispose();
    this.group.removeFromParent();
  }
}
