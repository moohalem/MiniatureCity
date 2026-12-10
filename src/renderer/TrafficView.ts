/**
 * Draws the traffic simulation: one InstancedMesh per vehicle kind (poses
 * interpolated between simulation ticks), the wheels as separate instances
 * steered and spun by the vehicle dynamics, headlight pools at night, traffic
 * signals with live lamp states, and bus shelters. Reads simulation state only.
 */
import * as THREE from 'three';
import type { TrafficSystem } from '../simulation/traffic/TrafficSystem';
import { SignalColor } from '../simulation/traffic/Signals';
import type { Vehicle, VehicleKind } from '../simulation/traffic/Vehicle';
import { VEHICLE_KINDS } from '../simulation/traffic/Vehicle';
import { DYN, DYN_STRIDE } from '../simulation/traffic/VehicleDynamics';
import { mechanicsFor } from '../simulation/traffic/VehicleMechanics';
import { bodyMatrix, bodyPivot } from './vehicles/BodyMotion';
import type { Pose } from './vehicles/RenderPose';
import { vehiclePose } from './vehicles/RenderPose';
import { PARK_OFFSET } from '../simulation/traffic/TrafficNetwork';
import type { Materials } from './Materials';
import { lightPoolGeometry } from './Models';
import { CAR_VARIANTS, shelterGeometry, signalGeometry, signalLampGeometry, stopSignGeometry, vehicleGeometry } from './VehicleModels';
import { disposeInstances } from './dispose';
import { SHADOW_ONLY_LAYER } from './layers';
import type { QualityName } from '../core/Config';
import { VehicleWheels } from './vehicles/VehicleWheels';
import { WHEEL_SEGMENTS } from './vehicles/WheelGeometry';

const VEHICLE_VERT_DECL = /* glsl */ `
attribute float aPaint;
attribute float aEmit;
attribute vec2 aMat;
attribute vec3 iColor;
attribute vec4 iState;
varying float vEmit;
varying vec4 vState;
varying float vPhase;
varying vec2 vMat;
`;
const VEHICLE_FRAG_DECL = /* glsl */ `
uniform float uNight;
uniform float uTime;
varying float vEmit;
varying vec4 vState;
varying float vPhase;
varying vec2 vMat;
`;
const VEHICLE_EMIT = /* glsl */ `
{
  float vOn = vState.z;
  float flash = sin(uTime * 14.0 + vPhase);
  vec3 em = vec3(0.0);
  if (vEmit > 0.5 && vEmit < 1.5) em = vec3(1.0, 0.93, 0.78) * vOn * (0.2 + uNight * 3.2);
  else if (vEmit > 1.5 && vEmit < 2.5) em = vec3(1.0, 0.05, 0.03) * (vOn * (0.1 + uNight * 1.1) + vState.x * 2.4);
  else if (vEmit > 2.5 && vEmit < 3.5) em = vec3(1.0, 0.06, 0.04) * vState.y * step(0.0, flash) * 6.0;
  else if (vEmit > 3.5 && vEmit < 4.5) em = vec3(1.0, 0.72, 0.28) * (0.25 + uNight * 1.4);
  else if (vEmit > 4.5 && vEmit < 5.5) em = vec3(0.08, 0.25, 1.0) * vState.y * step(0.0, -flash) * 8.0;
  else if (vEmit > 5.5) {
    // indicators blink at ~1.5 Hz on the side given by vState.w (−1 left, +1 right)
    float side = vEmit < 6.5 ? -1.0 : 1.0;
    // |w| = 2: hazard lights, both sides together
    float on = max(step(1.5, abs(vState.w)), step(0.5, vState.w * side)) * step(0.5, fract(uTime * 1.5 + vPhase * 0.1));
    em = vec3(1.0, 0.5, 0.06) * on * (2.0 + uNight * 2.5);
  }
  totalEmissiveRadiance += em;
}
`;

interface KindMesh {
  kind: VehicleKind;
  variant: number;
  mesh: THREE.InstancedMesh;
  /** Shadow-only caster: the Low-detail body (same silhouette and arches), sharing `mesh`'s instance matrices. */
  shadow: THREE.InstancedMesh;
  color: THREE.InstancedBufferAttribute;
  state: THREE.InstancedBufferAttribute;
  vehicles: Vehicle[];
  /** Suspension pivot of this body: x along the body, height. */
  pivotX: number;
  pivotY: number;
}

const SIGNAL_COLORS = [
  [1.0, 0.08, 0.05],
  [1.0, 0.55, 0.05],
  [0.1, 1.0, 0.45],
] as const;
const LAMP_Y = [4.38, 4.07, 3.76];

export class TrafficView {
  readonly group = new THREE.Group();
  readonly material: THREE.MeshStandardMaterial;
  private readonly kinds: KindMesh[] = [];
  private readonly pools: THREE.InstancedMesh;
  private readonly blobs: THREE.InstancedMesh;
  private readonly lamps: THREE.InstancedMesh[] = [];
  private readonly lampRefs: { node: number; axis: 0 | 1 }[] = [];
  private readonly owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  private readonly casters: THREE.Object3D[] = [];
  /** Circular wheels, steered and spun from `TrafficSystem.dynamics`. */
  readonly wheels: VehicleWheels;
  private shadowsOn = true;
  private wheelShadows = false;
  private quality: QualityName;
  private readonly tmpPose: Pose = { x: 0, z: 0, hx: 1, hz: 0 };
  private readonly tmpColor = new THREE.Color();

  constructor(
    private readonly traffic: TrafficSystem,
    mats: Materials,
    quality: QualityName = 'high',
    tickDt = 1 / 30,
  ) {
    this.group.name = 'traffic';
    this.quality = quality;
    const u = mats.uniforms;
    // roughness and metalness come per vertex (aMat): paint, glass, plastic, chrome, rubber
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.9 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = u.uNight;
      shader.uniforms.uTime = u.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VEHICLE_VERT_DECL}`)
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
           vColor.rgb = mix(vColor.rgb, vColor.rgb * iColor, aPaint);
           vEmit = aEmit; vState = iState; vPhase = float(gl_InstanceID) * 1.37; vMat = aMat;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${VEHICLE_FRAG_DECL}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${VEHICLE_EMIT}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vMat.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vMat.y;');
    };
    this.material.customProgramCacheKey = () => 'vehicle-v3';
    this.owned.push(this.material);

    const tmpC = new THREE.Color();
    const groups: [VehicleKind, number][] = [];
    for (const kind of VEHICLE_KINDS) {
      if (kind === 'car') for (let k = 0; k < CAR_VARIANTS; k++) groups.push([kind, k]);
      else groups.push([kind, 0]);
    }
    for (const [kind, variant] of groups) {
      const list = traffic.vehicles.filter((v) => v.kind === kind && (kind !== 'car' || v.variant === variant));
      if (list.length === 0) continue;
      const geo = vehicleGeometry(kind, variant, quality);
      const n = list.length;
      const colors = new Float32Array(n * 3);
      list.forEach((v, i) => {
        tmpC.setRGB(v.color[0], v.color[1], v.color[2], THREE.SRGBColorSpace);
        colors.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
      });
      const color = new THREE.InstancedBufferAttribute(colors, 3);
      geo.setAttribute('iColor', color);
      const state = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      state.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iState', state);
      const mesh = new THREE.InstancedMesh(geo, this.material, n);
      mesh.name = `vehicles ${kind}`;
      mesh.userData = { kind, variant };
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      // the detailed body is drawn by the camera only; its shadow comes from the Low-detail body,
      // which has the same silhouette at a third to half of the triangles (§13.8)
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      const shadowGeo = shadowGeometry(kind, variant);
      this.owned.push(shadowGeo);
      const shadow = new THREE.InstancedMesh(shadowGeo, this.material, n);
      shadow.name = `vehicle shadows ${kind}`;
      shadow.instanceMatrix = mesh.instanceMatrix;
      shadow.frustumCulled = false;
      shadow.layers.set(SHADOW_ONLY_LAYER);
      shadow.castShadow = true;
      this.group.add(shadow);
      this.casters.push(shadow);
      const pivot = bodyPivot(mechanicsFor(kind, variant));
      this.kinds.push({ kind, variant, mesh, shadow, color, state, vehicles: list, pivotX: pivot.x, pivotY: pivot.y });
    }

    // headlight pools on the road at night
    const poolGeo = lightPoolGeometry();
    this.owned.push(poolGeo);
    this.pools = new THREE.InstancedMesh(poolGeo, mats.lightPool, traffic.vehicles.length);
    this.pools.name = 'headlight pools';
    this.pools.frustumCulled = false;
    this.pools.renderOrder = 2;
    this.pools.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.pools);

    // soft contact shadows: keep vehicles grounded even where shadow maps are coarse or off
    const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blobMat = new THREE.ShaderMaterial({
      uniforms: { uNight: mats.uniforms.uNight },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float uNight;
        void main() {
          vec2 q = abs(vUv - 0.5) * 2.0;
          vec2 d = max(q - vec2(0.6, 0.5), 0.0) / vec2(0.4, 0.5);
          float a = 1.0 - smoothstep(0.0, 1.0, length(d));
          gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * mix(0.55, 0.35, uNight));
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.owned.push(blobGeo, blobMat);
    this.blobs = new THREE.InstancedMesh(blobGeo, blobMat, traffic.vehicles.length);
    this.blobs.name = 'vehicle contact shadows';
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.blobs);

    this.wheels = new VehicleWheels(traffic, WHEEL_SEGMENTS[quality], tickDt);
    this.wheelShadows = wheelShadowsFor(quality);
    this.wheels.setShadowCasting(this.wheelShadows);
    this.group.add(this.wheels.group);

    this.buildSignals(mats);
    this.buildShelters(mats);
    this.buildStopSigns(mats);
    this.update(0);
  }

  private buildSignals(mats: Materials): void {
    const net = this.traffic.net;
    const roads = net.roads;
    const curbOffset = roads.roadWidth / 2 - roads.laneWidth / 2;
    const heads: THREE.Matrix4[] = [];
    for (const sc of this.traffic.signalList) {
      const j = net.junctions[sc.node];
      if (!j) continue;
      for (const a of j.approaches) {
        const e = net.edge(a);
        const x = e.pts[2] as number;
        const z = e.pts[3] as number;
        const [dx, dz] = e.dir1;
        const m = new THREE.Matrix4().set(dx, 0, -dz, x, 0, 1, 0, 0, dz, 0, dx, z, 0, 0, 0, 1);
        heads.push(m);
        this.lampRefs.push({ node: sc.node, axis: e.axis });
      }
    }
    const n = heads.length;
    if (n === 0) return;
    const poleGeo = signalGeometry(curbOffset);
    const poles = new THREE.InstancedMesh(poleGeo, mats.streetMetal, n);
    poles.name = 'signal poles';
    heads.forEach((m, i) => poles.setMatrixAt(i, m));
    poles.computeBoundingSphere();
    poles.castShadow = true;
    poles.receiveShadow = true;
    this.owned.push(poleGeo);
    this.group.add(poles);
    this.casters.push(poles);
    const lampGeo = signalLampGeometry();
    this.owned.push(lampGeo);
    for (let k = 0; k < 3; k++) {
      const mat = new THREE.MeshBasicMaterial({ color: 0xffffff });
      this.owned.push(mat);
      const lamps = new THREE.InstancedMesh(lampGeo, mat, n);
      lamps.name = `signal lamps ${k}`;
      const lift = new THREE.Matrix4().makeTranslation(0, LAMP_Y[k] as number, 0);
      heads.forEach((m, i) => {
        lamps.setMatrixAt(i, m.clone().multiply(lift));
        lamps.setColorAt(i, new THREE.Color(0, 0, 0));
      });
      lamps.computeBoundingSphere();
      this.group.add(lamps);
      this.lamps.push(lamps);
    }
  }

  private buildShelters(mats: Materials): void {
    const net = this.traffic.net;
    const stops = net.slots.filter((s) => s.kind === 'bus');
    if (stops.length === 0) return;
    const geo = shelterGeometry();
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
    this.owned.push(geo, mat);
    void mats;
    const mesh = new THREE.InstancedMesh(geo, mat, stops.length);
    mesh.name = 'bus shelters';
    const p = { x: 0, z: 0, hx: 0, hz: 0 };
    const curbFromSlot = net.roads.roadWidth / 2 - net.roads.laneWidth / 2 - PARK_OFFSET + 1.7;
    stops.forEach((s, i) => {
      net.pointAt(s.lane, s.s, p, PARK_OFFSET + curbFromSlot);
      mesh.setMatrixAt(i, new THREE.Matrix4().set(p.hx, 0, -p.hz, p.x, 0, 1, 0, 0, p.hz, 0, p.hx, p.z, 0, 0, 0, 1));
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.group.add(mesh);
    this.casters.push(mesh);
  }

  private buildStopSigns(mats: Materials): void {
    const net = this.traffic.net;
    const lanes = net.junctions.flatMap((j) => j.stopLanes);
    if (lanes.length === 0) return;
    const geo = stopSignGeometry(net.roads.roadWidth / 2 - net.roads.laneWidth / 2);
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5 });
    this.owned.push(geo, mat);
    void mats;
    const mesh = new THREE.InstancedMesh(geo, mat, lanes.length);
    mesh.name = 'stop signs';
    lanes.forEach((l, i) => {
      const e = net.edge(l);
      const [dx, dz] = e.dir1;
      mesh.setMatrixAt(i, new THREE.Matrix4().set(dx, 0, -dz, e.pts[2] as number, 0, 1, 0, 0, dz, 0, dx, e.pts[3] as number, 0, 0, 0, 1));
    });
    mesh.computeBoundingSphere();
    mesh.castShadow = true;
    this.group.add(mesh);
    this.casters.push(mesh);
  }

  /** The body meshes, one per vehicle kind and body variant present. */
  get bodyMeshes(): readonly THREE.InstancedMesh[] {
    return this.kinds.map((k) => k.mesh);
  }

  /** The shadow-only casters, one per body mesh (Low detail, on SHADOW_ONLY_LAYER). */
  get shadowMeshes(): readonly THREE.InstancedMesh[] {
    return this.kinds.map((k) => k.shadow);
  }

  setShadowCasting(on: boolean): void {
    this.shadowsOn = on;
    for (const o of this.casters) o.castShadow = on;
    this.wheels.setShadowCasting(on && this.wheelShadows);
  }

  /** Body detail, wheel segments and wheel shadows for a quality preset. */
  setQuality(quality: QualityName): void {
    if (quality !== this.quality) {
      this.quality = quality;
      for (const km of this.kinds) {
        const old = km.mesh.geometry;
        const geo = vehicleGeometry(km.kind, km.variant, quality);
        geo.setAttribute('iColor', km.color);
        geo.setAttribute('iState', km.state);
        km.mesh.geometry = geo;
        old.dispose();
      }
    }
    this.wheels.setSegments(WHEEL_SEGMENTS[quality]);
    this.wheelShadows = wheelShadowsFor(quality);
    this.wheels.setShadowCasting(this.shadowsOn && this.wheelShadows);
  }

  /** Write interpolated poses (alpha ∈ [0, 1] between the last two ticks) and light states. */
  update(alpha: number, night = 0): void {
    const a = Math.max(0, Math.min(1, alpha));
    const dyn = this.traffic.dynamics;
    for (const km of this.kinds) {
      const arr = km.mesh.instanceMatrix.array as Float32Array;
      const st = km.state.array as Float32Array;
      const list = km.vehicles;
      for (let i = 0; i < list.length; i++) {
        const v = list[i] as Vehicle;
        // the drawn pose (Phase 6D render pose), then the visual suspension: interpolated roll, pitch and heave of the dynamics (the wheels stay on the road)
        let roll = 0;
        let pitch = 0;
        let heave = 0;
        if (dyn) {
          const o = v.id * DYN_STRIDE;
          const cur = dyn.cur;
          const prev = dyn.prev;
          const r0 = prev[o + DYN.Roll] as number;
          const p0 = prev[o + DYN.Pitch] as number;
          const h0 = prev[o + DYN.Heave] as number;
          roll = r0 + ((cur[o + DYN.Roll] as number) - r0) * a;
          pitch = p0 + ((cur[o + DYN.Pitch] as number) - p0) * a;
          heave = h0 + ((cur[o + DYN.Heave] as number) - h0) * a;
        }
        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
        bodyMatrix(arr, i * 16, ps.x, ps.z, ps.hx, ps.hz, roll, pitch, heave, km.pivotX, km.pivotY);
        const driving = v.state === 'driving';
        st[i * 4] = driving && v.braking ? 1 : 0;
        st[i * 4 + 1] = v.siren ? 1 : 0;
        st[i * 4 + 2] = driving ? 1 : 0;
        st[i * 4 + 3] = v.hazard ? 2 : v.blinker;
      }
      km.mesh.instanceMatrix.needsUpdate = true;
      km.state.needsUpdate = true;
    }

    this.wheels.update(a);

    // contact shadows follow the interpolated pose
    {
      const arr = this.blobs.instanceMatrix.array as Float32Array;
      const vs = this.traffic.vehicles;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i] as Vehicle;
        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
        flatMatrix(arr, i * 16, ps, v.spec.length + 2.2, 1, v.spec.width + 1.8, 0, 0.04);
      }
      this.blobs.instanceMatrix.needsUpdate = true;
    }

    // headlight pools
    const showPools = night > 0.05;
    this.pools.visible = showPools;
    if (showPools) {
      const arr = this.pools.instanceMatrix.array as Float32Array;
      const vs = this.traffic.vehicles;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i] as Vehicle;
        const on = v.state === 'driving' ? 1 : 0;
        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
        flatMatrix(arr, i * 16, ps, 9 * on, on, 4.2 * on, v.spec.length / 2 + 4.5, 0.03);
      }
      this.pools.instanceMatrix.needsUpdate = true;
    }

    // signal lamps
    const sigs = this.traffic.signals;
    const c = this.tmpColor;
    this.lampRefs.forEach((ref, i) => {
      const sc = sigs[ref.node];
      const state = sc ? sc.color(ref.axis) : SignalColor.Red;
      for (let k = 0; k < 3; k++) {
        const lit = (k === 0 && state === SignalColor.Red) || (k === 1 && state === SignalColor.Yellow) || (k === 2 && state === SignalColor.Green);
        const base = SIGNAL_COLORS[k] as readonly [number, number, number];
        const g = lit ? 2.2 + night * 3 : 0.06;
        c.setRGB(base[0] * g, base[1] * g, base[2] * g);
        (this.lamps[k] as THREE.InstancedMesh).setColorAt(i, c);
      }
    });
    for (const l of this.lamps) if (l.instanceColor) l.instanceColor.needsUpdate = true;
  }

  dispose(): void {
    this.wheels.dispose();
    for (const km of this.kinds) km.mesh.geometry.dispose();
    for (const o of this.owned) o.dispose();
    disposeInstances(this.group);
    this.group.removeFromParent();
  }
}

/**
 * A flat quad's matrix on the ground under a vehicle pose: scaled sx along the heading, sy up and
 * sz across, centred `ahead` metres in front of the pose at height y.
 */
function flatMatrix(arr: Float32Array, o: number, p: Pose, sx: number, sy: number, sz: number, ahead: number, y: number): void {
  arr[o] = p.hx * sx;
  arr[o + 1] = 0;
  arr[o + 2] = p.hz * sx;
  arr[o + 3] = 0;
  arr[o + 4] = 0;
  arr[o + 5] = sy;
  arr[o + 6] = 0;
  arr[o + 7] = 0;
  arr[o + 8] = -p.hz * sz;
  arr[o + 9] = 0;
  arr[o + 10] = p.hx * sz;
  arr[o + 11] = 0;
  arr[o + 12] = p.x + p.hx * ahead;
  arr[o + 13] = y;
  arr[o + 14] = p.z + p.hz * ahead;
  arr[o + 15] = 1;
}

/** Positions of the Low-detail body: all the depth pass needs. */
function shadowGeometry(kind: VehicleKind, variant: number): THREE.BufferGeometry {
  const src = vehicleGeometry(kind, variant, 'low');
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', src.getAttribute('position'));
  geo.boundingSphere = src.boundingSphere;
  geo.boundingBox = src.boundingBox;
  src.dispose();
  return geo;
}

/** Wheels cast shadows on Ultra only; below that, the body's shadow and the contact blob ground them. */
function wheelShadowsFor(q: QualityName): boolean {
  return q === 'ultra';
}
