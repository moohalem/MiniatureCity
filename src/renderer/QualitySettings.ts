import type { QualityName } from '../core/Config';
import type { WeatherLightingTier } from '../environment/DayNight';
import type { DynamicLightBudget } from './DynamicLightPool';
import type { WetReflectionBudget } from './WetSurface';
import type { CameraOpticsBudget } from './CameraOptics';
import { REFLECTION_WHEEL_SEGMENTS } from './vehicles/WheelGeometry';

export type AtmosphereQuality = 'reduced' | 'standard' | 'enhanced';

export interface QualityPreset {
  name: QualityName;
  label: string;
  /** Upper bound on device pixel ratio. */
  maxPixelRatio: number;
  /** Lowest render scale adaptive resolution may fall to. */
  minRenderScale: number;
  shadows: boolean;
  shadowMapSize: number;
  softShadows: boolean;
  treeShadows: boolean;
  /** Snap orthographic shadow frustum to shadow-map texels to prevent edge shimmer. */
  shadowTexelSnap: boolean;
  /** Weather lighting fidelity: 'basic' on Low, 'full' on Medium and up. */
  weatherLighting: WeatherLightingTier;
  /** Sky cloud detail, horizon scattering, and fog-sky blending tier. */
  atmosphereQuality: AtmosphereQuality;
  /** Game-hour delta before re-capturing the PMREM sky environment map. */
  envRefreshHours: number;
  /** Phase 7B bounded dynamic-light and emissive budgets. */
  dynamicLights: DynamicLightBudget;
  /** Phase 7C bounded wet-surface, puddle, ripple, and planar-reflection budgets. */
  wetReflection: WetReflectionBudget;
  /** Phase 7D bounded camera-optics (DoF, tilt-shift, subtle lens effects) budgets. */
  cameraOptics: CameraOpticsBudget;
  msaaSamples: number;
  postProcessing: boolean;
  bloom: boolean;
  tiltShift: boolean;
  ambientOcclusion: boolean;
  /** Rain streaks at full intensity. */
  rainDrops: number;
  /** Light reflections streaking across wet roads. */
  wetReflections: boolean;
  /** Rain ripples in puddles (per-pixel). */
  ripples: boolean;
}

export const QUALITY_PRESETS: Record<QualityName, QualityPreset> = {
  low: {
    name: 'low',
    label: 'Low',
    maxPixelRatio: 1,
    minRenderScale: 0.6,
    shadows: true,
    shadowMapSize: 1024,
    softShadows: false,
    treeShadows: false,
    shadowTexelSnap: true,
    weatherLighting: 'basic',
    atmosphereQuality: 'reduced',
    envRefreshHours: 0.5,
    dynamicLights: {
      maxHeadlights: 0,
      maxPointLights: 1,
      maxEmergency: 1,
      headlightRangeScale: 0.72,
      streetPoolScale: 0.75,
      emergencySpillScale: 0.65,
      windowQuality: 0,
      emitterTier: 0,
    },
    wetReflection: {
      planarEnabled: false,
      planarScale: 0,
      maxWidth: 0,
      maxHeight: 0,
      filterTaps: 1,
      includeTrees: false,
      includeDetails: false,
      wheelSegments: REFLECTION_WHEEL_SEGMENTS.low,
      puddleQuality: 0,
      rippleQuality: 0,
      glintFallbackScale: 1.0,
    },
    cameraOptics: {
      dofSupported: false,
      tiltShiftSupported: true,
      blurScale: 0.35,
      maxBlurWidth: 640,
      maxBlurHeight: 400,
      blurHalfTaps: 4,
      maxBlurRadiusPx: 6,
      allowChromaticAberration: false,
      maxChromaticAberration: 0,
    },
    msaaSamples: 0,
    postProcessing: false,
    bloom: false,
    tiltShift: false,
    ambientOcclusion: false,
    rainDrops: 2500, wetReflections: true, ripples: true,
  },
  medium: {
    name: 'medium',
    label: 'Medium',
    maxPixelRatio: 1.5,
    minRenderScale: 0.7,
    shadows: true,
    shadowMapSize: 2048,
    softShadows: true,
    treeShadows: false,
    shadowTexelSnap: true,
    weatherLighting: 'full',
    atmosphereQuality: 'standard',
    envRefreshHours: 0.25,
    dynamicLights: {
      maxHeadlights: 1,
      maxPointLights: 3,
      maxEmergency: 2,
      headlightRangeScale: 0.92,
      streetPoolScale: 0.95,
      emergencySpillScale: 0.9,
      windowQuality: 1,
      emitterTier: 1,
    },
    wetReflection: {
      planarEnabled: true,
      planarScale: 0.25,
      maxWidth: 480,
      maxHeight: 300,
      filterTaps: 3,
      includeTrees: false,
      includeDetails: false,
      wheelSegments: REFLECTION_WHEEL_SEGMENTS.medium,
      puddleQuality: 1,
      rippleQuality: 1,
      glintFallbackScale: 0.08,
    },
    cameraOptics: {
      dofSupported: true,
      tiltShiftSupported: true,
      blurScale: 0.5,
      maxBlurWidth: 960,
      maxBlurHeight: 600,
      blurHalfTaps: 6,
      maxBlurRadiusPx: 9,
      allowChromaticAberration: false,
      maxChromaticAberration: 0,
    },
    msaaSamples: 2,
    postProcessing: true,
    bloom: true,
    tiltShift: true,
    ambientOcclusion: false,
    rainDrops: 7000, wetReflections: true, ripples: true,
  },
  high: {
    name: 'high',
    label: 'High',
    maxPixelRatio: 2,
    minRenderScale: 0.75,
    shadows: true,
    shadowMapSize: 4096,
    softShadows: true,
    treeShadows: true,
    shadowTexelSnap: true,
    weatherLighting: 'full',
    atmosphereQuality: 'enhanced',
    envRefreshHours: 0.18,
    dynamicLights: {
      maxHeadlights: 2,
      maxPointLights: 4,
      maxEmergency: 2,
      headlightRangeScale: 1.0,
      streetPoolScale: 1.0,
      emergencySpillScale: 1.0,
      windowQuality: 2,
      emitterTier: 2,
    },
    wetReflection: {
      planarEnabled: true,
      planarScale: 0.4,
      maxWidth: 768,
      maxHeight: 480,
      filterTaps: 5,
      includeTrees: true,
      includeDetails: false,
      wheelSegments: REFLECTION_WHEEL_SEGMENTS.high,
      puddleQuality: 2,
      rippleQuality: 2,
      glintFallbackScale: 0,
    },
    cameraOptics: {
      dofSupported: true,
      tiltShiftSupported: true,
      blurScale: 0.5,
      maxBlurWidth: 1280,
      maxBlurHeight: 800,
      blurHalfTaps: 8,
      maxBlurRadiusPx: 12,
      allowChromaticAberration: true,
      maxChromaticAberration: 0.0024,
    },
    msaaSamples: 4,
    postProcessing: true,
    bloom: true,
    tiltShift: true,
    ambientOcclusion: false,
    rainDrops: 14000, wetReflections: true, ripples: true,
  },
  ultra: {
    name: 'ultra',
    label: 'Ultra',
    maxPixelRatio: 2,
    minRenderScale: 0.85,
    shadows: true,
    shadowMapSize: 4096,
    softShadows: true,
    treeShadows: true,
    shadowTexelSnap: true,
    weatherLighting: 'full',
    atmosphereQuality: 'enhanced',
    envRefreshHours: 0.18,
    dynamicLights: {
      maxHeadlights: 2,
      maxPointLights: 6,
      maxEmergency: 2,
      headlightRangeScale: 1.08,
      streetPoolScale: 1.08,
      emergencySpillScale: 1.1,
      windowQuality: 2,
      emitterTier: 2,
    },
    wetReflection: {
      planarEnabled: true,
      planarScale: 0.5,
      maxWidth: 1024,
      maxHeight: 640,
      filterTaps: 7,
      includeTrees: true,
      includeDetails: true,
      wheelSegments: REFLECTION_WHEEL_SEGMENTS.ultra,
      puddleQuality: 2,
      rippleQuality: 3,
      glintFallbackScale: 0,
    },
    cameraOptics: {
      dofSupported: true,
      tiltShiftSupported: true,
      blurScale: 0.75,
      maxBlurWidth: 1600,
      maxBlurHeight: 1000,
      blurHalfTaps: 10,
      maxBlurRadiusPx: 16,
      allowChromaticAberration: true,
      maxChromaticAberration: 0.0034,
    },
    msaaSamples: 4,
    postProcessing: true,
    bloom: true,
    tiltShift: true,
    ambientOcclusion: true,
    rainDrops: 22000, wetReflections: true, ripples: true,
  },
};

/** User toggles layered on top of a preset. */
export interface GraphicsToggles {
  shadows: boolean;
  bloom: boolean;
  tiltShift: boolean;
  ambientOcclusion: boolean;
}

export function togglesFor(p: QualityPreset): GraphicsToggles {
  return { shadows: p.shadows, bloom: p.bloom, tiltShift: p.tiltShift, ambientOcclusion: p.ambientOcclusion };
}

/**
 * Adaptive resolution controller: nudges the render scale down when frames
 * are consistently slow and back up when there is headroom.
 */
export class AdaptiveResolution {
  scale = 1;
  enabled = true;
  private cooldown = 0;

  constructor(
    public min: number,
    public targetMs = 1000 / 55,
  ) {}

  /** Feed the average frame time; returns true if the scale changed. */
  update(avgFrameMs: number, samples: number): boolean {
    if (!this.enabled) {
      if (this.scale !== 1) {
        this.scale = 1;
        return true;
      }
      return false;
    }
    if (this.cooldown > 0) {
      this.cooldown--;
      return false;
    }
    if (samples < 45) return false;
    let next = this.scale;
    if (avgFrameMs > this.targetMs * 1.15) next = Math.max(this.min, this.scale - 0.1);
    else if (avgFrameMs < this.targetMs * 0.8) next = Math.min(1, this.scale + 0.05);
    if (Math.abs(next - this.scale) < 1e-3) return false;
    this.scale = next;
    this.cooldown = 90;
    return true;
  }
}
