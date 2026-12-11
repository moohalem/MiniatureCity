/**
 * Pure camera-optics and cinematic color-grading model (no Three.js dependency).
 *
 * Covers:
 * - Depth-of-field focus math, smooth autofocus/manual focus rack transitions,
 *   and signed near/far Circle-of-Confusion evaluation.
 * - Tilt-shift miniature focus-band evaluation (position, width, softness, angle).
 * - Temporally stable, bounded exposure compensation & highlight roll-off.
 * - Restrained color-grading presets layered non-destructively over Phase 7A lighting.
 * - Quality-preset optics budgets and reduced-resolution blur target sizing.
 * - URL parameter parsing consistent with Application config.
 */

export type ColorGradePreset =
  | 'neutral'
  | 'warm-daylight'
  | 'overcast'
  | 'golden-hour'
  | 'cinematic-night'
  | 'rainy-night';

export const COLOR_GRADE_PRESET_IDS: readonly ColorGradePreset[] = [
  'neutral',
  'warm-daylight',
  'overcast',
  'golden-hour',
  'cinematic-night',
  'rainy-night',
] as const;

export const COLOR_GRADE_LABELS: Record<ColorGradePreset, string> = {
  neutral: 'Neutral',
  'warm-daylight': 'Warm daylight',
  overcast: 'Overcast',
  'golden-hour': 'Golden hour',
  'cinematic-night': 'Cinematic night',
  'rainy-night': 'Rainy night',
};

export interface ColorGradeProfile {
  /** Multiplier on base contrast (1.0 = neutral). */
  contrast: number;
  /** Multiplier on base saturation (1.0 = neutral). */
  saturation: number;
  /** Additive warmth shift (-1 cool … +1 warm). */
  temperature: number;
  /** Green/magenta tint shift (-1 green … +1 magenta). */
  tint: number;
  /** Subtle RGB tint added to shadow regions. */
  shadowTint: readonly [number, number, number];
  /** Subtle RGB tint applied to highlight regions. */
  highlightTint: readonly [number, number, number];
  /** Additive EV compensation baked into the preset. */
  exposureEV: number;
  /** Soft HDR highlight roll-off knee strength (0..1). */
  highlightRolloff: number;
  /** Gentle shadow toe preservation lift (0..0.05). */
  shadowLift: number;
  /** Multiplier on existing Phase 7A bloom strength. */
  bloomScale: number;
}

export const COLOR_GRADE_PRESETS: Record<ColorGradePreset, ColorGradeProfile> = {
  neutral: {
    contrast: 1.0,
    saturation: 1.0,
    temperature: 0.0,
    tint: 0.0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    exposureEV: 0.0,
    highlightRolloff: 0.22,
    shadowLift: 0.0,
    bloomScale: 1.0,
  },
  'warm-daylight': {
    contrast: 1.04,
    saturation: 1.08,
    temperature: 0.22,
    tint: 0.02,
    shadowTint: [-0.015, 0.0, 0.025],
    highlightTint: [0.045, 0.02, -0.035],
    exposureEV: 0.05,
    highlightRolloff: 0.26,
    shadowLift: 0.01,
    bloomScale: 1.0,
  },
  overcast: {
    contrast: 0.96,
    saturation: 0.86,
    temperature: -0.18,
    tint: 0.03,
    shadowTint: [-0.015, 0.008, 0.035],
    highlightTint: [-0.018, 0.0, 0.018],
    exposureEV: 0.0,
    highlightRolloff: 0.24,
    shadowLift: 0.014,
    bloomScale: 0.92,
  },
  'golden-hour': {
    contrast: 1.06,
    saturation: 1.12,
    temperature: 0.4,
    tint: 0.04,
    shadowTint: [-0.025, -0.008, 0.045],
    highlightTint: [0.075, 0.028, -0.055],
    exposureEV: 0.04,
    highlightRolloff: 0.3,
    shadowLift: 0.012,
    bloomScale: 1.06,
  },
  'cinematic-night': {
    contrast: 1.07,
    saturation: 1.02,
    temperature: -0.16,
    tint: 0.02,
    shadowTint: [-0.035, 0.01, 0.065],
    highlightTint: [0.055, 0.018, -0.038],
    exposureEV: 0.06,
    highlightRolloff: 0.34,
    shadowLift: 0.022,
    bloomScale: 1.04,
  },
  'rainy-night': {
    contrast: 1.08,
    saturation: 1.06,
    temperature: -0.22,
    tint: 0.04,
    shadowTint: [-0.042, 0.018, 0.075],
    highlightTint: [0.065, 0.012, -0.038],
    exposureEV: 0.08,
    highlightRolloff: 0.38,
    shadowLift: 0.026,
    bloomScale: 1.03,
  },
};

/** Quality-tier resource budgets for Phase 7D camera optics. */
export interface CameraOpticsBudget {
  /** Whether depth-buffer-backed DoF is supported on this preset. */
  dofSupported: boolean;
  /** Whether tilt-shift blur is supported when enabled. */
  tiltShiftSupported: boolean;
  /** Resolution scale for the reusable blur render targets (0.35–0.75). */
  blurScale: number;
  /** Hard width cap for blur render targets in physical pixels. */
  maxBlurWidth: number;
  /** Hard height cap for blur render targets in physical pixels. */
  maxBlurHeight: number;
  /** Separable half-side tap count per pass (e.g. 4 = 9-tap, 6 = 13-tap, 8 = 17-tap). */
  blurHalfTaps: number;
  /** Maximum blur radius in half-res / blur-target pixels. */
  maxBlurRadiusPx: number;
  /** Whether subtle radial chromatic aberration is allowed on this tier. */
  allowChromaticAberration: boolean;
  /** Maximum allowed CA UV offset at screen corners. */
  maxChromaticAberration: number;
}

/** User-facing camera & optics controls state. */
export interface CameraOpticsState {
  // Depth of field
  dofEnabled: boolean;
  autoFocus: boolean;
  /** Manual focus distance in metres (used when autoFocus is false). */
  focusDistance: number;
  /** Sharp focus zone width in metres. */
  focusRange: number;
  /** Depth-of-field blur intensity (0..1). */
  dofBlur: number;

  // Tilt-shift miniature photography
  tiltShiftEnabled: boolean;
  /** Screen-space focus-band vertical position (0.05 bottom .. 0.95 top). */
  tiltPosition: number;
  /** Half-width of the sharp focus band in normalised screen height (0.04..0.45). */
  tiltWidth: number;
  /** Transition softness from sharp band to full blur (0.06..0.55). */
  tiltSoftness: number;
  /** Focus-band angle in degrees (-35..+35, 0 = horizontal). */
  tiltAngle: number;
  /** Tilt-shift blur strength (0..1). */
  tiltBlur: number;

  // Exposure & colour grading
  /** Manual exposure compensation in EV stops (-2..+2). */
  exposureEV: number;
  /** Optional bounded, temporally smooth exposure stabilization. */
  autoExposure: boolean;
  gradePreset: ColorGradePreset;
  /** User contrast multiplier around preset (0.75..1.35, 1 = neutral). */
  contrast: number;
  /** User saturation multiplier around preset (0.2..1.5, 1 = neutral). */
  saturation: number;
  /** User warmth offset (-0.6..+0.6, 0 = neutral). */
  temperature: number;
  /** User green/magenta tint offset (-0.5..+0.5, 0 = neutral). */
  tint: number;

  // Subtle lens effects
  vignetteEnabled: boolean;
  vignetteStrength: number;
  chromaticAberration: boolean;
}

export const OPTICS_LIMITS = {
  focusDistance: [8, 1200] as const,
  focusRange: [4, 400] as const,
  dofBlur: [0, 1] as const,
  tiltPosition: [0.05, 0.95] as const,
  tiltWidth: [0.04, 0.45] as const,
  tiltSoftness: [0.06, 0.55] as const,
  tiltAngle: [-35, 35] as const,
  tiltBlur: [0, 1] as const,
  exposureEV: [-2, 2] as const,
  contrast: [0.75, 1.35] as const,
  saturation: [0.2, 1.5] as const,
  temperature: [-0.6, 0.6] as const,
  tint: [-0.5, 0.5] as const,
  vignetteStrength: [0, 0.55] as const,
  exposureClamp: [0.25, 2.8] as const,
} as const;

export const DEFAULT_OPTICS_STATE: Readonly<CameraOpticsState> = Object.freeze<CameraOpticsState>({
  dofEnabled: false,
  autoFocus: true,
  focusDistance: 120,
  focusRange: 36,
  dofBlur: 0.45,
  tiltShiftEnabled: true,
  tiltPosition: 0.5,
  tiltWidth: 0.14,
  tiltSoftness: 0.32,
  tiltAngle: 0,
  tiltBlur: 0.55,
  exposureEV: 0,
  autoExposure: false,
  gradePreset: 'neutral',
  contrast: 1,
  saturation: 1,
  temperature: 0,
  tint: 0,
  vignetteEnabled: true,
  vignetteStrength: 0.24,
  chromaticAberration: false,
});

export function cloneOpticsState(src: Readonly<CameraOpticsState> = DEFAULT_OPTICS_STATE): CameraOpticsState {
  return { ...src };
}

function clampFinite(v: number, lo: number, hi: number, fallback: number): number {
  if (!Number.isFinite(v)) return fallback;
  return v < lo ? lo : v > hi ? hi : v;
}

function smoothstep(e0: number, e1: number, x: number): number {
  const span = e1 - e0;
  if (span <= 1e-6) return x >= e1 ? 1 : 0;
  const t = Math.max(0, Math.min(1, (x - e0) / span));
  return t * t * (3 - 2 * t);
}

/** Clamp every numeric field in `CameraOpticsState` to finite, safe bounds (in-place). */
export function sanitizeOpticsState(s: CameraOpticsState): CameraOpticsState {
  const d = DEFAULT_OPTICS_STATE;
  s.dofEnabled = Boolean(s.dofEnabled);
  s.autoFocus = Boolean(s.autoFocus);
  s.focusDistance = clampFinite(s.focusDistance, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], d.focusDistance);
  s.focusRange = clampFinite(s.focusRange, OPTICS_LIMITS.focusRange[0], OPTICS_LIMITS.focusRange[1], d.focusRange);
  s.dofBlur = clampFinite(s.dofBlur, OPTICS_LIMITS.dofBlur[0], OPTICS_LIMITS.dofBlur[1], d.dofBlur);

  s.tiltShiftEnabled = Boolean(s.tiltShiftEnabled);
  s.tiltPosition = clampFinite(s.tiltPosition, OPTICS_LIMITS.tiltPosition[0], OPTICS_LIMITS.tiltPosition[1], d.tiltPosition);
  s.tiltWidth = clampFinite(s.tiltWidth, OPTICS_LIMITS.tiltWidth[0], OPTICS_LIMITS.tiltWidth[1], d.tiltWidth);
  s.tiltSoftness = clampFinite(s.tiltSoftness, OPTICS_LIMITS.tiltSoftness[0], OPTICS_LIMITS.tiltSoftness[1], d.tiltSoftness);
  s.tiltAngle = clampFinite(s.tiltAngle, OPTICS_LIMITS.tiltAngle[0], OPTICS_LIMITS.tiltAngle[1], d.tiltAngle);
  s.tiltBlur = clampFinite(s.tiltBlur, OPTICS_LIMITS.tiltBlur[0], OPTICS_LIMITS.tiltBlur[1], d.tiltBlur);

  s.exposureEV = clampFinite(s.exposureEV, OPTICS_LIMITS.exposureEV[0], OPTICS_LIMITS.exposureEV[1], d.exposureEV);
  s.autoExposure = Boolean(s.autoExposure);
  if (!(s.gradePreset in COLOR_GRADE_PRESETS)) s.gradePreset = d.gradePreset;
  s.contrast = clampFinite(s.contrast, OPTICS_LIMITS.contrast[0], OPTICS_LIMITS.contrast[1], d.contrast);
  s.saturation = clampFinite(s.saturation, OPTICS_LIMITS.saturation[0], OPTICS_LIMITS.saturation[1], d.saturation);
  s.temperature = clampFinite(s.temperature, OPTICS_LIMITS.temperature[0], OPTICS_LIMITS.temperature[1], d.temperature);
  s.tint = clampFinite(s.tint, OPTICS_LIMITS.tint[0], OPTICS_LIMITS.tint[1], d.tint);

  s.vignetteEnabled = Boolean(s.vignetteEnabled);
  s.vignetteStrength = clampFinite(s.vignetteStrength, OPTICS_LIMITS.vignetteStrength[0], OPTICS_LIMITS.vignetteStrength[1], d.vignetteStrength);
  s.chromaticAberration = Boolean(s.chromaticAberration);
  return s;
}

/** Target focus distance in metres given camera orbit distance and autofocus state. */
export function computeTargetFocusDistance(cameraDistance: number, autoFocus: boolean, manualDistance: number): number {
  const raw = autoFocus ? cameraDistance : manualDistance;
  return clampFinite(raw, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], DEFAULT_OPTICS_STATE.focusDistance);
}

/** Exponentially smoothed focus distance transition (NaN-safe, frame-rate independent). */
export function stepSmoothFocus(currentFocus: number, targetFocus: number, dt: number, rate = 7.5): number {
  const target = clampFinite(targetFocus, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], DEFAULT_OPTICS_STATE.focusDistance);
  if (!Number.isFinite(currentFocus) || currentFocus <= 0) return target;
  if (!Number.isFinite(dt) || dt <= 0) return clampFinite(currentFocus, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], target);
  const clampedDt = Math.min(dt, 0.25);
  const alpha = 1 - Math.exp(-clampedDt * Math.max(0.5, rate));
  // Blend in log-distance space so near-to-far racks feel optically constant-speed.
  const next = Math.exp(Math.log(currentFocus) + (Math.log(target) - Math.log(currentFocus)) * alpha);
  return clampFinite(next, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], target);
}

/**
 * Signed Depth-of-Field Circle-of-Confusion in [-1, +1]:
 *   < 0 : near-field blur (closer than focal plane)
 *   = 0 : crisp in-focus zone
 *   > 0 : far-field blur (beyond focal plane)
 * Mirrors the GLSL CoC pass formula exactly for testability.
 */
export function evaluateDofCoC(linearDepth: number, focusDistance: number, focusRange: number): number {
  if (!Number.isFinite(linearDepth) || linearDepth <= 0) return 0;
  const focus = clampFinite(focusDistance, OPTICS_LIMITS.focusDistance[0], OPTICS_LIMITS.focusDistance[1], 120);
  const range = clampFinite(focusRange, OPTICS_LIMITS.focusRange[0], OPTICS_LIMITS.focusRange[1], 36);
  const halfRange = range * 0.5;
  const delta = linearDepth - focus;
  const absDelta = Math.abs(delta);
  if (absDelta <= halfRange) return 0;
  const isFar = delta > 0;
  const falloffSpan = isFar ? Math.max(range * 1.4, focus * 0.45) : Math.max(range * 0.9, focus * 0.35);
  const t = smoothstep(0, falloffSpan, absDelta - halfRange);
  return isFar ? t : -t;
}

/**
 * Tilt-shift miniature focus-band CoC in [0, 1] (0 = sharp focus band, 1 = full blur).
 * Mirrors the GLSL CoC pass formula exactly for testability.
 */
export function evaluateTiltShiftCoC(
  uvX: number,
  uvY: number,
  position: number,
  width: number,
  softness: number,
  angleDeg = 0,
  aspect = 1.6,
): number {
  if (!Number.isFinite(uvX) || !Number.isFinite(uvY)) return 0;
  const pos = clampFinite(position, OPTICS_LIMITS.tiltPosition[0], OPTICS_LIMITS.tiltPosition[1], 0.5);
  const band = clampFinite(width, OPTICS_LIMITS.tiltWidth[0], OPTICS_LIMITS.tiltWidth[1], 0.14);
  const soft = clampFinite(softness, OPTICS_LIMITS.tiltSoftness[0], OPTICS_LIMITS.tiltSoftness[1], 0.32);
  const deg = clampFinite(angleDeg, OPTICS_LIMITS.tiltAngle[0], OPTICS_LIMITS.tiltAngle[1], 0);
  const asp = clampFinite(aspect, 0.25, 4, 1.6);
  const rad = (deg * Math.PI) / 180;
  const dx = (uvX - 0.5) * asp;
  const dy = uvY - pos;
  const dist = Math.abs(-Math.sin(rad) * dx + Math.cos(rad) * dy);
  return smoothstep(band, band + soft, dist);
}

/**
 * Bounded, temporally stable exposure computation combining Phase 7A's
 * day/night base exposure, optional gentle auto-exposure stabilizer, preset EV,
 * and manual EV compensation.
 */
export function computeExposure(
  baseExposure: number,
  exposureEV: number,
  presetEV: number,
  night: number,
  rain: number,
  autoExposure: boolean,
  currentAutoMul: number,
  dt: number,
): { exposure: number; autoMul: number } {
  const base = clampFinite(baseExposure, 0.2, 2.5, 1.0);
  const ev = clampFinite(exposureEV, OPTICS_LIMITS.exposureEV[0], OPTICS_LIMITS.exposureEV[1], 0) + clampFinite(presetEV, -1, 1, 0);
  const n = clampFinite(night, 0, 1, 0);
  const r = clampFinite(rain, 0, 1, 0);
  // Bounded auto-exposure target gently recovers gloomy rainy/night scenes and reins in bright midday peaks
  const targetAuto = autoExposure ? 1.0 - 0.04 * (1 - n) * (1 - r) + 0.09 * n + 0.05 * r : 1.0;
  const clampedTarget = clampFinite(targetAuto, 0.86, 1.18, 1.0);
  let nextAuto = clampedTarget;
  if (Number.isFinite(currentAutoMul) && currentAutoMul > 0 && Number.isFinite(dt) && dt > 0) {
    const alpha = 1 - Math.exp(-Math.min(dt, 0.25) * 2.5);
    nextAuto = currentAutoMul + (clampedTarget - currentAutoMul) * alpha;
  }
  nextAuto = clampFinite(nextAuto, 0.86, 1.18, 1.0);
  const raw = base * Math.pow(2, ev) * nextAuto;
  return {
    exposure: clampFinite(raw, OPTICS_LIMITS.exposureClamp[0], OPTICS_LIMITS.exposureClamp[1], 1.0),
    autoMul: nextAuto,
  };
}

/** Resolved shader-ready grade parameters (allocation-free write target). */
export interface ResolvedGradeUniforms {
  saturation: number;
  contrast: number;
  temperature: number;
  tint: number;
  shadowTint: [number, number, number];
  highlightTint: [number, number, number];
  highlightRolloff: number;
  shadowLift: number;
  vignette: number;
  chromaticAberration: number;
  bloomScale: number;
  presetEV: number;
}

export function createResolvedGrade(): ResolvedGradeUniforms {
  return {
    saturation: 1.08,
    contrast: 1.04,
    temperature: 0,
    tint: 0,
    shadowTint: [0, 0, 0],
    highlightTint: [0, 0, 0],
    highlightRolloff: 0.22,
    shadowLift: 0,
    vignette: 0.24,
    chromaticAberration: 0,
    bloomScale: 1,
    presetEV: 0,
  };
}

/**
 * Resolve final grade shader uniforms from preset + user adjustments + Phase 7A lighting + quality budget.
 * Writes in-place into `out` with zero allocations.
 */
export function resolveGradeInto(
  state: Readonly<CameraOpticsState>,
  budget: Readonly<CameraOpticsBudget>,
  phase7AWarmth: number,
  night: number,
  out: ResolvedGradeUniforms,
): ResolvedGradeUniforms {
  const p = COLOR_GRADE_PRESETS[state.gradePreset] ?? COLOR_GRADE_PRESETS.neutral;
  const n = clampFinite(night, 0, 1, 0);
  const baseSat = 1.1 - n * 0.15;
  const baseContrast = 1.04;
  out.saturation = clampFinite(baseSat * p.saturation * state.saturation, 0.1, 2.0, baseSat);
  out.contrast = clampFinite(baseContrast * p.contrast * state.contrast, 0.7, 1.5, baseContrast);
  out.temperature = clampFinite(
    clampFinite(phase7AWarmth, -1.5, 1.5, 0) + p.temperature + state.temperature,
    -1.6,
    1.6,
    0,
  );
  out.tint = clampFinite(p.tint + state.tint, -0.8, 0.8, 0);
  out.shadowTint[0] = p.shadowTint[0];
  out.shadowTint[1] = p.shadowTint[1];
  out.shadowTint[2] = p.shadowTint[2];
  out.highlightTint[0] = p.highlightTint[0];
  out.highlightTint[1] = p.highlightTint[1];
  out.highlightTint[2] = p.highlightTint[2];
  out.highlightRolloff = clampFinite(p.highlightRolloff, 0, 0.65, 0.22);
  out.shadowLift = clampFinite(p.shadowLift, 0, 0.05, 0);
  out.vignette = state.vignetteEnabled ? clampFinite(state.vignetteStrength, 0, 0.55, 0.24) : 0;
  out.chromaticAberration =
    state.chromaticAberration && budget.allowChromaticAberration
      ? clampFinite(budget.maxChromaticAberration, 0, 0.004, 0)
      : 0;
  out.bloomScale = clampFinite(p.bloomScale, 0.5, 1.4, 1);
  out.presetEV = clampFinite(p.exposureEV, -0.5, 0.5, 0);
  return out;
}

/**
 * Compute bounded, even reduced-resolution render target dimensions for the unified
 * DoF / Tilt-Shift blur pass. Respects physical drawing buffer size (DPR-scaled)
 * and quality-tier resolution caps.
 */
export function computeBlurTargetSize(
  drawingWidth: number,
  drawingHeight: number,
  budget: Readonly<CameraOpticsBudget>,
): { width: number; height: number } {
  const dw = Number.isFinite(drawingWidth) ? Math.max(2, Math.floor(drawingWidth)) : 2;
  const dh = Number.isFinite(drawingHeight) ? Math.max(2, Math.floor(drawingHeight)) : 2;
  const scale = clampFinite(budget.blurScale, 0.25, 1.0, 0.5);
  const maxW = Math.max(2, Math.floor(budget.maxBlurWidth));
  const maxH = Math.max(2, Math.floor(budget.maxBlurHeight));
  let w = Math.round(dw * scale);
  let h = Math.round(dh * scale);
  if (w > maxW || h > maxH) {
    const k = Math.min(maxW / Math.max(1, w), maxH / Math.max(1, h));
    w = Math.round(w * k);
    h = Math.round(h * k);
  }
  // Keep even >= 2 for clean half-texel alignment
  w = Math.max(2, w & ~1);
  h = Math.max(2, h & ~1);
  return { width: w, height: h };
}

/** Whether any blur pass (DoF or Tilt-Shift) is actually active under the current state + budget. */
export function isBlurActive(state: Readonly<CameraOpticsState>, budget: Readonly<CameraOpticsBudget>): {
  active: boolean;
  dofActive: boolean;
  tiltActive: boolean;
} {
  const dofActive = state.dofEnabled && budget.dofSupported && state.dofBlur > 0.005;
  const tiltActive = state.tiltShiftEnabled && budget.tiltShiftSupported && state.tiltBlur > 0.005;
  return { active: dofActive || tiltActive, dofActive, tiltActive };
}

/**
 * Parse optional optics URL query parameters into a partial patch, consistent with `src/main.ts`.
 * Supported keys: `dof`, `focus`, `focusRange`, `dofBlur`, `tilt`, `tiltPos`, `tiltWidth`,
 * `tiltAngle`, `tiltBlur`, `ev`, `grade`, `vignette`, `ca`.
 */
export function parseOpticsUrlParams(params: URLSearchParams): Partial<CameraOpticsState> {
  const patch: Partial<CameraOpticsState> = {};
  const bool = (k: string): boolean | undefined => {
    const v = params.get(k);
    if (v === null) return undefined;
    return v === '1' || v === 'true' || v === 'on';
  };
  const num = (k: string): number | undefined => {
    if (!params.has(k)) return undefined;
    const n = Number(params.get(k));
    return Number.isFinite(n) ? n : undefined;
  };
  const dof = bool('dof');
  if (dof !== undefined) patch.dofEnabled = dof;
  const focus = num('focus');
  if (focus !== undefined) {
    patch.autoFocus = false;
    patch.focusDistance = focus;
  }
  const focusRange = num('focusRange');
  if (focusRange !== undefined) patch.focusRange = focusRange;
  const dofBlur = num('dofBlur');
  if (dofBlur !== undefined) patch.dofBlur = dofBlur;
  const tilt = bool('tilt');
  if (tilt !== undefined) patch.tiltShiftEnabled = tilt;
  const tiltPos = num('tiltPos');
  if (tiltPos !== undefined) patch.tiltPosition = tiltPos;
  const tiltWidth = num('tiltWidth');
  if (tiltWidth !== undefined) patch.tiltWidth = tiltWidth;
  const tiltAngle = num('tiltAngle');
  if (tiltAngle !== undefined) patch.tiltAngle = tiltAngle;
  const tiltBlur = num('tiltBlur');
  if (tiltBlur !== undefined) patch.tiltBlur = tiltBlur;
  const ev = num('ev');
  if (ev !== undefined) patch.exposureEV = ev;
  const grade = params.get('grade');
  if (grade && grade in COLOR_GRADE_PRESETS) patch.gradePreset = grade as ColorGradePreset;
  const vignette = bool('vignette');
  if (vignette !== undefined) patch.vignetteEnabled = vignette;
  const ca = bool('ca');
  if (ca !== undefined) patch.chromaticAberration = ca;
  return patch;
}
