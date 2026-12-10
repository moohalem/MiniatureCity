/**
 * Sky dome, fog and image-based lighting. The sky is a gradient shader whose
 * colours come from the day/night state; the same sky is captured into a
 * PMREM environment map (refreshed only when the light changes noticeably).
 */
import * as THREE from 'three';
import skyVert from '../assets/shaders/sky.vert.glsl?raw';
import skyFrag from '../assets/shaders/sky.frag.glsl?raw';
import type { LightingState } from './DayNight';

export type Backdrop = 'studio' | 'sky';

/** Studio paper colour (sRGB) under full daylight. */
const PAPER: readonly [number, number, number] = [0.84, 0.82, 0.78];

export class Atmosphere {
  readonly sky: THREE.Mesh;
  /** Tabletop the diorama stands on in studio mode; it catches the model's shadow. */
  readonly floor: THREE.Mesh;
  backdrop: Backdrop = 'studio';
  private readonly floorMat: THREE.MeshStandardMaterial;
  private readonly envMat: THREE.ShaderMaterial;
  private readonly plinthRect = new THREE.Vector4(-250, -250, 250, 250);
  readonly fog: THREE.Fog;
  private readonly skyMat: THREE.ShaderMaterial;
  private readonly envScene = new THREE.Scene();
  private readonly envSky: THREE.Mesh;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvHour = -999;
  private lastEnvNight = -1;
  /** Fog density multiplier (0 = clear air), from the UI / weather. */
  haze = 0.35;
  /** Weather inputs, set by the application each frame. */
  cloud = 0;
  visibility = 1;
  private lastEnvCloud = -1;

  constructor() {
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color() },
        uNight: { value: 0 },
        uCloud: { value: 0 },
        uCloudTime: { value: 0 },
        uStudio: { value: 1 },
        uPaper: { value: new THREE.Color() },
        uPaperTop: { value: new THREE.Color() },
      },
      vertexShader: skyVert,
      fragmentShader: skyFrag,
      side: THREE.BackSide,
      depthWrite: false,
      fog: false,
    });
    this.sky = new THREE.Mesh(new THREE.SphereGeometry(4000, 32, 16), this.skyMat);
    this.sky.name = 'sky';
    this.sky.renderOrder = -1;
    this.sky.frustumCulled = false;
    // reflections keep the open sky even in the studio, so glass and water stay lively
    this.envMat = this.skyMat.clone();
    this.envMat.uniforms = { ...this.skyMat.uniforms, uStudio: { value: 0 } };
    this.envSky = new THREE.Mesh(new THREE.SphereGeometry(100, 32, 16), this.envMat);
    this.floorMat = new THREE.MeshStandardMaterial({ color: 0xd4d0c8, roughness: 0.96, metalness: 0, envMapIntensity: 0.3 });
    this.floor = new THREE.Mesh(new THREE.CircleGeometry(3200, 64).rotateX(-Math.PI / 2), this.floorMat);
    this.floor.name = 'tabletop';
    this.floor.receiveShadow = true;
    this.floor.position.y = -6.24;
    // contact shadow: the tabletop darkens softly close to the plinth (cheap ambient occlusion)
    const rect = this.plinthRect;
    this.floorMat.onBeforeCompile = (shader) => {
      shader.uniforms.uPlinth = { value: rect };
      shader.vertexShader = shader.vertexShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFloorXZ;')
        .replace('#include <begin_vertex>', '#include <begin_vertex>\nvFloorXZ = (modelMatrix * vec4(transformed, 1.0)).xz;');
      shader.fragmentShader = shader.fragmentShader
        .replace('#include <common>', '#include <common>\nvarying vec2 vFloorXZ;\nuniform vec4 uPlinth;')
        .replace(
          '#include <aomap_fragment>',
          `#include <aomap_fragment>
           {
             vec2 c = (uPlinth.xy + uPlinth.zw) * 0.5;
             vec2 hs = (uPlinth.zw - uPlinth.xy) * 0.5;
             vec2 q = abs(vFloorXZ - c) - hs;
             float d = length(max(q, 0.0)) + min(max(q.x, q.y), 0.0);
             float occ = 1.0 - 0.55 * exp(-max(d, 0.0) / 5.0) - 0.2 * exp(-max(d, 0.0) / 40.0);
             reflectedLight.indirectDiffuse *= occ;
             reflectedLight.directDiffuse *= mix(1.0, occ, 0.6);
           }`,
        );
    };
    this.envScene.add(this.envSky);
    this.fog = new THREE.Fog(0xaabbcc, 400, 2000);
  }

  /** Footprint of the diorama's plinth, for the contact shadow on the tabletop. */
  setPlinth(x0: number, z0: number, x1: number, z1: number): void {
    this.plinthRect.set(x0, z0, x1, z1);
  }

  update(state: LightingState, cameraPos: THREE.Vector3, cameraDistance: number): void {
    const u = this.skyMat.uniforms;
    (u.uZenith!.value as THREE.Color).setRGB(...state.skyZenith, THREE.SRGBColorSpace);
    (u.uHorizon!.value as THREE.Color).setRGB(...state.skyHorizon, THREE.SRGBColorSpace);
    (u.uGround!.value as THREE.Color).setRGB(...state.hemiGround, THREE.SRGBColorSpace).multiplyScalar(0.6);
    (u.uSunDir!.value as THREE.Vector3).set(...state.sunDir);
    (u.uSunColor!.value as THREE.Color).setRGB(...state.sunGlow, THREE.SRGBColorSpace);
    u.uNight!.value = state.night;
    this.sky.position.copy(cameraPos);
    const studio = this.backdrop === 'studio';
    this.floor.visible = studio;
    u.uStudio!.value = studio ? 1 : 0;
    // paper lit by the scene: bright by day, picking up the sky tint, deep blue-grey at night
    const lum = 0.06 + 0.94 * Math.pow(1 - state.night, 1.5);
    const paper = new THREE.Color().setRGB(...PAPER, THREE.SRGBColorSpace);
    const tint = new THREE.Color().setRGB(...state.skyHorizon, THREE.SRGBColorSpace);
    paper.lerp(tint, 0.22 + 0.3 * state.night).multiplyScalar(0.72 * lum);
    (u.uPaper!.value as THREE.Color).copy(paper);
    (u.uPaperTop!.value as THREE.Color).copy(paper).multiplyScalar(0.72);
    if (studio) this.fog.color.copy(paper);
    else this.fog.color.setRGB(...state.skyHorizon, THREE.SRGBColorSpace);
    const k = (1 - this.haze * 0.75) * (0.25 + 0.75 * this.visibility);
    this.fog.near = cameraDistance * (0.9 + 0.8 * k) * (0.35 + 0.65 * this.visibility);
    this.fog.far = cameraDistance * (2.2 + 4 * k) * (0.45 + 0.55 * this.visibility) + 300 * k;
    // mist is grey-white: pull the fog colour toward its own luminance
    const mist = 1 - this.visibility;
    if (mist > 0.01) {
      const f = this.fog.color;
      const l = f.r * 0.3 + f.g * 0.55 + f.b * 0.15;
      f.setRGB(f.r + (l * 1.05 - f.r) * mist, f.g + (l * 1.05 - f.g) * mist, f.b + (l * 1.08 - f.b) * mist);
    }
    u.uCloud!.value = this.cloud;
    u.uCloudTime!.value = performance.now() / 1000;
  }

  /** Re-capture the sky into the environment map when the light has changed enough. */
  updateEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, state: LightingState, force = false): void {
    if (!force && Math.abs(state.hour - this.lastEnvHour) < 0.25 && Math.abs(state.night - this.lastEnvNight) < 0.05 && Math.abs(this.cloud - this.lastEnvCloud) < 0.05) return;
    this.lastEnvCloud = this.cloud;
    this.lastEnvHour = state.hour;
    this.lastEnvNight = state.night;
    if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(renderer);
    const prev = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000);
    scene.environment = this.envRT.texture;
    scene.environmentIntensity = 0.5 + 0.5 * (1 - state.night);
    prev?.dispose();
  }

  /** Forget GPU resources (after context loss). */
  resetGpu(): void {
    this.envRT?.dispose();
    this.envRT = null;
    this.pmrem?.dispose();
    this.pmrem = null;
    this.lastEnvHour = -999;
  }

  dispose(): void {
    this.resetGpu();
    this.sky.geometry.dispose();
    this.envSky.geometry.dispose();
    this.envMat.dispose();
    this.floor.geometry.dispose();
    this.floorMat.dispose();
    this.skyMat.dispose();
  }
}
