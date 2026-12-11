import * as THREE from 'three';
import type { LightingState, WeatherLight, WeatherLightingTier, WeatheredLighting } from '../environment/DayNight';
import { createLightingState, createWeatheredLighting, evaluateLightingInto } from '../environment/DayNight';
import type { Rect } from '../world/City';
import type { QualityPreset } from './QualitySettings';
import type { DynamicLightStats, DynamicLightUpdate } from './DynamicLightPool';
import { DynamicLightPool } from './DynamicLightPool';
import { fitShadowCamera, installSoftShadows } from './Shadows';
import { SHADOW_ONLY_LAYER } from './layers';

installSoftShadows();

export interface ShadowConfig {
  enabled: boolean;
  mapSize: number;
  soft: boolean;
  texelSnap: boolean;
  metresPerTexel: number;
  bias: number;
  normalBias: number;
  radius: number;
}

/**
 * Coherent lighting controller: evaluates the pure day/night + weather model
 * into pre-allocated buffers (zero per-frame allocations) and drives the
 * scene's directional key light (sun by day, moon by night), hemisphere ambient
 * fill, and texel-snapped directional shadow camera.
 */
export class Lighting {
  readonly key: THREE.DirectionalLight;
  readonly hemi: THREE.HemisphereLight;
  readonly dynamicLights = new DynamicLightPool();
  readonly group = new THREE.Group();

  private readonly bounds: Rect = { x0: -200, z0: -200, x1: 200, z1: 200 };
  private readonly paddedBounds: Rect = { x0: -200, z0: -200, x1: 200, z1: 200 };
  private readonly rawState: LightingState = createLightingState();
  private readonly weatheredState: WeatheredLighting = createWeatheredLighting();

  private maxHeight = 120;
  private shadowsEnabled = true;
  private soft = true;
  private texelSnap = true;
  private weatherTier: WeatherLightingTier = 'full';
  private lastMetresPerTexel = 0.2;

  /** Base penumbra width on the ground, in metres (modulated by sun angle and weather). */
  softness = 0.8;
  /** Extra ground margin the shadow map must cover (the tabletop around the diorama). */
  margin = 0;

  constructor() {
    this.key = new THREE.DirectionalLight(0xffffff, 3);
    this.key.castShadow = true;
    this.key.shadow.bias = -0.0003;
    this.key.shadow.normalBias = 0.3;
    // shadow-only casters (low-detail vehicle bodies) live on their own layer
    this.key.shadow.camera.layers.enable(SHADOW_ONLY_LAYER);
    this.hemi = new THREE.HemisphereLight(0xbcd0ff, 0x6b5a48, 1);
    this.group.add(this.key, this.key.target, this.hemi, this.dynamicLights.group);
    this.group.name = 'lighting';
  }

  /** Most recently evaluated lighting state (read-only view of pre-allocated buffer). */
  get state(): Readonly<WeatheredLighting> {
    return this.weatheredState;
  }

  /** Current shadow configuration and live texel/bias metrics. */
  get shadowConfig(): ShadowConfig {
    return {
      enabled: this.shadowsEnabled,
      mapSize: this.key.shadow.mapSize.x,
      soft: this.soft,
      texelSnap: this.texelSnap,
      metresPerTexel: this.lastMetresPerTexel,
      bias: this.key.shadow.bias,
      normalBias: this.key.shadow.normalBias,
      radius: this.key.shadow.radius,
    };
  }

  /** Current dynamic light pool budgets and active counts. */
  get dynamicStats(): Readonly<DynamicLightStats> {
    return this.dynamicLights.stats;
  }

  /** Helper returning current dynamic light stats (benchmarks/inspection). */
  dynamicLightStats(): Readonly<DynamicLightStats> {
    return this.dynamicLights.stats;
  }

  /** Cache city street-lamp head positions for the dynamic light pool. */
  setStreetLamps(lamps: readonly { x: number; y: number; z: number; rot: number }[], curbHeight: number): void {
    this.dynamicLights.setStreetLamps(lamps, curbHeight);
  }

  /** Update bounded pooled dynamic lights (headlights, street lamps, emergency beacons). */
  updateDynamicLights(params: DynamicLightUpdate): void {
    this.dynamicLights.update(params);
  }

  setCityBounds(bounds: Rect, maxHeight: number): void {
    this.bounds.x0 = bounds.x0;
    this.bounds.z0 = bounds.z0;
    this.bounds.x1 = bounds.x1;
    this.bounds.z1 = bounds.z1;
    this.maxHeight = maxHeight;
  }

  /** Apply lighting, dynamic-light budgets & shadow settings from a quality preset. */
  setQuality(preset: QualityPreset, shadowsEnabled: boolean): void {
    this.weatherTier = preset.weatherLighting;
    this.texelSnap = preset.shadowTexelSnap;
    this.dynamicLights.setBudget(preset.dynamicLights);
    this.setShadowQuality(shadowsEnabled, preset.shadowMapSize, preset.softShadows);
  }

  setShadowQuality(enabled: boolean, mapSize: number, soft: boolean): void {
    this.shadowsEnabled = enabled;
    this.key.castShadow = enabled;
    if (this.key.shadow.mapSize.x !== mapSize) {
      this.key.shadow.mapSize.set(mapSize, mapSize);
      this.key.shadow.map?.dispose();
      this.key.shadow.map = null;
    }
    this.soft = soft;
  }

  /**
   * Evaluate day/night + weather lighting into the internal buffer (zero
   * allocations) using the active quality preset's weather-lighting tier.
   */
  evaluate(hour: number, weather: WeatherLight): WeatheredLighting {
    return evaluateLightingInto(hour, weather, this.rawState, this.weatheredState, this.weatherTier);
  }

  /** Apply a lighting state to the directional key light, hemisphere fill, and shadow camera. */
  apply(state: LightingState & { shadow?: number; shadowSoftnessScale?: number }): void {
    const shadowStrength = state.shadow ?? 1;
    this.key.castShadow = this.shadowsEnabled;
    this.key.shadow.intensity = shadowStrength;
    this.key.color.setRGB(state.keyColor[0], state.keyColor[1], state.keyColor[2], THREE.SRGBColorSpace);
    this.key.intensity = state.keyIntensity;
    this.hemi.color.setRGB(state.hemiSky[0], state.hemiSky[1], state.hemiSky[2], THREE.SRGBColorSpace);
    this.hemi.groundColor.setRGB(state.hemiGround[0], state.hemiGround[1], state.hemiGround[2], THREE.SRGBColorSpace);
    this.hemi.intensity = state.hemiIntensity;

    const m = this.margin;
    this.paddedBounds.x0 = this.bounds.x0 - m;
    this.paddedBounds.z0 = this.bounds.z0 - m;
    this.paddedBounds.x1 = this.bounds.x1 + m;
    this.paddedBounds.z1 = this.bounds.z1 + m;

    const metresPerTexel = fitShadowCamera(
      this.key,
      state.keyDir,
      this.paddedBounds,
      this.maxHeight,
      m > 0 ? -7 : -1,
      this.texelSnap,
    );
    this.lastMetresPerTexel = metresPerTexel;

    // Adaptive bias & normalBias prevent grazing acne and detached shadows across map sizes.
    const keyY = Math.max(state.keyDir[1], 0.1);
    const grazing = 1 - Math.max(0, Math.min(1, (keyY - 0.1) / 0.35));
    this.key.shadow.bias = -(0.00028 + 0.00022 * grazing);
    this.key.shadow.normalBias = Math.max(0.18, Math.min(0.55, metresPerTexel * (0.85 + 0.25 * grazing)));

    // Keep the penumbra consistent in world metres and soften naturally at low sun / overcast / night.
    const softScale = state.shadowSoftnessScale ?? 1;
    const worldSoftness = this.softness * softScale;
    this.key.shadow.radius = this.soft ? Math.min(14, Math.max(1.5, worldSoftness / metresPerTexel)) : 1;
  }
}
