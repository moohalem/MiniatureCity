/**
 * Scalable post-processing chain:
 *   render (MSAA, HDR) → [GTAO] → [bloom] → [tilt-shift H+V] → grade → output (tone map + sRGB)
 * Every effect is optional; with post-processing off the scene renders straight to the canvas.
 */
import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import tiltVert from '../assets/shaders/fullscreen.vert.glsl?raw';
import tiltFrag from '../assets/shaders/tiltShift.frag.glsl?raw';
import gradeFrag from '../assets/shaders/grade.frag.glsl?raw';

export interface PostSettings {
  enabled: boolean;
  msaa: number;
  bloom: boolean;
  tiltShift: boolean;
  ao: boolean;
}

export class PostProcessing {
  private composer: EffectComposer | null = null;
  private renderPass: RenderPass | null = null;
  private aoPass: GTAOPass | null = null;
  private bloomPass: UnrealBloomPass | null = null;
  private tiltH: ShaderPass | null = null;
  private tiltV: ShaderPass | null = null;
  private grade: ShaderPass | null = null;
  private settings: PostSettings = { enabled: false, msaa: 0, bloom: false, tiltShift: false, ao: false };
  private width = 1;
  private height = 1;
  /** 0–1 strength of the miniature blur. */
  tiltAmount = 0.55;
  /** Vertical focus position in screen space (0 = bottom, 1 = top). */
  tiltFocus = 0.5;

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private readonly scene: THREE.Scene,
    private camera: THREE.Camera,
  ) {}

  get active(): boolean {
    return this.settings.enabled && this.composer !== null;
  }

  configure(s: PostSettings): void {
    const rebuild = s.enabled !== this.settings.enabled || s.msaa !== this.settings.msaa || s.ao !== this.settings.ao || !this.composer;
    this.settings = { ...s };
    if (!s.enabled) {
      this.disposeComposer();
      return;
    }
    if (rebuild) this.build();
    if (this.bloomPass) this.bloomPass.enabled = s.bloom;
    if (this.tiltH) this.tiltH.enabled = s.tiltShift;
    if (this.tiltV) this.tiltV.enabled = s.tiltShift;
  }

  private build(): void {
    this.disposeComposer();
    const size = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rt = new THREE.WebGLRenderTarget(size.x, size.y, { type: THREE.HalfFloatType, samples: this.settings.msaa });
    const composer = new EffectComposer(this.renderer, rt);
    this.renderPass = new RenderPass(this.scene, this.camera);
    composer.addPass(this.renderPass);
    if (this.settings.ao) {
      this.aoPass = new GTAOPass(this.scene, this.camera, size.x, size.y);
      this.aoPass.output = GTAOPass.OUTPUT.Default;
      this.aoPass.blendIntensity = 0.85;
      this.aoPass.updateGtaoMaterial({ radius: 2.5, distanceExponent: 1.5, thickness: 2, scale: 1, samples: 12 });
      composer.addPass(this.aoPass);
    }
    this.bloomPass = new UnrealBloomPass(new THREE.Vector2(size.x / 2, size.y / 2), 0.3, 0.5, 0.9);
    composer.addPass(this.bloomPass);
    const tilt = (dir: [number, number]) =>
      new ShaderPass(
        new THREE.ShaderMaterial({
          uniforms: {
            tDiffuse: { value: null },
            uDir: { value: new THREE.Vector2(...dir) },
            uAmount: { value: this.tiltAmount },
            uFocus: { value: this.tiltFocus },
            uResolution: { value: new THREE.Vector2(size.x, size.y) },
          },
          vertexShader: tiltVert,
          fragmentShader: tiltFrag,
        }),
      );
    this.tiltH = tilt([1, 0]);
    this.tiltV = tilt([0, 1]);
    composer.addPass(this.tiltH);
    composer.addPass(this.tiltV);
    this.grade = new ShaderPass(
      new THREE.ShaderMaterial({
        uniforms: {
          tDiffuse: { value: null },
          uSaturation: { value: 1.08 },
          uWarmth: { value: 0 },
          uVignette: { value: 0.28 },
          uContrast: { value: 1.04 },
        },
        vertexShader: tiltVert,
        fragmentShader: gradeFrag,
      }),
    );
    composer.addPass(this.grade);
    composer.addPass(new OutputPass());
    this.composer = composer;
    this.width = size.x;
    this.height = size.y;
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
    this.width = width;
    this.height = height;
    if (!this.composer) return;
    this.composer.setSize(width, height);
    for (const p of [this.tiltH, this.tiltV]) (p?.uniforms.uResolution?.value as THREE.Vector2 | undefined)?.set(width, height);
  }

  setFrameParams(bloomStrength: number, warmth: number, night: number): void {
    if (this.bloomPass) {
      this.bloomPass.strength = bloomStrength;
      this.bloomPass.threshold = 1.55 - night * 0.75;
      this.bloomPass.radius = 0.35 + night * 0.15;
    }
    if (this.grade) {
      this.grade.uniforms.uWarmth!.value = warmth;
      this.grade.uniforms.uSaturation!.value = 1.1 - night * 0.15;
    }
    for (const p of [this.tiltH, this.tiltV]) {
      if (!p) continue;
      p.uniforms.uAmount!.value = this.tiltAmount;
      p.uniforms.uFocus!.value = this.tiltFocus;
    }
  }

  render(dt: number): void {
    if (this.composer) this.composer.render(dt);
    else this.renderer.render(this.scene, this.camera);
  }

  private disposeComposer(): void {
    if (!this.composer) return;
    this.composer.renderTarget1.dispose();
    this.composer.renderTarget2.dispose();
    for (const p of this.composer.passes) p.dispose();
    this.composer.dispose();
    this.composer = null;
    this.renderPass = null;
    this.aoPass = null;
    this.bloomPass = null;
    this.tiltH = this.tiltV = this.grade = null;
  }

  /** Recreate GPU resources (after context restore). */
  rebuild(): void {
    if (this.settings.enabled) this.build();
  }

  dispose(): void {
    this.disposeComposer();
  }
}
