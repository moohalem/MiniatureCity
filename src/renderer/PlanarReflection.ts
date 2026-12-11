/**
 * Bounded planar reflection pass for the city's flat y = 0 road & puddle plane.
 *
 * Architecture:
 * - Single reusable HalfFloat WebGLRenderTarget sized by quality preset (0 on Low).
 * - Right-handed mirrored virtual camera across y = 0 (preserves triangle winding
 *   without flipping backface culling or recompiling materials).
 * - Zero shadow-map re-renders (`shadowMap.autoUpdate = false` during the pass)
 *   and zero shader recompilations (fallback 1×1 texture bound during self-pass
 *   and when dry/disabled).
 * - Zero per-frame heap allocations.
 */
import * as THREE from 'three';
import type { WetReflectionBudget } from './WetSurface';
import { computeReflectionSize, stepRippleEnergy } from './WetSurface';

export interface PlanarReflectionStats {
  active: boolean;
  fallbackOnly: boolean;
  width: number;
  height: number;
  targets: number;
  filterTaps: number;
  lastMs: number;
  rippleEnergy: number;
}

export interface PlanarReflectionHooks {
  /** Hide road plane, ground decals, rain streaks, and tier-culled items before rendering the reflection. */
  beginReflection(includeTrees: boolean, includeDetails: boolean): void;
  /** Restore scene visibility after rendering the reflection. */
  endReflection(): void;
  /** Temporarily reposition sky dome to the mirrored camera and force open-sky mode. */
  beginSkyReflection(mirrorPos: THREE.Vector3): void;
  /** Restore sky dome position and studio mode. */
  endSkyReflection(): void;
  /** Bind reflection texture and strength onto the city surface material. */
  bindReflection(
    texture: THREE.Texture,
    matrix: THREE.Matrix4,
    texelX: number,
    texelY: number,
    strength: number,
    filterTaps: number,
  ): void;
}

export interface PlanarReflectionRenderParams {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  drawingWidth: number;
  drawingHeight: number;
  wetness: number;
  puddles: number;
  rain: number;
  dt: number;
  hooks: PlanarReflectionHooks;
}

const DEFAULT_BUDGET: WetReflectionBudget = {
  planarEnabled: false,
  planarScale: 0,
  maxWidth: 0,
  maxHeight: 0,
  filterTaps: 1,
  includeTrees: false,
  includeDetails: false,
  wheelSegments: 0,
  puddleQuality: 0,
  rippleQuality: 0,
  glintFallbackScale: 1,
};

/**
 * Pure helper: mirror a perspective camera across the horizontal plane `y = planeY`
 * while keeping a strictly right-handed camera basis (`det = +1`) so scene triangle
 * winding and backface culling stay completely unchanged.
 */
export function mirrorCameraAcrossPlane(
  src: THREE.PerspectiveCamera,
  dst: THREE.PerspectiveCamera,
  planeY = 0,
): void {
  src.updateMatrixWorld();
  const e = src.matrixWorld.elements;
  // Basis columns of src.matrixWorld: Right (X), Up (Y), Back (Z = -Forward), Position (T)
  const rx = e[0]!, ry = e[1]!, rz = e[2]!;
  const bx = e[8]!, by = e[9]!, bz = e[10]!;
  const px = e[12]!, py = e[13]!, pz = e[14]!;

  // Reflect across y = planeY:
  //   P' = (px, 2*planeY - py, pz)
  //   R' = (rx, -ry, rz)
  //   B' = (bx, -by, bz)  (since F = -B mirrors to F' = (-bx, +by, -bz), so B' = -F' = (bx, -by, bz))
  //   U' = B' × R'        (strictly right-handed: R' × U' = B', det = +1!)
  const nrx = rx, nry = -ry, nrz = rz;
  const nbx = bx, nby = -by, nbz = bz;
  const nux = nby * nrz - nbz * nry;
  const nuy = nbz * nrx - nbx * nrz;
  const nuz = nbx * nry - nby * nrx;

  const de = dst.matrixWorld.elements;
  de[0] = nrx; de[1] = nry; de[2] = nrz; de[3] = 0;
  de[4] = nux; de[5] = nuy; de[6] = nuz; de[7] = 0;
  de[8] = nbx; de[9] = nby; de[10] = nbz; de[11] = 0;
  de[12] = px; de[13] = 2 * planeY - py; de[14] = pz; de[15] = 1;

  dst.position.set(px, 2 * planeY - py, pz);
  dst.matrixAutoUpdate = false;
  dst.matrix.copy(dst.matrixWorld);
  dst.matrixWorldInverse.copy(dst.matrixWorld).invert();

  if (dst.fov !== src.fov || dst.aspect !== src.aspect || dst.near !== src.near || dst.far !== src.far) {
    dst.fov = src.fov;
    dst.aspect = src.aspect;
    dst.near = src.near;
    dst.far = src.far;
    dst.updateProjectionMatrix();
  }
}

export class PlanarReflection {
  private budget: WetReflectionBudget = { ...DEFAULT_BUDGET };
  private rt: THREE.WebGLRenderTarget | null = null;
  private readonly fallbackTex: THREE.DataTexture;
  private readonly mirrorCam = new THREE.PerspectiveCamera();
  private readonly reflMatrix = new THREE.Matrix4();
  private rippleEnergy = 0;
  private rtWidth = 0;
  private rtHeight = 0;

  readonly stats: PlanarReflectionStats = {
    active: false,
    fallbackOnly: true,
    width: 0,
    height: 0,
    targets: 0,
    filterTaps: 1,
    lastMs: 0,
    rippleEnergy: 0,
  };

  constructor() {
    const pixel = new Uint8Array([0, 0, 0, 255]);
    this.fallbackTex = new THREE.DataTexture(pixel, 1, 1, THREE.RGBAFormat);
    this.fallbackTex.colorSpace = THREE.LinearSRGBColorSpace;
    this.fallbackTex.minFilter = THREE.LinearFilter;
    this.fallbackTex.magFilter = THREE.LinearFilter;
    this.fallbackTex.needsUpdate = true;
    this.mirrorCam.matrixAutoUpdate = false;
  }

  get texture(): THREE.Texture {
    return this.rt ? this.rt.texture : this.fallbackTex;
  }

  get fallbackTexture(): THREE.Texture {
    return this.fallbackTex;
  }

  get currentBudget(): Readonly<WetReflectionBudget> {
    return this.budget;
  }

  setBudget(budget: WetReflectionBudget): void {
    this.budget = { ...budget };
    this.stats.fallbackOnly = !budget.planarEnabled;
    this.stats.filterTaps = budget.filterTaps;
    if (!budget.planarEnabled && this.rt) {
      this.disposeTarget();
    }
  }

  /** Step smooth rain-ripple energy (works even when headless/testing without rendering). */
  stepRipples(rain: number, puddles: number, wetness: number, dt: number): number {
    this.rippleEnergy = stepRippleEnergy(this.rippleEnergy, rain, puddles, wetness, dt);
    this.stats.rippleEnergy = this.rippleEnergy;
    return this.rippleEnergy;
  }

  private ensureTarget(width: number, height: number): THREE.WebGLRenderTarget {
    if (this.rt && this.rtWidth === width && this.rtHeight === height) {
      return this.rt;
    }
    this.disposeTarget();
    this.rt = new THREE.WebGLRenderTarget(width, height, {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
      samples: 0,
    });
    this.rt.texture.colorSpace = THREE.LinearSRGBColorSpace;
    this.rtWidth = width;
    this.rtHeight = height;
    this.stats.width = width;
    this.stats.height = height;
    this.stats.targets = 1;
    return this.rt;
  }

  private disposeTarget(): void {
    if (this.rt) {
      this.rt.dispose();
      this.rt = null;
    }
    this.rtWidth = 0;
    this.rtHeight = 0;
    this.stats.width = 0;
    this.stats.height = 0;
    this.stats.targets = 0;
  }

  /**
   * Render the bounded planar reflection pass when surfaces are wet and the
   * active quality preset enables planar reflections. Skips completely (0 draw
   * calls) when dry or on Low quality.
   */
  render(p: PlanarReflectionRenderParams): void {
    this.stepRipples(p.rain, p.puddles, p.wetness, p.dt);
    const wetFactor = Math.max(p.wetness, p.puddles);

    if (!this.budget.planarEnabled || wetFactor <= 0.008 || p.camera.position.y <= 0.05) {
      this.stats.active = false;
      this.stats.lastMs = 0;
      p.hooks.bindReflection(this.fallbackTex, this.reflMatrix, 0, 0, 0, 1);
      return;
    }

    const size = computeReflectionSize(p.drawingWidth, p.drawingHeight, this.budget);
    if (size.width <= 0 || size.height <= 0) {
      this.stats.active = false;
      this.stats.lastMs = 0;
      p.hooks.bindReflection(this.fallbackTex, this.reflMatrix, 0, 0, 0, 1);
      return;
    }

    const t0 = performance.now();
    const rt = this.ensureTarget(size.width, size.height);
    mirrorCameraAcrossPlane(p.camera, this.mirrorCam, 0);
    this.reflMatrix.multiplyMatrices(this.mirrorCam.projectionMatrix, this.mirrorCam.matrixWorldInverse);

    // Unbind reflection texture during self-pass so WebGL never hits a feedback loop
    p.hooks.bindReflection(this.fallbackTex, this.reflMatrix, 0, 0, 0, 1);

    const gl = p.renderer;
    const prevTarget = gl.getRenderTarget();
    const prevAutoUpdate = gl.shadowMap.autoUpdate;
    const prevShadowNeeds = gl.shadowMap.needsUpdate;
    const prevXr = gl.xr.enabled;

    gl.shadowMap.autoUpdate = false;
    gl.shadowMap.needsUpdate = false;
    gl.xr.enabled = false;

    p.hooks.beginReflection(this.budget.includeTrees, this.budget.includeDetails);
    p.hooks.beginSkyReflection(this.mirrorCam.position);
    try {
      gl.setRenderTarget(rt);
      gl.clear();
      gl.render(p.scene, this.mirrorCam);
    } finally {
      p.hooks.endSkyReflection();
      p.hooks.endReflection();
      gl.setRenderTarget(prevTarget);
      gl.shadowMap.autoUpdate = prevAutoUpdate;
      gl.shadowMap.needsUpdate = prevShadowNeeds;
      gl.xr.enabled = prevXr;
    }

    // Smooth fade-in from bone-dry to damp so there is zero pop when rain starts
    const strength = Math.min(1, wetFactor / 0.08);
    p.hooks.bindReflection(
      rt.texture,
      this.reflMatrix,
      1 / size.width,
      1 / size.height,
      strength,
      this.budget.filterTaps,
    );
    this.stats.active = true;
    this.stats.lastMs = performance.now() - t0;
  }

  /** Forget GPU render targets (e.g. after WebGL context loss). */
  resetGpu(): void {
    this.disposeTarget();
    this.stats.active = false;
    this.stats.lastMs = 0;
  }

  dispose(): void {
    this.disposeTarget();
    this.fallbackTex.dispose();
    this.stats.active = false;
    this.stats.lastMs = 0;
  }
}
