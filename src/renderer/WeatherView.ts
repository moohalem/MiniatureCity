/**
 * Weather rendering that is not part of the city surface shader:
 *
 * - Rain: line streaks in a world-anchored volume that wraps around the camera
 *   target, animated entirely in the vertex shader. The volume (and streak
 *   length) scales with camera distance so rain reads at diorama zoom as well as
 *   street level. The number drawn follows rain intensity, capped per quality preset.
 * - Wet-road reflections: the classic stretched glints of street lamps and
 *   vehicle head/tail lights on wet asphalt, as additive ground quads that
 *   stretch toward the camera (no extra render pass). Medium quality and up.
 *
 * Reads simulation state only; no full-screen passes.
 */
import * as THREE from 'three';
import type { City } from '../world/City';
import type { TrafficSystem } from '../simulation/traffic/TrafficSystem';
import { disposeInstances } from './dispose';
import type { Pose } from './vehicles/RenderPose';
import { vehiclePose } from './vehicles/RenderPose';
import type { EmergencySample, VehicleLightSpec } from './vehicles/VehicleLights';
import { createEmergencySample, sampleEmergencyPattern, vehicleLightSpecFor } from './vehicles/VehicleLights';

const RAIN_VERT = /* glsl */ `
attribute vec4 aSeed;
uniform vec3 uCenter;
uniform float uSize;
uniform float uHeight;
uniform float uLen;
uniform float uTime;
uniform vec2 uWind;
varying float vFade;
void main() {
  // world-anchored columns that wrap around the camera target, so drops do not swim when panning
  vec2 cell = aSeed.xz * uSize;
  vec2 xz = uCenter.xz + mod(cell - uCenter.xz, uSize) - 0.5 * uSize;
  float speed = uHeight * (1.05 + 0.3 * aSeed.y);
  float y = uHeight * fract(aSeed.y * 7.31 - uTime * speed / uHeight);
  vec3 dir = normalize(vec3(uWind.x, -1.0, uWind.y));
  vec3 p = vec3(xz.x, y, xz.y) - dir * y * 0.0;
  p.xz += uWind * (uHeight - y) * 0.35;
  p += dir * aSeed.w * uLen * (0.7 + 0.6 * aSeed.x);
  // fade near the edges of the volume and toward the top
  vec2 e = abs(xz - uCenter.xz) / (0.5 * uSize);
  vFade = (1.0 - smoothstep(0.6, 1.0, max(e.x, e.y))) * (1.0 - smoothstep(0.45, 1.0, y / uHeight)) * (1.0 - 0.7 * aSeed.w);
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0);
}`;
const RAIN_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uAlpha;
varying float vFade;
void main() {
  gl_FragColor = vec4(uColor, uAlpha * vFade);
}`;

const GLINT_VERT = /* glsl */ `
attribute vec4 iLight;   // x, z, intensity, kind (0 lamp, 1 headlight, 2 tail/brake, 3 emerg red, 4 emerg blue)
uniform vec3 uCam;
uniform float uLen;
varying vec2 vUv;
varying float vKind;
varying float vI;
varying float vDist;
void main() {
  vec2 base = iLight.xy;
  vec2 toCam = uCam.xz - base;
  float d = length(toCam);
  vec2 a = d > 1e-3 ? toCam / d : vec2(0.0, 1.0);
  vec2 s = vec2(-a.y, a.x);
  float len = uLen * (iLight.w < 0.5 ? 1.0 : iLight.w > 2.5 ? 0.85 : 0.62);
  float wid = iLight.w < 0.5 ? 0.82 : iLight.w > 2.5 ? 0.72 : 0.44;
  // quad from the light toward the camera along the ground
  vec2 p = base + a * (position.y * len) + s * (position.x * wid);
  vUv = vec2(position.x, position.y);
  vKind = iLight.w;
  vI = iLight.z;
  vDist = d;
  gl_Position = projectionMatrix * viewMatrix * vec4(p.x, 0.035, p.y, 1.0);
}`;
const GLINT_FRAG = /* glsl */ `
uniform float uStrength;
uniform float uTime;
uniform float uFogDensity;
uniform float uRain;
varying vec2 vUv;
varying float vKind;
varying float vI;
varying float vDist;
void main() {
  float across = exp(-vUv.x * vUv.x * 10.5);
  float along = smoothstep(0.0, 0.09, vUv.y) * pow(clamp(1.0 - vUv.y, 0.0, 1.0), 1.75);
  // Broken up by wet asphalt & rain shimmer
  float waveAmp = 0.16 + 0.14 * uRain;
  float shimmer = (1.0 - waveAmp) + waveAmp * sin(vUv.y * 36.0 + uTime * (2.6 + 2.4 * uRain) + vI * 11.0);
  vec3 c = vKind < 0.5 ? vec3(1.0, 0.74, 0.42)
         : vKind < 1.5 ? vec3(1.0, 0.94, 0.82)
         : vKind < 2.5 ? vec3(1.0, 0.07, 0.04)
         : vKind < 3.5 ? vec3(1.0, 0.08, 0.04)
         : vec3(0.14, 0.42, 1.0);
  float k = vKind < 0.5 ? 0.82 : vKind < 1.5 ? 0.68 : vKind < 2.5 ? 0.62 : 0.85;
  float fogFade = exp(-vDist * uFogDensity * 0.0085);
  gl_FragColor = vec4(c * across * along * shimmer * uStrength * k * fogFade * min(vI, 1.35), 1.0);
}`;

export interface WeatherVisuals {
  rain: number;
  wind: number;
  wetness: number;
  lights: number;
  daylight: number;
  fogDensity?: number;
  simTimeSec?: number;
}

export class WeatherView {
  readonly group = new THREE.Group();
  private readonly rain: THREE.LineSegments;
  private readonly tmpPose: Pose = { x: 0, z: 0, hx: 1, hz: 0 };
  private readonly tmpEmerg: EmergencySample = createEmergencySample();
  private readonly lightSpecs: VehicleLightSpec[] = [];
  private readonly rainMat: THREE.ShaderMaterial;
  private readonly maxDrops: number;
  private dropCap: number;
  private readonly glints: THREE.InstancedMesh;
  private readonly glintMat: THREE.ShaderMaterial;
  private readonly glintAttr: THREE.InstancedBufferAttribute;
  private readonly lamps: [number, number][] = [];
  private readonly owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  reflections = true;
  glintScale = 1;

  constructor(
    city: City,
    private readonly traffic: TrafficSystem,
    maxDrops = 24000,
  ) {
    this.group.name = 'weather';
    this.maxDrops = maxDrops;
    this.dropCap = maxDrops;
    // deterministic drop seeds: two vertices (top, bottom) per streak
    const seeds = new Float32Array(maxDrops * 8);
    let h = 0x9e3779b9;
    const rnd = () => {
      h ^= h << 13;
      h ^= h >>> 17;
      h ^= h << 5;
      return (h >>> 0) / 4294967296;
    };
    for (let i = 0; i < maxDrops; i++) {
      const x = rnd();
      const y = rnd();
      const z = rnd();
      seeds.set([x, y, z, 0, x, y, z, 1], i * 8);
    }
    const rainGeo = new THREE.BufferGeometry();
    rainGeo.setAttribute('aSeed', new THREE.BufferAttribute(seeds, 4));
    rainGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(maxDrops * 6), 3));
    this.rainMat = new THREE.ShaderMaterial({
      uniforms: {
        uCenter: { value: new THREE.Vector3() },
        uSize: { value: 100 },
        uHeight: { value: 60 },
        uLen: { value: 2 },
        uTime: { value: 0 },
        uWind: { value: new THREE.Vector2() },
        uColor: { value: new THREE.Color(0.7, 0.75, 0.82) },
        uAlpha: { value: 0.3 },
      },
      vertexShader: RAIN_VERT,
      fragmentShader: RAIN_FRAG,
      transparent: true,
      depthWrite: false,
      fog: false,
    });
    this.rain = new THREE.LineSegments(rainGeo, this.rainMat);
    this.rain.name = 'rain';
    this.rain.frustumCulled = false;
    this.rain.renderOrder = 5;
    this.rain.visible = false;
    this.owned.push(rainGeo, this.rainMat);
    this.group.add(this.rain);

    // wet-road glints: street lamps (static) and vehicle lights + emergency strobes (per frame)
    for (const p of city.props) if (p.kind === 'lamp') this.lamps.push([p.x + Math.cos(p.rot) * 1.1, p.z - Math.sin(p.rot) * 1.1]);
    for (const v of traffic.vehicles) this.lightSpecs.push(vehicleLightSpecFor(v.kind, v.variant));
    const n = this.lamps.length + traffic.vehicles.length * 3;
    const quad = new THREE.BufferGeometry();
    quad.setAttribute('position', new THREE.Float32BufferAttribute([-1, 0, 0, 1, 0, 0, 1, 1, 0, -1, 0, 0, 1, 1, 0, -1, 1, 0], 3));
    this.glintAttr = new THREE.InstancedBufferAttribute(new Float32Array(Math.max(1, n) * 4), 4);
    this.glintAttr.setUsage(THREE.DynamicDrawUsage);
    quad.setAttribute('iLight', this.glintAttr);
    this.glintMat = new THREE.ShaderMaterial({
      uniforms: {
        uCam: { value: new THREE.Vector3() },
        uLen: { value: 8 },
        uStrength: { value: 0 },
        uTime: { value: 0 },
        uFogDensity: { value: 0 },
        uRain: { value: 0 },
      },
      vertexShader: GLINT_VERT,
      fragmentShader: GLINT_FRAG,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      fog: false,
      polygonOffset: true,
      polygonOffsetFactor: -3,
      polygonOffsetUnits: -3,
    });
    this.glints = new THREE.InstancedMesh(quad, this.glintMat, Math.max(1, n));
    this.glints.name = 'wet road glints';
    this.glints.frustumCulled = false;
    this.glints.renderOrder = 3;
    this.glints.count = 0;
    this.glints.visible = false;
    this.owned.push(quad, this.glintMat);
    this.group.add(this.glints);
  }

  /** Quality: rain streak cap and wet-road glint fallback scale (1.0 on Low, reduced accent on planar tiers). */
  configure(maxDrops: number, reflections: boolean | number): void {
    this.dropCap = Math.min(this.maxDrops, maxDrops);
    if (typeof reflections === 'number') {
      this.glintScale = Math.max(0, reflections);
      this.reflections = this.glintScale > 0.005;
    } else {
      this.reflections = reflections;
      this.glintScale = reflections ? 1 : 0;
    }
  }

  /** Number of rain streaks drawn last frame. */
  drops = 0;

  update(w: WeatherVisuals, camera: THREE.Camera, target: THREE.Vector3, cameraDistance: number, time: number, alpha: number): void {
    // --- rain
    const n = Math.round(this.dropCap * Math.min(1, w.rain * 1.1));
    this.drops = w.rain > 0.01 ? n : 0;
    this.rain.visible = this.drops > 0;
    if (this.rain.visible) {
      const u = this.rainMat.uniforms;
      const size = Math.max(30, Math.min(520, cameraDistance * 1.1));
      const height = Math.max(18, Math.min(220, cameraDistance * 0.55));
      (u.uCenter!.value as THREE.Vector3).copy(target);
      u.uSize!.value = size;
      u.uHeight!.value = height;
      u.uLen!.value = height * (0.035 + 0.03 * w.rain);
      u.uTime!.value = time;
      (u.uWind!.value as THREE.Vector2).set(0.18 * w.wind, 0.1 * w.wind);
      const lum = 0.22 + 0.6 * w.daylight * (1 - 0.6 * w.lights) + 0.1 * w.lights;
      (u.uColor!.value as THREE.Color).setRGB(0.78 * lum, 0.82 * lum, 0.9 * lum);
      // thinner from far away, where many streaks overlap
      const far = Math.max(0, Math.min(1, (cameraDistance - 150) / 450));
      u.uAlpha!.value = (0.2 + 0.25 * w.rain) * (1 - 0.45 * far) * (0.55 + 0.45 * Math.min(1, w.daylight * 3 + 0.3 * w.lights));
      this.rain.geometry.setDrawRange(0, this.drops * 2);
    }

    // --- glints on wet roads (fallback on Low quality; subtle grazing accent on planar tiers)
    const strength = w.wetness * Math.max(w.lights, 0.08) * this.glintScale;
    this.glints.visible = this.reflections && strength > 0.015;
    if (!this.glints.visible) return;
    const u = this.glintMat.uniforms;
    (u.uCam!.value as THREE.Vector3).copy(camera.position);
    u.uLen!.value = 4 + 7 * w.wetness;
    u.uStrength!.value = strength * 1.15;
    u.uTime!.value = time;
    u.uFogDensity!.value = w.fogDensity ?? 0;
    u.uRain!.value = w.rain;
    const arr = this.glintAttr.array as Float32Array;
    let k = 0;
    if (w.lights > 0.02) {
      for (const [x, z] of this.lamps) {
        arr[k * 4] = x;
        arr[k * 4 + 1] = z;
        arr[k * 4 + 2] = w.lights;
        arr[k * 4 + 3] = 0;
        k++;
      }
    }
    const a = Math.max(0, Math.min(1, alpha));
    const simT = w.simTimeSec ?? time;
    const vs = this.traffic.vehicles;
    for (let i = 0; i < vs.length; i++) {
      const v = vs[i]!;
      const driving = v.state === 'driving';
      if (!driving && !v.siren) continue;
      const ps = vehiclePose(this.traffic, v, a, this.tmpPose);
      const spec = this.lightSpecs[i]!;
      if (driving && w.lights > 0.02) {
        let o = k * 4;
        arr[o] = ps.x + ps.hx * (spec.headX + 0.25);
        arr[o + 1] = ps.z + ps.hz * (spec.headX + 0.25);
        arr[o + 2] = w.lights;
        arr[o + 3] = 1;
        k++;
        o = k * 4;
        arr[o] = ps.x + ps.hx * (spec.tailX - 0.15);
        arr[o + 1] = ps.z + ps.hz * (spec.tailX - 0.15);
        arr[o + 2] = v.braking ? 1.3 : 0.55 * w.lights;
        arr[o + 3] = 2;
        k++;
      }
      if (v.siren && spec.emergency) {
        sampleEmergencyPattern(spec.emergency.pattern, simT, v.id, this.tmpEmerg);
        const dominant = this.tmpEmerg.red >= this.tmpEmerg.blue;
        const level = dominant ? this.tmpEmerg.red : this.tmpEmerg.blue;
        if (level > 0.12) {
          const o = k * 4;
          arr[o] = ps.x + ps.hx * spec.emergency.lightX;
          arr[o + 1] = ps.z + ps.hz * spec.emergency.lightX;
          arr[o + 2] = level * 1.25;
          arr[o + 3] = dominant ? 3 : 4;
          k++;
        }
      }
    }
    this.glints.count = k;
    this.glintAttr.needsUpdate = true;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    disposeInstances(this.group);
    this.group.removeFromParent();
  }
}
