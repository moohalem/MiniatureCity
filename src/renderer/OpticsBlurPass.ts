/**
 * Unified reduced-resolution Depth-of-Field + Tilt-Shift post-processing pass.
 *
 * Pipeline (reuses 2 half/reduced-resolution HalfFloat render targets + 1 FullScreenQuad):
 *   1. CoC + Karis-weighted 4-tap prefilter (full-res scene + optional depth → blurA)
 *   2. Depth/CoC-aware horizontal Gaussian bokeh (blurA → blurB)
 *   3. Depth/CoC-aware vertical Gaussian bokeh (blurB → blurA)
 *   4. Full-resolution CoC-aware composite (full-res sharp + blurA → writeBuffer)
 *
 * Zero per-frame allocations; completely bypassed when neither DoF nor Tilt-Shift is active.
 */
import * as THREE from 'three';
import { Pass, FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';
import fullscreenVert from '../assets/shaders/fullscreen.vert.glsl?raw';
import cocFrag from '../assets/shaders/opticsCoc.frag.glsl?raw';
import blurFrag from '../assets/shaders/opticsBlur.frag.glsl?raw';
import compFrag from '../assets/shaders/opticsComposite.frag.glsl?raw';
import type { CameraOpticsBudget, CameraOpticsState } from './CameraOptics';
import { computeBlurTargetSize } from './CameraOptics';

export interface OpticsBlurStats {
  active: boolean;
  dofActive: boolean;
  tiltActive: boolean;
  blurWidth: number;
  blurHeight: number;
  blurTargets: number;
}

const DEFAULT_BUDGET: CameraOpticsBudget = {
  dofSupported: true,
  tiltShiftSupported: true,
  blurScale: 0.5,
  maxBlurWidth: 1280,
  maxBlurHeight: 800,
  blurHalfTaps: 8,
  maxBlurRadiusPx: 12,
  allowChromaticAberration: true,
  maxChromaticAberration: 0.0025,
};

export class OpticsBlurPass extends Pass {
  private readonly fsQuad: FullScreenQuad;
  private readonly cocMat: THREE.ShaderMaterial;
  private readonly blurMat: THREE.ShaderMaterial;
  private readonly compMat: THREE.ShaderMaterial;
  private readonly fallbackDepth: THREE.DataTexture;

  private blurA: THREE.WebGLRenderTarget | null = null;
  private blurB: THREE.WebGLRenderTarget | null = null;
  private budget: CameraOpticsBudget = { ...DEFAULT_BUDGET };
  private drawingW = 2;
  private drawingH = 2;
  private blurW = 0;
  private blurH = 0;
  private sceneDepthTex: THREE.Texture | null = null;
  private dofActive = false;

  readonly stats: OpticsBlurStats = {
    active: false,
    dofActive: false,
    tiltActive: false,
    blurWidth: 0,
    blurHeight: 0,
    blurTargets: 0,
  };

  constructor() {
    super();
    this.needsSwap = true;
    this.fallbackDepth = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
    this.fallbackDepth.needsUpdate = true;

    const sharedOpticsUniforms = () => ({
      tDiffuse: { value: null as THREE.Texture | null },
      tDepth: { value: this.fallbackDepth as THREE.Texture },
      uAspect: { value: 1.6 },
      uCameraNear: { value: 1 },
      uCameraFar: { value: 6000 },
      uDofActive: { value: 0 },
      uFocusDistance: { value: 120 },
      uFocusRange: { value: 36 },
      uDofBlur: { value: 0.45 },
      uTiltActive: { value: 0 },
      uTiltPosition: { value: 0.5 },
      uTiltWidth: { value: 0.14 },
      uTiltSoftness: { value: 0.32 },
      uTiltSinCos: { value: new THREE.Vector2(0, 1) },
      uTiltBlur: { value: 0.55 },
    });

    this.cocMat = new THREE.ShaderMaterial({
      uniforms: {
        ...sharedOpticsUniforms(),
        uTexelSize: { value: new THREE.Vector2(1 / 1280, 1 / 800) },
      },
      vertexShader: fullscreenVert,
      fragmentShader: cocFrag,
      depthTest: false,
      depthWrite: false,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tDiffuse: { value: null as THREE.Texture | null },
        uDir: { value: new THREE.Vector2(1, 0) },
        uInvSize: { value: new THREE.Vector2(1 / 640, 1 / 400) },
        uMaxRadius: { value: 12 },
        uHalfTaps: { value: 8 },
        uDofActive: { value: 0 },
      },
      vertexShader: fullscreenVert,
      fragmentShader: blurFrag,
      depthTest: false,
      depthWrite: false,
    });

    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        ...sharedOpticsUniforms(),
        tBlur: { value: null as THREE.Texture | null },
      },
      vertexShader: fullscreenVert,
      fragmentShader: compFrag,
      depthTest: false,
      depthWrite: false,
    });

    this.fsQuad = new FullScreenQuad(this.compMat);
  }

  setBudget(budget: Readonly<CameraOpticsBudget>): void {
    this.budget = { ...budget };
    if (this.blurA && this.blurB) this.resizeTargets();
  }

  /** Set the resolved scene depth texture for the current frame (called before composer.render). */
  setSceneDepth(tex: THREE.Texture | null): void {
    this.sceneDepthTex = tex;
  }

  /** Update all per-frame uniforms in-place without allocating objects. */
  updateParams(
    state: Readonly<CameraOpticsState>,
    smoothedFocus: number,
    camera: THREE.Camera,
    dofActive: boolean,
    tiltActive: boolean,
  ): void {
    this.dofActive = dofActive;
    const active = dofActive || tiltActive;
    this.enabled = active;
    this.stats.active = active;
    this.stats.dofActive = dofActive;
    this.stats.tiltActive = tiltActive;
    if (!active) {
      this.stats.blurWidth = this.blurW;
      this.stats.blurHeight = this.blurH;
      this.stats.blurTargets = this.blurA && this.blurB ? 2 : 0;
      return;
    }

    const aspect = this.drawingW / Math.max(1, this.drawingH);
    const persp = camera as THREE.PerspectiveCamera;
    const near = Number.isFinite(persp.near) && persp.near > 0 ? persp.near : 0.5;
    const far = Number.isFinite(persp.far) && persp.far > near ? persp.far : 6000;
    const rad = (state.tiltAngle * Math.PI) / 180;
    const s = Math.sin(rad);
    const c = Math.cos(rad);

    for (const mat of [this.cocMat, this.compMat]) {
      const u = mat.uniforms;
      u.uAspect!.value = aspect;
      u.uCameraNear!.value = near;
      u.uCameraFar!.value = far;
      u.uDofActive!.value = dofActive ? 1 : 0;
      u.uFocusDistance!.value = smoothedFocus;
      u.uFocusRange!.value = state.focusRange;
      u.uDofBlur!.value = state.dofBlur;
      u.uTiltActive!.value = tiltActive ? 1 : 0;
      u.uTiltPosition!.value = state.tiltPosition;
      u.uTiltWidth!.value = state.tiltWidth;
      u.uTiltSoftness!.value = state.tiltSoftness;
      (u.uTiltSinCos!.value as THREE.Vector2).set(s, c);
      u.uTiltBlur!.value = state.tiltBlur;
    }
    (this.cocMat.uniforms.uTexelSize!.value as THREE.Vector2).set(1 / Math.max(1, this.drawingW), 1 / Math.max(1, this.drawingH));
    this.blurMat.uniforms.uHalfTaps!.value = this.budget.blurHalfTaps;
    this.blurMat.uniforms.uDofActive!.value = dofActive ? 1 : 0;
  }

  override setSize(width: number, height: number): void {
    this.drawingW = Math.max(2, Math.floor(width));
    this.drawingH = Math.max(2, Math.floor(height));
    if (this.blurA && this.blurB) this.resizeTargets();
  }

  private ensureTargets(): void {
    const { width, height } = computeBlurTargetSize(this.drawingW, this.drawingH, this.budget);
    if (!this.blurA || !this.blurB) {
      const opts: THREE.RenderTargetOptions = {
        type: THREE.HalfFloatType,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      };
      this.blurA = new THREE.WebGLRenderTarget(width, height, opts);
      this.blurB = new THREE.WebGLRenderTarget(width, height, opts);
      this.blurW = width;
      this.blurH = height;
    } else if (this.blurW !== width || this.blurH !== height) {
      this.blurA.setSize(width, height);
      this.blurB.setSize(width, height);
      this.blurW = width;
      this.blurH = height;
    }
    this.stats.blurWidth = this.blurW;
    this.stats.blurHeight = this.blurH;
    this.stats.blurTargets = 2;
  }

  private resizeTargets(): void {
    if (!this.blurA || !this.blurB) return;
    const { width, height } = computeBlurTargetSize(this.drawingW, this.drawingH, this.budget);
    if (this.blurW !== width || this.blurH !== height) {
      this.blurA.setSize(width, height);
      this.blurB.setSize(width, height);
      this.blurW = width;
      this.blurH = height;
    }
    this.stats.blurWidth = this.blurW;
    this.stats.blurHeight = this.blurH;
    this.stats.blurTargets = 2;
  }

  override render(
    renderer: THREE.WebGLRenderer,
    writeBuffer: THREE.WebGLRenderTarget,
    readBuffer: THREE.WebGLRenderTarget,
  ): void {
    if (!this.enabled) return;
    this.ensureTargets();
    const blurA = this.blurA!;
    const blurB = this.blurB!;
    const depthTex = this.dofActive ? (this.sceneDepthTex ?? readBuffer.depthTexture ?? this.fallbackDepth) : this.fallbackDepth;

    // 1. Reduced-res CoC + Karis prefilter
    this.cocMat.uniforms.tDiffuse!.value = readBuffer.texture;
    this.cocMat.uniforms.tDepth!.value = depthTex;
    this.fsQuad.material = this.cocMat;
    renderer.setRenderTarget(blurA);
    this.fsQuad.render(renderer);

    // 2. Separable depth/CoC-aware bokeh (H then V) at reduced resolution
    const scaleH = Math.max(0.5, this.blurH / 540);
    this.blurMat.uniforms.uMaxRadius!.value = this.budget.maxBlurRadiusPx * scaleH;
    (this.blurMat.uniforms.uInvSize!.value as THREE.Vector2).set(1 / Math.max(1, this.blurW), 1 / Math.max(1, this.blurH));
    this.fsQuad.material = this.blurMat;

    // Horizontal: blurA -> blurB
    this.blurMat.uniforms.tDiffuse!.value = blurA.texture;
    (this.blurMat.uniforms.uDir!.value as THREE.Vector2).set(1, 0);
    renderer.setRenderTarget(blurB);
    this.fsQuad.render(renderer);

    // Vertical: blurB -> blurA
    this.blurMat.uniforms.tDiffuse!.value = blurB.texture;
    (this.blurMat.uniforms.uDir!.value as THREE.Vector2).set(0, 1);
    renderer.setRenderTarget(blurA);
    this.fsQuad.render(renderer);

    // 3. Full-res CoC-aware composite into writeBuffer (or screen)
    this.compMat.uniforms.tDiffuse!.value = readBuffer.texture;
    this.compMat.uniforms.tBlur!.value = blurA.texture;
    this.compMat.uniforms.tDepth!.value = depthTex;
    this.fsQuad.material = this.compMat;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  /** Release blur render targets without disposing materials (e.g., when blur is disabled or context lost). */
  releaseTargets(): void {
    this.blurA?.dispose();
    this.blurB?.dispose();
    this.blurA = null;
    this.blurB = null;
    this.blurW = 0;
    this.blurH = 0;
    this.stats.blurWidth = 0;
    this.stats.blurHeight = 0;
    this.stats.blurTargets = 0;
  }

  override dispose(): void {
    this.releaseTargets();
    this.cocMat.dispose();
    this.blurMat.dispose();
    this.compMat.dispose();
    this.fallbackDepth.dispose();
    this.fsQuad.dispose();
  }
}
