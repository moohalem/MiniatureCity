/**
 * Scalable post-processing & camera-optics chain:
 *   render (MSAA, HDR [+ resolved DepthTexture only when DoF active])
 *     → [GTAO (Ultra)]
 *     → [UnrealBloomPass]
 *     → [OpticsBlurPass (reduced-res unified DoF + Tilt-Shift)]
 *     → grade (highlight roll-off, shadow toe, presets, tint, optional subtle CA, vignette)
 *     → output (ACESFilmic tone map + sRGB)
 * Every effect is optional; with post-processing off the scene renders straight to the canvas.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import fullscreenVert from '../assets/shaders/fullscreen.vert.glsl?raw';
import gradeFrag from '../assets/shaders/grade.frag.glsl?raw';
import { OpticsBlurPass } from './OpticsBlurPass';
import type { CameraOpticsBudget, CameraOpticsState, ResolvedGradeUniforms } from './CameraOptics';
import { createResolvedGrade, isBlurActive } from './CameraOptics';

export interface PostSettings {
  enabled: boolean;
  msaa: number;
  bloom: boolean;
  tiltShift: boolean;
  dof: boolean;
  ao: boolean;
  opticsBudget: CameraOpticsBudget;
}

export interface PostOpticsStats {
  postEnabled: boolean;
  composerTargets: number;
  depthAttached: boolean;
  blurActive: boolean;
  dofActive: boolean;
  tiltActive: boolean;
  blurWidth: number;
  blurHeight: number;
  blurTargets: number;
  lastPostMs: number;
}

const DEFAULT_OPTICS_BUDGET: CameraOpticsBudget = {
  dofSupported: true,
  tiltShiftSupported: true,
  blurScale: 0.5,
  maxBlurWidth: 1280,
  maxBlurHeight: 800,
  blurHalfTaps: 8,
  maxBlurRadiusPx: 12,
  allowChromaticAberration: true,
  maxChromaticAberration: 0.0024,
};

export class PostProcessing {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private aoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private opticsBlur: OpticsBlurPass | null = null;
  private grade: ShaderPass | null = null;
  private settings: PostSettings = {
    enabled: false,
    msaa: 0,
    bloom: false,
    tiltShift: false,
    dof: false,
    ao: false,
    opticsBudget: { ...DEFAULT_OPTICS_BUDGET },
  };
  private width = 1;
  private height = 1;
  private depthAttached = false;
  private readonly sizeScratch = new THREE.Vector2();
  private readonly resolvedGrade: ResolvedGradeUniforms = createResolvedGrade();

  /** Back-compat aliases mirroring tilt-shift amount/focus for legacy callers. */
  tiltAmount = 0.55;
  tiltFocus = 0.5;

  readonly stats: PostOpticsStats = {
    postEnabled: false,
    composerTargets: 0,
    depthAttached: false,
    blurActive: false,
    dofActive: false,
    tiltActive: false,
    blurWidth: 0,
    blurHeight: 0,
    blurTargets: 0,
    lastPostMs: 0,
  };

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {}

  get active(): boolean {
    return this.settings.enabled && this.composer !== null;
  }

  configure(s: PostSettings): void {
    const needDepth = s.enabled && s.dof && s.opticsBudget.dofSupported;
    const rebuild =
      s.enabled !== this.settings.enabled ||
      s.msaa !== this.settings.msaa ||
      s.ao !== this.settings.ao ||
      needDepth !== this.depthAttached ||
      !this.composer;
    this.settings = { ...s, opticsBudget: { ...s.opticsBudget } };
    if (!s.enabled) {
      this.disposeComposer();
      this.syncStats();
      return;
    }
    if (rebuild) this.build(needDepth);
    if (this.bloomPass) this.bloomPass.enabled = s.bloom;
    if (this.opticsBlur) {
      this.opticsBlur.setBudget(s.opticsBudget);
      const anyBlur = (s.tiltShift && s.opticsBudget.tiltShiftSupported) || needDepth;
      if (!anyBlur) {
        this.opticsBlur.enabled = false;
        this.opticsBlur.releaseTargets();
      }
    }
    this.syncStats();
  }

  private build(needDepth: boolean): void {
    this.disposeComposer();
    this.renderer.getDrawingBufferSize(this.sizeScratch);
    const w = Math.max(2, this.sizeScratch.x);
    const h = Math.max(2, this.sizeScratch.y);
    const rtOpts: THREE.RenderTargetOptions = {
      type: THREE.HalfFloatType,
      samples: this.settings.msaa,
      resolveDepthBuffer: needDepth,
      storeMultisampledDepthBuffer: needDepth,
    };
    const rt1 = new THREE.WebGLRenderTarget(w, h, rtOpts);
    if (needDepth) {
      rt1.depthTexture = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      rt1.depthTexture.minFilter = THREE.NearestFilter;
      rt1.depthTexture.magFilter = THREE.NearestFilter;
    }
    const composer = new EffectComposer(this.renderer, rt1);
    // Ensure renderTarget2 has an independent DepthTexture so sampling readBuffer.depthTexture
    // while writing to writeBuffer never triggers a WebGL2 feedback loop.
    if (needDepth) {
      const dt2 = new THREE.DepthTexture(w, h, THREE.UnsignedIntType);
      dt2.minFilter = THREE.NearestFilter;
      dt2.magFilter = THREE.NearestFilter;
      composer.renderTarget2.depthTexture = dt2;
      composer.renderTarget2.resolveDepthBuffer = true;
      composer.renderTarget2.storeMultisampledDepthBuffer = true;
    }
    this.depthAttached = needDepth;

    this.renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(this.renderPass);

    if (this.settings.ao) {
      this.aoPass = new GTAOPass(this.scene, this.camera, w, h);
      this.aoPass.output = GTAOPass.OUTPUT.Default;
      this.aoPass.blendIntensity = 0.85;
      this.aoPass.updateGtaoMaterial({ radius: 2.5, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 12 });
      composer.addPass(this.aoPass);
    }

    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.3, 0.5, 0.9);
    composer.addPass(this.bloomPass);

    this.opticsBlur = new OpticsBlurPass();
    this.opticsBlur.setBudget(this.settings.opticsBudget);
    composer.addPass(this.opticsBlur);

    this.grade = new ShaderPass(
      new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uSaturation: { value: 1.08 },
          uWarmth: { value: 0 },
          uTint: { value: 0 },
          uVignette: { value: 0.24 },
          uContrast: { value: 1.04 },
          uHighlightRolloff: { value: 0.22 },
          uShadowLift: { value: 0 },
          uChromaticAberration: { value: 0 },
          uShadowTint: { value: new THREE.Vector3(0, 0, 0) },
          uHighlightTint: { value: new THREE.Vector3(0, 0, 0) },
        },
        vertexShader: fullscreenVert,
        fragmentShader: gradeFrag,
      }),
    );
    composer.addPass(this.grade);
    composer.addPass(new OutputPass());

    this.composer = composer;
    this.width = w;
    this.height = h;
    composer.setPixelRatio(1);
    composer.setSize(this.width, this.height);
  }

  setCamera(camera: THREE.Camera): void {
    this.camera = camera;
    if (this.renderPass) this.renderPass.camera = camera;
    if (this.aoPass) this.aoPass.camera = camera;
  }

  /** Size in physical (drawing-buffer) pixels. */
  setSize(width: number, height: number): void {
    this.width = Math.max(2, Math.floor(width));
    this.height = Math.max(2, Math.floor(height));
    if (!this.composer) return;
    this.composer.setSize(this.width, this.height);
    this.syncStats();
  }

  /**
   * Update bloom, unified DoF/Tilt-Shift blur, and cinematic grade uniforms for this frame.
   * Zero heap allocations.
   */
  setFrameParams(
    bloomStrength: number,
    night: number,
    optics: Readonly<CameraOpticsState>,
    grade: Readonly<ResolvedGradeUniforms>,
    smoothedFocus: number,
  ): void {
    this.tiltAmount = optics.tiltBlur;
    this.tiltFocus = optics.tiltPosition;
    if (this.bloomPass) {
      this.bloomPass.strength = bloomStrength * grade.bloomScale;
      this.bloomPass.threshold = 1.55 - night * 0.75;
      this.bloomPass.radius = 0.35 + night * 0.15;
    }
    if (this.opticsBlur) {
      const b = isBlurActive(optics, this.settings.opticsBudget);
      const dofActive = b.dofActive && this.depthAttached;
      const tiltActive = b.tiltActive && this.settings.tiltShift;
      this.opticsBlur.updateParams(optics, smoothedFocus, this.camera, dofActive, tiltActive);
    }
    if (this.grade) {
      const u = this.grade.uniforms;
      u.uSaturation!.value = grade.saturation;
      u.uContrast!.value = grade.contrast;
      u.uWarmth!.value = grade.temperature;
      u.uTint!.value = grade.tint;
      u.uVignette!.value = grade.vignette;
      u.uHighlightRolloff!.value = grade.highlightRolloff;
      u.uShadowLift!.value = grade.shadowLift;
      u.uChromaticAberration!.value = grade.chromaticAberration;
      (u.uShadowTint!.value as THREE.Vector3).set(grade.shadowTint[0], grade.shadowTint[1], grade.shadowTint[2]);
      (u.uHighlightTint!.value as THREE.Vector3).set(grade.highlightTint[0], grade.highlightTint[1], grade.highlightTint[2]);
    }
    this.syncStats();
  }

  /** Access internal resolved grade scratch buffer (for tests/debugging). */
  get resolvedGradeScratch(): ResolvedGradeUniforms {
    return this.resolvedGrade;
  }

  render(dt: number): void {
    if (this.composer) {
      const t0 = performance.now();
      // RenderPass always writes into composer.readBuffer (needsSwap = false), and neither
      // GTAOPass nor UnrealBloomPass swaps readBuffer before OpticsBlurPass executes.
      if (this.opticsBlur && this.opticsBlur.enabled) {
        this.opticsBlur.setSceneDepth(this.composer.readBuffer.depthTexture ?? null);
      }
      this.composer.render(dt);
      this.stats.lastPostMs = performance.now() - t0;
      this.syncStats();
    } else {
      this.stats.lastPostMs = 0;
      this.renderer.render(this.scene, this.camera);
    }
  }

  private syncStats(): void {
    const hasComposer = this.composer !== null;
    this.stats.postEnabled = hasComposer && this.settings.enabled;
    this.stats.composerTargets = hasComposer ? 2 : 0;
    this.stats.depthAttached = hasComposer && this.depthAttached;
    if (this.opticsBlur) {
      this.stats.blurActive = this.opticsBlur.stats.active;
      this.stats.dofActive = this.opticsBlur.stats.dofActive;
      this.stats.tiltActive = this.opticsBlur.stats.tiltActive;
      this.stats.blurWidth = this.opticsBlur.stats.blurWidth;
      this.stats.blurHeight = this.opticsBlur.stats.blurHeight;
      this.stats.blurTargets = this.opticsBlur.stats.blurTargets;
    } else {
      this.stats.blurActive = false;
      this.stats.dofActive = false;
      this.stats.tiltActive = false;
      this.stats.blurWidth = 0;
      this.stats.blurHeight = 0;
      this.stats.blurTargets = 0;
    }
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    this.composer.renderTarget1.depthTexture?.dispose();
    this.composer.renderTarget2.depthTexture?.dispose();
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
    for (const p of this.composer.passes) p.dispose();
    this.composer.dispose();
    this.composer = null;
    this.renderPass = null;
    this.aoPass = null;
    this.bloomPass = null;
    this.opticsBlur = null;
    this.grade = null;
    this.depthAttached = false;
  }

  /** Recreate GPU resources (after context restore). */
  rebuild(): void {
    if (this.settings.enabled) {
      const needDepth = this.settings.dof && this.settings.opticsBudget.dofSupported;
      this.build(needDepth);
      if (this.bloomPass) this.bloomPass.enabled = this.settings.bloom;
      this.syncStats();
    }
  }

  dispose(): void {
    this.disposeComposer();
    this.syncStats();
  }
}
