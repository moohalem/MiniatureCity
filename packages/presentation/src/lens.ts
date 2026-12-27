/** What Version 1 did with the finished picture: glow around everything bright, a blur at the upper and lower edge that makes the city look like a model, and darker corners. */
import { DepthTexture, GLSL3, LinearFilter, LinearMipmapLinearFilter, Matrix4, NearestFilter, RawShaderMaterial, Scene, UnsignedIntType, Vector2, WebGLRenderTarget, type Camera, type IUniform, type PerspectiveCamera, type WebGLRenderer } from 'three';
import { fullMesh } from './materials.js';
import type { Quality } from './quality.js';
import { BRIGHT_FRAGMENT, CORNERS_FRAGMENT, FULL_VERTEX, LENS_FRAGMENT, SOFT_FRAGMENT, SPREAD_FRAGMENT } from './shaders.js';

/** The blur, at the edge of the picture, as a part of its height. */
const WIDEST_BLUR = 0.018;

export class Lens {
  readonly #picture = new WebGLRenderTarget(1, 1, { samples: 4 });
  /** With the darker corners in it. */
  #dark: WebGLRenderTarget | undefined;
  readonly #bright = new WebGLRenderTarget(1, 1, { depthBuffer: false, minFilter: LinearMipmapLinearFilter, magFilter: LinearFilter, generateMipmaps: true });
  readonly #spread = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  readonly #soft = new WebGLRenderTarget(1, 1, { depthBuffer: false });
  readonly #uniforms = {
    uPicture: { value: this.#picture.texture },
    uDepth: { value: null as DepthTexture | null },
    uBright: { value: this.#bright.texture },
    uSpread: { value: this.#spread.texture },
    uSoft: { value: this.#soft.texture },
    uSize: { value: new Vector2() },
    uFar: { value: new Vector2() },
    uSee: { value: new Matrix4() },
    uBack: { value: new Matrix4() },
    uBlur: { value: 0 },
    uGlow: { value: 0 },
  } satisfies Record<string, IUniform>;
  readonly #scenes = [CORNERS_FRAGMENT, BRIGHT_FRAGMENT, SPREAD_FRAGMENT, SOFT_FRAGMENT, LENS_FRAGMENT].map((fragmentShader) =>
    new Scene().add(fullMesh(new RawShaderMaterial({ glslVersion: GLSL3, vertexShader: FULL_VERTEX, fragmentShader, uniforms: this.#uniforms, depthTest: false, depthWrite: false }))),
  ) as [Scene, Scene, Scene, Scene, Scene];

  /** Draws a scene on the canvas, through the lens. */
  paint(renderer: WebGLRenderer, scene: Scene, camera: PerspectiveCamera, { glow, blur, corners }: Quality): void {
    const u = this.#uniforms;
    const { x, y } = renderer.getDrawingBufferSize(u.uSize.value);
    this.#keepDepth(corners);
    this.#picture.setSize(x, y);
    this.#draw(renderer, scene, camera, this.#picture);
    u.uPicture.value = this.#picture.texture;
    u.uBlur.value = blur * WIDEST_BLUR;
    u.uGlow.value = glow ? 0.3 : 0;
    const [darken, brighten, spread, soften, finish] = this.#scenes;
    const run = (what: Scene, to: WebGLRenderTarget | null, part: number): void => {
      to?.setSize(Math.max(1, Math.floor(x * part)), Math.max(1, Math.floor(y * part)));
      this.#draw(renderer, what, camera, to);
    };
    if (this.#dark !== undefined) {
      u.uDepth.value = this.#picture.depthTexture;
      u.uSee.value.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
      u.uBack.value.copy(u.uSee.value).invert();
      u.uFar.value.set(camera.near, camera.far);
      run(darken, this.#dark, 1);
      u.uPicture.value = this.#dark.texture;
    }
    if (glow) {
      run(brighten, this.#bright, 0.5);
      run(spread, this.#spread, 0.25);
    }
    if (blur > 0) run(soften, this.#soft, 0.5);
    run(finish, null, 1);
  }

  #draw(renderer: WebGLRenderer, scene: Scene, camera: Camera, to: WebGLRenderTarget | null): void {
    renderer.setRenderTarget(to);
    renderer.clear();
    renderer.render(scene, camera);
  }

  /** Only the darker corners need to know how far away everything is. */
  #keepDepth(corners: boolean): void {
    if (corners === (this.#dark !== undefined)) return;
    this.#picture.dispose();
    this.#picture.depthTexture?.dispose();
    this.#picture.depthTexture = corners ? new DepthTexture(this.#picture.width, this.#picture.height, UnsignedIntType) : null;
    if (this.#picture.depthTexture !== null) this.#picture.depthTexture.minFilter = this.#picture.depthTexture.magFilter = NearestFilter;
    this.#dark?.dispose();
    this.#dark = corners ? new WebGLRenderTarget(1, 1, { depthBuffer: false }) : undefined;
  }

  /** How many bytes a picture with so many pixels needs, together with the canvas. */
  static bytes(pixels: number, { glow, blur, corners }: Quality): number {
    // Four samples with colour and depth, the picture made of them and its depth, and two pictures of the page.
    return pixels * (4 * 8 + 2 * 4 + 2 * 4 + (corners ? 8 : 0) + (glow ? 4 / 3 + 1 / 4 : 0) + (blur > 0 ? 1 : 0));
  }
}
