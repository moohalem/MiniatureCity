import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import {
  COLOR_GRADE_PRESETS,
  COLOR_GRADE_PRESET_IDS,
  DEFAULT_OPTICS_STATE,
  OPTICS_LIMITS,
  cloneOpticsState,
  computeBlurTargetSize,
  computeExposure,
  computeTargetFocusDistance,
  createResolvedGrade,
  evaluateDofCoC,
  evaluateTiltShiftCoC,
  isBlurActive,
  parseOpticsUrlParams,
  resolveGradeInto,
  sanitizeOpticsState,
  stepSmoothFocus,
} from '../src/renderer/CameraOptics';
import { OpticsBlurPass } from '../src/renderer/OpticsBlurPass';
import { QUALITY_PRESETS } from '../src/renderer/QualitySettings';
import cocFrag from '../src/assets/shaders/opticsCoc.frag.glsl?raw';
import blurFrag from '../src/assets/shaders/opticsBlur.frag.glsl?raw';
import compFrag from '../src/assets/shaders/opticsComposite.frag.glsl?raw';
import gradeFrag from '../src/assets/shaders/grade.frag.glsl?raw';

describe('Phase 7D · camera optics & cinematic rendering', () => {
  it('computes and smoothly transitions focus distance without jumps or NaN', () => {
    expect(computeTargetFocusDistance(185, true, 50)).toBe(185);
    expect(computeTargetFocusDistance(185, false, 50)).toBe(50);
    expect(computeTargetFocusDistance(2, true, 50)).toBe(OPTICS_LIMITS.focusDistance[0]);
    expect(computeTargetFocusDistance(5000, true, 50)).toBe(OPTICS_LIMITS.focusDistance[1]);

    // Fast camera transition from wide overview (320 m) to close-up street (36 m)
    let cur = 320;
    const samples: number[] = [cur];
    for (let i = 0; i < 40; i++) {
      cur = stepSmoothFocus(cur, 36, 1 / 60);
      samples.push(cur);
    }
    for (let i = 1; i < samples.length; i++) {
      expect(Number.isFinite(samples[i])).toBe(true);
      expect(samples[i]!).toBeLessThanOrEqual(samples[i - 1]!);
      expect(samples[i]!).toBeGreaterThanOrEqual(36);
    }
    expect(samples[samples.length - 1]!).toBeLessThan(65);
    // Converges smoothly over ~1.5 s
    for (let i = 0; i < 90; i++) cur = stepSmoothFocus(cur, 36, 1 / 60);
    expect(cur).toBeCloseTo(36, 1);

    // Recovers cleanly from non-finite initial values
    expect(stepSmoothFocus(Number.NaN, 90, 0.016)).toBe(90);
    expect(stepSmoothFocus(Number.POSITIVE_INFINITY, 90, 0.016)).toBe(90);
  });

  it('evaluates signed near/far Depth-of-Field Circle-of-Confusion continuously', () => {
    // Crisp sharp core within ±focusRange/2
    expect(evaluateDofCoC(100, 100, 30)).toBe(0);
    expect(evaluateDofCoC(86, 100, 30)).toBe(0);
    expect(evaluateDofCoC(114, 100, 30)).toBe(0);

    // Near-field is negative and grows monotonically closer to camera
    const n1 = evaluateDofCoC(75, 100, 30);
    const n2 = evaluateDofCoC(55, 100, 30);
    const n3 = evaluateDofCoC(20, 100, 30);
    expect(n1).toBeLessThan(0);
    expect(n2).toBeLessThan(n1);
    expect(n3).toBeLessThanOrEqual(n2);
    expect(n3).toBeGreaterThanOrEqual(-1);

    // Far-field is positive and grows monotonically into distance
    const f1 = evaluateDofCoC(130, 100, 30);
    const f2 = evaluateDofCoC(180, 100, 30);
    const f3 = evaluateDofCoC(600, 100, 30);
    expect(f1).toBeGreaterThan(0);
    expect(f2).toBeGreaterThan(f1);
    expect(f3).toBeGreaterThanOrEqual(f2);
    expect(f3).toBeLessThanOrEqual(1);
  });

  it('evaluates horizontal and angled tilt-shift focus bands accurately', () => {
    // Horizontal band centred at y = 0.5, width = 0.12, softness = 0.30
    expect(evaluateTiltShiftCoC(0.5, 0.5, 0.5, 0.12, 0.3, 0, 1.6)).toBe(0);
    expect(evaluateTiltShiftCoC(0.1, 0.58, 0.5, 0.12, 0.3, 0, 1.6)).toBe(0);
    const mid = evaluateTiltShiftCoC(0.5, 0.72, 0.5, 0.12, 0.3, 0, 1.6);
    const edge = evaluateTiltShiftCoC(0.5, 0.96, 0.5, 0.12, 0.3, 0, 1.6);
    expect(mid).toBeGreaterThan(0);
    expect(mid).toBeLessThan(1);
    expect(edge).toBe(1);

    // Moving band position shifts sharp region to the new vertical band
    expect(evaluateTiltShiftCoC(0.5, 0.25, 0.25, 0.1, 0.2, 0, 1.6)).toBe(0);
    expect(evaluateTiltShiftCoC(0.5, 0.75, 0.25, 0.1, 0.2, 0, 1.6)).toBe(1);

    // Angled band (25 deg) stays sharp at centre (0.5, 0.5) and tilts diagonally across X
    expect(evaluateTiltShiftCoC(0.5, 0.5, 0.5, 0.1, 0.25, 25, 1.6)).toBe(0);
    const topLeft = evaluateTiltShiftCoC(0.15, 0.65, 0.5, 0.1, 0.25, 25, 1.6);
    const topRight = evaluateTiltShiftCoC(0.85, 0.65, 0.5, 0.1, 0.25, 25, 1.6);
    expect(topLeft).toBeGreaterThan(topRight);
  });

  it('enforces quality preset optics budgets and Low disabled-DoF fallback', () => {
    const low = QUALITY_PRESETS.low.cameraOptics;
    const med = QUALITY_PRESETS.medium.cameraOptics;
    const high = QUALITY_PRESETS.high.cameraOptics;
    const ultra = QUALITY_PRESETS.ultra.cameraOptics;

    expect(low.dofSupported).toBe(false);
    expect(low.allowChromaticAberration).toBe(false);
    expect(med.dofSupported).toBe(true);
    expect(med.allowChromaticAberration).toBe(false);
    expect(high.dofSupported).toBe(true);
    expect(high.allowChromaticAberration).toBe(true);
    expect(ultra.dofSupported).toBe(true);
    expect(ultra.allowChromaticAberration).toBe(true);

    // Monotonic quality scaling
    expect(low.blurHalfTaps).toBeLessThan(med.blurHalfTaps);
    expect(med.blurHalfTaps).toBeLessThan(high.blurHalfTaps);
    expect(high.blurHalfTaps).toBeLessThan(ultra.blurHalfTaps);
    expect(high.maxChromaticAberration).toBeLessThanOrEqual(0.004);
    expect(ultra.maxChromaticAberration).toBeLessThanOrEqual(0.004);

    // Low fallback ignores dofEnabled cleanly
    const state = cloneOpticsState();
    state.dofEnabled = true;
    state.tiltShiftEnabled = false;
    expect(isBlurActive(state, low)).toEqual({ active: false, dofActive: false, tiltActive: false });
    expect(isBlurActive(state, high)).toEqual({ active: true, dofActive: true, tiltActive: false });

    // Disabled effects completely deactivate blur
    state.dofEnabled = false;
    state.tiltShiftEnabled = false;
    expect(isBlurActive(state, ultra)).toEqual({ active: false, dofActive: false, tiltActive: false });
  });

  it('keeps exposure strictly bounded and temporally smooth across day/night/rain', () => {
    // Hard clamps prevent blown-out or pitch-black exposure under extreme EV or base inputs
    const hi = computeExposure(2.2, 5, 1, 0, 0, false, 1, 0.016);
    const lo = computeExposure(0.25, -5, -1, 1, 1, false, 1, 0.016);
    expect(hi.exposure).toBeLessThanOrEqual(OPTICS_LIMITS.exposureClamp[1]);
    expect(lo.exposure).toBeGreaterThanOrEqual(OPTICS_LIMITS.exposureClamp[0]);

    // Auto-exposure adapts smoothly without abrupt jumps when switching day → rainy night
    let autoMul = 1.0;
    const exps: number[] = [];
    for (let i = 0; i < 30; i++) {
      const r = computeExposure(1.0, 0, 0, 1, 1, true, autoMul, 1 / 30);
      autoMul = r.autoMul;
      exps.push(r.exposure);
    }
    for (let i = 1; i < exps.length; i++) {
      expect(Math.abs(exps[i]! - exps[i - 1]!)).toBeLessThan(0.02);
      expect(exps[i]!).toBeGreaterThanOrEqual(exps[i - 1]!);
    }
    expect(autoMul).toBeLessThanOrEqual(1.18);
  });

  it('provides all 6 restrained color-grading presets with neutral baseline equivalence', () => {
    expect(COLOR_GRADE_PRESET_IDS).toEqual([
      'neutral',
      'warm-daylight',
      'overcast',
      'golden-hour',
      'cinematic-night',
      'rainy-night',
    ]);

    const out = createResolvedGrade();
    const state = cloneOpticsState();
    state.gradePreset = 'neutral';
    state.vignetteEnabled = false;
    state.chromaticAberration = false;
    resolveGradeInto(state, QUALITY_PRESETS.high.cameraOptics, 0.15, 0, out);

    // Neutral matches Phase 7C daytime defaults (saturation 1.1, contrast 1.04, warmth passthrough, vignette 0 when off)
    expect(out.saturation).toBeCloseTo(1.1, 4);
    expect(out.contrast).toBeCloseTo(1.04, 4);
    expect(out.temperature).toBeCloseTo(0.15, 4);
    expect(out.tint).toBe(0);
    expect(out.vignette).toBe(0);
    expect(out.chromaticAberration).toBe(0);
    expect(out.shadowLift).toBe(0);

    // Every preset resolves to finite, restrained values without allocating a new output object
    for (const id of COLOR_GRADE_PRESET_IDS) {
      state.gradePreset = id;
      state.vignetteEnabled = true;
      state.chromaticAberration = true;
      const ret = resolveGradeInto(state, QUALITY_PRESETS.ultra.cameraOptics, 0, 0.5, out);
      expect(ret).toBe(out);
      expect(out.saturation).toBeGreaterThan(0.5);
      expect(out.saturation).toBeLessThan(1.5);
      expect(out.contrast).toBeGreaterThan(0.8);
      expect(out.contrast).toBeLessThan(1.3);
      expect(out.highlightRolloff).toBeGreaterThan(0);
      expect(out.highlightRolloff).toBeLessThanOrEqual(0.5);
      expect(out.chromaticAberration).toBeGreaterThan(0);
      expect(out.chromaticAberration).toBeLessThanOrEqual(0.004);
      expect(COLOR_GRADE_PRESETS[id]).toBeDefined();
    }

    // CA is disabled on Low and Medium even when toggled on
    state.chromaticAberration = true;
    resolveGradeInto(state, QUALITY_PRESETS.medium.cameraOptics, 0, 0, out);
    expect(out.chromaticAberration).toBe(0);
  });

  it('computes bounded even reduced-res blur targets and manages OpticsBlurPass lifecycle cleanly', () => {
    // 1600x1000 @ DPR 2 = 3200x2000 physical
    const highSize = computeBlurTargetSize(3200, 2000, QUALITY_PRESETS.high.cameraOptics);
    expect(highSize.width % 2).toBe(0);
    expect(highSize.height % 2).toBe(0);
    expect(highSize.width).toBeLessThanOrEqual(QUALITY_PRESETS.high.cameraOptics.maxBlurWidth);
    expect(highSize.height).toBeLessThanOrEqual(QUALITY_PRESETS.high.cameraOptics.maxBlurHeight);
    expect(highSize.width).toBe(1280);
    expect(highSize.height).toBe(800);

    const medSize = computeBlurTargetSize(1600, 1000, QUALITY_PRESETS.medium.cameraOptics);
    expect(medSize).toEqual({ width: 800, height: 500 });

    const tiny = computeBlurTargetSize(1, 1, QUALITY_PRESETS.low.cameraOptics);
    expect(tiny.width).toBeGreaterThanOrEqual(2);
    expect(tiny.height).toBeGreaterThanOrEqual(2);

    // OpticsBlurPass resize, disabled fallback, updateParams, releaseTargets, and dispose
    const pass = new OpticsBlurPass();
    const cam = new THREE.PerspectiveCamera(30, 1.6, 1, 6000);
    const state = cloneOpticsState();
    state.dofEnabled = false;
    state.tiltShiftEnabled = false;
    pass.setBudget(QUALITY_PRESETS.high.cameraOptics);
    pass.setSize(1600, 1000);
    pass.updateParams(state, 120, cam, false, false);
    expect(pass.enabled).toBe(false);
    expect(pass.stats.blurTargets).toBe(0);

    state.tiltShiftEnabled = true;
    pass.updateParams(state, 120, cam, false, true);
    expect(pass.enabled).toBe(true);
    expect(pass.stats.tiltActive).toBe(true);
    expect(pass.stats.dofActive).toBe(false);

    pass.setSize(1920, 1080);
    pass.releaseTargets();
    expect(pass.stats.blurTargets).toBe(0);
    expect(() => pass.dispose()).not.toThrow();
  });

  it('prevents NaN and Infinity across all optics sanitizers, math helpers, and shaders', () => {
    const poisoned = cloneOpticsState();
    poisoned.focusDistance = Number.NaN;
    poisoned.focusRange = Number.POSITIVE_INFINITY;
    poisoned.dofBlur = -5;
    poisoned.tiltPosition = Number.NEGATIVE_INFINITY;
    poisoned.tiltWidth = Number.NaN;
    poisoned.tiltSoftness = -1;
    poisoned.tiltAngle = 999;
    poisoned.tiltBlur = Number.NaN;
    poisoned.exposureEV = Number.POSITIVE_INFINITY;
    poisoned.contrast = Number.NaN;
    poisoned.saturation = -10;
    poisoned.temperature = Number.NaN;
    poisoned.tint = Number.POSITIVE_INFINITY;
    poisoned.vignetteStrength = Number.NaN;
    (poisoned as unknown as { gradePreset: string }).gradePreset = 'invalid-preset';

    sanitizeOpticsState(poisoned);
    for (const [k, v] of Object.entries(poisoned)) {
      if (typeof v === 'number') expect(Number.isFinite(v), `field ${k}`).toBe(true);
    }
    expect(poisoned.gradePreset).toBe(DEFAULT_OPTICS_STATE.gradePreset);
    expect(Number.isFinite(evaluateDofCoC(Number.NaN, Number.NaN, 0))).toBe(true);
    expect(Number.isFinite(evaluateTiltShiftCoC(Number.NaN, Number.POSITIVE_INFINITY, 0.5, 0, 0, Number.NaN, 0))).toBe(true);
    expect(Number.isFinite(computeExposure(Number.NaN, Number.NaN, Number.NaN, Number.NaN, Number.NaN, true, Number.NaN, Number.NaN).exposure)).toBe(true);

    // Shaders clamp denominators and non-negative HDR values before pow/div
    expect(cocFrag).toContain('max(uCameraFar + uCameraNear');
    expect(cocFrag).toContain('clamp(coc, -1.0, 1.0)');
    expect(blurFrag).toContain('max(wSum, 1e-4)');
    expect(compFrag).toContain('max(outRgb, vec3(0.0))');
    expect(gradeFrag).toContain('max(c, vec3(0.0))');
    expect(gradeFrag).toContain('max(lum, 1e-4)');
  });

  it('parses optional optics URL query parameters cleanly', () => {
    const params = new URLSearchParams('dof=1&focus=95&focusRange=24&dofBlur=0.7&tilt=0&tiltPos=0.35&tiltAngle=18&ev=-0.4&grade=cinematic-night&vignette=0&ca=1');
    const patch = parseOpticsUrlParams(params);
    expect(patch).toEqual({
      dofEnabled: true,
      autoFocus: false,
      focusDistance: 95,
      focusRange: 24,
      dofBlur: 0.7,
      tiltShiftEnabled: false,
      tiltPosition: 0.35,
      tiltAngle: 18,
      exposureEV: -0.4,
      gradePreset: 'cinematic-night',
      vignetteEnabled: false,
      chromaticAberration: true,
    });
  });
});
