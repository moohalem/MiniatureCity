/**
 * Draws the traffic simulation: one InstancedMesh per vehicle kind (poses
 * interpolated between simulation ticks), circular wheels steered and spun by
 * vehicle dynamics, steering-aligned dual headlight beams, rear tail/brake
 * ground wash, deterministic emergency beacon patterns & light spill, traffic
 * signals, and bus shelters. Reads simulation state only; zero per-frame allocations.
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
import type { Aim2D, EmergencySample, VehicleLightSpec } from './vehicles/VehicleLights';
import {
  createEmergencySample,
  headlightAimInto,
  sampleEmergencyPattern,
  smoothBrakeState,
  vehicleLightSpecFor,
} from './vehicles/VehicleLights';
import { PARK_OFFSET } from '../simulation/traffic/TrafficNetwork';
import type { Materials } from './Materials';
import { lightPoolGeometry } from './Models';
import { CAR_VARIANTS, shelterGeometry, signalGeometry, signalLampGeometry, stopSignGeometry, vehicleGeometry } from './VehicleModels';
import { disposeInstances } from './dispose';
import { SHADOW_ONLY_LAYER } from './layers';
import type { QualityName } from '../core/Config';
import type { DynamicLightBudget } from './DynamicLightPool';
import { QUALITY_PRESETS } from './QualitySettings';
import { VehicleWheels } from './vehicles/VehicleWheels';
import { WHEEL_SEGMENTS } from './vehicles/WheelGeometry';
import vehicleBeamVert from '../assets/shaders/vehicleBeam.vert.glsl?raw';
import vehicleBeamFrag from '../assets/shaders/vehicleBeam.frag.glsl?raw';
import vehicleSpillVert from '../assets/shaders/vehicleSpill.vert.glsl?raw';
import vehicleSpillFrag from '../assets/shaders/vehicleSpill.frag.glsl?raw';

const VEHICLE_VERT_DECL = /* glsl */ `
attribute float aPaint;
attribute float aEmit;
attribute vec2 aMat;
attribute vec3 iColor;
attribute vec4 iState;
attribute float iId;
varying float vEmit;
varying vec4 vState;
varying float vId;
varying vec2 vMat;
`;
const VEHICLE_FRAG_DECL = /* glsl */ `
uniform float uNight;
uniform float uSimTime;
varying float vEmit;
varying vec4 vState;
varying float vId;
varying vec2 vMat;
`;
const VEHICLE_EMIT = /* glsl */ `
{
  float vOn = vState.z;
  float ePat = vState.y;
  float eRed = 0.0;
  float eBlue = 0.0;
  if (ePat > 0.5) {
    float ep = fract(vId * 0.37);
    if (ePat < 1.5) {
      // Police: rapid alternating double-strobe red / blue (2.5 Hz)
      float t = fract(uSimTime * 2.5 + ep);
      eRed = (t < 0.14 || (t >= 0.22 && t < 0.36)) ? 1.0 : 0.06;
      eBlue = ((t >= 0.50 && t < 0.64) || (t >= 0.72 && t < 0.86)) ? 1.0 : 0.06;
    } else if (ePat < 2.5) {
      // Ambulance: rhythmic high-visibility red / blue-white wig-wag (1.8 Hz)
      float t = fract(uSimTime * 1.8 + ep);
      eRed = t < 0.5 ? sin(t * 6.2831853) : 0.08;
      eBlue = t >= 0.5 ? sin((t - 0.5) * 6.2831853) : 0.08;
    } else {
      // Fire engine: heavy crimson-amber double-wave with secondary blue flash (1.4 Hz)
      float t = fract(uSimTime * 1.4 + ep);
      float rw = 0.5 + 0.5 * sin(t * 12.5663706);
      eRed = t < 0.65 ? (0.25 + 0.75 * rw) : 0.15;
      eBlue = (t >= 0.65 && t < 0.94) ? sin(((t - 0.65) / 0.29) * 3.14159265) : 0.05;
    }
  }
  vec3 em = vec3(0.0);
  if (vEmit > 0.5 && vEmit < 1.5) {
    // Headlights: controlled daytime DRL + warm-white night glow
    em = vec3(1.0, 0.95, 0.83) * vOn * (0.24 + uNight * 3.3);
  } else if (vEmit > 1.5 && vEmit < 2.5) {
    // Tail lights + smooth brighter brake lights
    float tail = vOn * (0.12 + uNight * 1.15);
    float brake = vState.x * (2.6 + uNight * 1.2);
    em = vec3(1.0, 0.055, 0.03) * (tail + brake);
  } else if (vEmit > 2.5 && vEmit < 3.5) {
    // Red emergency beacon (warmer crimson-amber on fire engine)
    vec3 rCol = ePat > 2.5 ? vec3(1.0, 0.14, 0.04) : vec3(1.0, 0.06, 0.04);
    em = rCol * eRed * (3.8 + uNight * 1.5);
  } else if (vEmit > 3.5 && vEmit < 4.5) {
    // Taxi roof sign / bus destination sign
    em = vec3(1.0, 0.72, 0.28) * (0.25 + uNight * 1.4);
  } else if (vEmit > 4.5 && vEmit < 5.5) {
    // Blue emergency beacon (crisper cyan-blue on ambulance)
    vec3 bCol = (ePat > 1.5 && ePat < 2.5) ? vec3(0.24, 0.56, 1.0) : vec3(0.10, 0.30, 1.0);
    em = bCol * eBlue * (4.4 + uNight * 1.7);
  } else if (vEmit > 5.5) {
    // Indicators blink deterministically at 1.5 Hz on the side given by vState.w (−1 left, +1 right, 2 hazard)
    float side = vEmit < 6.5 ? -1.0 : 1.0;
    float on = max(step(1.5, abs(vState.w)), step(0.5, vState.w * side)) * step(0.5, fract(uSimTime * 1.5 + vId * 0.1));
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
  ids: THREE.InstancedBufferAttribute;
  vehicles: Vehicle[];
  /** Suspension pivot of this body: x along the body, height. */
  pivotX: number;
  pivotY: number;
  patternId: number;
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
  private readonly beams: THREE.InstancedMesh;
  private readonly beamMat: THREE.ShaderMaterial;
  private readonly beamAttr: THREE.InstancedBufferAttribute;
  private readonly spills: THREE.InstancedMesh;
  private readonly spillMat: THREE.ShaderMaterial;
  private readonly spillAttr: THREE.InstancedBufferAttribute;
  private readonly blobs: THREE.InstancedMesh;
  private readonly lamps: THREE.InstancedMesh[] = [];
  private readonly lampRefs: { node: number; axis: 0 | 1 }[] = [];
  private readonly owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  private readonly casters: THREE.Object3D[] = [];
  /** Cached per-vehicle light specs and smooth brake intensities (indexed by vehicle array index). */
  private readonly lightSpecs: VehicleLightSpec[];
  private readonly brakeLevels: Float32Array;
  private readonly brakeById: Float32Array;
  private lightBudget: DynamicLightBudget;
  /** Circular wheels, steered and spun from `TrafficSystem.dynamics`. */
  readonly wheels: VehicleWheels;
  private shadowsOn = true;
  private wheelShadows = false;
  private quality: QualityName;
  private readonly tmpPose: Pose = { x: 0, z: 0, hx: 1, hz: 0 };
  private readonly tmpAim: Aim2D = { hx: 1, hz: 0, steerAngle: 0 };
  private readonly tmpEmerg: EmergencySample = createEmergencySample();
  private readonly tmpColor = new THREE.Color();
  private savedBeamsVisible = false;
  private savedSpillsVisible = false;
  private savedBlobsVisible = true;

  constructor(
    private readonly traffic: TrafficSystem,
    mats: Materials,
    quality: QualityName = 'high',
    tickDt = 1 / 30,
  ) {
    this.group.name = 'traffic';
    this.quality = quality;
    this.lightBudget = QUALITY_PRESETS[quality].dynamicLights;
    const u = mats.uniforms;

    // roughness and metalness come per vertex (aMat): paint, glass, plastic, chrome, rubber
    this.material = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 1, metalness: 1, envMapIntensity: 0.9 });
    this.material.onBeforeCompile = (shader) => {
      shader.uniforms.uNight = u.uNight;
      shader.uniforms.uSimTime = u.uSimTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${VEHICLE_VERT_DECL}`)
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
           vColor.rgb = mix(vColor.rgb, vColor.rgb * iColor, aPaint);
           vEmit = aEmit; vState = iState; vId = iId; vMat = aMat;`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', `#include <common>\n${VEHICLE_FRAG_DECL}`)
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${VEHICLE_EMIT}`)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * vMat.x;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = metalness * vMat.y;');
    };
    this.material.customProgramCacheKey = () => 'vehicle-v4';
    this.owned.push(this.material);

    const vs = traffic.vehicles;
    const nVehicles = vs.length;
    let maxId = nVehicles;
    this.lightSpecs = new Array<VehicleLightSpec>(nVehicles);
    for (let i = 0; i < nVehicles; i++) {
      const v = vs[i]!;
      this.lightSpecs[i] = vehicleLightSpecFor(v.kind, v.variant);
      if (v.id >= maxId) maxId = v.id + 1;
    }
    this.brakeLevels = new Float32Array(nVehicles);
    this.brakeById = new Float32Array(maxId);

    const tmpC = new THREE.Color();
    const groups: [VehicleKind, number][] = [];
    for (const kind of VEHICLE_KINDS) {
      if (kind === 'car') for (let k = 0; k < CAR_VARIANTS; k++) groups.push([kind, k]);
      else groups.push([kind, 0]);
    }
    for (const [kind, variant] of groups) {
      const list = vs.filter((v) => v.kind === kind && (kind !== 'car' || v.variant === variant));
      if (list.length === 0) continue;
      const geo = vehicleGeometry(kind, variant, quality);
      const n = list.length;
      const colors = new Float32Array(n * 3);
      const idArr = new Float32Array(n);
      list.forEach((v, i) => {
        tmpC.setRGB(v.color[0], v.color[1], v.color[2], THREE.SRGBColorSpace);
        colors.set([tmpC.r, tmpC.g, tmpC.b], i * 3);
        idArr[i] = v.id;
      });
      const color = new THREE.InstancedBufferAttribute(colors, 3);
      geo.setAttribute('iColor', color);
      const state = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
      state.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute('iState', state);
      const ids = new THREE.InstancedBufferAttribute(idArr, 1);
      geo.setAttribute('iId', ids);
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
      const spec = vehicleLightSpecFor(kind, variant);
      this.kinds.push({
        kind,
        variant,
        mesh,
        shadow,
        color,
        state,
        ids,
        vehicles: list,
        pivotX: pivot.x,
        pivotY: pivot.y,
        patternId: spec.emergency ? spec.emergency.patternId : 0,
      });
    }

    // Steering-aligned dual headlight beams on the road
    const beamGeo = lightPoolGeometry();
    const beamData = new Float32Array(Math.max(1, nVehicles) * 4);
    this.beamAttr = new THREE.InstancedBufferAttribute(beamData, 4);
    this.beamAttr.setUsage(THREE.DynamicDrawUsage);
    beamGeo.setAttribute('iBeam', this.beamAttr);
    this.beamMat = new THREE.ShaderMaterial({
      uniforms: {
        uLightLevel: { value: 0 },
        uFogNear: u.uFogNear,
        uFogFar: u.uFogFar,
        uFogDensity: u.uFogDensity,
        uRain: u.uRain,
        uTier: { value: this.lightBudget.emitterTier },
      },
      vertexShader: vehicleBeamVert,
      fragmentShader: vehicleBeamFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -1,
    });
    this.owned.push(beamGeo, this.beamMat);
    this.beams = new THREE.InstancedMesh(beamGeo, this.beamMat, Math.max(1, nVehicles));
    this.beams.name = 'headlight beams';
    this.beams.frustumCulled = false;
    this.beams.renderOrder = 2;
    this.beams.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < nVehicles; i++) {
      const bc = this.lightSpecs[i]!.beamColor;
      this.beams.setColorAt(i, tmpC.setRGB(bc[0], bc[1], bc[2], THREE.SRGBColorSpace));
    }
    if (this.beams.instanceColor) this.beams.instanceColor.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.beams);

    // Batched rear tail/brake wash + emergency red/blue ground spill
    const maxSpills = Math.max(1, nVehicles + 16);
    const spillGeo = lightPoolGeometry();
    this.spillAttr = new THREE.InstancedBufferAttribute(new Float32Array(maxSpills * 4), 4);
    this.spillAttr.setUsage(THREE.DynamicDrawUsage);
    spillGeo.setAttribute('iSpill', this.spillAttr);
    this.spillMat = new THREE.ShaderMaterial({
      uniforms: {
        uFogNear: u.uFogNear,
        uFogFar: u.uFogFar,
        uFogDensity: u.uFogDensity,
      },
      vertexShader: vehicleSpillVert,
      fragmentShader: vehicleSpillFrag,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.5,
      polygonOffsetUnits: -1,
    });
    this.owned.push(spillGeo, this.spillMat);
    this.spills = new THREE.InstancedMesh(spillGeo, this.spillMat, maxSpills);
    this.spills.name = 'vehicle light spills';
    this.spills.frustumCulled = false;
    this.spills.renderOrder = 2;
    this.spills.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.spills.count = 0;
    this.spills.visible = false;
    this.group.add(this.spills);

    // soft contact shadows: hug the asphalt plane (y = 0.014 m) cleanly beneath chassis & tyres
    // without slicing across tyre sidewalls or obscuring wheel-ground contact
    const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blobMat = new THREE.ShaderMaterial({
      uniforms: { uNight: mats.uniforms.uNight },
      vertexShader: `varying vec2 vUv;
        void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`,
      fragmentShader: `varying vec2 vUv; uniform float uNight;
        void main() {
          vec2 q = abs(vUv - 0.5) * 2.0;
          vec2 d = max(q - vec2(0.68, 0.58), 0.0) / vec2(0.32, 0.42);
          float a = 1.0 - smoothstep(0.0, 1.0, length(d));
          gl_FragColor = vec4(0.0, 0.0, 0.0, a * a * mix(0.58, 0.42, uNight));
        }`,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -0.25,
      polygonOffsetUnits: -0.5,
    });
    this.owned.push(blobGeo, blobMat);
    this.blobs = new THREE.InstancedMesh(blobGeo, blobMat, Math.max(1, nVehicles));
    this.blobs.name = 'vehicle contact shadows';
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.group.add(this.blobs);

    this.wheels = new VehicleWheels(
      traffic,
      WHEEL_SEGMENTS[quality],
      tickDt,
      QUALITY_PRESETS[quality].wetReflection.wheelSegments,
    );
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
    mesh.receiveShadow = true;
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

  /** Update Phase 7B headlight/spill shader budgets live on quality switch. */
  setLightBudget(budget: DynamicLightBudget): void {
    this.lightBudget = budget;
    this.beamMat.uniforms.uTier!.value = budget.emitterTier;
  }

  /** Body detail, wheel segments, wheel shadows and lighting tier for a quality preset. */
  setQuality(quality: QualityName): void {
    this.setLightBudget(QUALITY_PRESETS[quality].dynamicLights);
    if (quality !== this.quality) {
      this.quality = quality;
      for (const km of this.kinds) {
        const old = km.mesh.geometry;
        const geo = vehicleGeometry(km.kind, km.variant, quality);
        geo.setAttribute('iColor', km.color);
        geo.setAttribute('iState', km.state);
        geo.setAttribute('iId', km.ids);
        km.mesh.geometry = geo;
        old.dispose();
      }
    }
    this.wheels.setSegments(WHEEL_SEGMENTS[quality]);
    this.wheels.setReflectionSegments(QUALITY_PRESETS[quality].wetReflection.wheelSegments);
    this.wheelShadows = wheelShadowsFor(quality);
    this.wheels.setShadowCasting(this.shadowsOn && this.wheelShadows);
  }

  /** Write interpolated poses (alpha ∈ [0, 1] between the last two ticks) and light states. */
  update(alpha: number, lights = 0, realDt = 0, simTimeSec = 0): void {
    const a = Math.max(0, Math.min(1, alpha));
    const dyn = this.traffic.dynamics;
    const vs = this.traffic.vehicles;

    // Update smooth renderer-side braking states once per vehicle (zero allocations).
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      const driving = v.state === 'driving';
      const next = smoothBrakeState(this.brakeLevels[i]!, driving, v.braking, v.acc, realDt);
      this.brakeLevels[i] = next;
      this.brakeById[v.id] = next;
    }

    for (const km of this.kinds) {
      const arr = km.mesh.instanceMatrix.array as Float32Array;
      const st = km.state.array as Float32Array;
      const list = km.vehicles;
      const pat = km.patternId;
      for (let i = 0; i < list.length; i++) {
        const v = list[i] as Vehicle;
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
        st[i * 4] = this.brakeById[v.id] ?? 0;
        st[i * 4 + 1] = v.siren ? pat : 0;
        st[i * 4 + 2] = driving ? 1 : 0;
        st[i * 4 + 3] = v.hazard ? 2 : v.blinker;
      }
      km.mesh.instanceMatrix.needsUpdate = true;
      km.state.needsUpdate = true;
    }

    this.wheels.update(a);

    // contact shadows follow the interpolated pose at road-paint height (y = 0.014 m)
    {
      const arr = this.blobs.instanceMatrix.array as Float32Array;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i] as Vehicle;
        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
        flatMatrix(arr, i * 16, ps.x, ps.z, ps.hx, ps.hz, v.spec.length + 0.9, 1, v.spec.width + 0.65, 0, 0.014);
      }
      this.blobs.count = vs.length;
      this.blobs.instanceMatrix.needsUpdate = true;
    }

    // Steering-aligned dual headlight beams on the road (compacted to driving vehicles only).
    const lightLevel = Math.max(0, Math.min(1, lights));
    this.beamMat.uniforms.uLightLevel!.value = lightLevel;
    const showBeams = lightLevel > 0.03;
    if (showBeams) {
      const arr = this.beams.instanceMatrix.array as Float32Array;
      const bAttr = this.beamAttr.array as Float32Array;
      const colAttr = this.beams.instanceColor ? (this.beams.instanceColor.array as Float32Array) : null;
      const rangeScale = this.lightBudget.headlightRangeScale;
      const c = this.tmpColor;
      let count = 0;
      for (let i = 0; i < vs.length; i++) {
        const v = vs[i] as Vehicle;
        if (v.state !== 'driving') continue;
        const spec = this.lightSpecs[i]!;
        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
        let steerL = 0;
        let steerR = 0;
        if (dyn) {
          const o = v.id * DYN_STRIDE;
          const sl0 = dyn.prev[o + DYN.SteerL] as number;
          const sr0 = dyn.prev[o + DYN.SteerR] as number;
          steerL = sl0 + ((dyn.cur[o + DYN.SteerL] as number) - sl0) * a;
          steerR = sr0 + ((dyn.cur[o + DYN.SteerR] as number) - sr0) * a;
        }
        const aim = headlightAimInto(ps.hx, ps.hz, steerL, steerR, this.tmpAim);
        const len = spec.beamLength * rangeScale;
        const wid = spec.beamWidth * (0.88 + 0.12 * rangeScale);
        // Origin at vehicle front bumper centre, extending along steering-aligned aim
        const fx = ps.x + ps.hx * spec.headX;
        const fz = ps.z + ps.hz * spec.headX;
        flatMatrix(arr, count * 16, fx, fz, aim.hx, aim.hz, len, 1, wid, len * 0.5, 0.017);
        const bo = count * 4;
        bAttr[bo] = spec.beamIntensity;
        bAttr[bo + 1] = Math.min(0.42, (spec.headZ * 2) / Math.max(1, wid));
        bAttr[bo + 2] = 0;
        bAttr[bo + 3] = 0;
        if (colAttr) {
          c.setRGB(spec.beamColor[0], spec.beamColor[1], spec.beamColor[2], THREE.SRGBColorSpace);
          const co = count * 3;
          colAttr[co] = c.r;
          colAttr[co + 1] = c.g;
          colAttr[co + 2] = c.b;
        }
        count++;
      }
      this.beams.count = count;
      this.beams.visible = count > 0;
      if (count > 0) {
        this.beams.instanceMatrix.needsUpdate = true;
        this.beamAttr.needsUpdate = true;
        if (this.beams.instanceColor) this.beams.instanceColor.needsUpdate = true;
      }
    } else {
      this.beams.count = 0;
      this.beams.visible = false;
    }

    // Batched rear tail/brake wash + emergency red/blue ground spill (compacted).
    {
      const arr = this.spills.instanceMatrix.array as Float32Array;
      const sAttr = this.spillAttr.array as Float32Array;
      const maxCap = this.spills.instanceMatrix.count;
      const emergScale = this.lightBudget.emergencySpillScale;
      const c = this.tmpColor;
      let count = 0;

      for (let i = 0; i < vs.length; i++) {
        const v = vs[i] as Vehicle;
        const spec = this.lightSpecs[i]!;
        const brake = this.brakeLevels[i]!;
        const driving = v.state === 'driving';
        const wantRear = driving && (lightLevel > 0.06 || brake > 0.08);
        const wantEmerg = v.siren && spec.emergency !== null;
        if (!wantRear && !wantEmerg) continue;

        const ps = vehiclePose(this.traffic, v, a, this.tmpPose);

        if (wantRear && count < maxCap) {
          const tailGlow = lightLevel * 0.14 + brake * (0.28 + lightLevel * 0.32);
          const len = spec.tailSpillLength * (0.8 + 0.35 * brake);
          const wid = spec.tailSpillWidth * (0.9 + 0.15 * brake);
          const rx = ps.x + ps.hx * spec.tailX;
          const rz = ps.z + ps.hz * spec.tailX;
          // Quad sits behind rear bumper (centre at -len * 0.5 along heading)
          flatMatrix(arr, count * 16, rx, rz, ps.hx, ps.hz, len, 1, wid, -len * 0.5, 0.018);
          const so = count * 4;
          sAttr[so] = 1.0 * tailGlow;
          sAttr[so + 1] = 0.035 * tailGlow;
          sAttr[so + 2] = 0.02 * tailGlow;
          sAttr[so + 3] = 0; // kind = rear brake wash
          count++;
        }

        if (wantEmerg && spec.emergency && count < maxCap) {
          const em = spec.emergency;
          const smp = sampleEmergencyPattern(em.pattern, simTimeSec, v.id, this.tmpEmerg);
          const rad = em.spillRadius * emergScale;
          const ex = ps.x + ps.hx * em.lightX;
          const ez = ps.z + ps.hz * em.lightX;
          flatMatrix(arr, count * 16, ex, ez, 1, 0, rad * 2, 1, rad * 2, 0, 0.02);
          c.setRGB(smp.r, smp.g, smp.b, THREE.SRGBColorSpace);
          const strength = smp.intensity * (0.14 + lightLevel * 0.38) * emergScale;
          const so = count * 4;
          sAttr[so] = c.r * strength;
          sAttr[so + 1] = c.g * strength;
          sAttr[so + 2] = c.b * strength;
          sAttr[so + 3] = 1; // kind = radial emergency spill
          count++;
        }
      }

      this.spills.count = count;
      this.spills.visible = count > 0;
      if (count > 0) {
        this.spills.instanceMatrix.needsUpdate = true;
        this.spillAttr.needsUpdate = true;
      }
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
        const g = lit ? 2.2 + lightLevel * 3 : 0.06;
        c.setRGB(base[0] * g, base[1] * g, base[2] * g);
        (this.lamps[k] as THREE.InstancedMesh).setColorAt(i, c);
      }
    });
    for (const l of this.lamps) if (l.instanceColor) l.instanceColor.needsUpdate = true;
  }

  /**
   * Hide ground-plane decals (headlight beams, spill quads, contact blobs) during
   * the y = 0 planar reflection pass and swap primary wheels for their simplified
   * reflection LOD (zero-copy shared instanceMatrix, zero allocations).
   */
  setReflectionPass(active: boolean, _includeDetails: boolean): void {
    this.wheels.setReflectionPass(active);
    if (active) {
      this.savedBeamsVisible = this.beams.visible;
      this.savedSpillsVisible = this.spills.visible;
      this.savedBlobsVisible = this.blobs.visible;
      this.beams.visible = false;
      this.spills.visible = false;
      this.blobs.visible = false;
    } else {
      this.beams.visible = this.savedBeamsVisible;
      this.spills.visible = this.savedSpillsVisible;
      this.blobs.visible = this.savedBlobsVisible;
    }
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
 * A flat quad's matrix on the ground: scaled sx along (hx, hz), sy up and sz across,
 * centred `ahead` metres along (hx, hz) from (ox, oz) at height y.
 */
function flatMatrix(
  arr: Float32Array,
  o: number,
  ox: number,
  oz: number,
  hx: number,
  hz: number,
  sx: number,
  sy: number,
  sz: number,
  ahead: number,
  y: number,
): void {
  arr[o] = hx * sx;
  arr[o + 1] = 0;
  arr[o + 2] = hz * sx;
  arr[o + 3] = 0;
  arr[o + 4] = 0;
  arr[o + 5] = sy;
  arr[o + 6] = 0;
  arr[o + 7] = 0;
  arr[o + 8] = -hz * sz;
  arr[o + 9] = 0;
  arr[o + 10] = hx * sz;
  arr[o + 11] = 0;
  arr[o + 12] = ox + hx * ahead;
  arr[o + 13] = y;
  arr[o + 14] = oz + hz * ahead;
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
