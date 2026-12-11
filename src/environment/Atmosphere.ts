/**
 * Sky dome, fog and image-based lighting. The sky is a gradient shader whose
 * colours come from the day/night + weather state; the same sky is captured
 * into a PMREM environment map (refreshed only when the light changes enough).
 * Zero per-frame heap allocations.
 */
import * as THREE from 'three';
import skyVert from '../assets/shaders/sky.vert.glsl?raw';
import skyFrag from '../assets/shaders/sky.frag.glsl?raw';
import type { WeatheredLighting } from './DayNight';
import type { AtmosphereQuality } from '../renderer/QualitySettings';

export type Backdrop = 'studio' | 'sky';

/** Studio paper colour (sRGB) under full daylight. */
const PAPER: readonly [number, number, number] = [0.84, 0.82, 0.78];

const ATMO_LEVEL: Record<AtmosphereQuality, number> = {
  reduced: 0,
  standard: 1,
  enhanced: 2,
};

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
  private readonly tmpPaper = new THREE.Color();
  private readonly tmpTint = new THREE.Color();
  private readonly savedSkyPos = new THREE.Vector3();
  private savedStudio = 1;
  private savedFloorVisible = true;
  private pmrem: THREE.PMREMGenerator | null = null;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private lastEnvHour = -999;
  private lastEnvNight = -1;
  private lastEnvCloud = -1;
  private lastEnvFog = -1;
  private envRefreshHours = 0.18;
  private quality: AtmosphereQuality = 'enhanced';

  /** Fog density multiplier (0 = clear air), from the UI / weather. */
  haze = 0.35;
  /** Weather inputs, set by the application each frame. */
  cloud = 0;
  visibility = 1;

  constructor() {
    this.skyMat = new THREE.ShaderMaterial({
      uniforms: {
        uZenith: { value: new THREE.Color() },
        uHorizon: { value: new THREE.Color() },
        uGround: { value: new THREE.Color() },
        uSunDir: { value: new THREE.Vector3(0, 1, 0) },
        uSunColor: { value: new THREE.Color() },
        uSunDisc: { value: 1 },
        uHorizonGlow: { value: 0 },
        uNight: { value: 0 },
        uCloud: { value: 0 },
        uCloudTime: { value: 0 },
        uFogColor: { value: new THREE.Color() },
        uFogBlend: { value: 0 },
        uAtmoQuality: { value: ATMO_LEVEL.enhanced },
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

  /** Configure atmospheric quality tier and PMREM refresh cadence without rebuilding geometry. */
  setQuality(quality: AtmosphereQuality, envRefreshHours: number): void {
    const changed = this.quality !== quality;
    this.quality = quality;
    this.envRefreshHours = Math.max(0.05, envRefreshHours);
    this.skyMat.uniforms.uAtmoQuality!.value = ATMO_LEVEL[quality];
    if (changed) this.lastEnvHour = -999;
  }

  get atmosphereQuality(): AtmosphereQuality {
    return this.quality;
  }

  /** Footprint of the diorama's plinth, for the contact shadow on the tabletop. */
  setPlinth(x0: number, z0: number, x1: number, z1: number): void {
    this.plinthRect.set(x0, z0, x1, z1);
  }

  /** Temporarily configure sky dome and tabletop for the y = 0 planar reflection pass. */
  beginReflection(mirrorPos: THREE.Vector3): void {
    this.savedSkyPos.copy(this.sky.position);
    this.savedStudio = this.skyMat.uniforms.uStudio!.value as number;
    this.savedFloorVisible = this.floor.visible;
    this.sky.position.copy(mirrorPos);
    this.skyMat.uniforms.uStudio!.value = 0;
    this.floor.visible = false;
  }

  /** Restore sky dome position, studio sweep, and tabletop after the reflection pass. */
  endReflection(): void {
    this.sky.position.copy(this.savedSkyPos);
    this.skyMat.uniforms.uStudio!.value = this.savedStudio;
    this.floor.visible = this.savedFloorVisible;
  }

  update(state: WeatheredLighting, cameraPos: THREE.Vector3, cameraDistance: number, elapsedSec = 0): void {
    const u = this.skyMat.uniforms;
    (u.uZenith!.value as THREE.Color).setRGB(state.skyZenith[0], state.skyZenith[1], state.skyZenith[2], THREE.SRGBColorSpace);
    (u.uHorizon!.value as THREE.Color).setRGB(state.skyHorizon[0], state.skyHorizon[1], state.skyHorizon[2], THREE.SRGBColorSpace);
    (u.uGround!.value as THREE.Color)
      .setRGB(state.hemiGround[0], state.hemiGround[1], state.hemiGround[2], THREE.SRGBColorSpace)
      .multiplyScalar(0.6);
    (u.uSunDir!.value as THREE.Vector3).set(state.sunDir[0], state.sunDir[1], state.sunDir[2]);
    (u.uSunColor!.value as THREE.Color).setRGB(state.sunGlow[0], state.sunGlow[1], state.sunGlow[2], THREE.SRGBColorSpace);
    u.uSunDisc!.value = state.sunDisc;
    u.uHorizonGlow!.value = state.horizonGlow;
    u.uNight!.value = state.night;
    const fogCol = u.uFogColor!.value as THREE.Color;
    fogCol.setRGB(state.fogColor[0], state.fogColor[1], state.fogColor[2], THREE.SRGBColorSpace);
    u.uFogBlend!.value = state.fogSkyBlend;
    this.sky.position.copy(cameraPos);

    const studio = this.backdrop === 'studio';
    this.floor.visible = studio;
    u.uStudio!.value = studio ? 1 : 0;

    // Studio paper sweep: responds smoothly to day/night luminance, golden-hour tint, and storm darkness.
    const weatherDim = 1 - 0.22 * this.cloud * (1 - state.night);
    const lum = (0.045 + 0.955 * Math.pow(1 - state.night, 1.55)) * weatherDim;
    this.tmpPaper.setRGB(PAPER[0], PAPER[1], PAPER[2], THREE.SRGBColorSpace);
    this.tmpTint.copy(fogCol);
    const tintMix = 0.24 + 0.34 * state.night + 0.22 * state.fogDensity;
    this.tmpPaper.lerp(this.tmpTint, Math.min(0.85, tintMix)).multiplyScalar(0.72 * lum);
    (u.uPaper!.value as THREE.Color).copy(this.tmpPaper);
    (u.uPaperTop!.value as THREE.Color).copy(this.tmpPaper).multiplyScalar(0.72);

    if (studio) this.fog.color.copy(this.tmpPaper);
    else this.fog.color.copy(fogCol);

    const vis = Math.max(0.15, Math.min(1, this.visibility));
    const k = (1 - this.haze * 0.75) * (0.22 + 0.78 * vis);
    this.fog.near = cameraDistance * (0.85 + 0.8 * k) * (0.32 + 0.68 * vis);
    this.fog.far = cameraDistance * (2.1 + 4.1 * k) * (0.42 + 0.58 * vis) + 300 * k;

    u.uCloud!.value = this.cloud;
    u.uCloudTime!.value = elapsedSec;
  }

  /** Re-capture the sky into the environment map when the light has changed enough. */
  updateEnvironment(renderer: THREE.WebGLRenderer, scene: THREE.Scene, state: WeatheredLighting, force = false): void {
    // Keep IBL intensity continuously synced every frame so transitions never step.
    scene.environmentIntensity = state.envIntensity;

    const hourDiff = Math.abs(state.hour - this.lastEnvHour);
    const wrappedHourDiff = Math.min(hourDiff, Math.abs(24 - hourDiff));
    const needsRebuild =
      force ||
      !this.envRT ||
      wrappedHourDiff >= this.envRefreshHours ||
      Math.abs(state.night - this.lastEnvNight) >= 0.04 ||
      Math.abs(this.cloud - this.lastEnvCloud) >= 0.05 ||
      Math.abs(state.fogDensity - this.lastEnvFog) >= 0.06;

    if (!needsRebuild) return;
    this.lastEnvCloud = this.cloud;
    this.lastEnvHour = state.hour;
    this.lastEnvNight = state.night;
    this.lastEnvFog = state.fogDensity;
    if (!this.pmrem) this.pmrem = new THREE.PMREMGenerator(renderer);
    const prev = this.envRT;
    this.envRT = this.pmrem.fromScene(this.envScene, 0, 0.1, 1000);
    scene.environment = this.envRT.texture;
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
