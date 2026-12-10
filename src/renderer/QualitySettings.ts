import type { QualityName } from '../core/Config';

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
    msaaSamples: 0,
    postProcessing: false,
    bloom: false,
    tiltShift: false,
    ambientOcclusion: false,
    rainDrops: 2500, wetReflections: false, ripples: false,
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
    msaaSamples: 2,
    postProcessing: true,
    bloom: true,
    tiltShift: true,
    ambientOcclusion: false,
    rainDrops: 7000, wetReflections: true, ripples: false,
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
