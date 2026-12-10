/**
 * Draws pedestrians: three low-poly body models built from boxes, one
 * InstancedMesh each, posed in the vertex shader (leg and arm swing about hip,
 * knee and shoulder pivots, body bob, sitting, talking, umbrella). Only people
 * outdoors are drawn; instances are compacted every frame and interpolated
 * between simulation ticks. Reads simulation state only.
 *
 * Model frame: +x forward, +z to the walker's right, y up, feet at y = 0.
 * Per-vertex attributes:
 *   aSlot  colour slot: 0 top, 1 bottom, 2 skin, 3 hair/hat, 4 shoes, 5 umbrella canopy, 6 umbrella pole
 *   aPart  (part, pivot y, knee y) — part 0 rigid, 1/2 left/right thigh, 3/4 left/right shin,
 *          5/6 left/right arm, 7 umbrella
 */
import * as THREE from 'three';
import type { PedestrianSystem } from '../simulation/pedestrians/PedestrianSystem';
import type { Pedestrian } from '../simulation/pedestrians/Pedestrian';
import { BOTTOMS, HAIRS, PED_MODELS, SKINS, TOPS } from '../simulation/pedestrians/Pedestrian';
import type { Materials } from './Materials';
import { disposeInstances } from './dispose';

const HIP = 0.86;
const KNEE = 0.46;
const SHOULDER = 1.38;

interface Box {
  x: [number, number];
  y: [number, number];
  z: [number, number];
  slot: number;
  part: number;
}

function pivotFor(part: number): number {
  if (part >= 1 && part <= 4) return HIP;
  if (part === 5 || part === 6) return SHOULDER;
  return 0;
}

function build(list: readonly Box[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nrm: number[] = [];
  const slot: number[] = [];
  const part: number[] = [];
  for (const b of list) {
    const [x0, x1] = b.x;
    const [y0, y1] = b.y;
    const [z0, z1] = b.z;
    const faces: [number[][], number[]][] = [
      [[[x1, y0, z0], [x1, y1, z0], [x1, y1, z1], [x1, y0, z1]], [1, 0, 0]],
      [[[x0, y0, z1], [x0, y1, z1], [x0, y1, z0], [x0, y0, z0]], [-1, 0, 0]],
      [[[x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0]], [0, 1, 0]],
      [[[x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]], [0, -1, 0]],
      [[[x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]], [0, 0, 1]],
      [[[x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]], [0, 0, -1]],
    ];
    for (const [q, n] of faces) {
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(...(q[i] as number[]));
        nrm.push(...n);
        slot.push(b.slot);
        part.push(b.part, pivotFor(b.part), KNEE);
      }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nrm, 3));
  g.setAttribute('aSlot', new THREE.Float32BufferAttribute(slot, 1));
  g.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
  g.computeBoundingSphere();
  return g;
}

const B = (x: [number, number], y: [number, number], z: [number, number], slot: number, part = 0): Box => ({ x, y, z, slot, part });

/** Limbs, head and umbrella shared by every model. */
function common(legSlot: number, thighSlot: number, armHalf: number): Box[] {
  const out: Box[] = [];
  for (const [side, thigh, shin, arm] of [[-1, 1, 3, 5], [1, 2, 4, 6]] as const) {
    const z0 = side < 0 ? -0.155 : 0.025;
    const z1 = side < 0 ? -0.025 : 0.155;
    out.push(B([-0.07, 0.07], [KNEE, HIP + 0.02], [z0, z1], thighSlot, thigh));
    out.push(B([-0.06, 0.06], [0.06, KNEE + 0.01], [z0 + 0.01, z1 - 0.01], legSlot, shin));
    out.push(B([-0.07, 0.13], [0, 0.07], [z0, z1], 4, shin));
    const az0 = side < 0 ? -armHalf - 0.1 : armHalf;
    const az1 = side < 0 ? -armHalf : armHalf + 0.1;
    out.push(B([-0.05, 0.05], [0.9, SHOULDER], [az0, az1], 0, arm));
    out.push(B([-0.04, 0.04], [0.8, 0.9], [az0 + 0.01, az1 - 0.01], 2, arm));
  }
  // neck and head
  out.push(B([-0.05, 0.05], [1.38, 1.45], [-0.05, 0.05], 2));
  out.push(B([-0.1, 0.11], [1.45, 1.68], [-0.095, 0.095], 2));
  // umbrella: pole held in the right hand, canopy overhead (hidden unless raining)
  out.push(B([0.285, 0.315], [0.88, 1.98], [0.2, 0.23], 6, 7));
  out.push(B([-0.28, 0.6], [1.9, 1.96], [-0.3, 0.58], 5, 7));
  out.push(B([-0.1, 0.42], [1.96, 2.02], [-0.12, 0.4], 5, 7));
  // parcel held in both hands (couriers; hidden otherwise)
  out.push(B([0.22, 0.56], [0.9, 1.24], [-0.17, 0.17], 7, 8));
  return out;
}

/** 0: shirt and trousers with short hair. */
function modelTrousers(): THREE.BufferGeometry {
  return build([
    ...common(1, 1, 0.19),
    B([-0.1, 0.1], [HIP - 0.04, SHOULDER + 0.01], [-0.19, 0.19], 0),
    B([-0.11, 0.1], [0.84, 0.92], [-0.175, 0.175], 1),
    B([-0.12, 0.09], [1.62, 1.72], [-0.105, 0.105], 3),
    B([-0.12, -0.08], [1.5, 1.66], [-0.105, 0.105], 3),
  ]);
}

/** 1: top and flared skirt or dress, long hair. */
function modelSkirt(): THREE.BufferGeometry {
  return build([
    ...common(2, 2, 0.17),
    B([-0.09, 0.09], [0.95, SHOULDER + 0.01], [-0.17, 0.17], 0),
    B([-0.16, 0.15], [0.52, 0.98], [-0.22, 0.22], 1),
    B([-0.12, 0.09], [1.62, 1.73], [-0.11, 0.11], 3),
    B([-0.14, -0.06], [1.2, 1.68], [-0.12, 0.12], 3),
  ]);
}

/** 2: long coat with a hat. */
function modelCoat(): THREE.BufferGeometry {
  return build([
    ...common(1, 1, 0.21),
    B([-0.12, 0.12], [0.5, SHOULDER + 0.02], [-0.21, 0.21], 0),
    B([-0.13, 0.13], [SHOULDER - 0.06, SHOULDER + 0.04], [-0.22, 0.22], 0),
    B([-0.17, 0.17], [1.66, 1.69], [-0.17, 0.17], 3),
    B([-0.11, 0.11], [1.68, 1.8], [-0.11, 0.11], 3),
  ]);
}

const POSE_GLSL = /* glsl */ `
attribute float aSlot;
attribute vec3 aPart;
attribute vec3 iTop;
attribute vec3 iBottom;
attribute vec3 iSkin;
attribute vec3 iHair;
attribute vec4 iAnim;   // gait phase, stride 0..1, sit 0..1, talk 0..1
attribute float iUmb;   // 0 nothing, 1 umbrella, 2 parcel
uniform float uTime;

vec2 pedRot(vec2 p, vec2 c, float a) {
  vec2 d = p - c;
  float s = sin(a), k = cos(a);
  return c + vec2(d.x * k - d.y * s, d.x * s + d.y * k);
}

// Pose a point (isDir = 0) or a normal (isDir = 1) in model space.
vec3 pedPose(vec3 p, float isDir) {
  float part = aPart.x;
  float ph = iAnim.x, amp = iAnim.y, sit = iAnim.z, talk = iAnim.w;
  float swing = sin(ph) * 0.48 * amp;
  float knee = max(0.0, -cos(ph)) * 0.5 * amp;
  vec2 hip = vec2(0.0, aPart.y);
  vec2 kn = vec2(0.0, aPart.z);
  vec2 q = p.xy;
  if (isDir > 0.5) { hip = vec2(0.0); kn = vec2(0.0); }
  if (part > 0.5 && part < 4.5) {
    float side = (part < 1.5 || (part > 2.5 && part < 3.5)) ? 1.0 : -1.0;
    float th = side * swing * (1.0 - sit) + sit * 1.45;
    if (part > 2.5) q = pedRot(q, kn, -(side > 0.0 ? knee : max(0.0, cos(ph)) * 0.5 * amp) * (1.0 - sit) - sit * 1.45);
    q = pedRot(q, hip, th);
  } else if (part > 4.5 && part < 6.5) {
    float side = part < 5.5 ? 1.0 : -1.0;
    float a = -side * swing * 0.85;
    float umb = step(0.5, iUmb) * (1.0 - step(1.5, iUmb));
    if (part > 5.5) {
      a = mix(a, 0.5 + 0.3 * sin(uTime * 3.7 + float(gl_InstanceID)), talk);
      a = mix(a, 0.57, umb);
    }
    // both arms forward around a parcel
    a = mix(a, 1.05, step(1.5, iUmb));
    a = mix(a, 0.35, sit * (1.0 - talk));
    q = pedRot(q, hip, a);
  }
  vec3 o = vec3(q, p.z);
  if (isDir < 0.5) {
    if (part > 6.5 && part < 7.5) o *= step(0.5, iUmb) * (1.0 - step(1.5, iUmb));
    if (part > 7.5) o *= step(1.5, iUmb);
    o.y += (1.0 - cos(2.0 * ph)) * 0.022 * amp - sit * 0.31;
  }
  return o;
}
`;

const BLOB_VERT = /* glsl */ `varying vec2 vUv;
void main() { vUv = uv; gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0); }`;
const BLOB_FRAG = /* glsl */ `varying vec2 vUv; uniform float uNight;
void main() {
  float d = length(vUv - 0.5) * 2.0;
  float a = 1.0 - smoothstep(0.35, 1.0, d);
  gl_FragColor = vec4(0.0, 0.0, 0.0, a * mix(0.4, 0.25, uNight));
}`;

interface ModelMesh {
  mesh: THREE.InstancedMesh;
  attrs: {
    top: THREE.InstancedBufferAttribute;
    bottom: THREE.InstancedBufferAttribute;
    skin: THREE.InstancedBufferAttribute;
    hair: THREE.InstancedBufferAttribute;
    anim: THREE.InstancedBufferAttribute;
    umb: THREE.InstancedBufferAttribute;
  };
}

const linear = (c: readonly [number, number, number], out: Float32Array, o: number, tmp: THREE.Color) => {
  tmp.setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
  out[o] = tmp.r;
  out[o + 1] = tmp.g;
  out[o + 2] = tmp.b;
};

export class PedestrianView {
  readonly group = new THREE.Group();
  private readonly models: ModelMesh[] = [];
  private readonly blobs: THREE.InstancedMesh;
  private readonly owned: (THREE.BufferGeometry | THREE.Material)[] = [];
  private readonly palette: { top: Float32Array; bottom: Float32Array; skin: Float32Array; hair: Float32Array };
  /** Number of pedestrians drawn last frame. */
  drawn = 0;

  constructor(
    private readonly peds: PedestrianSystem,
    mats: Materials,
  ) {
    this.group.name = 'pedestrians';
    const u = mats.uniforms;
    const tmp = new THREE.Color();
    const pal = (list: readonly (readonly [number, number, number])[]) => {
      const a = new Float32Array(list.length * 3);
      list.forEach((c, i) => linear(c, a, i * 3, tmp));
      return a;
    };
    this.palette = { top: pal(TOPS), bottom: pal(BOTTOMS), skin: pal(SKINS), hair: pal(HAIRS) };

    const material = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
    material.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${POSE_GLSL}\nvarying vec3 vPedColor;`)
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = normalize(pedPose(normal, 1.0));')
        .replace('#include <begin_vertex>', 'vec3 transformed = pedPose(position, 0.0);')
        .replace(
          '#include <color_vertex>',
          `#include <color_vertex>
           vPedColor = aSlot < 0.5 ? iTop : aSlot < 1.5 ? iBottom : aSlot < 2.5 ? iSkin : aSlot < 3.5 ? iHair
             : aSlot < 4.5 ? vec3(0.03, 0.03, 0.035) : aSlot < 5.5 ? mix(iTop, vec3(0.05, 0.06, 0.1), 0.45) : aSlot < 6.5 ? vec3(0.1) : vec3(0.62, 0.45, 0.27);`,
        );
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec3 vPedColor;')
        .replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb *= vPedColor;');
    };
    material.customProgramCacheKey = () => 'pedestrian-v2';
    const depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking });
    depth.onBeforeCompile = (shader) => {
      shader.uniforms.uTime = u.uTime;
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', `#include <common>\n${POSE_GLSL}`)
        .replace('#include <begin_vertex>', 'vec3 transformed = pedPose(position, 0.0);');
    };
    depth.customProgramCacheKey = () => 'pedestrian-depth-v2';
    this.owned.push(material, depth);

    const counts = new Array<number>(PED_MODELS).fill(0);
    for (const p of peds.peds) counts[p.model] = (counts[p.model] ?? 0) + 1;
    const geos = [modelTrousers(), modelSkirt(), modelCoat()];
    geos.forEach((geo, m) => {
      const n = Math.max(1, counts[m] ?? 0);
      const attr = (size: number) => {
        const a = new THREE.InstancedBufferAttribute(new Float32Array(n * size), size);
        a.setUsage(THREE.DynamicDrawUsage);
        return a;
      };
      const attrs = { top: attr(3), bottom: attr(3), skin: attr(3), hair: attr(3), anim: attr(4), umb: attr(1) };
      geo.setAttribute('iTop', attrs.top);
      geo.setAttribute('iBottom', attrs.bottom);
      geo.setAttribute('iSkin', attrs.skin);
      geo.setAttribute('iHair', attrs.hair);
      geo.setAttribute('iAnim', attrs.anim);
      geo.setAttribute('iUmb', attrs.umb);
      const mesh = new THREE.InstancedMesh(geo, material, n);
      mesh.name = `pedestrians ${m}`;
      mesh.customDepthMaterial = depth;
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.count = 0;
      this.owned.push(geo);
      this.group.add(mesh);
      this.models.push({ mesh, attrs });
    });

    const blobGeo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    const blobMat = new THREE.ShaderMaterial({
      uniforms: { uNight: u.uNight },
      vertexShader: BLOB_VERT,
      fragmentShader: BLOB_FRAG,
      transparent: true,
      depthWrite: false,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    this.owned.push(blobGeo, blobMat);
    this.blobs = new THREE.InstancedMesh(blobGeo, blobMat, Math.max(1, peds.peds.length));
    this.blobs.name = 'pedestrian contact shadows';
    this.blobs.frustumCulled = false;
    this.blobs.renderOrder = 1;
    this.blobs.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.blobs.count = 0;
    this.group.add(this.blobs);
    this.update(1);
  }

  setShadowCasting(on: boolean): void {
    for (const m of this.models) m.mesh.castShadow = on;
  }

  /** Write the interpolated poses of everyone outdoors (alpha ∈ [0, 1] between the last two ticks). */
  update(alpha: number): void {
    const a = Math.max(0, Math.min(1, alpha));
    const fill = new Array<number>(this.models.length).fill(0);
    const blobArr = this.blobs.instanceMatrix.array as Float32Array;
    const pal = this.palette;
    let nb = 0;
    for (const p of this.peds.peds) {
      if (p.building >= 0 || p.ride >= 0) continue;
      const mm = this.models[p.model];
      if (!mm) continue;
      const i = fill[p.model] as number;
      fill[p.model] = i + 1;
      this.writeInstance(mm, i, p, a, pal);
      const m = mm.mesh.instanceMatrix.array as Float32Array;
      const r = 0.62 * p.scale;
      blobArr.set([r, 0, 0, 0, 0, 1, 0, 0, 0, 0, r, 0, m[i * 16 + 12] as number, (m[i * 16 + 13] as number) + 0.03, m[i * 16 + 14] as number, 1], nb * 16);
      nb++;
    }
    this.models.forEach((mm, k) => {
      mm.mesh.count = fill[k] as number;
      mm.mesh.instanceMatrix.needsUpdate = true;
      for (const at of Object.values(mm.attrs)) at.needsUpdate = true;
    });
    this.blobs.count = nb;
    this.blobs.instanceMatrix.needsUpdate = true;
    this.drawn = nb;
  }

  private writeInstance(mm: ModelMesh, i: number, p: Pedestrian, a: number, pal: PedestrianView['palette']): void {
    // a teleport (leaving a building) must not smear across the map
    const jump = Math.abs(p.x - p.px) + Math.abs(p.z - p.pz) > 3;
    const t = jump ? 1 : a;
    const x = p.px + (p.x - p.px) * t;
    const z = p.pz + (p.z - p.pz) * t;
    const y = p.py + (p.y - p.py) * t;
    let hx = p.phx + (p.hx - p.phx) * t;
    let hz = p.phz + (p.hz - p.phz) * t;
    const l = Math.hypot(hx, hz) || 1;
    const s = p.scale;
    hx = (hx / l) * s;
    hz = (hz / l) * s;
    const arr = mm.mesh.instanceMatrix.array as Float32Array;
    const o = i * 16;
    arr[o] = hx;
    arr[o + 1] = 0;
    arr[o + 2] = hz;
    arr[o + 3] = 0;
    arr[o + 4] = 0;
    arr[o + 5] = s;
    arr[o + 6] = 0;
    arr[o + 7] = 0;
    arr[o + 8] = -hz;
    arr[o + 9] = 0;
    arr[o + 10] = hx;
    arr[o + 11] = 0;
    arr[o + 12] = x;
    arr[o + 13] = y;
    arr[o + 14] = z;
    arr[o + 15] = 1;
    const at = mm.attrs;
    const c3 = (dst: THREE.InstancedBufferAttribute, src: Float32Array, k: number) => {
      const d = dst.array as Float32Array;
      d[i * 3] = src[k * 3] as number;
      d[i * 3 + 1] = src[k * 3 + 1] as number;
      d[i * 3 + 2] = src[k * 3 + 2] as number;
    };
    c3(at.top, pal.top, p.top);
    c3(at.bottom, pal.bottom, p.bottom);
    c3(at.skin, pal.skin, p.skin);
    c3(at.hair, pal.hair, p.hair);
    const an = at.anim.array as Float32Array;
    let dph = p.phase - p.pphase;
    if (jump || dph < 0) dph = 0;
    an[i * 4] = p.pphase + dph * t;
    an[i * 4 + 1] = p.amp;
    an[i * 4 + 2] = p.sit;
    an[i * 4 + 3] = p.talk;
    (at.umb.array as Float32Array)[i] = p.carry ? 2 : p.umbrella ? 1 : 0;
  }

  dispose(): void {
    for (const o of this.owned) o.dispose();
    disposeInstances(this.group);
    this.group.removeFromParent();
  }
}
